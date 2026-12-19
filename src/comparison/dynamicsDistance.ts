/**
 * The dynamics deviation density and its integral.
 *
 * `p_dynamics(t) = |ln volume_A(t) − ln volume_B(t)| / jnd_dynamics`, integrated over the
 * window in quarters, so the unit is JND·quarters as everywhere else.
 *
 * Walked by `integrateDifference` over the refinement grid, as tempo is, with only the row's
 * `jnd` consumed; the split points differ. Tempo needs the graded mesh because `u^e` has a boundary layer whose width depends on
 * `e`; the Bézier — a fixed-degree polynomial reparametrized by a monotone cubic — has no such
 * layer, so plain GL-10 per cell with the absolute value resolved at crossings is its rule.
 *
 * The curve integrated here is the IDEAL one (the rule 3): `volumeAt` inverts the x-component
 * to machine precision rather than to `tForDate`'s one-tick tolerance. That is what makes GL-10
 * meaningful — against the renderer's staircase it would integrate thousands of jumps.
 */
import { comparisonRowFor } from './registry.js';
import { integrateDifference, integratedCell, type CurveDistance } from './piecewise.js';
import { dynamicsSegmentAt, volumeOverCell, type DynamicsCurve } from './dynamicsCurve.js';
import { refinementGridTicks, type ComparisonWindow } from './window.js';
import { IDENTITY_CANONICAL_PAIR, canonicalValue, type CanonicalPair } from './decomposition.js';

/**
 * The subdivision count for a cell where BOTH sides are live Bézier transitions — 16, per
 * which supersedes the 4.
 *
 * Fixed and equal, in the graded mesh's spirit: there is no closed-form critical point for a
 * Bézier pair the way there is for power-vs-power tempo (the rule 2), so completeness is
 * bought by subdividing rather than by solving, and `integrateAbsolute` resolves one crossing
 * per sub-interval.
 *
 * 16 rather than 4 because 4 was measured insufficient. 4 was set on the argument that the
 * smoothstep's bounded curvature makes three crossings inside one quarter-cell impossible; that
 * argument lives in `t`, while the clustering lives in `x`, after the monotone
 * reparametrization, where strong protraction pushes crossings together. On an ordinary
 * non-degenerate pair — `40→80` at `curvature 0.9, protraction 0.9` against `38→84` at
 * `curvature 0, protraction 0.9`, control points in range and `x(t)` monotone — the log
 * difference crosses at `x = 0.598, 0.914, 0.984`, the last two 0.07 apart and inside one
 * quarter. Measured against a 4·10⁵-point Simpson reference:
 *
 * | K | relative error |
 * |---|---|
 * | 1, 2, 4 | 6.5·10⁻² |
 * | 8 | 4.8·10⁻² |
 * | 16 | 2.7·10⁻⁸ |
 *
 * Exported for the pedal dimension: `<movement>` runs the same machinery — the same
 * `innerControlPointsXPositions`, the same smoothstep value fraction — differing only in its
 * defaults and its output range, so the measurement transfers to the pedal curve and
 * `pedalDistance` uses this constant rather than a second one that could drift from it.
 */
export const BEZIER_PAIR_SUBDIVISIONS = 16;

/** `d_dynamics` in JND·quarters, cell by cell; never capped. */
export interface DynamicsDistance extends CurveDistance {
  readonly jnd: number;
}

/**
 * `d_dynamics` over the window, cell by cell.
 *
 * Cells where BOTH sides are live Bézier transitions are cut into
 * {@link BEZIER_PAIR_SUBDIVISIONS} equal pieces first: two Béziers over one span can
 * cross more than once and `integrateAbsolute` resolves only one crossing per sub-interval, so
 * a single-interval reading integrates such a cell slightly LOW. Every constant-vs-anything
 * cell is untouched. Residual risk: a pair crossing three or more times inside a SIXTEENTH of a
 * cell would still be under-resolved — far outside anything the measured sweep produced, and
 * the quadrature-level test pins the sweep so a future change to the constant has to face it.
 */
export function dynamicsDistance(
  a: DynamicsCurve,
  b: DynamicsCurve,
  window: ComparisonWindow,
  ticksPerQuarter: number,
  jndOverride?: number,
  canonical: CanonicalPair = IDENTITY_CANONICAL_PAIR,
): DynamicsDistance {
  const jnd = jndOverride ?? comparisonRowFor('dynamics/dynamics@volume').jnd;
  const grid = refinementGridTicks(a, b, window, ticksPerQuarter);

  const distance = integrateDifference(grid, window, ticksPerQuarter, (cellStart, cellEnd) => {
    // The grid holds every breakpoint of both curves, so each segment governs its whole cell.
    const segmentA = dynamicsSegmentAt(a, cellStart);
    const segmentB = dynamicsSegmentAt(b, cellStart);
    const volumeA = volumeOverCell(a, segmentA, cellStart, cellEnd);
    const volumeB = volumeOverCell(b, segmentB, cellStart, cellEnd);
    const difference = (ticks: number) =>
      canonicalValue(canonical.a, Math.log(volumeA(ticks))) -
      canonicalValue(canonical.b, Math.log(volumeB(ticks)));

    // Subdivide only where both sides are live transitions.
    const bothBezier = segmentA?.kind === 'bezier' && segmentB?.kind === 'bezier';
    const splitPoints: number[] = [];
    if (bothBezier)
      for (let k = 1; k < BEZIER_PAIR_SUBDIVISIONS; ++k)
        splitPoints.push(cellStart + ((cellEnd - cellStart) * k) / BEZIER_PAIR_SUBDIVISIONS);

    return integratedCell(difference, jnd, cellStart, cellEnd, ticksPerQuarter, splitPoints);
  });
  return { ...distance, jnd };
}
