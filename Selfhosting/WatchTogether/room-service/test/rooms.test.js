const test = require("node:test");
const assert = require("node:assert/strict");
const { createRoomStore } = require("../rooms");

function roomWith(...identities) {
  const s = createRoomStore();
  const { roomId } = s.create();
  const secrets = identities.map(
    (identity) => s.addParticipant(roomId, { identity, name: identity }).secret,
  );
  return { s, roomId, secrets };
}

test("room ids are 22-char base64url and unique", () => {
  const s = createRoomStore();
  const ids = new Set();
  for (let i = 0; i < 100; i++) {
    const { roomId } = s.create();
    assert.match(roomId, /^[A-Za-z0-9_-]{22}$/);
    ids.add(roomId);
  }
  assert.equal(ids.size, 100);
  assert.equal(s.count(), 100);
});

test("creator is host; secrets identify participants", () => {
  const { s, roomId, secrets } = roomWith("u1", "u2");
  assert.deepEqual(s.findBySecret(roomId, secrets[0]), { identity: "u1", isHost: true });
  assert.deepEqual(s.findBySecret(roomId, secrets[1]), { identity: "u2", isHost: false });
  assert.equal(s.findBySecret(roomId, "wrong"), null);
  assert.equal(s.findBySecret("x".repeat(22), secrets[0]), null);
  assert.equal(s.size(roomId), 2);
  assert.equal(s.hostIdentity(roomId), "u1");
});

test("host leaving passes host to longest-present connected participant", () => {
  const { s, roomId, secrets } = roomWith("u1", "u2", "u3");
  for (const id of ["u1", "u3", "u2"]) s.markConnected(roomId, id);
  assert.deepEqual(s.removeParticipant(roomId, "u1"), { wasHost: true, nextHost: "u2" });
  assert.equal(s.hostIdentity(roomId), "u2");
  assert.deepEqual(s.findBySecret(roomId, secrets[1]), { identity: "u2", isHost: true });
  assert.equal(s.findBySecret(roomId, secrets[0]), null);
  assert.equal(s.size(roomId), 2);
});

test("guest leaving changes nothing about the host", () => {
  const { s, roomId } = roomWith("u1", "u2");
  s.markConnected(roomId, "u1");
  s.markConnected(roomId, "u2");
  assert.deepEqual(s.removeParticipant(roomId, "u2"), { wasHost: false, nextHost: null });
  assert.equal(s.hostIdentity(roomId), "u1");
});

test("never-connected participants don't become host", () => {
  const { s, roomId } = roomWith("u1", "u2");
  s.markConnected(roomId, "u1");
  assert.deepEqual(s.removeParticipant(roomId, "u1"), { wasHost: true, nextHost: null });
  assert.equal(s.hostIdentity(roomId), null);
});

test("setHost and delete", () => {
  const { s, roomId } = roomWith("u1", "u2");
  s.setHost(roomId, "u2");
  assert.equal(s.hostIdentity(roomId), "u2");
  s.delete(roomId);
  assert.equal(s.has(roomId), false);
  assert.equal(s.count(), 0);
});

test("unknown room or identity is a no-op", () => {
  const s = createRoomStore();
  assert.deepEqual(s.removeParticipant("nope", "u1"), { wasHost: false, nextHost: null });
  assert.equal(s.has("nope"), false);
  assert.equal(s.size("nope"), 0);
  assert.equal(s.hostIdentity("nope"), null);
  assert.equal(s.addParticipant("nope", { identity: "u1", name: "A" }), null);
  s.markConnected("nope", "u1");
  s.setHost("nope", "u1");
  s.delete("nope");
  const { roomId } = s.create();
  assert.deepEqual(s.removeParticipant(roomId, "ghost"), { wasHost: false, nextHost: null });
});

test("a room left without a host gets the next one who connects", () => {
  const { s, roomId } = roomWith("u1", "u2");
  s.markConnected(roomId, "u1");
  s.removeParticipant(roomId, "u1");
  assert.equal(s.markConnected(roomId, "u2"), "u2");
  assert.equal(s.hostIdentity(roomId), "u2");
  const again = roomWith("h", "g");
  assert.equal(again.s.markConnected(again.roomId, "h"), "h");
  assert.equal(again.s.markConnected(again.roomId, "g"), null);
});

test("leaving keeps the participant; the host role moves on and they return as a guest", () => {
  const { s, roomId, secrets } = roomWith("u1", "u2");
  s.markConnected(roomId, "u1");
  s.markConnected(roomId, "u2");
  assert.deepEqual(s.markDisconnected(roomId, "u1"), { wasHost: true, nextHost: "u2" });
  assert.equal(s.hasParticipant(roomId, "u1"), true);
  assert.equal(s.connectedCount(roomId), 1);
  assert.equal(s.markConnected(roomId, "u1"), null);
  assert.deepEqual(s.findBySecret(roomId, secrets[0]), { identity: "u1", isHost: false });
  assert.equal(s.connectedCount(roomId), 2);
});

test("the host reconnecting is host again and is reported, so the app can re-mark them", () => {
  const { s, roomId } = roomWith("u1", "u2");
  assert.equal(s.markConnected(roomId, "u1"), "u1");
  assert.deepEqual(s.markDisconnected(roomId, "u1"), { wasHost: true, nextHost: null });
  assert.equal(s.markConnected(roomId, "u1"), "u1");
});

test("a creator who never connects doesn't block the room: the first to connect is host", () => {
  const { s, roomId, secrets } = roomWith("creator", "g");
  assert.equal(s.markConnected(roomId, "g"), "g");
  assert.deepEqual(s.findBySecret(roomId, secrets[1]), { identity: "g", isHost: true });
  assert.equal(s.markConnected(roomId, "creator"), null);
});
