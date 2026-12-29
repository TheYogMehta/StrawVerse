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
const HOST_QUIET_MS = 4000;
const PLAYER_HISTORY = 8; // recent messages a newly opened player gets
const PLAYER_RECENT_MS = 10000; // as long as the player shows a new message
const MIC_OPTIONS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};
const mediaKey = (m) => (m ? `${m.id}|${m.ep}|${m.subdub}` : "");
const isHost = (p) => p?.attributes?.host === "true";

export function createSession({
  lk,
  api,
  mpv,
  onLoadMedia,
  onChange,
  setInRoom,
  theme, // () => the app's theme colors, for the chat drawn in the player
  pushToTalk = false,
  now = Date.now,
  setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval,
}) {
  let room = null;
  let timer = null;
  let micOn = false;
  let micQueue = Promise.resolve(); // mic changes run one at a time
  let speaking = new Set();
  const volumes = new Map();
  let entry = null; // {roomId, secret, server, link}
  let status = "idle";
  let notice = "";
  let messages = [];
  let msgId = 0;
  let keyWarned = false;
  let localMedia = null; // what our own player has open
  let hostMedia = null; // what the host last shared
  let closedMedia = null; // what our player had open when it was closed
  let progress = null; // {t, paused, at} from our player
  let lastSeekAt = 0;
  let speed = 1; // our player's playback speed
  let lastTickAt = 0; // when the host's last tick came in
  let hostSpeed = null; // from the host's ticks; null for older hosts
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

  function addMessage(name, text, system = false, own = false) {
    const m = { id: ++msgId, name, text, system, own, at: now() };
    messages = [...messages, m].slice(-MAX_MESSAGES);
    if (playerReady()) mpv(playerChat(m));
    changed();
  }

  // The chat and mic are drawn in mpv once it has the episode open, while in a room.
  function playerReady() {
    return Boolean(room && status === "connected" && localMedia && fileLoaded);
  }

  function playerChat(m, history = false) {
    const action = {
      op: "chat",
      kind: m.system ? "system" : m.own ? "own" : "chat",
      name: m.name,
      text: m.text,
    };
    if (history) action.history = true;
    return action;
  }

  function setUpPlayer() {
    if (!playerReady()) return;
    mpv({ op: "room", on: true, theme: theme?.() });
    mpv({ op: "mic", on: micOn, ptt: pushToTalk, quiet: true });
    // Recent ones (e.g. sent while the episode loaded) pop up like new ones.
    for (const m of messages.slice(-PLAYER_HISTORY))
      mpv(playerChat(m, now() - m.at >= PLAYER_RECENT_MS));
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

  function ourTime() {
    if (!progress) return 0;
    return (
      progress.t +
      (progress.paused ? 0 : (Math.max(0, now() - progress.at) / 1000) * speed)
    );
  }

  // Hosts tick every second while their player is open. Quiet while we play means
  // their player closed (older versions don't say so), so pause here too, once.
  function checkHostQuiet() {
    if (
      amHost() ||
      !lastTickAt ||
      now() - lastTickAt <= HOST_QUIET_MS ||
      !progress ||
      progress.paused ||
      !localMedia ||
      mediaKey(localMedia) !== mediaKey(hostMedia)
    )
      return;
    lastTickAt = 0;
    progress = { ...progress, t: ourTime(), at: now(), paused: true };
    mpv({ op: "pause" });
    addMessage("", "The host stopped playing", true);
  }

  function hostTick() {
    if (!amHost() || !progress) return;
    const t =
      progress.t +
      (progress.paused ? 0 : (Math.max(0, now() - progress.at) / 1000) * speed);
    publish({ type: "tick", t, playing: !progress.paused, speed });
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
      return;
    }
    if (amHost()) return;
    if (msg.type === "stop") {
      hostMedia = null; // so the same episode can be shared again
      if (localMedia) {
        mpv({ op: "quit" });
        addMessage("", "The host closed the player", true);
      }
      return;
    }
    if (msg.type === "load") {
      if (mediaKey(msg.media) === mediaKey(hostMedia)) return;
      hostMedia = msg.media;
      // Only skip it when our player really has it open (a failed start doesn't count).
      if (!fileLoaded || mediaKey(msg.media) !== mediaKey(localMedia))
        onLoadMedia(msg.media);
      return;
    }
    if (msg.type === "tick") lastTickAt = now();
    if (
      msg.type === "tick" &&
      localMedia &&
      mediaKey(localMedia) === mediaKey(hostMedia)
    ) {
      if (msg.speed !== undefined) hostSpeed = msg.speed;
      if (msg.speed !== undefined && msg.speed !== speed) {
        mpv({ op: "speed", value: msg.speed });
        // Re-anchor at the speed change, then move at the new speed.
        if (progress) progress = { ...progress, t: ourTime(), at: now() };
        speed = msg.speed;
      }
      const plan = planSync({
        host: msg,
        local: progress && { ...progress, speed },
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

  // want: true, false or "toggle" (decided when it's this change's turn).
  function setMic(want) {
    micQueue = micQueue.then(async () => {
      const r = room;
      if (!r || status !== "connected") return;
      const on = want === "toggle" ? !micOn : want;
      if (on === micOn) return;
      try {
        await r.localParticipant.setMicrophoneEnabled(on, MIC_OPTIONS);
        if (room !== r) return;
        micOn = on;
        if (playerReady()) mpv({ op: "mic", on, ptt: pushToTalk });
      } catch (err) {
        if (room !== r) return; // left meanwhile; LiveKit stops the track
        micOn = Boolean(r.localParticipant.isMicrophoneEnabled);
        addMessage(
          "",
          `Can't use your microphone: ${err?.message || err}`,
          true,
        );
      }
      changed();
    });
    return micQueue;
  }

  // A note in the chat, and in mpv while it's open.
  function tell(text) {
    addMessage("", text, true);
  }

  function personState(p) {
    const isLocal = p === room.localParticipant;
    const mic = isLocal ? micOn : Boolean(p.isMicrophoneEnabled);
    return {
      identity: p.identity,
      name: p.name || "Guest",
      isHost: isHost(p),
      isLocal,
      micOn: mic,
      // The speaker list lags behind a mic that was just turned off.
      speaking: mic && speaking.has(p.identity),
      volume: volumes.get(p.identity) ?? 1,
    };
  }

  function canOpenEpisode() {
    return Boolean(
      room &&
      status === "connected" &&
      !localMedia &&
      (amHost() ? closedMedia : hostMedia),
    );
  }

  function stop(reason) {
    if (!room) return;
    if (localMedia) mpv({ op: "room", on: false }); // even mid-switch
    room = null;
    micOn = false;
    speaking = new Set();
    volumes.clear();
    clearInterval(timer);
    timer = null;
    status = "idle";
    entry = null;
    hostMedia = null;
    closedMedia = null;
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
    const r = new lk.Room({
      e2ee: { keyProvider, worker: lk.makeWorker() },
      // "Mic off" lets go of the microphone, so the system's mic light goes off too.
      publishDefaults: { stopMicTrackOnMute: true },
    });
    const nextKey = await deriveDataKey(key);
    r.on(lk.RoomEvent.DataReceived, onData)
      .on(lk.RoomEvent.ParticipantConnected, (p) => {
        if (amHost() && localMedia)
          publish({ type: "load", media: localMedia });
        tell(`${p.name || "Guest"} joined`);
      })
      .on(lk.RoomEvent.ParticipantDisconnected, (p) =>
        tell(`${p.name || "Guest"} left`),
      )
      .on(lk.RoomEvent.ParticipantAttributesChanged, onHostChange)
      .on(lk.RoomEvent.EncryptionError, warnKey)
      .on(lk.RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== "audio") return;
        lk.playAudio(track);
        changed(); // a first mic-on arrives as a new track, not an unmute
      })
      .on(lk.RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind !== "audio") return;
        lk.stopAudio(track);
        changed();
      })
      .on(lk.RoomEvent.TrackMuted, changed)
      .on(lk.RoomEvent.TrackUnmuted, changed)
      .on(lk.RoomEvent.ActiveSpeakersChanged, (speakers) => {
        speaking = new Set(speakers.map((p) => p.identity));
        changed();
      })
      .on(lk.RoomEvent.Disconnected, (reason) => {
        if (room === r) stop(reason);
      });
    // Set before connecting: people and messages already arrive while it connects.
    room = r;
    dataKey = nextKey;
    roomId = id;
    lastSeq = new Map();
    seekLead = 0;
    lastTickAt = 0;
    hostSpeed = null;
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
    setUpPlayer(); // the player may already be open
    timer = setInterval(() => {
      hostTick();
      checkHostQuiet();
    }, 1000);
    setInRoom?.(true);
    addMessage(
      "",
      "Use headphones: the episode's sound can't be kept out of your microphone. Your mic stays off until you turn it on.",
      true,
    );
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
      micOn,
      pushToTalk,
      playerOpen: Boolean(localMedia),
      canOpenEpisode: canOpenEpisode(),
      people: room
        ? [room.localParticipant, ...room.remoteParticipants.values()].map(
            personState,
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
      if (!room || status !== "connected") throw new Error("Not in a room");
      const sent = decodeMessage(encodeMessage({ type: "chat", text })); // throws when empty
      publish(sent);
      addMessage(room?.localParticipant.name || "You", sent.text, false, true);
    },

    // Our own player opened an episode (host or guest).
    localLoad(media) {
      localMedia = media;
      progress = null;
      fileLoaded = false;
      if (amHost()) publish({ type: "load", media });
      changed();
    },
    // mpv opened the file; until then its reports are about the previous episode.
    localFileLoaded() {
      fileLoaded = true;
      setUpPlayer();
    },
    // mpv's playback speed (reported at start and on every change).
    localSpeed(value) {
      if (typeof value !== "number" || !(value > 0) || value === speed) return;
      if (progress) progress = { ...progress, t: ourTime(), at: now() };
      speed = value;
      hostTick(); // a host's change goes out at once
      // Guests watching along are locked to the host's speed.
      if (
        !amHost() &&
        hostSpeed !== null &&
        value !== hostSpeed &&
        localMedia &&
        mediaKey(localMedia) === mediaKey(hostMedia)
      ) {
        mpv({ op: "speed", value: hostSpeed });
        mpv({ op: "osd", text: `Speed follows the host (${hostSpeed}x)` });
      }
    },
    localProgress({ currentTime, paused }) {
      if (!fileLoaded) return;
      const pausedChanged = progress && progress.paused !== paused;
      progress = { t: currentTime, paused, at: now() };
      if (pausedChanged) hostTick();
    },
    toggleMic: () => setMic("toggle"),
    micOff: () => setMic(false),
    // The talk key (mpv or the panel): a tap toggles, or with push-to-talk it works while held.
    talk(state) {
      if (pushToTalk) {
        if (state === "down") return setMic(true);
        if (state === "up") return setMic(false);
        return micQueue;
      }
      return state === "down" || state === "press"
        ? setMic("toggle")
        : micQueue;
    },
    setPushToTalk(on) {
      pushToTalk = on === true;
      if (playerReady()) mpv({ op: "mic", on: micOn, ptt: pushToTalk });
      if (pushToTalk) setMic(false);
      changed();
    },
    // The panel's "Show player": bring mpv back, or reopen the host's episode in it.
    showPlayer() {
      if (localMedia) mpv({ op: "raise" });
      else if (canOpenEpisode())
        onLoadMedia(amHost() ? closedMedia : hostMedia);
    },
    setVolume(identity, value) {
      const v = Math.min(1, Math.max(0, Number(value) || 0));
      volumes.set(identity, v);
      room?.remoteParticipants.get(identity)?.setVolume(v);
      changed();
    },
    // Resolves when every message so far has been sent and handled.
    whenIdle: () => Promise.all([inQueue, outQueue, micQueue]),
    // switching: mpv closed only to open the next or previous episode.
    localPlayerClosed({ switching = false } = {}) {
      if (amHost() && localMedia && !switching) publish({ type: "stop" });
      closedMedia = localMedia || closedMedia;
      localMedia = null;
      progress = null;
      if (pushToTalk) setMic(false); // T can't be released in a closed player
      changed();
    },
  };
}
