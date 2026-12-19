import {
  computed,
  spelledAs,
  withAppended,
  withValue,
  type OrnamentMarkers,
  type PerformedNote,
  type PerformedNotes,
} from './performedNotes.js';

/**
 * Ornamentation's tick-domain pass over a table of performed notes: each note's `ornament.*`
 * markers folded into its `velocity`, `date.perf`, `duration.perf` and `date.end.perf`, before the
 * tempo pass. Pure: rows in, rows out.
 *
 * RENDERING MATH. Mirrors meico's `OrnamentationMap.renderAllNonmillisecondsModifiersToMap` line
 * for line: the onset and its offset are both read before the onset is written, and the end is
 * `(onset + offset) + duration` in that grouping.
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
  let out = note;
  if (markers.dynamics !== null && out.velocity !== null)
    out = withValue(out, 'velocity', computed(out.velocity.value + markers.dynamics));

  if (markers.dateOffset === null || out.datePerf === null) return out;
  const datePerf = out.datePerf.value;
  const offset = markers.dateOffset;
  out = withValue(out, 'datePerf', computed(datePerf + offset));

  const { duration } = markers;
  if (duration !== null) {
    const durationPerf = spelledAs(duration.text);
    out =
      out.durationPerf !== null
        ? withValue(out, 'durationPerf', durationPerf)
        : withAppended(out, 'durationPerf', durationPerf);
    const dateEndPerf = computed(datePerf + offset + duration.value);
    return out.dateEndPerf !== null
      ? withValue(out, 'dateEndPerf', dateEndPerf)
      : withAppended(out, 'dateEndPerf', dateEndPerf);
  }
  if (markers.noteoffShift)
    return out.dateEndPerf === null
      ? out
      : withValue(out, 'dateEndPerf', computed(out.dateEndPerf.value + offset));
  return out.durationPerf === null
    ? out
    : withValue(out, 'durationPerf', computed(out.durationPerf.value - offset));
}

/**
 * Every note of `notes` with its tick-domain markers folded in ({@link ornamentedNote}); every
 * other entry as it is.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity`, `datePerf`, `durationPerf`,
 * `dateEndPerf` and `appended` changed. O(rows).
 */
export function ornamentNotes(notes: PerformedNotes): PerformedNotes {
  return notes.map((note) => (note.ornament === null ? note : ornamentedNote(note, note.ornament)));
}
