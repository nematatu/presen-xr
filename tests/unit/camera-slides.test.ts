import { describe, expect, it } from 'vitest';
import {
  clampFov,
  clampPitch,
  dragToDelta,
  forwardFromYawPitch,
  FOV_RANGE,
  PITCH_LIMIT,
  wrapAngle,
  yawPitchTowards,
} from '../../src/scene/camera';
import { clampIndex, isImage, isPdf, naturalCompare, renderSizeFor } from '../../src/slides';

describe('camera math', () => {
  it('yaw 0 / pitch 0 looks at the screen (-z)', () => {
    const f = forwardFromYawPitch(0, 0);
    expect(f.x).toBeCloseTo(0);
    expect(f.y).toBeCloseTo(0);
    expect(f.z).toBeCloseTo(-1);
  });

  it('positive yaw turns left (-x)', () => {
    expect(forwardFromYawPitch(Math.PI / 2, 0).x).toBeCloseTo(-1);
  });

  it('yawPitchTowards inverts forwardFromYawPitch', () => {
    for (const [yaw, pitch] of [
      [0.3, 0.2],
      [-1.2, -0.4],
      [2.5, 0.7],
    ]) {
      const f = forwardFromYawPitch(yaw, pitch);
      const r = yawPitchTowards({ x: 1, y: 2, z: 3 }, { x: 1 + f.x * 4, y: 2 + f.y * 4, z: 3 + f.z * 4 });
      expect(r.yaw).toBeCloseTo(yaw);
      expect(r.pitch).toBeCloseTo(pitch);
    }
    expect(yawPitchTowards({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toEqual({ yaw: 0, pitch: 0 });
  });

  it('clamps pitch and fov', () => {
    expect(clampPitch(10)).toBe(PITCH_LIMIT);
    expect(clampPitch(-10)).toBe(-PITCH_LIMIT);
    expect(clampPitch(0.1)).toBe(0.1);
    expect(clampFov(1)).toBe(FOV_RANGE.min);
    expect(clampFov(500)).toBe(FOV_RANGE.max);
  });

  it('wraps angles into (-PI, PI]', () => {
    expect(wrapAngle(0)).toBeCloseTo(0);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(Math.PI / 2 + 4 * Math.PI)).toBeCloseTo(Math.PI / 2);
  });

  it('converts drag distance using the FOV', () => {
    const d = dragToDelta(900, -450, 60, 900);
    expect(d.dYaw).toBeCloseTo(Math.PI / 3);
    expect(d.dPitch).toBeCloseTo(-Math.PI / 6);
    expect(dragToDelta(10, 0, 60, 0).dYaw).toBeGreaterThan(0);
  });
});

describe('slide helpers', () => {
  it('sorts file names naturally', () => {
    const names = ['slide10.png', 'slide2.png', 'Slide1.png', 'slide.png'];
    expect([...names].sort(naturalCompare)).toEqual(['slide.png', 'Slide1.png', 'slide2.png', 'slide10.png']);
  });

  it('detects file kinds by type or extension', () => {
    expect(isPdf({ name: 'deck.PDF', type: '' })).toBe(true);
    expect(isPdf({ name: 'x', type: 'application/pdf' })).toBe(true);
    expect(isPdf({ name: 'a.png', type: 'image/png' })).toBe(false);
    expect(isImage({ name: 'a.webp', type: '' })).toBe(true);
    expect(isImage({ name: 'x', type: 'image/jpeg' })).toBe(true);
    expect(isImage({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
  });

  it('clamps slide indices', () => {
    expect(clampIndex(-1, 5)).toBe(0);
    expect(clampIndex(9, 5)).toBe(4);
    expect(clampIndex(2.7, 5)).toBe(2);
    expect(clampIndex(3, 0)).toBe(0);
  });

  it('picks a crisp render size with a width cap', () => {
    expect(renderSizeFor(16 / 9)).toEqual({ width: 2560, height: 1440 });
    expect(renderSizeFor(4 / 3)).toEqual({ width: 1920, height: 1440 });
    const wide = renderSizeFor(4);
    expect(wide.width).toBe(2880);
    expect(wide.height).toBe(720);
  });
});
