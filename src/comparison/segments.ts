/**
 * The segment of a curve that governs a tick, found by binary search.
 *
 * Every lookup here requires `startTicks` to be non-decreasing across the array, which each
 * curve reader states as an invariant of its `segments`, and costs O(log n) for n segments.
 */
import { elementAtOrNull, isNonEmpty, last, upperBoundBy } from '../prelude/index.js';

/** The half-open span `[startTicks, endTicks)` every curve segment carries, in common ticks. */
export interface TickSpan {
  readonly startTicks: number;
  readonly endTicks: number;
}

/**
 * The last segment whose start is `<= ticks`, or `null` when none is (`NaN` included).
 *
 * Precondition: `startTicks` is non-decreasing across `segments`.
 * Complexity: at most `⌈log₂(n + 1)⌉` reads of `startTicks`.
 */
export function lastStartingAtOrBefore<S extends TickSpan>(
  segments: readonly S[],
  ticks: number,
): S | null {
  return elementAtOrNull(
    segments,
    upperBoundBy(segments, (segment) => segment.startTicks, ticks) - 1,
  );
}

/**
 * The segment with `startTicks <= ticks < endTicks`, or `null` when none has.
 *
 * Precondition: `startTicks` is non-decreasing and no two segments overlap.
 * Complexity: as {@link lastStartingAtOrBefore}.
 */
export function coveringSegmentAt<S extends TickSpan>(
  segments: readonly S[],
  ticks: number,
): S | null {
  const candidate = lastStartingAtOrBefore(segments, ticks);
  return candidate !== null && ticks < candidate.endTicks ? candidate : null;
}

/**
 * The segment in force at `ticks` on a curve whose last segment is held past the end of time.
 *
 * That is the last segment starting at or before `ticks` when it contains `ticks`, where a
 * segment with a non-finite end contains every tick from its start on, `+∞` included. Otherwise
 * — `ticks` before the first segment, in a gap, or `NaN` — it is the last segment. `null` only
 * for an empty array.
 *
 * Precondition: `startTicks` is non-decreasing across `segments`.
 * Complexity: as {@link lastStartingAtOrBefore}.
 */
export function heldSegmentAt<S extends TickSpan>(segments: readonly S[], ticks: number): S | null {
  const candidate = lastStartingAtOrBefore(segments, ticks);
  if (candidate !== null && (ticks < candidate.endTicks || !Number.isFinite(candidate.endTicks)))
    return candidate;
  return isNonEmpty(segments) ? last(segments) : null;
}
