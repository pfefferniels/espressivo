/**
 * the aggregation and the canonical closing table.
 *
 * `D = Σ_k ω_k d_k`, the aggregate deviation density `p_D = Σ_k ω_k p_k`, its maximal
 * above-threshold segments by Ruzzo–Tompa, and the rows × (segments + remainder) table that
 * closes on `D`.
 *
 * ## Densities are measures, not functions
 *
 * `p_k` = an absolutely continuous part (curves, step functions, distribution spans) plus
 * atoms at event dates. {@link DimensionDensity} carries both, because the table has to sum
 * both and flattening atoms into an average density would put an articulation event's mass in
 * the wrong column — atoms are exactly where the mass is concentrated.
 *
 * A matched pair of events at differing dates is not an atom: the design spreads its mass uniformly
 * over `[min(dA, dB), max(dA, dB)]`, so `λ_date` is visible in the timeline instead of
 * teleporting the difference to one end. {@link DensityAtom} therefore carries an interval, and
 * a point mass is the case where the two ends coincide.
 *
 * ## Root refinement needs a pointwise density
 *
 * the design requires the segment boundaries to be refined to the roots of `p_D − τ_D`, because
 * `p_D` is continuous inside a cell for the curve dimensions and a cell-quantized edge can sit
 * many bars from the true crossing. That needs `p_k` evaluated at a point, which not every
 * dimension can do. {@link DensityCell.densityAt} is therefore optional: where a dimension
 * supplies it the roots are found and the boundaries are exact; where it does not the cell's
 * mean density stands in and {@link SegmentPass.cellQuantizedDimensions} names the dimensions
 * that fell back, so a report can say which boundaries are approximate.
 *
 * ## The table closes for any partition
 *
 * For any partition `{S_s}` of the window, `Σ_s ∫_{S_s} p_k = d_k` by countable additivity and
 * `Σ_k ω_k Σ_s c_{k,s} = D` because `D` is a weighted sum. Ruzzo–Tompa decides only
 * which partition is reported; `D` itself does not depend on the segmentation.
 */
import {
  filterMap,
  fromEntriesExact,
  pairwise,
  partitionPoint,
  zipWith,
} from '../prelude/index.js';
import { elementAt, numberAt } from '../prelude/seq.js';
import { CompensatedSum, bisectSignChange, gaussLegendre10 } from './quadrature.js';
import { COMPARISON_DIMENSIONS, type ComparisonDimension } from './registry.js';

/** What an out-of-range read into one of this module's sequences is called (`indexing.ts`). */
const CELLS = "a segment pass's scored cells";
const RUNS = "Ruzzo-Tompa's run list";
const TABLE = "the segment table's cells";
const SPANS = "a density's cells or atoms";

/**
 * the event constant, in quarters.
 *
 * `κ` makes one 1-JND event commensurable with `κ` quarters of 1-JND sustained deviation, which
 * is what lets an atom and a cell share a column of the same table: an alignment's optimum is
 * in JND, the table is in JND·quarters, and `κ` is the bridge. Default 1 [convention],
 * non-overridable in v1.
 */
export const EVENT_KAPPA_QUARTERS = 1;

/** the per-dimension threshold: one JND, by construction of the units. */
export const DEFAULT_THRESHOLD_JND = 1;

/**
 * The absolutely continuous part of one dimension's density over one cell of its own grid.
 *
 * `mass` is the authority — what the dimension integrated, and what the row sum must reproduce.
 * `densityAt` is an optional refinement used only to locate threshold crossings inside the
 * cell; a sampler whose integral disagrees with `mass` can move a segment boundary but no
 * reported mass.
 */
export interface DensityCell {
  readonly startQuarters: number;
  readonly endQuarters: number;
  /** `∫_cell p_k`, in JND·quarters. */
  readonly mass: number;
  /** `p_k(t)` in JND per quarter, or null where the dimension cannot evaluate a point. */
  readonly densityAt: ((quarters: number) => number) | null;
}

/**
 * Event mass (the atoms, the spreading rule).
 *
 * A point mass has `startQuarters === endQuarters`. A matched pair at differing dates spreads
 * uniformly over the interval between them.
 */
export interface DensityAtom {
  readonly startQuarters: number;
  readonly endQuarters: number;
  /** JND·quarters — already multiplied by {@link EVENT_KAPPA_QUARTERS} by the caller. */
  readonly mass: number;
}

export interface DimensionDensity {
  readonly dimension: ComparisonDimension;
  readonly cells: readonly DensityCell[];
  readonly atoms: readonly DensityAtom[];
  /** `d_k` as the dimension computed it — the row sum's authority (see {@link DensityCell}). */
  readonly distance: number;
}

/** A cell of the segment grid, scored against the threshold. */
export interface ScoredCell {
  readonly startQuarters: number;
  readonly endQuarters: number;
  /** Mass of `p_D` in this cell, weighted. */
  readonly mass: number;
  /** `mass − τ_D · length` — the mass form, so atoms and zero-width cells work. */
  readonly score: number;
}

/** A maximal above-threshold run, before the report's shape is put on it. */
export interface AggregateSegment {
  readonly startQuarters: number;
  readonly endQuarters: number;
  readonly lengthQuarters: number;
  /** JND·quarters. */
  readonly mass: number;
  /** JND per quarter. */
  readonly mean: number;
  /** JND per quarter — the maximum cell density inside the run. */
  readonly peak: number;
  readonly peakAtQuarters: number;
  /** Ruzzo–Tompa's score for the run: `mass − τ_D · length`. */
  readonly score: number;
  readonly rank: number;
}

export interface SegmentPass {
  readonly cells: readonly ScoredCell[];
  readonly segments: readonly AggregateSegment[];
  /**
   * Mass of `p_D` outside every segment — the table's last column. Clamped at 0;
   * see {@link remainderUnderflow} for the magnitude that was clamped away.
   */
  readonly remainderMass: number;
  /**
   * How far below zero the subtraction went, `≥ 0`, before the clamp.
   *
   * A mass is non-negative, and this one is computed by subtraction from the row total — which
   * is what makes the table close exactly — so it inherits the root refinement's quadrature
   * error with the opposite sign. Measured on four of the seven vendored pairs, worst `−1.83`
   * against a `D` of 22357 (8e-5 of it); the walker cannot see it, because a negative mass
   * is finite. The magnitude is reported rather than discarded so that a reader can tell
   * whether the segmentation is well conditioned.
   */
  readonly remainderUnderflow: number;
  readonly thresholdPerQuarter: number;
  /**
   * Dimensions whose cells carried no pointwise density, so their threshold crossings were
   * located at cell resolution rather than exactly (the concern, reported).
   */
  readonly cellQuantizedDimensions: readonly ComparisonDimension[];
}

/** the rows × (segments + remainder) table, row-major. */
export interface AttributionTable {
  readonly dimensions: readonly ComparisonDimension[];
  readonly columnCount: number;
  /** Unweighted `c_{k,s}`, row-major: `dimensions.length × columnCount`. */
  readonly cells: readonly number[];
  /** `= d_k`, unweighted. */
  readonly rowSums: readonly number[];
  /** Weighted column totals. */
  readonly columnSums: readonly number[];
  /** `= D`. */
  readonly total: number;
  /** `|Σ columnSums − D|`; pinned at `≤ 1e−12 · D`. */
  readonly residual: number;
}

/** The weight vector, defaulted and validated by the caller (the `ω_k = 1`). */
export type DimensionWeights = Readonly<Record<ComparisonDimension, number>>;

/** `ω_k = 1` for every dimension — the default. */
export function defaultWeights(): DimensionWeights {
  return fromEntriesExact(COMPARISON_DIMENSIONS, () => 1);
}

/** `τ_k = 1` JND for every dimension — the threshold. */
export function defaultThresholds(): DimensionWeights {
  return fromEntriesExact(COMPARISON_DIMENSIONS, () => DEFAULT_THRESHOLD_JND);
}

/**
 * `D = Σ_k ω_k d_k`.
 *
 * Compensated, and summed in `COMPARISON_DIMENSIONS` order rather than in the order the
 * densities arrive: floating-point addition is not associative, so an order that depended on
 * which document was `a` would put a one-ulp asymmetry into the headline number.
 */
export function aggregateDistance(
  densities: readonly DimensionDensity[],
  weights: DimensionWeights,
): number {
  const byDimension = new Map(densities.map((density) => [density.dimension, density]));
  const total = new CompensatedSum();
  for (const dimension of COMPARISON_DIMENSIONS) {
    const density = byDimension.get(dimension);
    if (density === undefined) continue;
    total.add(weights[dimension] * density.distance);
  }
  return total.total;
}

/**
 * The mass `p_k` places in `[start, end)`, cells and atoms together.
 *
 * A partly covered cell is assumed to distribute its mass uniformly, which is exact whenever
 * the segment grid carries every cell edge — and it does, by construction of
 * {@link segmentPass}. The clause is there so a caller passing a coarser interval still gets a
 * defined answer.
 *
 * Complexity: O(n) in the density's cells and atoms.
 */
export function massIn(
  density: DimensionDensity,
  startQuarters: number,
  endQuarters: number,
): number {
  return indexedMassIn(indexDensity(density), startQuarters, endQuarters);
}

/**
 * {@link massIn} over an indexed density: the cells and atoms it visits, and the order it sums
 * them in, are those of a scan over the whole density.
 *
 * Complexity: O(r log n + k) for r runs (see {@link SpanIndex}), n spans and k spans meeting the
 * interval; O(n) for a non-finite bound.
 */
function indexedMassIn(
  indexed: IndexedDensity,
  startQuarters: number,
  endQuarters: number,
): number {
  const total = new CompensatedSum();
  forEachCandidate(
    indexed.cells,
    (start) => start < endQuarters,
    (end) => end > startQuarters,
    (cell) => {
      const low = Math.max(cell.startQuarters, startQuarters);
      const high = Math.min(cell.endQuarters, endQuarters);
      if (!(high > low)) return;
      total.add(cellMassBetween(cell, low, high));
    },
  );
  // With a non-finite bound an atom's overlap can be `NaN`, which the test below counts, so
  // every atom is a candidate.
  const finite = Number.isFinite(startQuarters) && Number.isFinite(endQuarters);
  forEachCandidate(
    indexed.atoms,
    (start) => !finite || start < endQuarters,
    (end) => !finite || end >= startQuarters,
    (atom) => {
      if (atom.endQuarters === atom.startQuarters) {
        // A point mass belongs to the cell it opens — right continuity, so an atom
        // on a boundary is charged once.
        if (atom.startQuarters >= startQuarters && atom.startQuarters < endQuarters)
          total.add(atom.mass);
        return;
      }
      const overlap = overlapLength(atom, startQuarters, endQuarters);
      if (overlap <= 0) return;
      total.add((atom.mass * overlap) / (atom.endQuarters - atom.startQuarters));
    },
  );
  return total.total;
}

/**
 * A sequence of spans with its maximal consecutive runs along which `startQuarters` and
 * `endQuarters` are both non-decreasing. A span with a `NaN` bound is a run of its own.
 */
interface SpanIndex<S extends DensityAtom | DensityCell> {
  readonly spans: readonly S[];
  /** `[from, to)` index ranges, ascending, partitioning `spans`. */
  readonly runs: readonly (readonly [number, number])[];
}

/** The {@link SpanIndex} of `spans`. O(n). */
function spanIndex<S extends DensityAtom | DensityCell>(spans: readonly S[]): SpanIndex<S> {
  const runs: (readonly [number, number])[] = [];
  let from = 0;
  for (const [index, [previous, span]] of pairwise(spans).entries())
    if (!(
      span.startQuarters >= previous.startQuarters && span.endQuarters >= previous.endQuarters
    )) {
      runs.push([from, index + 1]);
      from = index + 1;
    }
  if (spans.length > 0) runs.push([from, spans.length]);
  return { spans, runs };
}

/**
 * Visit, in ascending index order, every span whose start satisfies `startOk` and whose end
 * satisfies `endOk`; a span alone in its run is visited regardless.
 *
 * Precondition: along a non-decreasing sequence of non-`NaN` numbers, `startOk` holds on a
 * prefix and `endOk` on a suffix.
 * Complexity: O(r log n + v) for r runs, n spans and v visits.
 */
function forEachCandidate<S extends DensityAtom | DensityCell>(
  index: SpanIndex<S>,
  startOk: (startQuarters: number) => boolean,
  endOk: (endQuarters: number) => boolean,
  visit: (span: S) => void,
): void {
  const { spans } = index;
  for (const [from, to] of index.runs) {
    const spanAt = (offset: number): S => elementAt(spans, from + offset, SPANS);
    const first =
      to - from === 1
        ? from
        : from + partitionPoint(to - from, (offset) => !endOk(spanAt(offset).endQuarters));
    const last =
      to - from === 1
        ? to
        : from + partitionPoint(to - from, (offset) => startOk(spanAt(offset).startQuarters));
    for (let at = first; at < last; ++at) visit(elementAt(spans, at, SPANS));
  }
}

/** A density with its cells and atoms indexed for interval and point queries. */
interface IndexedDensity {
  readonly density: DimensionDensity;
  readonly cells: SpanIndex<DensityCell>;
  readonly atoms: SpanIndex<DensityAtom>;
}

/** O(n) in the density's cells and atoms. */
function indexDensity(density: DimensionDensity): IndexedDensity {
  return { density, cells: spanIndex(density.cells), atoms: spanIndex(density.atoms) };
}

/**
 * The part of a cell's mass lying in `[low, high]`.
 *
 * Where the cell carries a sampler, the shape comes from the sampler and the scale from `mass`:
 * the sub-interval's share is `∫_low^high p / ∫_cell p`, rescaled to `mass`. Pro-rating by
 * length instead lets the root refinement move a boundary without moving any mass, so no
 * segment is found where the density plainly crosses the threshold.
 *
 * Rescaling rather than trusting the sampler's own integral keeps `mass` the authority, so the
 * row sums reproduce `d_k` exactly whatever the sampler's quadrature error. A shape integrating
 * to zero falls back to the uniform split, the only defined answer.
 */
function cellMassBetween(cell: DensityCell, low: number, high: number): number {
  const length = cell.endQuarters - cell.startQuarters;
  if (!(length > 0)) return cell.mass;
  const sampler = cell.densityAt;
  if (sampler === null) return (cell.mass * (high - low)) / length;
  const whole = gaussLegendre10(sampler, cell.startQuarters, cell.endQuarters);
  if (!(Math.abs(whole) > 0)) return (cell.mass * (high - low)) / length;
  return (cell.mass * gaussLegendre10(sampler, low, high)) / whole;
}

function overlapLength(
  span: { readonly startQuarters: number; readonly endQuarters: number },
  startQuarters: number,
  endQuarters: number,
): number {
  return Math.min(span.endQuarters, endQuarters) - Math.max(span.startQuarters, startQuarters);
}

/** `p_D(t) = Σ_k ω_k p_k(t)`, in JND per quarter — the pointwise form the roots need. */
function aggregateDensityAt(
  densities: readonly IndexedDensity[],
  weights: DimensionWeights,
  quarters: number,
): number {
  const total = new CompensatedSum();
  for (const dimension of COMPARISON_DIMENSIONS) {
    const indexed = densities.find((candidate) => candidate.density.dimension === dimension);
    if (indexed === undefined) continue;
    const weight = weights[dimension];
    if (weight === 0) continue;
    total.add(weight * pointwiseDensityAt(indexed, quarters));
  }
  return total.total;
}

/**
 * One dimension's `p_k(t)`: its sampler where it has one, else the covering cell's mean.
 *
 * Summed over every covering cell, not taken from the first: a dimension evaluated per part
 * carries one cell list per part and they overlap in time, which is the meaning of
 * `p_k(t) = Σ_parts p_{k,part}(t)` and what {@link massIn} does. A first-match lookup would
 * make the root refinement see a fraction of the density the mass reports.
 */
function pointwiseDensityAt(indexed: IndexedDensity, quarters: number): number {
  const total = new CompensatedSum();
  forEachCandidate(
    indexed.cells,
    (start) => !(quarters < start),
    (end) => !(quarters >= end),
    (cell) => {
      if (quarters < cell.startQuarters || quarters >= cell.endQuarters) return;
      if (cell.densityAt !== null) {
        total.add(cell.densityAt(quarters));
        return;
      }
      const length = cell.endQuarters - cell.startQuarters;
      total.add(length > 0 ? cell.mass / length : 0);
    },
  );
  return total.total;
}

/**
 * the segment pass: score the grid, run Ruzzo–Tompa, rank the survivors.
 *
 * The grid is the union of every dimension's cell edges and atom endpoints, clipped to the
 * window, plus the roots of `p_D − τ_D` inside cells where a pointwise density is available
 *. Cell edges are in the grid because a dimension's density can jump there, atom
 * endpoints because that is where mass is concentrated.
 *
 * A zero-width cell is legal — co-dated instructions occur — and is why the score is a mass
 * rather than a sample: such a cell has `τ · 0 = 0`, so its score is the atom mass
 * itself.
 */
export function segmentPass(
  densities: readonly DimensionDensity[],
  weights: DimensionWeights,
  thresholds: DimensionWeights,
  windowStartQuarters: number,
  windowEndQuarters: number,
): SegmentPass {
  const thresholdPerQuarter = weightedThreshold(densities, weights, thresholds);
  const indexed = densities.map(indexDensity);
  const boundaries = segmentGrid(
    indexed,
    weights,
    thresholdPerQuarter,
    windowStartQuarters,
    windowEndQuarters,
  );

  const cells: readonly ScoredCell[] = pairwise(boundaries).map(([start, end]) => {
    const mass = weightedMassIn(indexed, weights, start, end);
    return {
      startQuarters: start,
      endQuarters: end,
      mass,
      score: mass - thresholdPerQuarter * (end - start),
    };
  });

  const runs = maximalScoringRuns(cells.map((cell) => cell.score));
  const segments = runs
    .map((run) => summarize(cells, run))
    .sort(compareSegments)
    .map((segment, index) => ({ ...segment, rank: index }));

  const covered = new CompensatedSum();
  for (const run of runs)
    for (const cell of cells.slice(run.start, run.end + 1)) covered.add(cell.mass);
  const totalMass = weightedMassIn(indexed, weights, windowStartQuarters, windowEndQuarters);

  const remainder = totalMass - covered.total;

  return {
    cells,
    segments,
    remainderMass: Math.max(0, remainder),
    remainderUnderflow: remainder < 0 ? -remainder : 0,
    thresholdPerQuarter,
    cellQuantizedDimensions: filterMap(densities, (density) =>
      weights[density.dimension] !== 0 &&
      density.cells.some((cell) => cell.densityAt === null && cell.endQuarters > cell.startQuarters)
        ? density.dimension
        : null,
    ),
  };
}

/** `τ_D = Σ_k ω_k τ_k`, over the dimensions actually present. */
function weightedThreshold(
  densities: readonly DimensionDensity[],
  weights: DimensionWeights,
  thresholds: DimensionWeights,
): number {
  const total = new CompensatedSum();
  for (const dimension of COMPARISON_DIMENSIONS) {
    if (!densities.some((density) => density.dimension === dimension)) continue;
    total.add(weights[dimension] * thresholds[dimension]);
  }
  return total.total;
}

function weightedMassIn(
  densities: readonly IndexedDensity[],
  weights: DimensionWeights,
  startQuarters: number,
  endQuarters: number,
): number {
  const total = new CompensatedSum();
  for (const dimension of COMPARISON_DIMENSIONS) {
    const indexed = densities.find((candidate) => candidate.density.dimension === dimension);
    if (indexed === undefined) continue;
    const weight = weights[dimension];
    // A zero-weight dimension is excluded from `p_D` and so from the segment pass, but its
    // `d_k` is still computed and reported — what the dimension-selective recipe
    // rests on.
    if (weight === 0) continue;
    total.add(weight * indexedMassIn(indexed, startQuarters, endQuarters));
  }
  return total.total;
}

/** The segment grid: structural edges, then the roots of `p_D − τ_D` inside each interval. */
function segmentGrid(
  densities: readonly IndexedDensity[],
  weights: DimensionWeights,
  thresholdPerQuarter: number,
  windowStartQuarters: number,
  windowEndQuarters: number,
): readonly number[] {
  const points = new Set<number>([windowStartQuarters, windowEndQuarters]);
  const add = (quarters: number): void => {
    if (quarters > windowStartQuarters && quarters < windowEndQuarters) points.add(quarters);
  };
  for (const { density } of densities) {
    if (weights[density.dimension] === 0) continue;
    for (const cell of density.cells) {
      add(cell.startQuarters);
      add(cell.endQuarters);
    }
    for (const atom of density.atoms) {
      add(atom.startQuarters);
      add(atom.endQuarters);
    }
  }

  const structural = [...points].sort((x, y) => x - y);
  if (!densities.some(({ density }) => density.cells.some((cell) => cell.densityAt !== null)))
    return structural;

  // inside a structural interval `p_D` can cross `τ_D`, and a cell-quantized edge
  // can be many bars from the crossing. The bracketing device is the own.
  const excess = (quarters: number): number =>
    aggregateDensityAt(densities, weights, quarters) - thresholdPerQuarter;
  const refined = new Set<number>(structural);
  for (const [low, high] of pairwise(structural)) {
    const root = bisectSignChange(excess, low, high);
    if (root !== null && root > low && root < high) refined.add(root);
  }
  return [...refined].sort((x, y) => x - y);
}

function summarize(
  cells: readonly ScoredCell[],
  run: { readonly start: number; readonly end: number },
): Omit<AggregateSegment, 'rank'> {
  const startQuarters = elementAt(cells, run.start, CELLS).startQuarters;
  const endQuarters = elementAt(cells, run.end, CELLS).endQuarters;
  const mass = new CompensatedSum();
  const score = new CompensatedSum();
  let peak = 0;
  let peakAtQuarters = startQuarters;
  for (const cell of cells.slice(run.start, run.end + 1)) {
    mass.add(cell.mass);
    score.add(cell.score);
    const length = cell.endQuarters - cell.startQuarters;
    // A zero-width cell is an atom: its density is unbounded, so `peak` reports the continuous
    // part only and the atom's contribution stays visible in `mass`. Reporting Infinity would
    // poison the finiteness discipline for a real document.
    if (length <= 0) continue;
    const density = cell.mass / length;
    if (density > peak) {
      peak = density;
      peakAtQuarters = cell.startQuarters;
    }
  }
  const lengthQuarters = endQuarters - startQuarters;
  return {
    startQuarters,
    endQuarters,
    lengthQuarters,
    mass: mass.total,
    mean: lengthQuarters > 0 ? mass.total / lengthQuarters : mass.total,
    peak,
    peakAtQuarters,
    score: score.total,
  };
}

/** the documented tie rule: mass descending, then earliest start, then shortest. */
function compareSegments(
  x: Omit<AggregateSegment, 'rank'>,
  y: Omit<AggregateSegment, 'rank'>,
): number {
  if (x.mass !== y.mass) return y.mass - x.mass;
  if (x.startQuarters !== y.startQuarters) return x.startQuarters - y.startQuarters;
  return x.lengthQuarters - y.lengthQuarters;
}

/**
 * Ruzzo–Tompa: every maximal scoring subsequence of `scores`, in left-to-right order.
 *
 * A subsequence is maximal when it scores positively, contains no proper subsequence of greater
 * score, and is contained in no longer subsequence of greater-or-equal score. The set is
 * canonical: a run extended by a zero-score cell contains a proper subsequence of equal score
 * and therefore fails maximality, so boundary zeros are never absorbed.
 *
 * The algorithm is Ruzzo & Tompa's (1999) verbatim, with `leftTotal` the cumulative score
 * immediately before a run and `rightTotal` the cumulative score at its end. Its list carries
 * the invariant that both sequences are strictly increasing, which is what makes the backward
 * scan for "the last `j` with `L_j < L_k`" terminate immediately in the common case.
 */
export function maximalScoringRuns(
  scores: readonly number[],
): readonly { readonly start: number; readonly end: number }[] {
  interface Run {
    start: number;
    end: number;
    leftTotal: number;
    rightTotal: number;
  }
  const runs: Run[] = [];
  let cumulative = 0;

  for (const [i, score] of scores.entries()) {
    if (!(score > 0)) {
      cumulative += score;
      continue;
    }
    let candidate: Run = {
      start: i,
      end: i,
      leftTotal: cumulative,
      rightTotal: cumulative + score,
    };
    cumulative = candidate.rightTotal;

    for (;;) {
      // The backward scan is load-bearing: `leftTotal` increases strictly, so the last
      // qualifying run is usually the last one and the loop exits on its first comparison.
      //
      // Not `partitionPoint(runs.length, k => runs[k].leftTotal < candidate.leftTotal) - 1`,
      // which is equivalent on well-behaved input but costs log n probes where this costs one,
      // and assumes a sortedness `NaN` destroys: `cumulative` is a running sum over `scores`,
      // so one `NaN` cell poisons every later `leftTotal` and `leftTotal_k < candidate.leftTotal`
      // stops being monotone in `k` — the bisection is then unsound, not merely slower.
      // `findLastIndex` assumes no ordering: it reads every element, takes the last that
      // qualifies, and answers `-1` for none. Cell scores arrive here from an integral, and
      // `remainderUnderflow` exists because those integrals are not assumed to be well behaved.
      const j = runs.findLastIndex((run) => run.leftTotal < candidate.leftTotal);
      if (j < 0) break;
      const absorbed = elementAt(runs, j, RUNS);
      if (absorbed.rightTotal >= candidate.rightTotal) break;
      // Step 3: absorb runs[j..] into the candidate and reconsider.
      candidate = {
        start: absorbed.start,
        end: candidate.end,
        leftTotal: absorbed.leftTotal,
        rightTotal: candidate.rightTotal,
      };
      runs.length = j;
    }
    runs.push(candidate);
  }
  return runs.map((run) => ({ start: run.start, end: run.end }));
}

/**
 * the table: unweighted `c_{k,s}` per dimension per column, with the closure check.
 *
 * Columns are the ranked segments followed by one remainder column. The cells are unweighted so
 * a reader can apply their own weights to the same table, which is also why `rowSums`
 * reproduces `d_k` rather than `ω_k d_k`.
 */
export function attributionTable(
  densities: readonly DimensionDensity[],
  weights: DimensionWeights,
  segments: readonly AggregateSegment[],
  windowStartQuarters: number,
  windowEndQuarters: number,
): AttributionTable {
  const dimensions = [...COMPARISON_DIMENSIONS];
  const columnCount = segments.length + 1;
  const cells: number[] = [];
  const rowSums: number[] = [];

  for (const dimension of dimensions) {
    const density = densities.find((candidate) => candidate.dimension === dimension);
    const indexed = density === undefined ? null : indexDensity(density);
    const rowTotal =
      indexed === null ? 0 : indexedMassIn(indexed, windowStartQuarters, windowEndQuarters);
    const inSegments = new CompensatedSum();
    for (const segment of segments) {
      const cell =
        indexed === null ? 0 : indexedMassIn(indexed, segment.startQuarters, segment.endQuarters);
      inSegments.add(cell);
      cells.push(cell);
    }
    // The remainder column is the row's own total minus what the segments took, so the row
    // sums to `d_k` by construction rather than by a second integration that could disagree.
    cells.push(rowTotal - inSegments.total);
    rowSums.push(rowTotal);
  }

  const columnSums: number[] = [];
  for (let column = 0; column < columnCount; ++column) {
    const total = new CompensatedSum();
    for (const [row, dimension] of dimensions.entries())
      total.add(weights[dimension] * numberAt(cells, row * columnCount + column, TABLE));
    columnSums.push(total.total);
  }

  const grand = new CompensatedSum();
  for (const sum of columnSums) grand.add(sum);
  const total = aggregateDistanceFromRows(dimensions, rowSums, weights);

  return {
    dimensions,
    columnCount,
    cells,
    rowSums,
    columnSums,
    total,
    residual: Math.abs(grand.total - total),
  };
}

function aggregateDistanceFromRows(
  dimensions: readonly ComparisonDimension[],
  rowSums: readonly number[],
  weights: DimensionWeights,
): number {
  const total = new CompensatedSum();
  // Row order is the summation order `aggregateDistance` fixes.
  for (const term of zipWith(dimensions, rowSums, (dimension, sum) => weights[dimension] * sum))
    total.add(term);
  return total.total;
}

/** The equivalence block — derived from numbers already present, never re-integrated. */
export interface EquivalenceBlock {
  readonly subThresholdMassFraction: number;
  readonly aboveThresholdLengthFraction: number;
  readonly byDimension: Readonly<
    Record<
      ComparisonDimension,
      {
        readonly subThresholdMassFraction: number;
        readonly aboveThresholdLengthFraction: number;
      }
    >
  >;
}

/**
 * The length of `{ t ∈ window : p_k(t) > τ_k }`, at cell resolution.
 *
 * Not the sum of each cell's own length: where a dimension is evaluated over several part
 * scopes the cell lists overlap in time — the meaning of `p_k(t) = Σ_parts p_{k,part}(t)` — so
 * three parts deviating everywhere reported a fraction of 3.0 and the mandated sentence
 * printed "300 % of the window". The measure is taken over the union of the cell
 * edges instead, each elementary interval carrying the density of every cell covering it — the
 * summation {@link massIn} and {@link pointwiseDensityAt} already perform. The result is a
 * length inside the window by construction, so the fraction cannot leave `[0, 1]`.
 */
function aboveThresholdLength(
  indexed: IndexedDensity,
  threshold: number,
  windowStartQuarters: number,
  windowEndQuarters: number,
): number {
  const { density } = indexed;
  const edges = new Set<number>([windowStartQuarters, windowEndQuarters]);
  for (const cell of density.cells) {
    if (cell.startQuarters > windowStartQuarters && cell.startQuarters < windowEndQuarters)
      edges.add(cell.startQuarters);
    if (cell.endQuarters > windowStartQuarters && cell.endQuarters < windowEndQuarters)
      edges.add(cell.endQuarters);
  }
  const grid = [...edges].sort((x, y) => x - y);

  const total = new CompensatedSum();
  for (const [low, high] of pairwise(grid)) {
    const length = high - low;
    if (!(length > 0)) continue;
    // Cells only: an atom is a point mass, and a set of measure zero is never "above threshold
    // for a length". Its mass is where the event dimensions are visible, in the mass fraction.
    const mass = new CompensatedSum();
    forEachCandidate(
      indexed.cells,
      (start) => !(start >= high),
      (end) => !(end <= low),
      (cell) => {
        if (cell.endQuarters <= low || cell.startQuarters >= high) return;
        mass.add(
          cellMassBetween(
            cell,
            Math.max(cell.startQuarters, low),
            Math.min(cell.endQuarters, high),
          ),
        );
      },
    );
    if (mass.total / length > threshold) total.add(length);
  }
  return total.total;
}

/**
 * "93 % of the weighted deviation mass is below the perceptual threshold" — the sentence a
 * scholar wants, as data.
 *
 * The JND threshold is what puts a number behind "these two are the same performance", and
 * leaving the division to the caller left the claim unmade. It answers mlign's question
 * directly: "is the augmented sample distinguishable?" is `aboveThresholdLengthFraction > 0`.
 *
 * Fractions of zero are `0`, not `NaN`: a pair with no deviation at all has none of it above
 * threshold, which is the true answer and the one the finiteness discipline requires.
 */
export function equivalenceBlock(
  densities: readonly DimensionDensity[],
  thresholds: DimensionWeights,
  segments: readonly AggregateSegment[],
  remainderMass: number,
  aggregate: number,
  windowStartQuarters: number,
  windowEndQuarters: number,
): EquivalenceBlock {
  const windowLength = windowEndQuarters - windowStartQuarters;
  const segmentLength = new CompensatedSum();
  for (const segment of segments) segmentLength.add(segment.lengthQuarters);

  const byDimension = Object.fromEntries(
    COMPARISON_DIMENSIONS.map((dimension) => {
      const density = densities.find((candidate) => candidate.dimension === dimension);
      if (density === undefined)
        return [dimension, { subThresholdMassFraction: 0, aboveThresholdLengthFraction: 0 }];
      const indexed = indexDensity(density);
      const total = indexedMassIn(indexed, windowStartQuarters, windowEndQuarters);
      const inSegments = new CompensatedSum();
      for (const segment of segments)
        inSegments.add(indexedMassIn(indexed, segment.startQuarters, segment.endQuarters));
      // This dimension's own above-threshold length, not the aggregate segments' — the
      // aggregate figure is identical for every dimension and would make the field vacuous.
      // the secondary, explicitly non-closing per-dimension product: measured at cell
      // resolution, without the aggregate pass's root refinement, so it is a descriptor.
      const above = aboveThresholdLength(
        indexed,
        thresholds[dimension],
        windowStartQuarters,
        windowEndQuarters,
      );
      return [
        dimension,
        {
          subThresholdMassFraction: total > 0 ? (total - inSegments.total) / total : 0,
          aboveThresholdLengthFraction: windowLength > 0 ? above / windowLength : 0,
        },
      ];
    }),
  ) as EquivalenceBlock['byDimension'];

  return {
    subThresholdMassFraction: aggregate > 0 ? remainderMass / aggregate : 0,
    aboveThresholdLengthFraction: windowLength > 0 ? segmentLength.total / windowLength : 0,
    byDimension,
  };
}
