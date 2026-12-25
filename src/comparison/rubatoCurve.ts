/**
 * The rubato displacement curve.
 *
 * The compared object is the displacement `δ(t) = warp(t) − t`, in quarters, not the warped
 * date itself. Neutral is `δ ≡ 0`, which is what an absent map, an unwarped gap and an identity
 * window all perform, so the dimension is total over the window without special cases at its
 * edges.
 *
 * Within one frame of length `L` starting at the instruction's date `t₀`, with
 * `τ = (t − t₀) mod L` (`rubatoAt`, `data/rubato.ts`):
 *
 *     δ = L·((τ/L)^intensity·(earlyEnd − lateStart) + lateStart) − τ
 *
 * ## Four renderer behaviours, each of which changes the curve
 *
 * 1. `@loop` gates the cycle. `@loop` defaults to false
 *    (`resolveRubato`, `data/rubato.ts`) and `renderRubatoToMap` breaks out of the span at the
 *    first frame
 *    boundary when it is off. The `mod` in the formula *is* the
 *    repetition `@loop` controls, so with the flag off the warp applies on `[t₀, t₀ + L)` and
 *    `δ ≡ 0` across the rest of the span. The repo's own fixtures carry
 *    `<rubato frameLength="720.0" lateStart="0.25" earlyEnd="0.75"/>` with no `@loop`, which a
 *    cyclic reading would warp across its whole span.
 * 2. A skipped instruction leaves a neutral gap that still has a breakpoint.
 *    `resolveRubato` returns null when neither the element nor a referenced `rubatoDef`
 *    supplies a `@frameLength` above 0 — "without a frame there is nothing to warp" — but
 *    `nextDateOfType` scans for the next `<rubato>` regardless of validity, so the skipped element
 *    still ends the preceding span and opens an unwarped gap.
 * 3. Clamps run before evaluation (`resolveRubato`): `lateStart` floored at 0,
 *    `earlyEnd` capped at 1, and an inverted or empty window reset to the full frame `(0, 1)`.
 *    Applying them afterwards would compare inverted warps the renderer never performs.
 * 4. The neutral parametrization is special-cased. When
 *    `intensity === 1 && lateStart === 0 && earlyEnd === 1` the evaluator returns exactly 0
 *    without arithmetic: `L·(τ/L) − τ` does not round-trip for all integer pairs — `(22, 15)`
 *    gives `−1.78e−15`, `(25, 7)` gives `+8.88e−16` — so a fixture that happened to pick such
 *    a pair would fail an "exactly 0" assertion for a reason unrelated to rubato.
 *
 * Defaults for absent `@intensity` / `@lateStart` / `@earlyEnd` with no def are
 * `resolveRubato`'s
 * own initializers 1.0 / 0.0 / 1.0 — the identity warp. `@frameLength` is tick-valued and
 * therefore ppq-sensitive; `@intensity` and the window bounds are dimensionless and are not
 * rescaled.
 */
import { filterMap, withNext } from '../prelude/index.js';
import { optionAt } from '../prelude/seq.js';
import { RUBATO_MAP, RUBATO_STYLE } from '../mpm/names.js';
import { definitionRecordIn, rubatoDefinitionOf } from '../mpm/record/definitions.js';
import type { RubatoDefRecord, RubatoRecord } from '../mpm/record/document.js';
import type { Field } from '../fields/fields.js';
import { readable } from '../fields/read.js';
import { findStyleDef, type EnvironmentView } from '../mpm/record/view.js';
import { assertSpanEndRule } from './spanEnds.js';
import { resolutionAt, type OrderedMapView } from './mapView.js';
import { coveringSegmentAt } from './segments.js';

/**
 * The `<rubatoDef name="…">` a `<rubato name.ref="…">` inherits from, or null.
 *
 * Style resolution goes through `findStyleDef`, which the design requires: a part header
 * declaring `styleDef name="A"` hides the global `"A"` entirely, defs and all, and a direct
 * header scan gets that wrong in a way that changes a rendered warp. The def is then read from
 * its record — constructing `RubatoDef` would add `intensity`/`lateStart`/`earlyEnd` to the
 * document and respell present values (`"1.0"` → `"1"`, the `RubatoDef` constructor), which
 * the design forbids.
 */
function findRubatoDef(
  nameRef: string | null,
  styleName: string | null,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): RubatoDefRecord | null {
  if (nameRef === null || nameRef === '') return null;
  const style = findStyleDef(RUBATO_STYLE, styleName, environment, globalEnvironment);
  if (style === null) return null;
  return definitionRecordIn(style.styleDef, 'rubatoDef', nameRef, rubatoDefinitionOf);
}

/**
 * The per-instruction frame-boundary budget, a [convention] slot the design leaves
 * unfilled.
 *
 * `frameLength="1"` is legal and would put 1.7 M boundaries in the grid for one instruction on
 * one part, and the budget is expressed in *instructions*, which does not bound this at all.
 * 1024 clears every musically plausible frame — a 200-quarter piece warped on a sixteenth-note
 * frame needs 800 — while cutting the pathological case by three orders of magnitude. When it
 * bites, a `grid-truncated` note is emitted: the warp is still evaluated correctly everywhere
 * and only the grid stops subdividing, so the effect is quadrature resolution rather than a
 * wrong curve.
 */
export const RUBATO_FRAME_BOUNDARY_CAP = 1024;

/** One frame-warped span, in common ticks. */
export interface RubatoSegment {
  readonly startTicks: number;
  readonly endTicks: number;
  /** Frame length in common ticks. Zero-length frames never reach here. */
  readonly frameLengthTicks: number;
  readonly intensity: number;
  readonly lateStart: number;
  readonly earlyEnd: number;
  readonly loop: boolean;
  /** True when the clamped parameters are the identity warp — `δ ≡ 0` exactly. */
  readonly neutral: boolean;
}

interface RubatoCurveNote {
  readonly kind: 'renderer-skip' | 'grid-truncated';
  readonly dateTicks: number;
  readonly detail: string;
}

export interface RubatoCurve {
  /**
   * Ascending by `startTicks` and non-overlapping: each runs from its instruction's date to the
   * next instruction's.
   */
  readonly segments: readonly RubatoSegment[];
  readonly breakpointsTicks: readonly number[];
  readonly notes: readonly RubatoCurveNote[];
}

/** The neutral rubato curve: `δ ≡ 0` everywhere. */
export function neutralRubatoCurve(): RubatoCurve {
  return { segments: [], breakpointsTicks: [0], notes: [] };
}

/**
 * `resolveRubato`'s boundary handling, applied before the curve is evaluated.
 *
 * The last rule matters most: an inverted or empty window is reset to the full frame, not to
 * something near it, so `earlyEnd < lateStart` performs as no warp at all rather than as a
 * backwards one.
 */
function clampWindow(lateStart: number, earlyEnd: number): { lateStart: number; earlyEnd: number } {
  let low = lateStart;
  let high = earlyEnd;
  if (low < 0) low = 0;
  if (high > 1) high = 1;
  if (low >= high) return { lateStart: 0, earlyEnd: 1 };
  return { lateStart: low, earlyEnd: high };
}

interface RawRubato {
  readonly frameLength: number;
  readonly intensity: number;
  readonly lateStart: number;
  readonly earlyEnd: number;
  readonly loop: boolean;
}

/**
 * Read one `<rubato>`, inheriting from its `rubatoDef` where the element is silent. Returns
 * null exactly where `resolveRubato` does — no `@frameLength` above 0 from either source.
 */
function readRawRubato(
  rubato: RubatoRecord,
  styleName: string | null,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): RawRubato | null {
  const def = findRubatoDef(rubato.nameRef, styleName, environment, globalEnvironment);

  const resolved = (field: (site: RubatoRecord | RubatoDefRecord) => Field<number>) =>
    readable(field(rubato)) ?? (def === null ? null : readable(field(def)));

  const frameLength = resolved((site) => site.frameLength);
  if (frameLength === null || frameLength <= 0) return null;

  return {
    frameLength,
    // `resolveRubato`'s fallbacks: 1.0 / 0.0 / 1.0 — the identity warp.
    intensity: resolved((site) => site.intensity) ?? 1,
    ...clampWindow(resolved((site) => site.lateStart) ?? 0, resolved((site) => site.earlyEnd) ?? 1),
    loop: rubato.loop === true,
  };
}

/** Build the performed rubato displacement curve of one scope. */
export function readRubatoSegments(
  view: OrderedMapView | null,
  scaleFactor: number,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): RubatoCurve {
  assertSpanEndRule(RUBATO_MAP, 'same-local-name');

  if (view === null) return neutralRubatoCurve();

  // Read each entry, skipping what is not a dated `<rubato>`.
  const raws = filterMap(view.entries, (entry, index) => {
    if (entry.instruction.kind !== 'rubato') return null;
    const resolution = resolutionAt(view, index, scaleFactor, environment, globalEnvironment);
    return {
      dateTicks: entry.date * resolution.scaleFactor,
      rubato: entry.instruction,
      styleName: optionAt(view.styleNames, index, 'a map view style-name list'),
      environment: resolution.environment,
      globalEnvironment: resolution.globalEnvironment,
      /** This instruction's own tick scale, which its tick-VALUED `@frameLength` is read in. */
      scaleFactor: resolution.scaleFactor,
    };
  });
  if (raws.length === 0) return neutralRubatoCurve();

  const segments: RubatoSegment[] = [];
  const notes: RubatoCurveNote[] = [];
  const breakpoints = new Set<number>([0]);

  // nextDateOfType scans for the next <rubato> regardless of whether it parses, so a skipped
  // instruction still ends this span. `withNext` pairs each entry with its successor, or `null`
  // for the last, whose span then runs to `Infinity` at the point of use.
  for (const [raw, next] of withNext(raws)) {
    const endTicks = next?.dateTicks ?? Number.POSITIVE_INFINITY;
    const parsed = readRawRubato(raw.rubato, raw.styleName, raw.environment, raw.globalEnvironment);
    breakpoints.add(raw.dateTicks);

    if (parsed === null) {
      // Behaviour 2: an unwarped gap, which still gets its breakpoint.
      notes.push({
        kind: 'renderer-skip',
        dateTicks: raw.dateTicks,
        detail:
          'no @frameLength above 0 on the element or its rubatoDef — the renderer skips it and the ' +
          'span is unwarped',
      });
      continue;
    }

    const frameLengthTicks = parsed.frameLength * raw.scaleFactor;
    const neutral = parsed.intensity === 1 && parsed.lateStart === 0 && parsed.earlyEnd === 1;

    segments.push({
      startTicks: raw.dateTicks,
      endTicks,
      frameLengthTicks,
      intensity: parsed.intensity,
      lateStart: parsed.lateStart,
      earlyEnd: parsed.earlyEnd,
      loop: parsed.loop,
      neutral,
    });

    // Frame boundaries enter the grid: one when @loop is off (the single frame's end), and
    // the capped cycle count when it is on.
    if (!parsed.loop) {
      breakpoints.add(raw.dateTicks + frameLengthTicks);
      continue;
    }
    const span = endTicks - raw.dateTicks;
    const wanted = Number.isFinite(span) ? Math.ceil(span / frameLengthTicks) : 1;
    const frames = Math.min(wanted, RUBATO_FRAME_BOUNDARY_CAP);
    for (let k = 1; k <= frames; ++k) {
      const boundary = raw.dateTicks + k * frameLengthTicks;
      if (boundary >= endTicks) break;
      breakpoints.add(boundary);
    }
    if (wanted > RUBATO_FRAME_BOUNDARY_CAP)
      notes.push({
        kind: 'grid-truncated',
        dateTicks: raw.dateTicks,
        detail:
          `frame boundaries capped at ${String(RUBATO_FRAME_BOUNDARY_CAP)} of ` +
          `${String(wanted)}: the warp is still evaluated exactly, only the ` +
          'refinement grid stops subdividing',
      });
  }

  return {
    segments,
    breakpointsTicks: [...breakpoints].sort((a, b) => a - b),
    notes,
  };
}

/** The segment governing `ticks`, right-continuous, or null where nothing warps. O(log n). */
export function rubatoSegmentAt(curve: RubatoCurve, ticks: number): RubatoSegment | null {
  return coveringSegmentAt(curve.segments, ticks);
}

/**
 * `δ(t)` in common ticks — the displacement the renderer applies at `t`.
 *
 * Zero outside every segment, zero on the neutral parametrization (exactly, by the M18
 * guard), and zero past the first frame when `@loop` is off.
 */
export function displacementTicksAt(curve: RubatoCurve, ticks: number): number {
  const segment = rubatoSegmentAt(curve, ticks);
  if (segment === null || segment.neutral) return 0;

  const offset = ticks - segment.startTicks;
  // @loop off: the warp applies to the FIRST frame only; the rest of the span is unwarped.
  if (!segment.loop && offset >= segment.frameLengthTicks) return 0;

  const tau = offset % segment.frameLengthTicks;
  const fraction = tau / segment.frameLengthTicks;
  const warped =
    segment.frameLengthTicks *
    (Math.pow(fraction, segment.intensity) * (segment.earlyEnd - segment.lateStart) +
      segment.lateStart);
  return warped - tau;
}
