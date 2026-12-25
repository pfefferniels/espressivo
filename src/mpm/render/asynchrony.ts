import { elementAt, filterMap, withNext } from '../../prelude/index.js';
import type { MapRecord } from '../record/document.js';
import { readable } from '../../fields/read.js';
import { orderedEntriesOf } from '../record/view.js';
import {
  modifiedBy,
  doneAll,
  revise,
  type PerformedNotes,
  type Revision,
} from './performedNotes.js';

/**
 * Asynchrony over a table of performed notes: the millisecond dates of every entry shifted by the
 * offset in force at its symbolic date. Pure: rows in, rows out.
 *
 * RENDERING MATH. The walk is meico's `AsynchronyMap.renderAsynchronyToMap`: which span shifts
 * which date, and the two clamps, decide every millisecond date, so the loops keep its shape.
 */

/** One `<asynchrony>` as the render applies it, in force over `[startDate, endDate)`. */
export interface AsynchronySpan {
  /** `@date`, in ticks. */
  readonly startDate: number;
  /** The next `<asynchrony>`'s date, or `Number.MAX_VALUE` for the last. */
  readonly endDate: number;
  /** `xml:id`, recorded in the `modified` of every entry it shifts; null for none. */
  readonly id: string | null;
  /** `@milliseconds.offset`. */
  readonly offset: number;
}

/**
 * Shift every row's `milliseconds.date`, and, where the row's symbolic end falls inside the same
 * span, its `milliseconds.date.end`, by the offset of the span in force; record the span's id in
 * `modified` of each row it shifts.
 *
 * `spans` are a map's instructions in order, each ending where the next starts. A row dated in a
 * span has its onset shifted, floored at 0. A row with an `@duration` whose end `duration + date`
 * falls in a span has its end shifted and floored at one millisecond past the onset this span gave
 * it (0 if it gave none); it is then done, as is a row with no `@duration`. A row ending past the
 * span stays for the next.
 *
 * Postcondition: the rows of `notes`, in order, with only `millisecondsDate`,
 * `millisecondsDateEnd` and `modified` changed. O(spans × rows).
 */
export function asynchronyNotes(
  notes: PerformedNotes,
  spans: readonly AsynchronySpan[],
): PerformedNotes {
  // One revision a row: a row's onset and end may be shifted by different spans.
  const out = notes.map(revise);
  // the rows still in play; a done row fails both guards of every later span
  let open = out.map((_, row) => row);
  for (const span of spans) {
    const done = new Set<number>();
    for (const row of open) {
      const revision = elementAt(out, row, 'performed note');
      if (revision.row.date >= span.endDate) break;
      if (shiftBy(span, revision)) done.add(row);
    }
    if (done.size > 0) open = open.filter((row) => !done.has(row));
  }
  return doneAll(out);
}

/** Shift the row `revision` edits by `span`, and answer whether the row is finished with. */
function shiftBy(span: AsynchronySpan, revision: Revision): boolean {
  const note = revision.row;
  let startDateMs = 0.0;
  if (note.date >= span.startDate && note.millisecondsDate !== null) {
    startDateMs = Math.max(0.0, note.millisecondsDate + span.offset);
    modifiedBy(revision.set('millisecondsDate', startDateMs), span.id);
  }
  if (note.duration === null) return true;
  const end = note.duration + note.date;
  if (end >= span.endDate) return false;
  const { millisecondsDateEnd } = revision.row;
  if (end >= span.startDate && millisecondsDateEnd !== null) {
    const ms = millisecondsDateEnd + span.offset;
    modifiedBy(revision.set('millisecondsDateEnd', Math.max(ms, startDateMs + 1)), span.id);
  }
  return true;
}

/**
 * The spans of `map`: every `<asynchrony>` it performs, in force until the next one.
 * O(entries log entries).
 */
// [knowledge] meico reads an offset off every entry, a `<style>` among them, and shifts by the NaN
// it finds there, so a map with any other entry is one no reference output exists for.
export function readAsynchronySpans(map: MapRecord): readonly AsynchronySpan[] {
  const asynchronies = filterMap(orderedEntriesOf(map), ({ instruction, date }) => {
    const offset =
      instruction.kind === 'asynchrony' ? readable(instruction.millisecondsOffset) : null;
    return offset === null ? null : { startDate: date, id: instruction.id, offset };
  });
  return withNext(asynchronies).map(([asynchrony, next]) => ({
    ...asynchrony,
    endDate: next === null ? Number.MAX_VALUE : next.startDate,
  }));
}

/** `notes` shifted by `spans` ({@link asynchronyNotes}); no spans leave them alone. */
export function renderAsynchrony(
  notes: PerformedNotes,
  spans: readonly AsynchronySpan[],
): PerformedNotes {
  return spans.length === 0 ? notes : asynchronyNotes(notes, spans);
}
