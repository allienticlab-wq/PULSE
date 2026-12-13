export interface LocalIdentityKeyPair {
  deviceId: string;
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  fingerprint: string;
}

interface E2eeEnvelopeV1 {
  v: 1;
  alg: 'ECDH-P256-HKDF-AES256GCM';
  iv: string;
  ct: string;
  senderPubJwk: JsonWebKey;
  recipientPubJwk: JsonWebKey;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function cleanPublicJwk(jwk: JsonWebKey): JsonWebKey {
  return {
    kty: jwk.kty ?? 'EC',
    crv: jwk.crv ?? 'P-256',
    x: jwk.x,
    y: jwk.y,
    ext: true,
  };
}

function jwkMatches(a: JsonWebKey | undefined, b: JsonWebKey | undefined): boolean {
  if (!a || !b) return false;
  return Boolean(a.x && a.y && a.x === b.x && a.y === b.y);
}

export async function computeKeyFingerprint(jwk: JsonWebKey): Promise<string> {
  const canonical = `pulse-ecdh-p256:${jwk.x ?? ''}:${jwk.y ?? ''}`;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(canonical));
  const bytes = new Uint8Array(digest).slice(0, 12);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join('');
  return hex.match(/.{1,4}/g)?.join(' ') ?? hex;
}

/**
 * Generates a deterministic 60-digit pairwise Safety Number (12 groups of 5 digits).
 * Independent of argument order so both contacts see the exact same digits.
 */
export async function computePairwiseSafetyNumber(
  jwkA: JsonWebKey,
  jwkB: JsonWebKey,
): Promise<string> {
  const canonA = `${jwkA.x ?? ''}.${jwkA.y ?? ''}`;
  const canonB = `${jwkB.x ?? ''}.${jwkB.y ?? ''}`;
  const [first, second] = canonA <= canonB ? [canonA, canonB] : [canonB, canonA];

  const [hash0, hash1] = await Promise.all([
    globalThis.crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`pulse-safety-v1:0:${first}|${second}`),
    ),
    globalThis.crypto.subtle.digest(
      'SHA-256',
      encoder.encode(`pulse-safety-v1:1:${first}|${second}`),
    ),
  ]);

  const combined = new Uint8Array(64);
  combined.set(new Uint8Array(hash0), 0);
  combined.set(new Uint8Array(hash1), 32);

  const view = new DataView(combined.buffer);
  const groups: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const val = view.getUint32(i * 4, false) % 100000;
    groups.push(val.toString().padStart(5, '0'));
  }
  return groups.join(' ');
}

export async function generateEphemeralIdentityKeyPair(
  deviceId?: string,
): Promise<LocalIdentityKeyPair> {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const [publicJwkRaw, privateJwk] = await Promise.all([
    globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey),
    globalThis.crypto.subtle.exportKey('jwk', keyPair.privateKey),
  ]);
  const publicJwk = cleanPublicJwk(publicJwkRaw);
  const fingerprint = await computeKeyFingerprint(publicJwk);
  return {
    deviceId: deviceId || globalThis.crypto.randomUUID(),
    publicJwk,
    privateJwk,
    fingerprint,
  };
}

export async function ensureLocalIdentityKeyPair(userId: number): Promise<LocalIdentityKeyPair> {
  const storageKey = `pulse_e2ee_v1_${userId}`;
  try {
    const raw = globalThis.localStorage?.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalIdentityKeyPair>;
      if (parsed.deviceId && parsed.publicJwk?.x && parsed.privateJwk?.d && parsed.fingerprint) {
        return {
          deviceId: parsed.deviceId,
          publicJwk: cleanPublicJwk(parsed.publicJwk),
          privateJwk: parsed.privateJwk,
          fingerprint: parsed.fingerprint,
        };
      }
    }
  } catch {
    // Regenerate below if localStorage is unavailable or corrupted
  }

  const generated = await generateEphemeralIdentityKeyPair();
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(generated));
  } catch {
    // Ignore storage quota errors
  }
  return generated;
}

async function deriveConversationAesKey(
  myPrivateJwk: JsonWebKey,
  peerPublicJwk: JsonWebKey,
  conversationId: number,
): Promise<CryptoKey> {
  const [privateKey, peerPublicKey] = await Promise.all([
    globalThis.crypto.subtle.importKey(
      'jwk',
      myPrivateJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    ),
    globalThis.crypto.subtle.importKey(
      'jwk',
      cleanPublicJwk(peerPublicJwk),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    ),
  ]);

  const sharedBits = await globalThis.crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    privateKey,
    256,
  );

  const hkdfKey = await globalThis.crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, [
    'deriveKey',
  ]);

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(`pulse-e2ee-v1:conv:${conversationId}`),
      info: encoder.encode('pulse-direct-message-aes-gcm-256'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptDirectMessage(input: {
  plaintext: string;
  conversationId: number;
  myPrivateJwk: JsonWebKey;
  myPublicJwk: JsonWebKey;
  peerPublicJwk: JsonWebKey;
}): Promise<string> {
  const aesKey = await deriveConversationAesKey(
    input.myPrivateJwk,
    input.peerPublicJwk,
    input.conversationId,
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encryptedBuf = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: encoder.encode(`conv:${input.conversationId}`),
    },
    aesKey,
    encoder.encode(input.plaintext),
  );

  const envelope: E2eeEnvelopeV1 = {
    v: 1,
    alg: 'ECDH-P256-HKDF-AES256GCM',
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(encryptedBuf)),
    senderPubJwk: cleanPublicJwk(input.myPublicJwk),
    recipientPubJwk: cleanPublicJwk(input.peerPublicJwk),
  };

  return JSON.stringify(envelope);
}

export async function decryptDirectMessage(input: {
  ciphertext: string;
  conversationId: number;
  myPrivateJwk: JsonWebKey;
  myPublicJwk: JsonWebKey;
}): Promise<string | null> {
  try {
    const env = JSON.parse(input.ciphertext) as Partial<E2eeEnvelopeV1>;
    if (env.v !== 1 || !env.iv || !env.ct || !env.senderPubJwk || !env.recipientPubJwk) {
      return null;
    }

    let peerPubJwk: JsonWebKey | null = null;
    if (jwkMatches(input.myPublicJwk, env.senderPubJwk)) {
      peerPubJwk = env.recipientPubJwk;
    } else if (jwkMatches(input.myPublicJwk, env.recipientPubJwk)) {
      peerPubJwk = env.senderPubJwk;
    } else {
      return null;
    }

    const aesKey = await deriveConversationAesKey(
      input.myPrivateJwk,
      peerPubJwk,
      input.conversationId,
    );
    const iv = base64ToBytes(env.iv);
    const ct = base64ToBytes(env.ct);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: encoder.encode(`conv:${input.conversationId}`),
      },
      aesKey,
      ct as BufferSource,
    );

    return decoder.decode(plainBuf);
  } catch {
    return null;
  }
}

async function deriveBackupAesKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 210_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackupPayload(
  passphrase: string,
  payload: unknown,
): Promise<{ saltBase64: string; ivBase64: string; ciphertext: string }> {
  if (passphrase.length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters.');
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupAesKey(passphrase, salt);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(payload)),
  );
  return {
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptBackupPayload<T>(
  passphrase: string,
  bundle: { saltBase64: string; ivBase64: string; ciphertext: string },
): Promise<T> {
  try {
    const salt = base64ToBytes(bundle.saltBase64);
    const iv = base64ToBytes(bundle.ivBase64);
    const ct = base64ToBytes(bundle.ciphertext);
    const key = await deriveBackupAesKey(passphrase, salt);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ct as BufferSource,
    );
    return JSON.parse(decoder.decode(plainBuf)) as T;
  } catch (error) {
    throw new Error('Incorrect backup passphrase or corrupted backup data.', { cause: error });
  }
}

export const DISAPPEARING_TTL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Off' },
  { value: 300, label: '5 minutes' },
  { value: 86400, label: '24 hours' },
  { value: 604800, label: '7 days' },
  { value: 7776000, label: '90 days' },
];

export function formatDisappearingTtl(sec: number): string {
  const match = DISAPPEARING_TTL_OPTIONS.find((opt) => opt.value === sec);
  if (match) return match.label;
  if (!sec || sec <= 0) return 'Off';
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  if (sec < 86400) return `${Math.round(sec / 3600)} hr`;
  return `${Math.round(sec / 86400)} days`;
}
