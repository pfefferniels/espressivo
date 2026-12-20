import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import { rubatoAt, type Rubato } from '../../../src/mpm/elements/maps/data/rubato.js';
import { Mpm } from '../../../src/mpm/Mpm.js';
import { Msm } from '../../../src/msm/Msm.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import {
  readPerformedNote,
  revise,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import { rubatoNotes } from '../../../src/mpm/render/rubato.js';

/** A seeded row of one `<note>` dated `date` and carrying `attributes`. */
function seeded(date: number, attributes: Record<string, string> = {}): PerformedNote {
  const e = new Element('note');
  e.addAttribute(new Attribute('date', String(date)));
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  return at(seedPerformance([readPerformedNote(e, date)]), 0);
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

  it('holds back an end queued behind one past the span, as the reference drains a prefix', () => {
    const first = rubato({ endDate: 1440 });
    const [long, short] = rubatoNotes(
      [seeded(0, { 'date.end': '2000' }), seeded(100, { 'date.end': '500' })],
      [first],
    );
    expect(long?.dateEndPerf).toEqual(2000);
    expect(short?.dateEndPerf).toEqual(500);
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
    const performance = at(new Mpm(MPM).getAllPerformances(), 0, 'performance');
    const xml = performance.perform(new Msm(MSM)).getRootElement().toXML();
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
