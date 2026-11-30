import { describe, expect, it } from 'vitest';
import {
  angularWidthDeg,
  apparentHeightArcmin,
  ARCMIN_PER_RAD,
  blurSigmaPx,
  CJK_GLYPH_RATIO,
  classifyReadability,
  distance,
  elevationDeg,
  fitSlide,
  horizontalOffAxisDeg,
  marArcmin,
  minLegibleFontPx,
  pxToPowerPointPt,
  READING_RESERVE,
} from '../../src/core/optics';

describe('marArcmin', () => {
  it('is the reciprocal of decimal acuity', () => {
    expect(marArcmin(1)).toBe(1);
    expect(marArcmin(0.5)).toBe(2);
    expect(marArcmin(2)).toBe(0.5);
  });
  it('rejects non-positive acuity', () => {
    expect(() => marArcmin(0)).toThrow(RangeError);
    expect(() => marArcmin(-1)).toThrow(RangeError);
    expect(() => marArcmin(Number.NaN)).toThrow(RangeError);
  });
});

describe('fitSlide', () => {
  it('letterboxes a 16:9 slide on a 4:3 screen', () => {
    const f = fitSlide(4, 3, 16 / 9, 'center');
    expect(f.width).toBeCloseTo(4);
    expect(f.height).toBeCloseTo(2.25);
    expect(f.offsetY).toBe(0);
  });
  it('top-aligns when requested', () => {
    const f = fitSlide(4, 3, 16 / 9, 'top');
    expect(f.offsetY).toBeCloseTo((3 - 2.25) / 2);
  });
  it('pillarboxes a 4:3 slide on a 16:9 screen', () => {
    const f = fitSlide(16, 9, 4 / 3, 'top');
    expect(f.height).toBeCloseTo(9);
    expect(f.width).toBeCloseTo(12);
    expect(f.offsetY).toBeCloseTo(0);
  });
  it('fills an exactly matching screen', () => {
    const f = fitSlide(3.2, 1.8, 16 / 9, 'center');
    expect(f.width).toBeCloseTo(3.2, 10);
    expect(f.height).toBeCloseTo(1.8, 10);
    expect(f.offsetY).toBe(0);
  });
  it('validates input', () => {
    expect(() => fitSlide(0, 1, 1, 'top')).toThrow();
    expect(() => fitSlide(1, 1, 0, 'top')).toThrow();
  });
});

describe('apparentHeightArcmin', () => {
  it('matches the small-angle approximation head-on', () => {
    const eye = { x: 0, y: 1.2, z: 10 };
    const point = { x: 0, y: 1.2, z: 0 };
    expect(apparentHeightArcmin(eye, point, 0.01)).toBeCloseTo((0.01 / 10) * ARCMIN_PER_RAD, 4);
  });
  it('shrinks when looking up at the text (foreshortening)', () => {
    const point = { x: 0, y: 1.2, z: 0 };
    const level = apparentHeightArcmin({ x: 0, y: 1.2, z: 3 }, point, 0.01);
    const below = apparentHeightArcmin({ x: 0, y: -1.8, z: 3 }, point, 0.01);
    expect(below).toBeLessThan(level);
  });
  it('is not affected by horizontal offset beyond distance', () => {
    const point = { x: 0, y: 0, z: 0 };
    const a = apparentHeightArcmin({ x: 3, y: 0, z: 4 }, point, 0.01);
    const b = apparentHeightArcmin({ x: 0, y: 0, z: 5 }, point, 0.01);
    expect(a).toBeCloseTo(b, 8);
  });
  it('is infinite at zero distance', () => {
    expect(apparentHeightArcmin({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 1)).toBe(Infinity);
  });
});

describe('minLegibleFontPx', () => {
  const point = { x: 0, y: 2, z: 0 };
  const slideHeightM = 1.8;

  it('follows the Snellen-based formula head-on', () => {
    const eye = { x: 0, y: 2, z: 9 };
    const arcminPerPx = (slideHeightM / 1080 / 9) * ARCMIN_PER_RAD;
    const expected = (5 * READING_RESERVE) / arcminPerPx / CJK_GLYPH_RATIO;
    expect(minLegibleFontPx({ eye, point, slideHeightM, acuity: 1 })).toBeCloseTo(expected, 3);
  });

  it('scales linearly with distance and inversely with acuity', () => {
    const near = minLegibleFontPx({ eye: { x: 0, y: 2, z: 5 }, point, slideHeightM, acuity: 1 });
    const far = minLegibleFontPx({ eye: { x: 0, y: 2, z: 10 }, point, slideHeightM, acuity: 1 });
    expect(far / near).toBeCloseTo(2, 3);
    const poor = minLegibleFontPx({ eye: { x: 0, y: 2, z: 10 }, point, slideHeightM, acuity: 0.5 });
    expect(poor / far).toBeCloseTo(2, 6);
  });

  it('is smaller for a bigger screen', () => {
    const eye = { x: 0, y: 2, z: 8 };
    const small = minLegibleFontPx({ eye, point, slideHeightM: 1.2, acuity: 1 });
    const big = minLegibleFontPx({ eye, point, slideHeightM: 2.4, acuity: 1 });
    expect(big).toBeCloseTo(small / 2, 6);
  });

  it('honours custom reference resolution, reserve and glyph ratio', () => {
    const eye = { x: 0, y: 2, z: 8 };
    const a = minLegibleFontPx({ eye, point, slideHeightM, acuity: 1 });
    const b = minLegibleFontPx({ eye, point, slideHeightM, acuity: 1, slidePx: 2160 });
    expect(b / a).toBeCloseTo(2, 6);
    const c = minLegibleFontPx({ eye, point, slideHeightM, acuity: 1, reserve: 1, glyphRatio: 1 });
    expect(a / c).toBeCloseTo(READING_RESERVE / CJK_GLYPH_RATIO, 6);
  });

  it('gives sensible real-world numbers (9 m, 1.8 m slide, 20/20 → ~18px)', () => {
    const v = minLegibleFontPx({ eye: { x: 0, y: 2, z: 9 }, point, slideHeightM, acuity: 1 });
    expect(v).toBeGreaterThan(14);
    expect(v).toBeLessThan(22);
  });
});

describe('classifyReadability', () => {
  it('buckets against the speaker font size', () => {
    expect(classifyReadability(20, 32)).toBe('good');
    expect(classifyReadability(24, 32)).toBe('good');
    expect(classifyReadability(30, 32)).toBe('ok');
    expect(classifyReadability(32, 32)).toBe('ok');
    expect(classifyReadability(33, 32)).toBe('poor');
    expect(classifyReadability(Infinity, 32)).toBe('poor');
  });
});

describe('pxToPowerPointPt', () => {
  it('maps 1080 px to the 540 pt widescreen slide height', () => {
    expect(pxToPowerPointPt(1080)).toBe(540);
    expect(pxToPowerPointPt(36)).toBe(18);
    expect(pxToPowerPointPt(36, 2160)).toBe(9);
  });
});

describe('blurSigmaPx', () => {
  it('is zero for normal or better vision', () => {
    expect(blurSigmaPx(1, 55, 900)).toBe(0);
    expect(blurSigmaPx(1.5, 55, 900)).toBe(0);
  });
  it('adds blur in quadrature for poorer vision', () => {
    const pxPerArcmin = 900 / (55 * 60);
    expect(blurSigmaPx(0.5, 55, 900)).toBeCloseTo(0.5 * Math.sqrt(3) * pxPerArcmin, 8);
  });
  it('grows when zooming in (smaller FOV) and with worse acuity', () => {
    expect(blurSigmaPx(0.3, 20, 900)).toBeGreaterThan(blurSigmaPx(0.3, 55, 900));
    expect(blurSigmaPx(0.1, 55, 900)).toBeGreaterThan(blurSigmaPx(0.3, 55, 900));
  });
});

describe('geometry helpers', () => {
  it('distance', () => {
    expect(distance({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 12 })).toBe(13);
  });
  it('horizontal off-axis angle', () => {
    const c = { x: 0, y: 2, z: 0 };
    expect(horizontalOffAxisDeg({ x: 0, y: 1, z: 5 }, c)).toBeCloseTo(0);
    expect(horizontalOffAxisDeg({ x: 5, y: 1, z: 5 }, c)).toBeCloseTo(45);
    expect(horizontalOffAxisDeg({ x: -5, y: 1, z: 5 }, c)).toBeCloseTo(45);
  });
  it('elevation angle', () => {
    expect(elevationDeg({ x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 })).toBeCloseTo(45);
    expect(elevationDeg({ x: 0, y: 2, z: 1 }, { x: 0, y: 1, z: 0 })).toBeCloseTo(-45);
  });
  it('angular width', () => {
    // 2 m wide at 1 m distance → 2*atan(1) = 90°
    expect(angularWidthDeg({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 2)).toBeCloseTo(90);
  });
});
