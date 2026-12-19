/**
 * The asynchrony deviation density and its integral.
 *
 * `p_asynchrony(t) = d_row(offset_A(t), offset_B(t))` where `d_row` is the capped local metric,
 * not a bare difference. This is the one dimension whose density IS `localDistance` rather
 * than an integral over a curve, and the reason is `⊥`: a span the renderer poisons with NaN has no value
 * to subtract, and the design prices it at `δ_row` from everything and 0 from itself. Feeding it
 * through the same function that prices ordinary offsets keeps the density total over the
 * window and the metric axioms intact.
 *
 * Both curves are step functions, so every cell of the refinement grid is constant and the
 * integral over a cell is `d_row × cell length` — exact, no quadrature error. This dimension's
 * entry in the per-family epsilon record is therefore 0 in both units.
 *
 * The `step` role is what `localDistance` was built for: curve dimensions integrate and
 * consume only the row's `jnd`; step and event rows use the capped attribute metric.
 */
import { canonicalLocalDistance, comparisonRowFor } from './registry.js';
import { constantCell, integrateDifference, type CurveDistance } from './piecewise.js';
import { offsetAt, type AsynchronyCurve } from './asynchronyCurve.js';
import { refinementGridTicks, type ComparisonWindow } from './window.js';
import { IDENTITY_CANONICAL_PAIR, type CanonicalPair } from './decomposition.js';

/** `d_asynchrony` in JND·quarters, cell by cell, each cell at the capped local metric. */
export interface AsynchronyDistance extends CurveDistance {
  readonly jnd: number;
}

/**
 * `d_asynchrony` over the window — exact, cell by cell.
 *
 * The offset is read at the cell's left edge, which is sound because the grid carries every
 * breakpoint of both curves: no step falls strictly inside a cell, so the left edge's value is
 * the cell's value throughout. Right continuity makes the left edge the correct probe.
 */
export function asynchronyDistance(
  a: AsynchronyCurve,
  b: AsynchronyCurve,
  window: ComparisonWindow,
  ticksPerQuarter: number,
  canonical: CanonicalPair = IDENTITY_CANONICAL_PAIR,
  jndOverride?: number,
): AsynchronyDistance {
  const registryRow = comparisonRowFor('asynchrony/asynchrony@milliseconds.offset');
  const row = jndOverride === undefined ? registryRow : { ...registryRow, jnd: jndOverride };
  const grid = refinementGridTicks(a, b, window, ticksPerQuarter);

  // Constant across each cell — see this function's note on the left-edge probe.
  const distance = integrateDifference(grid, window, ticksPerQuarter, (cellStart, cellEnd) =>
    constantCell(
      canonicalLocalDistance(row, offsetAt(a, cellStart), offsetAt(b, cellStart), canonical),
      cellStart,
      cellEnd,
      ticksPerQuarter,
    ),
  );
  return { ...distance, jnd: row.jnd };
}
