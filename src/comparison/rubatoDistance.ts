/**
 * The rubato deviation density and its integral.
 *
 * `p_rubato(t) = |δ_A(t) − δ_B(t)| / jnd_rubato`, with `δ` the displacement in quarters and the
 * JND likewise in quarters (1/16 by default). Integrated over the window, the unit is
 * JND·quarters, as everywhere else.
 *
 * The grid carries every frame boundary the curve reader admitted, capped.
 * Those boundaries matter more here than in the other dimensions: `δ` has a saw-tooth
 * discontinuity at each one — it climbs across the frame and drops back at the wrap — so a cell
 * straddling a boundary would have GL-10 integrating across a jump.
 */
import { comparisonRowFor, localDistance } from './registry.js';
import { powerCriticalPoint } from './quadrature.js';
import { cappedCell, constantCell, integrateDifference, type CurveDistance } from './piecewise.js';
import {
  displacementTicksAt,
  isRubatoBottomAt,
  rubatoSegmentAt,
  type RubatoCurve,
  type RubatoSegment,
} from './rubatoCurve.js';
import { bottom, valued } from './values.js';
import { refinementGridTicks, type ComparisonWindow } from './window.js';
import { IDENTITY_CANONICAL_PAIR, canonicalValue, type CanonicalPair } from './decomposition.js';

/**
 * Subdivision count for rubato cells — rule 2c.
 *
 * 16, matching the Bézier constant. Emitted alongside the structural split rather than as
 * a fallback for cells whose frames do not align; see the call site for RG-3's numbers.
 */
const RUBATO_FALLBACK_SUBDIVISIONS = 16;

/**
 * The structural split point of a frame-aligned rubato cell — the rule 2c.
 *
 * Within one shared frame `Δδ(x) = L·[α·x^p − β·x^q + (ls_A − ls_B)]` with
 * `α = ee_A − ls_A`, `β = ee_B − ls_B`. Its derivative has exactly one positive root, so the
 * difference has exactly one interior stationary point and at most two zeros — the same
 * structure the rule 2 already solves for tempo. Splitting there leaves two monotone
 * branches and makes the existing bisection complete.
 *
 * Arguments are canonically ordered by `(intensity, L·(ee−ls))` smaller-first, for the reason
 * the design gives: `Math.pow` is not reciprocal-symmetric, so document order would leak into
 * the reported bits and break determinism.
 */
export function rubatoCriticalPointTicks(
  a: RubatoSegment,
  b: RubatoSegment,
  cellStart: number,
  cellEnd: number,
): readonly number[] {
  if (a.neutral || b.neutral) return [];
  if (a.frameLengthTicks !== b.frameLengthTicks) return [];
  const frameLength = a.frameLengthTicks;
  if (!Number.isFinite(frameLength) || frameLength <= 0) return [];
  // Frames must be in phase as well as equal in length, or `x` is not a shared coordinate.
  const phaseA = ((a.startTicks % frameLength) + frameLength) % frameLength;
  const phaseB = ((b.startTicks % frameLength) + frameLength) % frameLength;
  if (phaseA !== phaseB) return [];

  const spanA = a.earlyEnd - a.lateStart;
  const spanB = b.earlyEnd - b.lateStart;
  const [first, second] =
    a.intensity !== b.intensity
      ? a.intensity < b.intensity
        ? [
            { delta: frameLength * spanA, exponent: a.intensity },
            { delta: frameLength * spanB, exponent: b.intensity },
          ]
        : [
            { delta: frameLength * spanB, exponent: b.intensity },
            { delta: frameLength * spanA, exponent: a.intensity },
          ]
      : frameLength * spanA <= frameLength * spanB
        ? [
            { delta: frameLength * spanA, exponent: a.intensity },
            { delta: frameLength * spanB, exponent: b.intensity },
          ]
        : [
            { delta: frameLength * spanB, exponent: b.intensity },
            { delta: frameLength * spanA, exponent: a.intensity },
          ];

  const u = powerCriticalPoint(first.delta, first.exponent, second.delta, second.exponent);
  if (u === null) return [];

  // Map u into every frame the cell touches. The grid already carries frame boundaries, so
  // in practice a cell lies inside one frame — the loop is what makes that an observation
  // rather than an assumption.
  const points: number[] = [];
  const firstFrame = Math.floor((cellStart - a.startTicks) / frameLength);
  const lastFrame = Math.floor((cellEnd - a.startTicks) / frameLength);
  for (let k = firstFrame; k <= lastFrame; ++k) {
    const t = a.startTicks + (k + u) * frameLength;
    if (t > cellStart && t < cellEnd) points.push(t);
  }
  return points;
}

/** `d_rubato` in JND·quarters, cell by cell, capped at `2·δ_row`. */
export interface RubatoDistance extends CurveDistance {
  readonly jnd: number;
}

/**
 * `d_rubato` over the window.
 *
 * The displacement is converted from ticks to quarters *before* the difference is taken, so
 * the integrand is already in the JND's unit and the only remaining conversion is the
 * abscissa's — the same `/ ticksPerQuarter` every dimension applies once per cell.
 */
export function rubatoDistance(
  a: RubatoCurve,
  b: RubatoCurve,
  window: ComparisonWindow,
  ticksPerQuarter: number,
  jndOverride?: number,
  canonical: CanonicalPair = IDENTITY_CANONICAL_PAIR,
): RubatoDistance {
  const row = comparisonRowFor('rubato/rubato@frameLength');
  const jnd = jndOverride ?? row.jnd;
  const cap = 2 * row.delta;
  const grid = refinementGridTicks(a, b, window, ticksPerQuarter);

  const distance = integrateDifference(grid, window, ticksPerQuarter, (cellStart, cellEnd) => {
    // MINOR-4 gave this dimension a `⊥` route, so the capped integrator is forced here as
    // for accentuation and pedal: an uncapped value-value integral alongside a `δ`-priced `⊥`
    // breaks the triangle inequality the moment a `⊥` document is the middle term. The `⊥`-ness
    // is decided at the cell's left edge, sound because the grid carries every poisoned
    // interval's end.
    const bottomA = isRubatoBottomAt(a, cellStart);
    const bottomB = isRubatoBottomAt(b, cellStart);
    if (bottomA || bottomB) {
      const local = localDistance(
        row,
        bottomA
          ? bottom('renderer-error')
          : valued(displacementTicksAt(a, cellStart) / ticksPerQuarter),
        bottomB
          ? bottom('renderer-error')
          : valued(displacementTicksAt(b, cellStart) / ticksPerQuarter),
      );
      return constantCell(local, cellStart, cellEnd, ticksPerQuarter);
    }

    const difference = (ticks: number) =>
      canonicalValue(canonical.a, displacementTicksAt(a, ticks) / ticksPerQuarter) -
      canonicalValue(canonical.b, displacementTicksAt(b, ticks) / ticksPerQuarter);

    // the rule 2c: structural split for frame-aligned cells, fixed subdivision otherwise.
    const segmentA = rubatoSegmentAt(a, cellStart);
    const segmentB = rubatoSegmentAt(b, cellStart);
    // emit BOTH sets, not one or the other. With the half-open probe in place,
    // RG-3 measured u* alone leaving 4 of 3906 pairs wrong by >0.1 % (worst 1.400e-3) where
    // K=16 alone left 0 (worst 2.718e-4). Both worst cases are `intensity = 0.25`, whose x^0.25
    // has an infinite slope at x = 0 — a boundary layer a two-panel structural split leaves
    // inside one GL-10 panel and a sixteen-panel mesh confines. Emitting both keeps rule 2c's
    // structural claim and takes the residual to 0 of 3906, worst 2.718e-4.
    const splitPoints: number[] = [];
    if (segmentA !== null && segmentB !== null) {
      splitPoints.push(...rubatoCriticalPointTicks(segmentA, segmentB, cellStart, cellEnd));
      for (let k = 1; k < RUBATO_FALLBACK_SUBDIVISIONS; ++k)
        splitPoints.push(cellStart + ((cellEnd - cellStart) * k) / RUBATO_FALLBACK_SUBDIVISIONS);
    }

    return cappedCell(difference, jnd, cap, cellStart, cellEnd, ticksPerQuarter, splitPoints);
  });
  return { ...distance, jnd };
}
