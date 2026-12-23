import test from "node:test";
import assert from "node:assert/strict";
import { createSession } from "./session.js";
import { encodeMessage, decodeMessage } from "./protocol.js";
import { makeRoomKey } from "./link.js";

const ROOM = "AbCdEfGhIjKlMnOpQrStUv";
const GCM = 1;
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
  class Room {
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.sent = [];
      this.remoteParticipants = new Map();
      this.localParticipant = {
        identity: "me",
        name: "Me",
        attributes: {},
        publishData: async (bytes) => this.sent.push(decodeMessage(bytes)),
      };
      rooms.push(this);
    }
    on(event, fn) {
      (this.handlers[event] ||= []).push(fn);
      return this;
    }
    emit(event, ...args) {
      for (const fn of this.handlers[event] || []) fn(...args);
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
      const p = { identity, name, attributes: host ? { host: "true" } : {} };
      this.remoteParticipants.set(identity, p);
      this.emit("participantConnected", p);
      return p;
    }
    receive(from, msg, encryptionType = GCM) {
      this.emit(
        "dataReceived",
        encodeMessage(msg),
        from,
        0,
        undefined,
        encryptionType,
      );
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
    lk: {
      Room,
      ExternalE2EEKeyProvider,
      makeWorker: () => ({ worker: true }),
      RoomEvent: {
        DataReceived: "dataReceived",
        ParticipantConnected: "participantConnected",
        ParticipantDisconnected: "participantDisconnected",
        ParticipantAttributesChanged: "participantAttributesChanged",
        Disconnected: "disconnected",
        EncryptionError: "encryptionError",
      },
      Encryption_Type: { NONE: 0, GCM: 1 },
      DisconnectReason: {
        CLIENT_INITIATED: 1,
        PARTICIPANT_REMOVED: 4,
        ROOM_DELETED: 5,
      },
    },
  };
}

function setup() {
  const { lk, rooms } = fakeLivekit();
  const calls = { api: [], mpv: [], loads: [], inRoom: [] };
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
    mpv: async (action) => calls.mpv.push(action),
    onLoadMedia: (m) => calls.loads.push(m),
    setInRoom: (v) => calls.inRoom.push(v),
    onChange: () => {},
    now: () => clock,
    setInterval: (fn) => (timers.push(fn), timers.length),
    clearInterval: () => {},
  });
  return {
    session,
    calls,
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
  assert.match(room.options.encryption.keyProvider.key, /^[A-Za-z0-9_-]{43}$/);
  const st = s.session.state();
  assert.equal(st.status, "connected");
  assert.ok(
    st.link.startsWith(
      `strawverse://watch-together/${ROOM}?k=${room.options.encryption.keyProvider.key}&s=`,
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
  assert.equal(s.room().options.encryption.keyProvider.key, key);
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
  assert.deepEqual(room.sent.at(-1), { type: "load", media });
  s.session.localProgress({ currentTime: 30, paused: false });
  s.tick(1000);
  const tick = room.sent.at(-1);
  assert.equal(tick.type, "tick");
  assert.equal(tick.playing, true);
  assert.ok(Math.abs(tick.t - 31) < 0.01, String(tick.t));
  // pausing is sent at once
  s.session.localProgress({ currentTime: 31.2, paused: true });
  assert.deepEqual(room.sent.at(-1), { type: "tick", t: 31.2, playing: false });
  // a newcomer gets the episode again
  room.addPerson("p2", "Bob");
  assert.deepEqual(room.sent.at(-1), { type: "load", media });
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
  assert.deepEqual(s.room().sent, []);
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
  room.receive(host, { type: "load", media });
  assert.deepEqual(s.calls.loads, [media]);
  room.receive(host, { type: "load", media }); // same episode again: not reopened
  assert.equal(s.calls.loads.length, 1);
  // no player open yet: ticks are ignored
  room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, []);
  s.session.localLoad(media);
  s.session.localProgress({ currentTime: 5, paused: true });
  room.receive(host, { type: "tick", t: 100, playing: true });
  assert.deepEqual(s.calls.mpv, [{ op: "play" }, { op: "seek", t: 100 }]);
});

test("guest: ignores sync from people who aren't host, and anything unencrypted", async () => {
  const s = setup();
  await s.session.join({
    link: `strawverse://watch-together/${ROOM}?k=${makeRoomKey()}`,
    defaultServer: "http://wt",
    name: "Bob",
  });
  const room = s.room();
  const guest = room.addPerson("g", "Eve");
  const host = room.addPerson("h", "Ann", true);
  room.receive(guest, { type: "load", media });
  room.receive(host, { type: "load", media }, 0);
  room.receive(undefined, { type: "load", media });
  assert.deepEqual(s.calls.loads, []);
  // host hand-over: Eve becomes host and is followed from then on
  room.makeHost(guest);
  room.receive(guest, { type: "load", media });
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
  room.receive(host, { type: "load", media });
  s.session.localLoad({ ...media, ep: "show-1|4" });
  s.session.localProgress({ currentTime: 5, paused: false });
  room.receive(host, { type: "tick", t: 100, playing: true });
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
  assert.deepEqual(room.sent.at(-1), { type: "chat", text: "hello" });
  s.session.localLoad(media);
  room.receive(ann, { type: "chat", text: "hey Bob" });
  assert.deepEqual(s.calls.mpv.at(-1), { op: "osd", text: "Ann: hey Bob" });
  const texts = s.session
    .state()
    .messages.filter((m) => !m.system)
    .map((m) => `${m.name}: ${m.text}`);
  assert.deepEqual(texts, ["Me: hello", "Ann: hey Bob"]);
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
  s.room().emit("encryptionError", new Error("decrypt"), "h");
  s.room().emit("encryptionError", new Error("decrypt"), "h");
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
