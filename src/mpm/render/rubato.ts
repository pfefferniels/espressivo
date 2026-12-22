import { elementAt, filterMap, optional, optionAt, type Report } from '../../prelude/index.js';
import type { AttributeCodec } from '../../xml/attributeTable.js';
import type { MapRecord } from '../record/document.js';
import type { Field } from '../../fields/fields.js';
import { lenientValue } from '../../fields/read.js';
import { RUBATO_TABLE } from '../record/tables.js';
import { resolveRubato, rubatoAt, type Rubato } from '../data/rubato.js';
import { mapReadingOf, nextDatesOf } from './mapReading.js';
import { styleDefinitions, type RenderScope } from './scope.js';
import { doneAll, revise, type PerformedNotes } from './performedNotes.js';

/** A `<rubatoMap>` as the rubato pass reads it. */
export interface RubatoInstructions {
  /** How many entries the map indexes, of any kind: a map of none leaves the notes alone. */
  readonly size: number;
  /**
   * Per indexed entry, in order, its rubato: null for an entry that is no `<rubato>`, or one
   * whose frame length neither it nor the `<rubatoDef>` it names declares.
   */
  readonly rubatos: readonly (Rubato | null)[];
}

/**
 * `map` read as the rubato pass reads it: each `<rubato>`'s declared attributes, read as their
 * codecs read any text, over the `<rubatoDef>` its `@name.ref` names in the style in scope. The
 * definitions a style holds are reported to `report` the first time the render looks it up.
 * O(entries + styles).
 */
export function readRubatoInstructions(
  map: MapRecord,
  scope: RenderScope,
  report: Report,
): RubatoInstructions {
  const { entries, styleNames } = mapReadingOf(map);
  const ends = nextDatesOf(entries, 'rubato');
  const declared = <V>(codec: AttributeCodec<V>, field: Field<V>): V | undefined =>
    optional(lenientValue(codec, field));
  const { attributes } = RUBATO_TABLE;
  return {
    size: entries.length,
    rubatos: entries.map(({ instruction, date }, index) => {
      if (instruction.kind !== 'rubato') return null;
      const definitions = styleDefinitions(
        scope,
        'rubato',
        optionAt(styleNames, index, 'style in scope'),
        report,
      );
      const nameRef = instruction.nameRef;
      const def =
        definitions === null || nameRef === null ? null : (definitions.get(nameRef) ?? null);
      return resolveRubato(
        { startDate: date, endDate: elementAt(ends, index, 'rubato span end') },
        {
          frameLength: declared(attributes.frameLength.codec, instruction.frameLength),
          intensity: declared(attributes.intensity.codec, instruction.intensity),
          lateStart: declared(attributes.lateStart.codec, instruction.lateStart),
          earlyEnd: declared(attributes.earlyEnd.codec, instruction.earlyEnd),
          loop: declared(attributes.loop.codec, instruction.loop),
        },
        def,
      );
    }),
  };
}

/** The readable rubatos of `instructions`, in order. O(entries). */
function rubatosOf(instructions: RubatoInstructions): readonly Rubato[] {
  return filterMap(instructions.rubatos, (rubato) => rubato);
}

/** `notes` displaced by `instructions`; a map of no entries leaves them alone. O(notes + entries). */
export function renderRubato(
  notes: PerformedNotes,
  instructions: RubatoInstructions,
): PerformedNotes {
  return instructions.size === 0 ? notes : rubatoNotes(notes, rubatosOf(instructions));
}

/**
 * Rubato over a table of performed notes: the performed dates of every entry under a rubato
 * instruction, warped. Pure: rows in, rows out.
 *
 * RENDERING MATH. The walk is meico's `RubatoMap.renderRubatoToMap`, cursor for cursor: which
 * rows the cursor passes, where it stops, and which instruction a pending end date is warped by
 * decide every date, so the loops keep the reference's shape.
 */
// [knowledge] The pending ends are drained as a prefix, as meico drains them, although that leaves
// a short note's end queued behind a longer one's unwarped while its onset is warped. Performances
// are fitted against that timing: warping every end moved 32 ends of welte225.org's Träumerei as
// published, by up to 155 ms. espressivo departs from meico's rendering only where meico's output
// is invalid (PARITY.md §1).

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
 * prefix. A row with a `duration.perf` but no `date.end.perf` gets one from its symbolic date and
 * that duration.
 *
 * Postcondition: the rows of `notes`, in order, with only `datePerf` and `dateEndPerf` changed.
 * O(rows + rubatos).
 */
export function rubatoNotes(notes: PerformedNotes, rubatos: readonly Rubato[]): PerformedNotes {
  // One revision a row: a row's onset and end may be warped by different instructions.
  const out = notes.map(revise);
  const pending: PendingEnd[] = [];
  let row = 0;
  for (const rd of rubatos) {
    for (; row < out.length; ++row) {
      const revision = elementAt(out, row, 'performed note');
      const note = revision.row;
      if (note.date < rd.startDate) continue;
      if (note.date >= rd.endDate || (!rd.loop && note.date >= rd.startDate + rd.frameLength))
        break;

      if (note.datePerf !== null) revision.set('datePerf', rubatoAt(rd, note.datePerf));

      if (note.dateEndPerf !== null) {
        pending.push({ row, endDate: note.dateEndPerf });
      } else if (note.durationPerf !== null) {
        const endDate = note.date + note.durationPerf;
        revision.set('dateEndPerf', endDate);
        pending.push({ row, endDate });
      }
    }

    // A prefix drain: the entries are date-ordered, so the run that this rubato warps ends at the
    // first one it does not, and the whole run is spliced off in one step.
    let drained = 0;
    for (const { row: end, endDate } of pending) {
      if (endDate >= rd.endDate || (!rd.loop && endDate >= rd.startDate + rd.frameLength)) break;
      if (endDate >= rd.startDate)
        elementAt(out, end, 'performed note').set('dateEndPerf', rubatoAt(rd, endDate));
      ++drained;
    }
    if (drained > 0) pending.splice(0, drained);
  }
  return doneAll(out);
}
