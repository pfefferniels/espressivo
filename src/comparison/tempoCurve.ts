/**
 * The tempo curve, as the renderer performs it.
 *
 * `g(t) = ln(qbpm(t))`, `qbpm = bpm · beatLength · 4`. Natural log, pinned as a
 * coherence invariant with `expression/transforms.ts`; every reported log quantity is tagged
 * `nepers`. Direction is pinned too, because the field mixes conventions: MPM stores BPM, a
 * *rate*, so a positive log difference means A is FASTER. In the seconds-per-beat convention
 * (partitura, Cancino-Chacón 2018) positive means slower; the two are reciprocal.
 *
 * This module is the *curve*, not the distance: pricing, JND normalization and integration
 * belong to the density layer.
 *
 * ## Four renderer behaviours, each of which changes the curve
 *
 * 1. Trailing transitions are inert. `GenericMap.nextDateOfType` returns
 *    `Number.MAX_VALUE` when no later `<tempo>` exists, so `u ≈ 0` for every real date and the
 *    tempo stays pinned at `bpm₀`: an instruction with no successor performs as a constant at
 *    its own bpm. The repo's own `all_maps.mpm` ends with `transition.to="90"` from 120, and
 *    reading it as a ritardando would invent the most audible gesture in the file.
 * 2. A skipped instruction still ends the previous span, and opens a 100-qbpm gap.
 *    `getTempoDataOf` returns null iff `@bpm` or `@beatLength` is absent, but `nextDateOfType`
 *    scans for the next element *named* `tempo` regardless of whether it parses. The render
 *    then `continue`s past it and times the intervening notes at the no-tempo default —
 *    `computeDiffTiming(date, ppq, null)`, i.e. 100 quarter-bpm.
 * 3. The pre-first-instruction region is also 100 qbpm, not a left extension of
 *    the first instruction.
 * 4. The degenerate table — four cases, and "collapses to a constant" is wrong on
 *    half of them by a factor of two. See {@link readTempoSegments}.
 *
 * Reading is right-continuous: the value at an instruction's date is that instruction's
 * value. `TempoMap.getTempoAt` is strictly-before and would read date 0 as the 100 default even
 * where a document places an instruction there — a divergence of measure zero for an integral,
 * documented rather than reproduced.
 */
import { elementAtOrNull, filterMap, upperBoundBy, withNext } from '../prelude/index.js';
import { optionAt } from '../prelude/seq.js';
import type { Element } from '../xml/XomTypes.js';
import { attribute } from '../xml/tree.js';
import { readAttributeValue, readNumericAttributeValue } from '../expression/attributes.js';
import type { MpmEnvironment } from '../expression/mpmTree.js';
import { resolveComparisonLevel } from './values.js';
import { TEMPO_MAP } from '../mpm/names.js';
import { assertSpanEndRule } from './spanEnds.js';
import { resolutionAt, type OrderedMapView } from './document.js';
import { heldSegmentAt } from './segments.js';

/** MPM's no-tempo default, in quarter-bpm: `computeMillisecondsForNoTempo` is `600·date/ppq`. */
export const NO_TEMPO_QUARTER_BPM = 100;

/**
 * One span of the performed tempo curve, in common ticks. `power` carries the already-normalized
 * quarter-bpm endpoints, because `beatLength` is constant within one instruction and factors
 * straight through the interpolation: `(bpm₀ + Δ·u^e)·beatLength·4 = qbpm₀ + Δqbpm·u^e`.
 */
export type TempoSegment =
  | {
      readonly kind: 'constant';
      readonly startTicks: number;
      readonly endTicks: number;
      readonly qbpm: number;
    }
  | {
      readonly kind: 'power';
      readonly startTicks: number;
      readonly endTicks: number;
      readonly qbpm0: number;
      readonly qbpm1: number;
      /** `ln 0.5 / ln(meanTempoAt)`, always finite and > 0 here. */
      readonly exponent: number;
    };

/** Why a span carries the 100-qbpm default rather than an authored tempo. */
export type TempoGapCause = 'pre-first' | 'skip';

/** One reportable event the curve reader met. */
export interface TempoCurveNote {
  readonly kind: 'renderer-skip' | 'renderer-default-level' | 'inert-transition';
  readonly dateTicks: number;
  readonly detail: string;
}

export interface TempoCurve {
  /**
   * Ascending by `startTicks`, co-starting segments in map order, covering every tick from the
   * first start on. Segments that overlap share their right end. Every finite `endTicks` is
   * some segment's `startTicks`; the last segment's is not finite.
   */
  readonly segments: readonly TempoSegment[];
  /** Segment boundaries in common ticks — the grid's contribution from this dimension. */
  readonly breakpointsTicks: readonly number[];
  readonly notes: readonly TempoCurveNote[];
}

/** The neutral tempo curve: 100 qbpm everywhere, which is what an absent map performs. */
export function neutralTempoCurve(): TempoCurve {
  return {
    segments: [
      {
        kind: 'constant',
        startTicks: 0,
        endTicks: Number.POSITIVE_INFINITY,
        qbpm: NO_TEMPO_QUARTER_BPM,
      },
    ],
    breakpointsTicks: [0],
    notes: [],
  };
}

/** `bpm · beatLength · 4`, the quarter-note-normalized rate every comparison is made in. */
function quarterBpm(bpm: number, beatLength: number): number {
  return bpm * beatLength * 4;
}

interface RawTempo {
  readonly element: Element;
  readonly dateTicks: number;
  /** Null when the renderer would skip this instruction (`@bpm` or `@beatLength` absent). */
  readonly parsed: {
    readonly qbpm: number;
    readonly transitionToQbpm: number | null;
    readonly meanTempoAt: number | null;
    readonly rendererDefault: boolean;
  } | null;
}

/**
 * Read one `<tempo>` the way `TempoMap.getTempoDataOf` reads it, stopping short of the
 * end-date scan.
 *
 * The skip test is exactly the renderer's: `@bpm` or `@beatLength` absent ⇒ null
 * (`TempoMap.getTempoDataOf`). An unresolvable *level* is not a skip — the design makes it the
 * renderer's fabricated 100.0 — while a missing attribute is.
 */
function readRawTempo(
  element: Element,
  dateTicks: number,
  scaleFactor: number,
  styleName: string | null,
  environment: MpmEnvironment,
  globalEnvironment: MpmEnvironment,
): RawTempo {
  const bpmText = readAttributeValue(element, 'bpm');
  const beatLengthText = readAttributeValue(element, 'beatLength');
  if (bpmText === null || beatLengthText === null) return { element, dateTicks, parsed: null };

  const beatLength = parseFloat(beatLengthText);
  const bpm = resolveComparisonLevel(bpmText, 'tempo', styleName, environment, globalEnvironment);

  const transitionToText = readAttributeValue(element, 'transition.to');
  const transitionTo =
    transitionToText === null
      ? null
      : resolveComparisonLevel(
          transitionToText,
          'tempo',
          styleName,
          environment,
          globalEnvironment,
        );

  const meanTempoAtRaw = readNumericAttributeValue(element, 'meanTempoAt');

  return {
    element,
    dateTicks: dateTicks * scaleFactor,
    parsed: {
      qbpm: quarterBpm(bpm.value, beatLength),
      transitionToQbpm: transitionTo === null ? null : quarterBpm(transitionTo.value, beatLength),
      meanTempoAt: Number.isNaN(meanTempoAtRaw) ? null : meanTempoAtRaw,
      rendererDefault:
        bpm.source === 'renderer-default' ||
        (transitionTo !== null && transitionTo.source === 'renderer-default'),
    },
  };
}

/**
 * Resolve one instruction's span into a segment, applying the degenerate table.
 *
 * | case | performed |
 * |---|---|
 * | `@transition.to` equals `@bpm` | constant at `bpm` |
 * | `meanTempoAt ≤ 0` | constant at `transition.to`: `resolveTempo` sets `bpm := transitionTo` |
 * | `meanTempoAt ≥ 1` | constant at `bpm` |
 * | `@meanTempoAt` absent, `@transition.to` present and differing | linear ramp, `e = 1` |
 *
 * The second row is the one "collapses to a constant" gets wrong by a factor of two.
 * `isTrailing` folds in the trailing rule: no successor means the transition never develops, so the span
 * is a constant at `bpm` whatever the transition attributes say.
 */
function segmentFor(
  parsed: NonNullable<RawTempo['parsed']>,
  startTicks: number,
  endTicks: number,
  isTrailing: boolean,
): { segment: TempoSegment; inertTransition: boolean } {
  const constant = (qbpm: number): TempoSegment => ({
    kind: 'constant',
    startTicks,
    endTicks,
    qbpm,
  });

  const { qbpm, transitionToQbpm, meanTempoAt } = parsed;

  if (transitionToQbpm === null) return { segment: constant(qbpm), inertTransition: false };
  if (isTrailing) return { segment: constant(qbpm), inertTransition: true };
  if (transitionToQbpm === qbpm) return { segment: constant(qbpm), inertTransition: false };

  if (meanTempoAt === null)
    return {
      segment: {
        kind: 'power',
        startTicks,
        endTicks,
        qbpm0: qbpm,
        qbpm1: transitionToQbpm,
        exponent: 1,
      },
      inertTransition: false,
    };

  if (meanTempoAt <= 0) return { segment: constant(transitionToQbpm), inertTransition: false };
  if (meanTempoAt >= 1) return { segment: constant(qbpm), inertTransition: false };

  return {
    segment: {
      kind: 'power',
      startTicks,
      endTicks,
      qbpm0: qbpm,
      qbpm1: transitionToQbpm,
      exponent: Math.log(0.5) / Math.log(meanTempoAt),
    },
    inertTransition: false,
  };
}

/**
 * Build the performed tempo curve of one scope.
 *
 * The span-end rule is `same-local-name`: the next element named `tempo` ends the
 * span whether or not it parses, and a `<style>` between two tempi is transparent. That
 * asymmetry — the end-date scan ignores validity while the data read does not — is what
 * produces the 100-qbpm gap of behaviour 2.
 */
export function readTempoSegments(
  view: OrderedMapView | null,
  scaleFactor: number,
  environment: MpmEnvironment,
  globalEnvironment: MpmEnvironment,
): TempoCurve {
  assertSpanEndRule(TEMPO_MAP, 'same-local-name');

  if (view === null) return neutralTempoCurve();

  // Read each entry, skipping the ones that are not a dated `<tempo>`. The index addresses the
  // view's PARALLEL arrays (`styleNames`, `entryResolutions`), not the entries.
  const raws = filterMap(view.entries, (entry, index) => {
    if (entry.element.getLocalName() !== 'tempo') return null;
    if (!Number.isFinite(entry.date)) return null;
    const resolution = resolutionAt(view, index, scaleFactor, environment, globalEnvironment);
    return readRawTempo(
      entry.element,
      entry.date,
      resolution.scaleFactor,
      optionAt(view.styleNames, index, 'a map view style-name list'),
      resolution.environment,
      resolution.globalEnvironment,
    );
  });

  if (raws.length === 0) return neutralTempoCurve();

  const segments: TempoSegment[] = [];
  const notes: TempoCurveNote[] = [];

  // Every VALID instruction with its position in `raws`, ascending by position, so "the first
  // valid instruction strictly after `index`" is an `upperBoundBy`, O(log n).
  const valid = filterMap(raws, (raw, at) =>
    raw.parsed === null ? null : { at, dateTicks: raw.dateTicks },
  );

  // Behaviour 3: [0, firstValidDate) performs at the no-tempo default. The FIRST VALID
  // instruction bounds it, not the first instruction — a leading skip extends the default.
  const firstValidDate = valid[0]?.dateTicks ?? Number.POSITIVE_INFINITY;
  if (firstValidDate > 0)
    segments.push({
      kind: 'constant',
      startTicks: 0,
      endTicks: firstValidDate,
      qbpm: NO_TEMPO_QUARTER_BPM,
    });

  // Each instruction with its successor — the next element named `tempo`, valid or not, since
  // nextDateOfType ignores validity — and `null` for the last. `pairwise` cannot serve: it drops
  // the last entry, and the last instruction is a span too. "There is no next one" is then a value
  // rather than an out-of-range read.
  const paired = withNext(raws);
  // The index is a BOUND in the look-ahead below, never a read.
  for (const [index, [raw, next]] of paired.entries()) {
    const isTrailing = next === null;
    const endTicks = next?.dateTicks ?? Number.POSITIVE_INFINITY;

    if (raw.parsed === null) {
      // Behaviour 2: the skip ends the previous span (already handled, since the previous
      // segment's end is this date) and opens a default gap up to the next VALID instruction.
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail: 'missing @bpm or @beatLength — the renderer skips it and performs 100 qbpm here',
      });
      const nextValid = elementAtOrNull(
        valid,
        upperBoundBy(valid, (entry) => entry.at, index),
      );
      segments.push({
        kind: 'constant',
        startTicks: raw.dateTicks,
        endTicks: nextValid?.dateTicks ?? Number.POSITIVE_INFINITY,
        qbpm: NO_TEMPO_QUARTER_BPM,
      });
      continue;
    }

    // A valid instruction whose span is entirely swallowed by a following skip gap still
    // starts here; the gap segment above begins at the skip's own date, so the two abut.
    const { segment, inertTransition } = segmentFor(
      raw.parsed,
      raw.dateTicks,
      endTicks,
      isTrailing,
    );
    segments.push(segment);

    if (inertTransition)
      notes.push({
        kind: 'inert-transition',
        dateTicks: raw.dateTicks,
        detail:
          'last <tempo> of the map: nextDateOfType is MAX_VALUE, so @transition.to and ' +
          '@meanTempoAt are inert and the span performs as a constant',
      });
    if (raw.parsed.rendererDefault)
      notes.push({
        kind: 'renderer-default-level',
        dateTicks: raw.dateTicks,
        detail: 'unresolvable level performed at the renderer default of 100.0',
      });
  }

  // Sorted on the date alone, so two segments opening at one tick keep their MAP order — sort
  // stability, relied on deliberately. It is the right order and not merely a
  // stable one: the renderer also applies co-dated instructions in document order, and the array
  // reaching here came from ONE document, so no a/b orientation can leak through it (the
  // concern is arrays built from both).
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
 * `g(t) = ln(qbpm(t))` at a position in common ticks, right-continuous.
 *
 * Past the last segment the curve holds its final value, which is what the renderer does:
 * the trailing instruction's span runs to `MAX_VALUE`.
 */
export function tempoLogAt(curve: TempoCurve, ticks: number): number {
  return Math.log(quarterBpmAt(curve, ticks));
}

/** `qbpm(t)` at a position in common ticks. Right-continuous; holds past the end. O(log n). */
export function quarterBpmAt(curve: TempoCurve, ticks: number): number {
  return quarterBpmOn(segmentAt(curve, ticks), ticks);
}

/**
 * `qbpm(t)` by `segment`'s own interpolation, clamped to its endpoints outside its span; a span
 * without a positive finite length reads `qbpm0`, and `null` the no-tempo default. O(1).
 */
export function quarterBpmOn(segment: TempoSegment | null, ticks: number): number {
  if (segment === null) return NO_TEMPO_QUARTER_BPM;
  if (segment.kind === 'constant') return segment.qbpm;

  const span = segment.endTicks - segment.startTicks;
  if (!Number.isFinite(span) || span <= 0) return segment.qbpm0;
  const u = (ticks - segment.startTicks) / span;
  if (u <= 0) return segment.qbpm0;
  if (u >= 1) return segment.qbpm1;
  return segment.qbpm0 + (segment.qbpm1 - segment.qbpm0) * Math.pow(u, segment.exponent);
}

/**
 * `ticks ↦ quarterBpmAt(curve, ticks)`, reading `segment` directly inside `[cellStart, cellEnd)`:
 * O(1) there, O(log n) outside.
 *
 * Precondition: `segment` is `segmentAt(curve, cellStart)`, and no segment of `curve` starts
 * strictly between `cellStart` and `cellEnd`.
 */
export function quarterBpmOverCell(
  curve: TempoCurve,
  segment: TempoSegment | null,
  cellStart: number,
  cellEnd: number,
): (ticks: number) => number {
  return (ticks) =>
    cellStart <= ticks && ticks < cellEnd
      ? quarterBpmOn(segment, ticks)
      : quarterBpmAt(curve, ticks);
}

/**
 * The segment governing `ticks`, right-continuous: {@link heldSegmentAt} over the curve's
 * segments. Before the first segment and at `NaN` that is the last segment. `null` only for a
 * curve with no segments. O(log n).
 */
export function segmentAt(curve: TempoCurve, ticks: number): TempoSegment | null {
  return heldSegmentAt(curve.segments, ticks);
}

/** Whether `element` is a `<tempo>` the renderer would skip — exported for the grid. */
export function isSkippedTempo(element: Element): boolean {
  return attribute('bpm', element) === null || attribute('beatLength', element) === null;
}
