import { Element } from '../../../xml/XomTypes.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { genericMapOf } from '../../render/msmTables.js';
import { DYNAMICS_TABLE } from '../../record/tables.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { Dynamics } from '../../data/dynamics.js';
import { discard, elementAt, replay, type Report } from '../../../prelude/index.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import { defaultVelocities, type DynamicsSpan } from '../../render/velocity.js';
import {
  dynamicsAtOrBefore,
  dynamicsSpansOf,
  readDynamicsInstructions,
  renderDynamics,
  type DynamicsInstructions,
} from '../../render/dynamics.js';

/**
 * Everything a `<dynamics>` element can say, for {@link DynamicsMap.addDynamics} (RULE F5's
 * named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written.
 */
export interface AddDynamicsOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /**
   * `@volume`. A number, a style-relative name, or one of the MEI exporter's placeholders — a
   * string is written verbatim, so the wording a document used round-trips.
   */
  readonly volume: number | string;
  /** `@transition.to`, spelled as {@link volume} is; absent means a constant instruction. */
  readonly transitionTo?: number | string;
  /** `@curvature`, clamped into `[0, 1]` on the way out. */
  readonly curvature?: number;
  /** `@protraction`, clamped into `[-1, 1]` on the way out. */
  readonly protraction?: number;
  /**
   * `@subNoteDynamics`; written only when true, which is the only value the schema uses. False
   * is spelled by the attribute's absence, on add and on patch alike.
   */
  readonly subNoteDynamics?: boolean;
  /** `xml:id` of the dynamics element. */
  readonly id?: string;
}

/**
 * The `<dynamics>` element: each attribute named once, in the order
 * {@link DynamicsMap.addDynamics} writes them (`DYNAMICS_TABLE`).
 *
 * The curve parameters are clamped when written and read back as written, so a document saying
 * `curvature="5"` reports so through {@link DynamicsMap.getDynamicsOptionsOf}.
 */
const DYNAMICS: InstructionCodec<AddDynamicsOptions> = DYNAMICS_TABLE;

/**
 * An MPM `dynamicsMap`: loudness over the timeline, as constant levels and as
 * crescendo/diminuendo transitions.
 *
 * Rendering has two modes and they use different MIDI mechanisms. Ordinarily each note
 * simply gets the `velocity` its date calls for. But a `<dynamics>` marked
 * `subNoteDynamics` needs loudness to change *while a note sounds*, which velocity
 * cannot express — so those spans instead pin every note to velocity 100 and emit the
 * shape as a channel-volume curve. That is why {@link DynamicsMap.renderDynamics} returns a
 * second map beside the notes: the `channelVolumeMap` the MIDI export turns into CC 7 events.
 *
 * Port of meico.mpm.elements.maps.DynamicsMap
 */
export class DynamicsMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<dynamicsMap>`, or one read from an existing element. The empty form is
   * total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createDynamicsMap(): DynamicsMap;
  static createDynamicsMap(xml: Element): Result<DynamicsMap, MpmParseError>;
  static createDynamicsMap(xml?: Element): DynamicsMap | Result<DynamicsMap, MpmParseError> {
    return xml === undefined
      ? new DynamicsMap(GenericMap.emptyMapElement('dynamicsMap'))
      : GenericMap.makeMap(xml, 'DynamicsMap', (elt) => new DynamicsMap(elt));
  }

  /**
   * Add a `<dynamics>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `DYNAMICS` table: `date`, `volume`,
   * `transition.to`, `curvature`, `protraction`, `subNoteDynamics`, `xml:id`, each omitted where
   * the caller supplied nothing, and `subNoteDynamics` where it is false. The curve parameters
   * are clamped in the element, not in the caller's object.
   *
   * @returns the new entry's index. O(entries).
   */
  addDynamics(dynamics: AddDynamicsOptions): number {
    return this.addInstruction(DYNAMICS, dynamics);
  }

  /**
   * The latest readable `<dynamics>` dated at or before `date`, or null where there is none
   * (`dynamicsAtOrBefore`). O(entries + headers).
   */
  getDynamicsDataAt(date: number): Dynamics | null {
    return dynamicsAtOrBefore(this.instructions(), date);
  }

  /**
   * The dynamics instruction at `index` (clamped into the map) as the renderer reads it
   * (`readDynamicsInstructions`), its reading reported to `report`. Null if the entry is not a
   * usable `<dynamics>`. O(entries + headers).
   */
  getDynamicsDataOf(index: number, report: Report = discard): Dynamics | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    return replay(elementAt(this.instructions().dynamics, i, 'dynamics entry'), report);
  }

  /** This map read as the dynamics pass reads it. O(entries + headers). */
  private instructions(): DynamicsInstructions {
    const { map, scope } = this.renderReading();
    return readDynamicsInstructions(map, scope);
  }

  /**
   * The dynamics instruction at `index` as the options that would write it — the document as it
   * stands, with nothing resolved and nothing defaulted. Null if the entry is not a
   * `<dynamics>`, or lacks `@date` or `@volume`, which {@link addDynamics} requires.
   *
   * The complement of {@link getDynamicsDataOf}, not a variant of it: that one answers what the
   * renderer will do, this one what the document says. An absent `@curvature` and
   * `curvature="0"` render identically and are not the same instruction to rewrite.
   *
   * The curve parameters are reported as written, out-of-range values included, where
   * {@link getDynamicsDataOf} clamps them — a document saying `curvature="5"` is a document
   * that has to be told so. {@link addDynamics} and {@link updateDynamicsAt} still refuse to
   * write one, so the clamp holds on every path out.
   */
  getDynamicsOptionsOf(index: number): AddDynamicsOptions | null {
    return this.instructionOptionsOf(index, DYNAMICS);
  }

  /**
   * Patch the `<dynamics>` at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written as
   * {@link addDynamics} writes it — `curvature` and `protraction` clamped, `subNoteDynamics:
   * false` as no attribute. Patching `date` re-sorts the map
   * ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not a `<dynamics>`, in which case nothing was written.
   */
  updateDynamicsAt(index: number, patch: Partial<AddDynamicsOptions>): boolean {
    return this.updateInstructionAt(index, DYNAMICS, patch);
  }

  /** The spans the pass shapes (`dynamicsSpansOf`). O(entries + headers). */
  getDynamicsSpans(report: Report = discard): readonly DynamicsSpan[] {
    return dynamicsSpansOf(this.instructions(), report);
  }

  /** `notes` under this map (`renderDynamics`). O(notes + entries + headers). */
  renderDynamics(
    notes: PerformedNotes,
    report: Report = discard,
  ): { readonly notes: PerformedNotes; readonly channelVolumeMap: GenericMap | null } {
    const rendered = renderDynamics(notes, this.instructions(), report);
    const { channelVolumeMap } = rendered;
    return {
      notes: rendered.notes,
      channelVolumeMap: channelVolumeMap === null ? null : genericMapOf(channelVolumeMap),
    };
  }

  /**
   * Write a `velocity` onto every note of `map` that {@link renderDynamics} gives one, and return
   * the `channelVolumeMap`, or null if there is nothing to do: the tree form of the pass, for a
   * map that is not a part render's table.
   */
  renderDynamicsToMap(map: GenericMap | null, report: Report = discard): GenericMap | null {
    if (map === null) return null;
    const rendered = this.renderDynamics(readPerformedNotes(map), report);
    writePerformedNotes(map, rendered.notes);
    return rendered.channelVolumeMap;
  }

  /**
   * The tree form of a part's loudness with or without a `dynamicsMap`: {@link renderDynamicsToMap}
   * where there is one, and otherwise every `<note>` of `map` at the default velocity, with no
   * `channelVolumeMap`.
   */
  static renderDynamicsToMap(
    map: GenericMap | null,
    dynamicsMap: DynamicsMap | null,
  ): GenericMap | null {
    if (dynamicsMap !== null) return dynamicsMap.renderDynamicsToMap(map);
    writePerformedNotes(map, defaultVelocities(readPerformedNotes(map)));
    return null;
  }
}
