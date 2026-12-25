/**
 * What `perform` reports about text it cannot read (`reportUnread`), against its contract: each
 * instruction left out, each attribute read as absent and each resolution replaced, once, and
 * nothing for text that is read.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { perform } from '../../../src/mpm/render/perform.js';
import { mpmReadOf } from '../../support/documents.js';
import { msmReadOf, performanceOf } from '../../support/perform.js';

const FIXTURES = fileURLToPath(new URL('../../integration/fixtures', import.meta.url));

const PART = '<part name="P" number="1" midi.channel="0" midi.port="0">';

/** An MSM of one part whose score holds `notes`, and whose global `<dated>` holds `maps`. */
const msmText = (notes = '', maps = '', ppq = '720'): string =>
  `<msm title="t" pulsesPerQuarter="${ppq}"><global><dated>${maps}</dated></global>` +
  `${PART}<dated><score>${notes}</score></dated></part></msm>`;

/** An MPM whose global `<dated>` holds `maps`, and whose part's holds `partMaps`. */
const mpmText = (maps: string, partMaps = '', ppq = '720'): string =>
  `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="${ppq}">` +
  `<global><header/><dated>${maps}</dated></global>${PART}<header/><dated>${partMaps}</dated>` +
  '</part></performance></mpm>';

/** What performing `mpm` on `msm` reports. */
function reportsOf(mpm: string, msm = msmText()): readonly string[] {
  const reports: string[] = [];
  perform(performanceOf(mpm), msmReadOf(msm).record, {
    seed: 1,
    onDiagnostic: (message) => reports.push(message),
  });
  return reports;
}

describe('reportUnread, the instructions left out', () => {
  it.each([
    ['tempoMap', '<tempo date="1x" bpm="60" beatLength="0.25" />', 'date'],
    ['tempoMap', '<tempo date="0" bpm="60" beatLength="x" />', 'beatLength'],
    ['dynamicsMap', '<dynamics volume="60" />', 'date'],
    ['dynamicsMap', '<style date="0" />', 'name.ref'],
    ['asynchronyMap', '<asynchrony date="0" milliseconds.offset="x" />', 'milliseconds.offset'],
    ['metricalAccentuationMap', '<accentuationPattern date="0" name.ref="a" scale="x" />', 'scale'],
    ['imprecisionMap.timing', '<distribution.list date="0" />', 'measurement'],
    [
      'imprecisionMap.timing',
      '<distribution.correlated.compensatingTriangle date="0" degreeOfCorrelation="0" />',
      'degreeOfCorrelation',
    ],
  ])('names the element and what it lacks: %s, %s', (map, instruction, lacked) => {
    const reports = reportsOf(mpmText(`<${map}>${instruction}</${map}>`));
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatch(
      new RegExp(`^No usable ${lacked} in <.*>\\. The instruction is skipped\\.$`),
    );
  });
});

describe('reportUnread, the attributes read as absent', () => {
  it('names each, of an instruction and of the measurements in one', () => {
    expect(
      reportsOf(
        mpmText(
          '<dynamicsMap><dynamics date="0" volume="60" curvature="a" protraction="b" /></dynamicsMap>',
          '<imprecisionMap.timing><distribution.list date="0"><measurement value="4" />' +
            '<measurement value="c" /></distribution.list></imprecisionMap.timing>',
        ),
      ).map((report) => report.replace(/ in <.*>\. /, ' … ')),
    ).toEqual([
      'Cannot read curvature="a" … It is read as absent.',
      'Cannot read protraction="b" … It is read as absent.',
      'Cannot read a measurement\'s value="c" … It is left out.',
    ]);
  });

  it('names each of a map entry of the score, and of an entry inside one', () => {
    const msm = msmText(
      '',
      '<pedalMap><pedal date="x"><child date="y" /></pedal></pedalMap>' +
        '<timeSignatureMap><timeSignature date="0" numerator="n" denominator="4" /></timeSignatureMap>',
    );
    expect(reportsOf(mpmText(''), msm).map((report) => report.split(' in ')[0])).toEqual([
      'Cannot read date="x"',
      'Cannot read date="y"',
      'Cannot read numerator="n"',
    ]);
  });

  it('names a broken number, channel or port of an MSM part', () => {
    const msm = msmText().replace('midi.channel="0"', 'midi.channel="0.5"');
    expect(reportsOf(mpmText(''), msm)).toEqual([
      'Cannot read midi.channel="0.5" in the MSM part "P". It is read as absent.',
    ]);
  });
});

describe('reportUnread, the resolutions replaced', () => {
  it.each(['lots', '720.5', '0', '-720'])('names %j of either document', (ppq) => {
    expect(reportsOf(mpmText('', '', ppq), msmText('', '', ppq))).toEqual([
      `Cannot use pulsesPerQuarter="${ppq}" of the performance "p". It is read as 720.`,
      `Cannot use pulsesPerQuarter="${ppq}" of the MSM. It is read as 720.`,
    ]);
  });
});

describe('reportUnread, what is read', () => {
  it('says nothing about a missing attribute the renderer has a reading for', () => {
    expect(
      reportsOf(
        mpmText('<tempoMap><tempo date="0" bpm="60" /></tempoMap>').replace(
          ' pulsesPerQuarter="720"',
          '',
        ),
      ),
    ).toEqual([]);
  });

  it('says nothing about a number in any spelling', () => {
    expect(
      reportsOf(
        mpmText('<tempoMap><tempo date=" 0.0 " bpm="6e1" beatLength=".25" /></tempoMap>'),
        msmText('<note date="0." duration="7.2e2" midi.pitch="60.0" />', '', '720.0'),
      ),
    ).toEqual([]);
  });

  it('says nothing about any document meico wrote', () => {
    const texts = (extension: string): readonly string[] =>
      readdirSync(FIXTURES, { recursive: true, encoding: 'utf8' })
        .filter((path) => path.endsWith(extension))
        .map((path) => join(FIXTURES, path))
        .filter((path) => statSync(path).isFile())
        .map((path) => readFileSync(path, 'utf8'));
    const mpms = texts('.mpm');
    expect(mpms.length).toBeGreaterThan(0);
    const unread = mpms.flatMap((text) =>
      mpmReadOf(text).record.performances.flatMap((performance) => {
        const reports: string[] = [];
        perform(performance, msmReadOf(msmText()).record, {
          seed: 1,
          onDiagnostic: (message) => reports.push(message),
        });
        return reports.filter((report) => /^(?:No usable|Cannot read|Cannot use)/.test(report));
      }),
    );
    expect(unread).toEqual([]);
  });
});
