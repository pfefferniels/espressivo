import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import {
  seedPerformance,
  type PerformedNote,
  type PerformedNotes,
} from '../../../src/mpm/render/performedNotes.js';
import {
  computeDiffTiming,
  readTempoInstructions,
  renderTempo as renderTempoInstructions,
  type TempoInstructions,
} from '../../../src/mpm/render/tempo.js';
import type { ConstantTempo, Tempo, TransitioningTempo } from '../../../src/mpm/data/tempo.js';
import { discard, type Report } from '../../../src/prelude/index.js';
import { mapReadingOf } from '../../support/documents.js';
import { msmReadOf, performanceOf, performedRead } from '../../support/perform.js';
import { entryRow } from '../../support/msmMaps.js';

const PPQ = 720;

/** A seeded row of one `<note>` dated `date` and carrying `attributes`. */
function seeded(date: number, attributes: Record<string, string> = {}): PerformedNote {
  return at(seedPerformance([entryRow(attributes, 'note', date)]), 0);
}

/** A `<tempoMap>` of `tempi`, each on a quarter beat, as the tempo pass reads it. */
function tempoMap(...tempi: { date: number; bpm: string }[]): TempoInstructions {
  const { map, scope } = mapReadingOf(
    `<tempoMap>${tempi
      .map(({ date, bpm }) => `<tempo date="${String(date)}" bpm="${bpm}" beatLength="0.25"/>`)
      .join('')}</tempoMap>`,
  );
  return readTempoInstructions(map, scope);
}

/** `notes` timed under `tempo`, as the part render's tempo pass times them. */
function renderTempo(
  notes: PerformedNotes,
  ppq: number,
  tempo: TempoInstructions | null,
  report: Report = discard,
): PerformedNotes {
  return renderTempoInstructions(notes, ppq, tempo, report);
}

describe('renderTempo without a tempo map', () => {
  it('copies the performed dates, making a missing end from the duration', () => {
    const [ended, lasting] = renderTempo(
      [seeded(0, { 'date.end': '77.0', duration: '100' }), seeded(100, { duration: '50.0' })],
      PPQ,
      null,
    );
    expect(ended?.millisecondsDate).toEqual(0);
    expect(ended?.millisecondsDateEnd).toEqual(77);
    expect(lasting?.dateEndPerf).toEqual(150);
    expect(lasting?.millisecondsDateEnd).toEqual(150);
  });
});

describe('renderTempo with an empty tempo map', () => {
  it('times at 100 bpm and takes the end from the duration alone, whatever end the row has', () => {
    const row = at(
      renderTempo([seeded(720, { 'date.end': '7200', duration: '360' })], PPQ, tempoMap()),
      0,
    );
    expect(row.millisecondsDate).toEqual(600);
    expect(row.millisecondsDateEnd).toEqual(900);
    expect(row.dateEndPerf).toEqual(7200);
  });
});

describe('renderTempo', () => {
  it('times an end by the tempo whose span holds it, whichever tempo the onset fell under', () => {
    // 60 bpm in quarters at 720 ppq: 1000 ms a quarter from 720 on, 600 ms a quarter before
    const [crossing, inside] = renderTempo(
      [seeded(0, { 'date.end': '1440' }), seeded(360, { duration: '180' })],
      PPQ,
      tempoMap({ date: 0, bpm: '100' }, { date: 720, bpm: '60' }),
    );
    expect(crossing?.millisecondsDate).toEqual(0);
    expect(crossing?.millisecondsDateEnd).toEqual(600 + 1000);
    // resolved in the first span although an end past it was queued in front of it
    expect(inside?.millisecondsDate).toEqual(300);
    expect(inside?.millisecondsDateEnd).toEqual(450);
  });

  it('reads no instruction past the last row, and reports only what it reads', () => {
    const map = tempoMap({ date: 0, bpm: '100' }, { date: 1440, bpm: 'nosuch' });
    const heard = (rows: PerformedNote[]): string[] => {
      const diagnostics: string[] = [];
      renderTempo(rows, PPQ, map, (m) => diagnostics.push(m));
      return diagnostics;
    };
    expect(heard([seeded(0, { duration: '360' })])).toEqual([]);
    expect(heard([seeded(0, { duration: '360' }), seeded(2160)])).toHaveLength(1);
  });

  it('writes nothing to the rows it was given', () => {
    const row = seeded(0, { duration: '360' });
    const before = { ...row };
    renderTempo([row], PPQ, tempoMap({ date: 0, bpm: '100' }));
    expect(row).toEqual(before);
  });
});

/** `row` as rubato or an ornament leaves it: its performed onset moved to `datePerf`. */
function moved(row: PerformedNote, datePerf: number): PerformedNote {
  return { ...row, datePerf };
}

/**
 * A performed date an earlier pass moved out of the span its symbolic date falls in (PARITY.md
 * §1, "An onset rolled back before a tempo curve is timed under the tempo in force there").
 */
describe('renderTempo, a performed date moved out of its instruction', () => {
  // 60 bpm in quarters at 720 ppq up to 720, a curve from 60 to 120 up to 1440, then 120
  const CURVE_TEMPI =
    '<tempo date="0" bpm="60" beatLength="0.25"/>' +
    '<tempo date="720" bpm="60" transition.to="120" meanTempoAt="0.3" beatLength="0.25"/>' +
    '<tempo date="1440" bpm="120" beatLength="0.25"/>';
  const CURVE = `<tempoMap>${CURVE_TEMPI}</tempoMap>`;
  const { map, scope } = mapReadingOf(CURVE);
  const curve = readTempoInstructions(map, scope);
  const timed = (rows: PerformedNote[]): PerformedNotes => renderTempo(rows, PPQ, curve);
  /** 600 ticks at 60 bpm: 1000 ms a quarter. */
  const AT_600 = 2500 / 3;

  it('times an onset moved back before its instruction under the one whose span holds it', () => {
    // under the curve, 600 is the curve's power of a negative fraction: NaN
    const [unmoved, back] = timed([seeded(600), moved(seeded(1080), 600)]);
    expect(back?.millisecondsDate).toBeCloseTo(AT_600, 9);
    expect(back?.millisecondsDate).toBe(unmoved?.millisecondsDate);
  });

  it('times an onset moved past the end of a curve under the instruction that holds it', () => {
    // 1440 belongs to the curve's span; at 1500 the 120 bpm after it holds, not the curve
    // carried on, which meico times it along
    const [past, unmoved] = timed([moved(seeded(1440), 1500), seeded(1500)]);
    const along = 1000 + computeDiffTiming(1500, PPQ, tempoOf(CURVE_TEMPI, 1));
    expect(past?.millisecondsDate).toBe(unmoved?.millisecondsDate);
    expect(past?.millisecondsDate).not.toBe(along);
  });

  it('ends a note moved past the end of a steep ritardando after it starts', () => {
    // a curve from 60 down to 2 bpm over 720 ticks, then 60 again; carried on past its end, the
    // curve would put the onset at 1500 after the end at 1700
    const ritardando = readTempoInstructions(
      mapReadingOf(
        '<tempoMap><tempo date="0" bpm="60" beatLength="0.25"/>' +
          '<tempo date="720" bpm="60" transition.to="2" meanTempoAt="0.5" beatLength="0.25"/>' +
          '<tempo date="1440" bpm="60" beatLength="0.25"/></tempoMap>',
      ).map,
      scope,
    );
    const [note] = renderTempo([moved(seeded(1400, { duration: '200' }), 1500)], PPQ, ritardando);
    expect(Number(note?.millisecondsDateEnd) - Number(note?.millisecondsDate)).toBeCloseTo(
      (1000 * 200) / 720,
      9,
    );
  });

  it('carries a constant tempo on to an onset moved out of its span, as meico does', () => {
    // 720 belongs to the first 60 bpm, 1500 to the last 120 bpm; the curve holds 800 and 1400
    const [at1440] = timed([seeded(1440)]);
    const [late, early] = timed([moved(seeded(720), 800), moved(seeded(1500), 1400)]);
    expect(late?.millisecondsDate).toBeCloseTo((1000 * 800) / 720, 9);
    expect(early?.millisecondsDate).toBeCloseTo(Number(at1440?.millisecondsDate) - 250 / 9, 9);
  });

  it('times an end before its instruction under the one whose span holds it', () => {
    // an onset dated under the curve, moved to 400, ending at 600: not at 100 bpm from tick 0
    const [early] = timed([moved(seeded(1080, { duration: '200' }), 400)]);
    expect(early?.millisecondsDateEnd).toBeCloseTo(AT_600, 9);
    expect(early?.millisecondsDate).toBeCloseTo(AT_600 * (400 / 600), 9);
  });

  it('times an onset dated at the first instruction at 100 bpm, wherever it moved', () => {
    // meico's, and the Java reference's on all-maps-reference/ornamentation: 22 ticks, 18.3 ms
    const [ahead] = renderTempo([moved(seeded(0), 22)], PPQ, tempoMap({ date: 0, bpm: '120' }));
    expect(ahead?.millisecondsDate).toBe((600 * 22) / PPQ);
  });

  it('times a chord rolled back across the start of a curve in the order it is rolled', () => {
    // the chord at 1080 rolled over the 480 ticks before it, its lowest note at 600
    const notes = ['60', '64', '67']
      .map((pitch) => `<note date="1080" duration="720" midi.pitch="${pitch}"/>`)
      .join('');
    const msm =
      '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
      `<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>${notes}</score>` +
      '</dated></part></msm>';
    const mpm =
      '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
      '<global><header><ornamentationStyles><styleDef name="os"><ornamentDef name="roll">' +
      '<temporalSpread frame.start="-480" frameLength="480"/></ornamentDef></styleDef>' +
      `</ornamentationStyles></header><dated>${CURVE}<ornamentationMap>` +
      '<style date="0" name.ref="os"/><ornament date="1080" name.ref="roll"/></ornamentationMap>' +
      '</dated></global></performance></mpm>';
    const part = at(performedRead(msmReadOf(msm), performanceOf(mpm)).record.parts, 0, 'part');
    const rows = at(part.dated?.maps ?? [], 0, 'score').entries;
    expect(rows.map((n) => n.datePerf)).toEqual([600, 840, 1080]);
    const onsets = rows.map((n) => n.millisecondsDate);
    expect(at(onsets, 0)).toBeCloseTo(AT_600, 9);
    expect(onsets).toEqual(onsets.toSorted((x, y) => Number(x) - Number(y)));
  });
});

/** The tempo entry `index` of `tempi` reads as, checked. */
function tempoOf(tempi: string, index = 0, header = ''): Tempo {
  const { map, scope } = mapReadingOf(`<tempoMap>${tempi}</tempoMap>`, header);
  const tempo = at(readTempoInstructions(map, scope).tempos, index, 'reading').value;
  if (tempo === null) throw new Error(`entry ${String(index)} reads as no tempo`);
  return tempo;
}

/** Narrow a read tempo to the transitioning arm, failing the test if it is not one. */
function expectTransitioning(tempo: Tempo): TransitioningTempo {
  if (tempo.kind !== 'transitioning') throw new Error(`expected a transition, got ${tempo.kind}`);
  return tempo;
}

/** As {@link expectTransitioning}, for the constant arm. */
function expectConstant(tempo: Tempo): ConstantTempo {
  if (tempo.kind !== 'constant') throw new Error(`expected a constant tempo, got ${tempo.kind}`);
  return tempo;
}

const RAMP_END = '<tempo date="720" bpm="120" beatLength="0.25"/>';

/** A ramp from 60 to 120 bpm over 720 ticks with `meanTempoAt`, and the tempo it ends on. */
const ramp = (meanTempoAt: string): string =>
  `<tempo date="0" bpm="60" transition.to="120" meanTempoAt="${meanTempoAt}" beatLength="0.25"/>${
    RAMP_END
  }`;

describe('readTempoInstructions', () => {
  it('reads a constant tempo, its span ending at the next tempo or never', () => {
    const tempi =
      '<tempo date="0" bpm="100" beatLength="0.25"/><tempo date="480" bpm="120" beatLength="0.25"/>' +
      '<tempo date="960" bpm="140" beatLength="0.25"/>';
    expect([0, 1, 2].map((index) => tempoOf(tempi, index))).toEqual([
      {
        kind: 'constant',
        startDate: 0,
        endDate: 480,
        beatLength: 0.25,
        bpmString: '100',
        bpm: 100,
      },
      {
        kind: 'constant',
        startDate: 480,
        endDate: 960,
        beatLength: 0.25,
        bpmString: '120',
        bpm: 120,
      },
      {
        kind: 'constant',
        startDate: 960,
        endDate: Number.MAX_VALUE,
        beatLength: 0.25,
        bpmString: '140',
        bpm: 140,
      },
    ]);
  });

  it('reads a transition, resolving its written forms, exponent and end', () => {
    const tempo = expectTransitioning(
      tempoOf(
        '<tempo date="100" bpm="120" beatLength="0.25" transition.to="140" meanTempoAt="0.3"/>',
      ),
    );
    expect(tempo).toMatchObject({
      startDate: 100,
      endDate: Number.MAX_VALUE,
      bpm: 120,
      bpmString: '120',
      beatLength: 0.25,
      transitionTo: 140,
      transitionToString: '140',
      meanTempoAt: 0.3,
    });
    expect(tempo.exponent).toBeCloseTo(Math.log(0.5) / Math.log(0.3), 10);
  });

  it.each(['0.1', '0.3', '0.5', '0.7', '0.9'])(
    'gives meanTempoAt %s the exponent ln(0.5)/ln(meanTempoAt)',
    (meanTempoAt) => {
      expect(expectTransitioning(tempoOf(ramp(meanTempoAt))).exponent).toBeCloseTo(
        Math.log(0.5) / Math.log(parseFloat(meanTempoAt)),
        10,
      );
    },
  );

  it('reads a transition without meanTempoAt as a linear ramp', () => {
    const tempo = expectTransitioning(
      tempoOf(`<tempo date="0" bpm="60" transition.to="120" beatLength="0.25"/>${RAMP_END}`),
    );
    expect(tempo.meanTempoAt).toBe(0.5);
    expect(tempo.exponent).toBe(1.0);
  });

  it('reads a transition to the tempo it starts at as constant', () => {
    expect(
      expectConstant(
        tempoOf(
          '<tempo date="0" bpm="120" transition.to="120" meanTempoAt="0.5" beatLength="0.25"/>',
        ),
      ).bpm,
    ).toBe(120);
  });

  it('collapses meanTempoAt <= 0 onto the target, written form included', () => {
    expect(expectConstant(tempoOf(ramp('0')))).toMatchObject({ bpm: 120, bpmString: '120' });
  });

  it('collapses meanTempoAt >= 1 onto the tempo it starts at', () => {
    expect(expectConstant(tempoOf(ramp('1.0')))).toMatchObject({ bpm: 60, bpmString: '60' });
  });

  /**
   * Neither `bpm` nor `transitionTo` can be absent: an unresolvable name resolves to 100.0 rather
   * than to null, and the constant path divides by `bpm`.
   */
  it('resolves a name no style defines to 100.0, never to an absence', () => {
    expect(
      expectConstant(tempoOf('<tempo date="0" bpm="Allegro" beatLength="0.25"/>')),
    ).toMatchObject({ bpm: 100.0, bpmString: 'Allegro' });
  });

  it('resolves a name through the tempo style in scope', () => {
    const tempo = tempoOf(
      '<style date="0" name.ref="s"/><tempo date="0" bpm="Allegro" beatLength="0.25"/>',
      1,
      '<tempoStyles><styleDef name="s"><tempoDef name="Allegro" value="132"/></styleDef></tempoStyles>',
    );
    expect(expectConstant(tempo)).toMatchObject({ bpm: 132, bpmString: 'Allegro' });
  });
});

/**
 * A constant tempo built by hand, for the millisecond computations that take one directly.
 *
 * `endDate` defaults to `Number.MAX_VALUE` — what `GenericMap.nextDateOfType` answers for a
 * last instruction, and what the constant-tempo formula ignores.
 */
function constantTempo(o: {
  startDate: number;
  endDate?: number;
  beatLength: number;
  bpm: number;
}): ConstantTempo {
  return {
    kind: 'constant',
    startDate: o.startDate,
    endDate: o.endDate ?? Number.MAX_VALUE,
    beatLength: o.beatLength,
    bpmString: String(o.bpm),
    bpm: o.bpm,
  };
}

/** A transitioning tempo built by hand, for the Simpson's-rule tests. */
function transitioningTempo(o: {
  startDate: number;
  endDate: number;
  beatLength: number;
  bpm: number;
  transitionTo: number;
  meanTempoAt: number;
  exponent: number;
}): TransitioningTempo {
  return {
    kind: 'transitioning',
    startDate: o.startDate,
    endDate: o.endDate,
    beatLength: o.beatLength,
    bpmString: String(o.bpm),
    bpm: o.bpm,
    transitionToString: String(o.transitionTo),
    transitionTo: o.transitionTo,
    meanTempoAt: o.meanTempoAt,
    exponent: o.exponent,
  };
}

describe('computeDiffTiming', () => {
  describe('computeMillisecondsForConstantTempo (via computeDiffTiming)', () => {
    // Formula: (15000 * (date - startDate)) / (bpm * beatLength * ppq)
    // For quarter-note basis (beatLength = 0.25):
    //   ms = (15000 * date) / (bpm * 0.25 * ppq)

    it('120 bpm, ppq=720, date=720: should be 500ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('120 bpm, ppq=720, date=1440: should be 1000ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(1440, 720, td);
      expect(ms).toBeCloseTo(1000.0, 10);
    });

    it('120 bpm, ppq=720, date=0: should be 0ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(0, 720, td);
      expect(ms).toBeCloseTo(0.0, 10);
    });

    it('60 bpm, ppq=720, date=720: one beat at 60bpm = 1000ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 60, beatLength: 0.25 });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(1000.0, 10);
    });

    it('240 bpm, ppq=720, date=720: one beat at 240bpm = 250ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 240, beatLength: 0.25 });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(250.0, 10);
    });

    it('120 bpm, ppq=480, date=480: should be 500ms (standard MIDI ppq)', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(480, 480, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('half-note basis (beatLength=0.5), 120 bpm, ppq=720, date=1440: 500ms', () => {
      // beatLength 0.5 makes the beat a half note: 1440 ticks at ppq 720 is one of them, and
      // one half note at 120 per minute is 500 ms.
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.5 });

      const ms = computeDiffTiming(1440, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('non-zero startDate: offset is subtracted', () => {
      // 1080 - 360 = 720 effective ticks, the same 500 ms as above.
      const td = constantTempo({ startDate: 360, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(1080, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });
  });

  describe('computeDiffTiming with null tempoData (no tempo = 100 bpm default)', () => {
    // Formula for no tempo: (600 * date) / ppq
    // This is equivalent to 100 bpm with quarter-note basis:
    // ms = (15000 * date) / (100 * 0.25 * ppq) = (15000 * date) / (25 * ppq) = (600 * date) / ppq

    it('ppq=720, date=720: should be 600ms', () => {
      const ms = computeDiffTiming(720, 720, null);
      expect(ms).toBeCloseTo(600.0, 10);
    });

    it('ppq=720, date=0: should be 0ms', () => {
      const ms = computeDiffTiming(0, 720, null);
      expect(ms).toBeCloseTo(0.0, 10);
    });

    it('ppq=720, date=1440: should be 1200ms', () => {
      const ms = computeDiffTiming(1440, 720, null);
      expect(ms).toBeCloseTo(1200.0, 10);
    });

    it('ppq=480, date=480: should be 600ms', () => {
      const ms = computeDiffTiming(480, 480, null);
      expect(ms).toBeCloseTo(600.0, 10);
    });
  });

  describe('computeMillisecondsForTempoTransition (via computeDiffTiming)', () => {
    it('linear transition 60->120 bpm over 720 ticks at ppq=720, verify with analytical', () => {
      // Simpson's rule is checked against the closed form. For a linear ramp the elapsed time
      // is the integral of 1/bpm(t) scaled by 15000/(beatLength * ppq); substituting
      // u = 60 + 60t/720 turns it into 12 * ln(120/60), so ms = 1000 * ln(2) ≈ 693.147.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = computeDiffTiming(720, 720, td);
      const analytical = 1000.0 * Math.log(2);
      expect(ms).toBeCloseTo(analytical, 0);
      expect(Math.abs(ms - analytical)).toBeLessThan(1.0);
    });

    it('linear transition 120->60 bpm (deceleration) over 720 ticks at ppq=720', () => {
      // The integral is symmetric in the two endpoints, so a deceleration takes the same
      // 1000 * ln(2) as the acceleration above.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 120,
        transitionTo: 60,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = computeDiffTiming(720, 720, td);
      const analytical = 1000.0 * Math.log(2);
      expect(ms).toBeCloseTo(analytical, 0);
      expect(Math.abs(ms - analytical)).toBeLessThan(1.0);
    });

    it('partial transition: linear 60->120 bpm, compute at midpoint (date=360)', () => {
      // The same integral stopped at the midpoint, where the tempo is 90: 12 * ln(90/60), so
      // ms = 1000 * ln(1.5) ≈ 405.465.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = computeDiffTiming(360, 720, td);
      const analytical = 1000.0 * Math.log(1.5);
      expect(ms).toBeCloseTo(analytical, 0);
    });

    it('non-linear transition with meanTempoAt=0.3, endDate to full', () => {
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.3,
        exponent: Math.log(0.5) / Math.log(0.3),
      });

      const msNonLinear = computeDiffTiming(720, 720, td);
      expect(msNonLinear).toBeGreaterThan(0);

      const tdLinear = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const msLinear = computeDiffTiming(720, 720, tdLinear);
      // With meanTempoAt < 0.5, tempo rises faster, so total time should be less
      expect(msNonLinear).toBeLessThan(msLinear);
    });

    it('non-linear transition with meanTempoAt=0.7, total time should be more than linear', () => {
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.7,
        exponent: Math.log(0.5) / Math.log(0.7),
      });

      const msNonLinear = computeDiffTiming(720, 720, td);

      const tdLinear = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const msLinear = computeDiffTiming(720, 720, tdLinear);
      // With meanTempoAt > 0.5, tempo rises slower, so total time should be more
      expect(msNonLinear).toBeGreaterThan(msLinear);
    });

    it('Simpson rule precision for constant-like transition (same bpm values)', () => {
      // If bpm == transitionTo the reader builds the constant arm, so a datum built by
      // hand with a very small difference is what exercises the integration path.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 120,
        transitionTo: 120.001,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(500.0, 0);
    });
  });
  describe('edge cases', () => {
    it('constant tempo timing: multiple beats', () => {
      // 4 beats at 120 bpm = 2 seconds = 2000ms
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = computeDiffTiming(4 * 720, 720, td);
      expect(ms).toBeCloseTo(2000.0, 10);
    });

    it('very slow tempo: 30 bpm, one beat', () => {
      // 1 beat at 30 bpm = 2 seconds = 2000ms
      const td = constantTempo({ startDate: 0, bpm: 30, beatLength: 0.25 });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(2000.0, 10);
    });

    it('very fast tempo: 480 bpm, one beat', () => {
      // 1 beat at 480 bpm = 0.125 sec = 125ms
      const td = constantTempo({ startDate: 0, bpm: 480, beatLength: 0.25 });

      const ms = computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(125.0, 10);
    });
  });
});
