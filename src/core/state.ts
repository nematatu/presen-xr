import { getPreset, PRESETS, sanitizeRoom, type RoomConfig } from './layout';
import type { SlideAlign } from './optics';

export type ViewMode = 'audience' | 'presenter';

export interface AppState {
  /** Preset id, or 'custom' once dimensions were edited */
  presetId: string;
  room: RoomConfig;
  /** Selected seat id ("5C"), null = pick a default */
  seatId: string | null;
  /** Fraction of seats occupied, 0..1 */
  audience: number;
  /** Decimal visual acuity (Japanese notation) 0.1..2.0 */
  acuity: number;
  /** Body-text font size the speaker uses, in 1080p slide px */
  fontPx: number;
  viewMode: ViewMode;
  slideAlign: SlideAlign;
  heatmap: boolean;
  panelOpen: boolean;
}

export const STORAGE_KEY = 'presen-xr:setup:v1';
export const ACUITY_RANGE = { min: 0.1, max: 2.0 } as const;
export const FONT_RANGE = { min: 8, max: 200 } as const;

export function defaultState(): AppState {
  const preset = getPreset('medium') ?? PRESETS[0];
  return {
    presetId: preset.id,
    room: sanitizeRoom(preset.room, preset.room),
    seatId: null,
    audience: 0.75,
    acuity: 1.0,
    fontPx: 32,
    viewMode: 'audience',
    slideAlign: 'top',
    heatmap: false,
    panelOpen: true,
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/** Validate untrusted data (e.g. from localStorage) into a complete AppState. */
export function parseState(raw: unknown): AppState {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  const o = raw as Record<string, unknown>;
  const presetId =
    typeof o.presetId === 'string' && (o.presetId === 'custom' || getPreset(o.presetId)) ? o.presetId : d.presetId;
  const baseRoom = getPreset(presetId)?.room ?? d.room;
  const room = sanitizeRoom(
    o.room && typeof o.room === 'object' ? (o.room as Partial<RoomConfig>) : baseRoom,
    baseRoom,
  );
  return {
    presetId,
    room,
    seatId: typeof o.seatId === 'string' && /^\d+[A-Z]+$/.test(o.seatId) ? o.seatId : null,
    audience: clampNum(o.audience, 0, 1, d.audience),
    acuity: clampNum(o.acuity, ACUITY_RANGE.min, ACUITY_RANGE.max, d.acuity),
    fontPx: clampNum(o.fontPx, FONT_RANGE.min, FONT_RANGE.max, d.fontPx),
    viewMode: o.viewMode === 'presenter' ? 'presenter' : 'audience',
    slideAlign: o.slideAlign === 'center' ? 'center' : o.slideAlign === 'top' ? 'top' : d.slideAlign,
    heatmap: typeof o.heatmap === 'boolean' ? o.heatmap : d.heatmap,
    panelOpen: typeof o.panelOpen === 'boolean' ? o.panelOpen : d.panelOpen,
  };
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadState(store: KeyValueStore | undefined): AppState {
  try {
    const text = store?.getItem(STORAGE_KEY);
    return text ? parseState(JSON.parse(text)) : defaultState();
  } catch {
    return defaultState();
  }
}

export function saveState(store: KeyValueStore | undefined, state: AppState): boolean {
  try {
    if (!store) return false;
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearState(store: KeyValueStore | undefined): void {
  try {
    store?.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

export function safeLocalStorage(): KeyValueStore | undefined {
  try {
    const s = globalThis.localStorage;
    const probe = '__presen-xr-probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return undefined;
  }
}
