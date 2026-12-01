// Passphrase hashing for the sync API.
//
// SYNC_SECRET_HASH format: "<salt>:<hash>", both lowercase hex.
//   salt = 16 or more random bytes (32+ hex characters)
//   hash = SHA-256(salt bytes followed by the UTF-8 bytes of the passphrase), 64 hex characters
//
// scripts/hash-passphrase.ts produces this value. Only standard Web Crypto is used here, so the
// same code runs in the Workers runtime and in Node (tests).

const SECRET_HASH_RE = /^((?:[0-9a-f]{2}){16,}):([0-9a-f]{64})$/i

export interface SecretHash {
  salt: Uint8Array
  hash: Uint8Array
}

export function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Parses SYNC_SECRET_HASH. Returns null when it is missing or malformed. */
export function parseSecretHash(value: string | undefined): SecretHash | null {
  const match = value?.trim().match(SECRET_HASH_RE)
  if (!match) return null
  return { salt: hexToBytes(match[1]), hash: hexToBytes(match[2]) }
}

export async function hashPassphrase(passphrase: string, salt: Uint8Array): Promise<Uint8Array> {
  const text = new TextEncoder().encode(passphrase)
  const input = new Uint8Array(salt.length + text.length)
  input.set(salt, 0)
  input.set(text, salt.length)
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input))
}

/** Compares two byte arrays without an early exit, so timing does not reveal where they differ. */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function verifyPassphrase(passphrase: string, secret: SecretHash): Promise<boolean> {
  const actual = await hashPassphrase(passphrase, secret.salt)
  return timingSafeEqual(actual, secret.hash)
}
