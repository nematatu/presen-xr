/**
 * Room and seating layout. Pure functions, no DOM / three.js.
 *
 * Coordinate system (metres):
 *   x: across the room, 0 = centre line, +x = audience's right when facing the screen
 *   y: up from the floor
 *   z: from the front wall (screen wall, z = 0) towards the back of the room
 */

export type LayoutKind = 'school' | 'theater';

export interface RoomConfig {
  /** Room width (x), metres */
  width: number;
  /** Room depth (z), metres */
  depth: number;
  /** Ceiling height, metres */
  height: number;
  /** Projection screen width, metres */
  screenWidth: number;
  /** Projection screen height, metres */
  screenHeight: number;
  /** Height of the screen's bottom edge above the floor, metres */
  screenBottom: number;
  /** スクール (desks + chairs) or シアター (chairs only) */
  layout: LayoutKind;
  /** Number of seat blocks separated by aisles */
  blocks: number;
  /** Seats per row inside one block */
  seatsPerBlock: number;
  /** Requested number of chairs (clamped to what fits) */
  chairs: number;
}

export interface LayoutSpec {
  /** Distance between rows (front-to-back), metres */
  rowPitch: number;
  /** Preferred seat-to-seat spacing within a row, metres */
  seatPitch: number;
}

export const LAYOUT_SPECS: Record<LayoutKind, LayoutSpec> = {
  school: { rowPitch: 1.2, seatPitch: 0.6 },
  theater: { rowPitch: 0.95, seatPitch: 0.55 },
};

export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  school: 'スクール',
  theater: 'シアター',
};

export const AISLE_WIDTH = 1.0;
export const SIDE_MARGIN = 0.6;
export const BACK_GAP = 0.9;
export const MIN_SEAT_PITCH = 0.45;
/** Seated eye height above the floor, metres */
export const SEATED_EYE_HEIGHT = 1.2;
/** Standing eye height of the presenter, metres */
export const STANDING_EYE_HEIGHT = 1.6;

export interface Seat {
  /** e.g. "5C" */
  id: string;
  /** 1-based row number counted from the front */
  row: number;
  /** 0-based column index across the whole row (left to right as seen by the audience) */
  col: number;
  /** 0-based block index */
  block: number;
  x: number;
  z: number;
}

export interface Desk {
  x: number;
  z: number;
  width: number;
}

export interface SeatLayout {
  seats: Seat[];
  desks: Desk[];
  rows: number;
  seatsPerRow: number;
  /** Maximum chairs that fit in the room with this block configuration */
  capacity: number;
  seatPitch: number;
  rowPitch: number;
  blockWidth: number;
  totalWidth: number;
  frontGap: number;
  /** false when the blocks do not fit across the room at a sane seat pitch */
  fits: boolean;
}

/** 0 -> "A", 25 -> "Z", 26 -> "AA" ... */
export function columnLabel(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new RangeError(`invalid column index ${index}`);
  let n = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

export function seatId(row: number, col: number): string {
  return `${row}${columnLabel(col)}`;
}

/** Distance from the front wall to the first row: leaves room for the presenter and the screen. */
export function frontGapFor(room: Pick<RoomConfig, 'screenWidth'>): number {
  return Math.max(3.0, room.screenWidth * 0.5 + 1.5);
}

export function computeLayout(room: RoomConfig): SeatLayout {
  const spec = LAYOUT_SPECS[room.layout];
  const blocks = Math.max(1, Math.floor(room.blocks));
  const seatsPerBlock = Math.max(1, Math.floor(room.seatsPerBlock));
  const seatsPerRow = blocks * seatsPerBlock;

  const available = room.width - 2 * SIDE_MARGIN - (blocks - 1) * AISLE_WIDTH;
  const seatPitch = Math.max(0.05, Math.min(spec.seatPitch, available / seatsPerRow));
  const fits = available > 0 && seatPitch >= MIN_SEAT_PITCH;
  const blockWidth = seatsPerBlock * seatPitch;
  const totalWidth = blocks * blockWidth + (blocks - 1) * AISLE_WIDTH;

  const frontGap = frontGapFor(room);
  const usableDepth = room.depth - frontGap - BACK_GAP;
  const maxRows = usableDepth < 0 ? 0 : Math.floor(usableDepth / spec.rowPitch + 1e-9) + 1;
  const capacity = maxRows * seatsPerRow;
  const count = Math.max(0, Math.min(Math.floor(room.chairs), capacity));
  const rows = Math.ceil(count / seatsPerRow);

  const seats: Seat[] = [];
  const desks: Desk[] = [];
  const left = -totalWidth / 2;

  for (let r = 0; r < rows; r++) {
    const z = frontGap + r * spec.rowPitch;
    for (let b = 0; b < blocks; b++) {
      const blockStart = left + b * (blockWidth + AISLE_WIDTH);
      let placedInBlock = 0;
      for (let s = 0; s < seatsPerBlock; s++) {
        if (seats.length >= count) break;
        const col = b * seatsPerBlock + s;
        seats.push({
          id: seatId(r + 1, col),
          row: r + 1,
          col,
          block: b,
          x: blockStart + (s + 0.5) * seatPitch,
          z,
        });
        placedInBlock++;
      }
      if (room.layout === 'school' && placedInBlock > 0) {
        desks.push({ x: blockStart + blockWidth / 2, z: z - 0.5, width: blockWidth - 0.04 });
      }
    }
  }

  return {
    seats,
    desks,
    rows,
    seatsPerRow,
    capacity,
    seatPitch,
    rowPitch: spec.rowPitch,
    blockWidth,
    totalWidth,
    frontGap,
    fits,
  };
}

export function findSeat(layout: SeatLayout, id: string | null | undefined): Seat | undefined {
  if (!id) return undefined;
  return layout.seats.find((s) => s.id === id);
}

/** A sensible default seat: middle row, left-of-centre column. */
export function defaultSeat(layout: SeatLayout): Seat | undefined {
  if (layout.seats.length === 0) return undefined;
  const row = Math.max(1, Math.ceil(layout.rows / 2));
  const inRow = layout.seats.filter((s) => s.row === row);
  return inRow[Math.floor((inRow.length - 1) / 2)] ?? layout.seats[0];
}

export interface RoomPreset {
  id: string;
  name: string;
  description: string;
  room: RoomConfig;
}

export const PRESETS: RoomPreset[] = [
  {
    id: 'small',
    name: '小会議室（約9m×10m・36席）',
    description: '社内勉強会や LT 会でよくあるサイズ。',
    room: {
      width: 9, depth: 10, height: 2.7,
      screenWidth: 2.0, screenHeight: 1.5, screenBottom: 0.8,
      layout: 'school', blocks: 2, seatsPerBlock: 3, chairs: 36,
    },
  },
  {
    id: 'medium',
    name: '中会議室（約12m×18m・99席）',
    description: 'カンファレンスのサブトラック会場相当。スクール形式 3 ブロック。',
    room: {
      width: 12, depth: 18, height: 3.6,
      screenWidth: 3.2, screenHeight: 2.4, screenBottom: 1.0,
      layout: 'school', blocks: 3, seatsPerBlock: 3, chairs: 99,
    },
  },
  {
    id: 'hall',
    name: '大ホール（約26m×30m・600席）',
    description: 'メイントラック相当。シアター形式の大会場。',
    room: {
      width: 26, depth: 30, height: 7,
      screenWidth: 8, screenHeight: 4.5, screenBottom: 1.6,
      layout: 'theater', blocks: 4, seatsPerBlock: 8, chairs: 600,
    },
  },
];

export function getPreset(id: string): RoomPreset | undefined {
  return PRESETS.find((p) => p.id === id);
}

export type NumericRoomKey = Exclude<keyof RoomConfig, 'layout'>;

export const ROOM_LIMITS: Record<NumericRoomKey, { min: number; max: number }> = {
  width: { min: 4, max: 60 },
  depth: { min: 4, max: 80 },
  height: { min: 2.2, max: 20 },
  screenWidth: { min: 0.5, max: 30 },
  screenHeight: { min: 0.4, max: 20 },
  screenBottom: { min: 0, max: 10 },
  blocks: { min: 1, max: 8 },
  seatsPerBlock: { min: 1, max: 30 },
  chairs: { min: 0, max: 3000 },
};

/** Clamp every field into a valid range; also keeps the screen inside the room. */
export function sanitizeRoom(input: Partial<RoomConfig>, fallback: RoomConfig): RoomConfig {
  const num = (key: NumericRoomKey, integer = false): number => {
    const raw = input[key];
    const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback[key];
    const { min, max } = ROOM_LIMITS[key];
    const clamped = Math.min(max, Math.max(min, v));
    return integer ? Math.round(clamped) : clamped;
  };
  const room: RoomConfig = {
    width: num('width'),
    depth: num('depth'),
    height: num('height'),
    screenWidth: num('screenWidth'),
    screenHeight: num('screenHeight'),
    screenBottom: num('screenBottom'),
    layout: input.layout === 'school' || input.layout === 'theater' ? input.layout : fallback.layout,
    blocks: num('blocks', true),
    seatsPerBlock: num('seatsPerBlock', true),
    chairs: num('chairs', true),
  };
  room.screenWidth = Math.min(room.screenWidth, room.width - 0.2);
  room.screenHeight = Math.min(room.screenHeight, room.height - 0.1);
  room.screenBottom = Math.max(0, Math.min(room.screenBottom, room.height - room.screenHeight - 0.05));
  return room;
}
