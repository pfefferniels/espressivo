/**
 * The accentuation deviation density and its integral.
 *
 * `p_accentuation(t) = min( |c_A(t) − c_B(t)| / jnd_velocity , 2·δ_row )` where
 * `c(t) = scale · getAccentuationAt(beat(t))` is the per-beat velocity contribution, integrated
 * over the window in quarters. The unit is JND·quarters, and the JND is the velocity
 * constant — this is the one dimension whose curve is already in MIDI velocity units, so `T` is
 * the identity and no logarithm is involved.
 *
 * ## The integral is exact, and the grid is what makes it so
 *
 * `c` is piecewise affine in score time: `beat(t)` is affine in `t` inside one cycle, and
 * `getAccentuationAt` is affine in `beat` between two consecutive accentuations. So on a cell
 * carrying no breakpoint of either curve, the difference is affine, GL-10 integrates it
 * exactly, and the only error left is the one `integrateCappedAbsolute` removes by splitting at
 * the root and at the cap crossing. This dimension's entry in the per-family epsilon record
 * is therefore 0 in both units, as asynchrony's is.
 *
 * That rests on {@link accentuationBreakpointsTicks} being complete. The curve breaks at four
 * kinds of place, all four enumerated there: the instruction dates, the cycle wraps (`beat`
 * jumps from its maximum back to 1), the beats of the pattern's own accentuations, and — where
 * `@loop` is off — the single tick at which the renderer breaks out of the span and the
 * contribution drops to 0.
 *
 * One discontinuity is deliberately not a breakpoint: `getAccentuationAt` returns `@value`
 * exactly on an accentuation's beat while approaching `@transition.from` from the right, so
 * the curve has a removable jump at a single point. A single point has measure zero and cannot
 * change an integral; GL-10's nodes are strictly interior and never land on it.
 *
 * The density is capped at `2·δ_row`, the most any two values of the row are priced apart.
 */
import { comparisonRowFor } from './registry.js';
import { cappedCell, integrateDifference, type CurveDistance } from './piecewise.js';
import {
  accentuationContributionAt,
  phaseOriginOf,
  rendererDefaultBeatGrid,
  type AccentuationCurve,
  type BeatGrid,
} from './accentuationCurve.js';
import { gridTicks, type ComparisonWindow } from './window.js';
import { IDENTITY_CANONICAL_PAIR, canonicalValue, type CanonicalPair } from './decomposition.js';

/**
 * The accentuation curve as a `SampledCurve` for the decomposition.
 *
 * `T` is the identity here (the space is gain-ordered), so the decomposition's `level` and
 * `gain` come out in MIDI velocity units.
 */
export function accentuationSampler(
  curve: AccentuationCurve,
  ticksPerQuarter: number,
  grid: BeatGrid = rendererDefaultBeatGrid(),
): (ticks: number) => number {
  return (ticks) => accentuationContributionAt(curve, ticks, ticksPerQuarter, grid);
}

/** `d_accentuation` in JND·quarters, cell by cell, capped at `2·δ_row`. */
interface AccentuationDistance extends CurveDistance {
  readonly jnd: number;
  /** Where the two documents disagree about the beat grid the phase is anchored to. */
  readonly timeSignatureSourceMismatch: boolean;
}

/**
 * Every tick at which one curve can break, inside `[startTicks, endTicks)`.
 *
 * The cycle walk is bounded by the window rather than by the span — `k` runs from the first
 * cycle overlapping the window to the last — so the cost is proportional to the number of
 * measures in the window, not to the piece.
 *
 * A cycle of zero or negative length (a pattern of length 0, a denominator the document made
 * absurd) yields no breakpoints rather than looping forever; `beatAt` returns a constant 1 for
 * that case, so the curve genuinely has no interior break.
 */
function accentuationBreakpointsTicks(
  curve: AccentuationCurve,
  startTicks: number,
  endTicks: number,
  ticksPerQuarter: number,
  grid: BeatGrid = rendererDefaultBeatGrid(),
): readonly number[] {
  const points = new Set<number>();
  const ticksPerBeat = (4 * ticksPerQuarter) / grid.denominator;

  for (const segment of curve.segments) {
    if (segment.startTicks >= endTicks || segment.endTicks <= startTicks) continue;
    points.add(segment.startTicks);
    if (Number.isFinite(segment.endTicks)) points.add(segment.endTicks);

    const { pattern } = segment;
    const patternLengthTicks = (pattern.length * 4 * ticksPerQuarter) / grid.denominator;
    const cycle = segment.stickToMeasures ? ticksPerBeat * grid.numerator : patternLengthTicks;

    // @loop off: the renderer breaks out of the span one pattern length in, and the
    // contribution is 0 from there on (`accentuate`).
    const spanEnd = segment.loop
      ? segment.endTicks
      : Math.min(segment.endTicks, segment.startTicks + patternLengthTicks);
    if (!segment.loop && Number.isFinite(spanEnd)) points.add(spanEnd);

    if (!(cycle > 0) || !Number.isFinite(cycle)) continue;

    const from = Math.max(segment.startTicks, startTicks);
    const to = Math.min(spanEnd, endTicks);
    if (!(to > from)) continue;

    // Beats at which the pattern breaks: every accentuation's own beat, plus `length + 1`,
    // where `getAccentuationAt` switches to the last accentuation's @transition.to.
    const beats = [...pattern.points.map((point) => point.beat), pattern.length + 1];

    const origin = phaseOriginOf(segment, grid);
    const firstCycle = Math.floor((from - origin) / cycle);
    const lastCycle = Math.floor((to - origin) / cycle);
    for (let k = firstCycle; k <= lastCycle; ++k) {
      const cycleStart = origin + k * cycle;
      if (cycleStart > from && cycleStart < to) points.add(cycleStart);
      for (const beat of beats) {
        const tick = cycleStart + (beat - 1) * ticksPerBeat;
        if (tick > from && tick < to) points.add(tick);
      }
    }
  }

  return [...points].filter((tick) => tick > startTicks && tick < endTicks).sort((x, y) => x - y);
}

/** The sorted, deduplicated union of both curves' breakpoints, clipped to the window. */
export function accentuationGridTicks(
  a: AccentuationCurve,
  b: AccentuationCurve,
  window: ComparisonWindow,
  ticksPerQuarter: number,
  grid: BeatGrid = rendererDefaultBeatGrid(),
): readonly number[] {
  const startTicks = window.startQuarters * ticksPerQuarter;
  const endTicks = window.endQuarters * ticksPerQuarter;
  if (!(endTicks > startTicks)) return [];
  return gridTicks(
    [a, b].map((curve) =>
      accentuationBreakpointsTicks(curve, startTicks, endTicks, ticksPerQuarter, grid),
    ),
    startTicks,
    endTicks,
  );
}

/**
 * `d_accentuation` over the window, cell by cell.
 *
 * `difference` is affine within a cell, so it changes sign at most once there: no split point.
 */
export function accentuationDistance(
  a: AccentuationCurve,
  b: AccentuationCurve,
  window: ComparisonWindow,
  ticksPerQuarter: number,
  grid: BeatGrid = rendererDefaultBeatGrid(),
  jndOverride?: number,
  canonical: CanonicalPair = IDENTITY_CANONICAL_PAIR,
): AccentuationDistance {
  const row = comparisonRowFor('accentuation/accentuationPattern@scale');
  const jnd = jndOverride ?? row.jnd;
  const cap = 2 * row.delta;
  const gridTicks = accentuationGridTicks(a, b, window, ticksPerQuarter, grid);
  const contribution = (curve: AccentuationCurve, ticks: number) =>
    accentuationContributionAt(curve, ticks, ticksPerQuarter, grid);

  const distance = integrateDifference(gridTicks, window, ticksPerQuarter, (cellStart, cellEnd) => {
    const difference = (ticks: number) =>
      canonicalValue(canonical.a, contribution(a, ticks)) -
      canonicalValue(canonical.b, contribution(b, ticks));
    return cappedCell(difference, jnd, cap, cellStart, cellEnd, ticksPerQuarter, []);
  });

  return {
    ...distance,
    jnd,
    timeSignatureSourceMismatch: a.timeSignatureSource !== b.timeSignatureSource,
  };
}
