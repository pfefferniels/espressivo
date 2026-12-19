import { lowerBoundBy, upperBoundBy } from '../../prelude/index.js';
import { Attribute, type Element } from '../../xml/XomTypes.js';
import { attribute, getAttributeValue, requireAttribute } from '../../xml/tree.js';
import type { GenericMap } from '../elements/maps/GenericMap.js';

/**
 * The table of performed notes: one plain, immutable row per entry of an MSM map, which the pure
 * render passes (`./velocity.ts`) map to new rows, and the one place a table is read from the
 * tree and written back to it.
 *
 * A row holds what the passes exchange as numbers, each with the text its attribute will carry,
 * so the write-back spells every value as the tree passes would have: a value copied from the
 * score keeps its spelling (`720.0`), a computed one is spelled by `String` (`63.5`), and the
 * default velocity is `100.0`.
 */

// [knowledge] Attribute order on a performed note is byte-visible and records which pass first
// introduced an attribute: `Element.addAttribute` moves a re-added attribute to the end,
// `setValue` writes it in place. The order is a function of two things alone: the attributes the
// element carried when it was read, which keep their order, and the sequence of appends, each of
// which moves its attribute behind every other. A row records the second as `appended`, kept the
// way `addAttribute` keeps the element ({@link withAppended}), and the write-back replays it, so
// every pass that appends on the tree appends on the row and every pass that writes in place
// writes in place on the row. A per-field stamp of the stage that introduced it cannot stand in
// for this list: articulation re-adds its attributes in the order of the articulations a note
// collects, which no fixed stage order captures.

/**
 * A number a render pass read or computed, together with the exact text its attribute carries.
 *
 * Invariant: `parseFloat(text)` is `value`, `Object.is` equal. Passes compute on `value`; only the
 * write-back reads `text`.
 */
export interface Spelled {
  readonly value: number;
  readonly text: string;
}

/**
 * A number a pass computed, spelled as `String` spells it.
 *
 * `-0` becomes `0`, which is what `String` writes and `parseFloat` reads back, so the invariant of
 * {@link Spelled} holds for every input.
 */
export function computed(value: number): Spelled {
  return { value: Object.is(value, -0) ? 0 : value, text: String(value) };
}

/** A number as an attribute spells it: `text` verbatim, `value` parsed. */
export function spelledAs(text: string): Spelled {
  return { value: parseFloat(text), text };
}

/**
 * The attributes of an entry the render passes write, each null where the entry does not carry
 * it. The keys are the slots of {@link Slot}.
 */
export interface PerformedValues {
  /** `date.perf`, in ticks: the performed onset. */
  readonly datePerf: Spelled | null;
  /** `duration.perf`, in ticks. */
  readonly durationPerf: Spelled | null;
  /** `date.end.perf`, in ticks. */
  readonly dateEndPerf: Spelled | null;
  /** `modified`: the space-separated ids of the instructions that changed the entry. */
  readonly modified: string | null;
  /** `velocity`, 0..127 in MIDI velocity units. */
  readonly velocity: Spelled | null;
  /** `articulation.absoluteDelayMs`: an articulation's onset shift, parked until milliseconds exist. */
  readonly articulationAbsoluteDelayMs: Spelled | null;
  /** `articulation.absoluteDurationMs`: an articulation's duration, parked likewise. */
  readonly articulationAbsoluteDurationMs: Spelled | null;
  /** `articulation.absoluteDurationChangeMs`: an articulation's duration change, parked likewise. */
  readonly articulationAbsoluteDurationChangeMs: Spelled | null;
  /** `detuneCents`. */
  readonly detuneCents: Spelled | null;
  /** `detuneHz`. */
  readonly detuneHz: Spelled | null;
  /** `milliseconds.date`: the performed onset in milliseconds, from the tempo pass on. */
  readonly millisecondsDate: Spelled | null;
  /** `milliseconds.date.end`: the performed end in milliseconds, from the tempo pass on. */
  readonly millisecondsDateEnd: Spelled | null;
  /** `tuning.offset`: a tuning imprecision's detuning. */
  readonly tuningOffset: Spelled | null;
}

/** One attribute a render pass writes, named by its field of {@link PerformedValues}. */
export type Slot = keyof PerformedValues;

/**
 * Each slot's attribute name, and the order in which the write-back visits the slots no pass
 * appended. That order is not byte-visible: such a slot is written in place or removed.
 */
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

/**
 * The `ornament.*` markers ornamentation's first pass leaves on a note, for its tick-domain and
 * millisecond-domain passes to fold into the performance. No table pass writes them.
 */
export interface OrnamentMarkers {
  /** `ornament.dynamics`: added to the velocity. */
  readonly dynamics: number | null;
  /** `ornament.date.offset`, in ticks: added to `date.perf`. */
  readonly dateOffset: number | null;
  /** `ornament.duration`, in ticks: the performed duration outright, copied as spelled. */
  readonly duration: Spelled | null;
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
 * writes, the {@link PerformedValues} the passes write, and the order the passes appended them in.
 *
 * `element` is the entry this row performs and is held for identity alone: the passes neither
 * read it nor write it, and only {@link writePerformedNotes} does.
 *
 * Invariant: a slot that is not in `appended` and is not null holds the value of an attribute the
 * element carried when it was read.
 */
export interface PerformedNote extends PerformedValues {
  readonly element: Element;
  /** Whether the entry is a `<note>`; the dynamics passes give velocities to notes alone. */
  readonly isNote: boolean;
  /** `xml:id`, or null where the entry has none. */
  readonly id: string | null;
  /** `@date`, in ticks: the symbolic date the map is ordered and keyed by. */
  readonly date: number;
  /** `@date` as the entry spells it, which `date.perf` is seeded with. */
  readonly dateText: string;
  /** `@duration`, in ticks; null where the entry has none. */
  readonly duration: Spelled | null;
  /** `@date.end`, in ticks; null where the entry has none. */
  readonly dateEnd: Spelled | null;
  /** `@midi.pitch`, by `parseFloat`; null where the entry has none. */
  readonly pitch: number | null;
  /**
   * `ornament.anchor.date`, in ticks: where the principal of a figure a global ornament
   * generated stands. Null on every other entry.
   */
  readonly anchorDate: number | null;
  /** The note's ornament markers; null on every entry that is not a `<note>`. */
  readonly ornament: OrnamentMarkers | null;
  /**
   * The slots a pass appended, in the order of their last append; every other non-null slot is
   * where the element carried it. Holds each slot at most once.
   */
  readonly appended: readonly Slot[];
}

/**
 * The rows of one map, in its date order (the order of `GenericMap.getAllElements`), one per entry
 * and each holding a distinct element. The render that reads a table owns it until it writes it
 * back; nothing else holds one.
 */
export type PerformedNotes = readonly PerformedNote[];

/**
 * `note` with `slot` written in place, as `Attribute.setValue` writes: the value changes and the
 * attribute keeps its position.
 *
 * Precondition: `note[slot]` and `value` are not null, as `setValue` needs an attribute to write.
 * Postcondition: `note` with `slot` replaced. O(fields).
 */
export function withValue<S extends Slot>(
  note: PerformedNote,
  slot: S,
  value: NonNullable<PerformedValues[S]>,
): PerformedNote {
  return { ...note, [slot]: value };
}

/**
 * `note` with `slot` appended, as `Element.addAttribute` appends: the value changes and the
 * attribute moves behind every other, whether or not the element carried it before.
 *
 * Postcondition: `note` with `slot` replaced and last in `appended`. O(fields + slots).
 */
export function withAppended<S extends Slot>(
  note: PerformedNote,
  slot: S,
  value: NonNullable<PerformedValues[S]>,
): PerformedNote {
  return { ...note, [slot]: value, appended: [...note.appended.filter((s) => s !== slot), slot] };
}

/**
 * `note` without `slot`, as `Element.removeAttribute` leaves an element.
 *
 * Postcondition: `note` with `slot` null and not in `appended`. O(fields + slots).
 */
export function withRemoved(note: PerformedNote, slot: Slot): PerformedNote {
  return { ...note, [slot]: null, appended: note.appended.filter((s) => s !== slot) };
}

function spelledAttribute(name: string, element: Element): Spelled | null {
  const a = attribute(name, element);
  return a === null ? null : spelledAs(a.getValue());
}

function numberAttribute(name: string, element: Element): number | null {
  const a = attribute(name, element);
  return a === null ? null : parseFloat(a.getValue());
}

function readOrnamentMarkers(note: Element): OrnamentMarkers {
  return {
    dynamics: numberAttribute('ornament.dynamics', note),
    dateOffset: numberAttribute('ornament.date.offset', note),
    duration: spelledAttribute('ornament.duration', note),
    noteoffShift: attribute('ornament.noteoff.shift', note) !== null,
    millisecondsDateOffset: numberAttribute('ornament.milliseconds.date.offset', note),
    millisecondsFromEndOffset: numberAttribute('ornament.milliseconds.fromend.offset', note),
    millisecondsDuration: numberAttribute('ornament.milliseconds.duration', note),
  };
}

/**
 * Read `element`, an entry of an MSM map dated `date`, into a row as it stands: each slot holds
 * the attribute the element carries, spelled as it carries it, and nothing is appended.
 *
 * Precondition: `date` is `parseFloat` of the element's `@date`, as a `GenericMap` keys it.
 * Reads the tree and writes nothing. O(slots × attributes).
 */
export function readPerformedNote(element: Element, date: number): PerformedNote {
  const isNote = element.getLocalName() === 'note';
  const id = attribute('id', element);
  const anchorDate = isNote ? numberAttribute('ornament.anchor.date', element) : null;
  const modified = attribute(SLOT_ATTRIBUTE.modified, element);
  const spelled = (slot: Exclude<Slot, 'modified'>): Spelled | null =>
    spelledAttribute(SLOT_ATTRIBUTE[slot], element);
  return {
    element,
    isNote,
    id: id === null ? null : id.getValue(),
    date,
    dateText: getAttributeValue('date', element),
    duration: spelledAttribute('duration', element),
    dateEnd: spelledAttribute('date.end', element),
    pitch: numberAttribute('midi.pitch', element),
    anchorDate,
    ornament: isNote ? readOrnamentMarkers(element) : null,
    datePerf: spelled('datePerf'),
    durationPerf: spelled('durationPerf'),
    dateEndPerf: spelled('dateEndPerf'),
    modified: modified === null ? null : modified.getValue(),
    velocity: spelled('velocity'),
    articulationAbsoluteDelayMs: spelled('articulationAbsoluteDelayMs'),
    articulationAbsoluteDurationMs: spelled('articulationAbsoluteDurationMs'),
    articulationAbsoluteDurationChangeMs: spelled('articulationAbsoluteDurationChangeMs'),
    detuneCents: spelled('detuneCents'),
    detuneHz: spelled('detuneHz'),
    millisecondsDate: spelled('millisecondsDate'),
    millisecondsDateEnd: spelled('millisecondsDateEnd'),
    tuningOffset: spelled('tuningOffset'),
    appended: [],
  };
}

/**
 * Read every entry of `map` into a row, as {@link readPerformedNote} reads one.
 *
 * Postcondition: one row per entry of `map`, in its order; the empty table for a null map. Reads
 * the tree and writes nothing. O(entries × slots × attributes per entry).
 */
export function readPerformedNotes(map: GenericMap | null): PerformedNotes {
  if (map === null) return [];
  // `key` is `parseFloat` of `@date`: `GenericMap` indexes no entry without one.
  return map.getAllElements().map(({ key, value }) => readPerformedNote(value, key));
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
 * spaces, written in place, or appended where the entry has no `modified`. O(list).
 */
export function withModifiedBy(note: PerformedNote, id: string | null): PerformedNote {
  if (id === null || id === '') return note;
  const ids = (note.modified ?? '')
    .trim()
    .split(/\s+/)
    .filter((s) => s !== '');
  if (ids.includes(id)) return note;
  const text = [...ids, id].join(' ');
  return note.modified === null
    ? withAppended(note, 'modified', text)
    : withValue(note, 'modified', text);
}

/**
 * Seed every row's performance attributes as the render does before its first pass: `date.perf`
 * from `@date`, `duration.perf` from `@duration` and `date.end.perf` from `@date.end`, each keeping
 * its spelling, then an empty `modified`, each appended in that order.
 *
 * Postcondition: the rows of `notes`, in order, with those slots replaced and appended. O(rows).
 */
export function seedPerformance(notes: PerformedNotes): PerformedNotes {
  return notes.map((note) => {
    let seeded = withAppended(note, 'datePerf', spelledAs(note.dateText));
    if (note.duration !== null) seeded = withAppended(seeded, 'durationPerf', note.duration);
    if (note.dateEnd !== null) seeded = withAppended(seeded, 'dateEndPerf', note.dateEnd);
    return withAppended(seeded, 'modified', '');
  });
}

function slotText(note: PerformedNote, slot: Slot): string | null {
  const value = note[slot];
  return value === null || typeof value === 'string' ? value : value.text;
}

/**
 * Write a table back onto its elements, once, as the tree passes would have written them: a slot
 * no pass appended is written in place where it has a value and removed where it has none, then
 * every appended slot is (re-)appended in the row's order. Attributes the table does not hold are
 * left alone.
 *
 * Precondition: `notes` was read from the elements it holds, and nothing has written those
 * elements since. Postcondition: every element carries its row's slots, spelled as the row spells
 * them, in the order the tree passes would have left. Writes the elements in place (RULE I1,
 * boundary 3). O(rows × slots × attributes).
 */
export function writePerformedNotes(notes: PerformedNotes): void {
  for (const note of notes) writeOnto(note.element, note);
}

/**
 * The XML of `note`'s element as {@link writePerformedNotes} would leave it, for a diagnostic that
 * quotes the entry mid-render. Writes a copy, never the element. O(slots × attributes).
 */
export function performedXml(note: PerformedNote): string {
  const copy = note.element.copy();
  writeOnto(copy, note);
  return copy.toXML();
}

function writeOnto(element: Element, note: PerformedNote): void {
  const { appended } = note;
  for (const slot of SLOTS) {
    if (appended.includes(slot)) continue;
    const text = slotText(note, slot);
    const name = SLOT_ATTRIBUTE[slot];
    if (text === null) {
      const stale = attribute(name, element);
      if (stale !== null) element.removeAttribute(stale);
      continue;
    }
    // Not appended, so read from this attribute (the invariant of `PerformedNote`).
    const kept = requireAttribute(name, element);
    if (kept.getValue() !== text) kept.setValue(text);
  }
  for (const slot of appended) {
    const text = slotText(note, slot);
    if (text !== null) element.addAttribute(new Attribute(SLOT_ATTRIBUTE[slot], text));
  }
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
