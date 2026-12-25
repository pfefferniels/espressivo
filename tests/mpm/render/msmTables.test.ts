/**
 * The MSM maps the renderer reads and writes over the record: which entries a map indexes and in
 * what order, as meico's `GenericMap` does, and the layout a performed record is written through.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMpm } from '../../../src/mpm/record/xml.js';
import {
  indexedEntries,
  inIndexOrder,
  mapIndex,
  performedLayout,
  tableOf,
  writtenMap,
} from '../../../src/mpm/render/msmTables.js';
import { perform } from '../../../src/mpm/render/perform.js';
import type { MsmDatedRecord, MsmMapRecord, MsmRecord } from '../../../src/msm/record/document.js';
import { readMsm, readMsmRecord, writeMsm } from '../../../src/msm/record/xml.js';
import { elementAt } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';

/** The first map of the first part of an MSM whose part holds `map`. */
function mapOf(map: string): MsmMapRecord {
  const msm = okValue(readMsmRecord(`<msm><part><dated>${map}</dated></part></msm>`));
  return msm.parts[0]!.dated!.maps[0]!;
}

/** The `<dated>` of the first part of an MSM whose part holds `maps`. */
function datedOf(maps: string): MsmDatedRecord {
  const msm = okValue(readMsmRecord(`<msm><part><dated>${maps}</dated></part></msm>`));
  return msm.parts[0]!.dated!;
}

/** Each entry's `xml:id`, in order. */
const ids = (entries: readonly { readonly entry: { readonly xmlId: unknown } }[]): unknown[] =>
  entries.map(({ entry }) => entry.xmlId);

const MIXED = mapOf(
  '<markerMap>' +
    '<marker xml:id="a" date="720"/>' +
    '<marker xml:id="b" date="0"/>' +
    '<style xml:id="s" date="0"/>' +
    '<marker xml:id="c" date="x"/>' +
    '<marker xml:id="d" date="720"/>' +
    '<marker xml:id="u"/>' +
    '<style xml:id="t" date="360" name.ref="r"/>' +
    '</markerMap>',
);

describe('indexedEntries', () => {
  it('puts each entry after the last keyed at or before it: equal keys in document order', () => {
    expect(ids(indexedEntries(MIXED))).toEqual(['b', 't', 'a', 'd']);
  });

  it('keys an entry by its date', () => {
    expect(indexedEntries(MIXED).map(({ key }) => key)).toEqual([0, 360, 720, 720]);
  });

  it('skips an entry whose date is absent or no number, and a style without a name.ref', () => {
    expect(ids(indexedEntries(MIXED))).not.toContain('u');
    expect(ids(indexedEntries(MIXED))).not.toContain('c');
    expect(ids(indexedEntries(MIXED))).not.toContain('s');
  });

  it('indexes nothing of an empty map', () => {
    expect(indexedEntries(mapOf('<score/>'))).toEqual([]);
  });
});

describe('mapIndex', () => {
  it('is the index of the first map of the name', () => {
    expect(mapIndex(datedOf('<score/><markerMap/><markerMap/>'), 'markerMap')).toBe(1);
  });

  it('is null for a name no map has, and for no <dated>', () => {
    expect(mapIndex(datedOf('<score/>'), 'markerMap')).toBeNull();
    expect(mapIndex(null, 'score')).toBeNull();
  });

  // meico drops the map (PARITY.md §1).
  it('finds a map with a broken date', () => {
    const dated = datedOf('<markerMap><marker date="x"/></markerMap><markerMap/>');
    expect(mapIndex(dated, 'markerMap')).toBe(0);
  });
});

describe('inIndexOrder', () => {
  it('holds the indexed entries in index order, then the others in document order', () => {
    expect(inIndexOrder(MIXED).entries.map((e) => e.xmlId)).toEqual([
      'b',
      't',
      'a',
      'd',
      's',
      'c',
      'u',
    ]);
  });
});

describe('tableOf then writtenMap', () => {
  it('writes the rows in index order, then the entries the map does not index', () => {
    const written = writtenMap(tableOf(MIXED, 0, false));
    expect(written.entries.map((e) => e.xmlId)).toEqual(['b', 't', 'a', 'd', 's', 'c', 'u']);
  });
});

describe('performedLayout', () => {
  const V3 = join(import.meta.dirname, '..', '..', 'integration', 'fixtures-v3');
  const fixture = (ext: string): string => readFileSync(join(V3, `turn-atstart.${ext}`), 'utf-8');

  /** The fixture's score performed, as a record, and as `writeMsm` writes it through `layoutOf`. */
  function performed(layoutOf: typeof performedLayout): { record: MsmRecord; text: string } {
    const { record, layout } = okValue(readMsm(fixture('msm')));
    const mpm = okValue(readMpm(fixture('mpm'))).record;
    const performance = elementAt(mpm.performances, 0, 'the performance');
    const rendered = perform(performance, record);
    return { record: rendered, text: writeMsm(rendered, layoutOf(layout, rendered)) };
  }

  it('holds each generated note as a new entry, where GenericMap inserts it: in index order', () => {
    const score = performed(performedLayout).record.parts[0]!.dated!.maps.find(
      (map) => map.localName === 'score',
    )!;
    const generated = score.entries.map((e) => e.ornamentGenerated === 'true');
    expect(generated).toEqual([true, true, true, true, false, false]);
    expect(score.entries.filter((e, i) => generated[i] && e.ref !== null)).toEqual([]);
    expect(score.entries.slice(4).map((e) => e.xmlId)).toEqual(['q', 'r']);
    const dates = score.entries.map((e) => e.date as number);
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
  });

  it('writes the score as GenericMap leaves it: every note first, its text after', () => {
    const { text } = performed(performedLayout);
    const score = /<score>([\s\S]*)<\/score>/.exec(text)![1]!;
    expect(score).toMatch(/^(<note [^>]*\/>)+\s+$/);
  });

  it('is what writeMsm needs: through the layout read, a generated note lands after the text', () => {
    const { text } = performed((layout) => layout);
    const score = /<score>([\s\S]*)<\/score>/.exec(text)![1]!;
    expect(score).not.toMatch(/^(<note [^>]*\/>)+\s+$/);
  });
});
