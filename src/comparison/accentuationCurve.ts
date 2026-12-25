/**
 * The metrical-accentuation curve.
 *
 * The compared object is the per-beat velocity contribution
 * `scale · patternDef.getAccentuationAt(beat)`, in velocity units. Neutral is 0: an absent
 * map, an unlooped span past its first pattern, and a pattern of all-zero accentuations all
 * add nothing to a note's velocity, so the dimension is total over the window without special
 * cases at its edges.
 *
 * ## Where the phase anchors
 *
 * ```
 * stickToMeasures (default TRUE):  beat = 1 + ((t − tsDate)    mod measureTicks)  / ticksPerBeat
 * otherwise:                       beat = 1 + ((t − startDate) mod patternLength) / ticksPerBeat
 * ```
 *
 * As `accentuate` counts (`render/velocity.ts`): a pattern that sticks to the measures starts at
 * the time-signature entry in force, whatever date the instruction stands at, so two documents
 * whose instructions sit at different dates of one measure perform identically where both govern.
 * One that does not repeats from the instruction's own date.
 *
 * ## Without an MSM the renderer still answers exactly
 *
 * With no time-signature information the initialisers give `tsDate = 0`, 4/4,
 * `ticksPerBeat = ppq`, `measureTicks = 4·ppq` and
 * `patternLengthTicks = length·4·ppq/denominator` (`accentuate`), so
 * the contribution is an exact piecewise-linear function of score time, reported as
 * `timeSignatureSource: 'renderer-default'`. With an MSM the real map is walked with the same
 * forward-only rule and reported as `'msm'`.
 *
 * ## An instruction whose pattern does not resolve performs nothing
 *
 * An `<accentuationPattern>` before the map's first `<style>` switch, or one naming no definition
 * of the style in scope, is skipped and its span accents nothing (`metricalAccentuationOf`,
 * `render/velocity.ts`) — a renderer skip, reported as one. Contrast tempo and dynamics, whose
 * unresolvable levels do have a performed value (the fabricated 100.0).
 *
 * ## Reading discipline
 *
 * The `accentuationPatternDef` is read raw. Constructing `AccentuationPatternDef` would add
 * `length="4"` to the document and reorder its `<accentuation>` children by beat
 * (`AccentuationPatternDef.parseData`), which the design forbids.
 */
import { filterMap, head, isNonEmpty, last, withNext } from '../prelude/index.js';
import { elementAt, optionAt } from '../prelude/seq.js';
import { coveringSegmentAt } from './segments.js';
import { METRICAL_ACCENTUATION_MAP, METRICAL_ACCENTUATION_STYLE } from '../mpm/names.js';
import type {
  AccentuationPatternDefRecord,
  AccentuationPatternRecord,
} from '../mpm/record/document.js';
import { readable } from '../fields/read.js';
import { accentuationPatternOf, definitionRecordIn } from '../mpm/record/definitions.js';
import { findStyleDef, type EnvironmentView } from '../mpm/record/view.js';
import { assertSpanEndRule } from './spanEnds.js';
import { resolutionAt, type OrderedMapView } from './mapView.js';

/** `AccentuationPatternDef`'s own default, which it also writes onto the element at parse. */
export const DEFAULT_PATTERN_LENGTH = 4;

/** Where the beat grid came from — the `TimeSignatureSource`. */
export type TimeSignatureSource = 'msm' | 'renderer-default';

/**
 * One `<accentuation>`, in `getAccentuationAt`'s own tuple order.
 *
 * The defaulting chain is the parser's: `@transition.from` falls back to `@value`, and
 * `@transition.to` falls back to `@transition.from` — so a bare `<accentuation beat value>`
 * is a flat segment at `value` rather than a ramp to zero.
 */
interface PatternPoint {
  readonly beat: number;
  readonly value: number;
  readonly transitionFrom: number;
  readonly transitionTo: number;
}

/** A resolved `accentuationPatternDef`. */
export interface AccentuationPattern {
  readonly length: number;
  /** Ascending by beat, stable on ties — the parser's insertion order. */
  readonly points: readonly PatternPoint[];
}

/** One `<accentuationPattern>` instruction's governed span. */
interface AccentuationSegment {
  readonly startTicks: number;
  readonly endTicks: number;
  readonly scale: number;
  readonly stickToMeasures: boolean;
  readonly loop: boolean;
  readonly pattern: AccentuationPattern;
}

interface AccentuationCurveNote {
  readonly kind: 'renderer-skip';
  readonly dateTicks: number;
  readonly detail: string;
}

/** The beat grid a span is evaluated on. */
export interface BeatGrid {
  readonly tsDate: number;
  readonly numerator: number;
  readonly denominator: number;
  readonly source: TimeSignatureSource;
}

/** `accentuate`'s initialisers — 4/4 anchored at 0. */
export function rendererDefaultBeatGrid(): BeatGrid {
  return { tsDate: 0, numerator: 4, denominator: 4, source: 'renderer-default' };
}

export interface AccentuationCurve {
  /**
   * Ascending by `startTicks` and non-overlapping: each runs from its instruction's date to the
   * next instruction's.
   */
  readonly segments: readonly AccentuationSegment[];
  readonly breakpointsTicks: readonly number[];
  readonly notes: readonly AccentuationCurveNote[];
  readonly timeSignatureSource: TimeSignatureSource;
}

/** The neutral curve: no contribution anywhere, which an absent map performs. */
export function neutralAccentuationCurve(): AccentuationCurve {
  return {
    segments: [],
    breakpointsTicks: [0],
    notes: [],
    timeSignatureSource: 'renderer-default',
  };
}

/**
 * Read an `accentuationPatternDef` element without constructing one.
 *
 * `@length` defaults to {@link DEFAULT_PATTERN_LENGTH}; an `<accentuation>` with no `@beat`
 * is skipped exactly as the parser skips it. Points sort ascending by beat, ties keeping
 * document order — what the parser's backwards insertion scan produces, and the order the
 * renderer applies tied accentuations in.
 */
export function readAccentuationPattern(def: AccentuationPatternDefRecord): AccentuationPattern {
  // The sort is on `@beat` alone, so the tie order is one document's own and no a/b orientation
  // can reach the result.
  const points: readonly PatternPoint[] = filterMap(def.accentuations, (child) => {
    const beat = readable(child.beat);
    if (beat === null) return null;
    const value = readable(child.value) ?? 0;
    const transitionFrom = readable(child.transitionFrom) ?? value;
    const transitionTo = readable(child.transitionTo) ?? transitionFrom;
    return { beat, value, transitionFrom, transitionTo };
  }).toSorted((a, b) => a.beat - b.beat);

  return {
    length: readable(def.length) ?? DEFAULT_PATTERN_LENGTH,
    points,
  };
}

/**
 * `AccentuationPatternDef.getAccentuationAt`, transliterated, including its asymmetry.
 *
 * - Before the first accentuation's beat: 0.
 * - At or after `length + 1`: the last accentuation's `@transition.to`.
 * - Exactly on an accentuation's beat: that accentuation's `@value` — not its
 *   `@transition.from`, which is a different number whenever the two were both authored.
 * - Otherwise ramp from the preceding accentuation's `@transition.from` towards its
 *   `@transition.to` over `[beat, segmentEnd)`, where `segmentEnd` is the next accentuation's
 *   beat for every accentuation that has a successor, and `length + 1` for the last one. That
 *   `i < points.length - 1` guard is the asymmetry: upstream cemfi/meico spells it
 *   `i > length - 1`, which can never hold, so every segment ran to the pattern end and all
 *   but the last interpolation was flattened. The fork fixed it (TD3) and regenerated the
 *   affected ground truth; this follows the fixed form.
 *
 * A pattern with no accentuations contributes 0.
 */
export function accentuationAt(pattern: AccentuationPattern, beatPosition: number): number {
  const points = pattern.points;
  if (!isNonEmpty(points)) return 0;
  if (beatPosition < head(points).beat) return 0;
  if (beatPosition >= pattern.length + 1) return last(points).transitionTo;

  // A scan, not `upperBoundBy(points, p => p.beat, beatPosition) - 1`, which agrees with it on
  // every finite input, ties included. `points` is the `<accentuation>` children of one def —
  // four for a 4/4 pattern — so there is no speed to win, and the scan answers `NaN` for a `NaN`
  // `beatPosition`, which announces itself where the bound's 0 velocity contribution does not.
  let found: PatternPoint | null = null;
  let segmentEnd = pattern.length + 1;
  for (let i = points.length - 1; i >= 0; --i) {
    const point = elementAt(points, i, 'an accentuation pattern point list');
    found = point;
    if (beatPosition === point.beat) return point.value;
    if (beatPosition > point.beat) {
      if (i < points.length - 1)
        segmentEnd = elementAt(points, i + 1, 'an accentuation pattern point list').beat;
      break;
    }
  }
  if (found === null) return 0;

  return (
    ((beatPosition - found.beat) * (found.transitionTo - found.transitionFrom)) /
      (segmentEnd - found.beat) +
    found.transitionFrom
  );
}

/** The renderer's beat length, in ticks. */
function ticksPerBeatOf(grid: BeatGrid, ticksPerQuarter: number): number {
  return (4 * ticksPerQuarter) / grid.denominator;
}

function measureTicksOf(grid: BeatGrid, ticksPerQuarter: number): number {
  return ticksPerBeatOf(grid, ticksPerQuarter) * grid.numerator;
}

function patternLengthTicksOf(
  pattern: AccentuationPattern,
  grid: BeatGrid,
  ticksPerQuarter: number,
): number {
  return (pattern.length * 4 * ticksPerQuarter) / grid.denominator;
}

/** The tick `segment`'s cycles are counted from ({@link beatAt}). */
export function phaseOriginOf(segment: AccentuationSegment, grid: BeatGrid): number {
  return segment.stickToMeasures ? grid.tsDate : segment.startTicks;
}

/**
 * The beat position `t` falls on, under a span's own `@stickToMeasures`.
 *
 * True (its default) counts the measure from the time signature; false counts the pattern from
 * the span's start — two different cycles, and the choice is per instruction.
 */
export function beatAt(
  ticks: number,
  segment: AccentuationSegment,
  pattern: AccentuationPattern,
  grid: BeatGrid,
  ticksPerQuarter: number,
): number {
  const ticksPerBeat = ticksPerBeatOf(grid, ticksPerQuarter);
  const cycle = segment.stickToMeasures
    ? measureTicksOf(grid, ticksPerQuarter)
    : patternLengthTicksOf(pattern, grid, ticksPerQuarter);
  if (!(cycle > 0)) return 1;
  const offset = ticks - phaseOriginOf(segment, grid);
  // The renderer uses `%`, which keeps the sign of the dividend; a date before the time
  // signature is not something the forward-only walk can produce, but the modulus is written
  // the same way so that if one ever arrives it behaves identically.
  return 1 + (offset % cycle) / ticksPerBeat;
}

/** `@stickToMeasures`, whose absent default is true: only a written `false` turns it off. */
function stickToMeasures(instruction: AccentuationPatternRecord): boolean {
  return instruction.stickToMeasures !== false;
}

/**
 * Build the performed accentuation curve of one scope.
 *
 * Span ends follow the same-local-name rule (`nextDateOfType` scans for the next
 * `<accentuationPattern>`), so a `<style>` between two instructions is transparent to the
 * span — though a `<style>` *before* the first instruction is what makes that instruction
 * resolvable at all.
 *
 * The curve is a function of the view, the resolution and `timeSignatureSource` alone; the beat
 * grid's phase and meter enter only where the curve is sampled (`accentuationSampler`), which is
 * what lets a prepared reading serve every pair whose grid has the same source.
 */
export function readAccentuationSegments(
  view: OrderedMapView | null,
  scaleFactor: number,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
  timeSignatureSource: TimeSignatureSource = 'renderer-default',
): AccentuationCurve {
  assertSpanEndRule(METRICAL_ACCENTUATION_MAP, 'same-local-name');
  if (view === null) return neutralAccentuationCurve();

  const raws = filterMap(view.entries, (entry, index) => {
    if (entry.instruction.kind !== 'accentuationPattern') return null;
    const resolution = resolutionAt(view, index, scaleFactor, environment, globalEnvironment);
    return {
      dateTicks: entry.date * resolution.scaleFactor,
      instruction: entry.instruction,
      styleName: optionAt(view.styleNames, index, 'a map view style-name list'),
      environment: resolution.environment,
      globalEnvironment: resolution.globalEnvironment,
    };
  });
  if (raws.length === 0) return neutralAccentuationCurve();

  const segments: AccentuationSegment[] = [];
  const notes: AccentuationCurveNote[] = [];
  const breakpoints = new Set<number>([0]);

  // The last instruction's span runs to the end of time.
  for (const [raw, next] of withNext(raws)) {
    const endTicks = next?.dateTicks ?? Number.POSITIVE_INFINITY;
    breakpoints.add(raw.dateTicks);

    const nameRef = raw.instruction.accentuationPatternDefName;
    const scale = readable(raw.instruction.scale);

    if (nameRef === null || scale === null) {
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail: 'no @name.ref or no @scale — the renderer skips the instruction entirely',
      });
      continue;
    }

    const style = findStyleDef(
      METRICAL_ACCENTUATION_STYLE,
      raw.styleName,
      raw.environment,
      raw.globalEnvironment,
    );

    if (style === null) {
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail:
          'no metricalAccentuationStyle in scope: the instruction is silently skipped even ' +
          'with a valid @name.ref (MetricalAccentuationMap.getMetricalAccentuationDataOf)',
      });
      continue;
    }

    const def = definitionRecordIn(
      style.styleDef,
      'accentuationPatternDef',
      nameRef,
      accentuationPatternOf,
    );

    if (def === null) {
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail:
          `no <accentuationPatternDef name="${nameRef}"> the renderer reads in the style in ` +
          'scope: the instruction is skipped and its span accents nothing',
      });
      continue;
    }

    segments.push({
      startTicks: raw.dateTicks,
      endTicks,
      scale,
      // Default TRUE — the one boolean here whose absent-default is not false.
      stickToMeasures: stickToMeasures(raw.instruction),
      loop: raw.instruction.loop === true,
      pattern: readAccentuationPattern(def),
    });
  }

  return {
    segments,
    breakpointsTicks: [...breakpoints].sort((a, b) => a - b),
    notes,
    timeSignatureSource,
  };
}

/** The segment governing `ticks`, right-continuous, or null where none does. O(log n). */
export function accentuationSegmentAt(
  curve: AccentuationCurve,
  ticks: number,
): AccentuationSegment | null {
  return coveringSegmentAt(curve.segments, ticks);
}

/**
 * The velocity contribution at `ticks` — `scale · getAccentuationAt(beat)`.
 *
 * Zero outside every segment, and zero past the first pattern when `@loop` is off: the
 * renderer breaks out of the span at `startDate + patternLengthTicks`, the same
 * one-frame-then-identity shape as rubato's `@loop`.
 */
export function accentuationContributionAt(
  curve: AccentuationCurve,
  ticks: number,
  ticksPerQuarter: number,
  grid: BeatGrid = rendererDefaultBeatGrid(),
): number {
  const segment = accentuationSegmentAt(curve, ticks);
  if (segment === null) return 0;

  const { pattern } = segment;
  if (!segment.loop) {
    const patternLength = patternLengthTicksOf(pattern, grid, ticksPerQuarter);
    if (ticks >= segment.startTicks + patternLength) return 0;
  }

  const beat = beatAt(ticks, segment, pattern, grid, ticksPerQuarter);
  return segment.scale * accentuationAt(pattern, beat);
}
