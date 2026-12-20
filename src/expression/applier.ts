/**
 * The engine: a run planned over an MPM record as edits plus the report that describes them,
 * and one composition that applies them.
 *
 * {@link planExaggeration} never writes. Per performance it folds the fifteen dimension
 * planners in run order, each reading the record as amended by the edits planned before it —
 * the shape dimensions decide constancy on the levels the level dimensions planned, and the
 * estimates measure the values the run leaves. Every count in the report is derived from the
 * planned edits, so `writes` and `totalWrites` cannot disagree with what `applyEdits` applies.
 *
 * A dimension whose factor is 1 is not walked, and is reported `skipped` with an
 * `identity-factor` note rather than `absent`: the transforms return their input bit for bit at
 * `s = 1`, so walking it would plan no edit, and the report says the caller asked for nothing.
 *
 * The engine never creates an attribute, deletes one, reorders children, writes a non-finite
 * value or `@date`, or repairs an out-of-domain input. The first four are properties of
 * `edits.ts`; repairing `curvature="1.5"` would edit a value the caller never asked to change.
 */
import {
  andThen,
  foldl,
  fromEntriesExact,
  mapOk,
  ok,
  unwrapOrElse,
  type Result,
} from '../prelude/index.js';
import type { MpmRecord } from '../mpm/record/document.js';
import { performancesOf, type PerformanceView } from '../mpm/record/view.js';
import { documentElements, type DocumentElement, type MpmRead } from '../mpm/record/xml.js';
import { elementAt } from '../prelude/index.js';
import { planAccentuation } from './accentuation.js';
import { planArticulation } from './articulation.js';
import { planAsynchrony } from './asynchrony.js';
import { amend, applyEdits, type Edit, type EngineFault } from './edits.js';
import { estimatesFromMsm } from './estimates.js';
import { combine, dimensionReport, noted, type Findings } from './findings.js';
import { planImprecision, reportInertTuningDomain } from './imprecision.js';
import { planLevelDimension, type LevelPlan } from './levels.js';
import type { MsmFacts } from '../mpm/read/msmFacts.js';
import {
  IDENTITY_FACTOR,
  resolveRun,
  type ExaggerateOptions,
  type ResolvedRun,
} from './options.js';
import { planOrnamentDynamics, planOrnamentSpacing, planOrnamentSpread } from './ornaments.js';
import {
  EXPRESSION_DIMENSIONS,
  type ExaggerationFactors,
  type ExpressionDimension,
} from './registry.js';
import {
  estimatesWithoutMsm,
  type ExaggerationReport,
  type PerformanceReport,
  type SiteState,
} from './report.js';
import { planRubato } from './rubato.js';
import { documentSites, type DocumentSites } from './siteRef.js';
import {
  planDynamicsShape,
  planPedalShape,
  planTempoShape,
  reportSubNoteDynamics,
} from './shapes.js';
import type { PlanContext } from './walk.js';

/** What a run does to a document, and what it says about it. */
export interface ExaggerationPlan {
  readonly edits: readonly Edit[];
  readonly report: ExaggerationReport;
}

/** The document a run plans over: its record as read, and where each of its elements sits. */
export interface ExpressionDocument {
  readonly record: MpmRecord;
  readonly sites: DocumentSites;
}

/**
 * The {@link ExpressionDocument} of `record`, whose elements `documentElements` lists as
 * `elements`. O(elements).
 */
export function expressionDocument(
  record: MpmRecord,
  elements: readonly DocumentElement[],
): ExpressionDocument {
  return { record, sites: documentSites(elements) };
}

/**
 * The performances `selector` names: all of them when null, by `@name` for a string and by
 * index for a number. Matching nothing yields none, which plans an empty run.
 */
export function selectPerformances(
  record: MpmRecord,
  selector: string | number | null,
): readonly PerformanceView[] {
  const performances = performancesOf(record);
  if (selector === null) return performances;
  return typeof selector === 'number'
    ? performances.filter((performance) => performance.index === selector)
    : performances.filter((performance) => performance.name === selector);
}

/**
 * Plan `run` over `performances`, views of `document.record` (`selectPerformances`).
 *
 * With `msm` the report's MSM-dependent estimates are measured on the record as the edits
 * leave it; without, they are null. Fails only with an engine fault, a broken invariant of the
 * engine's own (see `rubato.ts`), never with a document condition.
 *
 * Postconditions: no two edits address the same attribute, and `report.totalWrites ===
 * edits.length`. Complexity: O(sites + edits) per dimension and performance beyond style
 * resolution, and O(nodes) per dimension that plans an edit.
 */
export function planExaggeration(
  document: ExpressionDocument,
  performances: readonly PerformanceView[],
  run: ResolvedRun,
  msm: MsmFacts | null,
): Result<ExaggerationPlan, EngineFault> {
  const planned = foldl<PerformanceView, Result<readonly PerformancePlan[], EngineFault>>(
    performances,
    ok([]),
    (plans, performance) =>
      andThen(plans, (done) =>
        mapOk(planPerformance(document, performance.index, run, msm), (plan) => [...done, plan]),
      ),
  );
  return mapOk(planned, (plans) => {
    const edits = plans.flatMap((plan) => plan.edits);
    return {
      edits,
      report: {
        appliedFactors: run.factors,
        performances: plans.map((plan) => plan.report),
        totalWrites: edits.length,
      },
    };
  });
}

/**
 * Plan the factors over every selected performance of the document `read` holds, and apply
 * them.
 *
 * The interior's own entry point, for callers with no facade to translate for them: an
 * unknown key, a non-finite factor, a factor outside its dimension's s-domain or an invalid
 * option throws, and so does an engine fault.
 *
 * @param factors a missing key is 1, the identity.
 * @returns the edited record, which `writeMpm` writes through `read.layout`, and the report.
 */
export function applyExaggeration(
  read: MpmRead,
  factors: ExaggerationFactors,
  options: ExaggerateOptions = {},
): { readonly record: MpmRecord; readonly report: ExaggerationReport } {
  const run = unwrapOrElse(resolveRun(factors, options), (refusal): never => {
    throw new Error(refusal);
  });
  const performances = selectPerformances(read.record, run.options.performance);
  const written = andThen(
    planExaggeration(
      expressionDocument(read.record, documentElements(read.record, read.layout)),
      performances,
      run,
      null,
    ),
    (plan) =>
      mapOk(applyEdits(read.record, plan.edits), (record) => ({ record, report: plan.report })),
  );
  return unwrapOrElse(written, (fault): never => {
    throw new Error(fault);
  });
}

// ---------------------------------------------------------------------------
// One performance
// ---------------------------------------------------------------------------

/** One performance's edits and sub-report. */
interface PerformancePlan {
  readonly edits: readonly Edit[];
  readonly report: PerformanceReport;
}

/** What one dimension's planner produced. */
interface DimensionPlan {
  readonly findings: Findings;
  /** A dimension-level state overriding the site tally (`dimensionReport`), or null. */
  readonly verdict: SiteState | null;
  /** The level plan, for a walked `tempo` or `dynamics`; null otherwise. */
  readonly level: LevelPlan | null;
  /** `bounds.rubatoMaxS`, for a walked `rubato`; null otherwise. */
  readonly rubatoMaxS: number | null;
}

/** A dimension planner. Only `rubato` can fail, and only with an engine fault. */
type DimensionPlanner = (context: PlanContext) => Result<DimensionPlan, EngineFault>;

function sites(plan: (context: PlanContext) => Findings): DimensionPlanner {
  return (context) => ok({ findings: plan(context), verdict: null, level: null, rubatoMaxS: null });
}

function levels(domain: 'tempo' | 'dynamics'): DimensionPlanner {
  return ({ performance, factor, options, sites }) => {
    const level = planLevelDimension(domain, performance, factor, options, sites);
    return ok({ findings: level.findings, verdict: level.verdict, level, rubatoMaxS: null });
  };
}

/**
 * The dimensions in run order, which differs from `EXPRESSION_DIMENSIONS` (report order): the
 * shape dimensions follow both level dimensions, whose planned levels they read.
 */
const RUN_ORDER: readonly (readonly [ExpressionDimension, DimensionPlanner])[] = [
  ['tempo', levels('tempo')],
  ['dynamics', levels('dynamics')],
  ['tempoShape', sites(planTempoShape)],
  ['dynamicsShape', sites(planDynamicsShape)],
  [
    'rubato',
    (context) =>
      mapOk(planRubato(context), ({ findings, rubatoMaxS }) => ({
        findings,
        verdict: null,
        level: null,
        rubatoMaxS,
      })),
  ],
  ['articulation', sites(planArticulation)],
  ['accentuation', sites(planAccentuation)],
  ['ornamentSpread', sites(planOrnamentSpread)],
  ['ornamentSpacing', sites(planOrnamentSpacing)],
  ['ornamentDynamics', sites(planOrnamentDynamics)],
  ['asynchrony', sites(planAsynchrony)],
  ['imprecisionTiming', sites((context) => planImprecision(context, 'imprecisionTiming'))],
  ['imprecisionDynamics', sites((context) => planImprecision(context, 'imprecisionDynamics'))],
  ['imprecisionDuration', sites((context) => planImprecision(context, 'imprecisionDuration'))],
  ['pedalShape', sites(planPedalShape)],
];

/** The plan of a dimension whose factor is the identity: not walked, and reported `skipped`. */
function notWalked(dimension: ExpressionDimension): DimensionPlan {
  return {
    findings: noted('identity-factor', dimension, null, 's = 1: the dimension was not walked'),
    verdict: 'skipped',
    level: null,
    rubatoMaxS: null,
  };
}

/** The fold's state: the record as planned so far, and each dimension's plan. */
interface Planned {
  readonly record: MpmRecord;
  readonly dimensions: ReadonlyMap<ExpressionDimension, DimensionPlan>;
}

/** The performance at `index` of `record`. Precondition: the record has one there. */
function performanceAt(record: MpmRecord, index: number): PerformanceView {
  return elementAt(performancesOf(record), index, 'the performance planned');
}

/**
 * All fifteen dimensions over the performance at `index`, then the two report-only notes and
 * the estimates. Notes are in run order, which is walk order within each dimension.
 */
function planPerformance(
  document: ExpressionDocument,
  index: number,
  run: ResolvedRun,
  msm: MsmFacts | null,
): Result<PerformancePlan, EngineFault> {
  const { sites } = document;
  const planned = foldl<(typeof RUN_ORDER)[number], Result<Planned, EngineFault>>(
    RUN_ORDER,
    ok({ record: document.record, dimensions: new Map() }),
    (state, [dimension, plan]) =>
      andThen(state, ({ record, dimensions }) => {
        const factor = run.factors[dimension];
        const outcome =
          factor === IDENTITY_FACTOR
            ? ok(notWalked(dimension))
            : plan({
                performance: performanceAt(record, index),
                factor,
                options: run.options,
                sites,
              });
        return mapOk(outcome, (dimensionPlan) => ({
          record: amend(record, dimensionPlan.findings.edits),
          dimensions: new Map([...dimensions, [dimension, dimensionPlan]]),
        }));
      }),
  );
  return mapOk(planned, ({ record, dimensions }) =>
    performancePlan(performanceAt(record, index), sites, run, msm, dimensions),
  );
}

function performancePlan(
  performance: PerformanceView,
  sites: DocumentSites,
  run: ResolvedRun,
  msm: MsmFacts | null,
  dimensions: ReadonlyMap<ExpressionDimension, DimensionPlan>,
): PerformancePlan {
  const planOf = (dimension: ExpressionDimension): DimensionPlan => {
    const plan = dimensions.get(dimension);
    if (plan === undefined) throw new Error(`no plan for the ${dimension} dimension`);
    return plan;
  };
  const reportOnly = combine(
    reportInertTuningDomain(performance, sites),
    reportSubNoteDynamics({ performance, factor: IDENTITY_FACTOR, options: run.options, sites }),
  );
  const findings = combine(
    ...RUN_ORDER.map(([dimension]) => planOf(dimension).findings),
    reportOnly,
  );
  const tempo = planOf('tempo').level;
  const dynamics = planOf('dynamics').level;
  // `accentuation` marks itself present exactly when it walked a pattern carrying `@scale`,
  // which is when its velocity coefficient was computed from the def's declared beats.
  const accentuationRan = planOf('accentuation').findings.tally.present;

  return {
    edits: findings.edits,
    report: {
      performance: { index: performance.index, name: performance.name },
      dimensions: fromEntriesExact(EXPRESSION_DIMENSIONS, (dimension) => {
        const plan = planOf(dimension);
        return dimensionReport(plan.findings, plan.verdict, run.requested[dimension]);
      }),
      centers: { tempo: tempo?.center ?? null, dynamics: dynamics?.center ?? null },
      bounds: {
        tempoDeviationRatio: tempo?.deviationRatio ?? null,
        rubatoMaxS: planOf('rubato').rubatoMaxS,
      },
      mergedLevels: [...(tempo?.mergedLevels ?? []), ...(dynamics?.mergedLevels ?? [])],
      estimates:
        msm === null
          ? estimatesWithoutMsm(accentuationRan)
          : estimatesFromMsm(performance, msm, accentuationRan),
      notes: findings.notes,
      totalWrites: findings.edits.length,
    },
  };
}
