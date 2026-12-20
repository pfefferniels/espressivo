/**
 * The scores pass one of ornamentation works on: each the entries of one part's score, those
 * meico's `GenericMap` indexes held in its order, where an ornament finds the notes it names or
 * that sound at its date, writes its markers onto them, and adds the notes it generates. A score
 * is made from a map record and read out as one once the pass is over; in between it is the
 * working state of one pass, inside RULE I1's boundary 3.
 */
import { lowerBoundBy, upperBoundBy } from '../../prelude/index.js';
import { decodeField, type Field, type FieldsOf } from '../../fields/fields.js';
import { parsedNumber } from '../../fields/read.js';
import type { MsmEntryRecord, MsmMapRecord } from '../../msm/record/document.js';
import type { ENTRY_TABLE } from '../../msm/record/tables.js';
import { NUMBER_CODEC } from '../../xml/attributeTable.js';
import { indexPosition, indexedEntries, isIndexed } from './msmTables.js';

/** The fields of an MSM entry. */
export type EntryFields = FieldsOf<typeof ENTRY_TABLE>;

/**
 * The field an attribute written as `String` spells `value` reads back as: the number itself
 * where it is finite, a malformed text (`NaN`, `Infinity`) otherwise. What pass one writes for a
 * number, as meico writes it onto an element. O(1).
 */
export function writtenNumber(value: number): Field<number> {
  return decodeField(NUMBER_CODEC, String(value));
}

/**
 * A numeric field as pass one reads it: `parseFloat` of its text, null where the attribute is
 * absent or reads as NaN. O(text).
 */
export function readNumber(field: Field<number>): number | null {
  const value = parsedNumber(field);
  return value === null || Number.isNaN(value) ? null : value;
}

/**
 * One entry of an {@link OrnamentScore}, or a note an ornament generates before it is added to
 * one: the entry as the writes so far leave it. Its identity is what pass one finds a note by,
 * groups an ornament's principal by and removes a carved principal by.
 */
export class ScoreEntry {
  #entry: MsmEntryRecord;

  constructor(entry: MsmEntryRecord) {
    this.#entry = entry;
  }

  /** The entry as it stands. O(1). */
  get entry(): MsmEntryRecord {
    return this.#entry;
  }

  /**
   * Write `fields` over the entry: each field named takes the value given, every other keeps
   * its own, and the ref and children stay. O(fields of the entry table).
   */
  write(fields: Partial<EntryFields>): void {
    this.#entry = { ...this.#entry, ...fields };
  }
}

/** An entry a score indexes, and the key it is indexed under (`indexedEntries`). */
interface Keyed {
  readonly key: number;
  readonly entry: ScoreEntry;
}

/** The key signature maps a score's v3 ornaments read their key from. */
export interface KeySignatureMaps {
  /** The first `keySignatureMap` of the score's own part; null where it has none. */
  readonly local: MsmMapRecord | null;
  /** The first `keySignatureMap` of the MSM's global environment; null where it has none. */
  readonly global: MsmMapRecord | null;
}

/**
 * One part's score as pass one of ornamentation works on it: the entries meico's `GenericMap`
 * indexes, in its order ({@link indexedEntries}), which is the order every lookup here walks and
 * every addition keeps, and the entries it does not index, which no lookup sees.
 */
export class OrnamentScore {
  readonly #map: MsmMapRecord;
  readonly #indexed: Keyed[];
  readonly #rest: readonly MsmEntryRecord[];
  readonly #keys: KeySignatureMaps;

  /**
   * The score `map`, whose v3 ornaments read their key from `keys`. O(entries) for a map in date
   * order, O(entries²) at worst, as {@link indexedEntries}.
   */
  constructor(map: MsmMapRecord, keys: KeySignatureMaps) {
    this.#map = map;
    this.#indexed = indexedEntries(map).map(({ key, entry }) => ({
      key,
      entry: new ScoreEntry(entry),
    }));
    this.#rest = map.entries.filter((entry) => !isIndexed(entry));
    this.#keys = keys;
  }

  /** The indexed `<note>`s, in index order. O(entries). */
  notes(): readonly ScoreEntry[] {
    return this.#indexed.flatMap(({ entry }) => (entry.entry.localName === 'note' ? [entry] : []));
  }

  /**
   * The indexed entries keyed exactly `date`, plus, when there is none, the first one after it:
   * what `GenericMap.getAllElementsAt` answers. O(log entries + answer).
   */
  at(date: number): readonly ScoreEntry[] {
    const key = (keyed: Keyed): number => keyed.key;
    const start = lowerBoundBy(this.#indexed, key, date);
    if (start === this.#indexed.length) return [];
    const end = upperBoundBy(this.#indexed, key, date);
    return this.#indexed.slice(start, Math.max(end, start + 1)).map(({ entry }) => entry);
  }

  /**
   * Index `entry`, a note dated `date`, where `GenericMap.addElement` puts it: right after the
   * last entry keyed at or before `date` (`indexPosition`). O(entries).
   */
  add(entry: ScoreEntry, date: number): void {
    this.#indexed.splice(indexPosition(this.#indexed, date), 0, { key: date, entry });
  }

  /** Remove `entry` from the index; nothing where the score does not index it. O(entries). */
  remove(entry: ScoreEntry): void {
    const at = this.#indexed.findIndex((keyed) => keyed.entry === entry);
    if (at >= 0) this.#indexed.splice(at, 1);
  }

  /**
   * The key signature in force at `date`, as a circle-of-fifths position (negative for flats):
   * the last `<keySignature>` the part's own map indexes at or before `date`, else the global
   * map's, counted out as its `<accidental>` children with a positive `@value` less those with
   * a negative one; 0, C major, where neither map has one. O(key signatures + accidentals).
   */
  keyFifthsAt(date: number): number {
    return fifthsAt(this.#keys.local, date) ?? fifthsAt(this.#keys.global, date) ?? 0;
  }

  /**
   * The score as a map record: the indexed entries in index order, then the others in the order
   * the map was made with, which is the order `GenericMap` leaves its element in. O(entries).
   */
  map(): MsmMapRecord {
    return {
      ...this.#map,
      entries: [...this.#indexed.map(({ entry }) => entry.entry), ...this.#rest],
    };
  }
}

/**
 * The fifths of the last `<keySignature>` `map` indexes at or before `date`, as
 * {@link OrnamentScore.keyFifthsAt} counts them; null where `map` is null or has none.
 */
// [knowledge] A sharp is any positive `@value` and a flat any negative one, as `meico@db83c7c5`
// counts them: a sharp's value is 1.0, so a threshold of 1.0 would count none.
function fifthsAt(map: MsmMapRecord | null, date: number): number | null {
  if (map === null) return null;
  const found = indexedEntries(map).findLast(
    ({ key, entry }) => entry.localName === 'keySignature' && key <= date,
  );
  if (found === undefined) return null;
  return found.entry.children.reduce((fifths, accidental) => {
    if (accidental.localName !== 'accidental') return fifths;
    const value = readNumber(accidental.value);
    if (value === null || value === 0.0) return fifths;
    return value > 0.0 ? fifths + 1 : fifths - 1;
  }, 0);
}

/**
 * Every indexed `<note>` of `scores` that has an id (`@id`, else `@xml:id`), by id; of two notes
 * of one id, the later in score order. O(notes).
 */
export function notesById(scores: readonly OrnamentScore[]): ReadonlyMap<string, ScoreEntry> {
  const notes = new Map<string, ScoreEntry>();
  for (const score of scores)
    for (const note of score.notes()) {
      const id = note.entry.id ?? note.entry.xmlId;
      if (id !== null) notes.set(id, note);
    }
  return notes;
}

/** The score of `scores` each indexed `<note>` stands in. O(notes). */
export function noteOwners(
  scores: readonly OrnamentScore[],
): ReadonlyMap<ScoreEntry, OrnamentScore> {
  const owners = new Map<ScoreEntry, OrnamentScore>();
  for (const score of scores) for (const note of score.notes()) owners.set(note, score);
  return owners;
}
