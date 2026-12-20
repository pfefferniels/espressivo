import { Element } from '../../../xml/XomTypes.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { RUBATO_TABLE } from '../../record/tables.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { Rubato, RubatoDeclaration } from '../../data/rubato.js';
import { discard, optionAt } from '../../../prelude/index.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import {
  readRubatoInstructions,
  renderRubato,
  rubatosOf,
  type RubatoInstructions,
} from '../../render/rubato.js';

/**
 * Everything a `<rubato>` element can say, for {@link RubatoMap.addRubato} (RULE F5's
 * named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written, and the `rubatoDef` named by {@link nameRef} then supplies it.
 * Mentioning `intensity`, `lateStart` or `earlyEnd` at all overrides the def for that
 * parameter, including where the value given is the identity warp.
 */
export interface AddRubatoOptions extends RubatoDeclaration {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /** `@name.ref` — the `rubatoDef` in the style currently in scope, to inherit from. */
  readonly nameRef?: string;
  /** `xml:id` of the rubato element. */
  readonly id?: string;
}

/**
 * The `<rubato>` element: each attribute named once, in the order {@link RubatoMap.addRubato}
 * writes them.
 */
const RUBATO: InstructionCodec<AddRubatoOptions> = RUBATO_TABLE;

/**
 * An MPM `rubatoMap`: expressive push and pull of the timing, applied as a repeating
 * warp of the symbolic dates.
 *
 * Rubato works in the **tick** domain, before the tempo map converts to milliseconds —
 * it moves `date.perf` and `date.end.perf`, and the resulting timestamps fall out of the
 * tempo conversion later. A rubato is defined over a frame of `frameLength` ticks; with
 * `loop` the frame repeats until the next instruction, without it the rubato applies to
 * one frame only and the rest of the span is left unwarped.
 *
 * Port of meico.mpm.elements.maps.RubatoMap
 */
export class RubatoMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<rubatoMap>`, or one read from an existing element. The empty form is
   * total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createRubatoMap(): RubatoMap;
  static createRubatoMap(xml: Element): Result<RubatoMap, MpmParseError>;
  static createRubatoMap(xml?: Element): RubatoMap | Result<RubatoMap, MpmParseError> {
    return xml === undefined
      ? new RubatoMap(GenericMap.emptyMapElement('rubatoMap'))
      : GenericMap.makeMap(xml, 'RubatoMap', (elt) => new RubatoMap(elt));
  }

  /**
   * Add a `<rubato>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `RUBATO` table: `date`, `name.ref`,
   * `frameLength`, `intensity`, `lateStart`, `earlyEnd`, `loop`, `xml:id`, each omitted where the
   * caller supplied nothing — except `loop`, which defaults to false, as {@link resolveRubato}
   * reads an absent one.
   *
   * @returns the new entry's index. O(entries).
   */
  addRubato(rubato: AddRubatoOptions): number {
    return this.addInstruction(RUBATO, rubato);
  }

  /**
   * The rubato instruction at `index` (clamped into the map) as the renderer reads it
   * (`readRubatoInstructions`). Null if the entry is not a usable `<rubato>`.
   * O(entries + headers).
   */
  getRubatoDataOf(index: number): Rubato | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    return optionAt(this.instructions().rubatos, i, 'rubato entry');
  }

  /** This map read as the rubato pass reads it. O(entries + headers). */
  private instructions(): RubatoInstructions {
    const { map, scope } = this.renderReading();
    return readRubatoInstructions(map, scope, discard);
  }

  /**
   * The rubato instruction at `index` as the options that would write it — the document as it
   * stands, with nothing inherited and nothing defaulted. Null if the entry is not a `<rubato>`
   * or lacks `@date`; unlike {@link getRubatoDataOf} a missing `frameLength` is no reason to
   * refuse, because a `<rubato name.ref="…">` that leaves every number to its def is a document
   * {@link addRubato} can write and this method has to be able to hand back.
   *
   * The complement of {@link getRubatoDataOf}, not a variant of it: that one answers what the
   * renderer will do, this one what the document says. The difference is the whole of the
   * def-inheritance rule — an `intensity` inherited from the `rubatoDef` and one spelled out on
   * the element render the same and are not the same instruction to rewrite, and only this
   * method can tell them apart.
   *
   * `loop` comes back as `false` where the caller supplied nothing, since {@link addRubato}
   * writes the attribute unconditionally.
   */
  getRubatoOptionsOf(index: number): AddRubatoOptions | null {
    return this.instructionOptionsOf(index, RUBATO);
  }

  /**
   * Patch the `<rubato>` at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written. Patching `date`
   * re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * `loop: undefined` removes an attribute {@link addRubato} always writes. The meaning is
   * unchanged — {@link resolveRubato} reads an absent `loop` as false — but the bytes are not.
   *
   * @returns false if the entry is not a `<rubato>`, in which case nothing was written.
   */
  updateRubatoAt(index: number, patch: Partial<AddRubatoOptions>): boolean {
    return this.updateInstructionAt(index, RUBATO, patch);
  }

  /** The readable rubatos of this map, in order (`rubatosOf`). O(entries + headers). */
  getRubatos(): readonly Rubato[] {
    return rubatosOf(this.instructions());
  }

  /** `notes` displaced by this map (`renderRubato`). O(notes + entries + headers). */
  renderRubato(notes: PerformedNotes): PerformedNotes {
    return renderRubato(notes, this.instructions());
  }

  /**
   * {@link renderRubato} on the tree: `map` read into a table, warped and written back, for a
   * map that is not a part render's table.
   */
  renderRubatoToMap(map: GenericMap | null): void {
    if (map === null || this.size() === 0) return;
    writePerformedNotes(map, this.renderRubato(readPerformedNotes(map)));
  }

  static renderRubatoToMap(map: GenericMap | null, rubatoMap: RubatoMap | null): void {
    if (rubatoMap !== null) rubatoMap.renderRubatoToMap(map);
  }
}
