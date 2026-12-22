/**
 * The value rules of an MPM v3 `<ornament>`'s note pool and repeat count: how a pool note's
 * pitch is stated, and what a `@repetitions` text means. The record's `poolNoteOf` and
 * `repetitionsOf` (`src/mpm/record/ornament.ts`) apply them to the fields an ornament holds.
 *
 * Numbers parse with `parseJavaDouble`, the rule for v3 attributes that have no grammar to lean
 * on (PARITY.md §6.8): `""` and `"0x10"` are rejected, where `Number` reads them as `0` and `16`;
 * Java's `1d`/`1f` type suffixes are accepted; `NaN` and `Infinity` spelled out are accepted by
 * the parser and then refused by a finiteness check.
 */
import { parseJavaDouble } from '../../supplementary/parseJavaDouble.js';
import { discard, type Report } from '../../prelude/index.js';

/**
 * How a pool note states its pitch — the three mutually exclusive attributes of
 * `note.xml`, as a discriminated union.
 *
 * `midi` is absolute (an MSM `midi.pitch`); `chromatic` and `diatonic` are intervals
 * *relative to the principal note*, in halftone steps and in scale steps respectively.
 * Both intervals are read as doubles although the spec types `interval.diatonic` (and
 * `midi.pitch`) as integers: MSM carries fractional `midi.pitch` for microtonality, and
 * `interval.chromatic` is explicitly a double so that quarter tones are expressible
 * (`note.xml:38-45`). Resolving any of them against a principal note — including what
 * "diatonic" means against a key signature, which the spec leaves at "context-sensitive" —
 * belongs to the renderer.
 */
export type OrnamentPitchSpec =
  | { readonly kind: 'midi'; readonly value: number }
  | { readonly kind: 'chromatic'; readonly value: number }
  | { readonly kind: 'diatonic'; readonly value: number };

/** `parseJavaDouble` as a log-free `number | null`: RULE E1 leaves the reporting to the caller. */
function readJavaDouble(text: string): number | null {
  try {
    // The label goes into a message this discards; the caller writes its own.
    return parseJavaDouble(text, 'an MPM v3 numeric attribute');
  } catch {
    return null;
  }
}

/**
 * Read an `<ornament>`'s `repetitions` (`ornament.xml:39-50`): how many times the `|: … :|`
 * group of `note.order` is repeated *in addition* to being played once, so the number of
 * plays is `repetitions + 1` (the spec's own exemplum spells "repeating … three times … So, it
 * is played four times").
 *
 * Lenient in one direction only: `-1` is accepted, an undocumented meico extension meaning
 * "fill the frame", while any other unusable value is reported and falls back to the
 * schema default `0` rather than propagating a `NaN` into a loop bound. Non-integers are
 * passed through untouched — rounding them would invent a rule no source states, and the
 * expansion engine owns what a fractional repeat count means.
 */
export function parseOrnamentRepetitions(raw: string, report: Report = discard): number {
  const repetitions = readJavaDouble(raw);
  if (repetitions === null || !Number.isFinite(repetitions) || repetitions < -1) {
    report(
      `repetitions="${raw}" of an ornament element is no usable repeat count; 0 is used instead.`,
    );
    return 0;
  }
  return repetitions;
}
