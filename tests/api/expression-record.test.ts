/**
 * The record forms of the expression facade (RULE F2b): each, written, gives its text form's
 * output byte for byte, with the same report, and refuses what its text form refuses.
 */
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import {
  exaggerateMpm,
  exaggerateMpmRecord,
  insertDef,
  insertInstruction,
  mpmNode,
  readMpm,
  readMsm,
  spotlightMpm,
  spotlightMpmRecord,
  weightedFactors,
  writeMpm,
  InvalidOptionError,
  PerformanceNotFoundError,
  SelectionNotFoundError,
  type ExaggerateOptionsBase,
  type MpmRead,
  type XmlText,
} from '../../src/index.js';
import { okValue } from '../support/result.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'integration', 'fixtures');

/** Every `.mpm` directly under the fixture directory `directory`. */
function mpmTexts(directory: string): readonly (readonly [string, XmlText])[] {
  return readdirSync(join(FIXTURES, directory))
    .filter((name) => name.endsWith('.mpm'))
    .map((name) => [name, readFileSync(join(FIXTURES, directory, name), 'utf-8') as XmlText]);
}

const DOCUMENTS = [...mpmTexts('reference'), ...mpmTexts('all-maps-reference')];

const RUNS: readonly (readonly [string, ExaggerateOptionsBase])[] = [
  ['tempo and dynamics, global', { factors: { tempo: 1.6, dynamics: 1.4 } }],
  ['every dimension at weight 2, gesture', { factors: weightedFactors(2, {}), scope: 'gesture' }],
  ['every dimension at 0.5', { factors: weightedFactors(0.5, {}) }],
];

/** `text` read, or a failed test. */
function read(text: string): MpmRead {
  return okValue(readMpm(text));
}

/** The text `mpm` writes as. */
function written(mpm: MpmRead): string {
  return writeMpm(mpm.record, mpm.layout);
}

describe('exaggerateMpmRecord', () => {
  it('reads fixtures, so the comparison below is not vacuous', () => {
    expect(DOCUMENTS.length).toBeGreaterThan(20);
  });

  describe.each(RUNS)('%s', (_, options) => {
    it.each(DOCUMENTS)('writes %s as exaggerateMpm does, with its report', (_name, text) => {
      const input = read(text);
      const before = structuredClone(input.record);
      const byRecord = exaggerateMpmRecord(input, options);
      const byText = exaggerateMpm(text, options);
      expect(written(byRecord.mpm)).toBe(byText.mpm);
      expect(byRecord.report).toEqual(byText.report);
      expect(byRecord.mpm.layout).toBe(input.layout);
      expect(input.record).toEqual(before);
    });
  });

  it('chains as the text form does', () => {
    const text = mpmTexts('reference').find(([name]) => name === 'comprehensive.mpm')![1];
    const first = { factors: { tempo: 1.6 } };
    const second = { factors: { dynamics: 1.4, rubato: 2 } };
    const byRecord = exaggerateMpmRecord(exaggerateMpmRecord(read(text), first).mpm, second);
    const byText = exaggerateMpm(exaggerateMpm(text, first).mpm as XmlText, second);
    expect(written(byRecord.mpm)).toBe(byText.mpm);
  });

  it('reads a score record for the estimates as the text form reads its text', () => {
    const msm = readFileSync(join(FIXTURES, 'reference', 'comprehensive.msm'), 'utf-8');
    const text = readFileSync(join(FIXTURES, 'reference', 'comprehensive.mpm'), 'utf-8');
    const options = { factors: { tempo: 1.6, dynamics: 1.4 } };
    const byRecord = exaggerateMpmRecord(read(text), {
      ...options,
      msm: okValue(readMsm(msm)).record,
    });
    const byText = exaggerateMpm(text as XmlText, { ...options, msm: msm as XmlText });
    expect(byRecord.report).toEqual(byText.report);
    expect(byRecord.report.performances[0]?.estimates).not.toBeNull();
  });

  it('refuses an option and a performance as the text form does', () => {
    const input = read(DOCUMENTS[0]![1]);
    expect(() => exaggerateMpmRecord(input, { factors: { nonsense: 2 } as never })).toThrow(
      InvalidOptionError,
    );
    expect(() =>
      exaggerateMpmRecord(input, { factors: {}, performance: 'no such performance' }),
    ).toThrow(PerformanceNotFoundError);
  });
});

/** `all_maps.mpm` with its tempo at 2880 given the id `pickTempo`. */
const ALL_MAPS = readFileSync(
  join(FIXTURES, 'all-maps-reference', 'all_maps.mpm'),
  'utf-8',
).replace('<tempo date="2880.0"', '<tempo date="2880.0" xml:id="pickTempo"') as XmlText;

describe('spotlightMpmRecord', () => {
  it.each([0.1, 0.5, 1])(
    'writes a spotlight at attenuation %d as spotlightMpm does, with its selection',
    (attenuation) => {
      const options = { ids: ['pickTempo'], attenuation };
      const { mpm, ...rest } = spotlightMpmRecord(read(ALL_MAPS), options);
      const { mpm: text, ...textRest } = spotlightMpm(ALL_MAPS, options);
      expect(written(mpm)).toBe(text);
      expect(rest).toEqual(textRest);
      expect(rest.resolvedIds.map((entry) => entry.id)).toEqual(['pickTempo']);
    },
  );

  it('refuses an attenuation and an unknown id as the text form does', () => {
    const input = read(ALL_MAPS);
    expect(() => spotlightMpmRecord(input, { ids: [], attenuation: 0 })).toThrow(
      InvalidOptionError,
    );
    expect(() => spotlightMpmRecord(input, { ids: ['nowhere'], attenuation: 0.5 })).toThrow(
      SelectionNotFoundError,
    );
  });
});

/**
 * A document with an ornament named `o` and no definition of it, read, and then given that
 * definition and a tempo with the id `added` by the authoring functions, so that both carry no
 * ref.
 */
function withAddedNodes(): MpmRead {
  const { record, layout } = read(
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
      '<global><header><ornamentationStyles><styleDef name="s"/></ornamentationStyles></header>' +
      '<dated><ornamentationMap><style date="0" name.ref="s"/>' +
      '<ornament date="0" name.ref="o" scale="1"/></ornamentationMap>' +
      '<tempoMap><tempo date="0" bpm="100" beatLength="0.25"/></tempoMap></dated></global>' +
      '</performance></mpm>',
  );
  const global = { performance: 0, environment: 'global' } as const;
  const def = mpmNode('ornamentDef', {
    name: 'o',
    temporalSpreads: [
      mpmNode('temporalSpread', {
        frameOffset: { value: -100, suffix: 'ticks' },
        frameLength: { value: 100, suffix: 'ticks' },
      }),
    ],
  });
  const tempo = mpmNode('tempo', {
    date: 720,
    bpm: 80,
    transitionTo: 120,
    beatLength: 0.25,
    id: 'added',
  });
  const withDef = okValue(insertDef(record, global, 'ornamentationStyles', 's', def));
  return { record: okValue(insertInstruction(withDef, global, 'tempoMap', tempo)), layout };
}

describe('the record forms on a record with nodes it added', () => {
  it('exaggerates as the text form exaggerates the text the record writes', () => {
    const input = withAddedNodes();
    const options = { factors: { ornamentSpread: 2, tempo: 1.5, tempoShape: 2 } };
    const byRecord = exaggerateMpmRecord(input, options);
    const byText = exaggerateMpm(written(input) as XmlText, options);
    expect(written(byRecord.mpm)).toBe(byText.mpm);
    expect(byRecord.report).toEqual(byText.report);
    expect(byRecord.report.totalWrites).toBeGreaterThan(0);
  });

  it('spotlights an added instruction as the text form does', () => {
    const input = withAddedNodes();
    const options = { ids: ['added'], attenuation: 0.5 };
    const { mpm, ...rest } = spotlightMpmRecord(input, options);
    const { mpm: text, ...textRest } = spotlightMpm(written(input) as XmlText, options);
    expect(written(mpm)).toBe(text);
    expect(rest).toEqual(textRest);
  });
});
