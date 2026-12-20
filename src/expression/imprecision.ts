/**
 * The three imprecision dimensions — `imprecisionTiming`, `imprecisionDynamics`,
 * `imprecisionDuration` — and the tuning domain, which nothing reads.
 *
 * Every width-like attribute of a distribution scales in one atomic group, for a measured
 * reason: scaling a gaussian's `@deviation.standard` without its `@limit.*` changes the
 * truncation ratio and desynchronizes the whole sequence, and dropping a triangular `@clip.*`
 * that scaled to 0 renders the distribution a silent no-op. One attribute refused skips the
 * distribution, and the report says which.
 */
import { isNonEmpty, mapErr, traverse, type Result } from '../prelude/index.js';
import {
  NO_FINDINGS,
  PRESENT,
  REPORTS_VELOCITY,
  combine,
  combineAll,
  contributed,
  counted,
  edited,
  noted,
  type Findings,
} from './findings.js';
import {
  DISTRIBUTION_ELEMENTS,
  DISTRIBUTION_LIST_ELEMENT,
  IMPRECISION_DIMENSION_MAPS,
  INERT_IMPRECISION_MAP,
  MEASUREMENT_ELEMENT,
  TIMING_BASIS_ATTRIBUTE,
  imprecisionGroupAttributes,
  rowForIn,
} from './registry.js';
import { instructionSiteRef, siteRefOf } from './siteRef.js';
import type { DistributionRecord, MeasurementRecord } from '../mpm/record/document.js';
import { environmentsOf, localNameOf, type PerformanceView } from '../mpm/record/view.js';
import type { DocumentSites } from './siteRef.js';
import {
  isPresent,
  mapEntriesOf,
  planScalar,
  type InstructionSite,
  type PlanContext,
  type PlannedValue,
} from './walk.js';

/** The imprecision dimensions, each planned by {@link planImprecision}. */
export type ImprecisionDimension =
  'imprecisionTiming' | 'imprecisionDynamics' | 'imprecisionDuration';

/** Plan one imprecision dimension over every distribution of its map. */
export function planImprecision(context: PlanContext, dimension: ImprecisionDimension): Findings {
  const mapName = IMPRECISION_DIMENSION_MAPS[dimension];
  if (mapName === undefined) return NO_FINDINGS;
  const distributions = mapEntriesOf(context.performance, mapName)
    .filter((site): site is InstructionSite<DistributionRecord> =>
      DISTRIBUTION_ELEMENTS.includes(localNameOf(site.instruction)),
    )
    .map((site) => planDistribution(context, dimension, site));
  return dimension === 'imprecisionDynamics'
    ? combine(REPORTS_VELOCITY, ...distributions)
    : combineAll(distributions);
}

/**
 * One distribution: its whole group planned, or none of it.
 *
 * `<distribution.list>` is the one group that lives on children: the registry keys it on
 * `<measurement>`, so the targets are the measurements. The site is `inert` when the group
 * holds none of the dimension's attributes. An absent `@milliseconds.timingBasis` is derived
 * from exactly the attributes being scaled, so the timing domain flags such a distribution:
 * scaling it re-indexes the random sequence, and the rendered offsets are not `s×` the
 * originals. It is still scaled, because excluding it would drop the most common shape of
 * authored timing imprecision.
 */
function planDistribution(
  context: PlanContext,
  dimension: ImprecisionDimension,
  { environment, mapName, entry, instruction: distribution }: InstructionSite<DistributionRecord>,
): Findings {
  const { sites, factor } = context;
  const localName = distribution.localName;
  const listed = localName === DISTRIBUTION_LIST_ELEMENT;
  const attributes = imprecisionGroupAttributes(
    dimension,
    listed ? MEASUREMENT_ELEMENT : localName,
  );
  if (attributes.length === 0) return NO_FINDINGS;
  const site = instructionSiteRef(sites, environment, mapName, entry, localName);

  const targets: readonly (DistributionRecord | MeasurementRecord)[] = listed
    ? distribution.measurements
    : [distribution];
  const members = targets.flatMap((target) =>
    attributes.flatMap((attribute) => {
      const row = rowForIn(dimension, listed ? MEASUREMENT_ELEMENT : localName, attribute);
      return row === null || !isPresent(target, attribute) ? [] : [{ target, attribute, row }];
    }),
  );
  const planned: Result<readonly PlannedValue[], string> = traverse(
    members,
    ({ target, attribute, row }) =>
      mapErr(planScalar(row, target, factor), (refusal) => `@${attribute}: ${refusal.detail}`),
  );
  if (!planned.ok) {
    return combine(
      counted('skipped'),
      noted(
        'atomic-group-skipped',
        dimension,
        site,
        `${planned.error} — a distribution's width attributes scale as one group, so none ` +
          'of them is written',
      ),
    );
  }
  if (!isNonEmpty(planned.value)) return combine(PRESENT, counted('inert'));

  const magnitude = Math.max(...planned.value.map(({ value }) => Math.abs(value)));
  return combine(
    counted('transformed'),
    ...planned.value.map(({ edit }) => edited(edit)),
    dimension === 'imprecisionDynamics' ? contributed(0, magnitude) : NO_FINDINGS,
    dimension === 'imprecisionTiming' && !isPresent(distribution, TIMING_BASIS_ATTRIBUTE)
      ? noted(
          'derived-timing-basis',
          dimension,
          site,
          'without @milliseconds.timingBasis the sampling grain is DERIVED from exactly the ' +
            'attributes just scaled, so the random sequence is re-indexed and the rendered ' +
            'offsets are not s× the originals',
        )
      : NO_FINDINGS,
  );
}

/**
 * One `tuning-domain-inert` note per tuning imprecision map. Nothing reads `tuning.offset`, so
 * the domain is reported and never offered as a knob.
 */
export function reportInertTuningDomain(
  performance: PerformanceView,
  sites: DocumentSites,
): Findings {
  return combineAll(
    environmentsOf(performance).flatMap((environment) => {
      const map = environment.maps.get(INERT_IMPRECISION_MAP);
      return map === undefined
        ? []
        : [
            noted(
              'tuning-domain-inert',
              null,
              siteRefOf(
                sites,
                environment,
                INERT_IMPRECISION_MAP,
                map,
                map,
                'imprecisionMap.tuning',
              ),
              'nothing in this codebase reads tuning.offset, so the whole domain is inert by ' +
                'construction and is reported rather than offered as a knob that cannot be heard',
            ),
          ];
    }),
  );
}
