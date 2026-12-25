/**
 * The definitions a style holds, as the render reads them (`src/mpm/record/definitions.ts`): an
 * articulation's modifiers, a rubato's warp, an accentuation pattern and the accentuation it gives
 * a beat. Each reads one `*Def` record the way meico's constructor reads its element, and refuses
 * the definition where that constructor throws (PARITY.md P1).
 */
import { describe, it, expect } from 'vitest';
import {
  NEUTRAL_ARTICULATION_MODIFIERS,
  accentuationAt,
  accentuationPatternOf,
  articulationDefinitionOf,
  rubatoDefinitionOf,
  type AccentuationPattern,
  type ArticulationModifiers,
  type Named,
  type RubatoDefinition,
} from '../../../src/mpm/record/definitions.js';
import { reporting, type Reported } from '../../../src/prelude/index.js';
import { attributeList } from '../../support/msmMaps.js';
import { defRecordOf } from '../../support/documents.js';

/** The `<articulationDef>` of `attributes`, read, with what reading it reported. */
function articulationDef(
  attributes: Record<string, string>,
): Reported<Named<ArticulationModifiers> | null> {
  const def = defRecordOf('articulationStyles', `<articulationDef${attributeList(attributes)}/>`);
  if (def.kind !== 'articulationDef') throw new Error(`read a ${def.kind}`);
  return reporting((report) => articulationDefinitionOf(def, report));
}

/** The `<rubatoDef>` of `attributes`, read, with what reading it reported. */
function rubatoDef(attributes: Record<string, string>): Reported<Named<RubatoDefinition> | null> {
  const def = defRecordOf('rubatoStyles', `<rubatoDef${attributeList(attributes)}/>`);
  if (def.kind !== 'rubatoDef') throw new Error(`read a ${def.kind}`);
  return reporting((report) => rubatoDefinitionOf(def, report));
}

/** The `<accentuationPatternDef>` of `attributes` holding `accentuations`, read. */
function patternDef(
  attributes: Record<string, string>,
  accentuations: readonly Record<string, string>[] = [],
): Reported<Named<AccentuationPattern> | null> {
  const children = accentuations.map((a) => `<accentuation${attributeList(a)}/>`).join('');
  const def = defRecordOf(
    'metricalAccentuationStyles',
    `<accentuationPatternDef${attributeList(attributes)}>${children}</accentuationPatternDef>`,
  );
  if (def.kind !== 'accentuationPatternDef') throw new Error(`read a ${def.kind}`);
  return reporting((report) => accentuationPatternOf(def, report));
}

/** The pattern `patternDef` reads, which must not be refused. */
function pattern(
  attributes: Record<string, string>,
  accentuations: readonly Record<string, string>[] = [],
): AccentuationPattern {
  const { value } = patternDef(attributes, accentuations);
  if (value === null) throw new Error('the pattern is refused');
  return value.definition;
}

/** A pattern of length `length` holding `tuples`, each `[beat, value, from, to]`. */
function tuples(
  length: number,
  ...accents: [number, number, number, number][]
): AccentuationPattern {
  return {
    length,
    accentuations: accents.map(([beat, value, from, to]) => [beat, value, from, to] as const),
  };
}

describe('articulationDefinitionOf', () => {
  it('reads every modifier, and leaves an absent one at its neutral', () => {
    expect(articulationDef({ name: 'plain' }).value).toEqual({
      name: 'plain',
      definition: NEUTRAL_ARTICULATION_MODIFIERS,
    });
    expect(
      articulationDef({
        name: 'full',
        absoluteDuration: '360.0',
        absoluteDurationChange: '-70.0',
        absoluteDurationMs: '160.0',
        absoluteDurationChangeMs: '-400.0',
        relativeDuration: '0.8',
        absoluteDelay: '12.0',
        absoluteDelayMs: '30.0',
        absoluteVelocity: '127.0',
        relativeVelocity: '0.7',
        absoluteVelocityChange: '25.0',
        detuneCents: '-14.0',
        detuneHz: '3.5',
      }).value?.definition,
    ).toEqual({
      absoluteDuration: 360,
      absoluteDurationChange: -70,
      absoluteDurationMs: 160,
      absoluteDurationChangeMs: -400,
      relativeDuration: 0.8,
      absoluteDelay: 12,
      absoluteDelayMs: 30,
      absoluteVelocity: 127,
      relativeVelocity: 0.7,
      absoluteVelocityChange: 25,
      detuneCents: -14,
      detuneHz: 3.5,
    });
  });

  it('refuses a definition with no name, and says so', () => {
    expect(articulationDef({ relativeDuration: '0.8' })).toEqual({
      value: null,
      reports: ['Cannot generate ArticulationDef object. Missing name attribute.'],
    });
  });

  // PARITY.md P1: all twelve are Double.parseDouble calls in Java's throwing constructor, so a
  // malformed one skips the whole definition instead of leaving that one field NaN.
  it.each(Object.keys(NEUTRAL_ARTICULATION_MODIFIERS))(
    'refuses the definition when %s is not a number, and says so',
    (attribute) => {
      expect(articulationDef({ name: 'x', [attribute]: 'abc' })).toEqual({
        value: null,
        reports: [`Cannot parse articulationDef/@${attribute}: "abc" is not a number.`],
      });
    },
  );

  it('reads twelve modifiers', () => {
    // A thirteenth reds this; the it.each above is only as complete as the list.
    expect(Object.keys(NEUTRAL_ARTICULATION_MODIFIERS)).toHaveLength(12);
  });

  it('refuses a value parseFloat would have truncated, and reads a well-formed one', () => {
    expect(articulationDef({ name: 'x', relativeDuration: '0.5x' }).value).toBeNull();
    expect(articulationDef({ name: 'x', relativeDuration: '0.5' }).value?.definition).toEqual({
      ...NEUTRAL_ARTICULATION_MODIFIERS,
      relativeDuration: 0.5,
    });
  });
});

describe('rubatoDefinitionOf', () => {
  it('reads the frame length, and defaults intensity 1 and the whole window', () => {
    expect(rubatoDef({ name: 'r', frameLength: '720' })).toEqual({
      value: {
        name: 'r',
        definition: { frameLength: 720, intensity: 1, lateStart: 0, earlyEnd: 1 },
      },
      reports: [],
    });
  });

  it('keeps values inside their bounds', () => {
    expect(
      rubatoDef({
        name: 'r',
        frameLength: '360',
        intensity: '1.5',
        lateStart: '0.1',
        earlyEnd: '0.9',
      }).value?.definition,
    ).toEqual({ frameLength: 360, intensity: 1.5, lateStart: 0.1, earlyEnd: 0.9 });
  });

  it.each([
    [{ intensity: '0' }, { intensity: 0.01 }, 'Invalid rubato intensity = 0.0 is set to 0.01.'],
    [{ intensity: '-2' }, { intensity: 2 }, 'Invalid rubato intensity < 0.0 is inverted.'],
    [{ lateStart: '-0.2' }, { lateStart: 0 }, 'Invalid rubato lateStart < 0.0 is set to 0.0.'],
    [{ earlyEnd: '1.5' }, { earlyEnd: 1 }, 'Invalid rubato earlyEnd > 1.0 is set to 1.0.'],
  ])('repairs %o to %o, and reports it', (attributes, repaired, report) => {
    const { value, reports } = rubatoDef({ name: 'r', frameLength: '720', ...attributes });
    expect(value?.definition).toMatchObject(repaired);
    expect(reports).toEqual([report]);
  });

  it.each([
    ['after', '0.8', '0.2'],
    ['at', '0.5', '0.5'],
  ])('resets a window whose start is %s its end to the whole frame', (_, lateStart, earlyEnd) => {
    const { value, reports } = rubatoDef({ name: 'r', frameLength: '720', lateStart, earlyEnd });
    expect(value?.definition).toMatchObject({ lateStart: 0, earlyEnd: 1 });
    expect(reports).toEqual(['Invalid rubato lateStart >= earlyEnd, setting them to 0.0 and 1.0.']);
  });

  it('refuses a definition with no frame length or no name', () => {
    expect(rubatoDef({ name: 'r' })).toEqual({
      value: null,
      reports: ['Cannot generate RubatoDef object. Missing attribute frameLength.'],
    });
    expect(rubatoDef({ frameLength: '720' }).value).toBeNull();
  });

  // PARITY.md P1.
  it.each(['frameLength', 'intensity', 'lateStart', 'earlyEnd'])(
    'refuses the definition when %s is not a number',
    (attribute) => {
      const { value, reports } = rubatoDef({ name: 'r', frameLength: '720', [attribute]: '1.0x' });
      expect(value).toBeNull();
      expect(reports.at(-1)).toBe(`Cannot parse rubatoDef/@${attribute}: "1.0x" is not a number.`);
    },
  );
});

describe('accentuationPatternOf', () => {
  it('reads beat, value and both transitions', () => {
    expect(
      pattern({ name: 'p', length: '4.0' }, [
        { beat: '1.0', value: '1.0', 'transition.from': '0.5', 'transition.to': '0.2' },
      ]),
    ).toEqual(tuples(4, [1, 1, 0.5, 0.2]));
  });

  it.each([
    ['transition.from to value, and transition.to to it', { value: '0.8' }, [2, 0.8, 0.8, 0.8]],
    [
      'transition.to to an explicit transition.from',
      { value: '0.8', 'transition.from': '0.3' },
      [2, 0.8, 0.3, 0.3],
    ],
    ['an absent value to 0', {}, [2, 0, 0, 0]],
  ] as const)('defaults %s', (_, attributes, expected) => {
    expect(pattern({ name: 'p' }, [{ beat: '2.0', ...attributes }]).accentuations).toEqual([
      expected,
    ]);
  });

  it('defaults the length to 4', () => {
    expect(pattern({ name: 'p' }).length).toBe(4);
  });

  it('passes over an accentuation without a beat', () => {
    expect(
      pattern({ name: 'p' }, [{ value: '0.99' }, { beat: '1.0', value: '1.0' }]).accentuations,
    ).toEqual([[1, 1, 1, 1]]);
  });

  // PARITY.md §1, "An accentuation pattern is read in beat order".
  it('passes over an accentuation at beat NaN, and says so', () => {
    const { value, reports } = patternDef({ name: 'p' }, [
      { beat: '3', value: '0.1' },
      { beat: 'NaN', value: '0.2' },
      { beat: '1.5', value: '0.3' },
    ]);
    expect(value?.definition.accentuations).toEqual([
      [1.5, 0.3, 0.3, 0.3],
      [3, 0.1, 0.1, 0.1],
    ]);
    expect(reports).toEqual(['Invalid accentuation beat NaN: the accentuation is passed over.']);
  });

  it('sorts by beat, keeping equal beats in document order', () => {
    const values = pattern({ name: 'p' }, [
      { beat: '2.0', value: '0.21' },
      { beat: '1.0', value: '0.11' },
      { beat: '2.0', value: '0.22' },
      { beat: '3.0', value: '0.3' },
      { beat: '2.0', value: '0.23' },
    ]).accentuations.map((tuple) => tuple[1]);
    expect(values).toEqual([0.11, 0.21, 0.22, 0.23, 0.3]);
  });

  // PARITY.md P1: Java reads the length and all four accentuation attributes with
  // Double.parseDouble inside its throwing constructor, so a malformed one skips the pattern.
  it('refuses a pattern whose length is not a number, and says so', () => {
    expect(patternDef({ name: 'p', length: 'four' })).toEqual({
      value: null,
      reports: ['Cannot parse accentuationPatternDef/@length: "four" is not a number.'],
    });
  });

  it.each(['beat', 'value', 'transition.from', 'transition.to'])(
    'refuses a pattern whose accentuation %s is not a number',
    (attribute) => {
      const accentuation = { beat: '1', value: '1', 'transition.from': '0', 'transition.to': '1' };
      const { value, reports } = patternDef({ name: 'p' }, [
        { ...accentuation, [attribute]: 'abc' },
      ]);
      expect(value).toBeNull();
      expect(reports).toEqual([`Cannot parse accentuation/@${attribute}: "abc" is not a number.`]);
    },
  );

  it('refuses a pattern with no name', () => {
    expect(patternDef({ length: '4' }).value).toBeNull();
  });
});

describe('accentuationAt', () => {
  // A strong first beat ramping 0 -> 1 towards the next accent on beat 3.
  const fourFour = tuples(4, [1, 1, 0, 1], [3, 0.5, 0.5, 0.5]);

  it('is 0 before the first accentuation', () => {
    expect(accentuationAt(fourFour, 0.5)).toBe(0);
  });

  it('is an accentuation’s value on its own beat', () => {
    expect([accentuationAt(fourFour, 1), accentuationAt(fourFour, 3)]).toEqual([1, 0.5]);
  });

  it('is the last transition.to at and beyond length + 1', () => {
    const fading = tuples(4, [1, 1, 1, 1], [3, 0.5, 0.5, 0.25]);
    expect([accentuationAt(fading, 5), accentuationAt(fading, 9)]).toEqual([0.25, 0.25]);
  });

  it('yields a flat value where transition.from equals transition.to', () => {
    expect(accentuationAt(tuples(4, [1, 1, 0.7, 0.7]), 2.5)).toBeCloseTo(0.7, 10);
  });

  it('interpolates from the nearest preceding accentuation', () => {
    // ((4-3) * (0.1-0.5)) / (5-3) + 0.5 = 0.3
    expect(accentuationAt(tuples(4, [1, 1, 1, 1], [3, 0.5, 0.5, 0.1]), 4)).toBeCloseTo(0.3, 10);
  });

  it('refuses a pattern with no accentuation', () => {
    expect(() => accentuationAt(tuples(4), 1)).toThrow(RangeError);
  });

  // PARITY.md TD3, the segment-end fix mirrored from meico@1d662105: an accentuation with a
  // successor ramps to the successor's beat; the last ramps to length + 1. The upstream spelling
  // never fires, leaving every segment running to length + 1.
  describe('the segment end, both halves of its asymmetry', () => {
    it('ramps to the next accentuation’s beat, not to the pattern end', () => {
      // segment end 3: ((2-1) * (1-0)) / (3-1) + 0 = 0.5, where the unfixed end 5 gives 0.25
      expect(accentuationAt(fourFour, 2)).toBe(0.5);
    });

    it('runs the last accentuation’s ramp to length + 1', () => {
      const only = tuples(4, [1, 1, 0, 1]);
      expect([2, 3, 4].map((beat) => accentuationAt(only, beat))).toEqual([0.25, 0.5, 0.75]);
    });

    // The pattern behind the all-maps reference fixture metrical_accentuation_augmented.msm,
    // verbatim; every value is hand-computed from Java's formula.
    const reference = tuples(
      2880,
      [0, 20, 0, 1],
      [720, -10, 0, 1],
      [1440, 10, 0, 1],
      [2160, -10, 0, 1],
    );

    it('ramps a middle segment to the next anchor: beat k yields k/720', () => {
      expect([1, 2, 3, 4].map((beat) => accentuationAt(reference, beat))).toEqual([
        0.001388888888888889, 0.002777777777777778, 0.004166666666666667, 0.005555555555555556,
      ]);
    });

    it('keeps the last anchor’s segment running to length + 1', () => {
      // ((2200-2160) * (1-0)) / (2881-2160) = 40/721, not 40/720
      expect(accentuationAt(reference, 2200)).toBe(0.05547850208044383);
    });

    it('scales to the velocities the reference fixture stores', () => {
      expect([1, 2, 3, 4].map((beat) => String(100 + accentuationAt(reference, beat)))).toEqual([
        '100.00138888888888',
        '100.00277777777778',
        '100.00416666666666',
        '100.00555555555556',
      ]);
    });
  });
});
