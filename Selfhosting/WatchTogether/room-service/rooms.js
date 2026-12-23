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

  // Returns the identity when connecting made this participant host (the room had none).
  function markConnected(roomId, identity) {
    const room = rooms.get(roomId);
    const p = room?.participants.get(identity);
    if (!p) return null;
    p.connected = true;
    if (room.hostIdentity !== null) return null;
    room.hostIdentity = identity;
    return identity;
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
    if (!room || !room.participants.delete(identity)) return { wasHost: false, nextHost: null };
    if (room.hostIdentity !== identity) return { wasHost: false, nextHost: null };
    let next = null;
    for (const [id, p] of room.participants) {
      if (p.connected && (!next || p.order < next.order)) next = { id, order: p.order };
    }
    room.hostIdentity = next ? next.id : null;
    return { wasHost: true, nextHost: room.hostIdentity };
  }

  return {
    create,
    addParticipant,
    markConnected,
    findBySecret,
    removeParticipant,
    has: (roomId) => rooms.has(roomId),
    hasParticipant: (roomId, identity) => rooms.get(roomId)?.participants.has(identity) ?? false,
    delete: (roomId) => void rooms.delete(roomId),
    count: () => rooms.size,
    size: (roomId) => rooms.get(roomId)?.participants.size ?? 0,
    hostIdentity: (roomId) => rooms.get(roomId)?.hostIdentity ?? null,
    setHost(roomId, identity) {
      const room = rooms.get(roomId);
      if (room?.participants.has(identity)) room.hostIdentity = identity;
    },
  };
}

module.exports = { createRoomStore };
