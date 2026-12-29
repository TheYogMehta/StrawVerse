const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, fakeLivekit } = require("./helpers");
const { createRoomStore } = require("../rooms");

// Identities the service marked as host, in order.
const hostMarks = (livekit) =>
  livekit.calls.filter((c) => c[0] === "updateParticipant" && c[3]?.attributes?.host === "true").map((c) => c[2]);

async function roomWithGuests(t, guests = 1, options = {}) {
  const store = createRoomStore();
  const app = await startApp(t, { store, ...options });
  const host = (await app.call("POST", "/rooms", { name: "Host" })).body;
  const others = [];
  for (let i = 0; i < guests; i++) {
    others.push((await app.call("POST", `/rooms/${host.roomId}/join`, { name: `G${i}` })).body);
  }
  const hook = (event, identity, roomName = host.roomId) =>
    app.call("POST", "/livekit-webhook", { event, room: { name: roomName }, participant: identity ? { identity } : undefined }, { authorization: "good" });
  return { ...app, store, host, guests: others, roomId: host.roomId, hook };
}

test("host kicks a guest", async (t) => {
  const { call, livekit, store, host, guests, roomId } = await roomWithGuests(t, 1);
  const r = await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: guests[0].identity });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.deepEqual(livekit.calls.find((c) => c[0] === "removeParticipant"), ["removeParticipant", roomId, guests[0].identity]);
  assert.equal(store.findBySecret(roomId, guests[0].secret), null);
  assert.equal(store.size(roomId), 1);
});

test("kicking someone who never connected is fine", async (t) => {
  const livekit = fakeLivekit();
  livekit.failRemoveWith = Object.assign(new Error("participant not found"), { status: 404, code: "not_found" });
  const { call, host, guests, roomId } = await roomWithGuests(t, 1, { livekit });
  const r = await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: guests[0].identity });
  assert.equal(r.status, 200);
});

test("kick when LiveKit is down → 502", async (t) => {
  const livekit = fakeLivekit();
  livekit.failRemoveWith = new Error("connect ECONNREFUSED");
  const { call, host, guests, roomId } = await roomWithGuests(t, 1, { livekit });
  const r = await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: guests[0].identity });
  assert.equal(r.status, 502);
});

test("guest can't kick or end; secrets don't cross rooms", async (t) => {
  const a = await roomWithGuests(t, 1);
  const g = a.guests[0];
  assert.equal((await a.call("POST", `/rooms/${a.roomId}/kick`, { secret: g.secret, identity: a.host.identity })).body.error, "not_host");
  assert.equal((await a.call("POST", `/rooms/${a.roomId}/end`, { secret: g.secret })).status, 403);
  const other = (await a.call("POST", "/rooms", {})).body;
  assert.equal((await a.call("POST", `/rooms/${other.roomId}/end`, { secret: a.host.secret })).status, 403);
  assert.equal((await a.call("POST", `/rooms/${a.roomId}/end`, {})).status, 403);
  assert.equal((await a.call("POST", `/rooms/${"B".repeat(22)}/end`, { secret: a.host.secret })).status, 403);
  assert.equal(a.livekit.count("deleteRoom"), 0);
  assert.equal(a.livekit.count("removeParticipant"), 0);
});

test("host can't kick self; unknown target → 404", async (t) => {
  const { call, host, roomId } = await roomWithGuests(t, 0);
  assert.equal((await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: host.identity })).body.error, "cannot_kick_self");
  const r = await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: "u_nobody" });
  assert.equal(r.status, 404);
  assert.equal(r.body.error, "participant_not_found");
});

test("end deletes the room", async (t) => {
  const { call, livekit, host, roomId } = await roomWithGuests(t, 1);
  const r = await call("POST", `/rooms/${roomId}/end`, { secret: host.secret });
  assert.equal(r.status, 200);
  assert.deepEqual(livekit.calls.find((c) => c[0] === "deleteRoom"), ["deleteRoom", roomId]);
  assert.equal((await call("POST", `/rooms/${roomId}/join`, {})).status, 404);
});

test("host leaving promotes the next connected participant", async (t) => {
  const { call, livekit, host, guests, roomId, hook } = await roomWithGuests(t, 2);
  await hook("participant_joined", host.identity);
  await hook("participant_joined", guests[0].identity);
  await hook("participant_joined", guests[1].identity);
  assert.equal((await hook("participant_left", host.identity)).status, 200);
  assert.deepEqual(hostMarks(livekit), [host.identity, guests[0].identity]);
  const r = await call("POST", `/rooms/${roomId}/kick`, { secret: guests[0].secret, identity: guests[1].identity });
  assert.equal(r.status, 200);
});

test("host leaving with only never-connected guests promotes nobody, until one connects", async (t) => {
  const { livekit, host, guests, hook, roomId } = await roomWithGuests(t, 1);
  await hook("participant_joined", host.identity);
  await hook("participant_left", host.identity);
  assert.deepEqual(hostMarks(livekit), [host.identity]);
  await hook("participant_joined", guests[0].identity);
  assert.deepEqual(hostMarks(livekit), [host.identity, guests[0].identity]);
});

test("a guest leaving frees a seat", async (t) => {
  const { call, host, guests, roomId, hook } = await roomWithGuests(t, 1, { maxParticipants: 2 });
  await hook("participant_joined", host.identity);
  await hook("participant_joined", guests[0].identity);
  assert.equal((await call("POST", `/rooms/${roomId}/join`, {})).status, 409);
  await hook("participant_left", guests[0].identity);
  assert.equal((await call("POST", `/rooms/${roomId}/join`, {})).status, 200);
});

test("room_finished forgets the room", async (t) => {
  const { call, roomId, hook } = await roomWithGuests(t, 0);
  assert.equal((await hook("room_finished")).status, 200);
  assert.equal((await call("POST", `/rooms/${roomId}/join`, {})).status, 404);
});

test("webhooks for unknown rooms or other events are ignored", async (t) => {
  const { livekit, hook } = await roomWithGuests(t, 0);
  assert.equal((await hook("participant_left", "u_x", "C".repeat(22))).status, 200);
  assert.equal((await hook("participant_joined", "u_x", "C".repeat(22))).status, 200);
  assert.equal((await hook("track_published", "u_x")).status, 200);
  assert.equal((await hook("participant_left")).status, 200);
  assert.equal(livekit.count("updateParticipant"), 0);
});

test("bad webhook signature → 401", async (t) => {
  const { call, roomId } = await roomWithGuests(t, 0);
  const r = await call("POST", "/livekit-webhook", { event: "room_finished", room: { name: roomId } }, { authorization: "forged" });
  assert.equal(r.status, 401);
  assert.equal((await call("POST", `/rooms/${roomId}/join`, {})).status, 200);
});

test("webhook bodies larger than 4 KB are accepted", async (t) => {
  const { call, roomId } = await roomWithGuests(t, 0);
  const body = JSON.stringify({ event: "room_finished", room: { name: roomId, metadata: "x".repeat(20000) } });
  assert.equal((await call("POST", "/livekit-webhook", body, { authorization: "good" })).status, 200);
});

test("the host gets the host mark when they connect", async (t) => {
  const { livekit, host, roomId, hook } = await roomWithGuests(t, 1);
  await hook("participant_joined", host.identity);
  assert.deepEqual(livekit.calls.find((c) => c[0] === "updateParticipant"), [
    "updateParticipant", roomId, host.identity, { attributes: { host: "true" } },
  ]);
});

test("an old host reconnecting after the hand-over comes back as a guest", async (t) => {
  const { call, livekit, host, guests, roomId, hook } = await roomWithGuests(t, 1);
  await hook("participant_joined", host.identity);
  await hook("participant_joined", guests[0].identity);
  await hook("participant_left", host.identity);
  await hook("participant_joined", host.identity);
  assert.deepEqual(hostMarks(livekit), [host.identity, guests[0].identity]);
  assert.equal((await call("POST", `/rooms/${roomId}/end`, { secret: host.secret })).status, 403);
  assert.equal((await call("POST", `/rooms/${roomId}/kick`, { secret: guests[0].secret, identity: host.identity })).status, 200);
});

test("a kicked person reconnecting with their old token is removed again", async (t) => {
  const { call, livekit, host, guests, roomId, hook } = await roomWithGuests(t, 1);
  await hook("participant_joined", host.identity);
  await hook("participant_joined", guests[0].identity);
  await call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: guests[0].identity });
  await hook("participant_joined", guests[0].identity);
  const removals = livekit.calls.filter((c) => c[0] === "removeParticipant");
  assert.deepEqual(removals, [
    ["removeParticipant", roomId, guests[0].identity],
    ["removeParticipant", roomId, guests[0].identity],
  ]);
});

test("a kick that races with the host leaving still leaves the room a host", async (t) => {
  const livekit = fakeLivekit();
  let release;
  const { call, host, guests, roomId, hook } = await roomWithGuests(t, 2, { livekit });
  for (const id of [host.identity, guests[0].identity, guests[1].identity]) await hook("participant_joined", id);
  const original = livekit.removeParticipant;
  livekit.removeParticipant = (...args) => new Promise((r) => { release = () => r(original(...args)); });
  const kicking = call("POST", `/rooms/${roomId}/kick`, { secret: host.secret, identity: guests[0].identity });
  while (!release) await new Promise((r) => setTimeout(r, 5));
  await hook("participant_left", host.identity); // g0 (being kicked) becomes host
  release();
  assert.equal((await kicking).status, 200);
  assert.deepEqual(hostMarks(livekit), [host.identity, guests[0].identity, guests[1].identity]);
  assert.equal((await call("POST", `/rooms/${roomId}/end`, { secret: guests[1].secret })).status, 200);
});
