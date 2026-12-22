import {
  doneAll,
  revise,
  type OrnamentMarkers,
  type PerformedNote,
  type PerformedNotes,
  type Revision,
} from './performedNotes.js';

/**
 * Ornamentation's second and third passes over a table of performed notes: each note's
 * `ornament.*` markers folded into its `velocity`, `date.perf`, `duration.perf` and
 * `date.end.perf` before the tempo pass, and into `milliseconds.date` and `milliseconds.date.end`
 * after it. Pure: rows in, rows out.
 *
 * RENDERING MATH. The tick-domain pass mirrors meico's
 * `OrnamentationMap.renderAllNonmillisecondsModifiersToMap` line for line: the onset and its
 * offset are both read before the onset is written, and the end is `(onset + offset) + duration`
 * in that grouping.
 */

/**
 * `out` with its row's tick-domain markers, `markers`, folded in as edits; returns `out`.
 *
 * - `ornament.dynamics` is added to a velocity the note has; a note without one keeps none.
 * - `ornament.date.offset` shifts a `date.perf` the note has. Then an `ornament.duration` sets
 *   `duration.perf` to it and `date.end.perf` to the shifted onset plus it, whether or not the note
 *   has them. Without one, `ornament.noteoff.shift` shifts a `date.end.perf` the note has by the
 *   offset, and its absence shortens a `duration.perf` the note has by it, keeping the end, unless
 *   the shifted onset would reach that end ({@link endOf}): then the end shifts as under
 *   `ornament.noteoff.shift`, so the note keeps the length it had.
 *
 * Postcondition: no edit where the row has no markers or none applies; otherwise edits of only
 * those slots. O(slots).
 */
function ornamentNote(out: Revision, markers: OrnamentMarkers): Revision {
  // Each step reads a slot no earlier step writes, so `note` answers for the row as it stands.
  const note = out.row;
  if (markers.dynamics !== null && note.velocity !== null)
    out.set('velocity', note.velocity + markers.dynamics);

  if (markers.dateOffset === null || note.datePerf === null) return out;
  const { datePerf } = note;
  const offset = markers.dateOffset;
  out.set('datePerf', datePerf + offset);

  const { duration } = markers;
  if (duration !== null)
    return out.set('durationPerf', duration).set('dateEndPerf', datePerf + offset + duration);
  const end = endOf(note, datePerf);
  if (markers.noteoffShift || (end !== null && datePerf + offset >= end)) {
    if (note.dateEndPerf !== null) out.set('dateEndPerf', note.dateEndPerf + offset);
    return out;
  }
  if (note.durationPerf !== null) out.set('durationPerf', note.durationPerf - offset);
  return out;
}

/**
 * The performed end of `note`, whose onset is `datePerf`: its `date.end.perf`, else its onset plus
 * its `duration.perf`, as the tempo pass reads it; null where it has neither.
 */
// [knowledge] Without `noteoff.shift` an ornament delays a note's onset and keeps its end, so the
// note releases with its chord. A delay that reaches the end leaves a note that ends before it
// starts, which meico renders as such: an arpeggio spread wider than a short note, struck again
// in a figure or exaggerated, plus rubato's own delay, reaches it. Such a note keeps its length
// instead, the end shifting as under `noteoff.shift` (PARITY.md §1).
function endOf(note: PerformedNote, datePerf: number): number | null {
  if (note.dateEndPerf !== null) return note.dateEndPerf;
  return note.durationPerf === null ? null : datePerf + note.durationPerf;
}

/**
 * Every note of `notes` with its tick-domain markers folded in ({@link ornamentNote}); every
 * other entry as it is.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity`, `datePerf`, `durationPerf`
 * and `dateEndPerf` changed. O(rows).
 */
export function ornamentNotes(notes: PerformedNotes): PerformedNotes {
  return doneAll(
    notes
      .map(revise)
      .map((out) => (out.row.ornament === null ? out : ornamentNote(out, out.row.ornament))),
  );
}

/**
 * `out` with its row's millisecond-domain markers, `markers`, folded in as edits once the tempo
 * pass has given the note `milliseconds.date`; returns `out`.
 *
 * A note without `milliseconds.date` is left as it is: every step is relative to it. An
 * `ornament.milliseconds.date.offset` shifts it. An `ornament.milliseconds.fromend.offset` (MPM
 * v3: a frame aligned `at end`, anchored at the millisecond end the symbolic phase cannot know)
 * places the onset that far from a `milliseconds.date.end` the note has, and the shift that makes
 * is the offset from then on. Then an `ornament.milliseconds.duration` sets the end to the
 * original onset plus the offset plus it, whether or not the note has an end; without one,
 * `ornament.noteoff.shift` shifts an end the note has by the offset, and its absence leaves the
 * end so the duration absorbs the shift, unless the shifted onset would reach that end: then the
 * end shifts too, as in the tick domain ({@link endOf}).
 *
 * RENDERING MATH. Mirrors meico's `OrnamentationMap.renderMillisecondsModifiersToMap` statement for
 * statement: the onset is read before anything writes it, the end before the v3 branch writes the
 * onset, and the end is `(onset + offset) + duration` in that grouping.
 *
 * Postcondition: no edit where no step applies; otherwise edits of only `millisecondsDate` and
 * `millisecondsDateEnd`. O(slots).
 */
function ornamentInMilliseconds(out: Revision, markers: OrnamentMarkers): Revision {
  const note = out.row;
  if (note.millisecondsDate === null) return out;
  const { millisecondsDate } = note;
  // Only the onset is written before the end is read, so `note` answers for the end throughout.
  const end = note.millisecondsDateEnd;
  let offset = 0.0;
  if (markers.millisecondsDateOffset !== null) {
    offset = markers.millisecondsDateOffset;
    out.set('millisecondsDate', millisecondsDate + offset);
  }
  if (markers.millisecondsFromEndOffset !== null && end !== null) {
    const fromEnd = end + markers.millisecondsFromEndOffset;
    offset = fromEnd - millisecondsDate;
    out.set('millisecondsDate', fromEnd);
  }

  if (markers.millisecondsDuration !== null)
    return out.set('millisecondsDateEnd', millisecondsDate + offset + markers.millisecondsDuration);
  if (end !== null && (markers.noteoffShift || millisecondsDate + offset >= end))
    out.set('millisecondsDateEnd', end + offset);
  return out;
}

/**
 * Every note of `notes` with its millisecond-domain markers folded in
 * ({@link ornamentInMilliseconds}); every other entry as it is.
 *
 * Postcondition: the rows of `notes`, in order, with only `millisecondsDate` and
 * `millisecondsDateEnd` changed. O(rows).
 */
export function ornamentMilliseconds(notes: PerformedNotes): PerformedNotes {
  return doneAll(
    notes
      .map(revise)
      .map((out) =>
        out.row.ornament === null ? out : ornamentInMilliseconds(out, out.row.ornament),
      ),
  );
}
