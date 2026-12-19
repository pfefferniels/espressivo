import { Attribute, type Element } from '../../xml/XomTypes.js';
import { attribute, getAttributeValue, requireAttribute } from '../../xml/tree.js';
import type { GenericMap } from '../elements/maps/GenericMap.js';

/**
 * The table of performed notes: one plain, immutable row per entry of an MSM `<score>`, which the
 * pure render passes (`./velocity.ts`) map to new rows, and the one place a table is read from
 * the tree and written back to it.
 *
 * A row holds what the passes exchange as numbers, each with the text its attribute will carry,
 * so the write-back spells every value as the tree passes would have: a value copied from the
 * score keeps its spelling (`720.0`), a computed one is spelled by `String` (`63.5`), and the
 * default velocity is `100.0`.
 */

// [knowledge] Attribute order on a performed note is byte-visible and records which passes
// touched it: `Element.addAttribute` moves a re-added attribute to the end, `setValue` leaves it
// in place. The write-back reproduces the tree passes' order only because every field a row
// carries enters the element in a fixed slot after the seeded `date.perf`, `duration.perf`,
// `date.end.perf`, `modified` group, except a velocity the MSM brought, which is written through
// in place. A field a later pass can introduce from more than one stage, as `date.end.perf` is
// by rubato, ornamentation or tempo, needs the stage that introduced it recorded in its row.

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
 * Where a note's `velocity` attribute stands after the write-back.
 *
 * - `'msm'`: the attribute the score brought, written through in place.
 * - `'performance'`: given by a render pass, and so (re-)appended right after `modified`. A
 *   velocity the score brought moves there too once a pass replaces it.
 */
export type VelocityOrigin = 'msm' | 'performance';

/** A note's loudness, 0..127 in MIDI velocity units, and where its attribute stands. */
export interface Velocity extends Spelled {
  readonly origin: VelocityOrigin;
}

/**
 * One entry of a `<score>`, as the render passes see it.
 *
 * `element` is the entry this row performs and is held for identity alone: the passes neither
 * read it nor write it, and only {@link writePerformedNotes} and {@link writeVelocities} do.
 */
export interface PerformedNote {
  readonly element: Element;
  /** Whether the entry is a `<note>`; the dynamics passes give velocities to notes alone. */
  readonly isNote: boolean;
  /** `@date`, in ticks: the symbolic date the score is ordered and keyed by. */
  readonly date: number;
  /** `date.perf`, in ticks: the performed onset, seeded from `@date`. */
  readonly datePerf: Spelled;
  /** `duration.perf`, in ticks, seeded from `@duration`; null where the entry has none. */
  readonly durationPerf: Spelled | null;
  /** `date.end.perf`, in ticks, seeded from `@date.end`; null where the entry has none. */
  readonly dateEndPerf: Spelled | null;
  /** `velocity`, or null where neither the score nor a pass gave the entry one. */
  readonly velocity: Velocity | null;
  /**
   * `ornament.anchor.date`, in ticks: where the principal of a figure a global ornament
   * generated stands. Null on every other entry.
   */
  readonly anchorDate: number | null;
}

/**
 * The rows of one `<score>`, in the score's date order (the order of `GenericMap.getAllElements`),
 * one per entry and each holding a distinct element. The part render that reads a table owns it
 * until it writes it back; nothing else holds one.
 */
export type PerformedNotes = readonly PerformedNote[];

/**
 * Read `score` into a table, seeding the performance attributes as the render does: `date.perf`
 * from `@date`, `duration.perf` from `@duration` and `date.end.perf` from `@date.end`, each keeping
 * its spelling, and a `velocity` the score already carries as one of origin `'msm'`.
 *
 * Postcondition: one row per entry of `score`, in its order; the empty table for a null score.
 * Reads the tree and writes nothing. O(entries × attributes per entry).
 */
export function readPerformedNotes(score: GenericMap | null): PerformedNotes {
  if (score === null) return [];
  return score.getAllElements().map(({ key, value: element }): PerformedNote => {
    const isNote = element.getLocalName() === 'note';
    const velocity = attribute('velocity', element);
    const duration = attribute('duration', element);
    const dateEnd = attribute('date.end', element);
    const anchorDate = isNote ? attribute('ornament.anchor.date', element) : null;
    return {
      element,
      isNote,
      date: key,
      // `key` is `parseFloat` of this very attribute: `GenericMap` indexes no entry without one.
      datePerf: { value: key, text: getAttributeValue('date', element) },
      durationPerf: duration === null ? null : spelledAs(duration.getValue()),
      dateEndPerf: dateEnd === null ? null : spelledAs(dateEnd.getValue()),
      velocity: velocity === null ? null : { ...spelledAs(velocity.getValue()), origin: 'msm' },
      anchorDate: anchorDate === null ? null : parseFloat(anchorDate.getValue()),
    };
  });
}

/**
 * Write a table back onto its elements, once, as the seeding and the dynamics passes would have
 * written them on the tree: `date.perf`, `duration.perf` where the row has one, `date.end.perf`
 * where it has one and `modified=""`, each (re-)appended in that order, then the row's velocity
 * by its origin ({@link writeVelocities}).
 *
 * Precondition: `notes` was read from the score whose elements it holds, and nothing has written
 * those elements since. Postcondition: every element carries its row's values, spelled as the
 * row spells them. Writes the elements in place (RULE I1, boundary 3). O(rows × attributes).
 */
export function writePerformedNotes(notes: PerformedNotes): void {
  for (const note of notes) {
    const { element } = note;
    element.addAttribute(new Attribute('date.perf', note.datePerf.text));
    if (note.durationPerf !== null)
      element.addAttribute(new Attribute('duration.perf', note.durationPerf.text));
    if (note.dateEndPerf !== null)
      element.addAttribute(new Attribute('date.end.perf', note.dateEndPerf.text));
    element.addAttribute(new Attribute('modified', ''));
    writeVelocity(element, note.velocity);
  }
}

/**
 * Write each row's velocity, and nothing else, onto its element: one of origin `'performance'` is
 * (re-)appended, one of origin `'msm'` is written through the attribute it was read from.
 *
 * The tree adapters of the velocity passes write through this; a part render writes its table
 * with {@link writePerformedNotes}. Precondition as there. O(rows × attributes).
 */
export function writeVelocities(notes: PerformedNotes): void {
  for (const note of notes) writeVelocity(note.element, note.velocity);
}

function writeVelocity(element: Element, velocity: Velocity | null): void {
  if (velocity === null) return;
  if (velocity.origin === 'performance') {
    element.addAttribute(new Attribute('velocity', velocity.text));
    return;
  }
  // An `'msm'` velocity was read from this attribute, so it is there unless the precondition of
  // the write was broken.
  requireAttribute('velocity', element).setValue(velocity.text);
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
