import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { rubatoAt, type Rubato } from '../../../src/mpm/data/rubato.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import { entryRow } from '../../support/msmMaps.js';
import { performedText } from '../../support/perform.js';
import {
  revise,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import {
  readRubatoInstructions,
  renderRubato,
  rubatoNotes,
  type RubatoInstructions,
} from '../../../src/mpm/render/rubato.js';
import { discard } from '../../../src/prelude/index.js';
import { mapReadingOf } from '../../support/documents.js';

/** A seeded row of one `<note>` dated `date` and carrying `attributes`. */
function seeded(date: number, attributes: Record<string, string> = {}): PerformedNote {
  return at(seedPerformance([entryRow(attributes, 'note', date)]), 0);
}

/** A rubato over the full window of its frame. */
function rubato(overrides: Partial<Rubato> = {}): Rubato {
  return {
    startDate: 0,
    endDate: Number.MAX_VALUE,
    frameLength: 720,
    intensity: 2,
    lateStart: 0,
    earlyEnd: 1,
    loop: true,
    ...overrides,
  };
}

describe('rubatoNotes', () => {
  it('leaves every row as it was with no instruction', () => {
    const rows = [seeded(0, { duration: '360' }), seeded(360)];
    expect(rubatoNotes(rows, [])).toEqual(rows);
  });

  it('warps the onset and makes an end from the symbolic date and the duration', () => {
    // an onset articulation moved by 12: the warp takes the performed date, the end the symbolic
    const row = revise(seeded(360, { duration: '360' }))
      .set('datePerf', 372)
      .done();
    const out = at(rubatoNotes([revise(row).set('durationPerf', 180).done()], [rubato()]), 0);
    expect(out.datePerf).toEqual(rubatoAt(rubato(), 372));
    // (540/720)^2 * 720 = 405: the end of 360 + 180, where 372 + 180 would warp to 423.2
    expect(out.dateEndPerf).toEqual(405);
  });

  it('warps a carried end, and gives a row with neither end nor duration none', () => {
    const [ended, bare] = rubatoNotes([seeded(0, { 'date.end': '360' }), seeded(360)], [rubato()]);
    expect(ended?.dateEndPerf).toEqual(180);
    expect(bare?.datePerf).toEqual(180);
    expect(bare?.dateEndPerf).toBe(null);
  });

  it('warps nothing before an instruction, nor past the one frame of one that does not loop', () => {
    const rows = [seeded(0), seeded(1080), seeded(1440)];
    const [before, inside, past] = rubatoNotes(rows, [rubato({ startDate: 720, loop: false })]);
    expect(before).toEqual(rows[0]);
    expect(inside?.datePerf).toEqual(720 + 180);
    expect(past).toEqual(rows[2]);
  });

  it('warps an end by the instruction whose span holds it, not the one its onset started under', () => {
    const first = rubato({ endDate: 1440 });
    const second = rubato({ startDate: 1440, intensity: 0.5 });
    const out = at(rubatoNotes([seeded(1080, { 'date.end': '1620' })], [first, second]), 0);
    expect(out.datePerf).toEqual(720 + 180);
    // (180/720)^0.5 * 720 = 360 past the second instruction's 1440
    expect(out.dateEndPerf).toEqual(1800);
  });

  it('warps an end queued behind one past the span, which the reference holds back', () => {
    const first = rubato({ endDate: 1440 });
    const [long, short] = rubatoNotes(
      [seeded(0, { 'date.end': '2000' }), seeded(100, { 'date.end': '500' })],
      [first],
    );
    expect(long?.dateEndPerf).toEqual(2000);
    expect(short?.dateEndPerf).toEqual(rubatoAt(first, 500));
  });

  it('ends a note after it starts under a strong rubato, whatever ends before it', () => {
    // intensity 0.25 delays the onset at 400 to 621.6, past the end at 600 left unwarped
    const strong = rubato({ endDate: 1440, intensity: 0.25 });
    const [, short] = rubatoNotes(
      [seeded(0, { 'date.end': '2000' }), seeded(400, { 'date.end': '600' })],
      [strong],
    );
    expect(Number(short?.dateEndPerf)).toBeGreaterThan(Number(short?.datePerf));
  });

  it('writes nothing to the rows it was given', () => {
    const row = seeded(360, { duration: '360' });
    const before = { ...row };
    rubatoNotes([row], [rubato()]);
    expect(row).toEqual(before);
  });
});

/**
 * The warped notes of a whole render, by value: an end rubato makes from an articulated duration,
 * an end the score carried, and an onset under the second instruction.
 */
describe('the part render warps its table', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0"/>' +
    '<rest xml:id="r" date="720.0" duration="360.0"/>' +
    '<note xml:id="c" date="1080.0" date.end="1440.0" midi.pitch="64.0"/>' +
    '<note xml:id="d" date="1800.0" duration="360.0" midi.pitch="65.0"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><header><styles><articulationStyles><styleDef name="as">' +
    '<articulationDef name="stacc" relativeDuration="0.5" detuneCents="-5"/>' +
    '</styleDef></articulationStyles></styles></header><dated><articulationMap>' +
    '<style date="0.0" name.ref="as"/>' +
    '<articulation date="0.0" name.ref="stacc" noteid="#a" xml:id="ar1"/>' +
    '</articulationMap><rubatoMap>' +
    '<rubato date="0.0" frameLength="720" intensity="2" loop="true"/>' +
    '<rubato date="1440.0" frameLength="720" intensity="0.5"/>' +
    '</rubatoMap></dated></global></performance></mpm>';

  it('warps a made end and a carried one alike', () => {
    const xml = performedText(MSM, MPM);
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0" duration.perf="180" modified="" velocity="100.0" detuneCents="-5" date.end.perf="45" milliseconds.date="0" milliseconds.date.end="45" />',
        '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" date.perf="180" duration.perf="360.0" modified="" velocity="100.0" date.end.perf="720" milliseconds.date="180" milliseconds.date.end="720" />',
        '<rest xml:id="r" date="720.0" duration="360.0" date.perf="720" duration.perf="360.0" modified="" date.end.perf="900" milliseconds.date="720" milliseconds.date.end="900" />',
        '<note xml:id="c" date="1080.0" date.end="1440.0" midi.pitch="64.0" date.perf="900" date.end.perf="1440" modified="" velocity="100.0" milliseconds.date="900" milliseconds.date.end="1440" />',
        '<note xml:id="d" date="1800.0" duration="360.0" midi.pitch="65.0" date.perf="1949.1168824543142" duration.perf="360.0" modified="" velocity="100.0" date.end.perf="2160" milliseconds.date="1949.1168824543142" milliseconds.date.end="2160" />',
      ]),
    ).toBeNull();
  });
});

/** The `<rubatoMap>` holding `rubatos`, under `header`, as the rubato pass reads it. */
function instructionsOf(rubatos: string, header = ''): RubatoInstructions {
  const { map, scope } = mapReadingOf(`<rubatoMap>${rubatos}</rubatoMap>`, header);
  return readRubatoInstructions(map, scope, discard);
}

/** The rubato entry `index` of `rubatos` reads as; null where it reads as none. */
function rubatoOf(rubatos: string, index = 0, header = ''): Rubato | null {
  return at(instructionsOf(rubatos, header).rubatos, index, 'reading');
}

describe('readRubatoInstructions', () => {
  it('reads every warp parameter an instruction declares', () => {
    expect(
      rubatoOf(
        '<rubato date="100" frameLength="360" intensity="0.5" lateStart="0.2" earlyEnd="0.8" loop="false"/>',
      ),
    ).toEqual({
      startDate: 100,
      endDate: Number.MAX_VALUE,
      frameLength: 360,
      intensity: 0.5,
      lateStart: 0.2,
      earlyEnd: 0.8,
      loop: false,
    });
  });

  it('ends a rubato at the next one, and never where none follows', () => {
    const rubatos =
      '<rubato date="0" frameLength="720" intensity="2"/><rubato date="1440" frameLength="720"/>';
    expect(rubatoOf(rubatos, 0)?.endDate).toBe(1440);
    expect(rubatoOf(rubatos, 1)?.endDate).toBe(Number.MAX_VALUE);
  });

  it('takes what the instruction leaves out from the rubatoDef it names', () => {
    const header =
      '<rubatoStyles><styleDef name="s"><rubatoDef name="r" frameLength="360" intensity="2" ' +
      'lateStart="0.2" earlyEnd="0.8"/></styleDef></rubatoStyles>';
    expect(
      rubatoOf(
        '<style date="0" name.ref="s"/><rubato date="0" name.ref="r" intensity="3"/>',
        1,
        header,
      ),
    ).toMatchObject({ frameLength: 360, intensity: 3, lateStart: 0.2, earlyEnd: 0.8 });
  });

  it('reads an instruction with no frame from either source, and an entry that is none, as none', () => {
    expect(instructionsOf('<style date="0" name.ref="s"/><rubato date="0"/>').rubatos).toEqual([
      null,
      null,
    ]);
  });
});

/**
 * The warp, end to end from a `<rubatoMap>`: with `localDate = (date - startDate) % frameLength`,
 * `d = (pow(localDate / frameLength, intensity) * (earlyEnd - lateStart) + lateStart) *
 * frameLength`, and the onset moves by `d - localDate`.
 */
describe('renderRubato, the power curve', () => {
  /** The performed onsets of notes dated `dates`, warped by `rubatos`. */
  function warped(rubatos: string, dates: readonly number[]): number[] {
    return renderRubato(
      dates.map((date) => seeded(date)),
      instructionsOf(rubatos),
    ).map((note) => note.datePerf ?? NaN);
  }

  /** A looping `<rubato>` over a frame of 720 ticks, its other parameters as given. */
  const rubatoAt0 = (parameters: string, date = 0) =>
    `<rubato date="${String(date)}" frameLength="720" ${parameters} loop="true"/>`;

  it.each([
    [
      'the identity, intensity 1 over the whole frame',
      'intensity="1"',
      [0, 180, 360, 540],
      [0, 180, 360, 540],
    ],
    ['quadratic, intensity 2', 'intensity="2"', [0, 180, 360, 540], [0, 45, 180, 405]],
    ['cubic, intensity 3', 'intensity="3"', [360], [90]],
    [
      'a window from 0.1 to 0.9',
      'intensity="1" lateStart="0.1" earlyEnd="0.9"',
      [0, 360],
      [72, 360],
    ],
    ['a window and intensity 2', 'intensity="2" lateStart="0.1" earlyEnd="0.9"', [360], [216]],
    ['the frame boundary, which wraps to the next frame', 'intensity="2"', [720], [720]],
    ['a later frame of a looping rubato', 'intensity="2"', [900], [765]],
  ])('warps %s', (_label, parameters, dates, expected) => {
    warped(rubatoAt0(parameters), dates).forEach((date, i) =>
      expect(date).toBeCloseTo(at(expected, i), 3),
    );
  });

  it('warps a frame start to itself, whatever the intensity', () => {
    for (const intensity of ['0.1', '0.5', '1', '2', '5'])
      expect(at(warped(rubatoAt0(`intensity="${intensity}"`), [0]), 0)).toBeCloseTo(0, 5);
  });

  it('expands the first half and compresses the second at intensity 0.5', () => {
    const [start, quarter, half] = warped(rubatoAt0('intensity="0.5"'), [0, 180, 360]);
    expect(start).toBeCloseTo(0, 5);
    expect(quarter).toBeCloseTo(360, 3);
    expect(half).toBeCloseTo(509.117, 1);
  });

  it('measures the frame from the instruction’s date, and leaves what comes before it', () => {
    // localDate = (840 - 480) % 720 = 360, d = 180, so 840 - 180 = 660.
    expect(warped(rubatoAt0('intensity="2"', 480), [0, 240, 840])).toEqual([0, 240, 660]);
  });

  it('warps one frame of a rubato that does not loop', () => {
    expect(
      warped(
        '<rubato date="0" frameLength="720" intensity="2" loop="false"/>',
        [0, 360, 720, 1080],
      ),
    ).toEqual([0, 180, 720, 1080]);
  });

  it('leaves the notes alone under a map of no entries', () => {
    expect(warped('', [0, 360, 720])).toEqual([0, 360, 720]);
  });
});
