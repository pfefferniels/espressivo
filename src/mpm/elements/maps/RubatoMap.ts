import { Attribute, Element } from '../../../xml/XomTypes.js';
import { attribute } from '../../../xml/tree.js';
import type { KeyValue } from '../../../supplementary/KeyValue.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import { resolveRubato, rubatoAt, type Rubato, type RubatoDeclaration } from './data/rubato.js';
import { elementAt, mapPresent, optional } from '../../../prelude/index.js';
import { attributeTextOf } from '../../../xml/attributes.js';
import {
  BOOLEAN_CODEC,
  NUMBER_CODEC,
  STRING_CODEC,
  type AttributeField,
} from '../../../xml/attributeTable.js';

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
 * writes them. That order is byte-visible.
 */
const RUBATO: InstructionCodec<AddRubatoOptions> = {
  localName: 'rubato',
  attributes: {
    date: { name: 'date', codec: NUMBER_CODEC, required: true },
    nameRef: { name: 'name.ref', codec: STRING_CODEC, required: false },
    frameLength: { name: 'frameLength', codec: NUMBER_CODEC, required: false },
    intensity: { name: 'intensity', codec: NUMBER_CODEC, required: false },
    lateStart: { name: 'lateStart', codec: NUMBER_CODEC, required: false },
    earlyEnd: { name: 'earlyEnd', codec: NUMBER_CODEC, required: false },
    loop: { name: 'loop', codec: BOOLEAN_CODEC, required: false, writeDefault: false },
    id: { name: 'xml:id', codec: STRING_CODEC, required: false },
  },
};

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
   * Read the rubato instruction at `index` into a {@link Rubato}. Returns null if the
   * entry is not a `<rubato>`, or if no `frameLength` can be determined — without a frame
   * there is nothing to warp, so that case is a hard reject rather than a default.
   *
   * This method says which of the five parameters the *element* declares;
   * {@link resolveRubato} owns what to do about the rest — inherit from the `rubatoDef`,
   * fall back to the identity warp, clamp the window, or reject. "Declares" means carries the
   * attribute, not carries a usable value: `parseFloat` of a malformed value is `NaN`, which
   * is not nullish and therefore still beats the def.
   * `tests/comparison/malformedValues.test.ts` pins that.
   *
   * The `rubatoDef` is resolved only through a style in scope; a `@name.ref` with no style
   * switched on resolves to nothing, and the instruction then stands on its own attributes.
   */
  getRubatoDataOf(index: number): Rubato | null {
    const i = this.resolveEntryIndex(index, RUBATO.localName);
    if (i < 0) return null;
    const entry = this.entryAt(i);
    const e = entry.value;
    const a = RUBATO.attributes;

    const style = this.getStyle('rubato', this.findStyleNameAt(i));
    const nameRef = attributeTextOf(e, a.nameRef.name);
    const def = style === null || nameRef === null ? null : (style.getDef(nameRef) ?? null);

    const declared = <V>(field: AttributeField<V>): V | undefined =>
      optional(mapPresent(attributeTextOf(e, field.name), field.codec.decode));

    const declaration: RubatoDeclaration = {
      frameLength: declared(a.frameLength),
      intensity: declared(a.intensity),
      lateStart: declared(a.lateStart),
      earlyEnd: declared(a.earlyEnd),
      loop: declared(a.loop),
    };

    return resolveRubato(
      {
        startDate: entry.key,
        endDate: this.nextDateOfType(i, RUBATO.localName),
      },
      declaration,
      def,
    );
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

  /**
   * Warp `date.perf` (and the corresponding end dates) of every entry of `map` that
   * falls under a rubato instruction. Mutates the map in place; nothing is returned.
   *
   * `pendingDurations` collects end dates whose notes started inside the span, so that a
   * note's end is warped by the same rubato as its start even though it is reached
   * later. It holds the {@link Attribute} objects themselves rather than indices, which
   * is what lets the deferred pass write straight back without a second lookup. Notes
   * that have a `duration.perf` but no `date.end.perf` get one synthesised here.
   *
   * Both loops `break` rather than `continue` when they run past the end of the span or
   * past the single frame of a non-looping rubato — the entries are date-ordered, so the
   * first one out of range means all the rest are too.
   *
   * The warp itself is {@link rubatoAt}, which used to be a private static here. It moved to
   * `./data/rubato.js`, beside `resolveRubato` and beside the three sibling evaluators, when a
   * caller outside the package needed to know where a rubato puts a note without rendering one
   * — a private copy is how the other three drifted before they were shared.
   */
  renderRubatoToMap(map: GenericMap | null): void {
    if (map === null || this.size() === 0) return;
    const pendingDurations: KeyValue<number, Attribute>[] = [];
    let mapIndex = 0;
    for (let rubIndex = 0; rubIndex < this.size(); ++rubIndex) {
      const rd = this.getRubatoDataOf(rubIndex);
      if (rd === null) continue;
      for (; mapIndex < map.size(); ++mapIndex) {
        const mapEntry = elementAt(map.getAllElements(), mapIndex, 'target entry');
        if (mapEntry.key < rd.startDate) continue;
        if (
          mapEntry.key >= rd.endDate ||
          (!rd.loop && mapEntry.key >= rd.startDate + rd.frameLength)
        )
          break;

        const dateAtt = attribute('date.perf', mapEntry.value);
        if (dateAtt !== null)
          dateAtt.setValue(String(rubatoAt(rd, parseFloat(dateAtt.getValue()))));

        let dateEndAtt = attribute('date.end.perf', mapEntry.value);
        if (dateEndAtt !== null) {
          const endDate = parseFloat(dateEndAtt.getValue());
          pendingDurations.push({ key: endDate, value: dateEndAtt });
          continue;
        }
        const durAtt = attribute('duration.perf', mapEntry.value);
        if (durAtt !== null) {
          const endDate = mapEntry.key + parseFloat(durAtt.getValue());
          dateEndAtt = new Attribute('date.end.perf', String(endDate));
          mapEntry.value.addAttribute(dateEndAtt);
          pendingDurations.push({ key: endDate, value: dateEndAtt });
        }
      }

      // A prefix drain: the entries are date-ordered, so the run that this rubato warps ends
      // at the first one it does not, and the whole run is spliced off in one step.
      let drained = 0;
      for (const pd of pendingDurations) {
        const dateEnd = pd.key;
        if (dateEnd >= rd.endDate || (!rd.loop && dateEnd >= rd.startDate + rd.frameLength)) break;
        if (dateEnd >= rd.startDate) pd.value.setValue(String(rubatoAt(rd, dateEnd)));
        ++drained;
      }
      if (drained > 0) pendingDurations.splice(0, drained);
    }
  }

  static renderRubatoToMap(map: GenericMap | null, rubatoMap: RubatoMap | null): void {
    if (rubatoMap !== null) rubatoMap.renderRubatoToMap(map);
  }
}
