function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const view = data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return toHex(new Uint8Array(digest));
}

export async function deriveSessionKey(
  roomId: string,
  passphrase: string,
): Promise<{ key: CryptoKey | null; fingerprint: string }> {
  const cleanPass = passphrase.trim();
  if (!cleanPass) {
    const roomHash = await sha256Hex(new TextEncoder().encode(`dtls-only:${roomId}`));
    return { key: null, fingerprint: `DTLS·${roomHash.slice(0, 6).toUpperCase()}` };
  }

  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(cleanPass),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  const salt = enc.encode(`warpbeam:e2ee:v1:${roomId}`);
  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 60_000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );

  const exported = await crypto.subtle.exportKey("raw", aesKey);
  const fpHash = await sha256Hex(exported);
  const fingerprint = `${fpHash.slice(0, 4).toUpperCase()}·${fpHash.slice(4, 8).toUpperCase()}`;
  return { key: aesKey, fingerprint };
}

export async function encryptChunk(key: CryptoKey, plain: Uint8Array): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const copy = new Uint8Array(plain.byteLength);
  copy.set(plain);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, copy);
  const out = new Uint8Array(12 + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), 12);
  return out;
}

export async function decryptChunk(key: CryptoKey, packed: Uint8Array): Promise<Uint8Array> {
  if (packed.byteLength < 13) {
    throw new Error("Encrypted payload truncated");
  }
  const iv = new Uint8Array(12);
  iv.set(packed.subarray(0, 12));
  const cipher = new Uint8Array(packed.byteLength - 12);
  cipher.set(packed.subarray(12));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new Uint8Array(plain);
}

export async function encryptText(
  key: CryptoKey,
  text: string,
): Promise<{ ivB64: string; cipherB64: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(text);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    ivB64: bytesToBase64(iv),
    cipherB64: bytesToBase64(new Uint8Array(cipher)),
  };
}

export async function decryptText(
  key: CryptoKey,
  ivB64: string,
  cipherB64: string,
): Promise<string> {
  const iv = base64ToBytes(ivB64);
  const cipher = base64ToBytes(cipherB64);
  const ivCopy = new Uint8Array(iv.byteLength);
  ivCopy.set(iv);
  const cipherCopy = new Uint8Array(cipher.byteLength);
  cipherCopy.set(cipher);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivCopy }, key, cipherCopy);
  return new TextDecoder().decode(plain);
}
