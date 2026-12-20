/**
 * The MSM maps the render reads and writes, over the record: which entries a map indexes and in
 * what order, as meico's `GenericMap` indexes a map element, the table of performed notes a map
 * is read into, and the map a table is written back as.
 */
import { filterMap } from '../../prelude/index.js';
import { parsedInteger, parsedNumber } from '../../fields/read.js';
import type { NodeRef } from '../../fields/fields.js';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmMapRecord,
  MsmRecord,
} from '../../msm/record/document.js';
import { mapElement, withMapsOrdered, type MsmLayout } from '../../msm/record/xml.js';
import { GenericMap } from '../elements/maps/GenericMap.js';
import { describeMpmParseError } from '../elements/parseError.js';
import {
  performedEntry,
  performedNoteOf,
  seedPerformance,
  type PerformedNotes,
  type TimeSignature,
} from './performedNotes.js';

/** The MSM global maps the render reads into tables, in the order it walks them. */
export const GLOBAL_MAPS = [
  'keySignatureMap',
  'timeSignatureMap',
  'sectionMap',
  'sequencingMap',
  'markerMap',
  'pedalMap',
] as const;

/** A part's MSM maps the render reads into tables besides its score, in the order it walks them. */
export const PART_MAPS = [
  'keySignatureMap',
  'timeSignatureMap',
  'sectionMap',
  'sequencingMap',
  'markerMap',
  'programChangeMap',
  'pedalMap',
] as const;

/**
 * True where `GenericMap` indexes `entry`: it carries `@date`, and is no `<style>` without a
 * `@name.ref`. O(1).
 */
export function isIndexed(entry: MsmEntryRecord): boolean {
  return entry.date !== null && !(entry.localName === 'style' && entry.nameRef === null);
}

/** An entry a map indexes, and the key it is indexed under. */
export interface KeyedEntry {
  /** `parseFloat` of `@date`. */
  readonly key: number;
  readonly entry: MsmEntryRecord;
}

/**
 * The entries of `map` that `GenericMap` indexes ({@link isIndexed}), in its order: each in
 * document order put after the last one keyed at or before it, so that equal keys keep document
 * order and a NaN key goes before every entry indexed so far. O(entries) for a map in date
 * order, O(entries²) at worst.
 */
export function indexedEntries(map: MsmMapRecord): readonly KeyedEntry[] {
  const keyed: KeyedEntry[] = [];
  for (const entry of map.entries) if (isIndexed(entry)) addKeyed(keyed, entry);
  return keyed;
}

/**
 * The position `GenericMap.addElement` gives an entry keyed `key` among `keyed`, which is in its
 * index order: right after the last one keyed at or before it, else first. A NaN key is at or
 * before no key, and goes first. O(entries keyed after it).
 */
export function indexPosition(keyed: readonly { readonly key: number }[], key: number): number {
  return keyed.findLastIndex((k) => k.key <= key) + 1;
}

/**
 * Put `entry`, which carries `@date`, into `keyed` where `GenericMap.addElement` puts it
 * ({@link indexPosition}). O(entries keyed after it).
 */
function addKeyed(keyed: KeyedEntry[], entry: MsmEntryRecord): void {
  // Sound: the caller's entry carries `@date`.
  const key = parsedNumber(entry.date) as number;
  keyed.splice(indexPosition(keyed, key), 0, { key, entry });
}

/** A map the render makes, built as `GenericMap` builds one an element at a time. */
export interface MadeMap {
  /**
   * Add `entry`, which carries `@date`, where `GenericMap.addElement` puts it: after the last
   * entry keyed at or before it. O(entries keyed after it).
   */
  add(entry: MsmEntryRecord): void;
  /** The entry last in index order; null before the first {@link add}. O(1). */
  last(): MsmEntryRecord | null;
  /** The map: a new map record holding the entries added, in index order. O(entries). */
  map(): MsmMapRecord;
}

/**
 * `map` as a new `GenericMap` over a new element ({@link mapElement}): what the map classes'
 * own render methods return. O(entries²) at worst, as `GenericMap` indexes its element.
 */
export function genericMapOf(map: MsmMapRecord): GenericMap {
  const made = GenericMap.createGenericMap(mapElement(map));
  // Sound: `createGenericMap` refuses a null element, and one whose entries do not index; an
  // entry the render makes carries a number in `@date`.
  if (!made.ok)
    throw new Error(`a made map is no GenericMap: ${describeMpmParseError(made.error)}`);
  return made.value;
}

/** A new {@link MadeMap} named `localName`, holding no entry. O(1). */
export function madeMap(localName: string): MadeMap {
  const keyed: KeyedEntry[] = [];
  return {
    add: (entry) => addKeyed(keyed, entry),
    last: () => keyed.at(-1)?.entry ?? null,
    map: () => ({ kind: 'map', ref: null, localName, entries: keyed.map(({ entry }) => entry) }),
  };
}

/**
 * The entries of `map` in the order `GenericMap` leaves its element in: the indexed ones in
 * index order, then the others in document order. O(entries²) at worst, as
 * {@link indexedEntries}.
 */
export function inIndexOrder(map: MsmMapRecord): MsmMapRecord {
  return {
    ...map,
    entries: [
      ...indexedEntries(map).map(({ entry }) => entry),
      ...map.entries.filter((entry) => !isIndexed(entry)),
    ],
  };
}

/** A map of a scope, read into a table of performed notes, and where it stands in its `<dated>`. */
export interface MapTable {
  /** The index of the map in its `<dated>`'s maps; null for a map the render made. */
  readonly index: number | null;
  /** The map as it was read. */
  readonly map: MsmMapRecord;
  /** A row per entry the map indexes, in index order. */
  readonly notes: PerformedNotes;
}

/**
 * `map`, the map at `index` of its `<dated>`, read into a table: a row per indexed entry, as
 * `performedNoteOf` reads it, seeded as `seedPerformance` seeds it where `seed` holds.
 * O(entries²) at worst, as {@link indexedEntries}.
 */
export function tableOf(map: MsmMapRecord, index: number | null, seed: boolean): MapTable {
  const notes = indexedEntries(map).map(({ key, entry }) => performedNoteOf(entry, key));
  return { index, map, notes: seed ? seedPerformance(notes) : notes };
}

/**
 * The map `table` is written back as: its rows' entries as the rows hold them
 * (`performedEntry`), in the table's order, then the entries the map does not index, in
 * document order. O(entries).
 */
export function writtenMap(table: MapTable): MsmMapRecord {
  return {
    ...table.map,
    entries: [
      ...table.notes.map(performedEntry),
      ...table.map.entries.filter((entry) => !isIndexed(entry)),
    ],
  };
}

/** The index in `dated`'s maps of the first map named `localName`; null where it has none. */
export function mapIndex(dated: MsmDatedRecord | null, localName: string): number | null {
  const index = dated?.maps.findIndex((map) => map.localName === localName) ?? -1;
  return index < 0 ? null : index;
}

/**
 * The time signatures of an MSM `timeSignatureMap` as metrical accentuation reads them: one per
 * entry the map indexes, whatever its local name, in index order, dated by its key. A numerator
 * or denominator the entry lacks or that does not parse is NaN, as `parseFloat` and `parseInt`
 * read it; none where `map` is null. O(entries²) at worst, as {@link indexedEntries}.
 */
export function timeSignaturesOf(map: MsmMapRecord | null): readonly TimeSignature[] {
  if (map === null) return [];
  return indexedEntries(map).map(({ key, entry }) => ({
    date: key,
    numerator: parsedNumber(entry.numerator) ?? NaN,
    denominator: parsedInteger(entry.denominator) ?? NaN,
  }));
}

/** The maps of `dated` the render indexes: its first of each name of `names`. */
function indexedMaps(
  dated: MsmDatedRecord | null,
  names: readonly string[],
): readonly MsmMapRecord[] {
  return filterMap(names, (name) => {
    const index = mapIndex(dated, name);
    return index === null || dated === null ? null : (dated.maps[index] ?? null);
  });
}

/**
 * `layout`, the layout of the MSM `performed` was rendered from, with every map the render
 * indexed ordered as `GenericMap` orders its element (`withMapsOrdered`): the entries it indexes
 * first, in the order `performed` holds them, the generated ones among them, and every other
 * node of the map after them. The layout `writeMsm` writes a performed record through.
 *
 * Precondition: `performed` is what `perform` returned for a record read with `layout`, which
 * writes each map it indexes with the entries it indexes first. O(entries of the maps indexed).
 */
export function performedLayout(layout: MsmLayout, performed: MsmRecord): MsmLayout {
  const maps = [
    ...indexedMaps(performed.global?.dated ?? null, GLOBAL_MAPS),
    ...performed.parts.flatMap((part) => indexedMaps(part.dated, ['score', ...PART_MAPS])),
  ];
  const ordered = new Map<NodeRef, number>(
    filterMap(maps, (map) =>
      map.ref === null ? null : ([map.ref, map.entries.filter(isIndexed).length] as const),
    ),
  );
  return withMapsOrdered(layout, ordered);
}
