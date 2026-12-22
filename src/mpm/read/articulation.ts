/**
 * How the renderer reads an articulation's duration attributes, as data both the expression
 * transform and the comparison consult.
 */

/**
 * On an INLINE `<articulation>` the original duration is read once up front, so the
 * tick-duration attributes do not compose: the last non-neutral one wins, with precedence
 * `absoluteDurationChange > relativeDuration > absoluteDuration`. On `<articulationDef>` they
 * DO compose, so this rule is keyed on the element, never on the attribute name.
 */
export const INLINE_DURATION_PRECEDENCE: readonly string[] = [
  'absoluteDurationChange',
  'relativeDuration',
  'absoluteDuration',
];
