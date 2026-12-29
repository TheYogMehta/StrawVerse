// End-to-end encryption of room messages (chat and sync) with the key from the link.
// LiveKit's own data encryption can't be used for this: in livekit-client 2.26 an
// encrypted packet arrives marked as unencrypted, and one with a wrong key is dropped
// silently, so the app could neither refuse plain data nor warn about a wrong key.
// Sealed format: version byte (1) | 12-byte IV | AES-256-GCM ciphertext of
// (8-byte big-endian counter | message). The additional data names the room and sender,
// so a message can't be passed off as someone else's; the counter lets receivers drop replays.

const VERSION = 1;
const enc = new TextEncoder();

function fromBase64Url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function deriveDataKey(linkKey) {
  const base = await crypto.subtle.importKey(
    "raw",
    fromBase64Url(linkKey),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("strawverse-watch-together"),
      info: enc.encode("data-v1"),
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(key, bytes, aad, seq) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new Uint8Array(8 + bytes.length);
  new DataView(plain.buffer).setBigUint64(0, BigInt(seq));
  plain.set(bytes, 8);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
      key,
      plain,
    ),
  );
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

// {seq, bytes}, or null when it isn't ours: wrong key, room or sender, tampered or plain.
export async function open(key, sealed, aad) {
  if (
    !(sealed instanceof Uint8Array) ||
    sealed.length < 13 + 16 + 8 ||
    sealed[0] !== VERSION
  )
    return null;
  try {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.subarray(1, 13),
          additionalData: enc.encode(aad),
        },
        key,
        sealed.subarray(13),
      ),
    );
    const seq = Number(new DataView(plain.buffer).getBigUint64(0));
    return { seq, bytes: plain.subarray(8) };
  } catch {
    return null;
  }
}
