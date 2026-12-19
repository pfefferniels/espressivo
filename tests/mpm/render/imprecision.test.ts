import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import { ImprecisionMap } from '../../../src/mpm/elements/maps/ImprecisionMap.js';
import { renderContext } from '../../../src/mpm/RenderOptions.js';
import { Mpm } from '../../../src/mpm/Mpm.js';
import { Msm } from '../../../src/msm/Msm.js';
import {
  readPerformedNote,
  seedPerformance,
  spelledAs,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';

/** A seeded row of one `<note>` dated `date`, timed at `ms`, carrying `attributes`. */
function timed(date: number, ms: number, attributes: Record<string, string> = {}): PerformedNote {
  const e = new Element('note');
  e.addAttribute(new Attribute('date', String(date)));
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  e.addAttribute(new Attribute('milliseconds.date', String(ms)));
  return at(seedPerformance([readPerformedNote(e, date)]), 0);
}

function uniform(domain: string): ImprecisionMap {
  const map = ImprecisionMap.createImprecisionMap(domain);
  map.addDistributionUniform(0, -30, 30);
  return map;
}

describe('ImprecisionMap.renderImprecision', () => {
  it('takes one stream ordinal a call: skipped, on the tree with no map, on a table with no rows', () => {
    const ctx = renderContext({ seed: 7 });
    uniform('timing').skipImprecision(ctx);
    uniform('timing').renderImprecisionToMap(null, true, ctx);
    uniform('timing').renderImprecision([], true, ctx);
    ImprecisionMap.createImprecisionMap('timing').renderImprecision([], true, ctx);
    expect(ctx.streamOrdinal).toBe(4);
  });

  it('appends a tuning offset of 0.0 to a row without one, then writes the drawn one in place', () => {
    const [bare, carried] = uniform('tuning').renderImprecision(
      [timed(0, 0), timed(720, 600, { 'tuning.offset': '3' })],
      false,
      renderContext({ seed: 7 }),
    );
    expect(bare?.appended.at(-1)).toBe('tuningOffset');
    expect(bare?.tuningOffset?.value).not.toBe(0);
    expect(carried?.appended).toEqual(timed(720, 600, { 'tuning.offset': '3' }).appended);
    expect(carried?.tuningOffset).not.toEqual(spelledAs('3'));
  });

  it('shakes a chord apart in timing, but keeps the notes of one pitch together', () => {
    const [low, high, unison] = uniform('timing').renderImprecision(
      [
        timed(0, 100, { 'midi.pitch': '60' }),
        timed(0, 100, { 'midi.pitch': '64' }),
        timed(0, 100, { 'midi.pitch': '64' }),
      ],
      true,
      renderContext({ seed: 7 }),
    );
    expect(high?.millisecondsDate).toEqual(unison?.millisecondsDate);
    expect(low?.millisecondsDate).not.toEqual(high?.millisecondsDate);
  });

  it('writes nothing to the rows it was given', () => {
    const row = timed(0, 100);
    const before = { ...row };
    uniform('tuning').renderImprecision([row], true, renderContext({ seed: 7 }));
    expect(row).toEqual(before);
  });
});

/**
 * The order the gate cannot see: tuning imprecision appends `tuning.offset` behind every
 * millisecond date on an entry without one, and writes a carried one in place; timing keeps a
 * unison together. The bytes are the reference's, seeded.
 */
describe('the part render perturbs its table as the tree passes would have', () => {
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

  it('appends a missing tuning offset last and draws in the reference order', () => {
    const performance = at(new Mpm(MPM).getAllPerformances(), 0, 'performance');
    const xml = performance.perform(new Msm(MSM), { seed: 12345 }).getRootElement().toXML();
    expect(xml.match(/<(note|rest) [^>]*\/>/g)).toEqual([
      '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0" date.perf="0.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="26.34311656422583" date.end.perf="720" milliseconds.date.end="733.9104241970927" tuning.offset="-15.301171363920728" />',
      '<note xml:id="b" date="0.0" duration="720.0" midi.pitch="64.0" date.perf="0.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="29.553291429765522" date.end.perf="720" milliseconds.date.end="733.4182431719807" tuning.offset="-15.282366349718771" />',
      '<note xml:id="c" date="0.0" duration="360.0" midi.pitch="64.0" date.perf="0.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="29.553291429765522" date.end.perf="360" milliseconds.date.end="384.43305084016174" tuning.offset="-11.475879165730024" />',
      '<note xml:id="d" date="720.0" duration="720.0" midi.pitch="67.0" tuning.offset="-1.166881860358922" date.perf="720.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="733.180730167592" date.end.perf="1440" milliseconds.date.end="1416.0607971344143" />',
      '<rest xml:id="r" date="1440.0" duration="720.0" date.perf="1440.0" duration.perf="720.0" modified="" milliseconds.date="1420.084131670281" date.end.perf="2160" milliseconds.date.end="2150.9878298733383" tuning.offset="5.73055113522446" />',
    ]);
  });
});
