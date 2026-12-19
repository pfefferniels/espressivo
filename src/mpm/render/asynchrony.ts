import { elementAt } from '../../prelude/index.js';
import {
  computed,
  withModifiedBy,
  withValue,
  type PerformedNote,
  type PerformedNotes,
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
  const out = [...notes];
  // the rows still in play; a done row fails both guards of every later span
  let open = out.map((_, row) => row);
  for (const span of spans) {
    const done = new Set<number>();
    for (const row of open) {
      const note = elementAt(out, row, 'performed note');
      if (note.date >= span.endDate) break;
      const { shifted, finished } = shiftedBy(span, note);
      out[row] = shifted;
      if (finished) done.add(row);
    }
    if (done.size > 0) open = open.filter((row) => !done.has(row));
  }
  return out;
}

function shiftedBy(
  span: AsynchronySpan,
  note: PerformedNote,
): { readonly shifted: PerformedNote; readonly finished: boolean } {
  let shifted = note;
  let startDateMs = 0.0;
  if (note.date >= span.startDate && note.millisecondsDate !== null) {
    startDateMs = Math.max(0.0, note.millisecondsDate.value + span.offset);
    shifted = withModifiedBy(
      withValue(shifted, 'millisecondsDate', computed(startDateMs)),
      span.id,
    );
  }
  if (note.duration === null) return { shifted, finished: true };
  const end = note.duration.value + note.date;
  if (end >= span.endDate) return { shifted, finished: false };
  if (end >= span.startDate && shifted.millisecondsDateEnd !== null) {
    const ms = shifted.millisecondsDateEnd.value + span.offset;
    const clamped = computed(Math.max(ms, startDateMs + 1));
    shifted = withModifiedBy(withValue(shifted, 'millisecondsDateEnd', clamped), span.id);
  }
  return { shifted, finished: true };
}
