/**
 * The two level dimensions, `tempo` and `dynamics`: the center, the rows, and the two scopes.
 *
 * One module because they are one algorithm with two vocabularies. A level is not a number in
 * the document: it is a string that may be a number, a `<tempoDef>`/`<dynamicsDef>` name, or an
 * MEI placeholder, and which of those it is decides where the transform writes. A name is never
 * rewritten as a number, because that severs the style linkage the def-side write depends on.
 *
 * ## The stages
 *
 * {@link planLevelDimension} is a pipeline of pure stages, and their order is the specification.
 *
 * 1. Classify every instruction ({@link classifyInstructions}) and every def it reaches
 *    ({@link classifyDefs}), setting aside: strings that resolve to nothing, def values that are
 *    not finite, defs reached from instructions with different `@beatLength`, values failing
 *    their row's domain predicate.
 * 2. Compute the center over exactly what survived ({@link levelPopulation}): every admitted
 *    numeric prevailing level once per element, plus every admitted def `@value` that a
 *    prevailing level references, once per def element. `@transition.to` is excluded — it is a
 *    target, not a prevailing level.
 * 3. Plan every def and every literal endpoint around the center.
 * 4. Close the pair-collapse refusals over shared defs ({@link refusalClosure}).
 * 5. Emit the edits that survived, and report merged levels.
 *
 * Computing the center before the set-aside step puts values the run will not transform into
 * the population, so the center is no longer invariant under the transform and P2 fails.
 * Counting a def once per reference instead of once per element makes the unweighted mean
 * reference-count-weighted, so a name↔literal refactoring of one performance would change every
 * number written. Excluding `@transition.to` keeps a later ritardando target from pulling the
 * center down; it costs nothing expressively, since a pair's log-difference scales by exactly `s`
 * whatever the center is.
 *
 * Style resolution goes through the record view's `resolveLevel`, which shadows a whole `styleDef`
 * rather than merging defs, so a part that redeclares a `styleDef` keeps the global defs out of
 * the population on its account.
 */
import { filterMap, groupBy, head, mapErr, type Result } from '../prelude/index.js';
import type {
  DynamicsDefRecord,
  DynamicsRecord,
  StyleDefRecord,
  TempoDefRecord,
  TempoRecord,
} from '../mpm/record/document.js';
import {
  resolveLevel,
  type LevelDomain,
  type LevelReading,
  type PerformanceView,
} from '../mpm/record/view.js';
import { editTo } from './edits.js';
import {
  CLAMPED,
  NO_FINDINGS,
  PRESENT,
  combine,
  combineAll,
  counted,
  edited,
  noted,
  type Findings,
} from './findings.js';
import { clampIntoRange, gateAndTransform } from './gate.js';
import type { ResolvedOptions } from './options.js';
import {
  LEVEL_ATTRIBUTES,
  LEVEL_DIMENSIONS,
  LEVEL_ELEMENTS,
  LEVEL_MAPS,
  LEVEL_STYLE_COLLECTIONS,
  TEMPO_BEAT_LENGTH_ATTRIBUTE,
  TRANSITION_TO_ATTRIBUTE,
  type ExpressionDimension,
  type RegistryRow,
} from './registry.js';
import { defSiteRef, instructionSiteRef, type DocumentSites, type SiteRef } from './siteRef.js';
import { geometricMean } from './transforms.js';
import {
  instructionsOf,
  isPresent,
  readNumber,
  requireRow,
  textAt,
  type InstructionSite,
} from './walk.js';

/** A level instruction: a `<tempo>` or a `<dynamics>`. */
type LevelInstruction = TempoRecord | DynamicsRecord;

/** A level definition: a `<tempoDef>` or a `<dynamicsDef>`. */
type LevelDefRecord = TempoDefRecord | DynamicsDefRecord;

/**
 * The quarter-note normalization of a `<tempo>`: raw `bpm` values with different `@beatLength`
 * are not comparable, so the center is computed on `bpm · beatLength · 4` and each value mapped
 * back through its own factor. `@beatLength` is a fraction of a whole note, so a quarter note
 * normalizes to 1, which makes `options.center.tempo` read as quarter-note bpm.
 */
const QUARTER_NOTES_PER_WHOLE = 4;

/** Dynamics values are already commensurable: velocity units, one scale, no normalization. */
const NO_NORMALIZATION = 1;

/** What planning one level dimension in one performance produced. */
export interface LevelPlan {
  readonly findings: Findings;
  /** `inert` when the center population came out empty; null otherwise. */
  readonly verdict: 'inert' | null;
  /** The center the run transformed around (computed or overridden); null without one. */
  readonly center: number | null;
  /** The `r`: the largest `max(x/c, c/x)` over the population. Null without a center. */
  readonly deviationRatio: number | null;
  /** Pairs of def names in one `styleDef` whose planned values became equal. */
  readonly mergedLevels: readonly (readonly [string, string])[];
}

/**
 * Plan one level dimension over one performance.
 *
 * The returned center is echoed in the report so a caller can pass it back through
 * `options.center` and recover exact composition under clamping, which is P2's only remedy
 * there. Complexity: O(instructions + defs) beyond style resolution, which is
 * O(defs in the resolved `styleDef`) per level string.
 */
export function planLevelDimension(
  domain: LevelDomain,
  performance: PerformanceView,
  factor: number,
  options: ResolvedOptions,
  sites: DocumentSites,
): LevelPlan {
  const vocabulary = levelVocabulary(domain);
  const context: LevelContext = { vocabulary, performance, factor, options, sites };
  const classified = classifyInstructions(context);
  const defs = classifyDefs(context, classified.instructions);
  const found = combine(classified.findings, defs.findings);

  // A document with no map of this kind has nothing to say about the dimension, and asking for
  // a center would produce a `no-center` note about a dimension that is simply `absent`.
  if (classified.instructions.length === 0 && defs.defs.length === 0)
    return unwalkedPlan(found, null);

  if (options.scope === 'gesture') {
    const gesture = planGestureScope(context, classified.instructions, defs.defs);
    return unwalkedPlan(combine(found, gesture), null);
  }
  return planGlobalScope(context, classified.instructions, defs.defs, found);
}

/** A plan with no center: gesture scope, or a dimension with nothing to center. */
function unwalkedPlan(findings: Findings, verdict: 'inert' | null): LevelPlan {
  return { findings, verdict, center: null, deviationRatio: null, mergedLevels: [] };
}

// ---------------------------------------------------------------------------
// The vocabulary and the stage values
// ---------------------------------------------------------------------------

/** One domain's names and rows. */
interface LevelVocabulary {
  readonly domain: LevelDomain;
  readonly dimension: ExpressionDimension;
  readonly mapName: string;
  readonly elementName: 'tempo' | 'dynamics';
  readonly levelAttribute: string;
  readonly levelRow: RegistryRow;
  readonly targetRow: RegistryRow;
  readonly defRow: RegistryRow;
}

function levelVocabulary(domain: LevelDomain): LevelVocabulary {
  const elementName = LEVEL_ELEMENTS[domain];
  const levelAttribute = LEVEL_ATTRIBUTES[domain];
  return {
    domain,
    dimension: LEVEL_DIMENSIONS[domain],
    mapName: LEVEL_MAPS[domain],
    elementName,
    levelAttribute,
    levelRow: requireRow(elementName, levelAttribute),
    targetRow: requireRow(elementName, TRANSITION_TO_ATTRIBUTE),
    defRow: requireRow(`${domain}Def`, 'value'),
  };
}

/** Everything every stage reads. */
interface LevelContext {
  readonly vocabulary: LevelVocabulary;
  readonly performance: PerformanceView;
  readonly factor: number;
  readonly options: ResolvedOptions;
  readonly sites: DocumentSites;
}

/** One level attribute of one instruction, classified. */
interface Endpoint {
  readonly row: RegistryRow;
  readonly attribute: string;
  readonly reading: LevelReading;
  readonly site: SiteRef;
  /** Whether classification admitted it: false for an unresolvable string or an out-of-domain literal. */
  readonly admitted: boolean;
}

/** One `<tempo>` or `<dynamics>` carrying at least one level attribute. */
interface Instruction {
  readonly site: InstructionSite<LevelInstruction>;
  /** `beatLength · 4` for tempo, 1 for dynamics. */
  readonly normalization: number;
  readonly level: Endpoint | null;
  readonly target: Endpoint | null;
}

/** One `<tempoDef>`/`<dynamicsDef>` reached from at least one level string. */
interface LevelDef {
  readonly def: LevelDefRecord;
  /** The `@name` the def was found by. */
  readonly name: string;
  readonly styleDef: StyleDefRecord;
  readonly value: number;
  readonly site: SiteRef;
  /** The normalization of the first referencing instruction — the only one when admitted. */
  readonly normalization: number;
  /** Whether a prevailing level (not only a `@transition.to`) names it. */
  readonly referencedByLevel: boolean;
  /** Whether the def gate admitted it: one normalization, and a value in the row's domain. */
  readonly admitted: boolean;
}

function endpointsOf(instruction: {
  readonly level: Endpoint | null;
  readonly target: Endpoint | null;
}): readonly Endpoint[] {
  return filterMap([instruction.level, instruction.target], (endpoint) => endpoint);
}

// ---------------------------------------------------------------------------
// Stage 1: classification
// ---------------------------------------------------------------------------

/** Every instruction of the domain's map, classified, with what classification reported. */
function classifyInstructions(context: LevelContext): {
  readonly instructions: readonly Instruction[];
  readonly findings: Findings;
} {
  const { vocabulary, performance } = context;
  const classified = instructionsOf(performance, vocabulary.mapName, vocabulary.elementName).map(
    (site) => classifyInstruction(context, site),
  );
  return {
    instructions: filterMap(classified, (each) => each.instruction),
    findings: combineAll(classified.map((each) => each.findings)),
  };
}

function classifyInstruction(
  context: LevelContext,
  site: InstructionSite<LevelInstruction>,
): { readonly instruction: Instruction | null; readonly findings: Findings } {
  const { vocabulary, sites } = context;
  const { environment, mapName, entry } = site;
  const beatLengthSite = (): SiteRef =>
    instructionSiteRef(sites, environment, mapName, entry, TEMPO_BEAT_LENGTH_ATTRIBUTE);

  const normalization = instructionNormalization(vocabulary.domain, site.instruction);
  if (normalization === null) {
    // The renderer skips a `<tempo>` without `@beatLength` entirely, so every attribute on it
    // is inert, its transition target included.
    return {
      instruction: null,
      findings: combine(
        counted('inert'),
        noted(
          'missing-beat-length',
          vocabulary.dimension,
          beatLengthSite(),
          'the renderer skips a <tempo> without @beatLength entirely',
        ),
      ),
    };
  }
  if (!Number.isFinite(normalization) || normalization <= 0) {
    return {
      instruction: null,
      findings: combine(
        counted('skipped'),
        noted(
          'out-of-domain-input',
          vocabulary.dimension,
          beatLengthSite(),
          `@beatLength must be positive and finite; its normalizer came out as ${normalization}`,
        ),
      ),
    };
  }

  const level = classifyEndpoint(
    context,
    site,
    vocabulary.levelRow,
    vocabulary.levelAttribute,
    normalization,
  );
  const target = classifyEndpoint(
    context,
    site,
    vocabulary.targetRow,
    TRANSITION_TO_ATTRIBUTE,
    normalization,
  );
  const findings = combine(
    PRESENT,
    level?.findings ?? NO_FINDINGS,
    target?.findings ?? NO_FINDINGS,
  );
  if (level === null && target === null) return { instruction: null, findings };
  return {
    instruction: {
      site,
      normalization,
      level: level?.endpoint ?? null,
      target: target?.endpoint ?? null,
    },
    findings,
  };
}

/** One level attribute, resolved and admitted or set aside; null when it is absent. */
function classifyEndpoint(
  context: LevelContext,
  site: InstructionSite<LevelInstruction>,
  row: RegistryRow,
  attribute: string,
  normalization: number,
): { readonly endpoint: Endpoint; readonly findings: Findings } | null {
  const { vocabulary, performance, sites } = context;
  const raw = textAt(site.instruction, attribute);
  if (raw === null) return null;

  const siteRef = instructionSiteRef(sites, site.environment, site.mapName, site.entry, attribute);
  const reading = resolveLevel(
    raw,
    vocabulary.domain,
    site.styleName,
    site.environment,
    performance.global,
  );
  const endpoint = (admitted: boolean): Endpoint => ({
    row,
    attribute,
    reading,
    site: siteRef,
    admitted,
  });

  if (reading.kind === 'unresolvable') {
    // [knowledge] The renderer's 100.0 fallback for an unresolvable level ('+', '-', '?', an
    // unknown name) is a rendering default, not a reading of the document; it must never enter
    // the center population, where it would move every level the author did write.
    return {
      endpoint: endpoint(false),
      findings: combine(
        counted('skipped'),
        noted(
          'unresolvable-level',
          vocabulary.dimension,
          siteRef,
          `${JSON.stringify(raw)} is neither a number nor a def name in scope`,
        ),
      ),
    };
  }
  if (reading.kind === 'def') return { endpoint: endpoint(true), findings: NO_FINDINGS };

  // [knowledge] The gate sees the NORMALIZED value, the one the transform will see. Gating the
  // raw value lets a `<tempo>` whose bpm and beatLength are each finite but whose product
  // underflows enter the population, where `geometricMean` refuses it and the whole dimension
  // goes inert without the offending site being named.
  const gated = reading.value * normalization;
  if (row.valueDomain(gated)) return { endpoint: endpoint(true), findings: NO_FINDINGS };
  return {
    endpoint: endpoint(false),
    findings: combine(
      counted('skipped'),
      noted(
        'out-of-domain-input',
        vocabulary.dimension,
        siteRef,
        `@${attribute} = ${reading.value}${
          normalization === NO_NORMALIZATION ? '' : ` (normalized: ${gated})`
        } is outside the domain the design gives it`,
      ),
    ),
  };
}

/** `beatLength · 4` for tempo, 1 for dynamics; null when a `<tempo>` has no `@beatLength`. */
function instructionNormalization(
  domain: LevelDomain,
  instruction: LevelInstruction,
): number | null {
  if (domain === 'dynamics') return NO_NORMALIZATION;
  if (!isPresent(instruction, TEMPO_BEAT_LENGTH_ATTRIBUTE)) return null;
  return readNumber(instruction, TEMPO_BEAT_LENGTH_ATTRIBUTE) * QUARTER_NOTES_PER_WHOLE;
}

/**
 * Every def the instructions reach, in first-reference order, admitted or set aside.
 *
 * Two set-asides. A def with more than one normalization: a `tempoDef` borrows the referencing
 * instruction's `@beatLength`, so a def named from a half-note tempo and a quarter-note one has
 * no single quarter-note value to transform. And a value outside the row's domain:
 * `parseJavaDouble` accepts Java's `NaN` and `Infinity`, so a def reading is not necessarily
 * finite.
 */
function classifyDefs(
  context: LevelContext,
  instructions: readonly Instruction[],
): { readonly defs: readonly LevelDef[]; readonly findings: Findings } {
  const { vocabulary } = context;
  const references = instructions.flatMap((instruction) =>
    filterMap(
      [
        { endpoint: instruction.level, prevailing: true },
        { endpoint: instruction.target, prevailing: false },
      ],
      ({ endpoint, prevailing }) =>
        endpoint?.reading.kind === 'def'
          ? { reading: endpoint.reading, prevailing, normalization: instruction.normalization }
          : null,
    ),
  );
  const classified = [...groupBy(references, (reference) => reference.reading.def).values()].map(
    (group) => {
      const { reading } = head(group);
      const normalizations = [...new Set(group.map((reference) => reference.normalization))];
      const site = defSiteRef(
        context.sites,
        reading.environment,
        LEVEL_STYLE_COLLECTIONS[vocabulary.domain],
        reading.styleDef,
        reading.def,
        'value',
      );
      const normalization = head(group).normalization;
      const def = (admitted: boolean): LevelDef => ({
        def: reading.def,
        name: reading.name,
        styleDef: reading.styleDef,
        value: reading.value,
        site,
        normalization,
        referencedByLevel: group.some((reference) => reference.prevailing),
        admitted,
      });
      if (normalizations.length > 1) {
        return {
          def: def(false),
          findings: combine(
            counted('skipped'),
            noted(
              'heterogeneous-beat-length',
              vocabulary.dimension,
              site,
              'referenced from instructions whose @beatLength normalizers are ' +
                `${normalizations.join(', ')} — no single quarter-note value exists`,
            ),
          ),
        };
      }
      const gated = reading.value * normalization;
      if (vocabulary.defRow.valueDomain(gated)) return { def: def(true), findings: PRESENT };
      return {
        def: def(false),
        findings: combine(
          counted('skipped'),
          noted(
            'out-of-domain-input',
            vocabulary.dimension,
            site,
            `@value = ${reading.value}${
              normalization === NO_NORMALIZATION ? '' : ` (normalized: ${gated})`
            } is outside the domain the design gives it`,
          ),
        ),
      };
    },
  );
  return {
    defs: classified.map((each) => each.def),
    findings: combineAll(classified.map((each) => each.findings)),
  };
}

// ---------------------------------------------------------------------------
// Global scope: center, plan, refusal closure, edits
// ---------------------------------------------------------------------------

/** A def planned around the center: the value to write, or null when it is not written. */
interface PlannedDef {
  readonly def: LevelDef;
  /** The clamped value; null when the def was set aside or the gate refused it. */
  readonly planned: number | null;
}

/** One endpoint planned around the center. */
interface PlannedEndpoint {
  readonly endpoint: Endpoint;
  /** Whether the endpoint is still to move: admitted, and its def or its gate let it. */
  readonly live: boolean;
  /** The renderer-space value after the run, were it applied. */
  readonly after: number;
  /** The number to write at this instruction attribute; null for a def-named endpoint. */
  readonly write: number | null;
}

interface PlannedInstruction {
  readonly instruction: Instruction;
  readonly level: PlannedEndpoint | null;
  readonly target: PlannedEndpoint | null;
}

function planGlobalScope(
  context: LevelContext,
  instructions: readonly Instruction[],
  defs: readonly LevelDef[],
  classified: Findings,
): LevelPlan {
  const { vocabulary, options } = context;
  const population = levelPopulation(instructions, defs);
  const override = options.center[vocabulary.domain];
  const computed = override === undefined ? centerOf(vocabulary.dimension, population) : null;
  const center = override ?? (computed?.ok === true ? computed.value : null);
  const noCenterNote = computed?.ok === false ? computed.error : NO_FINDINGS;

  if (center === null) {
    // An empty or degenerate population makes the dimension `inert` for this performance: the
    // levels resolved to nothing a center could be built from, so no `s` could move them.
    const inert = instructions.flatMap((instruction) =>
      endpointsOf(instruction)
        .filter((endpoint) => endpoint.admitted)
        .map(() => counted('inert')),
    );
    return unwalkedPlan(combine(classified, noCenterNote, ...inert), 'inert');
  }

  const defPlans = defs.map((def) => planDef(context, def, center));
  const plannedDefs = new Map(defPlans.map(({ plan }) => [plan.def.def, plan]));
  const instructionPlans = instructions.map((instruction) =>
    planInstruction(context, instruction, plannedDefs, center),
  );
  const planned = instructionPlans.map(({ plan }) => plan);
  const closure = refusalClosure(vocabulary.dimension, planned);

  const defEdits = defPlans.map(({ plan }) => {
    if (plan.planned === null) return NO_FINDINGS;
    if (closure.refusedDefs.has(plan.def.def)) {
      return combine(
        counted('skipped'),
        noted(
          'pair-collapse-refused',
          vocabulary.dimension,
          plan.def.site,
          'not written: a transition pair resolving through this def was refused, and moving ' +
            'the def alone would leave that gesture half applied',
        ),
      );
    }
    return combine(counted('transformed'), edited(editTo(plan.def.def, 'value', plan.planned)));
  });
  const instructionEdits = planned.map((plan, index) =>
    closure.refusedPairs.has(index)
      ? NO_FINDINGS
      : combineAll(
          filterMap([plan.level, plan.target], (endpoint) =>
            endpoint === null || !endpoint.live || endpoint.write === null
              ? null
              : combine(
                  counted('transformed'),
                  edited(
                    editTo(
                      plan.instruction.site.instruction,
                      endpoint.endpoint.attribute,
                      endpoint.write,
                    ),
                  ),
                ),
          ),
        ),
  );

  const merged = mergedLevels(
    vocabulary.dimension,
    filterMap(defPlans, ({ plan }) =>
      plan.planned === null
        ? null
        : {
            def: plan.def,
            // The document keeps a refused def's authored value, so its level did not move.
            after: closure.refusedDefs.has(plan.def.def) ? plan.def.value : plan.planned,
          },
    ),
  );

  return {
    findings: combine(
      classified,
      noCenterNote,
      ...defPlans.map(({ findings }) => findings),
      ...instructionPlans.map(({ findings }) => findings),
      closure.findings,
      ...defEdits,
      ...instructionEdits,
      merged.findings,
    ),
    verdict: null,
    center,
    deviationRatio: deviationRatioOf(population, center),
    mergedLevels: merged.pairs,
  };
}

/**
 * The center population: every admitted literal prevailing level, normalized, in instruction
 * order; then every admitted def a prevailing level names, normalized, in first-reference order.
 */
function levelPopulation(
  instructions: readonly Instruction[],
  defs: readonly LevelDef[],
): readonly number[] {
  return [
    ...filterMap(instructions, ({ level, normalization }) =>
      level !== null &&
      level.admitted &&
      level.row.inCenterPopulation &&
      level.reading.kind === 'literal'
        ? level.reading.value * normalization
        : null,
    ),
    ...filterMap(defs, (def) =>
      def.admitted && def.referencedByLevel ? def.value * def.normalization : null,
    ),
  ];
}

/** The geometric mean of the population, or the `no-center` note saying why there is none. */
function centerOf(
  dimension: ExpressionDimension,
  population: readonly number[],
): Result<number, Findings> {
  return mapErr(geometricMean(population), (reason) =>
    noted(
      'no-center',
      dimension,
      null,
      population.length === 0
        ? 'the surviving level population is empty, so this dimension has no center'
        : `the level population has no geometric mean (${reason})`,
    ),
  );
}

/** One def transformed around the center and clamped. */
function planDef(
  context: LevelContext,
  def: LevelDef,
  center: number,
): { readonly plan: PlannedDef; readonly findings: Findings } {
  const { vocabulary, factor } = context;
  if (!def.admitted) return { plan: { def, planned: null }, findings: NO_FINDINGS };
  const { normalization } = def;
  const transformed = gateAndTransform(
    vocabulary.defRow,
    { kind: 'log-around-center', center },
    def.value * normalization,
    factor,
  );
  if (!transformed.ok) {
    return {
      plan: { def, planned: null },
      findings: combine(
        counted('skipped'),
        noted(transformed.error.kind, vocabulary.dimension, def.site, transformed.error.detail),
      ),
    };
  }
  const clamped = clampLevel(context, transformed.value / normalization, def.site);
  return { plan: { def, planned: clamped.value }, findings: clamped.findings };
}

/** Both endpoints of one instruction planned around the center. */
function planInstruction(
  context: LevelContext,
  instruction: Instruction,
  plannedDefs: ReadonlyMap<LevelDefRecord, PlannedDef>,
  center: number,
): { readonly plan: PlannedInstruction; readonly findings: Findings } {
  const plan = (endpoint: Endpoint | null) =>
    endpoint === null ? null : planEndpoint(context, instruction, endpoint, plannedDefs, center);
  const level = plan(instruction.level);
  const target = plan(instruction.target);
  return {
    plan: { instruction, level: level?.plan ?? null, target: target?.plan ?? null },
    findings: combine(level?.findings ?? NO_FINDINGS, target?.findings ?? NO_FINDINGS),
  };
}

/**
 * One endpoint planned around the center. A def-named endpoint moves with its def and writes
 * nothing here: the def's `@value` is the site.
 */
function planEndpoint(
  context: LevelContext,
  instruction: Instruction,
  endpoint: Endpoint,
  plannedDefs: ReadonlyMap<LevelDefRecord, PlannedDef>,
  center: number,
): { readonly plan: PlannedEndpoint; readonly findings: Findings } {
  const unmoved = { endpoint, live: false, after: endpoint.reading.value, write: null };
  if (!endpoint.admitted) return { plan: unmoved, findings: NO_FINDINGS };
  if (endpoint.reading.kind === 'def') {
    const planned = plannedDefs.get(endpoint.reading.def)?.planned ?? null;
    return {
      plan: planned === null ? unmoved : { endpoint, live: true, after: planned, write: null },
      findings: NO_FINDINGS,
    };
  }
  const { vocabulary, factor } = context;
  const transformed = gateAndTransform(
    endpoint.row,
    { kind: 'log-around-center', center },
    endpoint.reading.value * instruction.normalization,
    factor,
  );
  if (!transformed.ok) {
    return {
      plan: unmoved,
      findings: combine(
        counted('skipped'),
        noted(
          transformed.error.kind,
          vocabulary.dimension,
          endpoint.site,
          transformed.error.detail,
        ),
      ),
    };
  }
  const clamped = clampLevel(context, transformed.value / instruction.normalization, endpoint.site);
  return {
    plan: { endpoint, live: true, after: clamped.value, write: clamped.value },
    findings: clamped.findings,
  };
}

/**
 * The pairs and defs that must stay unwritten: every pair the collapse guard refuses, and every
 * pair reachable from one through a shared def.
 *
 * `transitionTo === level` is the renderer's exact-float test for a constant instruction, so a
 * planned pair whose endpoints land on one value would delete the gesture rather than scale it;
 * the guard refuses both endpoints whichever site holds them. Refusing a def-named endpoint
 * leaves its def unwritten, and every other pair resolving through that def would then move one
 * endpoint against a level that stands still — so the refusal spreads to those pairs, and to the
 * further defs they name. A pair already constant on input is not a collapse: its endpoints move
 * together, as a constant should.
 *
 * Breadth-first over a def → pair index built once. Complexity: O(pairs + defs). Notes are in
 * instruction order: the collapse refusals first, then the pairs the closure reached.
 */
function refusalClosure(
  dimension: ExpressionDimension,
  instructions: readonly PlannedInstruction[],
): {
  readonly refusedPairs: ReadonlySet<number>;
  readonly refusedDefs: ReadonlySet<LevelDefRecord>;
  readonly findings: Findings;
} {
  const livePairs = filterMap(instructions, ({ level, target }, index) =>
    level !== null && target !== null && level.live && target.live
      ? { index, level, target, defs: defsNamedBy(level, target) }
      : null,
  );
  const collapsed = livePairs.filter(
    ({ level, target }) =>
      level.endpoint.reading.value !== target.endpoint.reading.value &&
      level.after === target.after,
  );

  const pairsByDef = groupBy(
    livePairs.flatMap((pair) => pair.defs.map((def) => ({ def, pair }))),
    ({ def }) => def,
  );
  const refusedPairs = new Set(collapsed.map(({ index }) => index));
  const queue = [...new Set(collapsed.flatMap(({ defs }) => defs))];
  const refusedDefs = new Set(queue);
  // The array iterator reads `queue.length` at every step, so the loop visits the defs pushed
  // during it. The queue only grows by defs not yet refused, so each def is visited once and
  // each pair examined once per def it names.
  for (const refusedDef of queue) {
    for (const { pair } of pairsByDef.get(refusedDef) ?? []) {
      if (refusedPairs.has(pair.index)) continue;
      refusedPairs.add(pair.index);
      for (const def of pair.defs) {
        if (refusedDefs.has(def)) continue;
        refusedDefs.add(def);
        queue.push(def);
      }
    }
  }

  const collapseNotes = collapsed.map(({ target }) =>
    combine(
      counted('skipped'),
      noted(
        'pair-collapse-refused',
        dimension,
        target.endpoint.site,
        `the transformed pair lands on ${target.after} at both endpoints, which is the ` +
          "renderer's exact-float test for a constant instruction — the gesture would be " +
          'deleted rather than scaled',
      ),
    ),
  );
  const collapsedIndices = new Set(collapsed.map(({ index }) => index));
  const reachedNotes = livePairs
    .filter(({ index }) => refusedPairs.has(index) && !collapsedIndices.has(index))
    .map(({ level }) =>
      combine(
        counted('skipped'),
        noted(
          'pair-collapse-refused',
          dimension,
          level.endpoint.site,
          'a def this pair resolves through will not be written, because another pair ' +
            'resolving through it was refused — moving this endpoint alone would leave this ' +
            'gesture half applied too',
        ),
      ),
    );
  return {
    refusedPairs,
    refusedDefs,
    findings: combineAll([...collapseNotes, ...reachedNotes]),
  };
}

/** The `<tempoDef>`/`<dynamicsDef>` elements a pair's endpoints resolve through. */
function defsNamedBy(level: PlannedEndpoint, target: PlannedEndpoint): readonly LevelDefRecord[] {
  return filterMap([level, target], ({ endpoint }) =>
    endpoint.reading.kind === 'def' ? endpoint.reading.def : null,
  );
}

/**
 * The clamp covers the dynamics level attributes and nothing else: tempo has no musical ceiling
 * the MPM can name.
 */
function clampLevel(
  context: LevelContext,
  value: number,
  site: SiteRef,
): { readonly value: number; readonly findings: Findings } {
  const { vocabulary, options } = context;
  if (vocabulary.domain !== 'dynamics') return { value, findings: NO_FINDINGS };
  const { value: clamped, clamped: bit } = clampIntoRange(value, options.velocityRange);
  if (!bit) return { value, findings: NO_FINDINGS };
  return {
    value: clamped,
    findings: combine(
      CLAMPED,
      noted(
        'clamped',
        vocabulary.dimension,
        site,
        `${value} clamped into [${options.velocityRange.min}, ${options.velocityRange.max}]`,
      ),
    ),
  };
}

/**
 * Pairs of def names in one `styleDef` that held different values and were planned onto one.
 *
 * The clamp bites only at the top, so two adjacent named levels converge: on the reference
 * fixture `f` and `ff` both reach the ceiling at `s ≈ 4`, after which every note marked either
 * renders at one velocity. The exaggeration would destroy a dynamic distinction rather than
 * widen it, so the report names the pair and a caller can reject the sample. Every unordered
 * pair once, in first-reference order; quadratic in the defs of one `styleDef`, which are a
 * handful.
 */
function mergedLevels(
  dimension: ExpressionDimension,
  defs: readonly { readonly def: LevelDef; readonly after: number }[],
): { readonly pairs: readonly (readonly [string, string])[]; readonly findings: Findings } {
  const merged = [...groupBy(defs, ({ def }) => def.styleDef).values()].flatMap((siblings) =>
    unorderedPairs(siblings).filter(
      ([first, second]) => first.def.value !== second.def.value && first.after === second.after,
    ),
  );
  const named = merged.map(([first, second]) => ({
    names: [first.def.name, second.def.name] as const,
    second,
  }));
  return {
    pairs: named.map(({ names }) => names),
    findings: combineAll(
      named.map(({ names: [firstName, secondName], second }) =>
        noted(
          'merged-levels',
          dimension,
          second.def.site,
          `${JSON.stringify(firstName)} and ${JSON.stringify(secondName)} both became ` +
            `${second.after}: the transform destroyed a dynamic distinction rather than ` +
            'widening it',
        ),
      ),
    ),
  };
}

/** Every unordered pair `[xs[i], xs[j]]` with `i < j`, in that order. O(n²). */
function unorderedPairs<A>(xs: readonly A[]): readonly (readonly [A, A])[] {
  return xs.flatMap((first, i) => xs.slice(i + 1).map((second) => [first, second] as const));
}

/** The `r`, the document-side input a caller completes the tempo bound formula with. */
function deviationRatioOf(population: readonly number[], center: number): number | null {
  const deviations = population
    .map((value) => Math.max(value / center, center / value))
    .filter((deviation) => Number.isFinite(deviation));
  return deviations.length === 0 ? null : Math.max(...deviations);
}

// ---------------------------------------------------------------------------
// Gesture scope
// ---------------------------------------------------------------------------

/**
 * `gesture` scope: each transition pair is scaled around its own geometric mean; constants and
 * def values are untouched.
 *
 * The scope spotlight needs: under `global` an attenuation pulls every level toward the
 * performance-wide center, so quiet background material is re-levelled louder (a `p` at 48 in a
 * {48,48,97} map renders at 59.3 under attenuation 0.1). A pair with a def-named endpoint has no
 * writable site here, so it is refused and reported rather than half applied. Every write is an
 * instruction attribute, so the collapse guard is enforceable pair by pair, with no closure.
 */
function planGestureScope(
  context: LevelContext,
  instructions: readonly Instruction[],
  defs: readonly LevelDef[],
): Findings {
  const untouched = defs
    .filter((def) => def.admitted)
    .map((def) =>
      combine(
        counted('inert'),
        noted(
          'untouched-in-gesture',
          context.vocabulary.dimension,
          def.site,
          'gesture scope scales transition pairs around their own geomean; def values do not move',
        ),
      ),
    );
  const duplicates = endMarkerDuplicates(instructions);
  const pairs = instructions.map((instruction, index) => {
    if (duplicates[index] === true) return NO_FINDINGS;
    const pair = planGesturePair(context, instruction);
    const duplicate = duplicates[index + 1] === true ? instructions[index + 1] : undefined;
    if (pair.committedTarget === null || duplicate === undefined) return pair.findings;
    return combine(
      pair.findings,
      moveEndMarkerDuplicate(context, instruction, pair.committedTarget, duplicate),
    );
  });
  return combineAll([...untouched, ...pairs]);
}

/**
 * One transition pair scaled around its own geometric mean.
 *
 * @returns the planned target value when the pair was written, for its end-marker duplicate to
 *   follow; null when it was not.
 */
function planGesturePair(
  context: LevelContext,
  instruction: Instruction,
): { readonly findings: Findings; readonly committedTarget: number | null } {
  const { vocabulary, factor } = context;
  const { dimension } = vocabulary;
  const { level, target, normalization } = instruction;
  const notWritten = (findings: Findings) => ({ findings, committedTarget: null });
  if (level === null || !level.admitted) return notWritten(NO_FINDINGS);

  if (target === null || !target.admitted || level.reading.value === target.reading.value) {
    return notWritten(
      combine(
        counted('inert'),
        noted(
          'constant-instruction',
          dimension,
          level.site,
          target === null || !target.admitted
            ? 'a piecewise-constant instruction has no gesture for gesture scope to scale'
            : `both endpoints resolve to ${level.reading.value}, which the renderer reads as a ` +
                'constant instruction',
        ),
      ),
    );
  }
  if (level.reading.kind === 'def' || target.reading.kind === 'def') {
    return notWritten(
      combine(
        counted('skipped'),
        noted(
          'unwritable-level-site',
          dimension,
          level.reading.kind === 'def' ? level.site : target.site,
          'a named endpoint has no writable site under gesture scope: defs are untouched, and ' +
            'rewriting a name as a number would sever the style linkage',
        ),
      ),
    );
  }

  const pairCenter = geometricMean([
    level.reading.value * normalization,
    target.reading.value * normalization,
  ]);
  if (!pairCenter.ok) {
    return notWritten(
      combine(
        counted('skipped'),
        noted(
          'out-of-domain-input',
          dimension,
          level.site,
          `the pair has no geometric mean (${pairCenter.error})`,
        ),
      ),
    );
  }

  const space = { kind: 'log-around-center', center: pairCenter.value } as const;
  const planOne = (endpoint: Endpoint) => {
    const transformed = gateAndTransform(
      endpoint.row,
      space,
      endpoint.reading.value * normalization,
      factor,
    );
    if (!transformed.ok)
      return {
        value: null,
        findings: combine(
          counted('skipped'),
          noted(transformed.error.kind, dimension, endpoint.site, transformed.error.detail),
        ),
      };
    return clampLevel(context, transformed.value / normalization, endpoint.site);
  };
  const levelPlan = planOne(level);
  if (levelPlan.value === null) return notWritten(levelPlan.findings);
  const targetPlan = planOne(target);
  if (targetPlan.value === null)
    return notWritten(combine(levelPlan.findings, targetPlan.findings));
  const planned = combine(levelPlan.findings, targetPlan.findings);

  if (levelPlan.value === targetPlan.value) {
    return notWritten(
      combine(
        planned,
        counted('skipped'),
        noted(
          'pair-collapse-refused',
          dimension,
          target.site,
          `the transformed pair lands on ${targetPlan.value} at both endpoints, which is the ` +
            "renderer's exact-float test for a constant instruction — the gesture would be " +
            'deleted rather than scaled',
        ),
      ),
    );
  }
  const node = instruction.site.instruction;
  return {
    findings: combine(
      planned,
      counted('transformed'),
      edited(editTo(node, level.attribute, levelPlan.value)),
      counted('transformed'),
      edited(editTo(node, target.attribute, targetPlan.value)),
    ),
    committedTarget: targetPlan.value,
  };
}

/**
 * Which instructions are the MEI end-marker duplicate of the transition before them.
 *
 * MEI exports a transition and then repeats its `@transition.to` as the level of the next
 * instruction, so one musical value is written at two sites; they are not independent levers,
 * and the duplicate moves with its transition. An instruction is a duplicate exactly when it is
 * the next classified instruction, in the same environment, at a strictly later date, constant,
 * and resolving to the transition's target value in the same normalized space.
 *
 * [knowledge] "Next classified" steps over an instruction that classified away. For `tempo` that
 * is right: the renderer skips a `<tempo>` without `@beatLength`, so it opens no span. For
 * `dynamics` it is looser than the renderer: a `<dynamics>` with neither `@volume` nor
 * `@transition.to` classifies away here, yet the renderer ends the previous span at it and
 * renders 100.0 after it, so the constant behind it is not the transition's endpoint repeated.
 * `applierLevels.test.ts` characterizes the current rule; changing it needs a per-dimension
 * notion of "ignored entirely" versus "ends a span".
 */
function endMarkerDuplicates(instructions: readonly Instruction[]): readonly boolean[] {
  return instructions.map((next, index) => {
    const previous = index === 0 ? undefined : instructions[index - 1];
    return previous !== undefined && isEndMarkerDuplicate(previous, next);
  });
}

function isEndMarkerDuplicate(transition: Instruction, next: Instruction): boolean {
  const { target } = transition;
  const { level } = next;
  if (target === null || !target.admitted) return false;
  if (next.site.environment !== transition.site.environment) return false;
  if (!(next.site.entry.date > transition.site.entry.date)) return false;
  if (level === null || !level.admitted) return false;
  if (next.target !== null && next.target.reading.value !== level.reading.value) return false;
  return (
    target.reading.value * transition.normalization === level.reading.value * next.normalization
  );
}

/**
 * Move an end-marker duplicate with its transition's written target.
 *
 * The duplicate is detected in quarter-note space, so it is written there: the target is
 * re-expressed in the duplicate's own beat unit, or a quarter-note transition followed by a
 * half-note marker would put two values a factor apart at what is one musical value.
 */
function moveEndMarkerDuplicate(
  context: LevelContext,
  transition: Instruction,
  committedTarget: number,
  duplicate: Instruction,
): Findings {
  const { dimension } = context.vocabulary;
  const level = duplicate.level;
  if (level === null) return NO_FINDINGS;
  if (level.reading.kind === 'def') {
    return combine(
      counted('skipped'),
      noted(
        'unwritable-level-site',
        dimension,
        level.site,
        'the end-marker duplicate resolves through a def, which gesture scope leaves ' +
          'untouched, so it cannot follow its transition endpoint',
      ),
    );
  }
  const shared = committedTarget * transition.normalization;
  const moved = shared / duplicate.normalization;
  if (!Number.isFinite(moved)) return NO_FINDINGS;
  return combine(
    counted('transformed'),
    edited(editTo(duplicate.site.instruction, level.attribute, moved)),
    noted(
      'end-marker-moved',
      dimension,
      level.site,
      `moved with its transition endpoint to ${moved}${
        duplicate.normalization === transition.normalization
          ? ''
          : ` (${shared} quarter-note bpm, re-expressed in this instruction's own beat unit)`
      }: the MEI export writes one musical value at two sites, and they are not ` +
        `independent levers`,
    ),
  );
}
