/**
 * The validation gate every scalar site passes through, and the velocity clamp.
 *
 *     read → validate(input domain) → transform → validate(output domain)
 *
 * The gate lives here rather than inside `transforms.ts` because half of it is registry
 * knowledge: a row may narrow its space's own domain (`meanTempoAt` is open `(0,1)` inside a
 * logit that accepts the closed interval), and only the registry knows that. `transforms.ts`
 * refuses what the arithmetic cannot do; this module refuses what the renderer cannot survive.
 * What becomes of an admitted value — the edit, and the rules an edit obeys — is `edits.ts`.
 */
import { andThen, err, mapErr, ok, type Result } from '../prelude/index.js';
import type { RegistryRow } from './registry.js';
import type { ReportNoteKind } from './report.js';
import { transformInSpace, type ScaleSpace, type TransformRefusalReason } from './transforms.js';

/**
 * A gate refusal, already shaped as the note it becomes — `kind` and `detail` are `note`'s
 * first and last arguments. As the error payload of a {@link Result} it is a value: passed
 * whole, decorated with `mapErr`, threaded through a pipeline like any other.
 */
export interface GateRefusal {
  readonly kind: ReportNoteKind;
  readonly detail: string;
}

export type GateResult = Result<number, GateRefusal>;

/** the refusal reasons, mapped onto the report's closed note vocabulary. */
export function refusalNoteKind(reason: TransformRefusalReason): ReportNoteKind {
  switch (reason) {
    case 'out-of-domain-input':
      return 'out-of-domain-input';
    case 'saturation-to-boundary':
      return 'saturation-refused';
    case 'non-finite-result':
      return 'non-finite-result';
  }
}

/**
 * A domain guard as a value: the number where the predicate holds, the refusal where it does
 * not. The refusal is a thunk so that the message — which interpolates the offending value — is
 * built only when there is something to explain.
 */
function admit(value: number, admissible: boolean, refusal: () => GateRefusal): GateResult {
  return admissible ? ok(value) : err(refusal());
}

/**
 * The whole gate for one scalar site: the row's input predicate, the transform, and the
 * output finiteness check, chained as this module's `validate → transform → validate`. The
 * middle step is a plain `mapErr` — `transformInSpace` already answers with a `Result`, and
 * all this layer adds is registry context (the per-row narrowing) on the way past.
 *
 * A value failing the input predicate is refused rather than repaired. The renderer does not
 * enforce these domains, so real documents carry values that render benignly today and become
 * `NaN` under exaggeration — `curvature="1.5"` at `s = 2.5` is `1 − (−0.5)^2.5`, and a `NaN`
 * escapes every renderer clamp because every `NaN` comparison is false.
 */
export function gateAndTransform(
  row: RegistryRow,
  space: ScaleSpace,
  value: number,
  factor: number,
): GateResult {
  const input = admit(value, row.valueDomain(value), () => ({
    kind: 'out-of-domain-input',
    detail: `@${row.attribute} = ${value} is outside the domain the design gives it`,
  }));

  const transformed = andThen(input, (admissible) =>
    mapErr(transformInSpace(space, admissible, factor), (reason) => ({
      kind: refusalNoteKind(reason),
      detail: `@${row.attribute}: ${reason} transforming ${admissible} by s = ${factor}`,
    })),
  );

  return andThen(transformed, (result) =>
    admit(result, Number.isFinite(result), () => ({
      kind: 'non-finite-result',
      detail: `@${row.attribute}: transforming ${value} by s = ${factor} left the finite range`,
    })),
  );
}

/** A dynamics level clamped into the caller's musical range, and whether it bit. */
export function clampIntoRange(
  value: number,
  range: { readonly min: number; readonly max: number },
): { readonly value: number; readonly clamped: boolean } {
  if (value < range.min) return { value: range.min, clamped: true };
  if (value > range.max) return { value: range.max, clamped: true };
  return { value, clamped: false };
}
