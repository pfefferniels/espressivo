/**
 * The dynamics curve. `g(t) = ln(volume(t))`, in nepers.
 *
 * ## The defined object is the IDEAL Bézier, not the renderer's approximation of it
 *
 * Rule 3 is the reason this module does not call `bezier.ts`'s `tForDate`. That
 * function inverts the curve's x-component by bisection and stops at a ONE-TICK tolerance in the
 * date domain, so the renderer's `date ↦ volume` is a staircase with
 * thousands of treads across a long transition and no smooth quadrature rule can converge
 * against it. The DEFINED comparison object is the smooth ideal Bézier; `tForDate` is the
 * renderer's approximation of it and belongs to the replay, where the divergence is bounded
 * by `|Δvolume| ≤ |v′(t)| · 1 tick / |x′(t)|`.
 *
 * {@link idealCurveParameter} therefore inverts the same cubic to machine precision: the same
 * polynomial, control points and monotonicity, differing only in the stopping rule.
 *
 * ## What the renderer does that a reader would not guess
 *
 * - Trailing transitions are inert, exactly as in tempo: `GenericMap.nextDateOfType`, which
 *   ends a `<dynamics>` span, has the same `MAX_VALUE` shape, so a trailing
 *   `volume=40 transition.to=100` performs a flat 40. `all_maps.mpm` ends with
 *   `volume="80" transition.to="110"` and its reference rendering shows velocities around 80,
 *   not a crescendo.
 * - `@curvature` and `@protraction` are read only in the transition branch of
 *   `DynamicsMap.getDynamicsDataOf`, default 0.0, and are clamped to `[0,1]` and `[−1,1]` on
 *   the way in. `<movement>` defaults to 0.4 instead, which is why the shared Bézier
 *   machinery must not share a default.
 * - The neutral is velocity 100, before the first instruction and for a wholly absent map
 *   (`dynamicsVelocities`, `defaultVelocities`) — not a left extension of the first
 *   instruction.
 * - `@subNoteDynamics` switches the rendering MECHANISM and is a structural finding, never a
 *   curve difference: on a sub-note span every note is pinned to velocity 100 and the shape
 *   becomes a CC 7 channel-volume curve. Two documents identical but for the flag are distance 0
 *   on the date axis while driving two different MIDI mechanisms. It is inert on a map's last
 *   instruction, by the same `size()-1` guard as the trailing rule.
 */
import { elementAtOrNull, filterMap, upperBoundBy, withNext } from '../prelude/index.js';
import { optionAt } from '../prelude/seq.js';
import type { Element } from '../xml/XomTypes.js';
import { innerControlPointsXPositions } from '../mpm/elements/maps/data/bezier.js';
import { readAttributeValue, readNumericAttributeValue } from '../expression/attributes.js';
import type { MpmEnvironment } from '../expression/mpmTree.js';
import { resolveComparisonLevel } from './values.js';
import { DYNAMICS_MAP } from '../mpm/names.js';
import { assertSpanEndRule } from './spanEnds.js';
import { resolutionAt, type OrderedMapView } from './document.js';
import { heldSegmentAt, type TickSpan } from './segments.js';
import { comparisonRowFor } from './registry.js';

/** `DEFAULT_VELOCITY` (`render/velocity.ts`): the pin for notes with no dynamics in force. */
export const NEUTRAL_VELOCITY = 100;

export type DynamicsSegment =
  | {
      readonly kind: 'constant';
      readonly startTicks: number;
      readonly endTicks: number;
      readonly volume: number;
    }
  | {
      readonly kind: 'bezier';
      readonly startTicks: number;
      readonly endTicks: number;
      readonly from: number;
      readonly to: number;
      /** x-positions of the two inner control points, already derived and clamped. */
      readonly x1: number;
      readonly x2: number;
    };

export interface DynamicsCurveNote {
  readonly kind:
    | 'renderer-default-level'
    | 'inert-transition'
    | 'sub-note-mechanism'
    | 'renderer-skip'
    | 'degenerate-shape'
    | 'renderer-error';
  readonly dateTicks: number;
  readonly detail: string;
}

export interface DynamicsCurve {
  /**
   * Ascending by `startTicks`, co-starting segments in map order, covering every tick from the
   * first start on. Segments that overlap share their right end. Every finite `endTicks` is
   * some segment's `startTicks`; the last segment's is not finite.
   */
  readonly segments: readonly DynamicsSegment[];
  readonly breakpointsTicks: readonly number[];
  readonly notes: readonly DynamicsCurveNote[];
}

/** The neutral dynamics curve: velocity 100 everywhere. */
export function neutralDynamicsCurve(): DynamicsCurve {
  return {
    segments: [
      {
        kind: 'constant',
        startTicks: 0,
        endTicks: Number.POSITIVE_INFINITY,
        volume: NEUTRAL_VELOCITY,
      },
    ],
    breakpointsTicks: [0],
    notes: [],
  };
}

/**
 * The curvature and protraction clamps `DynamicsMap.getDynamicsDataOf` applies when it reads an
 * instruction, including what they do to a value that is not a number.
 *
 * The clamps are two comparisons, `value < 0` and `value > 1`, and `NaN` fails both — so an
 * unusable `@curvature` reaches the curve as `NaN` rather than as the 0.0 an absent one gets.
 * Repairing it to 0 would give a smoothstep ramp where the renderer performs something else
 * entirely (see {@link readDynamicsSegments}). ABSENT is still 0.0, `resolveDynamics`'s own
 * initializer.
 */
function shapeParameter(element: Element, name: string, low: number, high: number): number {
  if (readAttributeValue(element, name) === null) return 0;
  const value = readNumericAttributeValue(element, name);
  if (!Number.isFinite(value)) return value;
  return Math.min(high, Math.max(low, value));
}

/**
 * Invert the Bézier's x-component to MACHINE PRECISION — the ideal curve of the rule 3.
 *
 * `x(t) = ((u·t + v)·t + 3x₁)·t` with `u = 3x₁ − 3x₂ + 1`, `v = −6x₁ + 3x₂`, the same Horner
 * form `bezier.ts` uses, monotone on `[0,1]` for control points in range. Fifty bisections take
 * the bracket below `2⁻⁵⁰`, past double precision — a fixed count rather than a tolerance loop,
 * for the determinism reason `bisectSignChange` gives. Contrast `tForDate`, which stops as soon
 * as x is within ONE TICK of the target: on a 4-bar transition at 720 ppq that is a tolerance of
 * 1 part in 11 520.
 *
 * One conditioning limit, measured and bounded. At `curvature = 1` — an admissible boundary
 * value — the control points are `(1, 0)`, so `x(t) = 4t³ − 6t² + 3t` and `x′(t) = 3(2t − 1)²`,
 * which vanishes at `t = 0.5`. `x` is still matched to machine precision there, but the inverse
 * is flat, so a cube-root loss leaves `t` good to only ~1e−5 and the value fraction carries that
 * into ~6e−4 volume units at the midpoint. More iterations do not help; the inverse is genuinely
 * stationary. In JND terms that is ~2e−5, far below the metric's resolution. Every interior
 * curvature is exact to 1e−9.
 */
export function idealCurveParameter(x1: number, x2: number, xTarget: number): number {
  if (xTarget <= 0) return 0;
  if (xTarget >= 1) return 1;

  const u = 3 * x1 - 3 * x2 + 1;
  const v = -6 * x1 + 3 * x2;
  const w = 3 * x1;
  const xAt = (t: number) => ((u * t + v) * t + w) * t;

  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 50; ++iteration) {
    const middle = (low + high) / 2;
    if (xAt(middle) < xTarget) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** The Bézier's value fraction at curve parameter `t` — `dynamicsAt`'s form. */
function valueFraction(t: number): number {
  return (3 - 2 * t) * t * t;
}

interface RawDynamics {
  readonly dateTicks: number;
  /** Null where the renderer skips the instruction — `@volume` absent. */
  readonly volume: number | null;
  readonly transitionTo: number | null;
  readonly curvature: number;
  readonly protraction: number;
  readonly subNoteDynamics: boolean;
  readonly rendererDefault: boolean;
}

/**
 * Build the performed dynamics curve of one scope.
 *
 * Span ends follow the same-local-name rule (`GenericMap.nextDateOfType` scans for the next
 * `<dynamics>`), so a `<style>` between two instructions is transparent — unlike
 * `asynchronyMap`, where it is not.
 *
 * A `<dynamics>` with no `@volume` is a SKIP, not a no-op. `getDynamicsDataOf` rejects
 * it, but `nextDateOfType` scans for the next element NAMED
 * `dynamics` regardless of whether it parses, so the volume-less element still ends the previous
 * span; `DynamicsMap.getDynamicsSpans` drops it, and `dynamicsVelocities` pins every note in the
 * gap, up to the next valid instruction, to `velocity="100.0"`. Same shape as
 * tempo's skip rule, same constant, a different mechanism. Reading it as "the previous span
 * continues" costs `|ln 60 − ln 100| = 0.511` nepers — 5.36 JND — held across the whole gap.
 *
 * An unresolvable LEVEL is still not a skip: the design makes it the renderer's 100.0.
 */
export function readDynamicsSegments(
  view: OrderedMapView | null,
  scaleFactor: number,
  environment: MpmEnvironment,
  globalEnvironment: MpmEnvironment,
): DynamicsCurve {
  assertSpanEndRule(DYNAMICS_MAP, 'same-local-name');

  if (view === null) return neutralDynamicsCurve();

  const raws: readonly RawDynamics[] = filterMap(view.entries, (entry, index) => {
    const element: Element = entry.element;
    if (element.getLocalName() !== 'dynamics') return null;
    if (!Number.isFinite(entry.date)) return null;

    const styleName = optionAt(view.styleNames, index, 'a map view style-name list');
    const resolution = resolutionAt(view, index, scaleFactor, environment, globalEnvironment);
    const volumeText = readAttributeValue(element, 'volume');

    if (volumeText === null) {
      // The renderer skips it but still ends the previous span with it.
      return {
        dateTicks: entry.date * resolution.scaleFactor,
        volume: null,
        transitionTo: null,
        curvature: 0,
        protraction: 0,
        subNoteDynamics: false,
        rendererDefault: false,
      };
    }

    const volume = resolveComparisonLevel(
      volumeText,
      'dynamics',
      styleName,
      resolution.environment,
      resolution.globalEnvironment,
    );
    const transitionToText = readAttributeValue(element, 'transition.to');
    const transitionTo =
      transitionToText === null
        ? null
        : resolveComparisonLevel(
            transitionToText,
            'dynamics',
            styleName,
            resolution.environment,
            resolution.globalEnvironment,
          );

    return {
      dateTicks: entry.date * resolution.scaleFactor,
      volume: volume.value,
      transitionTo: transitionTo === null ? null : transitionTo.value,
      // Read ONLY in the transition branch, and defaulted to 0.0 there — not 0.4, which is
      // <movement>'s default and a different family.
      curvature: shapeParameter(element, 'curvature', 0, 1),
      protraction: shapeParameter(element, 'protraction', -1, 1),
      subNoteDynamics: readAttributeValue(element, 'subNoteDynamics') === 'true',
      rendererDefault:
        volume.source === 'renderer-default' ||
        (transitionTo !== null && transitionTo.source === 'renderer-default'),
    };
  });

  if (raws.length === 0) return neutralDynamicsCurve();

  const segments: DynamicsSegment[] = [];
  const notes: DynamicsCurveNote[] = [];

  // Every VALID instruction with its position in `raws`, ascending by position, so "the first
  // valid instruction strictly after `index`" is an `upperBoundBy`, O(log n).
  const valid = filterMap(raws, (raw, at) =>
    raw.volume === null ? null : { at, dateTicks: raw.dateTicks },
  );

  // The neutral runs to the first VALID instruction, not the first element: a leading skip
  // extends it, exactly as in the tempo reader.
  const firstValidDate = valid[0]?.dateTicks ?? Number.POSITIVE_INFINITY;
  if (firstValidDate > 0)
    segments.push({
      kind: 'constant',
      startTicks: 0,
      endTicks: firstValidDate,
      volume: NEUTRAL_VELOCITY,
    });

  // A performed volume outside the row's domain has no logarithm: the span reads `⊥`.
  const pushPerformed = (segment: DynamicsSegment): void => {
    segments.push(segment);
    if (segment.endTicks > segment.startTicks && volumeRange(segment) === null)
      notes.push({
        kind: 'renderer-error',
        dateTicks: segment.startTicks,
        detail:
          'a performed volume of 0, below 0 or not finite has no logarithm, so the span reads ' +
          '⊥ and is priced at δ_row from every value',
      });
  };

  // `withNext`, not `pairwise`: the last instruction is a span too, running to `+Infinity`.
  const paired = withNext(raws);
  // The index survives only as a BOUND in the look-ahead predicate below, never as a read.
  for (const [index, [raw, next]] of paired.entries()) {
    const isTrailing = next === null;
    const endTicks = next?.dateTicks ?? Number.POSITIVE_INFINITY;

    if (raw.volume === null) {
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail:
          'no @volume: the renderer skips the instruction but still ends the previous span ' +
          'with it, and pins every note up to the next valid <dynamics> to velocity 100 ' +
          '(dynamicsVelocities)',
      });
      const nextValid = elementAtOrNull(
        valid,
        upperBoundBy(valid, (entry) => entry.at, index),
      );
      segments.push({
        kind: 'constant',
        startTicks: raw.dateTicks,
        endTicks: nextValid?.dateTicks ?? Number.POSITIVE_INFINITY,
        volume: NEUTRAL_VELOCITY,
      });
      continue;
    }

    const isTransition =
      raw.transitionTo !== null && raw.transitionTo !== raw.volume && !isTrailing;

    if (isTransition && !Number.isFinite(raw.curvature + raw.protraction)) {
      // MINOR-4, measured through `performMsm`: an unusable `@curvature`/`@protraction` makes
      // the inner control points `NaN`, and `tForDate` starts at `t = 0.5` and loops only
      // `while (Math.abs(diffX) >= 1.0)` — which `NaN` fails — so `t` stays exactly 0.5. The
      // value fraction there is `(3 − 2t)t² = 0.5` for EVERY shape, so the span performs the
      // arithmetic midpoint of its two endpoints as a CONSTANT. Executed: 40 → 120 with
      // `curvature="abc"` performs 40, 80, 80, 80 on notes at 0/720/1440/2160 — a definite,
      // audible constant rather than the `velocity="NaN"` MINOR-4 predicted.
      //
      // The two exact endpoints (`getTForDate` short-circuits `t = 0` and `t = 1`) are single
      // points of measure zero and are not modelled: an integral does not see them, and a
      // breakpoint for each would put two zero-width cells in every grid.
      pushPerformed({
        kind: 'constant',
        startTicks: raw.dateTicks,
        endTicks,
        volume: (raw.volume + raw.transitionTo) / 2,
      });
      notes.push({
        kind: 'degenerate-shape',
        dateTicks: raw.dateTicks,
        detail:
          'an unusable @curvature or @protraction leaves the Bézier control points NaN, so ' +
          "tForDate's loop never runs and the span performs the midpoint of its endpoints as a " +
          'constant — not the ramp a repaired 0.0 would give',
      });
    } else if (isTransition) {
      const [x1, x2] = innerControlPointsXPositions(raw.curvature, raw.protraction);
      pushPerformed({
        kind: 'bezier',
        startTicks: raw.dateTicks,
        endTicks,
        from: raw.volume,
        to: raw.transitionTo,
        x1,
        x2,
      });
    } else {
      pushPerformed({
        kind: 'constant',
        startTicks: raw.dateTicks,
        endTicks,
        volume: raw.volume,
      });
      if (isTrailing && raw.transitionTo !== null && raw.transitionTo !== raw.volume)
        notes.push({
          kind: 'inert-transition',
          dateTicks: raw.dateTicks,
          detail:
            'last <dynamics> of the map: nextDateOfType is MAX_VALUE, so @transition.to is ' +
            'inert and the span performs flat at @volume',
        });
    }

    if (raw.rendererDefault)
      notes.push({
        kind: 'renderer-default-level',
        dateTicks: raw.dateTicks,
        detail: 'unresolvable level performed at the renderer default of 100.0',
      });

    // Structural, never a curve difference — and inert on the last instruction, by the same
    // size()-1 guard the trailing rule uses (`DynamicsMap.getDynamicsSpans`).
    if (raw.subNoteDynamics && !isTrailing)
      notes.push({
        kind: 'sub-note-mechanism',
        dateTicks: raw.dateTicks,
        detail:
          'subNoteDynamics: the span is performed as a CC 7 channel-volume curve with every ' +
          'note pinned to velocity 100, not as per-note velocity — same date-axis curve, ' +
          'different MIDI mechanism',
      });
  }

  // Ascending by start, as `DynamicsCurve.segments` states: a skip dated before 0 belongs ahead
  // of the neutral lead-in, which opens at 0. Stable, so co-starting segments keep map order.
  segments.sort((a, b) => a.startTicks - b.startTicks);

  return {
    segments,
    breakpointsTicks: [...new Set(segments.map((segment) => segment.startTicks))].sort(
      (a, b) => a - b,
    ),
    notes,
  };
}

/**
 * The segment governing `ticks`, right-continuous: {@link heldSegmentAt} over the curve's
 * segments. Before the first segment and at `NaN` that is the last segment. `null` only for a
 * curve with no segments. O(log n).
 */
export function dynamicsSegmentAt(curve: DynamicsCurve, ticks: number): DynamicsSegment | null {
  return heldSegmentAt(curve.segments, ticks);
}

/** `volume(t)` on the ideal curve, at a position in common ticks. O(log n). */
export function volumeAt(curve: DynamicsCurve, ticks: number): number {
  return volumeOn(dynamicsSegmentAt(curve, ticks), ticks);
}

/**
 * `ticks ↦ volumeAt(curve, ticks)`, reading `segment` directly inside `[cellStart, cellEnd)`:
 * O(1) there, O(log n) outside.
 *
 * Precondition: `segment` is `dynamicsSegmentAt(curve, cellStart)`, and no segment of `curve`
 * starts strictly between `cellStart` and `cellEnd`.
 */
export function volumeOverCell(
  curve: DynamicsCurve,
  segment: DynamicsSegment | null,
  cellStart: number,
  cellEnd: number,
): (ticks: number) => number {
  return (ticks) =>
    cellStart <= ticks && ticks < cellEnd ? volumeOn(segment, ticks) : volumeAt(curve, ticks);
}

/**
 * `volume(t)` by `segment`'s own ideal curve, clamped to its endpoints outside its span; a span
 * without a positive finite length reads `from`, and `null` the neutral velocity. O(1).
 */
export function volumeOn(segment: DynamicsSegment | null, ticks: number): number {
  if (segment === null) return NEUTRAL_VELOCITY;
  if (segment.kind === 'constant') return segment.volume;

  const span = segment.endTicks - segment.startTicks;
  if (!Number.isFinite(span) || span <= 0) return segment.from;
  const x = (ticks - segment.startTicks) / span;
  if (x <= 0) return segment.from;
  if (x >= 1) return segment.to;

  const t = idealCurveParameter(segment.x1, segment.x2, x);
  return segment.from + (segment.to - segment.from) * valueFraction(t);
}

/**
 * The least and greatest volume `segment` performs, or null where it performs one outside the
 * volume row's domain (0, a negative or a non-finite volume), which has no logarithm and so
 * reads `⊥`. A Bézier performs every volume between its endpoints, so its endpoints decide; a
 * null segment performs the neutral velocity. O(1).
 */
export function volumeRange(segment: DynamicsSegment | null): readonly [number, number] | null {
  if (segment === null) return [NEUTRAL_VELOCITY, NEUTRAL_VELOCITY];
  const [low, high] =
    segment.kind === 'constant'
      ? [segment.volume, segment.volume]
      : [Math.min(segment.from, segment.to), Math.max(segment.from, segment.to)];
  const inDomain = comparisonRowFor('dynamics/dynamics@volume').valueDomain;
  return inDomain(low) && inDomain(high) ? [low, high] : null;
}

/** The non-empty spans whose segment reads `⊥` (see {@link volumeRange}), ascending. O(n). */
export function dynamicsBottomSpans(curve: DynamicsCurve): readonly TickSpan[] {
  return curve.segments.filter(
    (segment) => segment.endTicks > segment.startTicks && volumeRange(segment) === null,
  );
}

/** `g(t) = ln(volume(t))`, in nepers. */
export function dynamicsLogAt(curve: DynamicsCurve, ticks: number): number {
  return Math.log(volumeAt(curve, ticks));
}
