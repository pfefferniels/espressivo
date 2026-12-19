/**
 * The distance between two piecewise curves: one walk over the refinement grid, one price per
 * cell, the prices summed in date order.
 *
 * Every curve dimension shares this walk and differs only in how it prices a cell. Three cell
 * rules cover them: {@link constantCell} for a cell on which the density cannot change,
 * {@link integratedCell} for `∫|g_A − g_B|/jnd`, and {@link cappedCell} for the same integral
 * under the `2·δ_row` cap a dimension with a reachable `⊥` needs.
 */
import { pairwise } from '../prelude/index.js';
import { CompensatedSum, integrateAbsolute, integrateCappedAbsolute } from './quadrature.js';
import type { TickSpan } from './segments.js';
import type { ComparisonWindow, WithBreakpoints } from './window.js';

/**
 * A curve given as segments over common ticks.
 *
 * Invariant: `segments` is ascending by `startTicks`, and no segment starts, and no discontinuity
 * of the curve falls, strictly between two consecutive entries of `breakpointsTicks`.
 */
export interface PiecewiseCurve<S extends TickSpan> extends WithBreakpoints {
  readonly segments: readonly S[];
}

/** What one cell of the grid contributes. */
export interface CellPrice {
  /** `∫_cell p`, in JND·quarters. */
  readonly mass: number;
  /** True where the cap bound the cell: a `⊥` side, or a difference past `2·δ_row`. */
  readonly capped: boolean;
  /**
   * `p(t)` in JND per quarter, at a position in quarters: the integrand `mass` was computed
   * from, for refining segment boundaries to the roots of `p − τ`. `mass` is the authority
   * where the two disagree.
   */
  readonly densityAt: (quarters: number) => number;
}

/** One cell of the grid, `[startTicks, endTicks)`, with its price. */
export type PricedCell<P extends CellPrice = CellPrice> = {
  readonly startTicks: number;
  readonly endTicks: number;
  readonly startQuarters: number;
  readonly endQuarters: number;
} & P;

/** A curve dimension's distance over the window. */
export interface CurveDistance<P extends CellPrice = CellPrice> {
  /** The cells' masses summed in ascending order with compensation, in JND·quarters. */
  readonly distance: number;
  /** `distance` over the window length in quarters, or null for an empty window. */
  readonly mean: number | null;
  /** Ascending, one per cell of the grid. */
  readonly cells: readonly PricedCell<P>[];
  /** True when any cell was capped. */
  readonly capped: boolean;
}

/**
 * Prices every cell `[grid[i], grid[i+1])` with `price` and sums the masses in grid order.
 *
 * Summing in ascending date order is what makes the total mirror bit-exactly under swapping the
 * documents, given a `price` symmetric in them. Precondition: `grid` is strictly ascending, as
 * `refinementGridTicks` returns it, and `ticksPerQuarter > 0`.
 * Complexity: one `price` call per cell.
 */
export function integrateDifference<P extends CellPrice>(
  grid: readonly number[],
  window: ComparisonWindow,
  ticksPerQuarter: number,
  price: (cellStart: number, cellEnd: number) => P,
): CurveDistance<P> {
  const cells: PricedCell<P>[] = [];
  const total = new CompensatedSum();
  let anyCapped = false;

  for (const [cellStart, cellEnd] of pairwise(grid)) {
    const priced = price(cellStart, cellEnd);
    if (priced.capped) anyCapped = true;
    total.add(priced.mass);
    cells.push({
      startTicks: cellStart,
      endTicks: cellEnd,
      startQuarters: cellStart / ticksPerQuarter,
      endQuarters: cellEnd / ticksPerQuarter,
      ...priced,
    });
  }

  const length = window.endQuarters - window.startQuarters;
  return {
    distance: total.total,
    mean: length > 0 ? total.total / length : null,
    cells,
    capped: anyCapped,
  };
}

/**
 * A cell on which the density is the constant `local.distance`: mass `density × length`, exact.
 *
 * The rule for a step curve, and for a cell where either side is `⊥` and so priced at `δ_row`.
 */
export function constantCell(
  local: { readonly distance: number; readonly capped: boolean },
  cellStart: number,
  cellEnd: number,
  ticksPerQuarter: number,
): CellPrice {
  const lengthQuarters = (cellEnd - cellStart) / ticksPerQuarter;
  return {
    mass: local.distance * lengthQuarters,
    capped: local.capped,
    densityAt: () => local.distance,
  };
}

/**
 * `∫ |difference| / jnd` over the cell, uncapped; `difference` is `g_A − g_B` at a position in
 * ticks.
 *
 * Precondition: every sign change of `difference` in the cell is alone in its piece of the cell
 * as `splitPoints` cut it (see `integrateAbsolute`).
 */
export function integratedCell(
  difference: (ticks: number) => number,
  jnd: number,
  cellStart: number,
  cellEnd: number,
  ticksPerQuarter: number,
  splitPoints: readonly number[],
): CellPrice {
  return {
    mass: integrateAbsolute(difference, cellStart, cellEnd, splitPoints) / ticksPerQuarter / jnd,
    capped: false,
    densityAt: (quarters) => Math.abs(difference(quarters * ticksPerQuarter)) / jnd,
  };
}

/**
 * `∫ min(|difference| / jnd, cap)` over the cell; `difference` is `g_A − g_B` at a position in
 * ticks.
 *
 * Precondition: as {@link integratedCell}, for the cap crossings as well (see
 * `integrateCappedAbsolute`).
 */
export function cappedCell(
  difference: (ticks: number) => number,
  jnd: number,
  cap: number,
  cellStart: number,
  cellEnd: number,
  ticksPerQuarter: number,
  splitPoints: readonly number[],
): CellPrice {
  const integral = integrateCappedAbsolute(
    (ticks) => difference(ticks) / jnd,
    cap,
    cellStart,
    cellEnd,
    splitPoints,
  );
  return {
    mass: integral.mass / ticksPerQuarter,
    capped: integral.capped,
    densityAt: (quarters) => Math.min(Math.abs(difference(quarters * ticksPerQuarter)) / jnd, cap),
  };
}
