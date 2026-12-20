/**
 * The tempo instruction (`src/mpm/data/tempo.ts`): its arms as `resolveTempo` chooses them, and
 * the tempo it calls for along a transition (`tempoAt`).
 */
import { describe, it, expect } from 'vitest';
import {
  resolveTempo,
  tempoAt,
  type ConstantTempo,
  type Tempo,
  type TransitioningTempo,
} from '../../../src/mpm/data/tempo.js';

function expectTransitioning(tempo: Tempo | null): TransitioningTempo {
  if (tempo === null || tempo.kind !== 'transitioning')
    throw new Error(`expected a transitioning tempo, got ${JSON.stringify(tempo)}`);
  return tempo;
}

/** As {@link expectTransitioning}, for the constant arm. */
function expectConstant(tempo: Tempo | null): ConstantTempo {
  if (tempo === null || tempo.kind !== 'constant')
    throw new Error(`expected a constant tempo, got ${JSON.stringify(tempo)}`);
  return tempo;
}

describe('resolveTempo', () => {
  const span = { startDate: 0, endDate: 720, beatLength: 0.25 };
  const level = (text: string) => ({ text, value: parseFloat(text) });

  it('no @transition.to at all is the constant arm', () => {
    const t = resolveTempo(span, level('120'), null, null);
    expect(t).toEqual({ kind: 'constant', ...span, bpmString: '120', bpm: 120 });
  });

  it('a @transition.to equal to @bpm is the constant arm', () => {
    expect(resolveTempo(span, level('120'), level('120'), 0.5).kind).toBe('constant');
  });

  it('a differing @transition.to is the transitioning arm, with its exponent', () => {
    const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), 0.3));
    expect(t.transitionTo).toBe(120);
    expect(t.meanTempoAt).toBe(0.3);
    expect(t.exponent).toBeCloseTo(Math.log(0.5) / Math.log(0.3), 10);
  });

  it('an absent @meanTempoAt is a linear ramp', () => {
    const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), null));
    expect(t.meanTempoAt).toBe(0.5);
    expect(t.exponent).toBe(1.0);
  });

  it('@meanTempoAt <= 0 collapses onto the target, written form included', () => {
    const t = expectConstant(resolveTempo(span, level('60'), level('120'), 0));
    expect(t.bpm).toBe(120);
    expect(t.bpmString).toBe('120');
  });

  it('@meanTempoAt >= 1 collapses onto the original tempo', () => {
    const t = expectConstant(resolveTempo(span, level('60'), level('120'), 1));
    expect(t.bpm).toBe(60);
    expect(t.bpmString).toBe('60');
  });

  /**
   * `NaN <= 0` and `NaN >= 1` are both false, so a malformed `@meanTempoAt` falls
   * through both collapses into the transition arm and poisons the exponent. Pinned
   * because it is the one place a `<tempo>` can still carry a non-number, and because a
   * `?? 0.5` "tidy-up" here would silently retime every document that has one.
   */
  it('a malformed @meanTempoAt transitions along a NaN exponent', () => {
    const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), NaN));
    expect(t.meanTempoAt).toBeNaN();
    expect(t.exponent).toBeNaN();
  });
});

describe('tempoAt', () => {
  const ramp = (meanTempoAt: number) =>
    expectTransitioning(
      resolveTempo(
        { startDate: 0, endDate: 720, beatLength: 0.25 },
        { text: '60', value: 60 },
        { text: '120', value: 120 },
        meanTempoAt,
      ),
    );

  it('calls for the constant tempo throughout its span', () => {
    const constant = resolveTempo(
      { startDate: 0, endDate: 720, beatLength: 0.25 },
      { text: '120', value: 120 },
      null,
      null,
    );
    expect([0, 1, 500, 10000].map((date) => tempoAt(constant, date))).toEqual([120, 120, 120, 120]);
  });

  it('starts a transition at its bpm and ends it at its target', () => {
    expect(tempoAt(ramp(0.5), 0)).toBeCloseTo(60, 10);
    expect(tempoAt(ramp(0.5), 720)).toBe(120);
  });

  it('is linear at meanTempoAt 0.5', () => {
    // pow(360/720, 1.0) * (120 - 60) + 60 = 90.
    expect(tempoAt(ramp(0.5), 360)).toBeCloseTo(90.0, 5);
  });

  it.each([0.3, 0.7])('bends by the exponent meanTempoAt %s gives', (meanTempoAt) => {
    const exponent = Math.log(0.5) / Math.log(meanTempoAt);
    expect(tempoAt(ramp(meanTempoAt), 360)).toBeCloseTo(Math.pow(0.5, exponent) * 60 + 60, 3);
  });

  it('reaches the mean tempo earlier for meanTempoAt below 0.5, later above it', () => {
    expect(tempoAt(ramp(0.3), 360)).toBeGreaterThan(90.0);
    expect(tempoAt(ramp(0.7), 360)).toBeLessThan(90.0);
  });
});
