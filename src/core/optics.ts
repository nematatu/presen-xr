/**
 * Visual optics helpers: how big things look from a seat, and how legible text is.
 *
 * Visual acuity is given in the decimal notation used in Japan (1.0 = 20/20).
 * The minimum angle of resolution (MAR) is 1 / acuity arcminutes, and a Snellen
 * optotype is recognisable when its height subtends 5 MAR.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const ARCMIN_PER_RAD = (180 / Math.PI) * 60;

/** Fraction of the font size (em) occupied by a full-width Japanese glyph's ink. */
export const CJK_GLYPH_RATIO = 0.88;
/**
 * Comfortable reading needs an "acuity reserve" above the bare recognition threshold
 * (about 2x, see Whittaker & Lovie-Kitchin 1993).
 */
export const READING_RESERVE = 2;
/** Reference slide height in pixels (1920x1080). */
export const REFERENCE_SLIDE_PX = 1080;

export function marArcmin(acuity: number): number {
  if (!(acuity > 0)) throw new RangeError(`acuity must be > 0, got ${acuity}`);
  return 1 / acuity;
}

export interface SlideFit {
  /** Slide image width on the screen, metres */
  width: number;
  /** Slide image height on the screen, metres */
  height: number;
  /** Vertical offset of the slide centre from the screen centre (positive = up), metres */
  offsetY: number;
}

export type SlideAlign = 'center' | 'top';

/** Fit a slide of the given aspect ratio (w/h) into the screen, letterboxing as needed. */
export function fitSlide(screenW: number, screenH: number, slideAspect: number, align: SlideAlign): SlideFit {
  if (!(screenW > 0 && screenH > 0 && slideAspect > 0)) {
    throw new RangeError('screen size and aspect must be positive');
  }
  const screenAspect = screenW / screenH;
  let width: number;
  let height: number;
  if (slideAspect >= screenAspect) {
    width = screenW;
    height = screenW / slideAspect;
  } else {
    height = screenH;
    width = screenH * slideAspect;
  }
  const offsetY = align === 'top' ? (screenH - height) / 2 : 0;
  return { width, height, offsetY };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function distance(a: Vec3, b: Vec3): number {
  return length(sub(a, b));
}

/**
 * Angular height (arcmin) of a small vertical segment of `sizeM` metres centred at
 * `point` on a vertical screen, seen from `eye`. Accounts for foreshortening when
 * looking up/down at the segment.
 */
export function apparentHeightArcmin(eye: Vec3, point: Vec3, sizeM: number): number {
  const d = sub(point, eye);
  const dist = length(d);
  if (dist === 0) return Infinity;
  const uy = d.y / dist;
  const foreshortening = Math.sqrt(Math.max(0, 1 - uy * uy));
  // exact for the segment's own geometry when small; use atan for larger sizes
  return 2 * Math.atan((sizeM * foreshortening) / (2 * dist)) * ARCMIN_PER_RAD;
}

export interface LegibilityInput {
  eye: Vec3;
  /** Point on the screen where the text sits (usually slide centre) */
  point: Vec3;
  /** Physical height of the projected slide, metres */
  slideHeightM: number;
  /** Decimal visual acuity (1.0 = normal) */
  acuity: number;
  /** Slide height in pixels that font sizes are expressed in (default 1080) */
  slidePx?: number;
  reserve?: number;
  glyphRatio?: number;
}

/**
 * Smallest font size (in slide pixels, 1080p by default) that this viewer can read
 * comfortably.
 */
export function minLegibleFontPx(input: LegibilityInput): number {
  const slidePx = input.slidePx ?? REFERENCE_SLIDE_PX;
  const reserve = input.reserve ?? READING_RESERVE;
  const glyphRatio = input.glyphRatio ?? CJK_GLYPH_RATIO;
  const requiredArcmin = 5 * marArcmin(input.acuity) * reserve;
  const metresPerPx = input.slideHeightM / slidePx;
  // small-angle: apparent size scales linearly with physical size
  const arcminPerPx = apparentHeightArcmin(input.eye, input.point, metresPerPx);
  if (!(arcminPerPx > 0)) return Infinity;
  const glyphPx = requiredArcmin / arcminPerPx;
  return glyphPx / glyphRatio;
}

/** PowerPoint widescreen (13.333in x 7.5in = 540pt tall) equivalent of a 1080p pixel size. */
export function pxToPowerPointPt(px: number, slidePx = REFERENCE_SLIDE_PX): number {
  return (px * 540) / slidePx;
}

export type Readability = 'good' | 'ok' | 'poor';

/** Compare the minimum legible size against the font size the speaker uses. */
export function classifyReadability(minPx: number, fontPx: number): Readability {
  if (minPx <= fontPx * 0.75) return 'good';
  if (minPx <= fontPx) return 'ok';
  return 'poor';
}

/**
 * Gaussian blur (CSS `blur()` std-deviation, in screen pixels) that turns an
 * ideal 1.0-acuity view into a view with the given acuity. Blur adds in
 * quadrature, so the extra sigma is 0.5 * sqrt(MAR^2 - 1) arcmin.
 */
export function blurSigmaPx(acuity: number, verticalFovDeg: number, viewportHeightPx: number): number {
  const mar = marArcmin(acuity);
  if (mar <= 1) return 0;
  const sigmaArcmin = 0.5 * Math.sqrt(mar * mar - 1);
  const pxPerArcmin = viewportHeightPx / (verticalFovDeg * 60);
  return sigmaArcmin * pxPerArcmin;
}

/** Horizontal off-axis angle between the viewer and the screen normal (degrees). */
export function horizontalOffAxisDeg(eye: Vec3, screenCentre: Vec3): number {
  const dx = eye.x - screenCentre.x;
  const dz = eye.z - screenCentre.z;
  return Math.abs(Math.atan2(dx, dz)) * (180 / Math.PI);
}

/** Vertical angle the viewer looks up to reach `point` (degrees, positive = up). */
export function elevationDeg(eye: Vec3, point: Vec3): number {
  const d = sub(point, eye);
  return Math.atan2(d.y, Math.hypot(d.x, d.z)) * (180 / Math.PI);
}

/** Angular width (degrees) of a slide of physical width `widthM` seen from `eye`. */
export function angularWidthDeg(eye: Vec3, centre: Vec3, widthM: number): number {
  const left = { x: centre.x - widthM / 2, y: centre.y, z: centre.z };
  const right = { x: centre.x + widthM / 2, y: centre.y, z: centre.z };
  const a = sub(left, eye);
  const b = sub(right, eye);
  const cos = (a.x * b.x + a.y * b.y + a.z * b.z) / (length(a) * length(b));
  return Math.acos(Math.min(1, Math.max(-1, cos))) * (180 / Math.PI);
}
