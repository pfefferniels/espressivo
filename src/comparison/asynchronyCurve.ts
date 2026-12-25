/**
 * The asynchrony curve. A per-part step function of `@milliseconds.offset`,
 * in milliseconds. Neutral is 0 ms.
 *
 * The curve is piecewise constant and GL-10 is exact on a constant, so this dimension carries
 * no quadrature error at all.
 *
 * An `<asynchrony>` without a `@milliseconds.offset` is none (`orderedEntriesOf`): the one before
 * it stays in force, and a `<style>` between two of them is transparent.
 *
 * Two further mechanics are out of scope for the curve and belong to a rendered comparison:
 * the shifted start is floored at 0 and the shifted end at `startDateMs + 1`, so the
 * offset is not a pure translation near the start of the piece or on very short notes. Both
 * need note data, which this dimension does not have — the enumerated non-goals.
 */
import { filterMap, withNext } from '../prelude/index.js';
import { readable } from '../fields/read.js';
import { ASYNCHRONY_MAP } from '../mpm/names.js';
import { assertSpanEndRule } from './spanEnds.js';
import { entryTicksAt, type OrderedMapView } from './mapView.js';
import { coveringSegmentAt } from './segments.js';

/** One constant-offset span. */
interface AsynchronySegment {
  readonly startTicks: number;
  readonly endTicks: number;
  /** Milliseconds. */
  readonly offset: number;
}

export interface AsynchronyCurve {
  /** Ascending by `startTicks` and non-overlapping. */
  readonly segments: readonly AsynchronySegment[];
  readonly breakpointsTicks: readonly number[];
}

/** The neutral asynchrony curve: 0 ms everywhere, which an absent map performs. */
export function neutralAsynchronyCurve(): AsynchronyCurve {
  return { segments: [], breakpointsTicks: [0] };
}

/** Build the performed asynchrony curve of one scope. O(entries). */
export function readAsynchronySegments(
  view: OrderedMapView | null,
  scaleFactor: number,
): AsynchronyCurve {
  assertSpanEndRule(ASYNCHRONY_MAP, 'same-local-name');
  if (view === null) return neutralAsynchronyCurve();

  const asynchronies = filterMap(view.entries, ({ instruction }, index) => {
    const offset =
      instruction.kind === 'asynchrony' ? readable(instruction.millisecondsOffset) : null;
    return offset === null ? null : { startTicks: entryTicksAt(view, index, scaleFactor), offset };
  });
  // The last one's span runs to the end of time.
  const segments = withNext(asynchronies).map(([asynchrony, next]) => ({
    ...asynchrony,
    endTicks: next?.startTicks ?? Number.POSITIVE_INFINITY,
  }));
  return {
    segments,
    breakpointsTicks: [...new Set([0, ...segments.map(({ startTicks }) => startTicks)])].sort(
      (a, b) => a - b,
    ),
  };
}

/** The offset in force at `ticks`, right-continuous; 0 where none is. O(log n). */
export function offsetAt(curve: AsynchronyCurve, ticks: number): number {
  return coveringSegmentAt(curve.segments, ticks)?.offset ?? 0;
}
