import { elementAt, filterMap, optionAt, type Report } from '../../prelude/index.js';
import { accentuationAt } from '../record/definitions.js';
import type { MapRecord } from '../record/document.js';
import { lenientValue } from '../../fields/read.js';
import { ACCENTUATION_PATTERN_TABLE } from '../record/tables.js';
import { mapReadingOf, nextDatesOf } from './mapReading.js';
import { styleDefinitions, type RenderScope } from './scope.js';
import { MissingNodeError } from '../../xml/errors.js';
import { dynamicsAt, type Dynamics } from '../elements/maps/data/dynamics.js';
import type { MetricalAccentuation } from '../elements/maps/data/metricalAccentuation.js';
import {
  doneAll,
  revise,
  type PerformedNote,
  type PerformedNotes,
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

/** A note's velocity where no dynamics instruction gives one. */
export const DEFAULT_VELOCITY = 100;

/**
 * Every note at {@link DEFAULT_VELOCITY}, every other entry as it was: a part with no
 * `dynamicsMap` in force. O(rows).
 */
export function defaultVelocities(notes: PerformedNotes): PerformedNotes {
  return notes.map((note) => (note.isNote ? { ...note, velocity: DEFAULT_VELOCITY } : note));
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
 * the cursor passes over in front of a sub-note span keeps the velocity it had, or none.
 *
 * Postcondition: the rows of `notes`, in order, with only `velocity` changed. O(rows + spans).
 */
export function dynamicsVelocities(
  notes: PerformedNotes,
  spans: readonly DynamicsSpan[],
): PerformedNotes {
  const out = notes.map(revise);
  let row = 0;
  for (const { dynamics: d, subNote } of spans) {
    if (subNote) {
      for (; row < out.length; ++row) {
        const revision = elementAt(out, row, 'performed note');
        const note = revision.row;
        if (note.date < d.startDate || !note.isNote) continue;
        if (note.date >= d.endDate) break;
        revision.set('velocity', DEFAULT_VELOCITY);
      }
      continue;
    }
    for (; row < out.length; ++row) {
      const revision = elementAt(out, row, 'performed note');
      const note = revision.row;
      if (!note.isNote) continue;
      if (note.date < d.startDate) {
        revision.set('velocity', DEFAULT_VELOCITY);
        continue;
      }
      if (note.date >= d.endDate) break;
      revision.set('velocity', dynamicsAt(d, note.date));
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
 * velocity is accented, a `<rest>` included; one without is skipped.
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
    let patternLengthTicks = (def.length * ppq4) / tsDenominator;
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
        patternLengthTicks = (def.length * ppq4) / tsDenominator;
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
      const accentuation = accentuationAt(def, beat);
      out[row] = { ...note, velocity: velocity + accentuation * md.scale };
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
 * order a `GenericMap` would index them. A note whose stand-in came back with a velocity takes it;
 * the rest are unchanged.
 *
 * Precondition: `loudness` returns the rows it is given, in order, with only `velocity` changed.
 * Postcondition: the rows of `notes`, in order, with only `velocity` changed.
 * O(rows + figure²), plus `loudness`.
 */
export function figureVelocities(
  notes: PerformedNotes,
  loudness: (standIns: PerformedNotes) => PerformedNotes,
): PerformedNotes {
  const standIns = filterMap(notes, (note) =>
    note.anchorDate === null ? null : { ...note, velocity: null, date: note.anchorDate },
  );
  if (standIns.length === 0) return notes;
  const loud = new Map(
    filterMap(loudness(inMapOrder(standIns)), ({ element, velocity }) =>
      velocity === null ? null : ([element, velocity] as const),
    ),
  );
  return notes.map((note) => {
    const velocity = loud.get(note.element);
    return velocity === undefined ? note : { ...note, velocity };
  });
}

/** A `<metricalAccentuationMap>` as the accentuation pass reads it. */
export interface AccentuationInstructions {
  /** How many entries the map indexes, of any kind: a map of none leaves the notes alone. */
  readonly size: number;
  /**
   * Per indexed entry, in order, its pattern: null for an entry that is no
   * `<accentuationPattern>`, lacks `@name.ref` or `@scale`, or has no style in scope.
   */
  readonly patterns: readonly (MetricalAccentuation | null)[];
}

/**
 * `map` read as the accentuation pass reads it: each `<accentuationPattern>` with the pattern its
 * `@name.ref` names in the style in scope, its `@scale` read as its codec reads any text, `@loop`
 * true only where it says so and `@stickToMeasures` false only where it says so. The definitions
 * a style holds are reported to `report` the first time the render looks it up.
 * O(entries + styles).
 */
export function readAccentuationInstructions(
  map: MapRecord,
  scope: RenderScope,
  report: Report,
): AccentuationInstructions {
  const { entries, styleNames } = mapReadingOf(map);
  const ends = nextDatesOf(entries, 'accentuationPattern');
  return {
    size: entries.length,
    patterns: entries.map(({ instruction, date }, index) => {
      if (instruction.kind !== 'accentuationPattern') return null;
      const name = instruction.accentuationPatternDefName;
      if (name === null || instruction.scale === null) return null;
      const definitions = styleDefinitions(
        scope,
        'metricalAccentuation',
        optionAt(styleNames, index, 'style in scope'),
        report,
      );
      if (definitions === null) return null;
      return {
        startDate: date,
        endDate: elementAt(ends, index, 'accentuation span end'),
        accentuationPatternDefName: name,
        accentuationPatternDef: definitions.get(name) ?? null,
        scale: lenientValue(ACCENTUATION_PATTERN_TABLE.attributes.scale.codec, instruction.scale),
        loop: instruction.loop === true,
        stickToMeasures:
          instruction.stickToMeasures === null || instruction.stickToMeasures === true,
      };
    }),
  };
}

/** The readable patterns of `instructions`, in order. O(entries). */
export function accentuationPatternsOf(
  instructions: AccentuationInstructions,
): readonly MetricalAccentuation[] {
  return filterMap(instructions.patterns, (pattern) => pattern);
}

/**
 * `notes` accented under `instructions` ({@link accentuate}); a map of no entries leaves them
 * alone. O(rows + entries + time signatures).
 */
export function renderAccentuation(
  notes: PerformedNotes,
  instructions: AccentuationInstructions,
  timeSignatures: readonly TimeSignature[],
  ppq: number,
): PerformedNotes {
  if (instructions.size === 0) return notes;
  return accentuate(notes, accentuationPatternsOf(instructions), timeSignatures, ppq);
}
