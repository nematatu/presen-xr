import { describe, expect, it } from 'vitest';
import { getPreset } from '../../src/core/layout';
import {
  clearState,
  defaultState,
  loadState,
  parseState,
  saveState,
  STORAGE_KEY,
  type KeyValueStore,
} from '../../src/core/state';

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

class BrokenStore implements KeyValueStore {
  getItem(): string | null {
    throw new Error('denied');
  }
  setItem(): void {
    throw new Error('quota');
  }
  removeItem(): void {
    throw new Error('denied');
  }
}

describe('defaultState', () => {
  it('starts on the medium preset in audience view', () => {
    const s = defaultState();
    expect(s.presetId).toBe('medium');
    expect(s.room).toEqual(getPreset('medium')!.room);
    expect(s.viewMode).toBe('audience');
    expect(s.seatId).toBeNull();
    expect(s.acuity).toBe(1);
  });
  it('returns fresh objects', () => {
    const a = defaultState();
    a.room.width = 99;
    expect(defaultState().room.width).not.toBe(99);
  });
});

describe('parseState', () => {
  it('returns defaults for junk', () => {
    expect(parseState(null)).toEqual(defaultState());
    expect(parseState('x')).toEqual(defaultState());
    expect(parseState(42)).toEqual(defaultState());
  });

  it('round-trips a valid state', () => {
    const s = { ...defaultState(), seatId: '5C', acuity: 0.5, audience: 0.3, viewMode: 'presenter' as const };
    expect(parseState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });

  it('clamps and validates fields', () => {
    const s = parseState({
      presetId: 'does-not-exist',
      seatId: 'drop table',
      audience: 5,
      acuity: 0,
      fontPx: 1000,
      viewMode: 'ceiling',
      slideAlign: 'left',
      heatmap: 'yes',
      room: { width: -3, layout: 'theater' },
    });
    expect(s.presetId).toBe('medium');
    expect(s.seatId).toBeNull();
    expect(s.audience).toBe(1);
    expect(s.acuity).toBe(0.1);
    expect(s.fontPx).toBe(200);
    expect(s.viewMode).toBe('audience');
    expect(s.slideAlign).toBe('top');
    expect(s.heatmap).toBe(false);
    expect(s.room.width).toBe(4);
    expect(s.room.layout).toBe('theater');
  });

  it('accepts the custom preset id', () => {
    expect(parseState({ presetId: 'custom' }).presetId).toBe('custom');
  });
});

describe('load / save / clear', () => {
  it('persists through a store', () => {
    const store = new MemoryStore();
    const s = { ...defaultState(), seatId: '3B', fontPx: 40 };
    expect(saveState(store, s)).toBe(true);
    expect(store.data.has(STORAGE_KEY)).toBe(true);
    expect(loadState(store)).toEqual(s);
    clearState(store);
    expect(loadState(store)).toEqual(defaultState());
  });

  it('survives corrupt JSON and broken / missing storage', () => {
    const store = new MemoryStore();
    store.setItem(STORAGE_KEY, '{not json');
    expect(loadState(store)).toEqual(defaultState());
    expect(loadState(new BrokenStore())).toEqual(defaultState());
    expect(saveState(new BrokenStore(), defaultState())).toBe(false);
    expect(() => clearState(new BrokenStore())).not.toThrow();
    expect(loadState(undefined)).toEqual(defaultState());
    expect(saveState(undefined, defaultState())).toBe(false);
  });
});
