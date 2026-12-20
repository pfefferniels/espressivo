/**
 * PARITY.md §12, "The renderer reads the MPM record": the readings in which the record's rules
 * and the element readers it replaced differ, pinned through the facade. Each case fails on the
 * element readers.
 */
import { describe, it, expect } from 'vitest';
import { performMsmToData } from '../../../src/api/index.js';
import { readMsm } from '../../../src/msm/record/xml.js';
import { readMpm } from '../../../src/mpm/record/xml.js';
import { perform } from '../../../src/mpm/render/perform.js';
import { elementAt } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';

const MSM = [
  '<?xml version="1.0"?>',
  '<msm title="t" pulsesPerQuarter="720"><global><dated /></global>',
  '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>',
  '<note xml:id="a" date="0" duration="720" midi.pitch="60"/>',
  '<note xml:id="b" date="720" duration="720" midi.pitch="62"/>',
  '<note xml:id="c" date="1440" duration="720" midi.pitch="64"/>',
  '</score></dated></part></msm>',
].join('');

/** An MPM whose one part carries `header` and `dated`. */
function mpmOf(header: string, dated: string): string {
  return [
    '<?xml version="1.0"?>',
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0" xmlns:m="http://www.cemfi.de/mpm/ns/1.0" xmlns:x="urn:x">',
    '<performance name="p" pulsesPerQuarter="720"><global><dated /></global>',
    `<part name="P" number="1" midi.channel="0" midi.port="0"><header>${header}</header>`,
    `<dated>${dated}</dated></part></performance></mpm>`,
  ].join('');
}

/**
 * Each performed note's onset in milliseconds, in score order. Seeded, because a render without
 * a seed shakes a chord from `Math.random` whatever the document's `@seed`.
 */
function onsets(mpm: string): number[] {
  return performMsmToData({ msm: MSM, mpm }, { seed: 1 }).parts.flatMap((part) =>
    part.notes.map((note) => note.milliseconds.date),
  );
}

describe('a tempo level that reads as a number', () => {
  const styled = (defName: string) =>
    mpmOf(
      `<tempoStyles><styleDef name="s"><tempoDef name="${defName}" value="60"/></styleDef></tempoStyles>`,
      '<tempoMap><style date="0" name.ref="s"/><tempo date="0" bpm="120.0" beatLength="0.25"/></tempoMap>',
    );

  it('names the definition String spells its number as', () => {
    expect(onsets(styled('120'))).toEqual([0, 1000, 2000]);
  });

  it('does not name a definition spelled otherwise, and reads as the number', () => {
    expect(onsets(styled('120.0'))).toEqual([0, 500, 1000]);
  });
});

describe('a distribution attribute in a namespace', () => {
  const timing = (attributes: string) =>
    mpmOf(
      '',
      '<tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
        `<imprecisionMap.timing><distribution.uniform date="0" seed="7" ${attributes}/></imprecisionMap.timing>`,
    );
  const unprefixed = onsets(timing('limit.lower="-100" limit.upper="100"'));

  it('is read in the MPM namespace as unprefixed', () => {
    expect(unprefixed).not.toEqual([0, 500, 1000]);
    expect(onsets(timing('m:limit.lower="-100" m:limit.upper="100"'))).toEqual(unprefixed);
  });

  it('is not read in a foreign namespace', () => {
    expect(onsets(timing('x:limit.lower="-100" x:limit.upper="100"'))).toEqual(onsets(timing('')));
  });
});

describe('a distribution @seed in exponent spelling', () => {
  const seeded = (seed: string) =>
    mpmOf(
      '',
      '<tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
        `<imprecisionMap.timing><distribution.uniform date="0" seed="${seed}" limit.lower="-100" limit.upper="100"/></imprecisionMap.timing>`,
    );

  it('seeds by its value', () => {
    expect(onsets(seeded('1e3'))).toEqual(onsets(seeded('1000')));
    expect(onsets(seeded('1e3'))).not.toEqual(onsets(seeded('1')));
  });
});

describe('a diagnostic that quotes an instruction', () => {
  it('quotes it as the record holds it: each number as String spells it', () => {
    const mpm = mpmOf(
      '',
      '<articulationMap><articulation date="1440.0" noteid="#b" relativeDuration="2.0"/></articulationMap>',
    );
    const reports: string[] = [];
    const performance = elementAt(okValue(readMpm(mpm)).record.performances, 0, 'the performance');
    perform(performance, okValue(readMsm(MSM)).record, { onDiagnostic: (m) => reports.push(m) });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('date="1440" noteid="#b" relativeDuration="2"');
  });
});

describe('a definition the reader repairs', () => {
  it('is reported once a render, by the first map that looks its style up', () => {
    const mpm = mpmOf(
      '<rubatoStyles><styleDef name="s"><rubatoDef name="r" frameLength="720" intensity="0"/></styleDef></rubatoStyles>',
      '<rubatoMap><style date="0" name.ref="s"/><rubato date="0" name.ref="r"/>' +
        '<style date="720" name.ref="s"/><rubato date="720" name.ref="r"/></rubatoMap>',
    );
    const performance = elementAt(okValue(readMpm(mpm)).record.performances, 0, 'the performance');
    const reports: string[] = [];
    perform(performance, okValue(readMsm(MSM)).record, { onDiagnostic: (m) => reports.push(m) });
    expect(reports).toEqual(['Invalid rubato intensity = 0.0 is set to 0.01.']);
  });
});

describe('a map nested in another map', () => {
  /** Each performed note's velocity, in score order. */
  const velocities = (dated: string): number[] =>
    performMsmToData({ msm: MSM, mpm: mpmOf('', dated) }, { seed: 1 }).parts.flatMap((part) =>
      part.notes.map((note) => note.velocity),
    );
  const dynamics = '<dynamicsMap><dynamics date="0" volume="30"/></dynamicsMap>';

  it('is a map of its own, as `Dated` indexes it, wherever it sits', () => {
    const tempo = (inner: string) =>
      `<tempoMap><tempo date="0" bpm="120" beatLength="0.25">${inner}</tempo></tempoMap>`;
    expect(velocities(dynamics)).toEqual([30, 30, 30]);
    expect(velocities(`<tempoMap>${dynamics}</tempoMap>`)).toEqual([30, 30, 30]);
    expect(velocities(tempo(dynamics))).toEqual([30, 30, 30]);
  });

  it('shadows the map of its local name that precedes it', () => {
    expect(
      onsets(
        mpmOf(
          '',
          '<tempoMap><tempo date="0" bpm="60" beatLength="0.25"/>' +
            '<tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap></tempoMap>',
        ),
      ),
    ).toEqual([0, 500, 1000]);
  });
});
