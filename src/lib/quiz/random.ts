/**
 * Seedable randomness for quiz sessions. Every function that shuffles or
 * samples takes an `Rng`, so tests (and a "replay this session" feature) can
 * pass a seeded one and get the same result every time.
 */

/** Returns a float in [0, 1), like `Math.random`. */
export type Rng = () => number

/** Mulberry32: a small, fast 32-bit PRNG. Good enough for shuffling; not for crypto. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a hash of a string to a 32-bit seed. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** A seeded `Rng`. Strings are hashed, so `createRng('2026-12-01')` works. */
export function createRng(seed: number | string): Rng {
  return mulberry32(typeof seed === 'string' ? hashSeed(seed) : seed)
}

/** An integer in [0, n). Clamped, so an `Rng` that returns exactly 1 can't overflow. */
export function randomInt(n: number, rng: Rng): number {
  return Math.min(n - 1, Math.floor(rng() * n))
}

/** A shuffled copy (Fisher-Yates). The input is not changed. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, rng)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
