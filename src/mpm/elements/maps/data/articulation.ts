import type { Element } from '../../../../xml/XomTypes.js';
import { getAttributeValue } from '../../../../xml/tree.js';
import type { ArticulationDef } from '../../styles/defs/ArticulationDef.js';
import { articulatedBy } from '../../../render/articulation.js';
import { readPerformedNote, writePerformedNotes } from '../../../render/performedNotes.js';

/**
 * One `<articulation>` as the renderer applies it: the def it names, resolved against the
 * style in scope, plus the twelve modifiers the element may carry itself.
 *
 * The modifiers come in two flavours that must not be mixed up. The tick modifiers
 * (`absoluteDuration`, `relativeDuration`, `absoluteDelay`, the velocity and detune fields)
 * are applied here and now, by {@link articulateNote}. The ms modifiers
 * (`absoluteDurationMs`, `absoluteDurationChangeMs`, `absoluteDelayMs`) cannot be:
 * milliseconds do not exist yet at articulation time, because the tempo map has not run. So
 * `articulateNote` only parks them on the note as `articulation.absoluteXMs` attributes, and
 * `ArticulationMap.renderArticulationToMap_millisecondModifiers` consumes and removes them in
 * a later pass. That two-phase split is why the pipeline calls ArticulationMap twice.
 *
 * Build these with `ArticulationMap.getArticulationDataOf`. It is the only reader that
 * resolves the `articulationDef`, and it strips the leading `#` off `@noteid` — the map is
 * keyed by bare ids, so a `noteid` that keeps its `#` targets a note that cannot exist.
 *
 * `xml`, `styleName`, `style`, `defaultArticulation` and `defaultArticulationDef` are not
 * here: the reader set all five and nothing read them afterwards. The style is an input to
 * resolution, and the default articulation is applied by walking the style switches
 * (`renderArticulationToMap_noMillisecondModifiers`), not by consulting a datum that was
 * matched to a note.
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
   * or it carries no def by that name. {@link articulateNote} then applies the local modifiers
   * alone.
   */
  readonly articulationDef: ArticulationDef | null;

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

/**
 * The neutral value of every modifier — what an articulation that names nothing but a def
 * renders as, which is that def alone.
 */
export const NEUTRAL_ARTICULATION_MODIFIERS = {
  absoluteDuration: null,
  absoluteDurationChange: 0.0,
  absoluteDurationMs: null,
  absoluteDurationChangeMs: 0.0,
  relativeDuration: 1.0,
  absoluteDelay: 0.0,
  absoluteDelayMs: 0.0,
  absoluteVelocity: null,
  absoluteVelocityChange: 0.0,
  relativeVelocity: 1.0,
  detuneCents: 0.0,
  detuneHz: 0.0,
} as const;

/**
 * Apply `articulation` to `note`, in place: {@link articulatedBy} on the tree. Returns whether the
 * note's date moved, which the caller needs because a moved note may have to be re-sorted into
 * the map; false for a null note.
 *
 * The referenced `articulationDef` is applied first, then the local modifiers on top, so a local
 * value always wins over the def's. Within the duration block `duration` is read once, up front,
 * so `absoluteDuration`, `relativeDuration` and `absoluteDurationChange` do not compose: the last
 * one to fire simply overwrites. `absoluteDurationMs` short-circuits the entire tick-domain branch
 * (see the header on the two-phase split).
 *
 * PARITY NOTE — the `absoluteDurationChange` branch is the one place where this port knowingly
 * does not reproduce the Java reference: Java's loop there never terminates. See DELIBERATE
 * DIVERGENCE #1 at {@link articulatedBy}.
 */
export function articulateNote(articulation: Articulation, note: Element | null): boolean {
  if (note === null) return false;
  const { note: articulated, dateChanged } = articulatedBy(
    articulation,
    readPerformedNote(note, parseFloat(getAttributeValue('date', note))),
  );
  writePerformedNotes([articulated]);
  return dateChanged;
}
