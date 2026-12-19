import type { Element } from '../../../xml/XomTypes.js';
import { filterMap } from '../../../prelude/index.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { MetricalAccentuation } from './data/metricalAccentuation.js';
import { attributeTextOf } from '../../../xml/attributes.js';
import { BOOLEAN_CODEC, NUMBER_CODEC, STRING_CODEC } from '../../../xml/attributeTable.js';
import {
  readPerformedNotes,
  readTimeSignatures,
  writePerformedNotes,
  type PerformedNotes,
  type TimeSignature,
} from '../../render/performedNotes.js';
import { accentuate } from '../../render/velocity.js';

/**
 * Everything an `<accentuationPattern>` element can say, for
 * {@link MetricalAccentuationMap.addAccentuationPattern} (RULE F5's named-parameter shape,
 * applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written.
 */
export interface AddAccentuationPatternOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /**
   * `@name.ref` — the `accentuationPatternDef` holding the per-beat values. Always written,
   * and required, because {@link MetricalAccentuationMap.getMetricalAccentuationDataOf}
   * rejects an `<accentuationPattern>` that lacks it.
   */
  readonly accentuationPatternDefName: string;
  /** `@scale`, the factor the def's accentuations are multiplied by. Always written. */
  readonly scale: number;
  /** `@loop`; absent means the pattern stops after one length of it. */
  readonly loop?: boolean;
  /** `@stickToMeasures`; absent is the reader's `true`, re-aligning the pattern at each barline. */
  readonly stickToMeasures?: boolean;
  /** `xml:id` of the accentuationPattern element. */
  readonly id?: string;
}

/**
 * The `<accentuationPattern>` element: each attribute named once, in the order
 * {@link MetricalAccentuationMap.addAccentuationPattern} writes them. That order is
 * byte-visible.
 */
const ACCENTUATION_PATTERN: InstructionCodec<AddAccentuationPatternOptions> = {
  localName: 'accentuationPattern',
  attributes: {
    date: { name: 'date', codec: NUMBER_CODEC, required: true },
    accentuationPatternDefName: { name: 'name.ref', codec: STRING_CODEC, required: true },
    scale: { name: 'scale', codec: NUMBER_CODEC, required: true },
    loop: { name: 'loop', codec: BOOLEAN_CODEC, required: false },
    stickToMeasures: { name: 'stickToMeasures', codec: BOOLEAN_CODEC, required: false },
    id: { name: 'xml:id', codec: STRING_CODEC, required: false },
  },
};

/**
 * An MPM `metricalAccentuationMap`: the emphasis pattern of the metre — the reason a
 * downbeat sounds stronger than an offbeat.
 *
 * Each `<accentuationPattern>` points at an `accentuationPatternDef` holding the actual
 * per-beat accentuation values, and this map only places that pattern on the timeline.
 * Rendering adds `accentuation * scale` to each note's existing `velocity`, so it must
 * run *after* the dynamics map has established one.
 *
 * Port of meico.mpm.elements.maps.MetricalAccentuationMap
 */
export class MetricalAccentuationMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<metricalAccentuationMap>`, or one read from an existing element. The
   * empty form is total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createMetricalAccentuationMap(): MetricalAccentuationMap;
  static createMetricalAccentuationMap(
    xml: Element,
  ): Result<MetricalAccentuationMap, MpmParseError>;
  static createMetricalAccentuationMap(
    xml?: Element,
  ): MetricalAccentuationMap | Result<MetricalAccentuationMap, MpmParseError> {
    return xml === undefined
      ? new MetricalAccentuationMap(GenericMap.emptyMapElement('metricalAccentuationMap'))
      : GenericMap.makeMap(
          xml,
          'MetricalAccentuationMap',
          (elt) => new MetricalAccentuationMap(elt),
        );
  }

  /**
   * Add an `<accentuationPattern>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `ACCENTUATION_PATTERN` table: `date`,
   * `name.ref`, `scale`, `loop`, `stickToMeasures`, `xml:id`, the last three omitted where the
   * caller supplied nothing. `loop="false"` and `stickToMeasures="false"` are written where they
   * are supplied as `false`, which is not the same document as leaving them out even though it
   * renders the same.
   *
   * The positional form is the older one and writes exactly what the options form writes; only
   * the options form can carry an `xml:id`.
   *
   * @returns the new entry's index. O(entries).
   */
  addAccentuationPattern(options: AddAccentuationPatternOptions): number;
  addAccentuationPattern(
    date: number,
    accentuationPatternDefName: string,
    scale: number,
    loop?: boolean,
    stickToMeasures?: boolean,
  ): number;
  addAccentuationPattern(
    ...args:
      | [options: AddAccentuationPatternOptions]
      | [
          date: number,
          accentuationPatternDefName: string,
          scale: number,
          loop?: boolean,
          stickToMeasures?: boolean,
        ]
  ): number {
    const options: AddAccentuationPatternOptions =
      args.length === 1
        ? args[0]
        : {
            date: args[0],
            accentuationPatternDefName: args[1],
            scale: args[2],
            loop: args[3],
            stickToMeasures: args[4],
          };
    return this.addInstruction(ACCENTUATION_PATTERN, options);
  }

  /**
   * Read the accentuation instruction at `index` into a {@link MetricalAccentuation}.
   * Returns null unless the entry is an `<accentuationPattern>` with both `name.ref` and
   * `scale`, and a metrical-accentuation style is in scope.
   *
   * Note what is NOT required: a def the style can actually resolve. An instruction naming
   * a def that does not exist comes back with `accentuationPatternDef` null and aborts the
   * render on first use, which is Java's behaviour and is measured as such — see the header
   * of {@link MetricalAccentuation}. The no-style case above it is the skip.
   */
  getMetricalAccentuationDataOf(index: number): MetricalAccentuation | null {
    const i = this.resolveEntryIndex(index, ACCENTUATION_PATTERN.localName);
    if (i < 0) return null;
    const entry = this.entryAt(i);
    const e = entry.value;
    const a = ACCENTUATION_PATTERN.attributes;

    const accentuationPatternDefName = attributeTextOf(e, a.accentuationPatternDefName.name);
    if (accentuationPatternDefName === null) return null;
    const scale = attributeTextOf(e, a.scale.name);
    if (scale === null) return null;
    const style = this.getStyle('metricalAccentuation', this.findStyleNameAt(i));
    if (style === null) return null;

    const loop = attributeTextOf(e, a.loop.name);
    const stickToMeasures = attributeTextOf(e, a.stickToMeasures.name);

    return {
      startDate: entry.key,
      endDate: this.nextDateOfType(i, ACCENTUATION_PATTERN.localName),
      accentuationPatternDefName,
      accentuationPatternDef: style.getDef(accentuationPatternDefName) ?? null,
      scale: a.scale.codec.decode(scale),
      loop: loop !== null && a.loop.codec.decode(loop),
      stickToMeasures: stickToMeasures === null || a.stickToMeasures.codec.decode(stickToMeasures),
    };
  }

  /**
   * The accentuation instruction at `index` as the options that would write it — the document
   * as it stands, with nothing defaulted. Null if the entry is not an `<accentuationPattern>`,
   * or lacks `@date`, `@name.ref` or `@scale`.
   *
   * The complement of {@link getMetricalAccentuationDataOf}, not a variant of it: that one
   * answers what the renderer will do, this one what the document says. An absent
   * `@stickToMeasures` and `stickToMeasures="true"` render identically and are not the same
   * instruction to rewrite. It also asks for no style — an instruction naming a def nothing
   * defines is still an instruction, and is readable and patchable as one.
   */
  getAccentuationPatternOptionsOf(index: number): AddAccentuationPatternOptions | null {
    return this.instructionOptionsOf(index, ACCENTUATION_PATTERN);
  }

  /**
   * Patch the `<accentuationPattern>` at `index` in place: a field the patch omits is left
   * alone, one it carries as `undefined` has its attribute removed, anything else is written.
   * Patching `date` re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not an `<accentuationPattern>`, in which case nothing was
   *   written.
   */
  updateAccentuationPatternAt(
    index: number,
    patch: Partial<AddAccentuationPatternOptions>,
  ): boolean {
    return this.updateInstructionAt(index, ACCENTUATION_PATTERN, patch);
  }

  /**
   * This map's readable `<accentuationPattern>` instructions, in its order, as
   * {@link accentuate} walks them; a pattern whose def did not resolve is among them. O(entries).
   */
  getMetricalAccentuationPatterns(): readonly MetricalAccentuation[] {
    return filterMap(this.getAllElements(), (_entry, index) =>
      this.getMetricalAccentuationDataOf(index),
    );
  }

  /**
   * Accent a score's table with this map's patterns ({@link accentuate}): each velocity plus the
   * accentuation at its entry's beat, times the pattern's scale. A map with no entries leaves the
   * notes as they were.
   *
   * @param timeSignatures the time signatures in force, in date order; empty for 4/4 throughout
   * @param ppq the performance's pulses per quarter
   * @throws MissingNodeError on a pattern whose def did not resolve, as {@link accentuate} does.
   *
   * O(rows + entries + time signatures), plus the def's lookup per accented row.
   */
  renderAccentuation(
    notes: PerformedNotes,
    timeSignatures: readonly TimeSignature[],
    ppq: number,
  ): PerformedNotes {
    if (this.size() === 0) return notes;
    return accentuate(notes, this.getMetricalAccentuationPatterns(), timeSignatures, ppq);
  }

  /**
   * Add each entry's metrical accentuation to its `velocity`, in place: the tree form of
   * {@link renderAccentuation}, for a map that is not a part render's table. Writes nothing when
   * it throws.
   */
  renderMetricalAccentuationToMap(
    map: GenericMap | null,
    timeSignatureMap: GenericMap | null,
    ppq: number,
  ): void {
    if (map === null) return;
    writePerformedNotes(
      this.renderAccentuation(readPerformedNotes(map), readTimeSignatures(timeSignatureMap), ppq),
    );
  }

  static renderMetricalAccentuationToMap(
    map: GenericMap,
    metricalAccentuationMap: MetricalAccentuationMap,
    timeSignatureMap: GenericMap,
    ppq: number,
  ): void {
    metricalAccentuationMap.renderMetricalAccentuationToMap(map, timeSignatureMap, ppq);
  }
}
