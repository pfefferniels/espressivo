import {
  computed,
  doneAll,
  revise,
  reviseAll,
  spelledAs,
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
 * `note` with its tick-domain markers folded in.
 *
 * - `ornament.dynamics` is added to a velocity the note has, in place; a note without one keeps
 *   none.
 * - `ornament.date.offset` shifts a `date.perf` the note has, in place. Then an
 *   `ornament.duration` sets `duration.perf` to its own spelling and `date.end.perf` to the shifted
 *   onset plus it, each in place where the note has it and appended where not, the duration first.
 *   Without one, `ornament.noteoff.shift` shifts a `date.end.perf` the note has by the offset, and
 *   its absence shortens a `duration.perf` the note has by it.
 *
 * Postcondition: `note` itself where it has no markers or none applies; otherwise `note` with only
 * those slots changed. O(slots).
 */
export function ornamentedNote(note: PerformedNote, markers: OrnamentMarkers): PerformedNote {
  return ornamentNote(revise(note), markers).done();
}

/** {@link ornamentedNote} as edits of `out`, which it returns. */
function ornamentNote(out: Revision, markers: OrnamentMarkers): Revision {
  // Each step reads a slot no earlier step writes, so `note` answers for the row as it stands.
  const note = out.row;
  if (markers.dynamics !== null && note.velocity !== null)
    out.set('velocity', computed(note.velocity.value + markers.dynamics));

  if (markers.dateOffset === null || note.datePerf === null) return out;
  const datePerf = note.datePerf.value;
  const offset = markers.dateOffset;
  out.set('datePerf', computed(datePerf + offset));

  const { duration } = markers;
  if (duration !== null) {
    out.setOrAppend('durationPerf', spelledAs(duration.text));
    return out.setOrAppend('dateEndPerf', computed(datePerf + offset + duration.value));
  }
  if (markers.noteoffShift) {
    if (note.dateEndPerf !== null)
      out.set('dateEndPerf', computed(note.dateEndPerf.value + offset));
    return out;
  }
  if (note.durationPerf !== null)
    out.set('durationPerf', computed(note.durationPerf.value - offset));
  return out;
}

/**
 * Every note of `notes` with its tick-domain markers folded in ({@link ornamentedNote}); every
 * other entry as it is.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity`, `datePerf`, `durationPerf`,
 * `dateEndPerf` and `appended` changed. O(rows).
 */
export function ornamentNotes(notes: PerformedNotes): PerformedNotes {
  return doneAll(
    reviseAll(notes).map((out) =>
      out.row.ornament === null ? out : ornamentNote(out, out.row.ornament),
    ),
  );
}

/**
 * `note` with its millisecond-domain markers folded in, once the tempo pass has given it
 * `milliseconds.date`.
 *
 * A note without `milliseconds.date` is returned as it is: every step is relative to it. An
 * `ornament.milliseconds.date.offset` shifts it, in place. An `ornament.milliseconds.fromend.offset`
 * (MPM v3: a frame aligned `at end`, anchored at the millisecond end the symbolic phase cannot
 * know) places the onset that far from a `milliseconds.date.end` the note has, and the shift that
 * makes is the offset from then on. Then an `ornament.milliseconds.duration` sets the end to the
 * original onset plus the offset plus it, in place or appended where the note has no end; without
 * one, `ornament.noteoff.shift` shifts an end the note has by the offset, and its absence leaves
 * the end so the duration absorbs the shift.
 *
 * RENDERING MATH. Mirrors meico's `OrnamentationMap.renderMillisecondsModifiersToMap` statement for
 * statement: the onset is read before anything writes it, the end before the v3 branch writes the
 * onset, and the end is `(onset + offset) + duration` in that grouping.
 *
 * Postcondition: `note` itself where no step applies; otherwise `note` with only
 * `millisecondsDate`, `millisecondsDateEnd` and `appended` changed. O(slots).
 */
export function ornamentedInMilliseconds(
  note: PerformedNote,
  markers: OrnamentMarkers,
): PerformedNote {
  return ornamentInMilliseconds(revise(note), markers).done();
}

/** {@link ornamentedInMilliseconds} as edits of `out`, which it returns. */
function ornamentInMilliseconds(out: Revision, markers: OrnamentMarkers): Revision {
  const note = out.row;
  if (note.millisecondsDate === null) return out;
  const millisecondsDate = note.millisecondsDate.value;
  // Only the onset is written before the end is read, so `note` answers for the end throughout.
  const end = note.millisecondsDateEnd;
  let offset = 0.0;
  if (markers.millisecondsDateOffset !== null) {
    offset = markers.millisecondsDateOffset;
    out.set('millisecondsDate', computed(millisecondsDate + offset));
  }
  if (markers.millisecondsFromEndOffset !== null && end !== null) {
    const fromEnd = end.value + markers.millisecondsFromEndOffset;
    offset = fromEnd - millisecondsDate;
    out.set('millisecondsDate', computed(fromEnd));
  }

  if (markers.millisecondsDuration !== null) {
    const dateEnd = computed(millisecondsDate + offset + markers.millisecondsDuration);
    return out.setOrAppend('millisecondsDateEnd', dateEnd);
  }
  if (markers.noteoffShift && end !== null)
    out.set('millisecondsDateEnd', computed(end.value + offset));
  return out;
}

/**
 * Every note of `notes` with its millisecond-domain markers folded in
 * ({@link ornamentedInMilliseconds}); every other entry as it is.
 *
 * Postcondition: the rows of `notes`, in order, with only `millisecondsDate`,
 * `millisecondsDateEnd` and `appended` changed. O(rows).
 */
export function ornamentMilliseconds(notes: PerformedNotes): PerformedNotes {
  return doneAll(
    reviseAll(notes).map((out) =>
      out.row.ornament === null ? out : ornamentInMilliseconds(out, out.row.ornament),
    ),
  );
}
