import { Element } from '../../../xml/XomTypes.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { genericMapOf } from '../../render/msmTables.js';
import { MOVEMENT_TABLE } from '../../record/tables.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import type { Movement } from '../../data/movement.js';
import { discard, elementAt, replay, type Report } from '../../../prelude/index.js';
import type { RenderContext } from '../../RenderOptions.js';
import type { Normalized } from '../../../units.js';
import {
  readMovementInstructions,
  renderPositionMap,
  type MovementInstructions,
} from '../../render/movement.js';

/**
 * Everything a `<movement>` element can say, for {@link MovementMap.addMovement} (RULE F5's
 * named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written, and {@link resolveMovement} then applies its default — 0.4
 * for `curvature`, 0.0 for `protraction`, and for an absent `transition.to` the constant arm.
 * Absent `position` is the one that is not merely a default: the reader inherits it from the
 * preceding movement's `transition.to`, and rejects the instruction where there is none.
 */
export interface AddMovementOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /** `@position`, normalized 0..1. */
  readonly position?: Normalized;
  /** `@transition.to`, normalized 0..1; absent means a constant movement. */
  readonly transitionTo?: Normalized;
  /** `@curvature`. */
  readonly curvature?: number;
  /** `@protraction`. */
  readonly protraction?: number;
  /** `@controller` — the MIDI controller the movement drives. Always written. */
  readonly controller?: string;
  /** `xml:id` of the movement element. */
  readonly id?: string;
}

/**
 * The `<movement>` element: each attribute named once, in the order
 * {@link MovementMap.addMovement} writes them. `controller` goes after
 * `protraction` and before `xml:id` (MovementMap.java:120-121).
 */
const MOVEMENT: InstructionCodec<AddMovementOptions> = MOVEMENT_TABLE;

/**
 * An MPM `movementMap`: continuous controller movement, most commonly the sustain
 * pedal, expressed as smooth transitions between positions.
 *
 * Rendering does not modify the score. Instead
 * {@link MovementMap.renderMovementToMap} builds and returns a *new* `positionMap`
 * whose `<position>` elements are the sampled curve, which the MIDI export then turns
 * into controller events. Each `<movement>` runs until the next one.
 *
 * Port of meico.mpm.elements.maps.MovementMap
 */
export class MovementMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<movementMap>`, or one read from an existing element. The empty form is
   * total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createMovementMap(): MovementMap;
  static createMovementMap(xml: Element): Result<MovementMap, MpmParseError>;
  static createMovementMap(xml?: Element): MovementMap | Result<MovementMap, MpmParseError> {
    return xml === undefined
      ? new MovementMap(GenericMap.emptyMapElement('movementMap'))
      : GenericMap.makeMap(xml, 'MovementMap', (elt) => new MovementMap(elt));
  }

  /**
   * Add a `<movement>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `MOVEMENT` table: `date`, `position`,
   * `transition.to`, `curvature`, `protraction`, `controller`, `xml:id`, each omitted where the
   * caller supplied nothing — except `controller`, which defaults to `sustain`. That is also
   * {@link resolveMovement}'s default for an absent one, so writing it out and leaving it off
   * render the same.
   *
   * @returns the new entry's index. O(entries).
   */
  addMovement(movement: AddMovementOptions): number {
    return this.addInstruction(MOVEMENT, movement);
  }

  /**
   * The movement instruction at `index` (clamped into the map) as the renderer reads it
   * (`readMovementInstructions`), its reading reported to `report`. Null if the entry is not a
   * `<movement>`, or has no position to read or inherit. O(entries).
   */
  getMovementDataOf(index: number, report: Report = discard): Movement | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    return replay(elementAt(this.instructions().movements, i, 'movement entry'), report);
  }

  /** This map read as the movement pass reads it. O(entries). */
  private instructions(): MovementInstructions {
    return readMovementInstructions(this.renderReading().map);
  }

  /**
   * The movement at `index` as the options that would write it — the document as it stands,
   * with nothing inherited and nothing defaulted. Null if the entry is not a `<movement>` or
   * lacks `@date`.
   *
   * The complement of {@link getMovementDataOf}, not a variant of it: that one answers what
   * the renderer will do, this one what the document says. `@position` is where the two are
   * furthest apart — the renderer inherits an absent one from the preceding movement's
   * `transition.to`, where absent here means the attribute is not on the element.
   *
   * `controller` comes back as written, and {@link addMovement} writes it unconditionally, so
   * every `<movement>` this library produced reports one.
   */
  getMovementOptionsOf(index: number): AddMovementOptions | null {
    return this.instructionOptionsOf(index, MOVEMENT);
  }

  /**
   * Patch the `<movement>` at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written. Patching `date`
   * re-sorts the map ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not a `<movement>`, in which case nothing was written.
   */
  updateMovementAt(index: number, patch: Partial<AddMovementOptions>): boolean {
    return this.updateInstructionAt(index, MOVEMENT, patch);
  }

  /**
   * Sample every movement into a fresh `positionMap` of `<position>` elements.
   *
   * The **last** movement in the map is deliberately not rendered
   * (`movementIndex < this.size() - 1`): a movement is a transition *towards* the next
   * one, so the final entry has no span to cover and only serves as the target the
   * previous transition aims at. Movements at a negative date are skipped as well.
   *
   * @param ctx supplies {@link RenderOptions.movementSampleMaxStep}; omitting it samples
   *   at {@link DEFAULT_MOVEMENT_SAMPLE_MAX_STEP}, which is what every fixture is
   *   generated with.
   */
  renderMovementToMap(ctx?: RenderContext): GenericMap | null {
    return genericMapOf(renderPositionMap(this.instructions(), ctx));
  }

  static renderMovementToMap(
    movementMap: MovementMap | null,
    ctx?: RenderContext,
  ): GenericMap | null {
    if (movementMap === null) return null;
    return movementMap.renderMovementToMap(ctx);
  }
}
