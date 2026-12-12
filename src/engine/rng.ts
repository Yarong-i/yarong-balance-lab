/** Normalises any number to a uint32 seed (non-finite → 1). */
export function normalizeSeed(seed: number | undefined): number {
  if (seed === undefined || !Number.isFinite(seed)) return 1;
  return Math.trunc(seed) >>> 0;
}

/**
 * Mulberry32 — small, fast, deterministic PRNG.
 * Same seed → same sequence on every JS engine. Returns floats in [0, 1).
 */
export function createRng(seed: number): () => number {
  let a = normalizeSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
