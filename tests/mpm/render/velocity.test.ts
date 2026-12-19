import { describe, it, expect } from 'vitest';
import { okValue } from '../../support/result.js';
import { at } from '../../support/at.js';
import { Element } from '../../../src/xml/XomTypes.js';
import { MissingNodeError } from '../../../src/xml/errors.js';
import { resolveDynamics, type Dynamics } from '../../../src/mpm/elements/maps/data/dynamics.js';
import type { MetricalAccentuation } from '../../../src/mpm/elements/maps/data/metricalAccentuation.js';
import { AccentuationPatternDef } from '../../../src/mpm/elements/styles/defs/AccentuationPatternDef.js';
import {
  computed,
  type PerformedNote,
  type PerformedNotes,
  type Velocity,
} from '../../../src/mpm/render/performedNotes.js';
import {
  DEFAULT_VELOCITY,
  accentuate,
  defaultVelocities,
  dynamicsVelocities,
  figureVelocities,
} from '../../../src/mpm/render/velocity.js';

interface RowOptions {
  readonly isNote?: boolean;
  readonly velocity?: Velocity | null;
  readonly anchorDate?: number | null;
}

/** A row at `date`, a `<note>` with no velocity unless told otherwise. */
function row(
  date: number,
  { isNote = true, velocity = null, anchorDate = null }: RowOptions = {},
): PerformedNote {
  return {
    element: new Element(isNote ? 'note' : 'rest'),
    isNote,
    date,
    datePerf: computed(date),
    durationPerf: computed(720),
    dateEndPerf: null,
    velocity,
    anchorDate,
  };
}

const fromMsm = (value: number): Velocity => ({ value, text: `${String(value)}.0`, origin: 'msm' });
const given = (value: number): Velocity => ({ ...computed(value), origin: 'performance' });

function velocities(notes: PerformedNotes): (Velocity | null)[] {
  return notes.map((note) => note.velocity);
}

/** Every row of `after` but `changed` is the very row of `before` at that index. */
function expectOnlyChanged(before: PerformedNotes, after: PerformedNotes, changed: number[]): void {
  expect(after).toHaveLength(before.length);
  after.forEach((note, i) => {
    const was = at(before, i, 'row');
    if (changed.includes(i)) {
      expect(note).not.toBe(was);
      expect({ ...note, velocity: null }).toEqual({ ...was, velocity: null });
      expect(note.element).toBe(was.element);
    } else expect(note).toBe(was);
  });
}

function dynamics(
  startDate: number,
  endDate: number,
  volume: number,
  {
    transitionTo = null,
    subNote = false,
  }: { transitionTo?: number | null; subNote?: boolean } = {},
): Dynamics {
  return resolveDynamics({
    startDate,
    endDate,
    volumeString: String(volume),
    volume,
    transitionToString: transitionTo === null ? null : String(transitionTo),
    transitionTo,
    curvature: null,
    protraction: null,
    subNoteDynamics: subNote,
  });
}

describe('defaultVelocities', () => {
  it('maps the empty table to the empty table', () => {
    expect(defaultVelocities([])).toEqual([]);
  });

  it('gives every note the default, whatever it had, and leaves every other entry as it was', () => {
    const notes = [row(0), row(360, { isNote: false, velocity: fromMsm(50) }), row(720)];
    const withVelocity = [row(0, { velocity: fromMsm(77) })];
    const out = defaultVelocities(notes);
    expectOnlyChanged(notes, out, [0, 2]);
    expect(velocities(out)).toEqual([DEFAULT_VELOCITY, fromMsm(50), DEFAULT_VELOCITY]);
    expect(velocities(defaultVelocities(withVelocity))).toEqual([DEFAULT_VELOCITY]);
  });
});

describe('dynamicsVelocities', () => {
  it('leaves every row as it was when there are no spans', () => {
    const notes = [row(0), row(720, { velocity: fromMsm(64) })];
    expectOnlyChanged(notes, dynamicsVelocities(notes, []), []);
  });

  it('gives a note the default before the first span and the span curve inside it', () => {
    const notes = [row(0), row(360), row(719), row(1440), row(5000)];
    const spans = [
      { dynamics: dynamics(360, 1440, 60, { transitionTo: 90 }), subNote: false },
      { dynamics: dynamics(1440, Number.MAX_VALUE, 40), subNote: false },
    ];
    const out = dynamicsVelocities(notes, spans);
    expectOnlyChanged(notes, out, [0, 1, 2, 3, 4]);
    const [first, start, inside, second, late] = velocities(out);
    expect(first).toBe(DEFAULT_VELOCITY);
    expect(start).toEqual(given(60));
    // somewhere on the way to 90, spelled as `String` spells it
    expect(inside?.value).toBeGreaterThan(60);
    expect(inside?.value).toBeLessThan(90);
    expect(inside?.text).toBe(String(inside?.value));
    expect(inside?.origin).toBe('performance');
    expect(second).toEqual(given(40));
    expect(late).toEqual(given(40));
  });

  it('passes over every entry that is not a note, velocity and all', () => {
    const notes = [row(0, { isNote: false, velocity: fromMsm(50) }), row(720, { isNote: false })];
    const spans = [{ dynamics: dynamics(0, Number.MAX_VALUE, 60), subNote: false }];
    expectOnlyChanged(notes, dynamicsVelocities(notes, spans), []);
  });

  it('gives a note inside a sub-note span the default and leaves the notes in front of it alone', () => {
    const notes = [row(0), row(360, { velocity: fromMsm(77) }), row(720), row(1440)];
    const spans = [
      { dynamics: dynamics(720, 1440, 60, { subNote: true }), subNote: true },
      { dynamics: dynamics(1440, Number.MAX_VALUE, 40), subNote: false },
    ];
    const out = dynamicsVelocities(notes, spans);
    expectOnlyChanged(notes, out, [2, 3]);
    expect(velocities(out)).toEqual([null, fromMsm(77), DEFAULT_VELOCITY, given(40)]);
  });

  it('does not write the table it was given', () => {
    const notes = Object.freeze([row(0), row(720)]);
    const spans = [{ dynamics: dynamics(0, Number.MAX_VALUE, 60), subNote: false }];
    expect(() => dynamicsVelocities(notes, spans)).not.toThrow();
    expect(velocities(notes)).toEqual([null, null]);
  });
});

/** Length 4; the accentuation at beat `k` is `5 - k` and holds until the next beat. */
function descendingDef(): AccentuationPatternDef {
  const def = okValue(AccentuationPatternDef.fromNameLength('descending', 4));
  [1, 2, 3, 4].forEach((beat) => def.addAccentuation(beat, 5 - beat, 5 - beat, 5 - beat));
  return def;
}

function pattern(overrides: Partial<MetricalAccentuation> = {}): MetricalAccentuation {
  return {
    startDate: 0,
    endDate: Number.MAX_VALUE,
    accentuationPatternDefName: 'descending',
    accentuationPatternDef: descendingDef(),
    scale: 2,
    loop: true,
    stickToMeasures: true,
    ...overrides,
  };
}

describe('accentuate', () => {
  const ppq = 720;

  it('leaves every row as it was when there are no patterns', () => {
    const notes = [row(0, { velocity: fromMsm(64) })];
    expectOnlyChanged(notes, accentuate(notes, [], [], ppq), []);
  });

  it('adds accentuation times scale at each beat, keeping the origin, spelled by String', () => {
    const notes = [0, 720, 1440, 2160, 2880].map((date, i) =>
      row(date, { velocity: i % 2 === 0 ? fromMsm(60) : given(60) }),
    );
    const out = accentuate(notes, [pattern()], [], ppq);
    expectOnlyChanged(notes, out, [0, 1, 2, 3, 4]);
    // 4/4 by default: beats 1, 2, 3, 4, then beat 1 of the next measure
    expect(velocities(out)).toEqual([
      { value: 68, text: '68', origin: 'msm' },
      given(66),
      { value: 64, text: '64', origin: 'msm' },
      given(62),
      { value: 68, text: '68', origin: 'msm' },
    ]);
  });

  it('skips an entry with no velocity and accents a rest that has one', () => {
    const notes = [row(0), row(720, { isNote: false, velocity: fromMsm(50) })];
    const out = accentuate(notes, [pattern()], [], ppq);
    expectOnlyChanged(notes, out, [1]);
    expect(at(out, 1).velocity).toEqual({ value: 56, text: '56', origin: 'msm' });
  });

  it('counts beats in the time signature in force from its date', () => {
    const notes = [row(0, { velocity: given(60) }), row(2160, { velocity: given(60) })];
    const threeFour = [{ date: 0, numerator: 3, denominator: 4 }];
    // 2160 is beat 4 of a 4/4 measure and beat 1 of the second 3/4 one
    expect(at(accentuate(notes, [pattern()], [], ppq), 1).velocity).toEqual(given(62));
    expect(at(accentuate(notes, [pattern()], threeFour, ppq), 1).velocity).toEqual(given(68));
  });

  it('applies a pattern that does not loop once, from its date', () => {
    const notes = [0, 720, 2880, 3600].map((date) => row(date, { velocity: given(60) }));
    const out = accentuate(notes, [pattern({ startDate: 720, loop: false })], [], ppq);
    expectOnlyChanged(notes, out, [1, 2]);
  });

  it('throws MissingNodeError on reaching a pattern whose def did not resolve', () => {
    const notes = [row(0, { velocity: given(60) })];
    const unresolved = pattern({
      accentuationPatternDef: null,
      accentuationPatternDefName: 'nosuch',
    });
    expect(() => accentuate(notes, [unresolved], [], ppq)).toThrow(MissingNodeError);
    expect(() => accentuate(notes, [unresolved], [], ppq)).toThrow(/name="nosuch"/);
  });
});

describe('figureVelocities', () => {
  it('returns the table it was given when no row has an anchor date', () => {
    const notes = [row(0), row(720, { velocity: fromMsm(64) })];
    expect(figureVelocities(notes, () => expect.fail('loudness ran'))).toBe(notes);
  });

  it('runs loudness over stand-ins at their anchor dates, with no velocity, in map order', () => {
    const notes = [row(0), row(300, { anchorDate: 720 }), row(310, { anchorDate: 0 })];
    const seen: PerformedNotes[] = [];
    figureVelocities(notes, (standIns) => {
      seen.push(standIns);
      return standIns;
    });
    expect(seen).toHaveLength(1);
    const standIns = at(seen, 0);
    expect(standIns.map((s) => [s.date, s.velocity])).toEqual([
      [0, null],
      [720, null],
    ]);
    expect(standIns.map((s) => s.element)).toEqual([at(notes, 2).element, at(notes, 1).element]);
  });

  it('orders a NaN anchor as a GenericMap indexes it: in front of the rows added before it', () => {
    const notes = [720, NaN, 0].map((anchorDate, i) => row(i, { anchorDate }));
    let order: number[] = [];
    figureVelocities(notes, (standIns) => {
      order = standIns.map((s) => s.date);
      return standIns;
    });
    expect(order).toEqual([0, NaN, 720]);
  });

  it('gives a figure note its stand-in velocity, keeping its own origin, and leaves the rest', () => {
    const notes = [
      row(0, { velocity: fromMsm(64) }),
      row(300, { anchorDate: 720, velocity: fromMsm(70) }),
      row(310, { anchorDate: 720 }),
      row(320, { anchorDate: 0, velocity: given(80) }),
    ];
    const out = figureVelocities(notes, (standIns) =>
      standIns.map((s) => (s.date === 720 ? { ...s, velocity: given(90) } : s)),
    );
    expectOnlyChanged(notes, out, [1, 2]);
    expect(velocities(out)).toEqual([
      fromMsm(64),
      { value: 90, text: '90', origin: 'msm' },
      given(90),
      given(80),
    ]);
  });
});
