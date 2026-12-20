/**
 * The dynamics instruction: its curve (`src/mpm/data/dynamics.ts`), and how the dynamics pass
 * reads a `<dynamics>` (`readDynamicsInstructions`) and shapes the channel volume of a sub-note
 * span (`renderDynamics`).
 */
import { describe, it, expect } from 'vitest';
import {
  dynamicsAt,
  isConstantDynamics,
  resolveDynamics,
  subNoteDynamicsSegment,
  type Dynamics,
} from '../../../src/mpm/data/dynamics.js';
import { readDynamicsInstructions, renderDynamics } from '../../../src/mpm/render/dynamics.js';
import { parsedNumber } from '../../../src/fields/read.js';
import { collectInto, type Report } from '../../../src/prelude/index.js';
import { mapReadingOf } from '../../support/documents.js';
import { at } from '../../support/at.js';
import { pairwise } from '../../../src/prelude/seq.js';

/**
 * A resolved {@link Dynamics} built by hand, for the Bézier tests that take one directly.
 *
 * It goes through the real {@link resolveDynamics}, so the substitutions — an omitted
 * `transitionTo` becoming `volume`, omitted curve parameters becoming 0.0, the control points
 * being derived — are the ones under test rather than a second implementation of them.
 * `endDate` defaults to `Number.MAX_VALUE`, which is what `GenericMap.nextDateOfType` answers
 * for a last instruction.
 */
function dyn(o: {
  startDate?: number;
  endDate?: number;
  volume: number;
  volumeString?: string;
  transitionTo?: number | null;
  transitionToString?: string | null;
  curvature?: number | null;
  protraction?: number | null;
  subNoteDynamics?: boolean;
}): Dynamics {
  return resolveDynamics({
    startDate: o.startDate ?? 0,
    endDate: o.endDate ?? Number.MAX_VALUE,
    volumeString: o.volumeString ?? String(o.volume),
    volume: o.volume,
    transitionToString: o.transitionToString ?? null,
    transitionTo: o.transitionTo ?? null,
    curvature: o.curvature ?? null,
    protraction: o.protraction ?? null,
    subNoteDynamics: o.subNoteDynamics ?? false,
  });
}

describe('Dynamics', () => {
  /**
   * The predicate is `transitionTo === volume`, and these are the three states it can be
   * asked about: `numericDynamicsValue` never returns null and `resolveDynamics` fills an
   * absent `@transition.to` from `volume`, so neither field is ever null here.
   */
  describe('isConstantDynamics', () => {
    it('no transition.to at all => constant', () => {
      expect(isConstantDynamics(dyn({ volume: 80 }))).toBe(true);
    });

    it('equal values => constant', () => {
      expect(isConstantDynamics(dyn({ volume: 80, transitionTo: 80 }))).toBe(true);
    });

    it('different values => not constant', () => {
      expect(isConstantDynamics(dyn({ volume: 60, transitionTo: 100 }))).toBe(false);
    });
  });

  describe('resolving the same element twice', () => {
    /** The resolved half is `readonly` and derives its control points at read time. */
    it('two independently resolved data with the same parameters agree everywhere', () => {
      const parameters = {
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0.2,
      };
      const a = dyn(parameters);
      const b = dyn(parameters);

      for (const date of [0, 100, 250, 500, 750, 999, 1000]) {
        expect(dynamicsAt(b, date)).toBe(dynamicsAt(a, date));
      }
    });
  });

  describe('computeInnerControlPointsXPositions', () => {
    // The method is private; these reach it through `dynamicsAt` and
    // `subNoteDynamicsSegment`.

    it('curvature=0, protraction=0 => linear Bezier control points (x1=0, x2=1)', () => {
      // x1=0, x2=1 collapses the Bezier x(t) to t^2(3-2t), the same cubic as the dynamics
      // S-curve, so date 500 is t=0.5 and y = 0.5 * (100 - 50) + 50 = 75.
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      const dynAtMid = dynamicsAt(dd, 500);
      expect(dynAtMid).toBeCloseTo(75.0, 0);
    });

    it('curvature=0.5, protraction=0 => x1=0.5, x2=0.5', () => {
      // protraction=0 makes x1=curvature and x2=1-curvature, so both are 0.5 and x(0.5) is
      // still 0.5: the date midpoint keeps mapping to t=0.5, hence the same 75.
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0.5,
        protraction: 0,
      });

      const dynAtMid = dynamicsAt(dd, 500);
      expect(dynAtMid).toBeCloseTo(75.0, 0);
    });

    it('curvature=0.3, protraction=0.4: verify x1 and x2 via formula', () => {
      // The formula gives x1=0.58, x2=0.82, both shifted right of the symmetric 0.3/0.7.
      // Checked through the curve: a right-shifted x means the transition happens later,
      // so the midpoint sits below the protraction=0 case.
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0.4,
      });

      expect(dynamicsAt(dd, 0)).toBeCloseTo(0.0, 5);
      expect(dynamicsAt(dd, 1000)).toBeCloseTo(100.0, 5);

      const dynAtMid = dynamicsAt(dd, 500);
      const ddSym = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0,
      });

      const dynAtMidSym = dynamicsAt(ddSym, 500);
      expect(dynAtMid).toBeLessThan(dynAtMidSym);
    });

    it('curvature=0.3, protraction=-0.4: negative protraction shifts transition earlier', () => {
      // The formula gives x1=0.18, x2=0.42, both left of the symmetric 0.3/0.7, so the
      // transition happens earlier and the midpoint sits above the protraction=0 case.
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: -0.4,
      });

      expect(dynamicsAt(dd, 0)).toBeCloseTo(0.0, 5);
      expect(dynamicsAt(dd, 1000)).toBeCloseTo(100.0, 5);

      const ddSym = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0,
      });

      const dynAtMidSym = dynamicsAt(ddSym, 500);
      const dynAtMid = dynamicsAt(dd, 500);
      expect(dynAtMid).toBeGreaterThan(dynAtMidSym);
    });
  });

  describe('getTForDate (via getDynamicsAt)', () => {
    it('at startDate: returns volume (t=0)', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 0)).toBe(50);
    });

    it('at endDate: returns transitionTo (t=1)', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 1000)).toBe(100);
    });

    it('at midpoint with linear curve (curvature=0, protraction=0): t approx 0.5', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      // x(t) = t^2(3-2t) is exactly 0.5 at t=0.5, so date 500 is the midpoint in t as well
      // as in date space, and y(0.5) = 0.5 * (100 - 50) + 50 = 75.
      expect(dynamicsAt(dd, 500)).toBeCloseTo(75.0, 1);
    });

    it('binary search converges: many intermediate points', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      let prev = dynamicsAt(dd, 0);
      for (let d = 10; d <= 1000; d += 10) {
        const curr = dynamicsAt(dd, d);
        expect(curr).toBeGreaterThanOrEqual(prev);
        prev = curr;
      }
    });

    it('binary search converges with non-zero curvature and protraction', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.7,
        protraction: 0.5,
      });

      let prev = dynamicsAt(dd, 0);
      for (let d = 10; d <= 1000; d += 10) {
        const curr = dynamicsAt(dd, d);
        expect(curr).toBeGreaterThanOrEqual(prev - 0.01); // small tolerance for numerical precision
        prev = curr;
      }
    });
  });

  describe('getDynamicsAt', () => {
    it('constant dynamics returns volume at any date', () => {
      const dd = dyn({ startDate: 0, endDate: 960, volume: 80, transitionTo: null });

      expect(dynamicsAt(dd, 0)).toBe(80);
      expect(dynamicsAt(dd, 480)).toBe(80);
      expect(dynamicsAt(dd, 960)).toBe(80);
    });

    it('constant dynamics: volume == transitionTo returns volume', () => {
      const dd = dyn({ startDate: 0, endDate: 960, volume: 80, transitionTo: 80 });

      expect(dynamicsAt(dd, 480)).toBe(80);
    });

    it('returns volume for dates before startDate', () => {
      const dd = dyn({
        startDate: 100,
        endDate: 500,
        volume: 60,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 50)).toBe(60);
    });

    it('returns transitionTo for dates at or after endDate', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 500,
        volume: 60,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 500)).toBe(100);
      expect(dynamicsAt(dd, 600)).toBe(100);
    });

    it('S-curve: at t=0 returns volume, at t=1 returns transitionTo', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 0)).toBe(50);
      expect(dynamicsAt(dd, 1000)).toBe(100);
    });

    it('S-curve formula verification at t=0.5', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      // y(0.5) = ((3 - 2*0.5) * 0.25) * (100 - 50) + 50 = 75.
      expect(dynamicsAt(dd, 500)).toBeCloseTo(75.0, 1);
    });

    it('S-curve formula at t=0.25 and t=0.75', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      // With curvature=0, protraction=0 both x(t) and y(t) are t^2(3-2t), so t=0.25 falls
      // at date 156.25 with dynamics 15.625, and t=0.75 at date 843.75 with 84.375.
      expect(dynamicsAt(dd, 156.25)).toBeCloseTo(15.625, 0);
      expect(dynamicsAt(dd, 843.75)).toBeCloseTo(84.375, 0);
    });

    it('descending transition: volume=100, transitionTo=50', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 100,
        transitionTo: 50,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(dd, 0)).toBe(100);
      expect(dynamicsAt(dd, 1000)).toBe(50);
      // y(0.5) = 0.5 * (50 - 100) + 100 = 75, the same midpoint as the ascending case.
      expect(dynamicsAt(dd, 500)).toBeCloseTo(75.0, 0);
    });

    it('high curvature produces a sharper S-curve', () => {
      // High curvature pulls the inner control points together, making the transition more
      // abrupt: a slower start and a faster end than the linear curve.
      const ddSharp = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.9,
        protraction: 0,
      });

      const ddLinear = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      expect(dynamicsAt(ddSharp, 300)).toBeLessThan(dynamicsAt(ddLinear, 300));
      expect(dynamicsAt(ddSharp, 700)).toBeGreaterThan(dynamicsAt(ddLinear, 700));
    });
  });

  describe('getSubNoteDynamicsSegment', () => {
    it('returns at least start and end points', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      const segments = subNoteDynamicsSegment(dd, 200);
      expect(segments.length).toBeGreaterThanOrEqual(2);
      expect(at(segments, 0)[0]).toBeCloseTo(0, 5);
      expect(at(segments, 0)[1]).toBeCloseTo(50, 1);
      const last = at(segments, segments.length - 1);
      expect(last[0]).toBeCloseTo(1000, 5);
      expect(last[1]).toBeCloseTo(100, 1);
    });

    it('smaller maxStepSize produces more segments', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      const coarse = subNoteDynamicsSegment(dd, 50);
      const fine = subNoteDynamicsSegment(dd, 10);
      expect(fine.length).toBeGreaterThan(coarse.length);
    });

    it('adjacent segments differ by at most maxStepSize in dynamics', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.5,
        protraction: 0.3,
      });

      const maxStep = 10;
      const segments = subNoteDynamicsSegment(dd, maxStep);

      pairwise(segments).forEach(([before, after]) => {
        expect(Math.abs(after[1] - before[1])).toBeLessThanOrEqual(maxStep + 0.01); // small tolerance
      });
    });

    it('dates in segments are monotonically increasing', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: -0.2,
      });

      const segments = subNoteDynamicsSegment(dd, 15);
      pairwise(segments).forEach(([before, after]) => {
        expect(after[0]).toBeGreaterThanOrEqual(before[0]);
      });
    });

    it('constant dynamics produces exactly 2 segments', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 80,
        transitionTo: 80,
        curvature: 0,
        protraction: 0,
      });

      const segments = subNoteDynamicsSegment(dd, 5);
      // Both endpoints have the same dynamics value, so no subdivision needed
      expect(segments.length).toBe(2);
    });

    it('large maxStepSize with small dynamics range produces few segments', () => {
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 50,
        transitionTo: 60,
        curvature: 0,
        protraction: 0,
      });

      const segments = subNoteDynamicsSegment(dd, 20);
      // Range is only 10, maxStep is 20, so 2 segments suffice
      expect(segments.length).toBe(2);
    });

    it('getSubNoteDynamicsSegment with non-zero start and curvature', () => {
      const dd = dyn({
        startDate: 500,
        endDate: 1500,
        volume: 20,
        transitionTo: 90,
        curvature: 0.6,
        protraction: 0,
      });

      const segments = subNoteDynamicsSegment(dd, 10);
      expect(at(segments, 0)[0]).toBeCloseTo(500, 5);
      expect(at(segments, 0)[1]).toBeCloseTo(20, 1);
      const last = at(segments, segments.length - 1);
      expect(last[0]).toBeCloseTo(1500, 5);
      expect(last[1]).toBeCloseTo(90, 1);
    });
  });

  describe('comprehensive S-curve mathematics', () => {
    it('the S-curve formula y(t)=(3-2t)*t^2 at several t values', () => {
      // S-curve normalized: f(t) = (3-2t)*t^2
      // f(0) = 0, f(0.25)=0.15625, f(0.5)=0.5, f(0.75)=0.84375, f(1)=1
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      // x(t) and y(t)/100 are the same function here, so dynamics = date/10 throughout.
      expect(dynamicsAt(dd, 156.25)).toBeCloseTo(15.625, 0);
      expect(dynamicsAt(dd, 500)).toBeCloseTo(50.0, 0);
      expect(dynamicsAt(dd, 843.75)).toBeCloseTo(84.375, 0);
    });

    it('symmetry: crescendo and diminuendo midpoint values are symmetric', () => {
      const ddCresc = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      const ddDim = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 100,
        transitionTo: 0,
        curvature: 0,
        protraction: 0,
      });

      const crescMid = dynamicsAt(ddCresc, 500);
      const dimMid = dynamicsAt(ddDim, 500);
      expect(crescMid + dimMid).toBeCloseTo(100.0, 0);
    });

    it('protraction shifts the x-curve control points, changing dynamics distribution', () => {
      // Positive protraction raises x1 and x2, so the x-curve accumulates faster at small
      // t, a given date maps to a lower t, and the transition is delayed.
      const ddPos = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0.5,
      });

      const ddNeg = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: -0.5,
      });

      const ddZero = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0.3,
        protraction: 0,
      });

      expect(dynamicsAt(ddPos, 0)).toBeCloseTo(0, 5);
      expect(dynamicsAt(ddNeg, 0)).toBeCloseTo(0, 5);
      expect(dynamicsAt(ddPos, 1000)).toBeCloseTo(100, 5);
      expect(dynamicsAt(ddNeg, 1000)).toBeCloseTo(100, 5);

      const dynPosMid = dynamicsAt(ddPos, 500);
      const dynNegMid = dynamicsAt(ddNeg, 500);
      const dynZeroMid = dynamicsAt(ddZero, 500);
      expect(dynPosMid).not.toBeCloseTo(dynNegMid, 0);

      expect(dynZeroMid).not.toBeCloseTo(dynPosMid, 0);
    });

    it('curvature=0 special case: x(t) = t^2(3-2t) which gives date=dynamics/100 * endDate', () => {
      // With x1=0, x2=1 both x(t) and y(t) use the cubic (3-2t)*t^2, so the date fraction
      // equals the dynamics fraction.
      const dd = dyn({
        startDate: 0,
        endDate: 1000,
        volume: 0,
        transitionTo: 100,
        curvature: 0,
        protraction: 0,
      });

      for (const date of [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]) {
        expect(dynamicsAt(dd, date)).toBeCloseTo(date / 10, 0);
      }
    });
  });
});

/** The `<dynamicsMap>` holding `dynamics`, under `header`, as the dynamics pass reads it. */
function instructionsOf(dynamics: string, header = '') {
  const { map, scope } = mapReadingOf(`<dynamicsMap>${dynamics}</dynamicsMap>`, header);
  return readDynamicsInstructions(map, scope);
}

/** The dynamics entry `index` of `dynamics` reads as, checked, and what reading it reported. */
function readingAt(dynamics: string, index = 0, header = '') {
  const reading = at(instructionsOf(dynamics, header).dynamics, index, 'reading');
  if (reading.value === null) throw new Error(`entry ${String(index)} reads as no dynamics`);
  return { dynamics: reading.value, reports: reading.reports };
}

describe('readDynamicsInstructions', () => {
  it('reads date, volume, transition.to, curvature, protraction and subNoteDynamics', () => {
    const { dynamics } = readingAt(
      '<dynamics date="100.0" volume="80" transition.to="120" curvature="0.5"' +
        ' protraction="0.3" subNoteDynamics="true" />',
    );
    expect(dynamics).toMatchObject({
      startDate: 100,
      volume: 80,
      volumeString: '80',
      transitionTo: 120,
      curvature: 0.5,
      protraction: 0.3,
      subNoteDynamics: true,
    });
  });

  it('keeps a style-relative volume as a string AND resolves it through the style', () => {
    // Entry 0 is the <style> switch, so the instruction is entry 1.
    const { dynamics } = readingAt(
      '<style date="0.0" name.ref="s" /><dynamics date="0.0" volume="forte" />',
      1,
      '<dynamicsStyles><styleDef name="s"><dynamicsDef name="forte" value="96.0" />' +
        '</styleDef></dynamicsStyles>',
    );
    expect(dynamics.volumeString).toBe('forte');
    expect(dynamics.volume).toBe(96.0);
  });

  it('falls back to 100 for a name no style resolves, and reports it', () => {
    const { dynamics, reports } = readingAt('<dynamics date="0.0" volume="forte" />');
    expect(dynamics.volumeString).toBe('forte');
    expect(dynamics.volume).toBe(100.0);
    expect(reports).toHaveLength(1);
  });

  it.each([
    ['curvature="2"', { curvature: 1, protraction: 0 }, /curvature value: 2 > 1\.0/],
    ['curvature="-0.5"', { curvature: 0, protraction: 0 }, /curvature value: -0\.5 < 0\.0/],
    ['protraction="1.5"', { curvature: 0, protraction: 1 }, /protraction value: 1\.5 > 1\.0/],
    ['protraction="-3"', { curvature: 0, protraction: -1 }, /protraction value: -3 < -1\.0/],
  ])(
    'clamps %s on a transition into range, and reports the clamp',
    (attribute, clamped, report) => {
      const { dynamics, reports } = readingAt(
        `<dynamics date="0.0" volume="40" transition.to="80" ${attribute} />`,
      );
      expect(dynamics).toMatchObject(clamped);
      expect(reports).toEqual([expect.stringMatching(report)]);
    },
  );

  it('reads no curve parameter of a dynamics without a transition, so clamps none', () => {
    const { dynamics, reports } = readingAt('<dynamics date="0.0" volume="40" curvature="2" />');
    expect(dynamics.curvature).toBe(0);
    expect(reports).toEqual([]);
  });

  it('reads an entry that is no <dynamics>, or lacks @volume, as no dynamics', () => {
    const { dynamics } = instructionsOf(
      '<style date="0.0" name.ref="s" /><dynamics date="0.0" /><dynamics date="1.0" volume="9" />',
    );
    expect(dynamics.map(({ value }) => value?.volume ?? null)).toEqual([null, null, 9]);
  });
});

/**
 * The CC 7 reset at an ordinary instruction, which no fixture reaches after a sub-note curve that
 * ends at 100 (RULE T4): the curve's last entry holds 100 already, so Java, which writes it
 * `100.0` and tests the text against `100.0`, adds no reset there.
 */
describe('the channel volume reset at an ordinary instruction', () => {
  function channelVolumes(dynamics: string) {
    const reports: string[] = [];
    const report: Report = collectInto(reports);
    const { channelVolumeMap } = renderDynamics([], instructionsOf(dynamics), report);
    if (channelVolumeMap === null) throw new Error('no channelVolumeMap');
    return channelVolumeMap.entries.map((entry) => ({
      date: parsedNumber(entry.date),
      value: parsedNumber(entry.value),
      mandatory: entry.mandatory === 'true',
    }));
  }

  it('follows a sub-note curve that ends at 100 with no reset', () => {
    const volumes = channelVolumes(
      '<dynamics date="0" volume="40" transition.to="100" subNoteDynamics="true"/>' +
        '<dynamics date="720" volume="60"/>',
    );
    expect(volumes.at(-1)).toEqual({ date: 720, value: 100, mandatory: false });
    expect(volumes.filter((v) => v.date === 720)).toHaveLength(1);
  });

  it('resets a sub-note curve that ends elsewhere, and only once for a run of instructions', () => {
    const volumes = channelVolumes(
      '<dynamics date="0" volume="40" transition.to="90" subNoteDynamics="true"/>' +
        '<dynamics date="720" volume="60"/><dynamics date="1440" volume="70"/>',
    );
    expect(volumes.slice(-2)).toEqual([
      { date: 720, value: 90, mandatory: false },
      { date: 720, value: 100, mandatory: true },
    ]);
  });

  it('shapes no curve for the map’s last instruction, sub-note or not', () => {
    const volumes = channelVolumes(
      '<dynamics date="0" volume="40" transition.to="90" subNoteDynamics="true"/>',
    );
    expect(volumes).toEqual([{ date: 0, value: 100, mandatory: true }]);
  });
});
