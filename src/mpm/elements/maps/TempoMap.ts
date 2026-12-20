import { Element } from '../../../xml/XomTypes.js';
import { discard, elementAt, replay, type Report } from '../../../prelude/index.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { TEMPO_TABLE } from '../../record/tables.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { Tempo } from '../../data/tempo.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import {
  computeDiffTiming,
  readTempoInstructions,
  renderTempo,
  tempoAtDate,
} from '../../render/tempo.js';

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
 * writes them.
 */
const TEMPO: InstructionCodec<AddTempoOptions> = TEMPO_TABLE;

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
 * closed form (the duration is the integral of 1/tempo), so the tempo pass integrates
 * numerically with Simpson's rule. The pass reads the map as a record (`render/tempo.ts`); this
 * class edits the element and reads it through that pass.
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
   * The tempo instruction at `index` (clamped into the map) as the renderer reads it
   * (`readTempoInstructions`), its reading reported to `report`. Null if the entry is not a
   * usable `<tempo>`. O(entries + headers).
   */
  getTempoDataOf(index: number, report: Report = discard): Tempo | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    const { map, scope } = this.renderReading();
    return replay(elementAt(readTempoInstructions(map, scope).tempos, i, 'tempo entry'), report);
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

  /** The tempo in force at `date` (`tempoAtDate`). O(entries + headers). */
  getTempoAt(date: number): number {
    const { map, scope } = this.renderReading();
    return tempoAtDate(readTempoInstructions(map, scope), date);
  }

  /** `notes` timed under this map (`renderTempo`). O(entries + notes + headers). */
  renderTempo(notes: PerformedNotes, ppq: number, report: Report = discard): PerformedNotes {
    return TempoMap.renderTempo(notes, ppq, this, report);
  }

  /** {@link renderTempo} on the performed notes of `map`, written back. */
  renderTempoToMap(map: GenericMap | null, ppq: number, report: Report = discard): void {
    TempoMap.renderTempoToMap(map, ppq, this, report);
  }

  /** `notes` timed under `tempoMap`, or untimed where it is null (`renderTempo`). */
  static renderTempo(
    notes: PerformedNotes,
    ppq: number,
    tempoMap: TempoMap | null,
    report: Report = discard,
  ): PerformedNotes {
    const reading = tempoMap?.renderReading() ?? null;
    return renderTempo(
      notes,
      ppq,
      reading === null ? null : readTempoInstructions(reading.map, reading.scope),
      report,
    );
  }

  /** {@link TempoMap.renderTempo} on the performed notes of `map`, written back. */
  static renderTempoToMap(
    map: GenericMap | null,
    ppq: number,
    tempoMap: TempoMap | null,
    report: Report = discard,
  ): void {
    if (map === null) return;
    writePerformedNotes(map, TempoMap.renderTempo(readPerformedNotes(map), ppq, tempoMap, report));
  }

  /** The milliseconds from `tempo`'s start to `date` (`computeDiffTiming`). */
  static computeDiffTiming(date: number, ppq: number, tempo: Tempo | null): number {
    return computeDiffTiming(date, ppq, tempo);
  }
}
