import { Attribute, Element } from '../../../../xml/XomTypes.js';
import { MPM_NAMESPACE } from '../../../names.js';
import {
  DISTRIBUTION_BROWNIAN,
  DISTRIBUTION_COMPENSATING_TRIANGLE,
  DISTRIBUTION_GAUSSIAN,
  DISTRIBUTION_LIST,
  DISTRIBUTION_LOCAL_NAME,
  DISTRIBUTION_TRIANGULAR,
  DISTRIBUTION_UNIFORM,
  type DistributionKind,
} from '../../../record/tables.js';
import {
  err,
  filterMap,
  foldl,
  isNonEmpty,
  mapPresent,
  ok,
  type Result,
} from '../../../../prelude/index.js';
import type { DistributionRecord } from '../../../record/document.js';
import { numberText, parsedNumber } from '../../../../fields/read.js';
import { readElement } from '../../../record/xml.js';

/**
 * One MPM `distribution.*` element, read into the six-armed sum type the six families
 * actually form.
 *
 * Each arm carries exactly the parameters its own `RandomNumberProvider` factory consumes,
 * spelled out one by one rather than factored over a shared "has limits" base: five of the
 * six do share `limit.lower` and `limit.upper`, but the point of the type is that each arm
 * is a legible transcription of one factory signature.
 *
 * ## Absence is a value here, and it must stay one
 *
 * The numeric fields are `number | null` because that is the format: MPM does not require
 * these attributes, the renderer does not reject a document that omits them, and what an
 * absent attribute performs is specified and measured. It reaches `RandomNumberProvider` as
 * a literal `null`, whose arithmetic then defines the law.
 * `src/comparison/imprecisionLaws.ts` tabulates all nine cases against executed controls (a
 * clip-less triangular performs exactly δ₀ via a `null` draw; a gaussian missing
 * `limit.upper` truncates to `[lower, 0]`; a compensating triangle missing
 * `degreeOfCorrelation` divides by zero and reaches ⊥), and
 * `tests/comparison/imprecisionDegenerate.test.ts` pins the first of them end to end.
 * Turning an omission into a parse failure would retune every degenerate document in the
 * corpus.
 *
 * What {@link parseDistribution}'s `Result` rejects is therefore the one thing that has no
 * reading at all — an element in the `distribution.` namespace whose family this port does
 * not know — and it hands back the one field the caller still needs from such an element
 * rather than discarding it (see {@link UnknownDistributionFamily}).
 *
 * Port of meico.mpm.elements.maps.data.DistributionData, restructured.
 */

export {
  DISTRIBUTION_UNIFORM,
  DISTRIBUTION_GAUSSIAN,
  DISTRIBUTION_TRIANGULAR,
  DISTRIBUTION_BROWNIAN,
  DISTRIBUTION_COMPENSATING_TRIANGLE,
  DISTRIBUTION_LIST,
  DISTRIBUTION_LOCAL_NAME,
  type DistributionKind,
};

/**
 * The inverse of {@link DISTRIBUTION_LOCAL_NAME}, derived rather than written twice. The
 * cast is sound by construction: `Object.entries` loses the key type of a `Record`, but the
 * record it is applied to is declared over {@link DistributionKind} exactly.
 */
const KIND_OF_LOCAL_NAME: ReadonlyMap<string, DistributionKind> = new Map(
  Object.entries(DISTRIBUTION_LOCAL_NAME).map(
    ([kind, localName]) => [localName, kind as DistributionKind] as const,
  ),
);

/** The family an element named `localName` is, or null for a name no family has. */
export function distributionKindOf(localName: string): DistributionKind | null {
  return KIND_OF_LOCAL_NAME.get(localName) ?? null;
}

/** What every family carries, whichever it is. */
interface DistributionCommon {
  /**
   * `@milliseconds.date`, which the correlated families hand their predecessor's sequence over
   * at (`render/imprecision.ts`'s `handoverValue`); null where the element carries none.
   */
  readonly millisecondsDate: number | null;
  /** `@date`, in ticks — where this distribution starts governing. 0 when absent. */
  readonly startDate: number;
  /**
   * `@seed`. Present means reproducible: it beats `RenderOptions.seed` (RULE F7), and
   * absent leaves the provider on its constructor's `Math.random()` seed.
   */
  readonly seed: number | null;
  /**
   * `@milliseconds.timingBasis` **as declared** — the sampling grid a note's millisecond
   * date is divided by to index the random sequence.
   *
   * Null here means "not declared", not "no grid": `ImprecisionMap` derives one from the
   * family's own spread, and only in the timing domain. That derivation is deliberately
   * not done here, because it needs the map's domain, which is not a property of the
   * distribution.
   */
  readonly millisecondsTimingBasis: number | null;
}

/** `distribution.uniform` — `RandomNumberProvider.…_uniformDistribution`. */
export interface UniformDistribution extends DistributionCommon {
  readonly kind: 'uniform';
  readonly lowerLimit: number | null;
  readonly upperLimit: number | null;
}

/** `distribution.gaussian` — `RandomNumberProvider.…_gaussianDistribution`. */
export interface GaussianDistribution extends DistributionCommon {
  readonly kind: 'gaussian';
  readonly standardDeviation: number | null;
  readonly lowerLimit: number | null;
  readonly upperLimit: number | null;
}

/** `distribution.triangular` — `RandomNumberProvider.…_triangularDistribution`. */
export interface TriangularDistribution extends DistributionCommon {
  readonly kind: 'triangular';
  readonly lowerLimit: number | null;
  readonly upperLimit: number | null;
  readonly mode: number | null;
  readonly lowerClip: number | null;
  readonly upperClip: number | null;
}

/** `distribution.correlated.brownianNoise` — `RandomNumberProvider.…_brownianNoiseDistribution`. */
export interface BrownianNoiseDistribution extends DistributionCommon {
  readonly kind: 'brownian';
  readonly maxStepWidth: number | null;
  readonly lowerLimit: number | null;
  readonly upperLimit: number | null;
}

/**
 * `distribution.correlated.compensatingTriangle` —
 * `RandomNumberProvider.…_compensatingTriangleDistribution`.
 */
export interface CompensatingTriangleDistribution extends DistributionCommon {
  readonly kind: 'compensatingTriangle';
  readonly degreeOfCorrelation: number | null;
  readonly lowerLimit: number | null;
  readonly upperLimit: number | null;
  readonly lowerClip: number | null;
  readonly upperClip: number | null;
}

/**
 * `distribution.list` — `RandomNumberProvider.…_distributionList`.
 *
 * The only family with no limits at all: the `<measurement value="…">` children *are* the
 * series, and `getValue(i)` reads `series[i % n]` instead of drawing.
 */
export interface ListDistribution extends DistributionCommon {
  readonly kind: 'list';
  readonly distributionList: readonly number[];
}

/** One imprecision distribution, discriminated by family. */
export type Distribution =
  | UniformDistribution
  | GaussianDistribution
  | TriangularDistribution
  | BrownianNoiseDistribution
  | CompensatingTriangleDistribution
  | ListDistribution;

/**
 * An element in the `distribution.` namespace whose family this port does not know —
 * `<distribution.foo>`.
 *
 * It is a failure with a payload rather than a plain absence because the renderer's
 * behaviour depends on the payload. An unknown family governs nothing and draws nothing,
 * but it *does* become the predecessor a following correlated distribution hands over
 * from, and the only thing the handover reads off a predecessor is its timing basis —
 * unresolved, because resolution happens after the family dispatch that this element never
 * survives. `tests/comparison/imprecisionLaws.test.ts` pins the "performs nothing, reads
 * δ₀ not ⊥" half of that behaviour; the field is what keeps the other half intact.
 */
export interface UnknownDistributionFamily {
  readonly kind: 'unknownFamily';
  readonly localName: string;
  /** `@milliseconds.timingBasis` as declared, for the handover described above. */
  readonly millisecondsTimingBasis: number | null;
}

/** A `<measurement>`'s name and its value attribute, as `appendMeasurements` writes them. */
const MEASUREMENT = 'measurement';
const MEASUREMENT_VALUE = 'value';

/**
 * The `@value` of every `<measurement>` child of a `distribution.list` element, in order, under
 * `parseFloat`; a measurement without one is skipped. O(children).
 */
export function measurementValues(xml: Element): readonly number[] {
  return filterMap(xml.getChildElements(MEASUREMENT), (m) =>
    mapPresent(m.getAttribute(MEASUREMENT_VALUE), (a) => parseFloat(a.getValue())),
  );
}

/** Append one `<measurement value="…"/>` per value to `list`, in order. O(values). */
export function appendMeasurements(list: Element, values: readonly number[]): void {
  for (const value of values) {
    const measurement = new Element(MEASUREMENT, MPM_NAMESPACE);
    measurement.addAttribute(new Attribute(MEASUREMENT_VALUE, String(value)));
    list.appendChild(measurement);
  }
}

/** How each family's parameters are read off its record. */
const BUILD_DISTRIBUTION: {
  readonly [K in DistributionKind]: (
    record: DistributionRecord,
    common: DistributionCommon,
  ) => Extract<Distribution, { readonly kind: K }>;
} = {
  uniform: (record, common) => ({
    ...common,
    kind: 'uniform',
    lowerLimit: parsedNumber(record.lowerLimit),
    upperLimit: parsedNumber(record.upperLimit),
  }),
  gaussian: (record, common) => ({
    ...common,
    kind: 'gaussian',
    standardDeviation: parsedNumber(record.standardDeviation),
    lowerLimit: parsedNumber(record.lowerLimit),
    upperLimit: parsedNumber(record.upperLimit),
  }),
  triangular: (record, common) => ({
    ...common,
    kind: 'triangular',
    lowerLimit: parsedNumber(record.lowerLimit),
    upperLimit: parsedNumber(record.upperLimit),
    mode: parsedNumber(record.mode),
    lowerClip: parsedNumber(record.lowerClip),
    upperClip: parsedNumber(record.upperClip),
  }),
  brownian: (record, common) => ({
    ...common,
    kind: 'brownian',
    maxStepWidth: parsedNumber(record.maxStepWidth),
    lowerLimit: parsedNumber(record.lowerLimit),
    upperLimit: parsedNumber(record.upperLimit),
  }),
  compensatingTriangle: (record, common) => ({
    ...common,
    kind: 'compensatingTriangle',
    degreeOfCorrelation: parsedNumber(record.degreeOfCorrelation),
    lowerLimit: parsedNumber(record.lowerLimit),
    upperLimit: parsedNumber(record.upperLimit),
    lowerClip: parsedNumber(record.lowerClip),
    upperClip: parsedNumber(record.upperClip),
  }),
  list: (record, common) => ({
    ...common,
    kind: 'list',
    distributionList: filterMap(record.measurements, (m) => parsedNumber(m.value)),
  }),
};

/**
 * One `distribution.*` record as the renderer reads it. Only the attributes the record's own
 * family consumes are read — the partition `tests/comparison/registry.test.ts` declares as the
 * meaningful one ("the consumed set is read off the factory calls"). Every number is read as
 * `parseFloat` reads its text, so a malformed value becomes `NaN` and travels, the ⊥ route
 * `imprecisionLaws.ts` documents; `@seed` as `parseInt` reads it. O(measurements).
 */
export function distributionOf(
  record: DistributionRecord,
): Result<Distribution, UnknownDistributionFamily> {
  const kind = KIND_OF_LOCAL_NAME.get(record.localName);
  const millisecondsTimingBasis = parsedNumber(record.millisecondsTimingBasis);
  if (kind === undefined)
    return err({ kind: 'unknownFamily', localName: record.localName, millisecondsTimingBasis });
  return ok(
    BUILD_DISTRIBUTION[kind](record, {
      millisecondsDate: parsedNumber(record.millisecondsDate),
      startDate: parsedNumber(record.date) ?? 0.0,
      seed: mapPresent(numberText(record.seed), (text) => parseInt(text)),
      millisecondsTimingBasis,
    }),
  );
}

/** {@link distributionOf} on an element, read as its record. O(subtree). */
export function parseDistribution(xml: Element): Result<Distribution, UnknownDistributionFamily> {
  return distributionOf(readElement(xml, 'distribution'));
}

/** The extent of a {@link ListDistribution}'s measurements. */
export interface MinAndMax {
  readonly min: number;
  readonly max: number;
}

/**
 * The smallest and largest measurement in a distribution list, or null for an empty one.
 * Only the timing-basis derivation reads this.
 *
 * The two tests are exclusive rather than independent, which is correct because `min <= max`
 * holds at every step: a value below the running minimum cannot also be above the running
 * maximum.
 */
export function minAndMaxOfDistributionList(list: readonly number[]): MinAndMax | null {
  if (!isNonEmpty(list)) return null;

  return foldl<number, MinAndMax>(list, { min: list[0], max: list[0] }, (acc, d) => {
    if (d < acc.min) return { min: d, max: acc.max };
    if (d > acc.max) return { min: acc.min, max: d };
    return acc;
  });
}
