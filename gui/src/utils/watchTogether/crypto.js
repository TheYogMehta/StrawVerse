// End-to-end encryption of room messages (chat and sync) with the key from the link.
// LiveKit's own data encryption can't be used for this: in livekit-client 2.26 an
// encrypted packet arrives marked as unencrypted, and one with a wrong key is dropped
// silently, so the app could neither refuse plain data nor warn about a wrong key.
// Sealed format: version byte (1) | 12-byte IV | AES-256-GCM ciphertext; the sender's
// identity is bound in as additional data, so a message can't be passed off as someone else's.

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

export async function seal(key, bytes, identity) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(identity) },
      key,
      bytes,
    ),
  );
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

// null when it isn't ours: wrong key, other sender, tampered or not encrypted at all.
export async function open(key, sealed, identity) {
  if (
    !(sealed instanceof Uint8Array) ||
    sealed.length < 13 + 16 ||
    sealed[0] !== VERSION
  )
    return null;
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: sealed.subarray(1, 13),
        additionalData: enc.encode(identity),
      },
      key,
      sealed.subarray(13),
    );
    return new Uint8Array(plain);
  } catch {
    return null;
  }
}
