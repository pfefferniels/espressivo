import {
  elementAt,
  filterMap,
  optionAt,
  replay,
  reporting,
  type Report,
  type Reported,
} from '../../prelude/index.js';
import type { MsmEntryRecord } from '../../msm/record/document.js';
import { newAttribute } from '../../xml/attributes.js';
import type { KeyValue } from '../../supplementary/KeyValue.js';
import type { Articulation } from '../elements/maps/data/articulation.js';
import {
  NEUTRAL_ARTICULATION_MODIFIERS,
  type ArticulationModifiers,
} from '../record/definitions.js';
import type { ArticulationRecord, MapRecord } from '../record/document.js';
import { parsedNumber } from '../../fields/read.js';
import { elementTextOf } from '../record/xml.js';
import { mapReadingOf } from './mapReading.js';
import { styleDefinitions, type RenderScope } from './scope.js';
import {
  doneAll,
  firstRowsById,
  modifiedBy,
  performedXml,
  revise,
  rowsAt,
  type PerformedNote,
  type PerformedNotes,
  type Revision,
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
 * wrote, decides every value, so the steps keep the reference's order.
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
 * millisecond modifiers and the detuning set. `absoluteDurationMs` stands in for the whole
 * tick-domain duration branch. Records nothing in `modified`.
 *
 * Postcondition: `dateChanged` exactly when an `absoluteDelay` moved a `date.perf`. O(slots).
 */
export function articulatedByDef(def: ArticulationModifiers, note: PerformedNote): Articulated {
  const out = revise(note);
  const dateChanged = articulateByDef(def, out);
  return { note: out.done(), dateChanged };
}

/** {@link articulatedByDef} as edits of `out`; answers `dateChanged`. */
function articulateByDef(def: ArticulationModifiers, out: Revision): boolean {
  let dateChanged = false;

  if (out.row.durationPerf !== null) {
    const absoluteDurationMs = def.absoluteDurationMs;
    if (absoluteDurationMs !== null) {
      out.set('articulationAbsoluteDurationMs', absoluteDurationMs);
    } else {
      const absoluteDuration = def.absoluteDuration;
      if (absoluteDuration !== null) out.set('durationPerf', absoluteDuration);
      const relativeDuration = def.relativeDuration;
      if (relativeDuration !== 1.0) out.set('durationPerf', durationOf(out.row) * relativeDuration);
      const absoluteDurationChange = def.absoluteDurationChange;
      if (absoluteDurationChange !== 0.0) {
        const dur = durationOf(out.row);
        if (dur > 0.0) out.set('durationPerf', shortened(dur, absoluteDurationChange));
      }
    }
    const absoluteDurationChangeMs = def.absoluteDurationChangeMs;
    if (absoluteDurationChangeMs !== 0.0)
      out.set('articulationAbsoluteDurationChangeMs', absoluteDurationChangeMs);
  }

  if (out.row.datePerf !== null) {
    const absoluteDelay = def.absoluteDelay;
    if (absoluteDelay !== 0.0) {
      out.set('datePerf', out.row.datePerf + absoluteDelay);
      dateChanged = true;
    }
    const absoluteDelayMs = def.absoluteDelayMs;
    if (absoluteDelayMs !== 0.0) out.set('articulationAbsoluteDelayMs', absoluteDelayMs);
  }

  if (out.row.velocity !== null) {
    const absoluteVelocity = def.absoluteVelocity;
    if (absoluteVelocity !== null) out.set('velocity', absoluteVelocity);
    const relativeVelocity = def.relativeVelocity;
    if (relativeVelocity !== 1.0) out.set('velocity', velocityOf(out.row) * relativeVelocity);
    const absoluteVelocityChange = def.absoluteVelocityChange;
    if (absoluteVelocityChange !== 0.0)
      out.set('velocity', velocityOf(out.row) + absoluteVelocityChange);
  }

  const detuneCents = def.detuneCents;
  if (detuneCents !== 0.0) out.set('detuneCents', detuneCents);
  const detuneHz = def.detuneHz;
  if (detuneHz !== 0.0) out.set('detuneHz', detuneHz);

  return dateChanged;
}

/** `duration.perf` of a row known to carry one. */
function durationOf(note: PerformedNote): number {
  return note.durationPerf ?? NaN;
}

/** `velocity` of a row known to carry one. */
function velocityOf(note: PerformedNote): number {
  return note.velocity ?? NaN;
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
  const out = revise(note);
  const dateChanged = articulateBy(articulation, out);
  return { note: out.done(), dateChanged };
}

/** {@link articulatedBy} as edits of `out`; answers `dateChanged`. */
function articulateBy(articulation: Articulation, out: Revision): boolean {
  const { xmlId } = articulation;
  let dateChanged = false;
  if (articulation.articulationDef !== null)
    dateChanged = articulateByDef(articulation.articulationDef, out);

  if (out.row.datePerf !== null) {
    if (articulation.absoluteDelay !== 0.0) {
      out.set('datePerf', out.row.datePerf + articulation.absoluteDelay);
      modifiedBy(out, xmlId);
      dateChanged = true;
    }
    if (articulation.absoluteDelayMs !== 0.0) {
      out.set('articulationAbsoluteDelayMs', articulation.absoluteDelayMs);
      modifiedBy(out, xmlId);
    }
  }

  if (out.row.durationPerf !== null) {
    const duration = out.row.durationPerf;
    if (articulation.absoluteDurationMs !== null) {
      out.set('articulationAbsoluteDurationMs', articulation.absoluteDurationMs);
      modifiedBy(out, xmlId);
    } else {
      if (articulation.absoluteDuration !== null) {
        out.set('durationPerf', articulation.absoluteDuration);
        modifiedBy(out, xmlId);
      }
      if (articulation.relativeDuration !== 1.0) {
        out.set('durationPerf', duration * articulation.relativeDuration);
        modifiedBy(out, xmlId);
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
        out.set('durationPerf', durNew);
        modifiedBy(out, xmlId);
      }
    }
    if (articulation.absoluteDurationChangeMs !== 0.0) {
      out.set('articulationAbsoluteDurationChangeMs', articulation.absoluteDurationChangeMs);
      modifiedBy(out, xmlId);
    }
  }

  if (out.row.velocity !== null) {
    if (articulation.absoluteVelocity !== null) {
      out.set('velocity', articulation.absoluteVelocity);
      modifiedBy(out, xmlId);
    }
    if (articulation.relativeVelocity !== 1.0) {
      out.set('velocity', velocityOf(out.row) * articulation.relativeVelocity);
      modifiedBy(out, xmlId);
    }
    if (articulation.absoluteVelocityChange !== 0.0) {
      out.set('velocity', velocityOf(out.row) + articulation.absoluteVelocityChange);
      modifiedBy(out, xmlId);
    }
  }

  if (articulation.detuneCents !== 0.0) {
    out.set('detuneCents', articulation.detuneCents);
    modifiedBy(out, xmlId);
  }
  if (articulation.detuneHz !== 0.0) {
    out.set('detuneHz', articulation.detuneHz);
    modifiedBy(out, xmlId);
  }

  return dateChanged;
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
 * `explicit` holds the instructions filed under each note's entry, in instruction order;
 * `defaults` the default def each style switch puts in force, in date order, null where a switch
 * names none or one that does not resolve. The default in force at a row is the last switch dated
 * at or before it, found by a cursor that only moves forward.
 *
 * Postcondition: the rows of `notes`, in order, with only the articulated notes changed;
 * `timingChanged` when any articulation moved a `date.perf`. O(rows + instructions + defaults).
 */
export function articulate(
  notes: PerformedNotes,
  explicit: ReadonlyMap<MsmEntryRecord, readonly Articulation[]>,
  defaults: readonly KeyValue<number, ArticulationModifiers | null>[],
): ArticulatedNotes {
  // One revision a row, for all of a note's articulations, each reading what the last wrote.
  const out = notes.map(revise);
  let timingChanged = false;
  let defaultIndex = 0;
  for (const articulated of out) {
    const note = articulated.row;
    if (!note.isNote) continue;

    const artics = explicit.get(note.entry);
    if (artics !== undefined) {
      for (const artic of artics) timingChanged = articulateBy(artic, articulated) || timingChanged;
      continue;
    }

    // `at(…) ?? Infinity`: no successor means no later switch to advance to.
    if (defaults.length === 0) continue;
    while ((defaults.at(defaultIndex + 1)?.key ?? Infinity) <= note.date) defaultIndex++;
    const def = elementAt(defaults, defaultIndex, 'default articulation').value;
    if (def === null) continue;
    timingChanged = articulateByDef(def, articulated) || timingChanged;
  }
  return { notes: doneAll(out), timingChanged };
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
 * values.
 *
 * RENDERING MATH. Mirrors meico's `ArticulationMap.renderArticulationToMap_millisecondModifiers`
 * statement for statement.
 *
 * Postcondition: `note` with only `millisecondsDate`, `millisecondsDateEnd` and the three
 * `articulation*Ms` slots changed. O(slots).
 */
export function articulatedInMilliseconds(note: PerformedNote): PerformedNote {
  return articulateInMilliseconds(revise(note)).done();
}

/** {@link articulatedInMilliseconds} as edits of `out`, which it returns. */
function articulateInMilliseconds(out: Revision): Revision {
  const note = out.row;
  const { millisecondsDate, millisecondsDateEnd } = note;
  if (millisecondsDate === null) return out;
  let dateNew = millisecondsDate;
  let endNew = millisecondsDateEnd;
  const delay = note.articulationAbsoluteDelayMs;
  if (delay !== null) {
    dateNew += delay;
    out.remove('articulationAbsoluteDelayMs');
  }
  const duration = note.articulationAbsoluteDurationMs;
  if (duration !== null) {
    if (endNew !== null) endNew = dateNew + duration;
    out.remove('articulationAbsoluteDurationMs');
  }
  const change = note.articulationAbsoluteDurationChangeMs;
  if (change !== null) {
    if (endNew !== null) endNew += change;
    out.remove('articulationAbsoluteDurationChangeMs');
  }
  if (endNew !== null && !(dateNew < endNew)) return out;
  out.set('millisecondsDate', dateNew);
  if (endNew !== null) out.set('millisecondsDateEnd', endNew);
  return out;
}

/**
 * Articulation's millisecond half over a table ({@link articulatedInMilliseconds}), every row.
 *
 * Postcondition: the rows of `notes`, in order, each as that function leaves it. O(rows).
 */
export function articulateMilliseconds(notes: PerformedNotes): PerformedNotes {
  return doneAll(notes.map(revise).map(articulateInMilliseconds));
}

/** One `<articulation>` as the symbolic half reads it, beside the record it was read from. */
export interface ArticulationEntry {
  readonly articulation: Articulation;
  /** The instruction, quoted where its date and its referee's disagree. */
  readonly instruction: ArticulationRecord;
}

/** An `<articulationMap>` as the symbolic half reads it. */
export interface ArticulationInstructions {
  /** Per indexed entry, in order, its articulation: null for an entry that is no `<articulation>`. */
  readonly articulations: readonly (ArticulationEntry | null)[];
  /**
   * The default each style switch whose style resolves puts in force, in date order: null where
   * the switch names none, or one its style does not define, which is reported.
   */
  readonly defaults: Reported<readonly KeyValue<number, ArticulationModifiers | null>[]>;
}

/** `instruction` read under the articulation style named `styleName`. O(1). */
function articulationOf(
  instruction: ArticulationRecord,
  date: number,
  styleName: string | null,
  scope: RenderScope,
  report: Report,
): Articulation {
  const definitions = styleDefinitions(scope, 'articulation', styleName, report);
  const name = instruction.nameRef;
  const neutral = NEUTRAL_ARTICULATION_MODIFIERS;
  const numeric = (key: keyof ArticulationModifiers): number | null =>
    parsedNumber(instruction[key]);
  return {
    xmlId: instruction.id,
    date,
    noteid: instruction.noteid === null ? null : instruction.noteid.substring(1),
    articulationDefName: name,
    articulationDef: definitions === null || name === null ? null : (definitions.get(name) ?? null),
    absoluteDuration: numeric('absoluteDuration') ?? neutral.absoluteDuration,
    absoluteDurationChange: numeric('absoluteDurationChange') ?? neutral.absoluteDurationChange,
    relativeDuration: numeric('relativeDuration') ?? neutral.relativeDuration,
    absoluteDurationMs: numeric('absoluteDurationMs') ?? neutral.absoluteDurationMs,
    absoluteDurationChangeMs:
      numeric('absoluteDurationChangeMs') ?? neutral.absoluteDurationChangeMs,
    absoluteVelocityChange: numeric('absoluteVelocityChange') ?? neutral.absoluteVelocityChange,
    absoluteVelocity: numeric('absoluteVelocity') ?? neutral.absoluteVelocity,
    relativeVelocity: numeric('relativeVelocity') ?? neutral.relativeVelocity,
    absoluteDelayMs: numeric('absoluteDelayMs') ?? neutral.absoluteDelayMs,
    absoluteDelay: numeric('absoluteDelay') ?? neutral.absoluteDelay,
    detuneCents: numeric('detuneCents') ?? neutral.detuneCents,
    detuneHz: numeric('detuneHz') ?? neutral.detuneHz,
  };
}

/**
 * `map` read as the symbolic half reads it: each `<articulation>` under the style in scope at
 * its position, and the default each style switch names. The definitions a style holds are
 * reported to `report` the first time the render looks it up. O(entries + styles).
 */
export function readArticulationInstructions(
  map: MapRecord,
  scope: RenderScope,
  report: Report,
): ArticulationInstructions {
  const { entries, styleNames } = mapReadingOf(map);
  const articulations = entries.map(({ instruction, date }, index) =>
    instruction.kind === 'articulation'
      ? {
          articulation: articulationOf(
            instruction,
            date,
            optionAt(styleNames, index, 'style in scope'),
            scope,
            report,
          ),
          instruction,
        }
      : null,
  );
  const switches = filterMap(entries, ({ instruction, date }) =>
    instruction.kind === 'style' ? { instruction, date } : null,
  );
  const styles = switches.map(({ instruction }) =>
    styleDefinitions(scope, 'articulation', instruction.nameRef, report),
  );
  const defaults = reporting((sink) =>
    filterMap(switches, ({ instruction, date }, index) => {
      const definitions = optionAt(styles, index, 'switched style');
      if (definitions === null) return null;
      const name = instruction.defaultArticulation;
      if (name === null) return { key: date, value: null };
      const def = definitions.get(name) ?? null;
      if (def === null)
        sink(
          `attribute ${newAttribute('defaultArticulation', name).toXML()} in style element refers to an unknown articulationDef.`,
        );
      return { key: date, value: def };
    }),
  );
  return { articulations, defaults };
}

/**
 * The symbolic half of articulation over `notes` under `instructions` ({@link articulate}): an
 * instruction with a `@noteid` articulates the first row of that id, reporting a date it
 * disagrees with, one without every note at its date; every other note takes the default in
 * force. O(rows + entries).
 */
export function renderArticulation(
  notes: PerformedNotes,
  instructions: ArticulationInstructions,
  report: Report,
): ArticulatedNotes {
  const explicit = new Map<MsmEntryRecord, Articulation[]>();
  const fileUnder = (note: MsmEntryRecord, articulation: Articulation): void => {
    const filed = explicit.get(note);
    if (filed === undefined) explicit.set(note, [articulation]);
    else filed.push(articulation);
  };
  const rowsById = firstRowsById(notes);
  for (const entry of instructions.articulations) {
    if (entry === null) continue;
    const { articulation } = entry;
    if (articulation.noteid !== null) {
      const referee = rowsById.get(articulation.noteid);
      if (referee === undefined) continue;
      if (referee.date !== articulation.date)
        report(
          `articulation date and referee date do not match!\n    ${elementTextOf(entry.instruction)}\n    ${performedXml(referee)}`,
        );
      fileUnder(referee.entry, articulation);
      continue;
    }
    for (const row of rowsAt(notes, articulation.date))
      if (row.isNote) fileUnder(row.entry, articulation);
  }
  return articulate(notes, explicit, replay(instructions.defaults, report));
}
