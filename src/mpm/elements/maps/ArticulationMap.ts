import { Attribute, Element } from '../../../xml/XomTypes.js';
import { MPM_NAMESPACE } from '../../names.js';
import { discard, optionAt, type Report } from '../../../prelude/index.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { ARTICULATION_TABLE } from '../../record/tables.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { Articulation } from '../../data/articulation.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import {
  articulateMilliseconds,
  readArticulationInstructions,
  renderArticulation,
  type ArticulatedNotes,
  type ArticulationInstructions,
} from '../../render/articulation.js';

/**
 * Everything {@link ArticulationMap.addArticulation} can write into an `<articulation>`
 * element (RULE F5's named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written.
 *
 * All twelve modifiers {@link Articulation} reads are writable. Absence is not neutrality: an
 * unmentioned modifier writes no attribute, which is not the same document as one spelling out
 * the neutral value, even though the two render alike.
 */
export interface AddArticulationOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /** `@name.ref` — the `articulationDef` in the style currently in scope. Always written. */
  readonly nameRef: string;
  /**
   * `@noteid`, written verbatim. The reader strips the leading `#`, so supply it with one:
   * the attribute holds an XML reference where the score is keyed by bare ids.
   */
  readonly noteid?: string;
  /** `@absoluteDuration`, in ticks. */
  readonly absoluteDuration?: number;
  /** `@absoluteDurationChange`, in ticks. */
  readonly absoluteDurationChange?: number;
  /** `@relativeDuration`, a factor. */
  readonly relativeDuration?: number;
  /** `@absoluteDurationMs`, in milliseconds. */
  readonly absoluteDurationMs?: number;
  /** `@absoluteDurationChangeMs`, in milliseconds. */
  readonly absoluteDurationChangeMs?: number;
  /** `@absoluteDelay`, in ticks. */
  readonly absoluteDelay?: number;
  /** `@absoluteDelayMs`, in milliseconds. */
  readonly absoluteDelayMs?: number;
  /** `@absoluteVelocity`, a MIDI velocity. */
  readonly absoluteVelocity?: number;
  /** `@absoluteVelocityChange`, in velocity units. */
  readonly absoluteVelocityChange?: number;
  /** `@relativeVelocity`, a factor. */
  readonly relativeVelocity?: number;
  /** `@detuneCents`, in cents. */
  readonly detuneCents?: number;
  /** `@detuneHz`, in hertz. */
  readonly detuneHz?: number;
  /** `xml:id` of the articulation element. */
  readonly id?: string;
}

/**
 * The `<articulation>` element: each attribute named once, in the order
 * {@link ArticulationMap.addArticulation} writes them.
 */
const ARTICULATION: InstructionCodec<AddArticulationOptions> = ARTICULATION_TABLE;

/**
 * An MPM `articulationMap`: staccato, accent, tenuto and the rest — per-note changes to
 * duration, velocity, onset and tuning.
 *
 * This map renders in two passes, and the split is not optional. Tick-domain
 * modifiers are applied by
 * {@link ArticulationMap.renderArticulationToMap_noMillisecondModifiers} before the
 * tempo map runs; millisecond-domain modifiers cannot be, because milliseconds do not
 * exist yet, so they are parked on the notes as `articulation.*Ms` attributes and
 * consumed afterwards by
 * {@link ArticulationMap.renderArticulationToMap_millisecondModifiers}. See
 * {@link Articulation} for the field-by-field division.
 *
 * An `<articulation>` either names a single note through `noteid` or, with no `noteid`,
 * applies to every note at its date. Notes matched by neither fall back to the
 * `defaultArticulation` of the style in force, if it declares one.
 *
 * Port of meico.mpm.elements.maps.ArticulationMap
 */
export class ArticulationMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<articulationMap>`, or one read from an existing element. The empty form
   * is total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createArticulationMap(): ArticulationMap;
  static createArticulationMap(xml: Element): Result<ArticulationMap, MpmParseError>;
  static createArticulationMap(
    xml?: Element,
  ): ArticulationMap | Result<ArticulationMap, MpmParseError> {
    return xml === undefined
      ? new ArticulationMap(GenericMap.emptyMapElement('articulationMap'))
      : GenericMap.makeMap(xml, 'ArticulationMap', (elt) => new ArticulationMap(elt));
  }

  /**
   * Add an `<articulation>`, with any of the twelve modifiers {@link Articulation} reads, after
   * every entry already at its date.
   *
   * Attributes are written in the order of the `ARTICULATION` table: `date`, `name.ref`,
   * `noteid`, then the modifiers — `absoluteDuration`, `absoluteDurationChange`,
   * `relativeDuration`, `absoluteDurationMs`, `absoluteDurationChangeMs`, `absoluteDelay`,
   * `absoluteDelayMs`, `absoluteVelocity`, `absoluteVelocityChange`, `relativeVelocity`,
   * `detuneCents`, `detuneHz` — and `xml:id` last, each omitted where the caller supplied
   * nothing.
   *
   * @returns the new entry's index. O(entries).
   */
  addArticulation(articulation: AddArticulationOptions): number {
    return this.addInstruction(ARTICULATION, articulation);
  }

  addArticulationStyleSwitch(
    date: number,
    styleName: string,
    defaultArticulation?: string | null,
    id?: string | null,
  ): number {
    const e = new Element('style', MPM_NAMESPACE);
    e.addAttribute(new Attribute('date', String(date)));
    e.addAttribute(new Attribute('name.ref', styleName));
    if (defaultArticulation !== null && defaultArticulation !== undefined)
      e.addAttribute(new Attribute('defaultArticulation', defaultArticulation));
    if (id !== null && id !== undefined)
      e.addAttribute(new Attribute('xml:id', 'http://www.w3.org/XML/1998/namespace', id));
    return this.insertElement({ key: date, value: e }, true);
  }

  /**
   * The articulation instruction at `index` (clamped into the map) as the renderer reads it
   * (`readArticulationInstructions`). Null if the entry is not an `<articulation>`.
   * O(entries + headers).
   */
  getArticulationDataOf(index: number): Articulation | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    return (
      optionAt(this.instructions().articulations, i, 'articulation entry')?.articulation ?? null
    );
  }

  /** This map read as the symbolic half of articulation reads it. O(entries + headers). */
  private instructions(): ArticulationInstructions {
    const { map, scope } = this.renderReading();
    return readArticulationInstructions(map, scope, discard);
  }

  /**
   * The articulation at `index` as the options that would write it — the document as it stands,
   * with no def resolved and no modifier defaulted. Null if the entry is not an
   * `<articulation>`, or lacks `@date` or `@name.ref`, which {@link addArticulation} requires.
   *
   * The complement of {@link getArticulationDataOf}, not a variant of it: that one answers what
   * the renderer will do, this one what the document says. Two differences follow from that.
   * An absent modifier is `undefined` here and its neutral there, so a caller revising an
   * articulation can tell `relativeDuration="1"` from an articulation that leaves the def alone.
   * And `@noteid` comes back verbatim, `#` and all — the reader for the renderer strips it
   * because the map is keyed by bare ids, but the attribute is what `addArticulation` was given
   * and what it has to be handed back.
   */
  getArticulationOptionsOf(index: number): AddArticulationOptions | null {
    return this.instructionOptionsOf(index, ARTICULATION);
  }

  /**
   * Patch the `<articulation>` at `index` in place: a field the patch omits is left alone, one
   * it carries as `undefined` has its attribute removed, anything else is written. Patching
   * `date` re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not an `<articulation>`, in which case nothing was written.
   */
  updateArticulationAt(index: number, patch: Partial<AddArticulationOptions>): boolean {
    return this.updateInstructionAt(index, ARTICULATION, patch);
  }

  /**
   * Pass one of two over a table (`renderArticulation`): apply every tick-domain articulation to
   * `notes`, and park the millisecond ones for later (see the class doc).
   *
   * Explicit articulations are filed under the note they target (one note can collect several):
   * by `noteid`, the first row carrying that id, reporting a date that does not match the
   * note's; without one, every note at the instruction's date. The style switches are resolved into a date-ordered list of default
   * defs, reporting a `defaultArticulation` that names no def. {@link articulate} then walks the
   * table once: a note with explicit articulations gets those and *only* those, every other note
   * the default in force.
   *
   * Postcondition: the rows of `notes`, in order, with only the articulated notes changed, and
   * whether any `date.perf` moved. O(rows + instructions × log rows).
   */
  renderArticulation(notes: PerformedNotes, report: Report = discard): ArticulatedNotes {
    return renderArticulation(notes, this.instructions(), report);
  }

  /**
   * {@link renderArticulation} on the tree: `map` read into a table, articulated, written back,
   * and re-sorted when an onset moved, for a map that is not a part render's table.
   *
   * The re-sort keys on `@date`, which articulation never writes, so it moves nothing on a map
   * whose index is in date order; it is kept for a caller that edited `@date` before.
   */
  renderArticulationToMap_noMillisecondModifiers(
    map: GenericMap | null,
    report: Report = discard,
  ): void {
    if (map === null) return;
    const { notes, timingChanged } = this.renderArticulation(readPerformedNotes(map), report);
    writePerformedNotes(map, notes);
    if (timingChanged) map.sort();
  }

  static renderArticulationToMap_noMillisecondModifiers(
    map: GenericMap,
    articulationMap: ArticulationMap,
    report: Report = discard,
  ): void {
    articulationMap.renderArticulationToMap_noMillisecondModifiers(map, report);
  }

  /**
   * Pass two of two on the tree: the `articulation.*Ms` modifiers pass one parked on `map`'s
   * entries folded into their millisecond dates and removed ({@link articulateMilliseconds}),
   * through a table read from `map` and written back. Nothing for a null map.
   */
  renderArticulationToMap_millisecondModifiers(map: GenericMap | null): void {
    if (map === null) return;
    writePerformedNotes(map, articulateMilliseconds(readPerformedNotes(map)));
  }

  static renderArticulationToMap_millisecondModifiers(
    map: GenericMap | null,
    articulationMap: ArticulationMap | null,
  ): void {
    if (articulationMap !== null) articulationMap.renderArticulationToMap_millisecondModifiers(map);
  }
}
