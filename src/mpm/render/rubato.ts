import { elementAt } from '../../prelude/index.js';
import { rubatoAt, type Rubato } from '../elements/maps/data/rubato.js';
import { computed, doneAll, reviseAll, type PerformedNotes } from './performedNotes.js';

/**
 * Rubato over a table of performed notes: the performed dates of every entry under a rubato
 * instruction, warped. Pure: rows in, rows out.
 *
 * RENDERING MATH. The walk is meico's `RubatoMap.renderRubatoToMap`, cursor for cursor: which
 * rows the cursor passes, where it stops, and which instruction a pending end date is warped by
 * decide every date, so the loops keep the reference's shape.
 */

/** An end date waiting for the instruction that warps it: the row's index and the date. */
interface PendingEnd {
  readonly row: number;
  readonly endDate: number;
}

/**
 * Warp `date.perf` and `date.end.perf` of every row under one of `rubatos`.
 *
 * `rubatos` are a `rubatoMap`'s readable instructions in its order. One cursor walks the rows
 * across all of them and never rewinds, stopping at a row dated at or past the instruction's end,
 * or past its one frame where it does not loop. A row's onset is warped by the instruction it
 * starts under; its end is warped by the first instruction, from that one on, whose span holds it,
 * and is left as it is once an end falls past a span, since the pending ends are drained as a
 * prefix. A row with a `duration.perf` but no `date.end.perf` gets one, appended, from its symbolic
 * date and that duration.
 *
 * Postcondition: the rows of `notes`, in order, with only `datePerf` and `dateEndPerf` changed.
 * O(rows + rubatos).
 */
export function rubatoNotes(notes: PerformedNotes, rubatos: readonly Rubato[]): PerformedNotes {
  // One revision a row: a row's onset and end may be warped by different instructions.
  const out = reviseAll(notes);
  const pending: PendingEnd[] = [];
  let row = 0;
  for (const rd of rubatos) {
    for (; row < out.length; ++row) {
      const revision = elementAt(out, row, 'performed note');
      const note = revision.row;
      if (note.date < rd.startDate) continue;
      if (note.date >= rd.endDate || (!rd.loop && note.date >= rd.startDate + rd.frameLength))
        break;

      if (note.datePerf !== null)
        revision.set('datePerf', computed(rubatoAt(rd, note.datePerf.value)));

      if (note.dateEndPerf !== null) {
        pending.push({ row, endDate: note.dateEndPerf.value });
      } else if (note.durationPerf !== null) {
        const endDate = note.date + note.durationPerf.value;
        revision.append('dateEndPerf', computed(endDate));
        pending.push({ row, endDate });
      }
    }

    // A prefix drain: the entries are date-ordered, so the run that this rubato warps ends at the
    // first one it does not, and the whole run is spliced off in one step.
    let drained = 0;
    for (const { row: end, endDate } of pending) {
      if (endDate >= rd.endDate || (!rd.loop && endDate >= rd.startDate + rd.frameLength)) break;
      if (endDate >= rd.startDate)
        elementAt(out, end, 'performed note').set('dateEndPerf', computed(rubatoAt(rd, endDate)));
      ++drained;
    }
    if (drained > 0) pending.splice(0, drained);
  }
  return doneAll(out);
}
