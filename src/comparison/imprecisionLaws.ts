/**
 * The imprecision reader. One map, one domain, read into the piecewise
 * constant sequence of LAWS the renderer performs over the timeline.
 *
 * ## The degenerate table is one rule, not six
 *
 * Six family/attribute combinations, and the law each collapses to. Measured at
 * the provider, all six are consequences of a single mechanism: `DistributionData` initialises
 * every absent attribute to `null`, the provider assigns it into a `number`-typed field, and
 * JavaScript coerces `null` to 0 in arithmetic and in relational comparison. So an absent
 * parameter is not a missing parameter — it is the parameter 0, and the law follows from the
 * geometry that leaves.
 *
 * Bit-for-bit verified against explicit controls:
 *
 * | document | performs, exactly | the table |
 * |---|---|---|
 * | uniform, both limits absent | `δ₀` | ✓ |
 * | uniform, `limit.upper` absent, `limit.lower="-30"` | `U(−30, 0)` | not stated |
 * | gaussian, `limit.upper` absent, `limit.lower="-5"` | truncated to `[−5, 0]` | not stated |
 * | gaussian, both limits absent | untruncated `N(0, σ)` | ✓ |
 * | gaussian, `deviation.standard` absent | `δ₀` | ✓ |
 * | triangular, both clips absent | `δ₀` (via a `null` draw) | ✓ |
 * | triangular, `clip.upper` absent | `clamp(·, clipLower, 0)` | not stated |
 * | triangular, `mode` absent | `mode = 0` | not stated |
 * | brownian / compensating, limits absent | `δ₀` | ✓ |
 *
 * Each row not listed above is a genuine law rather than a collapse; reading them as `δ₀`
 * would price a performance that audibly displaces notes at zero.
 *
 * ## A parameter that is no number is an absent one
 *
 * The clip-less triangular was settled by execution: the draw is a literal `null`, the
 * write-back coerces it (`attValue + null === attValue`), nothing stringifies it, and the
 * performed effect is exactly no imprecision. A malformed attribute reads the same way
 * (`readable`), and a distribution with nothing to draw from — a list without a measurement, a
 * compensating triangle without the degree of correlation it divides by — is none of the map's
 * entries (`lackedBy`), so the one before it stays in force.
 *
 * What reaches `⊥` is a span the renderer destroys the notes of, or one with no distribution
 * function: `@seed` on a correlated family or on a list ({@link seedPoisonsSpan}), and a
 * triangular whose limits are inverted. So this dimension's pointwise density is capped like
 * pedal's rather than integrated free like tempo's. The cap is a `Math.min` rather than
 * `integrateCappedAbsolute` only because the density is piecewise CONSTANT here (see
 * `imprecisionDistance.ts`).
 *
 * ## Spans end on ANY entry — and the entry list is already filtered
 *
 * the rule is in `spanEnds.ts` and is asserted at entry. `GenericMap.indexElements`
 * skips a child with no `@date`, and skips a `<style>` with no `@name.ref`, BEFORE any index is
 * taken, so "any entry" means any entry the parser kept. Measured: a
 * `<style name.ref="…">` at 720 leaves every later note exactly unperturbed — the δ₀ gap the model
 * promises — while the same element with the attribute removed performs bit-identically to no
 * style at all. Two more entry-index consequences, both measured: two distributions at ONE date
 * give the first a zero-width span that performs nothing, and a distribution with no `@date` is
 * not an entry at all, so it neither governs nor terminates.
 *
 * ## What this module compares (the declared-law qualification)
 *
 * The DECLARED law. Three measured qualifications on it, all render-path artifacts of one kind —
 * they depend on where a note falls, not on what the document declares:
 *
 * 1. Inside a chord the renderer keeps one member on its drawn offset and re-rolls the others
 *    through a triangular `shake`, so a chord member's performed marginal depends on the MSM's
 *    simultaneity structure.
 * 2. `distribution.list` is not sampled at all (see `distributions.ListLaw`).
 * 3. The two correlated families have no single marginal — see {@link CORRELATED_MARGINAL_NOTE}.
 */
import { filterMap, withNext } from '../prelude/index.js';
import type { DistributionRecord } from '../mpm/record/document.js';
import type { Field } from '../fields/fields.js';
import { readable } from '../fields/read.js';
import { bottom, valued, type Valued } from './values.js';
import {
  DELTA_ZERO,
  clippedLaw,
  gaussianLaw,
  listLaw,
  triangularLaw,
  uniformLaw,
  type ImprecisionLaw,
} from './distributions.js';
import {
  IMPRECISION_MAP_DYNAMICS,
  IMPRECISION_MAP_TIMING,
  IMPRECISION_MAP_TONEDURATION,
} from '../mpm/names.js';
import { assertSpanEndRule } from './spanEnds.js';
import type { OrderedMapView } from './mapView.js';
import { coveringSegmentAt } from './segments.js';

/** The three imprecision dimensions, plus the map name each reads. */
export const IMPRECISION_DOMAINS = Object.freeze({
  imprecisionTiming: IMPRECISION_MAP_TIMING,
  imprecisionDynamics: IMPRECISION_MAP_DYNAMICS,
  imprecisionDuration: IMPRECISION_MAP_TONEDURATION,
} as const);

export type ImprecisionDomain = keyof typeof IMPRECISION_DOMAINS;

/** `distribution.*` local names, as `DistributionData` spells them. */
const UNIFORM = 'distribution.uniform';
const GAUSSIAN = 'distribution.gaussian';
const TRIANGULAR = 'distribution.triangular';
const BROWNIAN = 'distribution.correlated.brownianNoise';
const COMPENSATING = 'distribution.correlated.compensatingTriangle';
const LIST = 'distribution.list';

/** The two families whose value at one index depends on the value at the one before. */
const CORRELATED_FAMILIES: readonly string[] = [BROWNIAN, COMPENSATING];

/**
 * The three families `@seed` destroys — see {@link seedPoisonsSpan}.
 *
 * `distribution.list` is here for a different reason from the other two: `setSeed` clears
 * `series`, and for a list provider `series` IS the list.
 */
const SEED_POISONED_FAMILIES: readonly string[] = [BROWNIAN, COMPENSATING, LIST];

/**
 * The renderer's fallback timing basis, and the value every non-timing domain uses
 * (`resolveTimingBasis`, `src/mpm/render/imprecision.ts`).
 */
export const DEFAULT_TIMING_BASIS_MS = 100.0;

/** Why a span carries no comparable law. */
type ImprecisionBottomCause = 'seeded' | 'no-monotone-quantile';

/**
 * What the marginal of a correlated family actually is, stated once and attached to every
 * correlated span's note.
 *
 * the design says "correlated families compare marginals plus `processParameters`". Measured from
 * 20 000 INDEPENDENT chains per index — a time average over one chain measures the same thing
 * only after mixing, and its error is autocorrelation rather than sampling — there is no single
 * marginal to compare:
 *
 * - `brownianNoise` from the factory's own start is `Uniform(lower, upper)` at every index (KS
 *   0.005–0.012 against a 0.0096 noise floor), which is also provable: a symmetric proposal with
 *   reject-if-outside satisfies detailed balance against the uniform. But the renderer never uses
 *   that start — `doHandover`'s fallback overwrites it with `Math.random()·(R/2) + lower + R/4`,
 *   the MIDDLE HALF, and the walk widens to the full range only after ~1000 indices at
 *   `stepWidth.max = 3`, or ~10 at 30.
 * - `compensatingTriangle` starts from the same middle half and then CONTRACTS: σ settles at
 *   8.30 for `degreeOfCorrelation = 2` and 4.91 for 5, against `U(−30, 30)`'s 17.32 — and
 *   EXPANDS to 20.76 with atoms at both limits at 0.5.
 *
 * So this module declares the INDEX-0 law the renderer constructs: `Uniform` over the middle half
 * of the limits, clipped where the family clips. It is exact at an index every span has,
 * determined by the document alone, and read off `doHandover` rather than modelled. What the
 * process does thereafter is `degreeOfCorrelation` and `stepWidth.max`'s business — which is why
 * the design makes those `processParameters` rows.
 */
export const CORRELATED_MARGINAL_NOTE =
  'correlated family: the marginal is index-dependent, so the compared law is the index-0 ' +
  'law the renderer constructs (doHandover: uniform over the middle half of the limits). ' +
  'brownianNoise widens toward Uniform(lower, upper) over ~1000 indices at stepWidth.max=3; ' +
  'compensatingTriangle contracts (σ 8.30 at degreeOfCorrelation 2, 4.91 at 5) or expands ' +
  '(20.76 at 0.5). The process itself is priced through processParameters, not the marginal.';

/** One span of the timeline, with the law it declares. */
export interface ImprecisionSpan {
  readonly startTicks: number;
  /** `Number.POSITIVE_INFINITY` where the last entry governs to the end of the window. */
  readonly endTicks: number;
  /** `⊥` where the renderer performs no usable value at all — see the module doc. */
  readonly law: Valued<ImprecisionLaw>;
  /** The `distribution.*` local name, or null for a gap. */
  readonly family: string | null;
  /** the `processParameters` for a correlated family; empty otherwise. */
  readonly processParameters: readonly ProcessParameter[];
  /**
   * The basis handed to the provider, in ms — derived where the attribute is absent.
   * Null where the derivation is not applicable (a gap).
   */
  readonly timingBasisMs: number | null;
  /** True where the basis was DERIVED rather than written (the derivation rules). */
  readonly timingBasisDerived: boolean;
}

/** A named numeric parameter of a correlated process, priced as its own row. */
export interface ProcessParameter {
  readonly attribute: string;
  readonly value: number;
}

interface ImprecisionNote {
  readonly kind: 'renderer-error' | 'inert' | 'structural' | 'declared-law';
  readonly dateTicks: number;
  readonly detail: string;
}

export interface ImprecisionReading {
  readonly domain: ImprecisionDomain;
  /** Ascending by `startTicks`, non-empty and non-overlapping. */
  readonly spans: readonly ImprecisionSpan[];
  /** 0 and every entry's date, ascending: so every span's start, and its end where finite. */
  readonly breakpointsTicks: readonly number[];
  readonly notes: readonly ImprecisionNote[];
}

/** The neutral reading: `δ₀` everywhere, which an absent map performs. */
export function neutralImprecisionReading(domain: ImprecisionDomain): ImprecisionReading {
  return { domain, spans: [], breakpointsTicks: [0], notes: [] };
}

/**
 * The law in force at `ticks` — `δ₀` outside every span, which is what a gap performs.
 * O(log n).
 */
export function lawAt(reading: ImprecisionReading, ticks: number): Valued<ImprecisionLaw> {
  return coveringSegmentAt(reading.spans, ticks)?.law ?? valued(DELTA_ZERO);
}

/** The process parameters in force at `ticks`; empty outside every correlated span. O(log n). */
export function processParametersAt(
  reading: ImprecisionReading,
  ticks: number,
): readonly ProcessParameter[] {
  return coveringSegmentAt(reading.spans, ticks)?.processParameters ?? [];
}

/**
 * Read one imprecision map into its span sequence.
 *
 * Every dated entry participates in the walk, not only `distribution.*` elements: a `<style>`
 * (with `@name.ref`) or any other entry ends the previous span and opens a GAP, which is a real
 * interval performing `δ₀` — never `⊥`. Measured.
 */
export function readImprecisionSpans(
  view: OrderedMapView | null,
  domain: ImprecisionDomain,
  scaleFactor: number,
): ImprecisionReading {
  assertSpanEndRule(IMPRECISION_DOMAINS[domain], 'any-entry');

  if (view === null) return neutralImprecisionReading(domain);

  // Common-tick dates first, so a mixed view's two tick grids meet in one place rather than at
  // each of the three sites the any-entry span walk reads a date.
  const entries = view.entries.map((entry, index) => ({
    instruction: entry.instruction,
    ticks: entry.date * (view.entryResolutions?.[index]?.scaleFactor ?? scaleFactor),
  }));
  if (entries.length === 0) return neutralImprecisionReading(domain);

  const spans: ImprecisionSpan[] = [];
  const notes: ImprecisionNote[] = [];
  const breakpoints = new Set<number>([0]);

  // ANY next entry ends the span — the imprecision maps alone have this rule, and `spanEnds.ts`
  // is asserted above so the two cannot drift. The
  // last entry has no successor and its span runs to `+Infinity`, i.e. to the end of time.
  for (const [entry, next] of withNext(entries)) {
    const endTicks = next?.ticks ?? Number.POSITIVE_INFINITY;
    const distribution = entry.instruction;
    const startTicks = entry.ticks;

    breakpoints.add(startTicks);

    if (distribution.kind !== 'distribution') continue;
    const family = distribution.localName;

    // A zero-width span performs nothing at all: the renderer's note loop breaks on the very
    // first entry because `key >= endDate` already holds. Measured with two distributions at
    // one date — the first is invisible.
    if (!(endTicks > startTicks)) {
      notes.push({
        kind: 'structural',
        dateTicks: startTicks,
        detail: `<${family}> shares its date with the next entry, so its span is empty and it performs nothing`,
      });
      continue;
    }

    const read = readDistribution(distribution, domain);
    if (read.note !== null) notes.push({ ...read.note, dateTicks: startTicks });
    spans.push({
      startTicks,
      endTicks,
      law: read.law,
      family,
      processParameters: read.processParameters,
      timingBasisMs: read.timingBasisMs,
      timingBasisDerived: read.timingBasisDerived,
    });
  }

  return { domain, spans, breakpointsTicks: [...breakpoints].sort((a, b) => a - b), notes };
}

/** What one `<distribution.*>` element declares. */
interface DistributionReading {
  readonly law: Valued<ImprecisionLaw>;
  readonly processParameters: readonly ProcessParameter[];
  readonly timingBasisMs: number | null;
  readonly timingBasisDerived: boolean;
  readonly note: Omit<ImprecisionNote, 'dateTicks'> | null;
}

/** The renderer's coercion: absent means the number 0. */
function coerced(field: Field<number>): number {
  return readable(field) ?? 0;
}

/**
 * `@seed` destroys the span for THREE of the six families, which the exclusion list does not
 * say for any of them.
 *
 * One mechanism, two consequences. `RandomNumberProvider.setSeed` pins the sequence and
 * CLEARS `series` — and `series` is not a cache:
 *
 * - For the two CORRELATED families it holds the walk's current value.
 *   `ImprecisionMap.renderImprecision` calls `providerFor`, whose `applyHandover` seeds it,
 *   and only THEN calls `setSeed`, so the next draw reads `series[series.length − 1]` on an
 *   empty array.
 * - For `distribution.list` it holds the LIST ITSELF
 *   (`createRandomNumberProvider_distributionList` assigns `series = [...list]`), so clearing
 *   it leaves `series[i % 0]` = `series[NaN]` = `undefined`.
 *
 * Measured end to end in both cases: `seed="99"` gives `milliseconds.date="NaN"` on EVERY note,
 * while the same document without it performs normally. The design lists `@seed` among the exclusions as
 * "changes no distribution law"; that holds for `uniform`, `gaussian` and `triangular` and fails
 * for the other three.
 *
 * Not a port divergence: the reference has the identical ordering, but there `ArrayList.get(-1)`
 * throws `IndexOutOfBoundsException` and the render dies instead of emitting `NaN`. Both destroy
 * the performance, which is what `⊥` records.
 */
export function seedPoisonsSpan(family: string, hasSeed: boolean): boolean {
  return hasSeed && SEED_POISONED_FAMILIES.includes(family);
}

function readDistribution(
  distribution: DistributionRecord,
  domain: ImprecisionDomain,
): DistributionReading {
  const family = distribution.localName;
  const lower = coerced(distribution.lowerLimit);
  const upper = coerced(distribution.upperLimit);
  const clipLower = coerced(distribution.lowerClip);
  const clipUpper = coerced(distribution.upperClip);
  const values = listValues(distribution);

  // `@seed` on a correlated family — the divergence.
  const hasSeed = readable(distribution.seed) !== null;
  if (seedPoisonsSpan(family, hasSeed))
    return bottomReading(
      'seeded',
      `<${family}> carries @seed, and setSeed CLEARS the series — which for a correlated family is the walk's current value doHandover had just seeded, and for a list is the list itself — so every draw reads an empty series and every note in the span vanishes (the design lists @seed as inert, which holds only for uniform, gaussian and triangular)`,
    );

  const timingBasis = deriveTimingBasis(distribution, domain, values);

  const processParameters: ProcessParameter[] = [];
  let note: Omit<ImprecisionNote, 'dateTicks'> | null = null;

  const finish = (law: ImprecisionLaw): DistributionReading => ({
    law: valued(law),
    processParameters,
    timingBasisMs: timingBasis.value,
    timingBasisDerived: timingBasis.derived,
    note,
  });

  switch (family) {
    case UNIFORM:
      return finish(uniformLaw(lower, upper));

    case GAUSSIAN:
      return finish(gaussianLaw(coerced(distribution.standardDeviation), lower, upper));

    case TRIANGULAR: {
      const base = triangularLaw(lower, upper, coerced(distribution.mode));
      if (base === null)
        return bottomReading(
          'no-monotone-quantile',
          'limit.lower > limit.upper: the renderer’s two inverse-CDF branches run in opposite directions, so there is no distribution function at all — the non-monotone-pedal disposition',
        );
      return finish(clippedLaw(base, clipLower, clipUpper));
    }

    case BROWNIAN: {
      const stepWidth = readable(distribution.maxStepWidth);
      if (stepWidth !== null)
        processParameters.push({ attribute: 'stepWidth.max', value: stepWidth });
      // for a correlated family the basis sets the step rate per unit time, which
      // is a property of the PROCESS, so it joins the component rather than being reported
      // inert as it is on the four i.i.d. elements.
      processParameters.push({
        attribute: 'milliseconds.timingBasis',
        value: timingBasis.value,
      });
      note = { kind: 'declared-law', detail: CORRELATED_MARGINAL_NOTE };
      return finish(correlatedStartLaw(lower, upper, null, null));
    }

    case COMPENSATING: {
      processParameters.push({
        attribute: 'degreeOfCorrelation',
        value: coerced(distribution.degreeOfCorrelation),
      });
      processParameters.push({
        attribute: 'milliseconds.timingBasis',
        value: timingBasis.value,
      });
      note = { kind: 'declared-law', detail: CORRELATED_MARGINAL_NOTE };
      return finish(correlatedStartLaw(lower, upper, clipLower, clipUpper));
    }

    case LIST:
      // Sound: a list without a measurement is none of the map's entries (`lackedBy`).
      return finish(listLaw(values) as ImprecisionLaw);

    default:
      // An unknown `distribution.*` name falls through the renderer's own type switch and
      // performs nothing at all (measured identical to no map). It is not an error and it is
      // not ⊥: it is a declared span of δ₀.
      return {
        law: valued(DELTA_ZERO),
        processParameters: [],
        timingBasisMs: timingBasis.value,
        timingBasisDerived: timingBasis.derived,
        note: {
          kind: 'structural',
          detail: `<${family}> names no distribution the renderer implements, so its span performs nothing (δ₀)`,
        },
      };
  }
}

/**
 * The index-0 law of a correlated family, as `doHandover` constructs it.
 *
 * `firstValue = Math.random()·((upper − lower)/2) + lower + (upper − lower)/4`, i.e. uniform
 * over the MIDDLE HALF of the limits — then `setInitialValue` clips it, which is a no-op for
 * `brownianNoise` (it clamps into the same limits) and real for `compensatingTriangle`.
 * See {@link CORRELATED_MARGINAL_NOTE} for why this index and not another.
 */
function correlatedStartLaw(
  lower: number,
  upper: number,
  clipLower: number | null,
  clipUpper: number | null,
): ImprecisionLaw {
  const range = upper - lower;
  const start = uniformLaw(lower + range / 4, lower + (3 * range) / 4);
  if (clipLower === null || clipUpper === null) return start;
  return clippedLaw(start, clipLower, clipUpper);
}

function bottomReading(cause: ImprecisionBottomCause, detail: string): DistributionReading {
  return {
    law: bottom('renderer-error'),
    processParameters: [],
    timingBasisMs: null,
    timingBasisDerived: false,
    note: { kind: 'renderer-error', detail: `${cause}: ${detail}` },
  };
}

/** The `<measurement value="…">` children, in document order — `DistributionData`'s own read. */
function listValues(distribution: DistributionRecord): readonly number[] {
  return filterMap(distribution.measurements, (measurement) => readable(measurement.value));
}

/**
 * the timing-basis derivation — `resolveTimingBasis` in `src/mpm/render/imprecision.ts` — verbatim.
 *
 * Derived ONLY in the timing domain and only when the attribute is absent or 0: `upper − lower` for
 * uniform / gaussian / brownian, `upperClip − lowerClip` for both triangles, the list's range.
 * Everything else, and any derivation at or below zero, falls back to 100.0. Since an absent
 * limit reads as 0 (the module doc's one rule), a distribution with no limits derives `0 − 0 = 0`
 * and takes the fallback — which catches far more documents than it looks like it should.
 */
function deriveTimingBasis(
  distribution: DistributionRecord,
  domain: ImprecisionDomain,
  values: readonly number[],
): { value: number; derived: boolean } {
  const basis = readable(distribution.millisecondsTimingBasis);
  if (basis !== null && basis !== 0) return { value: basis, derived: false };

  let derived: number | null = null;
  if (domain === 'imprecisionTiming')
    switch (distribution.localName) {
      case UNIFORM:
      case GAUSSIAN:
      case BROWNIAN:
        derived = coerced(distribution.upperLimit) - coerced(distribution.lowerLimit);
        break;
      case TRIANGULAR:
      case COMPENSATING:
        derived = coerced(distribution.upperClip) - coerced(distribution.lowerClip);
        break;
      case LIST:
        derived = Math.max(...values) - Math.min(...values);
        break;
      default:
        break;
    }

  if (derived === null || !(derived > 0)) return { value: DEFAULT_TIMING_BASIS_MS, derived: false };
  return { value: derived, derived: true };
}

/**
 * Whether a difference in `@milliseconds.timingBasis` is inert for this family.
 *
 * For the four i.i.d. families the basis only decides WHICH pseudorandom value a note gets — a
 * per-render artifact this module refuses to model — and leaves the marginal identical, so the
 * difference is reported as inert and priced at nothing. For the two correlated families it sets
 * the step rate per unit time, a property of the process, so it folds into `processParameters`
 * as a numeric row. No exclusion anywhere, which is the point.
 *
 * The measurement behind the second half is {@link CORRELATED_MARGINAL_NOTE}'s: the correlated
 * marginal depends on the index, so there the basis changes which law a note draws from rather
 * than merely which draw it receives.
 */
export function timingBasisIsInert(family: string | null): boolean {
  return family === null || !CORRELATED_FAMILIES.includes(family);
}
