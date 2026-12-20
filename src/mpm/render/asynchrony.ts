import { elementAt } from '../../prelude/index.js';
import {
  computed,
  modifiedBy,
  doneAll,
  reviseAll,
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

/** One entry of an `asynchronyMap` as the render applies it, in force over `[startDate, endDate)`. */
export interface AsynchronySpan {
  /** `@date`, in ticks. */
  readonly startDate: number;
  /** The next entry's date, or `Number.MAX_VALUE` for the last. */
  readonly endDate: number;
  /** `xml:id`, recorded in the `modified` of every entry it shifts; the empty string for none. */
  readonly id: string;
  /** `@milliseconds.offset`, by `parseFloat`; NaN where the entry has none. */
  readonly offset: number;
}

/**
 * Shift every row's `milliseconds.date`, and, where the row's symbolic end falls inside the same
 * span, its `milliseconds.date.end`, by the offset of the span in force; record the span's id in
 * `modified` of each row it shifts.
 *
 * `spans` are a map's entries in order, each ending where the next starts. A row dated in a span
 * has its onset shifted, floored at 0. A row with an `@duration` whose end `duration + date` falls
 * in a span has its end shifted and floored at one millisecond past the onset this span gave it
 * (0 if it gave none); it is then done, as is a row with no `@duration`. A row ending past the span
 * stays for the next.
 *
 * Postcondition: the rows of `notes`, in order, with only `millisecondsDate`,
 * `millisecondsDateEnd`, `modified` and `appended` changed. O(spans × rows).
 */
export function asynchronyNotes(
  notes: PerformedNotes,
  spans: readonly AsynchronySpan[],
): PerformedNotes {
  // One revision a row: a row's onset and end may be shifted by different spans.
  const out = reviseAll(notes);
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
    startDateMs = Math.max(0.0, note.millisecondsDate.value + span.offset);
    modifiedBy(revision.set('millisecondsDate', computed(startDateMs)), span.id);
  }
  if (note.duration === null) return true;
  const end = note.duration.value + note.date;
  if (end >= span.endDate) return false;
  const { millisecondsDateEnd } = revision.row;
  if (end >= span.startDate && millisecondsDateEnd !== null) {
    const ms = millisecondsDateEnd.value + span.offset;
    const clamped = computed(Math.max(ms, startDateMs + 1));
    modifiedBy(revision.set('millisecondsDateEnd', clamped), span.id);
  }
  return true;
}
