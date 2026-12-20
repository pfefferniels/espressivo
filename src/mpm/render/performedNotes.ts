import { assertNever, elementAt, lowerBoundBy, upperBoundBy } from '../../prelude/index.js';
import { Attribute, type Element } from '../../xml/XomTypes.js';
import { attributeNames, attributes, getAttributeValue } from '../../xml/tree.js';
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

/** Each slot's index in {@link SLOTS}, for a slot named in the code. */
const SLOT_INDEX = Object.fromEntries(SLOTS.map((slot, i) => [slot, i])) as Readonly<
  Record<Slot, number>
>;

/**
 * Each slot's index in {@link SLOTS}, for a slot held in a variable: `SLOT_INDEX[slot]` would be a
 * keyed load whose key varies, the slowest property access V8 has.
 */
const SLOT_ORDINAL: ReadonlyMap<Slot, number> = new Map(SLOTS.map((slot, i) => [slot, i]));

function slotIndex(slot: Slot): number {
  const i = SLOT_ORDINAL.get(slot);
  if (i === undefined) throw new RangeError(`not a slot: ${slot}`);
  return i;
}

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
 * element carried when it was read, whose bit `carried` sets.
 */
export interface PerformedNote extends PerformedValues {
  readonly element: Element;
  /**
   * The slots the element carried when it was read, bit `i` for the `i`th slot of
   * {@link PerformedValues} in declaration order: the attributes the write-back writes in place or
   * removes rather than appends.
   */
  readonly carried: number;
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

type Draft = { -readonly [K in keyof PerformedNote]: PerformedNote[K] };

/** `order` with `slot` moved, or added, to its end, as `Element.addAttribute` moves it. */
function appendedTo(order: readonly Slot[], slot: Slot): readonly Slot[] {
  return [...order.filter((s) => s !== slot), slot];
}

/** `order` without `slot`, as `Element.removeAttribute` leaves the rest. */
function removedFrom(order: readonly Slot[], slot: Slot): readonly Slot[] {
  return order.filter((s) => s !== slot);
}

/** One edit of an append order {@link AppendOrders} has made: `to` is `from` after it. */
interface MadeOrder {
  readonly from: readonly Slot[];
  readonly slot: Slot;
  readonly to: readonly Slot[];
}

/**
 * The append orders one pass makes, each kept for reuse: the rows of a table share a handful of
 * orders, so the rows that append the same slot to the same order share the order that results.
 * Owned by the revisions of one {@link reviseAll}, and dropped with them.
 */
class AppendOrders {
  // Short lists rather than maps: a map keyed by an array hashes the array's identity in the
  // runtime on every lookup. Bounded, so a table whose rows each hold an order of their own costs
  // a copy a row rather than a scan of every order made before.
  private static readonly KEPT = 8;
  private readonly appends: MadeOrder[] = [];
  private readonly removals: MadeOrder[] = [];

  /** {@link appendedTo}, reusing an order made for the same order and slot. O(slots). */
  appended(order: readonly Slot[], slot: Slot): readonly Slot[] {
    return AppendOrders.made(this.appends, order, slot, appendedTo);
  }

  /** {@link removedFrom}, reusing an order made for the same order and slot. O(slots). */
  removed(order: readonly Slot[], slot: Slot): readonly Slot[] {
    return AppendOrders.made(this.removals, order, slot, removedFrom);
  }

  private static made(
    made: MadeOrder[],
    from: readonly Slot[],
    slot: Slot,
    make: (order: readonly Slot[], slot: Slot) => readonly Slot[],
  ): readonly Slot[] {
    const known = made.find((m) => m.from === from && m.slot === slot);
    if (known !== undefined) return known.to;
    const to = make(from, slot);
    if (made.length === AppendOrders.KEPT) made.shift();
    made.push({ from, slot, to });
    return to;
  }
}

/**
 * One pass's edits of one row, made as `Attribute.setValue`, `Element.addAttribute` and
 * `Element.removeAttribute` make them on the entry, on one private copy of the row that
 * {@link Revision.done} hands out: a pass that writes several slots of a row copies it once, and a
 * row it writes nothing to is handed back as it is.
 *
 * Invariant: no row this has handed out is written again, and no `appended` list is written at
 * all: an edit that changes one makes a new one, or takes the one an earlier row of the same
 * {@link reviseAll} made for the same edit.
 */
export class Revision {
  private draft: Draft | null = null;

  /** Precondition: `base` is a row nothing else edits through this revision. */
  constructor(
    private base: PerformedNote,
    private readonly orders: AppendOrders | null,
  ) {}

  /** The row with every edit so far. */
  get row(): PerformedNote {
    return this.draft ?? this.base;
  }

  /** `slot` written in place: the value changes and the attribute keeps its position. */
  set<S extends Slot>(slot: S, value: NonNullable<PerformedValues[S]>): this {
    writeSlot(this.edit(), slot, value);
    return this;
  }

  /** `slot` appended: the value changes and the attribute moves behind every other. */
  append<S extends Slot>(slot: S, value: NonNullable<PerformedValues[S]>): this {
    const draft = this.edit();
    writeSlot(draft, slot, value);
    draft.appended =
      this.orders === null
        ? appendedTo(draft.appended, slot)
        : this.orders.appended(draft.appended, slot);
    return this;
  }

  /** `slot` written in place where the row has it, appended where not. */
  setOrAppend<S extends Slot>(slot: S, value: NonNullable<PerformedValues[S]>): this {
    return slotValue(this.row, slot) === null ? this.append(slot, value) : this.set(slot, value);
  }

  /** `slot` removed, with its place among the appended slots. */
  remove(slot: Slot): this {
    const draft = this.edit();
    writeSlot(draft, slot, null);
    if (draft.appended.includes(slot))
      draft.appended =
        this.orders === null
          ? removedFrom(draft.appended, slot)
          : this.orders.removed(draft.appended, slot);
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
  return new Revision(note, null);
}

/**
 * A {@link Revision} of each row of `notes`, in order, for one pass over the table: the revisions
 * share the `appended` lists their edits make, so a pass that appends a slot to every row makes
 * one list per distinct list it started from rather than one a row. O(rows).
 */
export function reviseAll(notes: PerformedNotes): Revision[] {
  const orders = new AppendOrders();
  return notes.map((note) => new Revision(note, orders));
}

/** Every revision's row, as {@link Revision.done} hands it out. O(rows). */
export function doneAll(revisions: readonly Revision[]): PerformedNotes {
  return revisions.map((revision) => revision.done());
}

/**
 * The value of `slot` in `note`. A switch rather than `note[slot]`: a pass holds the slot in a
 * variable, and a keyed load whose key varies is the slowest property access V8 has.
 */
function slotValue(note: PerformedValues, slot: Slot): Spelled | string | null {
  switch (slot) {
    case 'datePerf':
      return note.datePerf;
    case 'durationPerf':
      return note.durationPerf;
    case 'dateEndPerf':
      return note.dateEndPerf;
    case 'modified':
      return note.modified;
    case 'velocity':
      return note.velocity;
    case 'articulationAbsoluteDelayMs':
      return note.articulationAbsoluteDelayMs;
    case 'articulationAbsoluteDurationMs':
      return note.articulationAbsoluteDurationMs;
    case 'articulationAbsoluteDurationChangeMs':
      return note.articulationAbsoluteDurationChangeMs;
    case 'detuneCents':
      return note.detuneCents;
    case 'detuneHz':
      return note.detuneHz;
    case 'millisecondsDate':
      return note.millisecondsDate;
    case 'millisecondsDateEnd':
      return note.millisecondsDateEnd;
    case 'tuningOffset':
      return note.tuningOffset;
    default:
      return assertNever(slot, 'slot');
  }
}

/** The attribute `slot` names, by the switch {@link slotValue} reads by. */
function slotAttribute(slot: Slot): string {
  switch (slot) {
    case 'datePerf':
      return SLOT_ATTRIBUTE.datePerf;
    case 'durationPerf':
      return SLOT_ATTRIBUTE.durationPerf;
    case 'dateEndPerf':
      return SLOT_ATTRIBUTE.dateEndPerf;
    case 'modified':
      return SLOT_ATTRIBUTE.modified;
    case 'velocity':
      return SLOT_ATTRIBUTE.velocity;
    case 'articulationAbsoluteDelayMs':
      return SLOT_ATTRIBUTE.articulationAbsoluteDelayMs;
    case 'articulationAbsoluteDurationMs':
      return SLOT_ATTRIBUTE.articulationAbsoluteDurationMs;
    case 'articulationAbsoluteDurationChangeMs':
      return SLOT_ATTRIBUTE.articulationAbsoluteDurationChangeMs;
    case 'detuneCents':
      return SLOT_ATTRIBUTE.detuneCents;
    case 'detuneHz':
      return SLOT_ATTRIBUTE.detuneHz;
    case 'millisecondsDate':
      return SLOT_ATTRIBUTE.millisecondsDate;
    case 'millisecondsDateEnd':
      return SLOT_ATTRIBUTE.millisecondsDateEnd;
    case 'tuningOffset':
      return SLOT_ATTRIBUTE.tuningOffset;
    default:
      return assertNever(slot, 'slot');
  }
}

/**
 * `draft` with `slot` set to `value`, by the switch {@link slotValue} reads by.
 *
 * Precondition: `value` is of `slot`'s type, a string for `modified` and a {@link Spelled} for
 * every other slot, or null; {@link Revision}'s signatures hold it to that.
 */
function writeSlot(draft: Draft, slot: Slot, value: Spelled | string | null): void {
  if (slot === 'modified') {
    draft.modified = value as string | null;
    return;
  }
  const spelled = value as Spelled | null;
  switch (slot) {
    case 'datePerf':
      draft.datePerf = spelled;
      return;
    case 'durationPerf':
      draft.durationPerf = spelled;
      return;
    case 'dateEndPerf':
      draft.dateEndPerf = spelled;
      return;
    case 'velocity':
      draft.velocity = spelled;
      return;
    case 'articulationAbsoluteDelayMs':
      draft.articulationAbsoluteDelayMs = spelled;
      return;
    case 'articulationAbsoluteDurationMs':
      draft.articulationAbsoluteDurationMs = spelled;
      return;
    case 'articulationAbsoluteDurationChangeMs':
      draft.articulationAbsoluteDurationChangeMs = spelled;
      return;
    case 'detuneCents':
      draft.detuneCents = spelled;
      return;
    case 'detuneHz':
      draft.detuneHz = spelled;
      return;
    case 'millisecondsDate':
      draft.millisecondsDate = spelled;
      return;
    case 'millisecondsDateEnd':
      draft.millisecondsDateEnd = spelled;
      return;
    case 'tuningOffset':
      draft.tuningOffset = spelled;
      return;
    default:
      assertNever(slot, 'slot');
  }
}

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
  return revise(note).set(slot, value).done();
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
  return revise(note).append(slot, value).done();
}

/**
 * `note` without `slot`, as `Element.removeAttribute` leaves an element.
 *
 * Postcondition: `note` with `slot` null and not in `appended`. O(fields + slots).
 */
export function withRemoved(note: PerformedNote, slot: Slot): PerformedNote {
  return revise(note).remove(slot).done();
}

/** The `appended` of every row as read: shared, as no edit writes an `appended` list in place. */
const NOTHING_APPENDED: readonly Slot[] = [];

/** The score's facts and the ornament markers a row is read from, after its slots. */
const FACT_NAMES = [
  'id',
  'date',
  'duration',
  'date.end',
  'midi.pitch',
  'ornament.anchor.date',
  'ornament.dynamics',
  'ornament.date.offset',
  'ornament.duration',
  'ornament.noteoff.shift',
  'ornament.milliseconds.date.offset',
  'ornament.milliseconds.fromend.offset',
  'ornament.milliseconds.duration',
] as const;

/** Every attribute a row is read from: the slots first, at their index in {@link SLOTS}. */
const READ = attributeNames([...SLOT_NAMES, ...FACT_NAMES]);

/** Where `READ` puts a fact. */
function at(name: (typeof FACT_NAMES)[number]): number {
  return SLOTS.length + FACT_NAMES.indexOf(name);
}

const ID = at('id');
const DATE = at('date');
const DURATION = at('duration');
const DATE_END = at('date.end');
const PITCH = at('midi.pitch');
const ANCHOR_DATE = at('ornament.anchor.date');
const MARKERS = {
  dynamics: at('ornament.dynamics'),
  dateOffset: at('ornament.date.offset'),
  duration: at('ornament.duration'),
  noteoffShift: at('ornament.noteoff.shift'),
  millisecondsDateOffset: at('ornament.milliseconds.date.offset'),
  millisecondsFromEndOffset: at('ornament.milliseconds.fromend.offset'),
  millisecondsDuration: at('ornament.milliseconds.duration'),
} as const;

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

type Found = readonly (Attribute | null)[];

function spelledOf(read: Found, i: number): Spelled | null {
  const a = read[i] ?? null;
  return a === null ? null : spelledAs(a.getValue());
}

function numberOf(read: Found, i: number): number | null {
  const a = read[i] ?? null;
  return a === null ? null : parseFloat(a.getValue());
}

function ornamentMarkersOf(read: Found): OrnamentMarkers {
  const none =
    read[MARKERS.dynamics] === null &&
    read[MARKERS.dateOffset] === null &&
    read[MARKERS.duration] === null &&
    read[MARKERS.noteoffShift] === null &&
    read[MARKERS.millisecondsDateOffset] === null &&
    read[MARKERS.millisecondsFromEndOffset] === null &&
    read[MARKERS.millisecondsDuration] === null;
  if (none) return NO_MARKERS;
  return {
    dynamics: numberOf(read, MARKERS.dynamics),
    dateOffset: numberOf(read, MARKERS.dateOffset),
    duration: spelledOf(read, MARKERS.duration),
    noteoffShift: read[MARKERS.noteoffShift] !== null,
    millisecondsDateOffset: numberOf(read, MARKERS.millisecondsDateOffset),
    millisecondsFromEndOffset: numberOf(read, MARKERS.millisecondsFromEndOffset),
    millisecondsDuration: numberOf(read, MARKERS.millisecondsDuration),
  };
}

/**
 * Read `element`, an entry of an MSM map dated `date`, into a row as it stands: each slot holds
 * the attribute the element carries, spelled as it carries it, and nothing is appended.
 *
 * Precondition: `date` is `parseFloat` of the element's `@date`, as a `GenericMap` keys it.
 * Reads the tree, in one scan of the element's attributes, and writes nothing. O(attributes).
 */
export function readPerformedNote(element: Element, date: number): PerformedNote {
  return rowOf(element, date, attributes(READ, element), false);
}

/** The bits of `carried` for the slots `read` found. O(slots). */
function carriedOf(read: Found): number {
  return SLOTS.reduce((bits, _, i) => (read[i] === null ? bits : bits | (1 << i)), 0);
}

/**
 * The row {@link readPerformedNote} reads from `element`, whose attributes `read` holds, and with
 * `seed`, that row as {@link seedPerformance} seeds it.
 */
function rowOf(element: Element, date: number, read: Found, seed: boolean): PerformedNote {
  const isNote = element.getLocalName() === 'note';
  const id = read[ID] ?? null;
  const dateAttribute = read[DATE] ?? null;
  // As `getAttributeValue` reads it: an element read outside a map may carry no `@date`.
  const dateText = dateAttribute === null ? '' : dateAttribute.getValue();
  const duration = spelledOf(read, DURATION);
  const dateEnd = spelledOf(read, DATE_END);
  const modified = read[SLOT_INDEX.modified] ?? null;
  return {
    element,
    carried: carriedOf(read),
    isNote,
    id: id === null ? null : id.getValue(),
    date,
    dateText,
    duration,
    dateEnd,
    pitch: numberOf(read, PITCH),
    anchorDate: isNote ? numberOf(read, ANCHOR_DATE) : null,
    ornament: isNote ? ornamentMarkersOf(read) : null,
    datePerf: seed ? spelledAs(dateText) : spelledOf(read, SLOT_INDEX.datePerf),
    durationPerf: seed && duration !== null ? duration : spelledOf(read, SLOT_INDEX.durationPerf),
    dateEndPerf: seed && dateEnd !== null ? dateEnd : spelledOf(read, SLOT_INDEX.dateEndPerf),
    modified: seed ? '' : modified === null ? null : modified.getValue(),
    velocity: spelledOf(read, SLOT_INDEX.velocity),
    articulationAbsoluteDelayMs: spelledOf(read, SLOT_INDEX.articulationAbsoluteDelayMs),
    articulationAbsoluteDurationMs: spelledOf(read, SLOT_INDEX.articulationAbsoluteDurationMs),
    articulationAbsoluteDurationChangeMs: spelledOf(
      read,
      SLOT_INDEX.articulationAbsoluteDurationChangeMs,
    ),
    detuneCents: spelledOf(read, SLOT_INDEX.detuneCents),
    detuneHz: spelledOf(read, SLOT_INDEX.detuneHz),
    millisecondsDate: spelledOf(read, SLOT_INDEX.millisecondsDate),
    millisecondsDateEnd: spelledOf(read, SLOT_INDEX.millisecondsDateEnd),
    tuningOffset: spelledOf(read, SLOT_INDEX.tuningOffset),
    appended: seed ? seededAppends(duration, dateEnd) : NOTHING_APPENDED,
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

/**
 * `seedPerformance(readPerformedNotes(map))`, read into one row an entry rather than two: the
 * table a render reads a map into before its first pass.
 *
 * Postcondition: equal to the composition, row for row. O(entries × attributes per entry).
 */
export function readSeededPerformedNotes(map: GenericMap | null): PerformedNotes {
  if (map === null) return [];
  return map
    .getAllElements()
    .map(({ key, value }) => rowOf(value, key, attributes(READ, value), true));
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
  return modifiedBy(revise(note), id).done();
}

/** {@link withModifiedBy} as an edit of `revision`, which it returns. O(list). */
export function modifiedBy(revision: Revision, id: string | null): Revision {
  if (id === null || id === '') return revision;
  const { modified } = revision.row;
  const ids = (modified ?? '')
    .trim()
    .split(/\s+/)
    .filter((s) => s !== '');
  if (ids.includes(id)) return revision;
  const text = [...ids, id].join(' ');
  return modified === null ? revision.append('modified', text) : revision.set('modified', text);
}

/**
 * Seed every row's performance attributes as the render does before its first pass: `date.perf`
 * from `@date`, `duration.perf` from `@duration` and `date.end.perf` from `@date.end`, each keeping
 * its spelling, then an empty `modified`, each appended in that order.
 *
 * Postcondition: the rows of `notes`, in order, with those slots replaced and appended. O(rows).
 */
export function seedPerformance(notes: PerformedNotes): PerformedNotes {
  return notes.map(seeded);
}

/**
 * The appends of {@link seedPerformance}, in their order, for a row with or without `@duration`
 * and `@date.end`; shared, as no edit writes a row's `appended` in place.
 */
const SEEDED: readonly (readonly Slot[])[] = [
  ['datePerf', 'modified'],
  ['datePerf', 'durationPerf', 'modified'],
  ['datePerf', 'dateEndPerf', 'modified'],
  ['datePerf', 'durationPerf', 'dateEndPerf', 'modified'],
];

/** The appends of {@link seedPerformance} for a row with `duration` and `dateEnd`. */
function seededAppends(duration: Spelled | null, dateEnd: Spelled | null): readonly Slot[] {
  return elementAt(SEEDED, (duration === null ? 0 : 1) + (dateEnd === null ? 0 : 2), 'seed');
}

/** One row seeded, in one copy written with every seeded slot at once. */
function seeded(note: PerformedNote): PerformedNote {
  const { duration, dateEnd } = note;
  const appends = seededAppends(duration, dateEnd);
  return {
    ...note,
    datePerf: spelledAs(note.dateText),
    durationPerf: duration === null ? note.durationPerf : duration,
    dateEndPerf: dateEnd === null ? note.dateEndPerf : dateEnd,
    modified: '',
    appended:
      note.appended.length === 0
        ? appends
        : [...note.appended.filter((slot) => !appends.includes(slot)), ...appends],
  };
}

/** The text `note`'s attribute for `slot` carries, null where it carries none. */
function slotText(note: PerformedNote, slot: Slot): string | null {
  const value = slotValue(note, slot);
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

/**
 * Write `note` onto `element`, the element it was read from or a copy of it: the slots it carried
 * that no pass appended in place, or removed, through the attributes themselves, then the appended
 * ones re-added in order.
 */
function writeOnto(element: Element, note: PerformedNote): void {
  const { appended } = note;
  // A slot the element did not carry is null unless appended (the invariant of `PerformedNote`),
  // so there is nothing to write in place or remove; a fresh score carries none of them.
  const kept =
    note.carried === 0
      ? 0
      : appended.reduce((bits, slot) => bits & ~(1 << slotIndex(slot)), note.carried);
  if (kept !== 0) {
    const read = attributes(READ, element);
    SLOTS.forEach((slot, i) => {
      const attribute = read[i] ?? null;
      if ((kept & (1 << i)) === 0 || attribute === null) return;
      const text = slotText(note, slot);
      if (text === null) element.removeAttribute(attribute);
      else if (attribute.getValue() !== text) attribute.setValue(text);
    });
  }
  for (const slot of appended) {
    const text = slotText(note, slot);
    if (text !== null) element.addAttribute(new Attribute(slotAttribute(slot), text));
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
