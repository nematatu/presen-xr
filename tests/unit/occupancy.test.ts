import { describe, expect, it } from 'vitest';
import { hashString, mulberry32, occupiedSeatIds, personLook } from '../../src/core/occupancy';

const ids = Array.from({ length: 100 }, (_, i) => `${Math.floor(i / 10) + 1}${String.fromCharCode(65 + (i % 10))}`);

describe('mulberry32', () => {
  it('is deterministic and in [0,1)', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 1000; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('differs by seed', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('hashString', () => {
  it('is a stable uint32', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('5C')).toBe(hashString('5C'));
    expect(hashString('5C')).not.toBe(hashString('5D'));
    expect(Number.isInteger(hashString('abc'))).toBe(true);
    expect(hashString('abc')).toBeGreaterThanOrEqual(0);
  });
});

describe('occupiedSeatIds', () => {
  it('fills the requested fraction', () => {
    expect(occupiedSeatIds(ids, 0, 1).size).toBe(0);
    expect(occupiedSeatIds(ids, 0.75, 1).size).toBe(75);
    expect(occupiedSeatIds(ids, 1, 1).size).toBe(100);
  });

  it('never fills the viewer seat', () => {
    const s = occupiedSeatIds(ids, 1, 1, '5C');
    expect(s.has('5C')).toBe(false);
    expect(s.size).toBe(99);
  });

  it('is monotonic: raising the ratio only adds people', () => {
    let prev = new Set<string>();
    for (let p = 0; p <= 100; p += 5) {
      const cur = occupiedSeatIds(ids, p / 100, 3);
      for (const id of prev) expect(cur.has(id)).toBe(true);
      prev = cur;
    }
  });

  it('is deterministic per seed and differs across seeds', () => {
    const a = [...occupiedSeatIds(ids, 0.5, 9)].sort();
    const b = [...occupiedSeatIds(ids, 0.5, 9)].sort();
    const c = [...occupiedSeatIds(ids, 0.5, 10)].sort();
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('clamps bad ratios', () => {
    expect(occupiedSeatIds(ids, -1, 1).size).toBe(0);
    expect(occupiedSeatIds(ids, 2, 1).size).toBe(100);
    expect(occupiedSeatIds(ids, Number.NaN, 1).size).toBe(0);
  });
});

describe('personLook', () => {
  it('is deterministic per seat and varies across seats', () => {
    expect(personLook('5C')).toEqual(personLook('5C'));
    const looks = ids.map((id) => personLook(id));
    expect(new Set(looks.map((l) => l.clothes)).size).toBeGreaterThan(5);
    expect(looks.some((l) => l.longHair)).toBe(true);
    expect(looks.some((l) => !l.longHair)).toBe(true);
    for (const l of looks) {
      expect(l.scale).toBeGreaterThanOrEqual(0.92);
      expect(l.scale).toBeLessThanOrEqual(1.08);
      expect(Math.abs(l.headYaw)).toBeLessThanOrEqual(0.25);
    }
  });
});
