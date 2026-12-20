import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { renderContext } from '../../../src/mpm/RenderOptions.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import {
  performedNoteOf,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import {
  providerFor,
  readImprecisionInstructions,
  renderImprecision,
  resolveTimingBasis,
  skipImprecision,
  type ImprecisionInstructions,
} from '../../../src/mpm/render/imprecision.js';
import { distributionOf, type Distribution } from '../../../src/mpm/data/distribution.js';
import { RandomNumberProvider } from '../../../src/supplementary/RandomNumberProvider.js';
import { mapRecordOf } from '../../support/documents.js';
import { okValue } from '../../support/result.js';
import { msmEntryOf } from '../../support/msmMaps.js';
import { performedText } from '../../support/perform.js';

/** A seeded row of one `<note>` dated `date`, timed at `ms`, carrying `attributes`. */
function timed(date: number, ms: number, attributes: Record<string, string> = {}): PerformedNote {
  const carried = Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${value}"`)
    .join('');
  const entry = msmEntryOf(
    `<note date="${String(date)}"${carried} milliseconds.date="${String(ms)}"/>`,
  );
  return at(seedPerformance([performedNoteOf(entry, date)]), 0);
}

/** The map of `domain` holding `distributions`, as the pass reads it. */
function imprecision(domain: string, distributions: string): ImprecisionInstructions {
  return readImprecisionInstructions(
    mapRecordOf(`<imprecisionMap.${domain}>${distributions}</imprecisionMap.${domain}>`),
  );
}

/** The one distribution `xml`, of a known family, read where a timing map holds it. */
function distribution(xml: string): Distribution {
  const [instruction] = mapRecordOf(
    `<imprecisionMap.timing>${xml}</imprecisionMap.timing>`,
  ).entries;
  if (instruction?.kind !== 'distribution') throw new Error(`${xml} reads as no distribution`);
  return okValue(distributionOf(instruction));
}

function uniform(domain: string): ImprecisionInstructions {
  return imprecision(domain, '<distribution.uniform date="0" limit.lower="-30" limit.upper="30"/>');
}

describe('renderImprecision', () => {
  it('takes one stream ordinal a call: skipped, on a table with no rows, with no distribution', () => {
    const ctx = renderContext({ seed: 7 });
    skipImprecision(ctx);
    renderImprecision([], uniform('timing'), true, ctx);
    renderImprecision([], imprecision('timing', ''), true, ctx);
    expect(ctx.streamOrdinal).toBe(3);
  });

  it('draws a tuning offset from 0 for a row without one, and from the carried one otherwise', () => {
    const [bare, carried] = renderImprecision(
      [timed(0, 0), timed(720, 600, { 'tuning.offset': '3' })],
      uniform('tuning'),
      false,
      renderContext({ seed: 7 }),
    );
    expect(bare?.tuningOffset).not.toBe(0);
    expect(carried?.tuningOffset).not.toEqual(3);
  });

  it('shakes a chord apart in timing, but keeps the notes of one pitch together', () => {
    const [low, high, unison] = renderImprecision(
      [
        timed(0, 100, { 'midi.pitch': '60' }),
        timed(0, 100, { 'midi.pitch': '64' }),
        timed(0, 100, { 'midi.pitch': '64' }),
      ],
      uniform('timing'),
      true,
      renderContext({ seed: 7 }),
    );
    expect(high?.millisecondsDate).toEqual(unison?.millisecondsDate);
    expect(low?.millisecondsDate).not.toEqual(high?.millisecondsDate);
  });

  it('writes nothing to the rows it was given', () => {
    const row = timed(0, 100);
    const before = { ...row };
    renderImprecision([row], uniform('tuning'), true, renderContext({ seed: 7 }));
    expect(row).toEqual(before);
  });
});

/**
 * The draws the gate cannot see: it compares the values imprecision draws by presence alone, as
 * Java and this port draw from different generators. These are this port's seeded draws, by value:
 * a unison keeps one onset, and a tuning offset the score carried is drawn like a missing one.
 */
describe('the part render perturbs its table', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="0.0" duration="720.0" midi.pitch="64.0"/>' +
    '<note xml:id="c" date="0.0" duration="360.0" midi.pitch="64.0"/>' +
    '<note xml:id="d" date="720.0" duration="720.0" midi.pitch="67.0" tuning.offset="3"/>' +
    '<rest xml:id="r" date="1440.0" duration="720.0"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><dated><imprecisionMap.timing>' +
    '<distribution.uniform date="0.0" limit.lower="-30" limit.upper="30"/>' +
    '</imprecisionMap.timing><imprecisionMap.tuning>' +
    '<distribution.uniform date="0.0" limit.lower="-20" limit.upper="20"/>' +
    '</imprecisionMap.tuning></dated></global></performance></mpm>';

  it('draws timing and tuning in the reference order', () => {
    const xml = performedText(MSM, MPM, { seed: 12345 });
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0" date.perf="0.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="26.34311656422583" date.end.perf="720" milliseconds.date.end="733.9104241970927" tuning.offset="-15.301171363920728" />',
        '<note xml:id="b" date="0.0" duration="720.0" midi.pitch="64.0" date.perf="0.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="29.553291429765522" date.end.perf="720" milliseconds.date.end="733.4182431719807" tuning.offset="-15.282366349718771" />',
        '<note xml:id="c" date="0.0" duration="360.0" midi.pitch="64.0" date.perf="0.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="29.553291429765522" date.end.perf="360" milliseconds.date.end="384.43305084016174" tuning.offset="-11.475879165730024" />',
        '<note xml:id="d" date="720.0" duration="720.0" midi.pitch="67.0" tuning.offset="-1.166881860358922" date.perf="720.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="733.180730167592" date.end.perf="1440" milliseconds.date.end="1416.0607971344143" />',
        '<rest xml:id="r" date="1440.0" duration="720.0" date.perf="1440.0" duration.perf="720.0" modified="" milliseconds.date="1420.084131670281" date.end.perf="2160" milliseconds.date.end="2150.9878298733383" tuning.offset="5.73055113522446" />',
      ]),
    ).toBeNull();
  });
});

// Six positional factory signatures. Nothing downstream notices a triangular built with its
// `mode` and `clip.lower` the wrong way round — it still draws plausible numbers — so the
// parameters are read back off the provider rather than inferred from a rendered date.
describe('providerFor', () => {
  const provider = (xml: string): RandomNumberProvider =>
    providerFor(distribution(xml), null, null);

  it('uniform: the two limits', () => {
    const p = provider('<distribution.uniform limit.lower="-20" limit.upper="30"/>');
    expect(p.getDistributionType()).toBe(RandomNumberProvider.DISTRIBUTION_UNIFORM);
    expect(p.getLowerLimit()).toBe(-20);
    expect(p.getUpperLimit()).toBe(30);
  });

  it('gaussian: the deviation and the two limits', () => {
    const p = provider(
      '<distribution.gaussian deviation.standard="3.5" limit.lower="-15" limit.upper="15"/>',
    );
    expect(p.getDistributionType()).toBe(RandomNumberProvider.DISTRIBUTION_GAUSSIAN);
    expect(p.getStandardDeviation()).toBe(3.5);
    expect(p.getLowerLimit()).toBe(-15);
    expect(p.getUpperLimit()).toBe(15);
  });

  it('triangular: limits, mode and the two clips, each in its own slot', () => {
    const p = provider(
      '<distribution.triangular limit.lower="-20" limit.upper="20" mode="5" clip.lower="-15" clip.upper="12"/>',
    );
    expect(p.getDistributionType()).toBe(RandomNumberProvider.DISTRIBUTION_TRIANGULAR);
    expect(p.getLowerLimit()).toBe(-20);
    expect(p.getUpperLimit()).toBe(20);
    expect(p.getMode()).toBe(5);
    expect(p.getLowCut()).toBe(-15);
    expect(p.getHighCut()).toBe(12);
  });

  it('brownian noise: the step width and the two limits', () => {
    const p = provider(
      '<distribution.correlated.brownianNoise stepWidth.max="2.5" limit.lower="-10" limit.upper="11"/>',
    );
    expect(p.getDistributionType()).toBe(
      RandomNumberProvider.DISTRIBUTION_CORRELATED_BROWNIANNOISE,
    );
    expect(p.getMaxStepWidth()).toBe(2.5);
    expect(p.getLowerLimit()).toBe(-10);
    expect(p.getUpperLimit()).toBe(11);
  });

  it('compensating triangle: the correlation, the limits and the two clips', () => {
    const p = provider(
      '<distribution.correlated.compensatingTriangle degreeOfCorrelation="0.8" limit.lower="-10" limit.upper="11" clip.lower="-5" clip.upper="6"/>',
    );
    expect(p.getDistributionType()).toBe(
      RandomNumberProvider.DISTRIBUTION_CORRELATED_COMPENSATING_TRIANGLE,
    );
    expect(p.getDegreeOfCorrelation()).toBe(0.8);
    expect(p.getLowerLimit()).toBe(-10);
    expect(p.getUpperLimit()).toBe(11);
    expect(p.getLowCut()).toBe(-5);
    expect(p.getHighCut()).toBe(6);
  });

  it('list: the measurements become the series, read cyclically', () => {
    const p = provider(
      '<distribution.list><measurement value="-3"/><measurement value="7"/></distribution.list>',
    );
    expect(p.getDistributionType()).toBe(RandomNumberProvider.DISTRIBUTION_LIST);
    expect(p.getValue(0)).toBe(-3);
    expect(p.getValue(1)).toBe(7);
    expect(p.getValue(2)).toBe(-3);
  });

  // [knowledge] An absent parameter reaches the provider as null, not as 0: the null is what
  // makes a clip-less triangular perform exactly no imprecision (`clip()` returns it, and the
  // write-back's `attValue + null` is `attValue`), and it is what
  // `src/comparison/imprecisionLaws.ts` tabulates its degenerate table from. `?? 0` would also
  // change a strict `upperLimit === lowerLimit` in the triangular draw.
  it('hands an absent parameter through as null, not as 0', () => {
    const p = provider('<distribution.triangular limit.lower="-20" limit.upper="20"/>');
    expect(p.getMode()).toBeNull();
    expect(p.getLowCut()).toBeNull();
    expect(p.getHighCut()).toBeNull();
    expect(p.getLowerLimit()).toBe(-20);
  });
});

// Tested here rather than through a rendered date: the comparison module keeps its own
// independent copy of this derivation (`src/comparison/imprecisionLaws.ts`), so a test that
// reads a timing basis through that reader cannot see a mistake in this one.
describe('resolveTimingBasis', () => {
  const basisOf = (xml: string, isTiming = true): number =>
    resolveTimingBasis(distribution(xml), isTiming);

  it('uses a declared basis verbatim', () => {
    expect(basisOf('<distribution.uniform milliseconds.timingBasis="250"/>')).toBe(250);
  });

  it('uses a declared basis verbatim even when it is zero or negative', () => {
    // The `<= 0` fallback guards the DERIVED value only. A declared 0 makes the index
    // infinite and the render throw, the ⊥ route `src/comparison/imprecisionLaws.ts` documents.
    expect(basisOf('<distribution.uniform milliseconds.timingBasis="0"/>')).toBe(0);
    expect(basisOf('<distribution.uniform milliseconds.timingBasis="-40"/>')).toBe(-40);
  });

  it('derives from the LIMITS for uniform, gaussian and brownian noise', () => {
    expect(basisOf('<distribution.uniform limit.lower="-30" limit.upper="30"/>')).toBe(60);
    expect(basisOf('<distribution.gaussian limit.lower="-5" limit.upper="20" mode="999"/>')).toBe(
      25,
    );
    expect(
      basisOf('<distribution.correlated.brownianNoise limit.lower="-4" limit.upper="6"/>'),
    ).toBe(10);
  });

  it('derives from the CLIPS for triangular and compensating triangle', () => {
    // The limits are a different width from the clips, so a derivation that reached for the
    // wrong pair produces the wrong number rather than the same one.
    expect(
      basisOf(
        '<distribution.triangular limit.lower="-100" limit.upper="100" clip.lower="-30" clip.upper="30"/>',
      ),
    ).toBe(60);
    expect(
      basisOf(
        '<distribution.correlated.compensatingTriangle limit.lower="-100" limit.upper="100" clip.lower="-8" clip.upper="8"/>',
      ),
    ).toBe(16);
  });

  it('derives from the extent of the measurements for a list', () => {
    expect(
      basisOf(
        '<distribution.list><measurement value="-3"/><measurement value="7"/><measurement value="1"/></distribution.list>',
      ),
    ).toBe(10);
  });

  it('falls back to 100 outside the timing domain, whatever the spread', () => {
    expect(basisOf('<distribution.uniform limit.lower="-30" limit.upper="30"/>', false)).toBe(100);
  });

  it('falls back to 100 where the derivation comes out at zero or below', () => {
    expect(basisOf('<distribution.uniform/>')).toBe(100);
    expect(basisOf('<distribution.uniform limit.lower="30" limit.upper="-30"/>')).toBe(100);
    expect(basisOf('<distribution.list/>')).toBe(100);
    expect(basisOf('<distribution.triangular limit.lower="-30" limit.upper="30"/>')).toBe(100);
  });

  it('keeps a NaN derivation rather than falling back', () => {
    // `NaN <= 0` is false, so the fallback does not catch it; `RandomNumberProvider`'s index
    // guard rejects it.
    expect(basisOf('<distribution.uniform limit.lower="abc" limit.upper="30"/>')).toBeNaN();
  });
});

describe('renderImprecision, the entries a distribution does not come from', () => {
  // [knowledge] A correlated distribution continues its predecessor's sequence, indexing the
  // draw on the predecessor's timing basis. An entry that is not a distribution leaves the
  // predecessor standing; an unrecognised `distribution.*` becomes the predecessor and hands
  // over its own unresolved (here absent) basis, so the division is `x / null`, Infinity,
  // which `RandomNumberProvider` rejects. The two probes are each other's control.
  const handover = (middle: string): (() => void) => {
    const brownian = (attributes: string): string =>
      `<distribution.correlated.brownianNoise stepWidth.max="2" limit.lower="-10" limit.upper="10" milliseconds.timingBasis="500" ${attributes}/>`;
    const instructions = imprecision(
      'timing',
      `${brownian('date="0" seed="7"')}${middle}${brownian('date="1440" seed="9" milliseconds.date="2000"')}`,
    );
    return () => renderImprecision([], instructions, false);
  };

  it('an unrecognised distribution.* replaces the correlated handover partner', () => {
    expect(handover('<distribution.wibble date="720"/>')).toThrow(/not a usable index/);
  });

  it('a non-distribution entry leaves the correlated handover partner standing', () => {
    expect(handover('<style date="720" name.ref="a style"/>')).not.toThrow();
  });

  /**
   * The pending-duration drain stops at the FIRST end that does not fit, and does not skip it to
   * reach the ones behind it.
   *
   * `milliseconds.date.end` offsets are parked while a distribution's span is walked and drained
   * after it, as the leading run of ends inside the span. An end reaching past the span blocks
   * everything queued behind it, and they all go to the NEXT distribution. Draining past the
   * blocker would offset a different row, so one note would keep its unperturbed end and another
   * would collect two offsets. The corpus reaches the drain but never the stop: it needs two
   * overlapping notes inside one span, the longer first.
   *
   * A one-value list makes every offset exactly +100, so the two arms are arithmetic: 5000 ->
   * 5100 and 500 -> 600 under the prefix rule, against 5000 and 500 -> 700 under the other.
   */
  it('stops the pending-duration drain at the first end past the span (prefix, not filter)', () => {
    const constant = (date: number): string =>
      `<distribution.list date="${String(date)}" milliseconds.timingBasis="1"><measurement value="100"/></distribution.list>`;
    const [long, short] = renderImprecision(
      [
        timed(0, 0, { 'milliseconds.date.end': '5000' }),
        timed(100, 100, { 'milliseconds.date.end': '500' }),
      ],
      imprecision('timing', constant(0) + constant(1000)),
      false,
    );
    expect([long?.millisecondsDate, long?.millisecondsDateEnd]).toEqual([100, 5100]);
    expect([short?.millisecondsDate, short?.millisecondsDateEnd]).toEqual([200, 600]);
  });
});
