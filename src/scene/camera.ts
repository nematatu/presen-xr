/** First-person camera orientation math (no three.js dependency so it is unit-testable). */

export interface Direction {
  x: number;
  y: number;
  z: number;
}

export const PITCH_LIMIT = (80 * Math.PI) / 180;
export const FOV_RANGE = { min: 12, max: 75, default: 55 } as const;

/** yaw = 0 looks down -z (towards the screen); positive yaw turns left. */
export function forwardFromYawPitch(yaw: number, pitch: number): Direction {
  return {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
}

export function yawPitchTowards(from: Direction, to: Direction): { yaw: number; pitch: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);
  if (len === 0) return { yaw: 0, pitch: 0 };
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(dy / len) };
}

export function clampPitch(p: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p));
}

export function clampFov(f: number): number {
  return Math.max(FOV_RANGE.min, Math.min(FOV_RANGE.max, f));
}

/** Wrap an angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/**
 * Convert a pointer drag (pixels) into a yaw/pitch delta. Grabbing the scene:
 * dragging right swings the view left.
 */
export function dragToDelta(dxPx: number, dyPx: number, fovDeg: number, viewportHeightPx: number) {
  const radPerPx = ((fovDeg * Math.PI) / 180) / Math.max(1, viewportHeightPx);
  return { dYaw: dxPx * radPerPx, dPitch: dyPx * radPerPx };
}
