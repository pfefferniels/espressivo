import type { Element } from '../../../../xml/XomTypes.js';
import { applyGradient } from '../../../render/ornamentTransformers.js';
import type { Ornament } from '../../../data/ornament.js';

/**
 * What an MPM v3 note-generating ornament hands to {@link applyGeneratedOrnament}: the notes
 * it created, grouped one array per onset, and how their spacing is written.
 *
 * `chords` is the same `Element[][]` shape the v2 path passes around — one inner array per
 * *slot*, with more than one element in it when the slot is a chord — because that is what
 * both transformers iterate. Unlike the v2 path's, these elements are not yet in the score:
 * {@link applyGeneratedOrnament} returns them, and the caller inserts them.
 *
 * `spacing` is null whenever the notes already carry their final tick dates, which is every
 * tick-domain and `%` frame, both resolved in the symbolic phase. It is a function rather than
 * a `TemporalSpread` because a millisecond frame aligned `at end` writes a marker the v2 class
 * has no name for. It runs after the dynamics gradient, as the v2 transformers do.
 */
export interface OrnamentGeneration {
  readonly chords: Element[][];
  readonly spacing: ((chords: Element[][]) => void) | null;
}

/**
 * Apply the transformers of an ornament over score notes to `chordSequence`, and return the
 * chords the caller must add to the map — always none, on this path.
 *
 * `spacing` is the def's temporal spread with its frame resolved (`chordSpacing`), or null
 * when the def has none.
 *
 * The dynamics gradient runs before the temporal spread, and both mutate the note elements in
 * place: they write `ornament.*` attributes that later passes fold into the real performance
 * attributes (see `ornamentNotes` in `src/mpm/render/ornamentation.ts` and
 * `OrnamentationMap.renderMillisecondsModifiersToMap`).
 *
 * The empty return is the Java reference's too (OrnamentData.java, where a TODO marks the
 * spot): a v2 ornament only ever *modifies* the notes it was given, so there is nothing for the
 * caller to add and the chord loop in `applyOrnaments` is dead for it.
 * {@link applyGeneratedOrnament} fills it.
 *
 * The transformers mutate the caller's note elements.
 */
export function applyOrnament(
  ornament: Ornament,
  chordSequence: Element[][],
  spacing: ((chords: Element[][]) => void) | null,
): Element[][] {
  const chordsToAdd: Element[][] = [];
  if (ornament.ornamentDef === null) return chordsToAdd;

  const { gradient } = ornament.ornamentDef;
  if (gradient !== null) applyGradient(chordSequence, gradient, ornament.scale);

  if (spacing !== null) spacing(chordSequence);

  return chordsToAdd;
}

/**
 * The v3 counterpart of {@link applyOrnament}: the same two transformers in the same order over
 * the notes the renderer generated, and then those notes, for the caller to insert.
 *
 * The gradient is applied with this ornament's `scale`, exactly as in v2, so a v3 ornament's
 * `ornament.dynamics` markers are folded into `velocity` by the same tick pass that folds a v2
 * arpeggio's. The gradient runs before the spacing, which fixes the attribute insertion order
 * the reference augmented MSM shows verbatim. The transformers mutate the caller's elements.
 *
 * This does not fall through to {@link applyOrnament}: the chord sequence here *is* the
 * generation, so running the v2 path too would write every marker twice. The generation is a
 * parameter rather than a field on {@link Ornament} because it is render state for exactly one
 * call — it points at Element objects being inserted into one particular score.
 */
export function applyGeneratedOrnament(
  ornament: Ornament,
  generation: OrnamentGeneration,
): Element[][] {
  if (ornament.ornamentDef === null) return [];

  const { gradient } = ornament.ornamentDef;
  if (gradient !== null) applyGradient(generation.chords, gradient, ornament.scale);

  if (generation.spacing !== null) generation.spacing(generation.chords);

  return generation.chords;
}
