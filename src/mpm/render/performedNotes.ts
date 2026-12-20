import { elementAt, lowerBoundBy, upperBoundBy } from '../../prelude/index.js';
import { Attribute, type Element } from '../../xml/XomTypes.js';
import { attributeNames, attributes, getAttributeValue } from '../../xml/tree.js';
import { parsedNumber } from '../../fields/read.js';
import type { MsmEntryRecord } from '../../msm/record/document.js';
import { entryText, readMsmEntry } from '../../msm/record/xml.js';
import type { GenericMap } from '../elements/maps/GenericMap.js';

/**
 * The table of performed notes: one plain, immutable row per entry of an MSM map, which the pure
 * render passes (`./velocity.ts`) map to new rows, and the one place a table is read from the
 * MSM and written back to it. A row holds the entry record it was read from and numbers; the
 * write-back writes each number as `String` spells it.
 */

/**
 * The attributes of an entry the render passes write, each null where the entry does not carry
 * it. The keys are the slots of {@link Slot}.
 */
export interface PerformedValues {
  /** `date.perf`, in ticks: the performed onset. */
  readonly datePerf: number | null;
  /** `duration.perf`, in ticks. */
  readonly durationPerf: number | null;
  /** `date.end.perf`, in ticks. */
  readonly dateEndPerf: number | null;
  /** `modified`: the space-separated ids of the instructions that changed the entry. */
  readonly modified: string | null;
  /** `velocity`, 0..127 in MIDI velocity units. */
  readonly velocity: number | null;
  /** `articulation.absoluteDelayMs`: an articulation's onset shift, parked until milliseconds exist. */
  readonly articulationAbsoluteDelayMs: number | null;
  /** `articulation.absoluteDurationMs`: an articulation's duration, parked likewise. */
  readonly articulationAbsoluteDurationMs: number | null;
  /** `articulation.absoluteDurationChangeMs`: an articulation's duration change, parked likewise. */
  readonly articulationAbsoluteDurationChangeMs: number | null;
  /** `detuneCents`. */
  readonly detuneCents: number | null;
  /** `detuneHz`. */
  readonly detuneHz: number | null;
  /** `milliseconds.date`: the performed onset in milliseconds, from the tempo pass on. */
  readonly millisecondsDate: number | null;
  /** `milliseconds.date.end`: the performed end in milliseconds, from the tempo pass on. */
  readonly millisecondsDateEnd: number | null;
  /** `tuning.offset`: a tuning imprecision's detuning. */
  readonly tuningOffset: number | null;
}

/** One attribute a render pass writes, named by its field of {@link PerformedValues}. */
export type Slot = keyof PerformedValues;

/** Each slot's attribute name. */
const SLOT_ATTRIBUTE: Readonly<Record<Slot, string>> = {
  datePerf: 'date.perf',
  durationPerf: 'duration.perf',
  dateEndPerf: 'date.end.perf',
  modified: 'modified',
  velocity: 'velocity',
  articulationAbsoluteDelayMs: 'articulation.absoluteDelayMs',
  articulationAbsoluteDurationMs: 'articulation.absoluteDurationMs',
  articulationAbsoluteDurationChangeMs: 'articulation.absoluteDurationChangeMs',
  detuneCents: 'detuneCents',
  detuneHz: 'detuneHz',
  millisecondsDate: 'milliseconds.date',
  millisecondsDateEnd: 'milliseconds.date.end',
  tuningOffset: 'tuning.offset',
};

const SLOTS = Object.keys(SLOT_ATTRIBUTE) as readonly Slot[];

/** Each slot's attribute name, at its index in {@link SLOTS}. */
const SLOT_NAMES: readonly string[] = SLOTS.map((slot) => SLOT_ATTRIBUTE[slot]);

/**
 * The `ornament.*` markers ornamentation's first pass leaves on a note, for its tick-domain and
 * millisecond-domain passes to fold into the performance. No table pass writes them.
 */
export interface OrnamentMarkers {
  /** `ornament.dynamics`: added to the velocity. */
  readonly dynamics: number | null;
  /** `ornament.date.offset`, in ticks: added to `date.perf`. */
  readonly dateOffset: number | null;
  /** `ornament.duration`, in ticks: the performed duration outright. */
  readonly duration: number | null;
  /** Whether the note carries `ornament.noteoff.shift`, which is written only when true. */
  readonly noteoffShift: boolean;
  /** `ornament.milliseconds.date.offset`: added to `milliseconds.date`. */
  readonly millisecondsDateOffset: number | null;
  /** `ornament.milliseconds.fromend.offset`: the onset, from `milliseconds.date.end`. */
  readonly millisecondsFromEndOffset: number | null;
  /** `ornament.milliseconds.duration`: the performed duration in milliseconds outright. */
  readonly millisecondsDuration: number | null;
}

/**
 * One entry of an MSM map, as the render passes see it: what the score says, which no pass
 * writes, and the {@link PerformedValues} the passes write.
 *
 * `entry` is the record this row performs, as the table read it: the passes read none of its
 * fields but through the row's own, and a row's identity within its table is its entry's.
 */
export interface PerformedNote extends PerformedValues {
  readonly entry: MsmEntryRecord;
  /** Whether the entry is a `<note>`; the dynamics passes give velocities to notes alone. */
  readonly isNote: boolean;
  /** `@id`, else `xml:id`, as `Helper.getAttribute` finds `id`; null where the entry has neither. */
  readonly id: string | null;
  /** `@date`, in ticks: the symbolic date the map is ordered and keyed by. */
  readonly date: number;
  /** `@duration`, in ticks; null where the entry has none. */
  readonly duration: number | null;
  /** `@date.end`, in ticks; null where the entry has none. */
  readonly dateEnd: number | null;
  /** `@midi.pitch`, by `parseFloat`; null where the entry has none. */
  readonly pitch: number | null;
  /**
   * `ornament.anchor.date`, in ticks: where the principal of a figure a global ornament
   * generated stands. Null on every other entry.
   */
  readonly anchorDate: number | null;
  /** The note's ornament markers; null on every entry that is not a `<note>`. */
  readonly ornament: OrnamentMarkers | null;
}

/**
 * The rows of one map, in its date order (the order of `GenericMap.getAllElements`), one per entry
 * and each holding a distinct entry record. The render that reads a table owns it until it writes
 * it back; nothing else holds one.
 */
export type PerformedNotes = readonly PerformedNote[];

type Draft = { -readonly [K in keyof PerformedNote]: PerformedNote[K] };

/** The slots of a {@link Draft}, which a revision writes. */
type DraftValues = { -readonly [K in Slot]: PerformedValues[K] };

/**
 * One pass's edits of one row, on one private copy of the row that {@link Revision.done} hands
 * out: a pass that writes several slots of a row copies it once, and a row it writes nothing to
 * is handed back as it is.
 *
 * Invariant: no row this has handed out is written again.
 */
export class Revision {
  private draft: Draft | null = null;

  /** Precondition: `base` is a row nothing else edits through this revision. */
  constructor(private base: PerformedNote) {}

  /** The row with every edit so far. */
  get row(): PerformedNote {
    return this.draft ?? this.base;
  }

  /** `slot` written: the row carries `value` there from now on. */
  set<S extends Slot>(slot: S, value: NonNullable<PerformedValues[S]>): this {
    const draft: DraftValues = this.edit();
    draft[slot] = value;
    return this;
  }

  /** `slot` removed: the row carries nothing there from now on. */
  remove(slot: Slot): this {
    this.edit()[slot] = null;
    return this;
  }

  /**
   * The row with every edit so far, which nothing writes again: a later edit through this
   * revision copies it first. O(1).
   */
  done(): PerformedNote {
    const row = this.row;
    this.base = row;
    this.draft = null;
    return row;
  }

  private edit(): Draft {
    this.draft ??= { ...this.base };
    return this.draft;
  }
}

/** A {@link Revision} of `note`, which copies it at its first edit. O(1). */
export function revise(note: PerformedNote): Revision {
  return new Revision(note);
}

/** Every revision's row, as {@link Revision.done} hands it out. O(rows). */
export function doneAll(revisions: readonly Revision[]): PerformedNotes {
  return revisions.map((revision) => revision.done());
}

/** The slots, at their index in {@link SLOTS}: what the write-back finds on an element. */
const WRITTEN = attributeNames(SLOT_NAMES);

/** The markers of a note that carries none, shared: the common case reads into no new object. */
const NO_MARKERS: OrnamentMarkers = {
  dynamics: null,
  dateOffset: null,
  duration: null,
  noteoffShift: false,
  millisecondsDateOffset: null,
  millisecondsFromEndOffset: null,
  millisecondsDuration: null,
};

function ornamentMarkersOf(entry: MsmEntryRecord): OrnamentMarkers {
  const none =
    entry.ornamentDynamics === null &&
    entry.ornamentDateOffset === null &&
    entry.ornamentDuration === null &&
    entry.ornamentNoteoffShift === null &&
    entry.ornamentMillisecondsDateOffset === null &&
    entry.ornamentMillisecondsFromendOffset === null &&
    entry.ornamentMillisecondsDuration === null;
  if (none) return NO_MARKERS;
  return {
    dynamics: parsedNumber(entry.ornamentDynamics),
    dateOffset: parsedNumber(entry.ornamentDateOffset),
    duration: parsedNumber(entry.ornamentDuration),
    noteoffShift: entry.ornamentNoteoffShift !== null,
    millisecondsDateOffset: parsedNumber(entry.ornamentMillisecondsDateOffset),
    millisecondsFromEndOffset: parsedNumber(entry.ornamentMillisecondsFromendOffset),
    millisecondsDuration: parsedNumber(entry.ornamentMillisecondsDuration),
  };
}

/**
 * `entry`, an entry of an MSM map dated `date`, as a row: each slot holds the field the entry
 * carries, by `parseFloat`.
 *
 * Precondition: `date` is the date the map is ordered by at the entry: `parseFloat` of its
 * `@date`. O(1).
 */
export function performedNoteOf(entry: MsmEntryRecord, date: number): PerformedNote {
  return rowOf(entry, date, false);
}

/**
 * Read `element`, an entry of an MSM map dated `date`, into a row as it stands
 * ({@link performedNoteOf} of its record, `readMsmEntry`).
 *
 * Precondition: `date` is `parseFloat` of the element's `@date`, as a `GenericMap` keys it.
 * Reads the tree and writes nothing. O(attributes).
 */
export function readPerformedNote(element: Element, date: number): PerformedNote {
  return rowOf(readMsmEntry(element), date, false);
}

/**
 * The row {@link performedNoteOf} makes of `entry`, and with `seed`, that row as
 * {@link seedPerformance} seeds it.
 */
function rowOf(entry: MsmEntryRecord, date: number, seed: boolean): PerformedNote {
  const isNote = entry.localName === 'note';
  const duration = parsedNumber(entry.duration);
  const dateEnd = parsedNumber(entry.dateEnd);
  return {
    entry,
    isNote,
    id: entry.id ?? entry.xmlId,
    date,
    duration,
    dateEnd,
    pitch: parsedNumber(entry.midiPitch),
    anchorDate: isNote ? parsedNumber(entry.ornamentAnchorDate) : null,
    ornament: isNote ? ornamentMarkersOf(entry) : null,
    datePerf: seed ? date : parsedNumber(entry.datePerf),
    durationPerf: seed && duration !== null ? duration : parsedNumber(entry.durationPerf),
    dateEndPerf: seed && dateEnd !== null ? dateEnd : parsedNumber(entry.dateEndPerf),
    modified: seed ? '' : entry.modified,
    velocity: parsedNumber(entry.velocity),
    articulationAbsoluteDelayMs: parsedNumber(entry.articulationAbsoluteDelayMs),
    articulationAbsoluteDurationMs: parsedNumber(entry.articulationAbsoluteDurationMs),
    articulationAbsoluteDurationChangeMs: parsedNumber(entry.articulationAbsoluteDurationChangeMs),
    detuneCents: parsedNumber(entry.detuneCents),
    detuneHz: parsedNumber(entry.detuneHz),
    millisecondsDate: parsedNumber(entry.millisecondsDate),
    millisecondsDateEnd: parsedNumber(entry.millisecondsDateEnd),
    tuningOffset: parsedNumber(entry.tuningOffset),
  };
}

/**
 * Read every entry of `map` into a row, as {@link readPerformedNote} reads one.
 *
 * Postcondition: one row per entry of `map`, in its order; the empty table for a null map. Reads
 * the tree and writes nothing. O(entries × attributes per entry).
 */
export function readPerformedNotes(map: GenericMap | null): PerformedNotes {
  if (map === null) return [];
  // `key` is `parseFloat` of `@date`: `GenericMap` indexes no entry without one.
  return map.getAllElements().map(({ key, value }) => readPerformedNote(value, key));
}

/**
 * `seedPerformance(readPerformedNotes(map))`, read into one row an entry rather than two: the
 * table a render reads a map into before its first pass.
 *
 * Postcondition: equal to the composition, row for row. O(entries × attributes per entry).
 */
export function readSeededPerformedNotes(map: GenericMap | null): PerformedNotes {
  if (map === null) return [];
  return map.getAllElements().map(({ key, value }) => rowOf(readMsmEntry(value), key, true));
}

function rowDate(note: PerformedNote): number {
  return note.date;
}

/**
 * The rows dated exactly `date`, plus, when there is none, the first row after it: the rows
 * `GenericMap.getAllElementsAt` answers for the map the table was read from.
 *
 * Precondition: `notes` is in a map's date order. O(log rows + answer).
 */
export function rowsAt(notes: PerformedNotes, date: number): PerformedNotes {
  const start = lowerBoundBy(notes, rowDate, date);
  if (start === notes.length) return [];
  const end = upperBoundBy(notes, rowDate, date);
  return notes.slice(start, Math.max(end, start + 1));
}

/**
 * Each `xml:id` of the table with the first row that carries it, as `GenericMap.firstEntriesById`
 * answers for the map the table was read from. O(rows).
 */
export function firstRowsById(notes: PerformedNotes): ReadonlyMap<string, PerformedNote> {
  const byId = new Map<string, PerformedNote>();
  for (const note of notes) if (note.id !== null && !byId.has(note.id)) byId.set(note.id, note);
  return byId;
}

/**
 * `note` with `id` added to its `modified` list, as `addToListAttribute` adds it: nothing where
 * `id` is null or empty or the list holds it already, otherwise the list re-joined by single
 * spaces. O(list).
 */
export function withModifiedBy(note: PerformedNote, id: string | null): PerformedNote {
  return modifiedBy(revise(note), id).done();
}

/** {@link withModifiedBy} as an edit of `revision`, which it returns. O(list). */
export function modifiedBy(revision: Revision, id: string | null): Revision {
  if (id === null || id === '') return revision;
  const ids = (revision.row.modified ?? '')
    .trim()
    .split(/\s+/)
    .filter((s) => s !== '');
  if (ids.includes(id)) return revision;
  return revision.set('modified', [...ids, id].join(' '));
}

/**
 * Seed every row's performance attributes as the render does before its first pass: `date.perf`
 * from `@date`, `duration.perf` from `@duration` and `date.end.perf` from `@date.end` where the
 * row has them, and an empty `modified`.
 *
 * Postcondition: the rows of `notes`, in order, with those slots replaced. O(rows).
 */
export function seedPerformance(notes: PerformedNotes): PerformedNotes {
  return notes.map((note) => ({
    ...note,
    datePerf: note.date,
    durationPerf: note.duration ?? note.durationPerf,
    dateEndPerf: note.dateEnd ?? note.dateEndPerf,
    modified: '',
  }));
}

/**
 * Write a table back onto the elements of the map it was read from, once: every slot with a
 * value is written, and every slot without one is removed. A number is written as `String`
 * spells it. Attributes the table does not hold are left alone.
 *
 * Precondition: `notes` was read from `map` ({@link readPerformedNotes}), and `map` has not
 * changed since: row and element pair by position. Postcondition: every element carries exactly
 * its row's slots. Writes the elements in place (RULE I1, boundary 3).
 * O(rows × slots × attributes).
 */
export function writePerformedNotes(map: GenericMap | null, notes: PerformedNotes): void {
  if (map === null) return;
  const elements = map.getAllElements();
  notes.forEach((note, i) => {
    writePerformedNote(elementAt(elements, i, 'the entry a row was read from').value, note);
  });
}

/**
 * Write `note`'s slots onto `element`, as {@link writePerformedNotes} writes a row.
 * Precondition: `note` was read from `element` ({@link readPerformedNote}).
 * O(slots × attributes).
 */
export function writePerformedNote(element: Element, note: PerformedNote): void {
  const carried = attributes(WRITTEN, element);
  SLOTS.forEach((slot, i) => {
    const attribute = carried[i] ?? null;
    const value = note[slot];
    if (value === null) {
      if (attribute !== null) element.removeAttribute(attribute);
    } else if (attribute === null) {
      element.addAttribute(new Attribute(SLOT_ATTRIBUTE[slot], String(value)));
    } else {
      attribute.setValue(String(value));
    }
  });
}

/**
 * `note`'s entry with its slots as the row holds them: the record a write-back leaves for the
 * row. O(fields).
 */
export function performedEntry(note: PerformedNote): MsmEntryRecord {
  return {
    ...note.entry,
    datePerf: note.datePerf,
    durationPerf: note.durationPerf,
    dateEndPerf: note.dateEndPerf,
    modified: note.modified,
    velocity: note.velocity,
    articulationAbsoluteDelayMs: note.articulationAbsoluteDelayMs,
    articulationAbsoluteDurationMs: note.articulationAbsoluteDurationMs,
    articulationAbsoluteDurationChangeMs: note.articulationAbsoluteDurationChangeMs,
    detuneCents: note.detuneCents,
    detuneHz: note.detuneHz,
    millisecondsDate: note.millisecondsDate,
    millisecondsDateEnd: note.millisecondsDateEnd,
    tuningOffset: note.tuningOffset,
  };
}

/**
 * The text of `note`'s entry as a diagnostic quotes it mid-render: `entryText` of
 * {@link performedEntry}, its fields as the row holds them. O(fields).
 */
export function performedXml(note: PerformedNote): string {
  return entryText(performedEntry(note));
}

/** One `<timeSignature>` of an MSM `timeSignatureMap`, as metrical accentuation counts beats. */
export interface TimeSignature {
  /** `@date`, in ticks. */
  readonly date: number;
  /** `@numerator`, by `parseFloat`; NaN where absent. */
  readonly numerator: number;
  /** `@denominator`, by `parseInt`; NaN where absent. */
  readonly denominator: number;
}

/**
 * Every entry of an MSM `timeSignatureMap`, in its date order; the empty list for a null map.
 * Read as metrical accentuation reads them: the entry's key as its date, whatever its local name.
 * O(entries × attributes per entry).
 */
export function readTimeSignatures(map: GenericMap | null): readonly TimeSignature[] {
  if (map === null) return [];
  return map.getAllElements().map(({ key, value }) => ({
    date: key,
    numerator: parseFloat(getAttributeValue('numerator', value)),
    denominator: parseInt(getAttributeValue('denominator', value)),
  }));
}
