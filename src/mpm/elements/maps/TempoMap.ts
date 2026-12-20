import { Element } from '../../../xml/XomTypes.js';
import { discard, elementAt, type Report } from '../../../prelude/index.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import {
  resolveTempo,
  tempoAt,
  type ConstantTempo,
  type Tempo,
  type TransitioningTempo,
} from './data/tempo.js';
import { attributeTextOf } from '../../../xml/attributes.js';
import { NUMBER_CODEC, NUMBER_OR_STRING_CODEC, STRING_CODEC } from '../../../xml/attributeTable.js';
import {
  computed,
  doneAll,
  readPerformedNotes,
  reviseAll,
  writePerformedNotes,
  type PerformedNote,
  type PerformedNotes,
  type Revision,
} from '../../render/performedNotes.js';

/** An end date waiting for the tempo instruction whose span holds it: the row's index and the date. */
interface PendingEnd {
  readonly row: number;
  readonly endDate: number;
}

// [knowledge] meico reads a performed onset with `parseFloat` of the attribute's value, and the
// value of an absent attribute is the empty string, so an entry without `date.perf` is timed at
// NaN. Every map a render collects is seeded with one; an entry without one reaches here only
// through `renderTempoToMap` on a map the caller did not seed.
function performedOnset(note: PerformedNote): number {
  return note.datePerf === null ? NaN : note.datePerf.value;
}

/**
 * Everything a `<tempo>` element can say, for {@link TempoMap.addTempo} (RULE F5's
 * named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written.
 */
export interface AddTempoOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /**
   * `@bpm`. A number, a style-relative name, or one of the MEI exporter's placeholders — a
   * string is written verbatim, so the wording a document used round-trips.
   */
  readonly bpm: number | string;
  /** `@transition.to`, spelled as {@link bpm} is; absent means a constant tempo. */
  readonly transitionTo?: number | string;
  /** `@meanTempoAt`; absent is the reader's linear ramp. */
  readonly meanTempoAt?: number;
  /**
   * `@beatLength`, as a fraction of a whole note — 0.25 is a quarter note. Always written, and
   * required, because {@link TempoMap.getTempoDataOf} rejects a `<tempo>` that lacks it.
   */
  readonly beatLength: number;
  /** `xml:id` of the tempo element. */
  readonly id?: string;
}

/**
 * The `<tempo>` element: each attribute named once, in the order {@link TempoMap.addTempo}
 * writes them. That order is byte-visible.
 */
const TEMPO: InstructionCodec<AddTempoOptions> = {
  localName: 'tempo',
  attributes: {
    date: { name: 'date', codec: NUMBER_CODEC, required: true },
    bpm: { name: 'bpm', codec: NUMBER_OR_STRING_CODEC, required: true },
    transitionTo: { name: 'transition.to', codec: NUMBER_OR_STRING_CODEC, required: false },
    meanTempoAt: { name: 'meanTempoAt', codec: NUMBER_CODEC, required: false },
    beatLength: { name: 'beatLength', codec: NUMBER_CODEC, required: true },
    id: { name: 'xml:id', codec: STRING_CODEC, required: false },
  },
};

/**
 * An MPM `tempoMap`: the tempo in force across the timeline, and the map that converts
 * symbolic ticks into milliseconds for everything downstream.
 *
 * This is the pivot of the whole rendering pipeline. Maps that run before it work in
 * ticks; maps that run after it (asynchrony, imprecision, the millisecond half of
 * articulation) work in milliseconds and depend on the `milliseconds.date` /
 * `milliseconds.date.end` attributes written here. Nothing may reorder that.
 *
 * A `<tempo>` is either constant or a transition from `bpm` to `transition.to`, bent by
 * `meanTempoAt` — the fraction of the span at which the mean tempo is reached, which
 * becomes the exponent of a power curve. Converting a transition to milliseconds has no
 * closed form (the duration is the integral of 1/tempo), so
 * {@link computeMillisecondsForTempoTransition} integrates numerically with Simpson's
 * rule.
 *
 * Port of meico.mpm.elements.maps.TempoMap
 */
export class TempoMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<tempoMap>`, or one read from an existing element. The empty form is
   * total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createTempoMap(): TempoMap;
  static createTempoMap(xml: Element): Result<TempoMap, MpmParseError>;
  static createTempoMap(xml?: Element): TempoMap | Result<TempoMap, MpmParseError> {
    return xml === undefined
      ? new TempoMap(GenericMap.emptyMapElement('tempoMap'))
      : GenericMap.makeMap(xml, 'TempoMap', (elt) => new TempoMap(elt));
  }

  /**
   * Add a `<tempo>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `TEMPO` table: `date`, `bpm`, `transition.to`,
   * `meanTempoAt`, `beatLength`, `xml:id`, each omitted where the caller supplied nothing.
   *
   * @returns the new entry's index. O(entries).
   */
  addTempo(tempo: AddTempoOptions): number {
    return this.addInstruction(TEMPO, tempo);
  }

  /**
   * Read the tempo instruction at `index` into the {@link Tempo} arm it names, resolving
   * its style-relative names and normalising away the transitions that are not really
   * transitions. Returns null if the entry is not a usable `<tempo>`.
   *
   * The style in scope is found by scanning *backwards* from `index` for the nearest
   * preceding `<style>` — style switches are ordinary dated entries in the same map.
   *
   * The four attributes are handed to {@link resolveTempo}, which owns the three
   * normalisations and the choice of arm.
   */
  getTempoDataOf(index: number, report: Report = discard): Tempo | null {
    const i = this.resolveEntryIndex(index, TEMPO.localName);
    if (i < 0) return null;

    const entry = this.entryAt(i);
    const e = entry.value;
    const { bpm, transitionTo, meanTempoAt, beatLength } = TEMPO.attributes;
    const bpmText = attributeTextOf(e, bpm.name);
    if (bpmText === null) return null;
    const beatLengthText = attributeTextOf(e, beatLength.name);
    if (beatLengthText === null) return null;

    return resolveTempo(
      {
        startDate: entry.key,
        endDate: this.nextDateOfType(i, TEMPO.localName),
        beatLength: beatLength.codec.decode(beatLengthText),
      },
      bpmText,
      attributeTextOf(e, transitionTo.name),
      attributeTextOf(e, meanTempoAt.name),
      this.getStyle('tempo', this.findStyleNameAt(i)),
      report,
    );
  }

  /**
   * The tempo instruction at `index` as the options that would write it — the document as it
   * stands, with nothing resolved and nothing defaulted. Null if the entry is not a `<tempo>`,
   * or lacks `@date`, `@bpm` or `@beatLength`, the three {@link addTempo} requires.
   *
   * The complement of {@link getTempoDataOf}, not a variant of it: that one answers what the
   * renderer will do, this one what the document says. A fitter revising a tempo needs the
   * second — `meanTempoAt="0.5"` and an absent `@meanTempoAt` render identically and are not
   * the same instruction to rewrite.
   */
  getTempoOptionsOf(index: number): AddTempoOptions | null {
    return this.instructionOptionsOf(index, TEMPO);
  }

  /**
   * Patch the `<tempo>` at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written. Patching
   * `date` re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not a `<tempo>`, in which case nothing was written.
   */
  updateTempoAt(index: number, patch: Partial<AddTempoOptions>): boolean {
    return this.updateInstructionAt(index, TEMPO, patch);
  }

  getTempoAt(date: number): number {
    const td = this.getTempoDataAt(date);
    return TempoMap.getTempoAtStatic(date, td);
  }

  /**
   * The tempo governing `date`: the nearest preceding entry that yields usable tempo
   * data, skipping style switches and malformed entries.
   */
  private getTempoDataAt(date: number): Tempo | null {
    for (let i = this.getElementIndexBefore(date); i >= 0; --i) {
      const td = this.getTempoDataOf(i);
      if (td !== null) return td;
    }
    return null;
  }

  /**
   * The instantaneous tempo in bpm at `date`, given the tempo instruction covering it.
   * With no tempo data at all the answer is 100.0 bpm, MPM's default.
   *
   * RENDERING MATH — do not reorder. The position within the span is raised to
   * `exponent` and the result interpolates between `bpm` and `transitionTo`; the
   * `result * (to - bpm) + bpm` form is not interchangeable with the algebraically equal
   * `bpm * (1 - result) + to * result` in floating point.
   *
   * The exponent is computed once, at read time: {@link resolveTempo} puts one on every
   * {@link TransitioningTempo} it builds, so it is not re-derived at each of Simpson's
   * sample points.
   *
   * The non-null arm is {@link tempoAt}, made public and pure so a reader outside this class
   * can evaluate one already-resolved `Tempo` without a map to ask.
   */
  private static getTempoAtStatic(date: number, tempo: Tempo | null): number {
    if (tempo === null) return 100.0;
    return tempoAt(tempo, date);
  }

  /**
   * Time every row of `notes`: `milliseconds.date` and `milliseconds.date.end`, appended. This is
   * the tick ⇒ millisecond conversion the rest of the pipeline builds on.
   *
   * With no tempo instructions at all, every row is timed at MPM's default 100 bpm via
   * {@link computeMillisecondsForNoTempo}, its end from `duration.perf` alone.
   *
   * Otherwise the instructions and the rows are walked **once**, together: the row cursor is
   * declared outside the tempo loop and never rewound, so each row is timed by exactly one tempo
   * instruction. Milliseconds accumulate — a tempo instruction's own start is the previous
   * instruction's start plus the elapsed duration of that previous span (`computeDiffTiming`
   * returns a *difference*, hence the name), so the running sum in `startDateMilliseconds` is what
   * keeps successive tempi continuous. Do not restructure this into two independent passes.
   *
   * `pending` exists because a note can start under one tempo and end under a later one. Such
   * rows are parked and retried against each subsequent instruction; an end date beyond the current
   * span leaves the row pending for the next round. A row with a `duration.perf` but no
   * `date.end.perf` gets one, appended before its end is timed.
   *
   * The walk stops reading instructions once every row is timed, so a malformed instruction past
   * that point is not reported: `report` hears what meico's walk reads.
   *
   * Postcondition: the rows of `notes`, in order, with only `millisecondsDate`,
   * `millisecondsDateEnd`, `dateEndPerf` and `appended` changed. O(rows + instructions), plus a
   * transition's Simpson sum per timed date.
   */
  renderTempo(notes: PerformedNotes, ppq: number, report: Report = discard): PerformedNotes {
    if (this.size() === 0)
      return doneAll(reviseAll(notes).map((row) => TempoMap.timedWithoutTempo(row, ppq)));

    // One revision a row, so a row whose onset and end are timed under different instructions is
    // still copied once.
    const out = reviseAll(notes);
    let row = 0;
    let previous: { readonly tempo: Tempo; readonly startDateMilliseconds: number } | null = null;
    const pending: PendingEnd[] = [];

    for (let tempoIndex = 0; tempoIndex < this.size(); ++tempoIndex) {
      const td = this.getTempoDataOf(tempoIndex, report);
      if (td === null) continue;

      // The `: number` is for the compiler: `previous` is reassigned from this very value one
      // line down, so inferring the type here would be circular.
      const startDateMilliseconds: number =
        previous === null
          ? TempoMap.computeDiffTiming(td.startDate, ppq, null)
          : TempoMap.computeDiffTiming(td.startDate, ppq, previous.tempo) +
            previous.startDateMilliseconds;
      previous = { tempo: td, startDateMilliseconds };

      for (; row < out.length; ++row) {
        const revision = elementAt(out, row, 'performed note');
        const note = revision.row;
        if (note.date > td.endDate) break;

        const date = performedOnset(note);
        const milliseconds =
          note.date <= td.startDate
            ? TempoMap.computeDiffTiming(date, ppq, null)
            : TempoMap.computeDiffTiming(date, ppq, td) + startDateMilliseconds;
        revision.append('millisecondsDate', computed(milliseconds));

        if (note.dateEndPerf !== null) {
          pending.push({ row, endDate: note.dateEndPerf.value });
        } else if (note.durationPerf !== null) {
          const endDate = date + note.durationPerf.value;
          revision.append('dateEndPerf', computed(endDate));
          pending.push({ row, endDate });
        }
      }

      // Resolve the pending ends that fall under this tempo instruction, packing the rest back
      // down to the front of the array in their old order.
      //
      // NOT a prefix drain like rubato's: every entry is examined, because a note ending past
      // this span may sit in front of one ending inside it.
      let kept = 0;
      for (const pd of pending) {
        const { endDate } = pd;
        if (endDate > td.endDate) {
          pending[kept++] = pd;
          continue;
        }
        const milliseconds =
          endDate <= td.startDate
            ? TempoMap.computeDiffTiming(endDate, ppq, null)
            : TempoMap.computeDiffTiming(endDate, ppq, td) + startDateMilliseconds;
        elementAt(out, pd.row, 'performed note').append(
          'millisecondsDateEnd',
          computed(milliseconds),
        );
      }
      pending.length = kept;

      if (row >= out.length && pending.length === 0) break;
    }
    return doneAll(out);
  }

  /** One row timed at MPM's default tempo, its end from `duration.perf` alone. */
  private static timedWithoutTempo(timed: Revision, ppq: number): Revision {
    const note = timed.row;
    const date = performedOnset(note);
    const ms = TempoMap.computeMillisecondsForNoTempo(date, ppq);
    timed.append('millisecondsDate', computed(ms));
    if (note.durationPerf === null) return timed;
    const endDate = date + note.durationPerf.value;
    const endMs = TempoMap.computeMillisecondsForNoTempo(endDate, ppq);
    return timed.append('millisecondsDateEnd', computed(endMs));
  }

  /**
   * {@link renderTempo} on the tree: `map` read into a table, timed and written back, for a map
   * that is not a part render's table. Nothing for a null map.
   */
  renderTempoToMap(map: GenericMap | null, ppq: number, report: Report = discard): void {
    if (map === null) return;
    writePerformedNotes(this.renderTempo(readPerformedNotes(map), ppq, report));
  }

  /**
   * Time `notes` by `tempoMap` ({@link renderTempo}), or, with no tempo map at all, take the
   * performed tick dates as the millisecond dates, each copied as spelled: `milliseconds.date`
   * from `date.perf`, and `milliseconds.date.end` from `date.end.perf`, or, where a row has none
   * but has `date.perf` and `duration.perf`, from their sum, appended as `date.end.perf` first.
   *
   * Postcondition: as {@link renderTempo}'s. O(rows) without a tempo map.
   */
  static renderTempo(
    notes: PerformedNotes,
    ppq: number,
    tempoMap: TempoMap | null,
    report: Report = discard,
  ): PerformedNotes {
    if (tempoMap !== null) return tempoMap.renderTempo(notes, ppq, report);
    return doneAll(reviseAll(notes).map(TempoMap.untimed));
  }

  private static untimed(timed: Revision): Revision {
    const { datePerf, dateEndPerf, durationPerf } = timed.row;
    if (datePerf !== null) timed.append('millisecondsDate', datePerf);
    if (dateEndPerf !== null) return timed.append('millisecondsDateEnd', dateEndPerf);
    if (durationPerf === null || datePerf === null) return timed;
    const dateEnd = computed(datePerf.value + durationPerf.value);
    return timed.append('dateEndPerf', dateEnd).append('millisecondsDateEnd', dateEnd);
  }

  /** {@link renderTempo} on the tree, by `tempoMap` or with none; nothing for a null map. */
  static renderTempoToMap(
    map: GenericMap | null,
    ppq: number,
    tempoMap: TempoMap | null,
    report: Report = discard,
  ): void {
    if (map === null) return;
    writePerformedNotes(TempoMap.renderTempo(readPerformedNotes(map), ppq, tempoMap, report));
  }

  /**
   * The elapsed milliseconds from the start of `tempo`'s span to `date` — a *difference*,
   * not an absolute position on the timeline.
   *
   * The three-way split is the whole reason {@link Tempo} is a sum: a constant tempo is one
   * division, a transition is Simpson's rule over the span, and no tempo at all is MPM's
   * default 100 quarter-bpm.
   */
  static computeDiffTiming(date: number, ppq: number, tempo: Tempo | null): number {
    if (tempo === null) return TempoMap.computeMillisecondsForNoTempo(date, ppq);
    return tempo.kind === 'constant'
      ? TempoMap.computeMillisecondsForConstantTempo(date, ppq, tempo)
      : TempoMap.computeMillisecondsForTempoTransition(date, ppq, tempo);
  }

  private static computeMillisecondsForNoTempo(date: number, ppq: number): number {
    return (600.0 * date) / ppq;
  }
  private static computeMillisecondsForConstantTempo(
    date: number,
    ppq: number,
    tempo: ConstantTempo,
  ): number {
    return (15000.0 * (date - tempo.startDate)) / (tempo.bpm * tempo.beatLength * ppq);
  }
  /**
   * The elapsed milliseconds from the start of a *transitioning* tempo instruction to
   * `date`, by numerical integration of 1/tempo — there is no closed form.
   *
   * This is Simpson's rule: `N` sub-intervals chosen from the span (one per sixteenth
   * note, floored to an even count, minimum 2), the two endpoints weighted 1, the
   * interior even-indexed points weighted 2, the odd-indexed points weighted 4, and the
   * whole sum scaled by `resultConst`.
   *
   * RENDERING MATH — the most order-sensitive code in the cluster, and every millisecond
   * date in the output flows through it. `resultSum` is accumulated in a fixed sequence
   * of `+=` steps; floating-point addition is not associative, so merging the two loops,
   * reversing either, hoisting `2 * k * x`, or replacing the running sum with a
   * `reduce` will silently change the low bits of every timestamp downstream. The `N`
   * computation likewise: `2.0 * Math.floor(... / (ppq / 4))` must keep its exact
   * grouping. Leave all of it alone.
   */
  private static computeMillisecondsForTempoTransition(
    date: number,
    ppq: number,
    tempo: TransitioningTempo,
  ): number {
    let N = 2.0 * Math.floor((date - tempo.startDate) / (ppq / 4));
    if (N === 0.0) N = 2.0;
    const n = N / 2.0;
    const x = (date - tempo.startDate) / N;
    const resultConst = ((date - tempo.startDate) * 5000.0) / (N * tempo.beatLength * ppq);
    let resultSum = 1.0 / tempo.bpm + 1.0 / TempoMap.getTempoAtStatic(date, tempo);
    for (let k = 1; k < n; ++k)
      resultSum += 2.0 / TempoMap.getTempoAtStatic(tempo.startDate + 2 * k * x, tempo);
    for (let k = 1; k <= n; ++k)
      resultSum += 4.0 / TempoMap.getTempoAtStatic(tempo.startDate + (2 * k - 1) * x, tempo);
    return resultConst * resultSum;
  }
}
