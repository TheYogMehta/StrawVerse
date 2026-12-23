// One Watch Together room: connects to LiveKit, keeps the players in step and carries
// the chat. Every message is sealed with the link key (crypto.js) before it leaves. livekit-client is passed in (as `lk`) so this
// can be tested without it.
import {
  buildInviteLink,
  makeRoomKey,
  normalizeServer,
  parseInviteLink,
} from "./link.js";
import { acceptMessage, decodeMessage, encodeMessage } from "./protocol.js";
import { planSync } from "./sync.js";
import { deriveDataKey, open, seal } from "./crypto.js";

const MAX_MESSAGES = 200;
const mediaKey = (m) => (m ? `${m.id}|${m.ep}|${m.subdub}` : "");
const isHost = (p) => p?.attributes?.host === "true";

export function createSession({
  lk,
  api,
  mpv,
  onLoadMedia,
  onChange,
  setInRoom,
  now = Date.now,
  setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval,
}) {
  let room = null;
  let timer = null;
  let entry = null; // {roomId, secret, server, link}
  let status = "idle";
  let notice = "";
  let messages = [];
  let msgId = 0;
  let keyWarned = false;
  let localMedia = null; // what our own player has open
  let hostMedia = null; // what the host last shared
  let progress = null; // {t, paused, at} from our player
  let lastSeekAt = 0;
  let seekLead = 0; // how far ahead to seek on a slow stream
  let fileLoaded = false; // our player has the episode from localLoad open
  let roomId = "";
  let sendSeq = 0;
  let lastSeq = new Map(); // highest counter seen per sender, to drop replays
  let wasHost = false;
  let dataKey = null;
  let inQueue = Promise.resolve(); // messages are handled in the order they came
  let outQueue = Promise.resolve();

  const amHost = () => Boolean(room) && isHost(room.localParticipant);
  const changed = () => onChange?.();

  function addMessage(name, text, system = false) {
    messages = [...messages, { id: ++msgId, name, text, system }].slice(
      -MAX_MESSAGES,
    );
    changed();
  }

  function warnKey() {
    if (keyWarned) return;
    keyWarned = true;
    addMessage(
      "",
      "Some messages can't be read: this link's key is wrong or someone uses an old link.",
      true,
    );
  }

  function publish(msg) {
    if (!room || status !== "connected") return;
    const r = room;
    const key = dataKey;
    const bytes = encodeMessage(msg);
    outQueue = outQueue
      .then(async () => {
        sendSeq = Math.max(sendSeq + 1, Date.now());
        const sealed = await seal(
          key,
          bytes,
          `${roomId}|${r.localParticipant.identity}`,
          sendSeq,
        );
        if (room === r)
          await r.localParticipant.publishData(sealed, { reliable: true });
      })
      .catch(() => {});
  }

  function hostTick() {
    if (!amHost() || !progress) return;
    const t =
      progress.t +
      (progress.paused ? 0 : Math.max(0, now() - progress.at) / 1000);
    publish({ type: "tick", t, playing: !progress.paused });
  }

  function onHostChange() {
    const host = amHost();
    if (host && !wasHost && localMedia)
      publish({ type: "load", media: localMedia });
    wasHost = host;
    changed();
  }

  // Data can arrive just before the server has told us who sent it.
  async function findSender(r, identity) {
    for (let i = 0; i < 30 && identity && room === r; i++) {
      const p = r.remoteParticipants.get(identity);
      if (p) return p;
      await new Promise((done) => setTimeout(done, 100));
    }
    return null;
  }

  function onData(payload, participant, _kind, _topic, _enc, identity) {
    if (!room || (!participant && !identity)) return;
    const r = room;
    const key = dataKey;
    inQueue = inQueue
      .then(async () => {
        const from = participant || (await findSender(r, identity));
        if (!from || room !== r) return;
        const opened = await open(key, payload, `${roomId}|${from.identity}`);
        if (room !== r) return;
        if (!opened) return warnKey();
        if (opened.seq <= (lastSeq.get(from.identity) ?? -1)) return; // replayed
        lastSeq.set(from.identity, opened.seq);
        handle(decodeMessage(opened.bytes), from);
      })
      .catch(() => {});
    return inQueue;
  }

  function handle(msg, participant) {
    if (
      !acceptMessage(msg, {
        senderIsHost: isHost(participant),
        encrypted: true,
      })
    )
      return;
    const name = participant.name || "Guest";
    if (msg.type === "chat") {
      addMessage(name, msg.text);
      if (localMedia) mpv({ op: "osd", text: `${name}: ${msg.text}` });
      return;
    }
    if (amHost()) return;
    if (msg.type === "load") {
      if (mediaKey(msg.media) === mediaKey(hostMedia)) return;
      hostMedia = msg.media;
      if (mediaKey(msg.media) !== mediaKey(localMedia)) onLoadMedia(msg.media);
      return;
    }
    if (
      msg.type === "tick" &&
      localMedia &&
      mediaKey(localMedia) === mediaKey(hostMedia)
    ) {
      const plan = planSync({
        host: msg,
        local: progress,
        now: now(),
        lastSeekAt,
        lead: seekLead,
      });
      if (plan.pause !== undefined) {
        mpv({ op: plan.pause ? "pause" : "play" });
        progress = { ...progress, paused: plan.pause };
      }
      if (plan.seek !== undefined) {
        mpv({ op: "seek", t: plan.seek });
        lastSeekAt = now();
        seekLead = plan.lead;
        progress = { ...progress, t: plan.seek, at: now() };
      }
    }
  }

  function stop(reason) {
    if (!room) return;
    room = null;
    clearInterval(timer);
    timer = null;
    status = "idle";
    entry = null;
    hostMedia = null;
    wasHost = false;
    notice =
      reason === lk.DisconnectReason.PARTICIPANT_REMOVED
        ? "You were removed from the room."
        : reason === lk.DisconnectReason.ROOM_DELETED
          ? "The host ended the room."
          : reason === lk.DisconnectReason.CLIENT_INITIATED
            ? ""
            : "Disconnected from the room.";
    setInRoom?.(false);
    changed();
  }

  async function connect({ server, roomId: id, key, joined }) {
    const keyProvider = new lk.ExternalE2EEKeyProvider();
    // A string key is stretched with PBKDF2, which every LiveKit SDK supports.
    await keyProvider.setKey(key);
    // `e2ee` (not `encryption`): LiveKit encrypts media only, data is sealed by us.
    const r = new lk.Room({ e2ee: { keyProvider, worker: lk.makeWorker() } });
    const nextKey = await deriveDataKey(key);
    r.on(lk.RoomEvent.DataReceived, onData)
      .on(lk.RoomEvent.ParticipantConnected, () => {
        if (amHost() && localMedia)
          publish({ type: "load", media: localMedia });
        changed();
      })
      .on(lk.RoomEvent.ParticipantDisconnected, changed)
      .on(lk.RoomEvent.ParticipantAttributesChanged, onHostChange)
      .on(lk.RoomEvent.EncryptionError, warnKey)
      .on(lk.RoomEvent.Disconnected, (reason) => {
        if (room === r) stop(reason);
      });
    // Set before connecting: people and messages already arrive while it connects.
    room = r;
    dataKey = nextKey;
    roomId = id;
    lastSeq = new Map();
    seekLead = 0;
    messages = [];
    keyWarned = false;
    try {
      await r.setE2EEEnabled(true);
      await r.connect(joined.livekitUrl, joined.token);
    } catch (err) {
      if (room === r) room = null;
      throw err;
    }
    entry = {
      roomId: id,
      secret: joined.secret,
      server,
      link: buildInviteLink({ roomId: id, key, server }),
    };
    status = "connected";
    notice = "";
    timer = setInterval(hostTick, 1000);
    setInRoom?.(true);
    onHostChange();
  }

  async function guarded(fn) {
    if (status !== "idle") throw new Error("You're already in a room.");
    status = "connecting";
    notice = "";
    changed();
    try {
      await fn();
    } catch (err) {
      status = "idle";
      changed();
      throw err;
    }
  }

  return {
    state: () => ({
      status,
      notice,
      messages,
      roomId: entry?.roomId || "",
      link: entry?.link || "",
      isHost: amHost(),
      people: room
        ? [room.localParticipant, ...room.remoteParticipants.values()].map(
            (p) => ({
              identity: p.identity,
              name: p.name || "Guest",
              isHost: isHost(p),
              isLocal: p === room.localParticipant,
            }),
          )
        : [],
    }),

    create: ({ server, name }) =>
      guarded(async () => {
        const base = normalizeServer(server);
        if (!base) throw new Error("Set a Watch Together server first.");
        const created = await api(base).create(name);
        await connect({
          server: base,
          roomId: created.roomId,
          key: makeRoomKey(),
          joined: created,
        });
      }),

    join: ({ link, defaultServer, name }) =>
      guarded(async () => {
        const { roomId, key, server } = parseInviteLink(link);
        const base = server || normalizeServer(defaultServer);
        if (!base)
          throw new Error(
            "This link has no server in it. Set a Watch Together server first.",
          );
        const joined = await api(base).join(roomId, name);
        await connect({ server: base, roomId, key, joined });
      }),

    async leave() {
      const r = room;
      stop(lk.DisconnectReason.CLIENT_INITIATED);
      await r?.disconnect();
    },
    kick: (identity) =>
      api(entry.server).kick(entry.roomId, entry.secret, identity),
    end: () => api(entry.server).end(entry.roomId, entry.secret),

    async sendChat(text) {
      const sent = decodeMessage(encodeMessage({ type: "chat", text })); // throws when empty
      publish(sent);
      addMessage(room?.localParticipant.name || "You", sent.text);
    },

    // Our own player opened an episode (host or guest).
    localLoad(media) {
      localMedia = media;
      progress = null;
      fileLoaded = false;
      if (amHost()) publish({ type: "load", media });
    },
    // mpv opened the file; until then its reports are about the previous episode.
    localFileLoaded() {
      fileLoaded = true;
    },
    localProgress({ currentTime, paused }) {
      if (!fileLoaded) return;
      const pausedChanged = progress && progress.paused !== paused;
      progress = { t: currentTime, paused, at: now() };
      if (pausedChanged) hostTick();
    },
    // Resolves when every message so far has been sent and handled.
    whenIdle: () => Promise.all([inQueue, outQueue]),
    localPlayerClosed() {
      localMedia = null;
      progress = null;
    },
  };
}
