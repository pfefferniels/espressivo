/**
 * The repeats and jumps of the MSM record: the expansion of its `sequencingMap`s into literal,
 * linear time.
 *
 * MSM encodes a repeat, an ending or a jump by reference: a `<sequencingMap>` holds `<goto>`s,
 * each saying "on reaching `date`, continue at `target.date`" on the passes its `activity` marks
 * `1`. {@link resolveSequencingMaps} plays every other map through them and writes down what it
 * plays.
 *
 * Port of meico.msm.Msm's `resolveSequencingMaps` and `applySequencingMapToMap`, and of
 * meico.msm.Goto's reading of a `<goto>`, over the record.
 */
import { parsedInteger, parsedNumber } from '../../fields/read.js';
import {
  discard,
  elementAt,
  err,
  filterMap,
  ok,
  type Report,
  type Result,
} from '../../prelude/index.js';
import { MeicoError, MissingNodeError } from '../../xml/errors.js';
import type { MsmDatedRecord, MsmEntryRecord, MsmMapRecord, MsmRecord } from './document.js';
import { entryText } from './xml.js';

/** A `<goto>` as the expansion reads it: where playback jumps from and to, and on which passes. */
interface Jump {
  readonly date: number;
  readonly targetDate: number;
  /** One character per encounter, `1` where the jump is taken; past its end, never. */
  readonly activity: string;
}

/** `entries` and their children at any depth, in document order. O(nodes). */
function* inDocumentOrder(entries: readonly MsmEntryRecord[]): Generator<MsmEntryRecord> {
  for (const entry of entries) {
    yield entry;
    yield* inDocumentOrder(entry.children);
  }
}

/**
 * The jump `goto`, an entry of `sequencingMap`, describes, or the diagnostic that says why it
 * describes none: it has no numeric `date`, or neither a numeric `target.date` nor a `target.id`
 * (a leading `#` stripped) naming an entry of `sequencingMap`, at any depth, with a numeric
 * `date`. The first such entry in document order is the target; a `target.date` wins over it.
 * O(nodes of `sequencingMap`).
 */
function jumpOf(goto: MsmEntryRecord, sequencingMap: MsmMapRecord): Result<Jump, string> {
  const quoted = entryText(goto);
  const date = parsedNumber(goto.date);
  if (date === null) return err(`Missing attribute date in ${quoted}`);
  if (Number.isNaN(date)) return err(`Invalid attribute date in ${quoted}`);
  const targetId = goto.targetId?.trim().replace(/^#/, '') ?? '';
  const target =
    goto.targetId === null || goto.targetId.length === 0
      ? null
      : (inDocumentOrder(sequencingMap.entries).find((entry) => entry.xmlId === targetId) ?? null);
  const activity = goto.activity ?? '1';
  if (goto.targetDate === null) {
    if (target === null)
      return err(`Missing attribute target.date or a valid target.id in ${quoted}`);
    // A target with no `date` takes the route of one whose `date` is no number.
    const targetDate = parsedNumber(target.date) ?? NaN;
    if (Number.isNaN(targetDate))
      return err(`The target of ${quoted} has no valid attribute date.`);
    return ok({ date, targetDate, activity });
  }
  const targetDate = parsedNumber(goto.targetDate) ?? NaN;
  if (Number.isNaN(targetDate)) return err(`Invalid attribute target.date in ${quoted}`);
  return ok({ date, targetDate, activity });
}

/**
 * `entry` and its children at any depth without `@repetitionCounter`, as meico's cleanup leaves
 * them.
 */
function uncounted(entry: MsmEntryRecord): MsmEntryRecord {
  return { ...entry, repetitionCounter: null, children: entry.children.map(uncounted) };
}

/**
 * A copy of `entry` and of its children at any depth, without `@repetitionCounter`: each with no
 * ref, copying the node it copies, so that it is written as that node's element is.
 */
function copy(entry: MsmEntryRecord): MsmEntryRecord {
  return {
    ...entry,
    ref: null,
    copyOf: entry.ref ?? entry.copyOf,
    repetitionCounter: null,
    children: entry.children.map(copy),
  };
}

/** The index of the first entry from `map` with a `date`, at or after `date`; -1 for none. */
function firstAtOrAfter(map: MsmMapRecord, date: number): number {
  return map.entries.findIndex((entry) => {
    const at = parsedNumber(entry.date);
    return at !== null && at >= date;
  });
}

/**
 * `map` played through the `<goto>` entries of `sequencingMap`, or null where it holds none: the
 * entries in playback order, each moved by what the jumps taken before it skipped, `date.end`
 * with it, and none with a `@repetitionCounter` at any depth. Its first copy of an entry is that
 * entry, moved; a later one copies it ({@link copy}), with the `xml:id`
 * `meico_repetition_<n>_<id>` for the n-th repetition, `ids` mapping the id of repetition n - 1 to
 * it. An entry carrying `@repetitionCounter` counts as repeated that often already. A `<goto>`
 * that describes no jump is reported and left out.
 *
 * Terminates: a jump is taken only on a `1` of its activity, and each test of it consumes one.
 * O(entries × jumps taken + gotos × nodes of `sequencingMap`).
 * @throws {MissingNodeError} an entry after the first one played has no `date`.
 * @throws {MeicoError} the chain of a repeated `xml:id` in `ids` misses a step
 *   ({@link repeatedId}).
 */
function expanded(
  sequencingMap: MsmMapRecord,
  map: MsmMapRecord,
  ids: Map<string, string>,
  report: Report,
): MsmMapRecord | null {
  const gotos = sequencingMap.entries.filter((entry) => entry.localName === 'goto');
  if (gotos.length === 0) return null;
  const jumps = filterMap(gotos, (goto) => {
    const jump = jumpOf(goto, sequencingMap);
    if (jump.ok) return jump.value;
    report(jump.error);
    return null;
  });
  const consumed = jumps.map(() => 0);
  // Whether the jump at `index` is taken on this encounter; every test consumes one.
  const taken = (index: number): boolean => {
    const pass = elementAt(consumed, index, 'the passes of a jump');
    consumed[index] = pass + 1;
    return elementAt(jumps, index, 'a jump').activity.charAt(pass) === '1';
  };
  // Per index into `map.entries`, the repetitions copied of it; absent until its first copy, its
  // `@repetitionCounter` until then, as meico counts on the element.
  const repetitions = new Map<number, number>();
  const played: MsmEntryRecord[] = [];
  // Copies the entry at `index`, dated `date`, moved by `offset`; `counting` starts its count.
  const play = (index: number, date: number, offset: number, counting: boolean): void => {
    const entry = elementAt(map.entries, index, 'an entry of the map');
    const dateEnd = parsedNumber(entry.dateEnd);
    const moved = {
      date: date + offset,
      ...(dateEnd === null ? {} : { dateEnd: date + (dateEnd - date) + offset }),
    };
    const before = repetitions.get(index) ?? parsedInteger(entry.repetitionCounter);
    if (before === null) {
      if (counting) repetitions.set(index, 0);
      played.push({ ...uncounted(entry), ...moved });
      return;
    }
    const n = before + 1;
    repetitions.set(index, n);
    played.push({ ...copy(entry), ...moved, xmlId: repeatedId(ids, entry.xmlId, n) });
  };
  // The date of the entry at `index`, which the walk reaches only past the first entry dated.
  const dateAt = (index: number): number => {
    const date = parsedNumber(elementAt(map.entries, index, 'an entry of the map').date);
    if (date === null) throw new MissingNodeError(`no attribute 'date' found`);
    return date;
  };

  let currentDate = 0.0;
  let dateOffset = 0.0;
  let jump = nextJump(jumps, currentDate, taken);
  while (jump !== null) {
    const { date, targetDate } = jump;
    const start = firstAtOrAfter(map, currentDate);
    for (let index = start; index >= 0 && index < map.entries.length; index += 1) {
      currentDate = dateAt(index);
      if (currentDate >= date) break;
      play(index, currentDate, dateOffset, true);
    }
    dateOffset += date - targetDate;
    currentDate = targetDate;
    jump = nextJump(jumps, currentDate, taken);
  }
  const start = firstAtOrAfter(map, currentDate);
  for (let index = start; index >= 0 && index < map.entries.length; index += 1)
    play(index, dateAt(index), dateOffset, false);
  return { ...map, entries: played };
}

/**
 * The first of `jumps` at or after `date` that `taken` takes, testing, in order, each at or after
 * `date` until one is; null where none is. O(jumps).
 */
function nextJump(
  jumps: readonly Jump[],
  date: number,
  taken: (index: number) => boolean,
): Jump | null {
  // `!(<)` and not `>=`: the test meico makes, which a NaN date fails the other way.
  const index = jumps.findIndex((jump, at) => !(jump.date < date) && taken(at));
  return index < 0 ? null : elementAt(jumps, index, 'a jump');
}

/**
 * The `xml:id` of repetition `n` of an entry whose `xml:id` is `id`, recorded in `ids` under the
 * id `ids` leads to from `id` in n - 1 steps; null for an entry with none. O(n).
 * @throws {MeicoError} `ids` leads nowhere from `id` in fewer than n - 1 steps.
 */
function repeatedId(ids: Map<string, string>, id: string | null, n: number): string | null {
  if (id === null) return null;
  const repeated = `meico_repetition_${String(n)}_${id}`;
  let previous = id;
  for (let step = n - 1; step > 0; step -= 1) {
    const next = ids.get(previous);
    // [knowledge] Java's `HashMap` answers null here and goes on under a null key; a chain
    // breaks only where an `xml:id` is itself a repetition id another entry's chain overwrote.
    if (next === undefined)
      throw new MeicoError(
        `the repetition id chain for "${previous}" is missing its step ${String(step)}`,
      );
    previous = next;
  }
  ids.set(previous, repeated);
  return repeated;
}

/** The index of the first map of `dated` named `sequencingMap`; -1 for none. O(maps). */
function sequencingIndex(dated: MsmDatedRecord): number {
  return dated.maps.findIndex((map) => map.localName === 'sequencingMap');
}

/**
 * `dated` with every map but those named `sequencingMap` or `miscMap` and those holding no entry
 * played through `sequencingMap` ({@link expanded}), in order, and without its map at `removed`
 * (-1 for none).
 */
function expandedDated(
  dated: MsmDatedRecord,
  sequencingMap: MsmMapRecord,
  removed: number,
  ids: Map<string, string>,
  report: Report,
): MsmDatedRecord {
  const maps = filterMap(dated.maps, (map, index) => {
    if (index === removed) return null;
    if (
      map.entries.length === 0 ||
      map.localName === 'miscMap' ||
      map.localName === 'sequencingMap'
    )
      return map;
    return expanded(sequencingMap, map, ids, report) ?? map;
  });
  return { ...dated, maps };
}

/** What {@link resolveSequencingMaps} returns: the record played through, and the new ids. */
export interface ResolvedSequencing {
  readonly msm: MsmRecord;
  /** Per `xml:id` of an entry or of a repetition, the `xml:id` of its next repetition. */
  readonly repetitionIds: ReadonlyMap<string, string>;
}

/**
 * `msm` in literal, linear time: every map of the global environment played through its
 * `sequencingMap`, then every map of each part, in order, through the part's own, or the global
 * one where the part has none, each by {@link expanded}; maps named `sequencingMap` or `miscMap`
 * and maps holding no entry are kept as they are. Each environment's `sequencingMap` is removed.
 * A part whose own is empty keeps every map: it opts out of the global repeats. Of several maps
 * named `sequencingMap` in one environment, the first is the one.
 *
 * Postconditions: a new record, `msm` as it was. An entry's first copy keeps its ref and every
 * later one copies it (`copyOf`), so that written through the layout `msm` was read with, each
 * writes what the record does not model of the entry.
 * `report` receives a diagnostic per `<goto>` that describes no jump, per map played through it.
 * O(entries × jumps taken + gotos × maps × nodes of a `sequencingMap`).
 * @throws {MissingNodeError} `msm` has no global environment, or no `<dated>` in it, or a part
 *   has no `<dated>`, or an entry after the first one played in a map has no `date`.
 * @throws {MeicoError} a repetition's `xml:id` finds no chain to extend ({@link repeatedId}):
 *   an entry with an `xml:id` carries a `@repetitionCounter` above 0, or an `xml:id` that is
 *   itself a repetition id breaks the chain of another.
 */
export function resolveSequencingMaps(
  msm: MsmRecord,
  report: Report = discard,
): ResolvedSequencing {
  const ids = new Map<string, string>();
  if (msm.global === null) throw new MissingNodeError(`no child element 'global' found`);
  const globalDated = msm.global.dated;
  if (globalDated === null) throw new MissingNodeError(`no child element 'dated' found`);
  const globalIndex = sequencingIndex(globalDated);
  const globalSequencing = globalDated.maps[globalIndex] ?? null;
  const dated =
    globalSequencing === null
      ? globalDated
      : expandedDated(globalDated, globalSequencing, globalIndex, ids, report);
  const parts = msm.parts.map((part) => {
    if (part.dated === null) throw new MissingNodeError(`no child element 'dated' found`);
    const ownIndex = sequencingIndex(part.dated);
    const own = part.dated.maps[ownIndex] ?? null;
    if (own !== null)
      return { ...part, dated: expandedDated(part.dated, own, ownIndex, ids, report) };
    if (globalSequencing === null || globalSequencing.entries.length === 0) return part;
    return { ...part, dated: expandedDated(part.dated, globalSequencing, -1, ids, report) };
  });
  return { msm: { ...msm, global: { ...msm.global, dated }, parts }, repetitionIds: ids };
}
