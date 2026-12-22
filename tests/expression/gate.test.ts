/**
 * The validation gate and the velocity clamp. The write rules are `edits.test.ts`'s.
 */
import { describe, expect, it } from 'vitest';
import { clampIntoRange, gateAndTransform, refusalNoteKind } from '../../src/expression/gate.js';
import { rowFor } from '../../src/expression/registry.js';

describe('gateAndTransform — read → validate → transform → validate', () => {
  const curvature = rowFor('dynamics', 'curvature')!;

  it('transforms a value inside the row’s domain', () => {
    expect(gateAndTransform(curvature, { kind: 'boundary-power-low' }, 0.3, 2)).toEqual({
      ok: true,
      value: 1 - Math.pow(0.7, 2),
    });
  });

  it('refuses an out-of-domain input rather than repairing it, and names the attribute', () => {
    const refused = gateAndTransform(curvature, { kind: 'boundary-power-low' }, 1.5, 2.5);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.kind).toBe('out-of-domain-input');
    expect(refused.error.detail).toContain('@curvature');
  });

  it('reports a saturation refusal as its own kind, not as an ordinary domain failure', () => {
    const refused = gateAndTransform(curvature, { kind: 'boundary-power-low' }, 0.9, 17);
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.error.kind).toBe('saturation-refused');
  });

  it('maps every transform refusal reason onto the report vocabulary', () => {
    expect(refusalNoteKind('out-of-domain-input')).toBe('out-of-domain-input');
    expect(refusalNoteKind('saturation-to-boundary')).toBe('saturation-refused');
    expect(refusalNoteKind('non-finite-result')).toBe('non-finite-result');
  });
});

describe('clampIntoRange', () => {
  it('reports whether it bit, so the report can count the event', () => {
    expect(clampIntoRange(200, { min: 1, max: 127 })).toEqual({ value: 127, clamped: true });
    expect(clampIntoRange(0.4, { min: 1, max: 127 })).toEqual({ value: 1, clamped: true });
    expect(clampIntoRange(64, { min: 1, max: 127 })).toEqual({ value: 64, clamped: false });
  });
});
