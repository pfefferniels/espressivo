import { Element } from '../../../xml/XomTypes.js';
import { firstChildElement } from '../../../xml/tree.js';
import { DEFAULT_EXPAND_ORNAMENTS } from '../../RenderOptions.js';
import type { RenderContext } from '../../RenderOptions.js';
import {
  discard,
  filterMap,
  mapPresent,
  optional,
  unwrapOr,
  type Report,
  type Result,
} from '../../../prelude/index.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { ORNAMENT_TABLE } from '../../record/tables.js';
import { poolOf, type OrnamentPoolNote } from '../../record/ornament.js';
import { readElement } from '../../record/xml.js';
import { type MpmParseError } from '../parseError.js';
import type { Ornament } from '../../data/ornament.js';
import { poolNoteElement } from './data/OrnamentNote.js';
import { NUMBER_CODEC, absentAt, readAttributes } from '../../../xml/attributeTable.js';
import { readPerformedNotes, writePerformedNotes } from '../../render/performedNotes.js';
import { ornamentMilliseconds, ornamentNotes } from '../../render/ornamentation.js';
import { ornamentAt, readOrnamentationInstructions } from '../../render/ornaments.js';
import { applyOrnaments } from './ornamentPassOne.js';

/**
 * Everything an MPM v3 `<ornament>` can say, for {@link OrnamentationMap.addOrnamentV3}
 * (RULE F5's named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): absence is "the caller did not
 * supply this", and each has a documented default.
 */
export interface AddOrnamentOptions {
  /** Symbolic date of the ornament, in ticks. */
  readonly date: number;
  /** `name.ref` — the `ornamentDef` in the style currently in scope. */
  readonly nameRef: string;
  /**
   * Scaling factor of the def's dynamics gradient. Defaults to `0.0`, the spec's default
   * (`ornament.xml:36-44`), which means "no dynamics effect" — and is always written, see
   * {@link OrnamentationMap.addOrnamentV3}.
   */
  readonly scale?: number;
  /**
   * `note.order`. A string is written verbatim, which is how the v3 grammar (chords
   * `[ … ]`, repeat groups `|: … :|`) gets in — build it with `formatNoteOrder` from
   * `noteOrder.ts`. An array is the v2 shape and is written exactly as
   * {@link OrnamentationMap.addOrnamentV2} writes it: `#`-prefixed ids, or a bare pitch
   * keyword.
   */
  readonly noteOrder?: string | readonly string[];
  /** `noteid` — the principal note, written exactly as given. */
  readonly noteid?: string;
  /** `repetitions`; written only when it differs from the default `0`. */
  readonly repetitions?: number;
  /** The note pool, written as `<note>` children in the given order. */
  readonly notes?: readonly OrnamentPoolNote[];
  /** `xml:id` of the ornament element. */
  readonly id?: string;
}

/** The fields of {@link AddOrnamentOptions} written as attributes: all but the note pool. */
type OrnamentAttributes = Omit<AddOrnamentOptions, 'notes'>;

/**
 * What {@link OrnamentationMap.updateOrnamentAt} accepts: every field of
 * {@link AddOrnamentOptions} except the note pool, which is `<note>` children rather than an
 * attribute and so is not patchable — see that method.
 */
export type OrnamentPatch = Partial<OrnamentAttributes>;

/**
 * The `<ornament>` element as {@link OrnamentationMap.addOrnamentV3} writes it: each attribute
 * named once, in the order written (see that method for why the order extends v2's). `scale`
 * is always written and an absent one reads as the spec default; `noteid`, `note.order`,
 * `repetitions` and `xml:id` are omitted at their empty values.
 */
const ORNAMENT: InstructionCodec<OrnamentAttributes> = ORNAMENT_TABLE;

/** The fields the v2 writer has: no principal, no repeat count, no pool. */
type OrnamentV2Attributes = Pick<
  OrnamentAttributes,
  'date' | 'nameRef' | 'scale' | 'noteOrder' | 'id'
>;

/**
 * The `<ornament>` element as {@link OrnamentationMap.addOrnamentV2} writes it, byte-frozen
 * against the Java fixtures: {@link ORNAMENT}'s rows for the attributes v2 has, in the same
 * order, except `scale`, which v2 omits at 1.0 and writes no default for.
 */
const ORNAMENT_V2: InstructionCodec<OrnamentV2Attributes> = {
  localName: ORNAMENT.localName,
  attributes: {
    date: ORNAMENT.attributes.date,
    nameRef: ORNAMENT.attributes.nameRef,
    scale: {
      name: ORNAMENT.attributes.scale.name,
      codec: absentAt(1.0, NUMBER_CODEC),
      required: false,
    },
    noteOrder: ORNAMENT.attributes.noteOrder,
    id: ORNAMENT.attributes.id,
  },
};

/**
 * An MPM `ornamentationMap`: trills, arpeggios, mordents — ornaments that reshape the
 * dynamics and timing of the notes they touch.
 *
 * Rendering happens in three passes spread across the pipeline, and the split is forced by
 * when the information exists:
 *
 * 1. {@link apply} runs the ornament definitions over the notes. It does not write
 *    performance attributes directly; it writes `ornament.*` markers onto the notes.
 * 2. `ornamentNotes` (`src/mpm/render/ornamentation.ts`) folds the tick-domain markers
 *    (`ornament.dynamics`, `ornament.date.offset`, `ornament.duration`) into `velocity`,
 *    `date.perf`, `duration.perf` and `date.end.perf` — before the tempo map runs.
 * 3. `ornamentMilliseconds` (`src/mpm/render/ornamentation.ts`) folds the millisecond-domain
 *    markers into `milliseconds.date` and `milliseconds.date.end` — after it has.
 *
 * `ornament.noteoff.shift` decides, in passes 2 and 3 alike, whether a shifted onset
 * drags the note's end with it (duration preserved) or not (duration absorbs the shift).
 * The attribute is written only when true, so its mere presence is the flag.
 *
 * PARITY WARNING — passes 2 and 3 were reconstructed against the Java reference and every
 * line of their arithmetic is load-bearing. Treat them as frozen.
 *
 * Port of meico.mpm.elements.maps.OrnamentationMap
 */
export class OrnamentationMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<ornamentationMap>`, or one read from an existing element. The empty form
   * is total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createOrnamentationMap(): OrnamentationMap;
  static createOrnamentationMap(xml: Element): Result<OrnamentationMap, MpmParseError>;
  static createOrnamentationMap(
    xml?: Element,
  ): OrnamentationMap | Result<OrnamentationMap, MpmParseError> {
    return xml === undefined
      ? new OrnamentationMap(GenericMap.emptyMapElement('ornamentationMap'))
      : GenericMap.makeMap(xml, 'OrnamentationMap', (elt) => new OrnamentationMap(elt));
  }

  /**
   * Add an ornament entry in v2 form, after every entry already at its date. BYTE-FROZEN against
   * the Java fixtures — `date`, `name.ref`, `scale` (only when it differs from `1.0`),
   * `note.order` (only when the list is not empty), `xml:id` (only when non-empty), in that
   * order, as the `ORNAMENT_V2` table writes them.
   *
   * {@link addOrnamentV3} writes the other serialisation version. The two disagree on bytes
   * by design — see there for the two deliberate differences — so which one a call wants is
   * spelled at the call site.
   *
   * @returns the new entry's index. O(entries).
   */
  addOrnamentV2(
    date: number,
    nameRef: string,
    scale = 1.0,
    noteOrder: readonly string[] | null = null,
    id: string | null = null,
  ): number {
    return this.addInstruction(ORNAMENT_V2, {
      date,
      nameRef,
      scale,
      noteOrder: optional(noteOrder),
      id: optional(id),
    });
  }

  /**
   * The v3 writer: only a caller who asked for v3 gets it.
   *
   * Two deliberate differences from the v2 writer, both fixing a round-trip asymmetry rather
   * than following it:
   *
   * - `scale` is written **always**, and defaults to the spec's `0.0` instead of `1.0`. The
   *   v2 writer omits `scale` when it is `1.0` while every reader defaults a missing `scale`
   *   to `0.0` (`ornament.xml:36-44`), so writing `1.0` and reading it back yields `0.0` — a
   *   silently muted dynamics gradient. The reference implementation has the same bug; this
   *   writer diverges from it here.
   * - `repetitions` is written **only** when it differs from `0`, so a v3 ornament that does
   *   not repeat looks like one (the reference stamps `repetitions="0"` onto everything).
   *
   * Attribute order extends the v2 order rather than the spec exemplum's (`ornament.xml:66-72`
   * leads with `noteid`): `date` and `name.ref` stay in front so a v2 and a v3 ornament read
   * alike in a diff, and each new attribute sits next to the one it qualifies. The `ORNAMENT`
   * table holds it.
   *
   * The note pool follows the attributes as `<note>` children, in the given order.
   *
   * @returns the new entry's index. O(entries + pool).
   */
  addOrnamentV3(options: AddOrnamentOptions): number {
    const index = this.addInstruction(ORNAMENT, options);
    const ornament = this.entryAt(index).value;
    for (const note of options.notes ?? []) ornament.appendChild(poolNoteElement(note));
    return index;
  }

  /**
   * Write an ornament in whichever serialisation version can carry it — {@link addOrnamentV2}
   * and {@link addOrnamentV3} are the two that say which outright.
   *
   * The v3 form is taken as soon as the ornament carries anything v3 can express and v2 cannot;
   * otherwise `getOrnamentDataOf` → this would silently drop the note pool, the repeat count
   * and the principal reference. An ornament with none of them takes the v2 call unchanged, so
   * nothing a v2 document round-trips through here moves.
   *
   * The resolved def wins over the declared name where both are present, which is what makes a
   * def substituted after the read reach the document.
   */
  addOrnament(ornament: Ornament): number {
    const nameRef = ornament.ornamentDef?.name ?? ornament.ornamentDefName;
    if (nameRef === null) return -1;
    if (ornament.notes.length > 0 || ornament.repetitions !== 0 || ornament.noteid !== null)
      return this.addOrnamentV3({
        date: ornament.date,
        nameRef,
        scale: ornament.scale,
        // the raw text when the ornament came from a document (it is the only lossless form of
        // a v3 note.order), the flat list when the record was built in code
        noteOrder: ornament.noteOrderText ?? ornament.noteOrder ?? undefined,
        noteid: ornament.noteid ?? undefined,
        repetitions: ornament.repetitions,
        notes: ornament.notes,
        id: ornament.xmlId ?? undefined,
      });
    return this.addOrnamentV2(
      ornament.date,
      nameRef,
      ornament.scale,
      ornament.noteOrder,
      ornament.xmlId,
    );
  }

  /**
   * Read the ornament at `index` into an {@link Ornament} (`ornamentAt`), or null if the entry
   * is not a resolvable `<ornament>` — it needs a `name.ref`, a style in scope, and a def that
   * the style knows. The style in scope is the nearest switch's, looked up in the local header
   * and then the global one; pass one carries the style of a global map forward instead
   * (`readOrnamentationInstructions`). O(entries + headers + pool).
   */
  getOrnamentDataOf(index: number, report: Report = discard): Ornament | null {
    const i = this.resolveEntryIndex(index, 'ornament');
    if (i < 0) return null;
    const { map, scope } = this.renderReading();
    return ornamentAt(map, scope, i, report);
  }

  /**
   * The ornament at `index` as the options that would write it — the document as it stands,
   * with nothing resolved and nothing defaulted. Null if the entry is not an `<ornament>` or
   * carries no `@name.ref`, the one attribute {@link addOrnamentV3} requires.
   *
   * The complement of {@link getOrnamentDataOf}, not a variant of it: that one answers what the
   * renderer will do and needs a style and a def in scope to answer at all, where this one only
   * reads. Three fields need saying:
   *
   * - `noteOrder` comes back as the attribute's text, never as the v2 list, because that is the
   *   only spelling that survives a rewrite (`NOTE_ORDER_CODEC`).
   * - `scale` is always answered, at the spec default where the attribute is absent, because
   *   {@link addOrnamentV3} always writes one and there is no absence for it to preserve.
   * - the note pool is read with `poolOf`, the renderer's own reader, which
   *   is the one place this is not literal about the document: a `<note>` that reader cannot use
   *   is dropped with a log, so a hand-written pool can come back shorter than it went in. Every
   *   pool {@link addOrnamentV3} wrote survives it. No `<note>` child reads as no pool.
   *
   * Null as well where the `<ornament>` carries no `@date`. O(attributes + pool).
   */
  getOrnamentOptionsOf(index: number): AddOrnamentOptions | null {
    const ornament = this.instructionAt(index, ORNAMENT);
    if (ornament === null) return null;
    return mapPresent(readAttributes(ornament, ORNAMENT.attributes), (attributes) => {
      const notes = poolOf(readElement(ornament, 'ornament'));
      return { ...attributes, notes: notes.length === 0 ? undefined : notes };
    });
  }

  /**
   * Patch the `<ornament>` at `index` in place: a field the patch omits is left alone, and a
   * field it carries is written exactly as {@link addOrnamentV3} would write it, through the
   * same table. That is what keeps a patched element one {@link getOrnamentOptionsOf} can
   * round-trip, and it has three consequences the plain "undefined removes the attribute" rule
   * does not cover:
   *
   * - an array `noteOrder` is written in the v2 spelling, not as `String(array)`;
   * - a value that writer omits — `repetitions` at 0, an empty `noteOrder`, `noteid` or `id` —
   *   removes the attribute rather than spelling the omission out;
   * - `scale` is the one attribute that writer always writes, so patching it to `undefined`
   *   restores the `0.0` default instead of dropping it.
   *
   * The note pool is not patchable and is not in {@link OrnamentPatch}: `<note>` children are
   * not attributes, and swapping a whole pool is a different operation from patching one value.
   * Naming it is a compile error rather than a silent no-op; re-add the ornament to change it.
   *
   * Patching `@date` re-keys and re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not an `<ornament>`, in which case nothing was written.
   *   O(attributes), or O(entries²) when `date` is patched.
   */
  updateOrnamentAt(index: number, patch: OrnamentPatch): boolean {
    return this.updateInstructionAt(index, ORNAMENT, patch);
  }

  /**
   * Apply a *global* ornamentation map to every part's score.
   *
   * A global ornament may reach across parts — that is the point of it — so all the
   * parts' score maps are collected first and handed to {@link apply} together, letting
   * one ornament's `note.order` name notes in several parts at once.
   *
   * @param ctx supplies {@link RenderOptions.expandOrnaments}; omitting it expands, which is
   *   what every fixture is generated with (see {@link apply})
   */
  static renderGlobalOrnamentationToParts(
    parts: Element[],
    ornamentationMap: OrnamentationMap | null,
    ctx?: RenderContext,
  ): void {
    if (ornamentationMap === null || ornamentationMap.isEmpty()) return;
    const mapsToOrnament = filterMap(parts, (part) => {
      const score = firstChildElement('score', firstChildElement('dated', part));
      return score === null ? null : unwrapOr(GenericMap.createGenericMap(score), null);
    });
    ornamentationMap.renderGlobalOrnamentationMap(mapsToOrnament, ctx);
  }

  renderGlobalOrnamentationMap(maps: readonly GenericMap[], ctx?: RenderContext): void {
    if (maps.length === 0) return;
    this.apply(maps, ctx);
  }
  static renderOrnamentationToMap(
    map: GenericMap | null,
    ornamentationMap: OrnamentationMap | null,
    ctx?: RenderContext,
  ): void {
    if (ornamentationMap !== null) ornamentationMap.renderOrnamentationToMap(map, ctx);
  }

  /**
   * Passes one and two over `map` on the tree: pass one where {@link appliesToPartScore}, then the
   * tick-domain markers folded in ({@link ornamentNotes}, through a table read from `map` and
   * written back). Writes `map`'s elements and may add generated notes to it.
   */
  renderOrnamentationToMap(map: GenericMap | null, ctx?: RenderContext): void {
    if (map === null) return;
    if (this.appliesToPartScore()) this.applyToScore(map, ctx);
    writePerformedNotes(map, ornamentNotes(readPerformedNotes(map)));
  }

  /**
   * Whether a part render runs pass one over the part's score: a part's map does where its part
   * has a header to look styles up in. A global map has no part header; its ornaments are
   * distributed over every part's score before any part is rendered
   * ({@link renderGlobalOrnamentationToParts}), so the part render folds in their markers alone.
   */
  appliesToPartScore(): boolean {
    return this.getLocalHeader() !== null;
  }

  /**
   * Pass one ({@link apply}) over one part's score, on the tree: the `ornament.*` markers written
   * onto the notes the ornaments target, and the notes a v3 ornament generates added to `score`.
   * O(ornaments × notes at their dates + entries of `score`).
   */
  applyToScore(score: GenericMap, ctx?: RenderContext): void {
    this.apply([score], ctx);
  }

  /**
   * Pass one (`applyOrnaments`) over `maps`: this map read as pass one reads it
   * (`readOrnamentationInstructions`) and run over every score in `maps` together, so that one
   * ornament's `note.order` may name notes in several parts.
   *
   * `expandOrnaments` is read here, once per call, and is the only thing the option does: with
   * it off, an ornament that generates notes is dropped on the spot instead of being
   * prepared. The read sits inside this method because the default belongs to `src/mpm/`
   * (ARCHITECTURE.md RULE F8).
   */
  private apply(maps: readonly GenericMap[], ctx?: RenderContext): void {
    if (maps.length === 0) return;
    const report = ctx?.report ?? discard;
    if (this.getLocalHeader() === null && this.getGlobalHeader() === null) {
      report(
        'Error processing MPM ornamentationMap: no header defined to look up ornamentationStyle.',
      );
      return;
    }
    const { map, scope } = this.renderReading();
    applyOrnaments(
      readOrnamentationInstructions(map, scope, discard),
      maps,
      ctx?.options.expandOrnaments ?? DEFAULT_EXPAND_ORNAMENTS,
      report,
    );
  }

  /**
   * Pass three on the tree: the millisecond-domain `ornament.*` markers of `map`'s notes folded
   * into `milliseconds.date` and `milliseconds.date.end` (`ornamentMilliseconds` in
   * `src/mpm/render/ornamentation.ts`), through a table read from `map` and written back. Runs
   * after the tempo map, which is what makes those attributes exist. Nothing for a null map or
   * without an ornamentation map.
   */
  static renderMillisecondsModifiersToMap(
    map: GenericMap | null,
    ornamentationMap: OrnamentationMap | null,
  ): void {
    if (ornamentationMap === null || map === null) return;
    writePerformedNotes(map, ornamentMilliseconds(readPerformedNotes(map)));
  }
}
