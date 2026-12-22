/**
 * The rubato instruction (`src/mpm/data/rubato.ts`): the warp `resolveRubato` makes of an
 * instruction and its def, clamps included.
 */
import { describe, it, expect } from 'vitest';
import { resolveRubato, type RubatoDeclaration } from '../../../src/mpm/data/rubato.js';

describe('resolveRubato', () => {
  const span = { startDate: 0, endDate: 1440 };
  /** An element that carries no warp attribute at all — every parameter comes from the def. */
  const absent: RubatoDeclaration = {};

  const def = (frameLength: number, intensity: number, lateStart: number, earlyEnd: number) => ({
    frameLength,
    intensity,
    lateStart,
    earlyEnd,
  });

  it('rejects an instruction with no frame from either source', () => {
    expect(resolveRubato(span, absent, null)).toBeNull();
  });

  it('inherits all four parameters from the def', () => {
    const r = resolveRubato(span, absent, def(360, 2.0, 0.2, 0.8));
    expect(r).toEqual({
      ...span,
      frameLength: 360,
      intensity: 2.0,
      lateStart: 0.2,
      earlyEnd: 0.8,
      loop: false,
    });
  });

  it('lets a declared value beat the def', () => {
    const r = resolveRubato(span, { frameLength: 720, intensity: 3.0 }, def(360, 2.0, 0.2, 0.8))!;
    expect(r.frameLength).toBe(720);
    expect(r.intensity).toBe(3.0);
    // the two it does NOT declare still come from the def
    expect(r.lateStart).toBe(0.2);
    expect(r.earlyEnd).toBe(0.8);
  });

  /**
   * Presence, not usability: a malformed attribute is `NaN`, which is not nullish, so it
   * beats the def exactly as a usable value would — and then survives the clamps, since
   * every comparison against `NaN` is false. Pinned here because a `?? ` written against
   * `Number.isNaN` instead of nullishness would silently re-warp such documents.
   */
  it('a malformed declared value still beats the def, and is not clamped away', () => {
    const r = resolveRubato(
      span,
      { frameLength: NaN, lateStart: NaN, earlyEnd: NaN },
      def(360, 2.0, 0.2, 0.8),
    )!;
    expect(r.frameLength).toBeNaN();
    expect(r.lateStart).toBeNaN();
    expect(r.earlyEnd).toBeNaN();
  });

  it('falls back to the identity warp where neither source says anything', () => {
    const r = resolveRubato(span, { frameLength: 720 }, null)!;
    expect(r.intensity).toBe(1.0);
    expect(r.lateStart).toBe(0.0);
    expect(r.earlyEnd).toBe(1.0);
    expect(r.loop).toBe(false);
  });

  it('floors lateStart at 0 and caps earlyEnd at 1', () => {
    const r = resolveRubato(span, { frameLength: 720, lateStart: -0.5, earlyEnd: 1.5 }, null)!;
    expect(r.lateStart).toBe(0.0);
    expect(r.earlyEnd).toBe(1.0);
  });

  it('widens an inverted window to the whole frame', () => {
    const r = resolveRubato(span, { frameLength: 720, lateStart: 0.8, earlyEnd: 0.2 }, null)!;
    expect(r.lateStart).toBe(0.0);
    expect(r.earlyEnd).toBe(1.0);
  });

  it('widens an empty window to the whole frame', () => {
    const r = resolveRubato(span, { frameLength: 720, lateStart: 0.5, earlyEnd: 0.5 }, null)!;
    expect(r.lateStart).toBe(0.0);
    expect(r.earlyEnd).toBe(1.0);
  });
});
