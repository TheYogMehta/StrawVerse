import test from "node:test";
import assert from "node:assert/strict";
import { createSession } from "./session.js";
import { encodeMessage, decodeMessage } from "./protocol.js";
import { makeRoomKey } from "./link.js";
import { deriveDataKey, seal, open } from "./crypto.js";

const ROOM = "AbCdEfGhIjKlMnOpQrStUv";
const media = {
  id: "show-1",
  ep: "show-1|3",
  epNum: 3,
  season: 1,
  type: "Anime",
  provider: "P",
  subdub: "sub",
  title: "Show",
  image: "",
  malid: "",
  isSingleMovie: false,
};

// Just enough of livekit-client for the session.
function fakeLivekit() {
  const rooms = [];
  const audio = [];
  class Room {
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.sentRaw = [];
      this.remoteParticipants = new Map();
      this.localParticipant = {
        identity: "me",
        name: "Me",
        attributes: {},
        publishData: async (bytes) => this.sentRaw.push(bytes),
        isMicrophoneEnabled: false,
        micCalls: [],
        micError: null,
        micGate: null, // a promise the next mic change waits for
        setMicrophoneEnabled: async (on, opts) => {
          this.localParticipant.micCalls.push([on, opts]);
          await this.localParticipant.micGate;
          if (this.localParticipant.micError)
            throw this.localParticipant.micError;
          this.localParticipant.isMicrophoneEnabled = on;
        },
      };
      rooms.push(this);
    }
    on(event, fn) {
      (this.handlers[event] ||= []).push(fn);
      return this;
    }
    emit(event, ...args) {
      return Promise.all((this.handlers[event] || []).map((fn) => fn(...args)));
    }
    async setE2EEEnabled(on) {
      this.e2ee = on;
    }
    async connect(url, token) {
      this.connectedWith = { url, token };
    }
    async disconnect() {
      this.emit("disconnected", 1);
    }
    // test helpers
    addPerson(identity, name, host = false) {
      const p = {
        identity,
        name,
        attributes: host ? { host: "true" } : {},
        isMicrophoneEnabled: false,
        volumes: [],
        setVolume(v) {
          this.volumes.push(v);
        },
      };
      this.remoteParticipants.set(identity, p);
      this.emit("participantConnected", p);
      return p;
    }
    dataKey() {
      return deriveDataKey(this.options.e2ee.keyProvider.key);
    }
    // What we published, opened with the room key.
    async sent() {
      const key = await this.dataKey();
      const out = [];
      for (const b of this.sentRaw)
        out.push(decodeMessage((await open(key, b, `${ROOM}|me`)).bytes));
      return out;
    }
    async lastSent() {
      return (await this.sent()).at(-1);
    }
    // A message from someone in the room; `plain` sends it unencrypted, `key` with another key.
    async receive(from, msg, { plain = false, key } = {}) {
      const bytes = encodeMessage(msg);
      const payload = plain
        ? bytes
        : await seal(
            key || (await this.dataKey()),
            bytes,
            `${ROOM}|${from?.identity || "x"}`,
            (this.seq = (this.seq || 0) + 1),
          );
      await this.emit("dataReceived", payload, from, 0, undefined, 0);
      return payload;
    }
    makeHost(p) {
      p.attributes = { host: "true" };
      this.emit("participantAttributesChanged", p.attributes, p);
    }
  }
  class ExternalE2EEKeyProvider {
    async setKey(key) {
      this.key = key;
    }
  }
  return {
    rooms,
    audio,
    lk: {
      Room,
      ExternalE2EEKeyProvider,
      makeWorker: () => ({ worker: true }),
      playAudio: (track) => audio.push(["play", track.sid]),
      stopAudio: (track) => audio.push(["stop", track.sid]),
      RoomEvent: {
        TrackSubscribed: "trackSubscribed",
        TrackUnsubscribed: "trackUnsubscribed",
        TrackMuted: "trackMuted",
        TrackUnmuted: "trackUnmuted",
        ActiveSpeakersChanged: "activeSpeakersChanged",
        DataReceived: "dataReceived",
        ParticipantConnected: "participantConnected",
        ParticipantDisconnected: "participantDisconnected",
        ParticipantAttributesChanged: "participantAttributesChanged",
        Disconnected: "disconnected",
        EncryptionError: "encryptionError",
      },
      DisconnectReason: {
        CLIENT_INITIATED: 1,
        PARTICIPANT_REMOVED: 4,
        ROOM_DELETED: 5,
      },
    },
  };
}

const UI_OPS = new Set(["room", "chat", "mic", "raise"]);
const THEME = {
  accent: "#7c3aed",
  text: "#f3f4f6",
  muted: "#9ca3af",
  bg: "#16181f",
  live: "#ef4444",
};

function setup() {
  const { lk, rooms, audio } = fakeLivekit();
  // mpv: playback commands; ui: what the player draws (chat, mic, room).
  const calls = {
    api: [],
    mpv: [],
    ui: [],
    loads: [],
    inRoom: [],
    changes: 0,
  };
  const entered = {
    identity: "me",
    secret: "sec",
    token: "tok",
    livekitUrl: "ws://lk",
  };
  const api = () => ({
    create: async (name) => (
      calls.api.push(["create", name]),
      { roomId: ROOM, ...entered }
    ),
    join: async (roomId, name) => (
      calls.api.push(["join", roomId, name]),
      entered
    ),
    kick: async (...a) => calls.api.push(["kick", ...a]),
    end: async (...a) => calls.api.push(["end", ...a]),
  });
  let clock = 1_000_000;
  const timers = [];
  const session = createSession({
    lk,
    api,
    mpv: async (action) =>
      (UI_OPS.has(action.op) ? calls.ui : calls.mpv).push(action),
    theme: () => THEME,
    onLoadMedia: (m) => calls.loads.push(m),
    setInRoom: (v) => calls.inRoom.push(v),
    onChange: () => calls.changes++,
    now: () => clock,
    setInterval: (fn) => (timers.push(fn), timers.length),
    clearInterval: () => {},
  });
  return {
    session,
    calls,
    audio,
    idle: () => session.whenIdle(),
    room: () => rooms.at(-1),
    tick: (ms = 1000) => {
      clock += ms;
      for (const fn of timers) fn();
    },
    advance: (ms) => (clock += ms),
  };
}

test("create: makes a room, connects with encryption on and builds the link", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt.local:7890", name: "Ann" });
  const room = s.room();
  assert.deepEqual(s.calls.api, [["create", "Ann"]]);
  assert.equal(room.e2ee, true);
  assert.deepEqual(room.connectedWith, { url: "ws://lk", token: "tok" });
  assert.match(room.options.e2ee.keyProvider.key, /^[A-Za-z0-9_-]{43}$/);
  const st = s.session.state();
  assert.equal(st.status, "connected");
  assert.ok(
    st.link.startsWith(
      `strawverse://watch-together/${ROOM}?k=${room.options.e2ee.keyProvider.key}&s=`,
    ),
  );
  assert.deepEqual(s.calls.inRoom, [true]);
});

test("join: uses the key and server from the link", async () => {
  const s = setup();
  const key = makeRoomKey();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${key}&s=http%3A%2F%2Fwt.local`,
    defaultServer: "",
    name: "Bob",
  });
  assert.deepEqual(s.calls.api, [["join", ROOM, "Bob"]]);
  assert.equal(s.room().options.e2ee.keyProvider.key, key);
});

test("join: a link without a server needs a server set", async () => {
  const s = setup();
  await assert.rejects(
    s.session.join({
      link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
      defaultServer: "",
      name: "Bob",
    }),
    /server/i,
  );
  assert.equal(s.session.state().status, "idle");
});

test("host: shares the episode and ticks while playing", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt", name: "Ann" });
  const room = s.room();
  room.localParticipant.attributes = { host: "true" };
  room.emit(
    "participantAttributesChanged",
    room.localParticipant.attributes,
    room.localParticipant,
  );
  s.session.localLoad(media);
  await s.idle();
  assert.deepEqual(await room.lastSent(), { type: "load", media });
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 30, paused: false });
  s.tick(1000);
  await s.idle();
  const tick = await room.lastSent();
  assert.equal(tick.type, "tick");
  assert.equal(tick.playing, true);
  assert.ok(Math.abs(tick.t - 31) < 0.01, String(tick.t));
  // pausing is sent at once
  s.session.localProgress({ currentTime: 31.2, paused: true });
  await s.idle();
  assert.deepEqual(await room.lastSent(), {
    type: "tick",
    t: 31.2,
    playing: false,
    speed: 1,
  });
  // a newcomer gets the episode again
  room.addPerson("p2", "Bob");
  await s.idle();
  assert.deepEqual(await room.lastSent(), { type: "load", media });
});

test("guest: sends no ticks", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  s.session.localLoad(media);
  s.session.localProgress({ currentTime: 30, paused: false });
  s.tick(1000);
  await s.idle();
  assert.deepEqual(s.room().sentRaw, []);
});

test("guest: follows the host's episode, play state and time", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  assert.deepEqual(s.calls.loads, [media]);
  await room.receive(host, { type: "load", media }); // same episode again: not reopened
  assert.equal(s.calls.loads.length, 1);
  // no player open yet: ticks are ignored
  await room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, []);
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 5, paused: true });
  await room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, [{ op: "play" }, { op: "seek", t: 100 }]);
});

test("guest: ignores sync from people who aren't host, relabelled or unencrypted data", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const guest = room.addPerson("g", "Eve");
  const host = room.addPerson("h", "Ann", true);
  await room.receive(guest, { type: "load", media });
  await room.receive(host, { type: "load", media }, { plain: true });
  await room.receive(undefined, { type: "load", media });
  // a guest's message relabelled by the server as the host's doesn't open
  const relabelled = await seal(
    await room.dataKey(),
    encodeMessage({ type: "load", media }),
    `${ROOM}|g`,
    99,
  );
  await room.emit("dataReceived", relabelled, host, 0, undefined, 0);
  assert.deepEqual(s.calls.loads, []);
  // host hand-over: Eve becomes host and is followed from then on
  room.makeHost(guest);
  await room.receive(guest, { type: "load", media });
  assert.deepEqual(s.calls.loads, [media]);
});

test("guest: ticks for another episode than ours are ignored", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad({ ...media, ep: "show-1|4" });
  s.session.localProgress({ currentTime: 5, paused: false });
  await room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, []);
});

test("chat: sent, received, shown in mpv and in the list", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  await s.session.sendChat("  hello  ");
  await s.idle();
  assert.deepEqual(await room.lastSent(), { type: "chat", text: "hello" });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await room.receive(ann, { type: "chat", text: "hey Bob" });
  assert.deepEqual(s.calls.ui.at(-1), {
    op: "chat",
    kind: "chat",
    name: "Ann",
    text: "hey Bob",
  });
  await s.session.sendChat("hi Ann");
  assert.deepEqual(s.calls.ui.at(-1), {
    op: "chat",
    kind: "own",
    name: "Me",
    text: "hi Ann",
  });
  const texts = s.session
    .state()
    .messages.filter((m) => !m.system)
    .map((m) => `${m.name}: ${m.text}`);
  assert.deepEqual(texts, ["Me: hello", "Ann: hey Bob", "Me: hi Ann"]);
});

test("people list marks the host and me", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt", name: "Ann" });
  const room = s.room();
  room.addPerson("p2", "Bob");
  const people = s.session.state().people;
  assert.deepEqual(
    people.map((p) => [p.name, p.isHost, p.isLocal]),
    [
      ["Me", false, true],
      ["Bob", false, false],
    ],
  );
  room.makeHost(room.localParticipant);
  assert.equal(s.session.state().isHost, true);
});

test("kick and end go to the room service with our secret", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt", name: "Ann" });
  await s.session.kick("p2");
  await s.session.end();
  assert.deepEqual(s.calls.api.slice(1), [
    ["kick", ROOM, "sec", "p2"],
    ["end", ROOM, "sec"],
  ]);
});

test("removed, ended and wrong-key cases tell the user", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const other = await deriveDataKey(makeRoomKey());
  const ann = s.room().addPerson("h", "Ann", true);
  await s.room().receive(ann, { type: "chat", text: "secret" }, { key: other });
  await s.room().receive(ann, { type: "chat", text: "secret" }, { key: other });
  assert.ok(!s.session.state().messages.some((m) => m.text === "secret"));
  const keyNotes = s.session
    .state()
    .messages.filter((m) => m.system && /key/.test(m.text));
  assert.equal(keyNotes.length, 1);
  s.room().emit("disconnected", 4);
  const st = s.session.state();
  assert.equal(st.status, "idle");
  assert.match(st.notice, /removed/);
  assert.deepEqual(s.calls.inRoom, [true, false]);

  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  s.room().emit("disconnected", 5);
  assert.match(s.session.state().notice, /ended/);
});

test("leave disconnects and stops", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt", name: "Ann" });
  await s.session.leave();
  assert.equal(s.session.state().status, "idle");
  assert.equal(s.session.state().notice, "");
});

test("a message from someone not yet listed is handled once they appear", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const sealed = await seal(
    await room.dataKey(),
    encodeMessage({ type: "chat", text: "early" }),
    `${ROOM}|late`,
    1,
  );
  const handled = room.emit(
    "dataReceived",
    sealed,
    undefined,
    0,
    undefined,
    0,
    "late",
  );
  setTimeout(() => room.addPerson("late", "Cid"), 150);
  await handled;
  const msgs = s.session.state().messages.filter((m) => !m.system);
  assert.deepEqual(
    msgs.map((m) => `${m.name}: ${m.text}`),
    ["Cid: early"],
  );
});

test("the old episode's position isn't used until the new file has loaded", async () => {
  const s = setup();
  await s.session.create({ server: "http://wt", name: "Ann" });
  const room = s.room();
  room.makeHost(room.localParticipant);
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 1420, paused: false });
  // switch to the next episode: the old file still reports 1420 s while the new one loads
  const next = { ...media, ep: "show-1|4", epNum: 4 };
  s.session.localLoad(next);
  s.session.localProgress({ currentTime: 1420, paused: true });
  s.tick(1000);
  await s.idle();
  const ticks = (await room.sent()).filter((m) => m.type === "tick");
  assert.deepEqual(ticks, [], "nothing from the old file");
  const before = ticks.length;
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 2, paused: false });
  s.tick(1000);
  await s.idle();
  const after = (await room.sent())
    .filter((m) => m.type === "tick")
    .slice(before);
  assert.ok(
    after.length > 0 && after.every((t) => t.t < 10),
    JSON.stringify(after),
  );
});

test("replayed or other-room messages are dropped", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  const sealed = await room.receive(ann, { type: "chat", text: "once" });
  await room.emit("dataReceived", sealed, ann, 0, undefined, 0);
  const otherRoom = await seal(
    await room.dataKey(),
    encodeMessage({ type: "chat", text: "elsewhere" }),
    `ZZZZZZZZZZZZZZZZZZZZZZ|h`,
    500,
  );
  await room.emit("dataReceived", otherRoom, ann, 0, undefined, 0);
  const texts = s.session
    .state()
    .messages.filter((m) => !m.system)
    .map((m) => m.text);
  assert.deepEqual(texts, ["once"]);
});

// ---- voice ----

async function joined() {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  return s;
}

test("voice: the mic starts off and the headphones tip is shown", async () => {
  const s = await joined();
  assert.equal(s.session.state().micOn, false);
  assert.deepEqual(s.room().localParticipant.micCalls, []);
  assert.ok(
    s.session
      .state()
      .messages.some((m) => m.system && /headphones/i.test(m.text)),
  );
});

test("voice: toggling the mic turns it on with echo cancellation, then off", async () => {
  const s = await joined();
  await s.session.toggleMic();
  const [on, opts] = s.room().localParticipant.micCalls[0];
  assert.equal(on, true);
  assert.equal(opts.echoCancellation, true);
  assert.equal(opts.noiseSuppression, true);
  assert.equal(s.session.state().micOn, true);
  await s.session.toggleMic();
  assert.equal(s.session.state().micOn, false);
});

test("voice: a mic that can't be used is reported and stays off", async () => {
  const s = await joined();
  s.room().localParticipant.micError = new Error("Permission denied");
  await s.session.toggleMic();
  assert.equal(s.session.state().micOn, false);
  assert.ok(
    s.session
      .state()
      .messages.some((m) => m.system && /microphone/i.test(m.text)),
  );
});

test("voice: the talk key toggles, or with push-to-talk works while held", async () => {
  const s = await joined();
  await s.session.talk("down");
  await s.session.talk("up");
  assert.equal(s.session.state().micOn, true, "tap turns it on");
  await s.session.talk("down");
  assert.equal(s.session.state().micOn, false, "next tap turns it off");
  await s.session.talk("up");

  s.session.setPushToTalk(true);
  assert.equal(s.session.state().pushToTalk, true);
  await s.session.talk("down");
  assert.equal(s.session.state().micOn, true, "held: on");
  await s.session.talk("up");
  assert.equal(s.session.state().micOn, false, "released: off");
});

test("voice: switching to push-to-talk turns an open mic off", async () => {
  const s = await joined();
  await s.session.toggleMic();
  s.session.setPushToTalk(true);
  await s.idle();
  assert.equal(s.session.state().micOn, false);
});

test("voice: mic changes show in mpv while the player is open", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await s.session.toggleMic();
  assert.deepEqual(s.calls.ui.at(-1), { op: "mic", on: true, ptt: false });
  await s.session.toggleMic();
  assert.deepEqual(s.calls.ui.at(-1), { op: "mic", on: false, ptt: false });
});

test("voice: others' audio is played and stopped, video never", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  room.emit("trackSubscribed", { kind: "audio", sid: "TR_a" }, {}, ann);
  room.emit("trackSubscribed", { kind: "video", sid: "TR_v" }, {}, ann);
  room.emit("trackUnsubscribed", { kind: "audio", sid: "TR_a" }, {}, ann);
  assert.deepEqual(s.audio, [
    ["play", "TR_a"],
    ["stop", "TR_a"],
  ]);
});

test("voice: who is speaking, whose mic is on, and per-person volume", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  room.addPerson("p3", "Cid");
  ann.isMicrophoneEnabled = true;
  room.emit("trackUnmuted", {}, ann);
  room.emit("activeSpeakersChanged", [ann]);
  const people = () =>
    Object.fromEntries(s.session.state().people.map((p) => [p.name, p]));
  assert.equal(people().Ann.speaking, true);
  assert.equal(people().Ann.micOn, true);
  assert.equal(people().Cid.speaking, false);
  assert.equal(people().Cid.micOn, false);
  s.session.setVolume("h", 0.4);
  s.session.setVolume("h", 7);
  assert.deepEqual(ann.volumes, [0.4, 1]);
  assert.equal(people().Ann.volume, 1);
  assert.equal(people().Cid.volume, 1);
  room.emit("activeSpeakersChanged", []);
  assert.equal(people().Ann.speaking, false);
});

test("voice: leaving resets the mic state", async () => {
  const s = await joined();
  await s.session.toggleMic();
  await s.session.leave();
  assert.equal(s.session.state().micOn, false);
});

test("voice: nobody shows as speaking with their mic off", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  await s.session.toggleMic();
  ann.isMicrophoneEnabled = true;
  room.emit("activeSpeakersChanged", [room.localParticipant, ann]);
  await s.session.toggleMic();
  ann.isMicrophoneEnabled = false;
  room.emit("trackMuted", {}, ann);
  const people = s.session.state().people;
  assert.deepEqual(
    people.map((p) => [p.name, p.speaking]),
    [
      ["Me", false],
      ["Ann", false],
    ],
  );
});

test("voice: muting releases the microphone, not just silences it", async () => {
  const s = await joined();
  assert.equal(s.room().options.publishDefaults?.stopMicTrackOnMute, true);
});

test("voice: micOff turns the mic off (window hidden)", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await s.session.toggleMic();
  await s.session.micOff();
  assert.equal(s.session.state().micOn, false);
  assert.deepEqual(s.calls.ui.at(-1), { op: "mic", on: false, ptt: false });
});

test("voice: closing the player lets go of push-to-talk", async () => {
  const s = await joined();
  s.session.setPushToTalk(true);
  await s.session.talk("down");
  s.session.localPlayerClosed();
  await s.idle();
  assert.equal(s.session.state().micOn, false);
});

test("voice: leaving while the mic is still starting", async () => {
  for (const fails of [false, true]) {
    const s = await joined();
    const lp = s.room().localParticipant;
    let release;
    lp.micGate = new Promise((r) => (release = r));
    if (fails)
      lp.micError = new Error("cannot publish track when not connected");
    const pending = s.session.toggleMic();
    while (!lp.micCalls.length) await new Promise((r) => setTimeout(r, 0));
    await s.session.leave();
    release();
    await pending;
    assert.equal(s.session.state().micOn, false);
    assert.ok(
      !s.session
        .state()
        .messages.some((m) => /use your microphone/.test(m.text)),
      "no error from the old room",
    );
  }
});

test("voice: someone's first mic-on updates the list", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  const before = s.calls.changes;
  ann.isMicrophoneEnabled = true;
  room.emit("trackSubscribed", { kind: "audio", sid: "TR_a" }, {}, ann);
  assert.ok(s.calls.changes > before, "subscribed re-renders");
  const mid = s.calls.changes;
  ann.isMicrophoneEnabled = false;
  room.emit("trackUnsubscribed", { kind: "audio", sid: "TR_a" }, {}, ann);
  assert.ok(s.calls.changes > mid, "unsubscribed re-renders");
});

test("joins and leaves are told in the chat and in mpv", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  const room = s.room();
  const cid = room.addPerson("p3", "Cid");
  room.remoteParticipants.delete("p3");
  room.emit("participantDisconnected", cid);
  const notes = s.session
    .state()
    .messages.filter((m) => m.system && !/headphones/i.test(m.text))
    .map((m) => m.text);
  assert.deepEqual(notes, ["Cid joined", "Cid left"]);
  assert.deepEqual(
    s.calls.ui
      .filter((a) => a.op === "chat" && / (joined|left)$/.test(a.text))
      .map((a) => [a.kind, a.text]),
    [
      ["system", "Cid joined"],
      ["system", "Cid left"],
    ],
  );
});

test("an episode whose player never opened is opened again when the host shares it", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  s.session.localLoad(media); // our player was asked to open it, then failed
  await room.receive(ann, { type: "load", media });
  assert.equal(s.calls.loads.length, 1, "asked to open it again");

  s.session.localFileLoaded(); // this time it opened
  await room.receive(ann, { type: "load", media: { ...media, ep: "other" } });
  await room.receive(ann, { type: "load", media });
  assert.equal(s.calls.loads.length, 2, "already open: not opened twice");
});

// ---- playback speed ----

async function hosting() {
  const s = await joined();
  const room = s.room();
  room.localParticipant.attributes = { host: "true" };
  room.emit(
    "participantAttributesChanged",
    room.localParticipant.attributes,
    room.localParticipant,
  );
  s.session.localLoad(media);
  s.session.localFileLoaded();
  return s;
}

test("speed: the host sends its speed, at once when it changes", async () => {
  const s = await hosting();
  s.session.localProgress({ currentTime: 30, paused: false });
  s.session.localSpeed(2);
  await s.idle();
  const now = await s.room().lastSent();
  assert.equal(now.type, "tick");
  assert.equal(now.speed, 2);
  s.tick(1000);
  await s.idle();
  const later = await s.room().lastSent();
  assert.equal(later.speed, 2);
  assert.ok(Math.abs(later.t - 32) < 0.01, `2 s of video in 1 s: ${later.t}`);
});

test("speed: a guest follows the host's speed and syncs with it", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 100, paused: false });
  await room.receive(host, { type: "tick", t: 100, playing: true, speed: 2 });
  assert.deepEqual(s.calls.mpv, [{ op: "speed", value: 2 }]);
  // our own report of the new speed doesn't send anything back
  s.session.localSpeed(2);
  // 1.5 s later at 2x we're at 103 like the host: no seek
  s.tick(1500);
  s.session.localProgress({ currentTime: 103, paused: false });
  await room.receive(host, { type: "tick", t: 103, playing: true, speed: 2 });
  assert.deepEqual(s.calls.mpv, [{ op: "speed", value: 2 }]);
  // the guest changes speed in mpv: put back to the host's
  s.session.localSpeed(1);
  await room.receive(host, { type: "tick", t: 103, playing: true, speed: 2 });
  assert.deepEqual(s.calls.mpv.at(-1), { op: "speed", value: 2 });
  assert.deepEqual(s.room().sentRaw, [], "guests send no ticks");
});

test("speed: ticks without a speed (older hosts) leave it alone", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localSpeed(1.5);
  s.session.localProgress({ currentTime: 100, paused: false });
  await room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, []);
});

// ---- the host's player closes ----

test("host: closing the player stops everyone's player", async () => {
  const s = await hosting();
  s.session.localProgress({ currentTime: 50, paused: false });
  s.session.localPlayerClosed();
  await s.idle();
  assert.deepEqual(await s.room().lastSent(), { type: "stop" });
});

test("host: moving to the next episode doesn't stop anyone", async () => {
  const s = await hosting();
  s.session.localProgress({ currentTime: 50, paused: false });
  await s.idle();
  const before = s.room().sentRaw.length;
  s.session.localPlayerClosed({ switching: true });
  await s.idle();
  assert.equal(s.room().sentRaw.length, before);
});

test("guest: the host's stop closes our player, and the episode can be shared again", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await room.receive(host, { type: "stop" });
  assert.deepEqual(s.calls.mpv, [{ op: "quit" }]);
  assert.ok(
    s.session
      .state()
      .messages.some((m) => m.system && /closed the player/.test(m.text)),
  );
  s.session.localPlayerClosed();
  await room.receive(host, { type: "load", media });
  assert.equal(s.calls.loads.length, 2, "same episode opens again");
});

test("guest: only the host can stop players", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  const bob = room.addPerson("p3", "Bob");
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await room.receive(bob, { type: "stop" });
  assert.deepEqual(s.calls.mpv, []);
});

test("speed: a guest can't change it away from the host's", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 100, paused: false });
  await room.receive(host, { type: "tick", t: 100, playing: true, speed: 2 });
  s.session.localSpeed(2); // mpv reports what we set
  s.calls.mpv.length = 0;
  s.session.localSpeed(1.25); // the guest presses < in mpv
  assert.deepEqual(s.calls.mpv, [
    { op: "speed", value: 2 },
    { op: "osd", text: "Speed follows the host (2x)" },
  ]);
});

test("guest: pauses when the host goes quiet while playing", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 100, paused: false });
  await room.receive(host, { type: "tick", t: 100, playing: true });
  s.tick(1000);
  s.tick(1000);
  s.tick(1000);
  assert.deepEqual(s.calls.mpv, [], "3 s of quiet is fine");
  s.tick(1000);
  s.tick(1000);
  assert.deepEqual(s.calls.mpv, [{ op: "pause" }]);
  assert.deepEqual(s.calls.ui.at(-1), {
    op: "chat",
    kind: "system",
    name: "",
    text: "The host stopped playing",
  });
  s.tick(1000);
  assert.equal(s.calls.mpv.length, 1, "only once");
  // the host plays again: we follow
  await room.receive(host, { type: "tick", t: 104, playing: true });
  assert.deepEqual(s.calls.mpv[1], { op: "play" });
});

test("guest: a paused guest isn't told anything when the host goes quiet", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localProgress({ currentTime: 100, paused: true });
  await room.receive(host, { type: "tick", t: 100, playing: false });
  for (let i = 0; i < 10; i++) s.tick(1000);
  assert.deepEqual(s.calls.mpv, []);
});

// ---- chat and mic drawn in the player ----

test("player: once the file is open it gets the room, theme, mic and recent chat", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  for (let i = 1; i <= 10; i++)
    await room.receive(ann, { type: "chat", text: `m${i}` });
  s.tick(60_000); // older than the player's pop-up time
  s.session.localLoad(media);
  assert.deepEqual(s.calls.ui, [], "nothing before mpv has the file");
  s.session.localFileLoaded();
  assert.deepEqual(s.calls.ui.slice(0, 2), [
    { op: "room", on: true, theme: THEME },
    { op: "mic", on: false, ptt: false, quiet: true },
  ]);
  const history = s.calls.ui.slice(2);
  assert.equal(history.length, 8, "the last 8 messages");
  assert.ok(history.every((a) => a.op === "chat" && a.history === true));
  assert.deepEqual(history.at(-1), {
    op: "chat",
    kind: "chat",
    name: "Ann",
    text: "m10",
    history: true,
  });
});

test("player: joining a room while the player is already open sets it up", async () => {
  const s = setup();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  assert.deepEqual(s.calls.ui, [], "not in a room yet");
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  assert.deepEqual(s.calls.ui[0], { op: "room", on: true, theme: THEME });
});

test("player: leaving the room clears it from the player", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  await s.session.leave();
  assert.deepEqual(s.calls.ui.at(-1), { op: "room", on: false });
});

test("player: push to talk shows in the player's mic badge", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.setPushToTalk(true);
  await s.idle();
  assert.deepEqual(s.calls.ui.at(-1), { op: "mic", on: false, ptt: true });
});

test("show player: brings an open player to the front", async () => {
  const s = await joined();
  const before = s.calls.changes;
  s.session.localLoad(media);
  assert.ok(s.calls.changes > before, "the panel is redrawn");
  s.session.localFileLoaded();
  assert.equal(s.session.state().playerOpen, true);
  s.session.showPlayer();
  assert.deepEqual(s.calls.ui.at(-1), { op: "raise" });
});

test("show player: reopens the host's episode after the player was closed", async () => {
  const s = await joined();
  const room = s.room();
  const host = room.addPerson("h", "Ann", true);
  await room.receive(host, { type: "load", media });
  s.session.localLoad(media);
  s.session.localFileLoaded();
  const before = s.calls.changes;
  s.session.localPlayerClosed();
  assert.ok(s.calls.changes > before, "the panel is redrawn");
  assert.equal(s.session.state().canOpenEpisode, true);
  s.session.showPlayer();
  assert.deepEqual(s.calls.loads, [media, media]);
});

test("show player: nothing to show without a player or a host episode", async () => {
  const s = await joined();
  assert.equal(s.session.state().playerOpen, false);
  assert.equal(s.session.state().canOpenEpisode, false);
  s.session.showPlayer();
  assert.deepEqual(s.calls.ui, []);
  assert.deepEqual(s.calls.loads, []);
});

test("player: leaving while the next episode is still loading clears the player", async () => {
  const s = await joined();
  s.session.localLoad(media);
  s.session.localFileLoaded();
  s.session.localLoad({ ...media, episodeId: "show-1|4", episode: 4 });
  await s.session.leave();
  assert.deepEqual(s.calls.ui.at(-1), { op: "room", on: false });
});

test("chat: nothing is sent or shown as sent outside a room", async () => {
  const s = await joined();
  await s.session.leave();
  const before = s.session.state().messages.length;
  await assert.rejects(() => s.session.sendChat("anyone?"));
  assert.equal(s.session.state().messages.length, before);
});

test("player: chat from while the next episode loaded still pops up", async () => {
  const s = await joined();
  const room = s.room();
  const ann = room.addPerson("h", "Ann", true);
  await room.receive(ann, { type: "chat", text: "old" });
  s.tick(60_000);
  s.session.localLoad(media);
  await room.receive(ann, { type: "chat", text: "during load" });
  s.session.localFileLoaded();
  const chats = s.calls.ui.filter((a) => a.op === "chat");
  assert.equal(chats.find((a) => a.text === "old").history, true);
  assert.equal(chats.find((a) => a.text === "during load").history, undefined);
});

test("show player: the host can reopen the episode after closing the player", async () => {
  const s = await hosting();
  s.session.localPlayerClosed();
  assert.equal(s.session.state().canOpenEpisode, true);
  s.session.showPlayer();
  assert.deepEqual(s.calls.loads, [media]);
});
