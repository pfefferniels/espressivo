import type { ArticulationModifiers } from '../record/definitions.js';

/**
 * One `<articulation>` as the renderer applies it: the def it names, resolved against the
 * style in scope, plus the twelve modifiers the element may carry itself.
 *
 * The modifiers come in two flavours that must not be mixed up. The tick modifiers
 * (`absoluteDuration`, `relativeDuration`, `absoluteDelay`, the velocity and detune fields)
 * are applied in the symbolic phase, by `articulatedBy` (`src/mpm/render/articulation.ts`). The
 * ms modifiers (`absoluteDurationMs`, `absoluteDurationChangeMs`, `absoluteDelayMs`) cannot be:
 * milliseconds do not exist yet at articulation time, because the tempo pass has not run. So
 * `articulatedBy` only parks them on the note as `articulation.absoluteXMs` values, and
 * `articulateMilliseconds` consumes and removes them after the tempo pass. That two-phase split
 * is why the render runs articulation twice.
 *
 * Build these with `readArticulationInstructions`. It is the only reader that
 * resolves the `articulationDef`, and it strips the leading `#` off `@noteid` — the map is
 * keyed by bare ids, so a `noteid` that keeps its `#` targets a note that cannot exist.
 *
 * `xml`, `styleName`, `style`, `defaultArticulation` and `defaultArticulationDef` are not
 * here: the reader set all five and nothing read them afterwards. The style is an input to
 * resolution, and the default articulation is applied by walking the style switches
 * (`renderArticulation`), not by consulting a datum that was matched to a note.
 *
 * Port of the read half of meico.mpm.elements.maps.data.ArticulationData.
 */
export interface Articulation {
  /** `xml:id` of the articulation element; the value written into each note's `modified` list. */
  readonly xmlId: string | null;
  /** `@date`, in ticks. */
  readonly date: number;
  /** `@noteid` with its leading `#` stripped, or null where the articulation names no note. */
  readonly noteid: string | null;
  /**
   * `@name.ref` — the `articulationDef` this instruction asks for.
   *
   * Kept beside the resolved {@link articulationDef} rather than folded into it, because when
   * the def is null the name is the only record of what was asked for.
   */
  readonly articulationDefName: string | null;
  /**
   * The def {@link articulationDefName} resolved to, or null where there is no style in scope
   * or it carries no def by that name. `articulatedBy` then applies the local modifiers
   * alone.
   */
  readonly articulationDef: ArticulationModifiers | null;

  /** `@absoluteDuration`, in ticks; null where the element does not carry one. */
  readonly absoluteDuration: number | null;
  /** `@absoluteDurationChange`, in ticks. */
  readonly absoluteDurationChange: number;
  /** `@absoluteDurationMs`; null where absent. Parked for the millisecond pass. */
  readonly absoluteDurationMs: number | null;
  /** `@absoluteDurationChangeMs`. Parked for the millisecond pass. */
  readonly absoluteDurationChangeMs: number;
  /** `@relativeDuration`, a factor; 1.0 is the neutral. */
  readonly relativeDuration: number;
  /** `@absoluteDelay`, in ticks. */
  readonly absoluteDelay: number;
  /** `@absoluteDelayMs`. Parked for the millisecond pass. */
  readonly absoluteDelayMs: number;
  /** `@absoluteVelocity`; null where absent. */
  readonly absoluteVelocity: number | null;
  /** `@absoluteVelocityChange`. */
  readonly absoluteVelocityChange: number;
  /** `@relativeVelocity`, a factor; 1.0 is the neutral. */
  readonly relativeVelocity: number;
  /** `@detuneCents`. */
  readonly detuneCents: number;
  /** `@detuneHz`. */
  readonly detuneHz: number;
}
