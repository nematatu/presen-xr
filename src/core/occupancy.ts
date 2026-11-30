/** Deterministic audience placement. */

/** Small, fast, seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash -> uint32. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Pick which seats are occupied. The order is a stable function of the seat id and
 * seed, so raising the ratio only ever adds people (nobody jumps seats while you
 * drag the slider). The viewer's own seat is never filled.
 */
export function occupiedSeatIds(
  seatIds: readonly string[],
  ratio: number,
  seed: number,
  excludeId?: string | null,
): Set<string> {
  const r = Math.min(1, Math.max(0, Number.isFinite(ratio) ? ratio : 0));
  const ranked = seatIds
    .map((id) => ({ id, key: hashString(`${seed}:${id}`) }))
    .sort((a, b) => a.key - b.key || (a.id < b.id ? -1 : 1));
  const n = Math.round(r * seatIds.length);
  const result = new Set<string>();
  for (let i = 0; i < n; i++) {
    const { id } = ranked[i];
    if (id !== excludeId) result.add(id);
  }
  return result;
}

export interface PersonLook {
  skin: number;
  hair: number;
  clothes: number;
  longHair: boolean;
  /** body scale factor around 1 */
  scale: number;
  /** small head turn, radians */
  headYaw: number;
  /** lean left/right, radians */
  lean: number;
}

const SKIN = [0xf1d3bc, 0xe8bd9c, 0xd8a47f, 0xc68863, 0x9b6a4b, 0x6e4a35];
const HAIR = [0x161210, 0x1f1a17, 0x2b211b, 0x3b2c22, 0x5a4636, 0x8a8a8a, 0xb5b0aa, 0x6b4a2e];
const CLOTHES = [
  0x2c3440, 0x3b4656, 0x4b5563, 0x1f2937, 0x5b4a3e, 0x6b7280, 0x8a7f72, 0xd6d0c4,
  0x324a5f, 0x3f3a52, 0x5c3d3d, 0x2f4f4f, 0xe5e1d8, 0x7a6a58,
];

export function personLook(id: string, seed = 1): PersonLook {
  const rnd = mulberry32(hashString(`look:${seed}:${id}`));
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)];
  return {
    skin: pick(SKIN),
    hair: pick(HAIR),
    clothes: pick(CLOTHES),
    longHair: rnd() < 0.3,
    scale: 0.92 + rnd() * 0.16,
    headYaw: (rnd() - 0.5) * 0.5,
    lean: (rnd() - 0.5) * 0.12,
  };
}
