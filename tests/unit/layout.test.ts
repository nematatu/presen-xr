import { describe, expect, it } from 'vitest';
import {
  AISLE_WIDTH,
  BACK_GAP,
  columnLabel,
  computeLayout,
  defaultSeat,
  findSeat,
  frontGapFor,
  getPreset,
  LAYOUT_SPECS,
  PRESETS,
  ROOM_LIMITS,
  sanitizeRoom,
  seatId,
  SIDE_MARGIN,
  type RoomConfig,
} from '../../src/core/layout';

const base: RoomConfig = {
  width: 12,
  depth: 18,
  height: 3.6,
  screenWidth: 3.2,
  screenHeight: 2.4,
  screenBottom: 1.0,
  layout: 'school',
  blocks: 3,
  seatsPerBlock: 3,
  chairs: 99,
};

describe('columnLabel / seatId', () => {
  it('labels columns like spreadsheet columns', () => {
    expect(columnLabel(0)).toBe('A');
    expect(columnLabel(2)).toBe('C');
    expect(columnLabel(25)).toBe('Z');
    expect(columnLabel(26)).toBe('AA');
    expect(columnLabel(27)).toBe('AB');
    expect(columnLabel(51)).toBe('AZ');
    expect(columnLabel(52)).toBe('BA');
    expect(columnLabel(701)).toBe('ZZ');
    expect(columnLabel(702)).toBe('AAA');
  });

  it('rejects invalid indices', () => {
    expect(() => columnLabel(-1)).toThrow(RangeError);
    expect(() => columnLabel(1.5)).toThrow(RangeError);
  });

  it('builds row+column ids', () => {
    expect(seatId(5, 2)).toBe('5C');
    expect(seatId(12, 30)).toBe('12AE');
  });
});

describe('computeLayout', () => {
  it('places the requested number of chairs', () => {
    const l = computeLayout(base);
    expect(l.seats).toHaveLength(99);
    expect(l.seatsPerRow).toBe(9);
    expect(l.rows).toBe(11);
    expect(new Set(l.seats.map((s) => s.id)).size).toBe(99);
  });

  it('numbers rows from the front and columns left to right', () => {
    const l = computeLayout(base);
    const first = l.seats[0];
    expect(first.id).toBe('1A');
    expect(first.row).toBe(1);
    const row1 = l.seats.filter((s) => s.row === 1);
    expect(row1.map((s) => s.id)).toEqual(['1A', '1B', '1C', '1D', '1E', '1F', '1G', '1H', '1I']);
    for (let i = 1; i < row1.length; i++) expect(row1[i].x).toBeGreaterThan(row1[i - 1].x);
    const row2 = l.seats.filter((s) => s.row === 2);
    expect(row2[0].z).toBeCloseTo(row1[0].z + LAYOUT_SPECS.school.rowPitch);
  });

  it('keeps seats inside the room with margins and aisles', () => {
    for (const preset of PRESETS) {
      const l = computeLayout(preset.room);
      for (const s of l.seats) {
        expect(Math.abs(s.x)).toBeLessThanOrEqual(preset.room.width / 2 - SIDE_MARGIN + 1e-9);
        expect(s.z).toBeGreaterThanOrEqual(l.frontGap - 1e-9);
        expect(s.z).toBeLessThanOrEqual(preset.room.depth - BACK_GAP + 1e-9);
      }
    }
  });

  it('separates blocks by an aisle', () => {
    const l = computeLayout(base);
    const row = l.seats.filter((s) => s.row === 1);
    const gapInBlock = row[1].x - row[0].x;
    const gapAcrossAisle = row[3].x - row[2].x;
    expect(gapInBlock).toBeCloseTo(l.seatPitch);
    expect(gapAcrossAisle).toBeCloseTo(l.seatPitch + AISLE_WIDTH);
  });

  it('is horizontally centred', () => {
    const l = computeLayout(base);
    const row = l.seats.filter((s) => s.row === 1);
    expect(row[0].x + row[row.length - 1].x).toBeCloseTo(0);
  });

  it('clamps chairs to capacity', () => {
    const l = computeLayout({ ...base, chairs: 10_000 });
    expect(l.seats.length).toBe(l.capacity);
    expect(l.capacity).toBe(l.rows * l.seatsPerRow);
  });

  it('fills a partial last row', () => {
    const l = computeLayout({ ...base, chairs: 13 });
    expect(l.rows).toBe(2);
    expect(l.seats.filter((s) => s.row === 2).map((s) => s.id)).toEqual(['2A', '2B', '2C', '2D']);
  });

  it('creates one desk per occupied block-row in school layout only', () => {
    const school = computeLayout({ ...base, chairs: 13 });
    // row 1: 3 blocks, row 2: blocks 0 and 1 (4 seats)
    expect(school.desks).toHaveLength(5);
    for (const d of school.desks) expect(d.width).toBeGreaterThan(0);
    const theater = computeLayout({ ...base, layout: 'theater' });
    expect(theater.desks).toHaveLength(0);
  });

  it('desks sit in front of their row', () => {
    const l = computeLayout(base);
    const firstRowZ = l.seats[0].z;
    expect(l.desks[0].z).toBeLessThan(firstRowZ);
  });

  it('handles zero chairs and rooms too small for any row', () => {
    expect(computeLayout({ ...base, chairs: 0 }).seats).toHaveLength(0);
    const tiny = computeLayout({ ...base, depth: 3 });
    expect(tiny.capacity).toBe(0);
    expect(tiny.seats).toHaveLength(0);
  });

  it('compresses seat pitch and reports when blocks do not fit', () => {
    const narrow = computeLayout({ ...base, width: 6, seatsPerBlock: 6 });
    expect(narrow.fits).toBe(false);
    expect(narrow.totalWidth).toBeLessThanOrEqual(6 - 2 * SIDE_MARGIN + 1e-9);
    expect(computeLayout(base).fits).toBe(true);
  });

  it('pushes the first row back for wide screens', () => {
    expect(frontGapFor({ screenWidth: 2 })).toBe(3);
    expect(frontGapFor({ screenWidth: 8 })).toBe(5.5);
  });

  it('supports more than 26 seats per row', () => {
    const l = computeLayout({ ...base, width: 40, blocks: 4, seatsPerBlock: 8, layout: 'theater', chairs: 32 });
    expect(l.seats[l.seats.length - 1].id).toBe('1AF');
  });
});

describe('findSeat / defaultSeat', () => {
  it('finds seats by id', () => {
    const l = computeLayout(base);
    expect(findSeat(l, '5C')?.row).toBe(5);
    expect(findSeat(l, '99Z')).toBeUndefined();
    expect(findSeat(l, null)).toBeUndefined();
  });

  it('picks a middle seat by default', () => {
    const l = computeLayout(base);
    const s = defaultSeat(l)!;
    expect(s.row).toBe(6);
    expect(s.id).toBe('6E');
    expect(defaultSeat(computeLayout({ ...base, chairs: 0 }))).toBeUndefined();
  });
});

describe('presets', () => {
  it('have unique ids and are already valid rooms', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    for (const p of PRESETS) {
      expect(sanitizeRoom(p.room, p.room)).toEqual(p.room);
      // screen stays below the ceiling
      expect(p.room.screenBottom + p.room.screenHeight).toBeLessThan(p.room.height);
      // the whole requested audience fits
      const l = computeLayout(p.room);
      expect(l.seats.length).toBe(p.room.chairs);
      expect(l.fits).toBe(true);
    }
  });

  it('can be looked up', () => {
    expect(getPreset('medium')?.room.chairs).toBe(99);
    expect(getPreset('nope')).toBeUndefined();
  });
});

describe('sanitizeRoom', () => {
  it('clamps values into range and rounds integers', () => {
    const r = sanitizeRoom({ ...base, width: 1000, blocks: 2.6, chairs: -5, seatsPerBlock: 0 }, base);
    expect(r.width).toBe(ROOM_LIMITS.width.max);
    expect(r.blocks).toBe(3);
    expect(r.chairs).toBe(0);
    expect(r.seatsPerBlock).toBe(1);
  });

  it('falls back for missing / non-finite values and bad layout', () => {
    const r = sanitizeRoom(
      { width: Number.NaN, depth: Infinity, layout: 'banquet' as never } as Partial<RoomConfig>,
      base,
    );
    expect(r.width).toBe(base.width);
    expect(r.depth).toBe(base.depth);
    expect(r.layout).toBe('school');
  });

  it('keeps the screen inside the room', () => {
    const r = sanitizeRoom({ ...base, height: 3, screenHeight: 2.95, screenBottom: 2, screenWidth: 20 }, base);
    expect(r.screenWidth).toBeLessThanOrEqual(r.width - 0.2 + 1e-9);
    expect(r.screenBottom + r.screenHeight).toBeLessThanOrEqual(r.height);
    expect(r.screenBottom).toBeGreaterThanOrEqual(0);
  });
});
