import type { AccentuationPattern } from '../record/definitions.js';

/**
 * One `<accentuationPattern>` as the renderer places it: where the pattern starts, how far
 * it reaches, how hard it is applied, and what it counts its beats against.
 *
 * Port of meico.mpm.elements.maps.data.MetricalAccentuationData, restructured.
 */
export interface MetricalAccentuation {
  /** `@date`, in ticks — where the pattern is placed. */
  readonly startDate: number;
  /**
   * Where the instruction stops being in force: the next `<accentuationPattern>`'s date,
   * or `Number.MAX_VALUE` when there is none (`GenericMap.nextDateOfType`).
   */
  readonly endDate: number;
  /** `@name.ref` — the `accentuationPatternDef` this instruction asks for. */
  readonly accentuationPatternDefName: string;
  /** The pattern {@link accentuationPatternDefName} finds in the style in scope. */
  readonly accentuationPatternDef: AccentuationPattern;
  /** `@scale` — the factor each accentuation is multiplied by before being added. */
  readonly scale: number;
  /** `@loop`; false means the pattern applies once and the rest of the span is untouched. */
  readonly loop: boolean;
  /**
   * `@stickToMeasures`, default true — whether beats are counted from each measure start
   * (so the pattern re-aligns at every barline) or from the instruction's own date.
   */
  readonly stickToMeasures: boolean;
}
