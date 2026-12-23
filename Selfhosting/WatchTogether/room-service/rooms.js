const crypto = require("node:crypto");

// All room state lives in memory: a restart forgets every room.
function createRoomStore({ randomBytes = crypto.randomBytes } = {}) {
  const rooms = new Map();
  const randomId = (n) => randomBytes(n).toString("base64url");

  function create() {
    let roomId;
    do roomId = randomId(16);
    while (rooms.has(roomId));
    rooms.set(roomId, { hostIdentity: null, participants: new Map(), nextOrder: 0 });
    return { roomId };
  }

  function addParticipant(roomId, { identity, name }) {
    const room = rooms.get(roomId);
    if (!room) return null;
    const secret = randomId(24);
    room.participants.set(identity, { name, secret, order: room.nextOrder++, connected: false });
    if (room.hostIdentity === null && room.participants.size === 1) room.hostIdentity = identity;
    return { secret };
  }

  // Returns the identity when this participant is host after connecting: the
  // host themselves, or anyone connecting while the host isn't connected.
  function markConnected(roomId, identity) {
    const room = rooms.get(roomId);
    const p = room?.participants.get(identity);
    if (!p) return null;
    p.connected = true;
    const host = room.participants.get(room.hostIdentity);
    if (room.hostIdentity !== identity && host?.connected) return null;
    room.hostIdentity = identity;
    return identity;
  }

  function passHostOn(room) {
    let next = null;
    for (const [id, p] of room.participants) {
      if (p.connected && id !== room.hostIdentity && (!next || p.order < next.order)) next = { id, order: p.order };
    }
    room.hostIdentity = next ? next.id : null;
    return { wasHost: true, nextHost: room.hostIdentity };
  }

  // Left LiveKit: kept (they may reconnect with the same token), but no longer host.
  function markDisconnected(roomId, identity) {
    const room = rooms.get(roomId);
    const p = room?.participants.get(identity);
    if (!p) return { wasHost: false, nextHost: null };
    p.connected = false;
    return room.hostIdentity === identity ? passHostOn(room) : { wasHost: false, nextHost: null };
  }

  function findBySecret(roomId, secret) {
    const room = rooms.get(roomId);
    if (!room || typeof secret !== "string") return null;
    for (const [identity, p] of room.participants) {
      if (p.secret.length === secret.length &&
          crypto.timingSafeEqual(Buffer.from(p.secret), Buffer.from(secret))) {
        return { identity, isHost: identity === room.hostIdentity };
      }
    }
    return null;
  }

  function removeParticipant(roomId, identity) {
    const room = rooms.get(roomId);
    if (!room || !room.participants.has(identity)) return { wasHost: false, nextHost: null };
    const result = room.hostIdentity === identity ? passHostOn(room) : { wasHost: false, nextHost: null };
    room.participants.delete(identity);
    return result;
  }

  return {
    create,
    addParticipant,
    markConnected,
    markDisconnected,
    findBySecret,
    removeParticipant,
    has: (roomId) => rooms.has(roomId),
    hasParticipant: (roomId, identity) => rooms.get(roomId)?.participants.has(identity) ?? false,
    delete: (roomId) => void rooms.delete(roomId),
    count: () => rooms.size,
    size: (roomId) => rooms.get(roomId)?.participants.size ?? 0,
    connectedCount(roomId) {
      let n = 0;
      for (const p of rooms.get(roomId)?.participants.values() ?? []) if (p.connected) n++;
      return n;
    },
    hostIdentity: (roomId) => rooms.get(roomId)?.hostIdentity ?? null,
    setHost(roomId, identity) {
      const room = rooms.get(roomId);
      if (room?.participants.has(identity)) room.hostIdentity = identity;
    },
  };
}

module.exports = { createRoomStore };
