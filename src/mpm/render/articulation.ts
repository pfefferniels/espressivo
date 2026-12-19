import { elementAt } from '../../prelude/index.js';
import type { Element } from '../../xml/XomTypes.js';
import type { KeyValue } from '../../supplementary/KeyValue.js';
import type { Articulation } from '../elements/maps/data/articulation.js';
import type { ArticulationDef } from '../elements/styles/defs/ArticulationDef.js';
import {
  computed,
  withAppended,
  withModifiedBy,
  withRemoved,
  withValue,
  type PerformedNote,
  type PerformedNotes,
} from './performedNotes.js';

/**
 * Articulation over a table of performed notes, in two halves. The symbolic half changes a note's
 * `date.perf`, `duration.perf` and `velocity` and parks the millisecond modifiers on it as
 * `articulation.*Ms`; the millisecond half folds them in once milliseconds exist. Pure: rows in,
 * rows out.
 *
 * RENDERING MATH. Each function of the symbolic half is meico's `ArticulationDef.articulateNote`,
 * `ArticulationData.articulateNote` and `ArticulationMap.renderArticulationToMap` statement for
 * statement: which value a step reads, the one before the previous step wrote or the one it
 * wrote, and which attribute it appends in which order, are what decide the bytes, so the steps
 * keep the reference's order.
 */

/** A row after an articulation, and whether its `date.perf` moved. */
export interface Articulated {
  readonly note: PerformedNote;
  readonly dateChanged: boolean;
}

/**
 * The largest duration at most `duration + change`, halving `change` until the result is
 * positive. Precondition: `duration > 0`, which is what makes the halving terminate.
 */
function shortened(duration: number, change: number): number {
  let durNew = duration + change;
  for (let reduce = 2.0; durNew <= 0.0; reduce *= 2.0) durNew = duration + change / reduce;
  return durNew;
}

/**
 * `note` articulated by `def` alone: its duration set, scaled and shifted, each step on what the
 * previous one wrote; its onset delayed; its velocity set, scaled and shifted likewise; and the
 * millisecond modifiers and the detuning appended. `absoluteDurationMs` stands in for the whole
 * tick-domain duration branch. Records nothing in `modified`.
 *
 * Postcondition: `dateChanged` exactly when an `absoluteDelay` moved a `date.perf`. O(slots).
 */
export function articulatedByDef(def: ArticulationDef, note: PerformedNote): Articulated {
  let out = note;
  let dateChanged = false;

  if (out.durationPerf !== null) {
    const absoluteDurationMs = def.getAbsoluteDurationMs();
    if (absoluteDurationMs !== null) {
      out = withAppended(out, 'articulationAbsoluteDurationMs', computed(absoluteDurationMs));
    } else {
      const absoluteDuration = def.getAbsoluteDuration();
      if (absoluteDuration !== null)
        out = withValue(out, 'durationPerf', computed(absoluteDuration));
      const relativeDuration = def.getRelativeDuration();
      if (relativeDuration !== 1.0)
        out = withValue(out, 'durationPerf', computed(durationOf(out) * relativeDuration));
      const absoluteDurationChange = def.getAbsoluteDurationChange();
      if (absoluteDurationChange !== 0.0) {
        const dur = durationOf(out);
        if (dur > 0.0)
          out = withValue(out, 'durationPerf', computed(shortened(dur, absoluteDurationChange)));
      }
    }
    const absoluteDurationChangeMs = def.getAbsoluteDurationChangeMs();
    if (absoluteDurationChangeMs !== 0.0)
      out = withAppended(
        out,
        'articulationAbsoluteDurationChangeMs',
        computed(absoluteDurationChangeMs),
      );
  }

  if (out.datePerf !== null) {
    const absoluteDelay = def.getAbsoluteDelay();
    if (absoluteDelay !== 0.0) {
      out = withValue(out, 'datePerf', computed(out.datePerf.value + absoluteDelay));
      dateChanged = true;
    }
    const absoluteDelayMs = def.getAbsoluteDelayMs();
    if (absoluteDelayMs !== 0.0)
      out = withAppended(out, 'articulationAbsoluteDelayMs', computed(absoluteDelayMs));
  }

  if (out.velocity !== null) {
    const absoluteVelocity = def.getAbsoluteVelocity();
    if (absoluteVelocity !== null) out = withValue(out, 'velocity', computed(absoluteVelocity));
    const relativeVelocity = def.getRelativeVelocity();
    if (relativeVelocity !== 1.0)
      out = withValue(out, 'velocity', computed(velocityOf(out) * relativeVelocity));
    const absoluteVelocityChange = def.getAbsoluteVelocityChange();
    if (absoluteVelocityChange !== 0.0)
      out = withValue(out, 'velocity', computed(velocityOf(out) + absoluteVelocityChange));
  }

  const detuneCents = def.getDetuneCents();
  if (detuneCents !== 0.0) out = withAppended(out, 'detuneCents', computed(detuneCents));
  const detuneHz = def.getDetuneHz();
  if (detuneHz !== 0.0) out = withAppended(out, 'detuneHz', computed(detuneHz));

  return { note: out, dateChanged };
}

/** `duration.perf` of a row known to carry one. */
function durationOf(note: PerformedNote): number {
  return note.durationPerf === null ? NaN : note.durationPerf.value;
}

/** `velocity` of a row known to carry one. */
function velocityOf(note: PerformedNote): number {
  return note.velocity === null ? NaN : note.velocity.value;
}

/**
 * `note` articulated by one `<articulation>`: its def first, then its own modifiers on top, each
 * that fires recording the instruction's id in `modified`.
 *
 * The duration modifiers do not compose: each computes from the `duration.perf` the def left, so
 * the last one to fire wins. A shortening applies only to a positive duration (PARITY.md, TD1).
 *
 * Postcondition: `dateChanged` exactly when the def or the instruction moved a `date.perf`.
 * O(slots + list of `modified`).
 */
export function articulatedBy(articulation: Articulation, note: PerformedNote): Articulated {
  const { xmlId } = articulation;
  let out = note;
  let dateChanged = false;
  if (articulation.articulationDef !== null)
    ({ note: out, dateChanged } = articulatedByDef(articulation.articulationDef, out));

  if (out.datePerf !== null) {
    if (articulation.absoluteDelay !== 0.0) {
      out = withValue(out, 'datePerf', computed(out.datePerf.value + articulation.absoluteDelay));
      out = withModifiedBy(out, xmlId);
      dateChanged = true;
    }
    if (articulation.absoluteDelayMs !== 0.0) {
      out = withAppended(
        out,
        'articulationAbsoluteDelayMs',
        computed(articulation.absoluteDelayMs),
      );
      out = withModifiedBy(out, xmlId);
    }
  }

  if (out.durationPerf !== null) {
    const duration = out.durationPerf.value;
    if (articulation.absoluteDurationMs !== null) {
      out = withAppended(
        out,
        'articulationAbsoluteDurationMs',
        computed(articulation.absoluteDurationMs),
      );
      out = withModifiedBy(out, xmlId);
    } else {
      if (articulation.absoluteDuration !== null) {
        out = withValue(out, 'durationPerf', computed(articulation.absoluteDuration));
        out = withModifiedBy(out, xmlId);
      }
      if (articulation.relativeDuration !== 1.0) {
        out = withValue(out, 'durationPerf', computed(duration * articulation.relativeDuration));
        out = withModifiedBy(out, xmlId);
      }
      // DELIBERATE DIVERGENCE #1 — PARITY.md, TD1.
      // Java writes this loop as `for (double reduce = 2.0; durNew >= 0.0; reduce *= 2.0)`
      // with no guard (ArticulationData.java:197), and that never terminates: `reduce`
      // doubles to Infinity, `durNew` converges back to the unchanged `duration`, and
      // `>= 0.0` stays true forever — the inverse of the test the comment on that same Java
      // line describes. We use the spelling Java's own ArticulationDef.java:420-423 gives
      // the same computation: the `> 0.0` guard AND `durNew <= 0.0`. Both are needed — with
      // `<=` but no guard, a note whose `duration.perf` is 0 or negative plus a negative
      // change still spins forever, since `durNew` converges to a `duration` that is itself
      // `<= 0.0`. And a zero `duration.perf` is not hypothetical: the reference output
      // tests/integration/fixtures/performance-reference/composite_advanced_augmented.msm
      // carries one.
      //
      // Second observable consequence, beyond termination: the `modified` bookkeeping sits
      // inside the guard too, so a note with `duration.perf <= 0` gets no `modified` list
      // entry. ArticulationDef has no such bookkeeping to copy, and keeping the write
      // outside the guard would announce a modification that did not happen.
      if (articulation.absoluteDurationChange !== 0.0 && duration > 0.0) {
        const durNew = shortened(duration, articulation.absoluteDurationChange);
        out = withValue(out, 'durationPerf', computed(durNew));
        out = withModifiedBy(out, xmlId);
      }
    }
    if (articulation.absoluteDurationChangeMs !== 0.0) {
      out = withAppended(
        out,
        'articulationAbsoluteDurationChangeMs',
        computed(articulation.absoluteDurationChangeMs),
      );
      out = withModifiedBy(out, xmlId);
    }
  }

  if (out.velocity !== null) {
    if (articulation.absoluteVelocity !== null) {
      out = withValue(out, 'velocity', computed(articulation.absoluteVelocity));
      out = withModifiedBy(out, xmlId);
    }
    if (articulation.relativeVelocity !== 1.0) {
      out = withValue(out, 'velocity', computed(velocityOf(out) * articulation.relativeVelocity));
      out = withModifiedBy(out, xmlId);
    }
    if (articulation.absoluteVelocityChange !== 0.0) {
      out = withValue(
        out,
        'velocity',
        computed(velocityOf(out) + articulation.absoluteVelocityChange),
      );
      out = withModifiedBy(out, xmlId);
    }
  }

  if (articulation.detuneCents !== 0.0) {
    out = withAppended(out, 'detuneCents', computed(articulation.detuneCents));
    out = withModifiedBy(out, xmlId);
  }
  if (articulation.detuneHz !== 0.0) {
    out = withAppended(out, 'detuneHz', computed(articulation.detuneHz));
    out = withModifiedBy(out, xmlId);
  }

  return { note: out, dateChanged };
}

/** A table after the symbolic half of articulation, and whether any `date.perf` moved. */
export interface ArticulatedNotes {
  readonly notes: PerformedNotes;
  readonly timingChanged: boolean;
}

/**
 * The symbolic half of articulation over a table: a note some instruction names gets those
 * instructions, in order, and only those; every other note gets the default articulation in force
 * at its date, if any.
 *
 * `explicit` holds the instructions filed under each note's element, in instruction order;
 * `defaults` the default def each style switch puts in force, in date order, null where a switch
 * names none or one that does not resolve. The default in force at a row is the last switch dated
 * at or before it, found by a cursor that only moves forward.
 *
 * Postcondition: the rows of `notes`, in order, with only the articulated notes changed;
 * `timingChanged` when any articulation moved a `date.perf`. O(rows + instructions + defaults).
 */
export function articulate(
  notes: PerformedNotes,
  explicit: ReadonlyMap<Element, readonly Articulation[]>,
  defaults: readonly KeyValue<number, ArticulationDef | null>[],
): ArticulatedNotes {
  const out = [...notes];
  let timingChanged = false;
  let defaultIndex = 0;
  for (const [row, note] of notes.entries()) {
    if (!note.isNote) continue;

    const artics = explicit.get(note.element);
    if (artics !== undefined) {
      let articulated = note;
      for (const artic of artics) {
        const result = articulatedBy(artic, articulated);
        articulated = result.note;
        timingChanged = result.dateChanged || timingChanged;
      }
      out[row] = articulated;
      continue;
    }

    // `at(…) ?? Infinity`: no successor means no later switch to advance to.
    if (defaults.length === 0) continue;
    while ((defaults.at(defaultIndex + 1)?.key ?? Infinity) <= note.date) defaultIndex++;
    const def = elementAt(defaults, defaultIndex, 'default articulation').value;
    if (def === null) continue;
    const result = articulatedByDef(def, note);
    out[row] = result.note;
    timingChanged = result.dateChanged || timingChanged;
  }
  return { notes: out, timingChanged };
}

/**
 * Articulation's millisecond half for one row: the `articulation.*Ms` modifiers the symbolic half
 * parked, folded into `milliseconds.date` and `milliseconds.date.end` now that they exist.
 *
 * A row without `milliseconds.date` is returned as it is. Otherwise every modifier it carries is
 * removed, the delay shifting the onset, the absolute duration setting the end from the shifted
 * onset and the duration change shifting the end, an end applied only where the row has one. The
 * new dates are kept only if the end, where there is one, still falls after the onset: a modifier
 * that would invert or zero a duration is dropped wholesale, start and end both keeping their old
 * values. Kept dates are written in place and spelled as `String` spells them, changed or not.
 *
 * RENDERING MATH. Mirrors meico's `ArticulationMap.renderArticulationToMap_millisecondModifiers`
 * statement for statement.
 *
 * Postcondition: `note` with only `millisecondsDate`, `millisecondsDateEnd`, the three
 * `articulation*Ms` slots and `appended` changed. O(slots).
 */
export function articulatedInMilliseconds(note: PerformedNote): PerformedNote {
  const { millisecondsDate, millisecondsDateEnd } = note;
  if (millisecondsDate === null) return note;
  let out = note;
  let dateNew = millisecondsDate.value;
  let endNew = millisecondsDateEnd === null ? null : millisecondsDateEnd.value;
  const delay = note.articulationAbsoluteDelayMs;
  if (delay !== null) {
    dateNew += delay.value;
    out = withRemoved(out, 'articulationAbsoluteDelayMs');
  }
  const duration = note.articulationAbsoluteDurationMs;
  if (duration !== null) {
    if (endNew !== null) endNew = dateNew + duration.value;
    out = withRemoved(out, 'articulationAbsoluteDurationMs');
  }
  const change = note.articulationAbsoluteDurationChangeMs;
  if (change !== null) {
    if (endNew !== null) endNew += change.value;
    out = withRemoved(out, 'articulationAbsoluteDurationChangeMs');
  }
  if (endNew !== null && !(dateNew < endNew)) return out;
  out = withValue(out, 'millisecondsDate', computed(dateNew));
  return endNew === null ? out : withValue(out, 'millisecondsDateEnd', computed(endNew));
}

/**
 * Articulation's millisecond half over a table ({@link articulatedInMilliseconds}), every row.
 *
 * Postcondition: the rows of `notes`, in order, each as that function leaves it. O(rows).
 */
export function articulateMilliseconds(notes: PerformedNotes): PerformedNotes {
  return notes.map(articulatedInMilliseconds);
}
