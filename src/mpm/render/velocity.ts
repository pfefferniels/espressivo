import { elementAt, filterMap } from '../../prelude/index.js';
import { MissingNodeError } from '../../xml/errors.js';
import { dynamicsAt, type Dynamics } from '../elements/maps/data/dynamics.js';
import type { MetricalAccentuation } from '../elements/maps/data/metricalAccentuation.js';
import {
  computed,
  doneAll,
  reviseAll,
  withAppended,
  withRemoved,
  withValue,
  type PerformedNote,
  type PerformedNotes,
  type Spelled,
  type TimeSignature,
} from './performedNotes.js';

/**
 * The loudness passes over a table of performed notes: dynamics, which gives notes their
 * velocity, and metrical accentuation, which adds the beat's accent to it. Each is a pure function
 * `(notes, instructions) -> notes`: it reads no XML, writes nothing, and returns a table whose
 * rows it did not change are the rows it was given.
 *
 * RENDERING MATH. The walks below are meico's `renderDynamicsToMap` and
 * `renderMetricalAccentuationToMap`, cursor for cursor: which rows a cursor skips, where it stops
 * and which instruction picks up the row it stopped at are what decide every velocity, so the
 * loops keep the reference's shape.
 */

/** A note's velocity where no dynamics instruction gives one: 100, spelled as Java's `100.0`. */
export const DEFAULT_VELOCITY: Spelled = { value: 100, text: '100.0' };

/** `note` with `velocity` given by a pass, which appends it as the dynamics pass does. */
function withVelocity(note: PerformedNote, velocity: Spelled): PerformedNote {
  return withAppended(note, 'velocity', velocity);
}

/**
 * Every note at {@link DEFAULT_VELOCITY}, every other entry as it was: a part with no
 * `dynamicsMap` in force. O(rows).
 */
export function defaultVelocities(notes: PerformedNotes): PerformedNotes {
  return doneAll(
    reviseAll(notes).map((out) =>
      out.row.isNote ? out.append('velocity', DEFAULT_VELOCITY) : out,
    ),
  );
}

/** One `<dynamics>` as the velocity pass walks it. */
export interface DynamicsSpan {
  readonly dynamics: Dynamics;
  /**
   * Whether the span is shaped as a channel-volume curve rather than as velocities:
   * `subNoteDynamics` on an instruction that is not its map's last entry.
   */
  readonly subNote: boolean;
}

/**
 * Give notes the velocity the dynamics in force at their symbolic date calls for.
 *
 * `spans` are a `dynamicsMap`'s readable instructions in its order. One cursor walks the rows
 * across all of them and never rewinds: a note before the first span is at
 * {@link DEFAULT_VELOCITY}, a note inside an ordinary span at the span's curve, a note inside a
 * sub-note span at {@link DEFAULT_VELOCITY} (its loudness is the channel-volume curve), and a note
 * the cursor passes over in front of a sub-note span keeps the velocity it had, or none. Every
 * velocity given is appended.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity` and `appended` changed.
 * O(rows + spans).
 */
export function dynamicsVelocities(
  notes: PerformedNotes,
  spans: readonly DynamicsSpan[],
): PerformedNotes {
  // One revision a row, so the rows that take a velocity share the `appended` lists it makes.
  const out = reviseAll(notes);
  let row = 0;
  for (const { dynamics: d, subNote } of spans) {
    if (subNote) {
      for (; row < out.length; ++row) {
        const revision = elementAt(out, row, 'performed note');
        const note = revision.row;
        if (note.date < d.startDate || !note.isNote) continue;
        if (note.date >= d.endDate) break;
        revision.append('velocity', DEFAULT_VELOCITY);
      }
      continue;
    }
    for (; row < out.length; ++row) {
      const revision = elementAt(out, row, 'performed note');
      const note = revision.row;
      if (!note.isNote) continue;
      if (note.date < d.startDate) {
        revision.append('velocity', DEFAULT_VELOCITY);
        continue;
      }
      if (note.date >= d.endDate) break;
      revision.append('velocity', computed(dynamicsAt(d, note.date)));
    }
  }
  return doneAll(out);
}

/**
 * Add each entry's metrical accent to its velocity: `velocity + accentuation * scale`, where the
 * accentuation is the pattern's value at the entry's beat.
 *
 * `patterns` are a `metricalAccentuationMap`'s readable instructions in its order, and
 * `timeSignatures` the time signatures in force, in date order (4/4 before the first, and
 * throughout where there are none). The beat is counted from the time signature's date, within
 * the measure or, without `stickToMeasures`, within the pattern, and is 1-based. Any entry with a
 * velocity is accented, a `<rest>` included; one without is skipped. An accented velocity is
 * written in place.
 *
 * Throws `MissingNodeError` on reaching a pattern whose def did not resolve, as meico's
 * `NullPointerException` there aborts the render; `MetricalAccentuation` says why that is not a
 * skip.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity` changed.
 * O(rows + patterns + time signatures), plus the def's lookup per accented row.
 */
export function accentuate(
  notes: PerformedNotes,
  patterns: readonly MetricalAccentuation[],
  timeSignatures: readonly TimeSignature[],
  ppq: number,
): PerformedNotes {
  const out = [...notes];
  // The time signature in force is tracked incrementally: `timeSignIndex` only moves forward, and
  // whenever it does the beat length, the measure length and the pattern length (which depends on
  // the denominator too) are recomputed together. The initial 4/4, one beat per quarter, is what
  // applies before the first time signature and where there are none.
  const ppq4 = 4.0 * ppq;
  let timeSignIndex = -1,
    tsDate = 0.0,
    tsNumerator = 4.0,
    tsDenominator = 4;
  let ticksPerBeat = ppq,
    tickLengthOfOneMeasure = ticksPerBeat * tsNumerator;
  let row = 0;
  for (const md of patterns) {
    // PARITY: Java dereferences the null def and the render dies (NullPointerException).
    // Skipping would render a document the reference refuses.
    const def = md.accentuationPatternDef;
    if (def === null) {
      throw new MissingNodeError(
        `<accentuationPattern date="${String(md.startDate)}">: the style in scope has no ` +
          `<accentuationPatternDef name="${md.accentuationPatternDefName}">`,
      );
    }
    let patternLengthTicks = (def.getLength() * ppq4) / tsDenominator;
    for (; row < out.length; ++row) {
      const note = elementAt(out, row, 'performed note');
      if (note.date < md.startDate) continue;
      const { velocity } = note;
      if (velocity === null) continue;
      let update = false;
      for (let tsIndex = timeSignIndex + 1; tsIndex < timeSignatures.length; ++tsIndex) {
        if (elementAt(timeSignatures, tsIndex, 'time signature').date > note.date) break;
        timeSignIndex = tsIndex;
        update = true;
      }
      if (update) {
        const timeSign = elementAt(timeSignatures, timeSignIndex, 'time signature');
        tsDate = timeSign.date;
        tsNumerator = timeSign.numerator;
        tsDenominator = timeSign.denominator;
        ticksPerBeat = ppq4 / tsDenominator;
        tickLengthOfOneMeasure = ticksPerBeat * tsNumerator;
        patternLengthTicks = (def.getLength() * ppq4) / tsDenominator;
      }
      if (note.date >= md.endDate || (!md.loop && note.date >= md.startDate + patternLengthTicks))
        break;
      // `stickToMeasures` re-aligns the pattern at every barline; without it the pattern floats
      // free of the metre. `velocity + accentuation * scale` and both beat formulas keep their
      // exact form and order.
      let beat: number;
      if (md.stickToMeasures)
        beat = 1.0 + ((note.date - tsDate) % tickLengthOfOneMeasure) / ticksPerBeat;
      else beat = 1.0 + ((note.date - tsDate) % patternLengthTicks) / ticksPerBeat;
      const accentuation = def.getAccentuationAt(beat);
      out[row] = withValue(note, 'velocity', computed(velocity.value + accentuation * md.scale));
    }
  }
  return out;
}

/**
 * The rows `rows` become when added one by one to an empty `GenericMap`: each after the last row
 * dated at or before it. For numeric dates that is a stable sort by date; a NaN date goes in front
 * of every row added before it and is passed over by every row after, as the map's own linear
 * insertion does. O(rows²).
 */
function inMapOrder(rows: readonly PerformedNote[]): PerformedNotes {
  const ordered: PerformedNote[] = [];
  for (const row of rows)
    ordered.splice(ordered.findLastIndex((r) => r.date <= row.date) + 1, 0, row);
  return ordered;
}

/**
 * Give each note a global ornament generated the velocity its principal's date calls for.
 *
 * Such a note was laid out before the loudness passes ran, so they read it at its own date. Here
 * `loudness`, the part's dynamics and accentuation passes composed, runs once more over a
 * stand-in for each such note: the note's row dated at its `anchorDate`, with no velocity, in the
 * order a `GenericMap` would index them. A note whose stand-in came back with a velocity takes it,
 * written in place where the note has a velocity and appended where it has none; the rest are
 * unchanged.
 *
 * Precondition: `loudness` returns the rows it is given, in order, with only `velocity` and
 * `appended` changed. Postcondition: the rows of `notes`, in order, with only `velocity` and
 * `appended` changed. O(rows + figure²), plus `loudness`.
 */
export function figureVelocities(
  notes: PerformedNotes,
  loudness: (standIns: PerformedNotes) => PerformedNotes,
): PerformedNotes {
  const standIns = filterMap(notes, (note) =>
    note.anchorDate === null ? null : { ...withRemoved(note, 'velocity'), date: note.anchorDate },
  );
  if (standIns.length === 0) return notes;
  const loud = new Map(
    filterMap(loudness(inMapOrder(standIns)), ({ element, velocity }) =>
      velocity === null ? null : ([element, velocity] as const),
    ),
  );
  return notes.map((note) => {
    const velocity = loud.get(note.element);
    if (velocity === undefined) return note;
    return note.velocity === null
      ? withVelocity(note, velocity)
      : withValue(note, 'velocity', velocity);
  });
}
