/**
 * The render: one MPM performance, read as a record, applied to an MSM. The passes are the
 * modules beside this one; this module is their order, the scopes they run in, and the tables of
 * performed MSM entries they map.
 *
 * Port of meico.mpm.elements.Performance's `perform`.
 */
import { Element } from '../../xml/XomTypes.js';
import { filterMap, isOk, pipe } from '../../prelude/index.js';
import { parsedInteger } from '../../fields/read.js';
import { writtenText } from '../../fields/fields.js';
import { INTEGER_CODEC } from '../../xml/attributeTable.js';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmMapRecord,
  MsmPartRecord,
  MsmRecord,
} from '../../msm/record/document.js';
import { entryElement, readMsmEntry } from '../../msm/record/xml.js';
import { convertPulsesPerQuarter } from '../../msm/record/time.js';
import {
  ARTICULATION_MAP,
  ASYNCHRONY_MAP,
  DYNAMICS_MAP,
  IMPRECISION_MAP_DYNAMICS,
  IMPRECISION_MAP_TIMING,
  IMPRECISION_MAP_TONEDURATION,
  IMPRECISION_MAP_TUNING,
  METRICAL_ACCENTUATION_MAP,
  MOVEMENT_MAP,
  ORNAMENTATION_MAP,
  RUBATO_MAP,
  TEMPO_MAP,
} from '../names.js';
import { GenericMap } from '../elements/maps/GenericMap.js';
import {
  DEFAULT_EXPAND_ORNAMENTS,
  renderContext,
  type RenderContext,
  type RenderOptions,
} from '../RenderOptions.js';
import type { MapRecord, PartRecord, PerformanceRecord } from '../record/document.js';
import {
  globalEnvironmentOf,
  isRenderablePart,
  midiPlacementOf,
  partEnvironmentsOf,
  partIdentityOf,
  pulsesPerQuarterOf,
  type EnvironmentView,
} from '../record/view.js';
import { correspondingPart, msmPartIdentity, type PartIdentity } from '../read/parts.js';
import type { PerformedNotes, TimeSignature } from './performedNotes.js';
import {
  GLOBAL_MAPS,
  PART_MAPS,
  inIndexOrder,
  mapIndex,
  tableOf,
  timeSignaturesOf,
  writtenMap,
  type MapTable,
} from './msmTables.js';
import { StyleDefinitions, type RenderScope } from './scope.js';
import { readTempoInstructions, renderTempo, type TempoInstructions } from './tempo.js';
import { readRubatoInstructions, renderRubato, type RubatoInstructions } from './rubato.js';
import { readAsynchronySpans, renderAsynchrony, type AsynchronySpan } from './asynchrony.js';
import {
  readImprecisionInstructions,
  renderImprecision,
  skipImprecision,
  type ImprecisionInstructions,
} from './imprecision.js';
import { readDynamicsInstructions, renderDynamics, type DynamicsInstructions } from './dynamics.js';
import {
  readMovementInstructions,
  renderPositionMap,
  type MovementInstructions,
} from './movement.js';
import {
  defaultVelocities,
  figureVelocities,
  readAccentuationInstructions,
  renderAccentuation,
  type AccentuationInstructions,
} from './velocity.js';
import {
  articulateMilliseconds,
  readArticulationInstructions,
  renderArticulation,
  type ArticulationInstructions,
} from './articulation.js';
import { applyOrnaments, readOrnamentationInstructions, type OrnamentEntry } from './ornaments.js';
import { ornamentMilliseconds, ornamentNotes } from './ornamentation.js';

/**
 * The coordinate system a scope's dates are currently expressed in. Each phase names what the
 * performance date attributes hold at that point:
 *
 * | phase | `date.perf` | `milliseconds.date` | produced by |
 * |---|---|---|---|
 * | `symbolic` | the MSM's date, rescaled to this PPQ | absent | the collection stages |
 * | `displaced` | moved by the rubato pass | absent | the rubato stages |
 * | `milliseconds` | unchanged from `displaced` | present | the tempo stages |
 *
 * A stage declares the phase it consumes and the phase it produces, so hoisting a stage across a
 * boundary is a compile error rather than a silent change of output — which the fixture byte
 * probe does not catch. Two edges are enforced this way: articulation's symbolic half cannot sink
 * below rubato, and the tempo pass cannot rise above it.
 *
 * A pass that touches none of these attributes is written `<P extends Phase>`: the metrical
 * accentuation and dynamics passes read the map's *symbolic key* and write `velocity`, so they
 * commute with rubato — see {@link renderPartAccentuation}.
 *
 * `phase` is a phantom property in the sense of `src/units.ts`: it is `declare`d, so it has no
 * runtime existence and the mechanism emits nothing. The phase changes are the `as … as`
 * assertions on the return lines of the three timing stages.
 */
type Phase = 'symbolic' | 'displaced' | 'milliseconds';
declare const phase: unique symbol;
type At<S, P extends Phase> = S & { readonly [phase]: P };

/**
 * A part's ornamentation map as the part render reads it: its ornaments, and whether the map is
 * the part's own. Only a part's own map runs pass one over the part's score; a global one has
 * already been distributed over every score it reaches ({@link distributeGlobalOrnamentation}),
 * and the part render folds in its markers alone.
 */
interface PartOrnamentation {
  readonly ornaments: readonly OrnamentEntry[];
  readonly own: boolean;
}

/**
 * The instruction maps in effect for one part, each read for its pass: the part's own map of a
 * kind where it has one, the global one otherwise ({@link readPartInstructions}).
 */
interface PartInstructions {
  readonly rubato: RubatoInstructions | null;
  readonly tempo: TempoInstructions | null;
  readonly asynchrony: readonly AsynchronySpan[] | null;
  readonly imprecisionTiming: ImprecisionInstructions | null;
  readonly imprecisionDynamics: ImprecisionInstructions | null;
  readonly imprecisionToneduration: ImprecisionInstructions | null;
  readonly imprecisionTuning: ImprecisionInstructions | null;
  readonly dynamics: DynamicsInstructions | null;
  readonly movement: MovementInstructions | null;
  readonly metricalAccentuation: AccentuationInstructions | null;
  readonly ornamentation: PartOrnamentation | null;
  readonly articulation: ArticulationInstructions | null;
}

/** The global maps the MSM's global maps are rendered under ({@link renderGlobal}). */
type GlobalInstructions = Pick<
  PartInstructions,
  'rubato' | 'tempo' | 'asynchrony' | 'imprecisionTiming'
>;

/** A part the renderer renders, and the identity an MSM part matches it by. */
interface RenderedPart {
  readonly environment: EnvironmentView;
  readonly part: PartRecord;
  readonly identity: PartIdentity;
}

/**
 * What every stage of one render reads besides the fold: the performance as the renderer reads
 * it, and the definitions of the styles its maps have looked up so far, each style's read once
 * per render.
 */
interface Performance {
  readonly name: string;
  readonly ppq: number;
  readonly global: EnvironmentView;
  /** The renderable parts, in document order (`isRenderablePart`). */
  readonly parts: readonly RenderedPart[];
  readonly definitions: StyleDefinitions;
}

/** The MSM maps of one scope, each read into a seeded table for the render passes. */
interface CollectedMaps {
  /**
   * Every collected map's table, in collection order. Rubato and tempo run over each; the
   * stages that address one map on its own find it by the index below, and every stage maps the
   * list in place, so an index stays good.
   */
  readonly tables: readonly MapTable[];
  /** The index in `tables` of the pedal map's; null for a scope without one. */
  readonly pedal: number | null;
  /** The scope's `timeSignatureMap`, which metrical accentuation reads its beats from. */
  readonly timeSignatureMap: MsmMapRecord | null;
}

/**
 * {@link CollectedMaps} for a part, which additionally has a `score`: the map as the part render
 * holds it, in index order, and its index in the part's `<dated>`.
 */
interface PartMaps extends CollectedMaps {
  readonly score: { readonly index: number; readonly map: MsmMapRecord } | null;
}

/** The two maps a part's voices stage creates ({@link renderPartVoices}). */
interface PartVoices {
  readonly channelVolume: MapTable | null;
  readonly position: MapTable | null;
}

/**
 * A part between the read of its maps into tables and their write-back ({@link renderPart}): the
 * score's table is `notes`, every other collected map's is in `collected.tables`, and none is
 * written until {@link writePart}, the last stage.
 */
interface PartTable {
  readonly collected: PartMaps;
  readonly notes: PerformedNotes;
}

/** {@link PartTable} once the voices stage has run. */
interface VoicedPartTable extends PartTable, PartVoices {}

/**
 * The state {@link perform}'s fold carries, one interface per stage boundary.
 *
 * A stage's parameter type is everything it may read; the difference between its parameter and
 * its return type is everything it writes into the fold. What a stage needs that is *not* state
 * — the instructions for one scope, the part's `<dated>`, the performance — it takes as further
 * arguments.
 *
 * Three ordering edges follow from these shapes alone, since a stage cannot be handed a field no
 * earlier stage has produced:
 *
 * - the change of resolution runs first: {@link cloneForRender} is the only producer of a `clone`, and every
 *   later stage requires one.
 * - {@link renderGlobal} runs before the parts: it is the only producer of a {@link GlobalRender},
 *   which {@link renderParts} requires.
 * - the dynamics pass runs before metrical accentuation: it is what widens {@link PartTable} into
 *   {@link VoicedPartTable}, which the accentuation stage requires. Accentuation *adds* to a
 *   note's `velocity` and skips notes that have none, so with no dynamics pass before it there is
 *   nothing to accentuate.
 *
 * A fourth is enforced by an absence: `msm` is in {@link RenderInput} and in nothing after it, so
 * no stage past the clone can reach the caller's record.
 */
interface RenderInput {
  readonly ctx: RenderContext;
  readonly msm: MsmRecord;
}

/** {@link RenderInput} after stage 1: the caller's MSM is gone, its rescaled record is here. */
interface ClonedMsm {
  readonly ctx: RenderContext;
  readonly clone: MsmRecord;
}

/** {@link ClonedMsm} after stage 2. */
interface WithGlobalRender extends ClonedMsm {
  readonly global: GlobalRender;
}

/**
 * What the global scope hands the part scope, and the token that says it ran.
 *
 * The `timeSignatureMap` is the per-part fallback for parts that have none of their own. The
 * *other* thing the global scope leaves behind has no field here because it is not in the fold
 * at all: {@link distributeGlobalOrnamentation} writes `ornament.*` attributes onto the affected
 * parts' score notes, which the part passes consume. Requiring this record is what keeps a part
 * from being rendered before that has happened.
 */
interface GlobalRender {
  readonly timeSignatureMap: MsmMapRecord | null;
}

/**
 * Render `performance` into `msm`: a new record, `msm` augmented with millisecond timing,
 * velocities, articulation and ornamentation. `msm` is a value and stays as it was.
 *
 * ## The stage order is the algorithm
 *
 * Every pass maps the `.perf` / `milliseconds.*` values that the *previous* pass produced, so
 * reordering any two of them silently changes the output. meico runs exactly this order and so
 * must this. The three stages are folded over a state that is declared one interface per
 * boundary — {@link RenderInput} → {@link ClonedMsm} → {@link WithGlobalRender}:
 *
 * 1. {@link cloneForRender} — rescale to this performance's PPQ.
 * 2. {@link renderGlobal} — the MSM's global maps.
 * 3. {@link renderParts} — every MSM part, one at a time, via {@link renderPart}.
 *
 * Stages 2 and 3 are themselves folds of the same shape, over {@link CollectedMaps} and
 * {@link PartMaps}: collect the MSM maps, run the symbolic passes, cross into the millisecond
 * domain with the tempo pass, then run the millisecond passes. Each scope reads its maps into
 * tables of performed entries once, every pass maps tables to new tables, and the scope writes
 * them back into the record once, at its end ({@link renderGlobal}, {@link writePart}). What
 * changes the record in between is named where it happens: the voices stage appends the maps it
 * makes, the global ornaments are distributed onto the parts' scores, and a part's own
 * ornaments run their first pass on its score ({@link renderPartOrnamentation}).
 *
 * Each scope reads the MPM maps it renders under once, when it starts: the global scope the
 * global maps, a part its own maps and, for each kind it has none of, the global one.
 *
 * ## Which edges are mechanised, and which are only written down
 *
 * Enforced by the compiler: everything in {@link RenderInput}'s comment (PPQ first, global
 * before parts, dynamics before accentuation) and everything in {@link Phase}'s (articulation's
 * symbolic half before rubato, rubato before tempo, every millisecond pass after tempo,
 * articulation's and ornamentation's millisecond halves after their symbolic ones).
 *
 * Written down only, and pinned by `Performance.test.ts`'s "stage order" block:
 *
 * - *asynchrony before timing imprecision*, in both millisecond stages. Not a commuting pair,
 *   although two additive millisecond shifts look like one: an imprecision draw is indexed on
 *   the note's millisecond date, so shifting first changes which value is drawn.
 * - *the four imprecision maps last, in the order timing, dynamics, toneduration, tuning* —
 *   an RNG draw order, and therefore byte-visible (RULE F7's seeds are derived from the
 *   ordinal these calls advance).
 * - *`channelVolumeMap` and `positionMap` stay out of `collected.tables`*, so that neither the
 *   rubato loop nor the tempo loop reaches them; they get their own tempo+asynchrony
 *   treatment in {@link renderPartMilliseconds}, which is what keeps rubato's wobble out of
 *   the dynamics and position curves.
 * - *parts are rendered in document order* — they are independent of each other except
 *   through `ctx` (below), and that is enough to make the order byte-visible.
 * - *articulation's millisecond half before ornamentation's*, on the score. The two are
 *   additive shifts of the same two attributes and commute as things stand. They would stop
 *   commuting for an ornament that sets an absolute `ornament.milliseconds.duration`, which
 *   measures from a `milliseconds.date` that articulation would already have moved — and no
 *   fixture has one.
 * - *rubato and tempo interleave per map* in {@link renderGlobalTiming}, which is a shape
 *   preserved rather than an edge enforced; the reason is with that function.
 *
 * ## The one cross-part cell
 *
 * `ctx.streamOrdinal` is the only sequential state in the renderer that spans parts. It has
 * one consumer, the imprecision pass: `renderImprecision` reads and increments it before any
 * early return, and `skipImprecision` does for a missing map, so it counts *calls* rather than
 * distributions, and feeds `deriveSeed(seed, ordinal, impIndex)`. Seeded imprecision output
 * therefore depends on the global order of imprecision calls across all parts, which is why
 * the part loop's order is an ordering edge like any other. It is passed as an explicit
 * argument to every stage that can advance it and is otherwise inert.
 *
 * Preconditions: `performance` has a non-empty `@name` (`renderedPerformancesOf`).
 * Postconditions: the result is a new record; `msm` and `performance` are as they were. The
 * diagnostics go to `options.onDiagnostic`: each instruction's readings where its pass reads it,
 * and each style's definitions the first time a map of the render looks the style up.
 * O(notes × instructions at their dates + entries of every map), plus the passes' own costs.
 */
export function perform(
  performance: PerformanceRecord,
  msm: MsmRecord,
  options?: RenderOptions,
): MsmRecord {
  // One context per call, local to it, passed by reference down the render chain. It is
  // never stored anywhere that outlives this function (RULE I1, boundary 6).
  const ctx = renderContext(options);
  const read: Performance = {
    name: performance.name ?? '',
    ppq: pulsesPerQuarterOf(performance),
    global: globalEnvironmentOf(performance),
    parts: filterMap(partEnvironmentsOf(performance), (environment) =>
      environment.part !== null && isRenderablePart(environment.part)
        ? { environment, part: environment.part, identity: partIdentityOf(environment.part) }
        : null,
    ),
    definitions: new StyleDefinitions(),
  };

  return pipe(
    { ctx, msm },
    (state) => cloneForRender(state, read),
    (state) => renderGlobal(state, read),
    (state) => renderParts(state, read),
  );
}

/** The scope a map of `environment` resolves its styles in. */
function scopeOf(environment: EnvironmentView, performance: Performance): RenderScope {
  return { environment, global: performance.global, definitions: performance.definitions };
}

/**
 * The map of kind `kind` in effect for a part: its own where it has one, the global one
 * otherwise, each with the scope it resolves its styles in. Null where neither has one.
 */
function mapInEffect(
  kind: string,
  part: EnvironmentView | null,
  performance: Performance,
): { readonly map: MapRecord; readonly scope: RenderScope; readonly own: boolean } | null {
  const own = part?.maps.get(kind);
  if (part !== null && own !== undefined)
    return { map: own, scope: scopeOf(part, performance), own: true };
  const global = performance.global.maps.get(kind);
  return global === undefined
    ? null
    : { map: global, scope: scopeOf(performance.global, performance), own: false };
}

/**
 * The global maps the MSM's global maps are rendered under, each read once. O(entries of the
 * maps read), plus the style lookups.
 */
function readGlobalInstructions(performance: Performance, ctx: RenderContext): GlobalInstructions {
  const inEffect = (kind: string) => mapInEffect(kind, null, performance);
  const rubato = inEffect(RUBATO_MAP);
  const tempo = inEffect(TEMPO_MAP);
  const asynchrony = inEffect(ASYNCHRONY_MAP);
  const imprecisionTiming = inEffect(IMPRECISION_MAP_TIMING);
  return {
    rubato: rubato && readRubatoInstructions(rubato.map, rubato.scope, ctx.report),
    tempo: tempo && readTempoInstructions(tempo.map, tempo.scope),
    asynchrony: asynchrony && readAsynchronySpans(asynchrony.map),
    imprecisionTiming: imprecisionTiming && readImprecisionInstructions(imprecisionTiming.map),
  };
}

/**
 * The maps in effect for `part`, a part with no MPM counterpart taking every global map, each
 * read once. The reads keep meico's per-part order, which puts the imprecision maps last.
 * O(entries of the maps read), plus the style lookups.
 */
function readPartInstructions(
  part: EnvironmentView | null,
  performance: Performance,
  ctx: RenderContext,
): PartInstructions {
  const inEffect = (kind: string) => mapInEffect(kind, part, performance);
  const imprecision = (kind: string): ImprecisionInstructions | null => {
    const found = inEffect(kind);
    return found && readImprecisionInstructions(found.map);
  };
  const rubato = inEffect(RUBATO_MAP);
  const tempo = inEffect(TEMPO_MAP);
  const asynchrony = inEffect(ASYNCHRONY_MAP);
  const dynamics = inEffect(DYNAMICS_MAP);
  const movement = inEffect(MOVEMENT_MAP);
  const accentuation = inEffect(METRICAL_ACCENTUATION_MAP);
  const ornamentation = inEffect(ORNAMENTATION_MAP);
  const articulation = inEffect(ARTICULATION_MAP);
  return {
    rubato: rubato && readRubatoInstructions(rubato.map, rubato.scope, ctx.report),
    tempo: tempo && readTempoInstructions(tempo.map, tempo.scope),
    asynchrony: asynchrony && readAsynchronySpans(asynchrony.map),
    dynamics: dynamics && readDynamicsInstructions(dynamics.map, dynamics.scope),
    movement: movement && readMovementInstructions(movement.map),
    metricalAccentuation:
      accentuation &&
      readAccentuationInstructions(accentuation.map, accentuation.scope, ctx.report),
    ornamentation: ornamentation && {
      ornaments: readOrnamentationInstructions(ornamentation.map, ornamentation.scope, ctx.report),
      own: ornamentation.own,
    },
    articulation:
      articulation &&
      readArticulationInstructions(articulation.map, articulation.scope, ctx.report),
    imprecisionTiming: imprecision(IMPRECISION_MAP_TIMING),
    imprecisionDynamics: imprecision(IMPRECISION_MAP_DYNAMICS),
    imprecisionToneduration: imprecision(IMPRECISION_MAP_TONEDURATION),
    imprecisionTuning: imprecision(IMPRECISION_MAP_TUNING),
  };
}

/**
 * The maps named in `mapNames` that `msmDated` has, the first of each name, each read into a
 * seeded table, in that order — the order rubato and tempo walk them.
 */
function collectMaps(msmDated: MsmDatedRecord | null, mapNames: readonly string[]): CollectedMaps {
  const tables: MapTable[] = [];
  let pedal: number | null = null;
  let timeSignatureMap: MsmMapRecord | null = null;
  for (const name of mapNames) {
    const index = mapIndex(msmDated, name);
    const map = index === null ? undefined : msmDated?.maps[index];
    if (map === undefined) continue;
    if (name === 'pedalMap') pedal = tables.length;
    if (name === 'timeSignatureMap') timeSignatureMap = map;
    tables.push(tableOf(map, index, true));
  }
  return { tables, pedal, timeSignatureMap };
}

/**
 * `dated` with each map a table of `tables` was read from replaced by the map the table is
 * written back as (`writtenMap`), and `made` appended: the scope's write-back, once. O(entries).
 */
function writeTables(
  dated: MsmDatedRecord,
  tables: readonly MapTable[],
  made: readonly MsmMapRecord[] = [],
): MsmDatedRecord {
  const written = new Map(filterMap(tables, (t) => (t.index === null ? null : [t.index, t])));
  return {
    ...dated,
    maps: [
      ...dated.maps.map((map, i) => {
        const table = written.get(i);
        return table === undefined ? map : writtenMap(table);
      }),
      ...made,
    ],
  };
}

/** `collected` with the table at `index` mapped by `f`; every other table as it is. */
function withTable<C extends CollectedMaps>(
  collected: C,
  index: number,
  f: (notes: PerformedNotes) => PerformedNotes,
): C {
  const tables = collected.tables.map((table, i) =>
    i === index ? { ...table, notes: f(table.notes) } : table,
  );
  return { ...collected, tables };
}

/**
 * `collected` with the pedal map's table perturbed by `imprecision`. A scope without a pedal
 * map still takes the random stream ordinal the pass would have ({@link skipImprecision}).
 */
function imprecisePedal<C extends CollectedMaps>(
  collected: C,
  imprecision: ImprecisionInstructions,
  ctx: RenderContext,
): C {
  const { pedal } = collected;
  if (pedal === null) {
    skipImprecision(ctx);
    return collected;
  }
  return withTable(collected, pedal, (notes) => renderImprecision(notes, imprecision, true, ctx));
}

/**
 * Stage 1. The record every later stage renders, rescaled: `convertPulsesPerQuarter` rewrites
 * every symbolic `date`, `date.end` and `duration` to this performance's resolution, and
 * everything downstream assumes that has already happened.
 *
 * The returned state is built field by field rather than spread from the input, which is what
 * drops `msm`: past this line the caller's record is unreachable from the fold.
 */
function cloneForRender(state: RenderInput, performance: Performance): ClonedMsm {
  return { ctx: state.ctx, clone: convertPulsesPerQuarter(state.msm, performance.ppq) };
}

/**
 * Stage 2. The MSM's *global* maps, as a fold of three stages over {@link CollectedMaps}: they
 * get their `.perf` values, global ornamentation is distributed to the parts it affects,
 * rubato and tempo turn symbolic dates into milliseconds, and asynchrony and timing imprecision
 * then shift them.
 *
 * The projection at the end is what stage 3 requires: see {@link GlobalRender}.
 */
function renderGlobal(state: ClonedMsm, performance: Performance): WithGlobalRender {
  const { ctx } = state;
  const mpm = readGlobalInstructions(performance, ctx);
  const globalDated = state.clone.global?.dated ?? null;
  const collected = collectGlobalMaps(globalDated);
  const clone = distributeGlobalOrnamentation(state.clone, performance, ctx);
  const rendered = pipe(
    collected,
    (c) => renderGlobalTiming(c, mpm, performance, ctx),
    (c) => renderGlobalMilliseconds(c, mpm, ctx),
  );
  // The scope's write-back, once, before any part reads the global time signatures.
  const global =
    clone.global === null || globalDated === null
      ? clone.global
      : { ...clone.global, dated: writeTables(globalDated, rendered.tables) };
  return {
    ctx,
    clone: { ...clone, global },
    global: { timeSignatureMap: rendered.timeSignatureMap },
  };
}

/**
 * The MSM's global maps, each read into a seeded table, in collection order — the order the
 * rubato and tempo passes walk them in.
 */
function collectGlobalMaps(globalDated: MsmDatedRecord | null): At<CollectedMaps, 'symbolic'> {
  // Entering the first phase: every table has just seeded `date.perf` from `date`, so the
  // performed dates are exactly the symbolic ones.
  return collectMaps(globalDated, GLOBAL_MAPS) as At<CollectedMaps, 'symbolic'>;
}

/**
 * Global ornamentation: pass one of the global ornamentation map over the scores of every MSM
 * part it reaches ({@link affectedByGlobalMap}), together, so that one ornament may name notes in
 * several parts ({@link ornamentScores}). It adds modifier values to the affected parts' notes,
 * and the notes a v3 ornament generates; those become performance values in the per-part
 * processing further down. `msm` with those scores replaced; `msm` itself where there is no
 * global ornamentation map or no score it reaches.
 */
function distributeGlobalOrnamentation(
  msm: MsmRecord,
  performance: Performance,
  ctx: RenderContext,
): MsmRecord {
  const found = mapInEffect(ORNAMENTATION_MAP, null, performance);
  if (found === null) return msm;
  const affected = new Set(affectedByGlobalMap(msm, ORNAMENTATION_MAP, performance));
  const scores = filterMap(msm.parts, (part, index) => {
    if (!affected.has(index)) return null;
    const score = mapIndex(part.dated, 'score');
    return score === null || part.dated === null
      ? null
      : { part: index, score, map: inIndexOrder(part.dated.maps[score] as MsmMapRecord) };
  });
  if (scores.length === 0) return msm;
  const ornamented = ornamentScores(
    readOrnamentationInstructions(found.map, found.scope, ctx.report),
    msm,
    scores.map(({ part, map }) => ({ part, map })),
    ctx,
  );
  const byPart = new Map(scores.map((score, i) => [score.part, { ...score, i }] as const));
  return {
    ...msm,
    parts: msm.parts.map((part, index) => {
      const score = byPart.get(index);
      if (score === undefined || part.dated === null) return part;
      const map = ornamented[score.i] as MsmMapRecord;
      const maps = part.dated.maps.map((m, i) => (i === score.score ? map : m));
      return { ...part, dated: { ...part.dated, maps } };
    }),
  };
}

/** A part's score, by the index of the part in the MSM, and the map as it stands. */
interface PartScore {
  readonly part: number;
  readonly map: MsmMapRecord;
}

/**
 * Pass one of `ornaments` over `scores`, each the score of a part of `msm`, run on elements
 * built from them (`entryElement`) and read back (`readMsmEntry`): an entry read back keeps its
 * ref and its children, and a note an ornament generates is a new entry. Each score's element
 * stands in its part's `<dated>` beside the part's first `keySignatureMap`, and the MSM's global
 * one in `<global><dated>`, as the v3 instantiation looks the key up (`readKeyFifths`).
 * Postcondition: per score, its map with the ornaments applied, in its order. O(notes of the
 * scores + the key signature maps), plus `applyOrnaments`.
 */
function ornamentScores(
  ornaments: readonly OrnamentEntry[],
  msm: MsmRecord,
  scores: readonly PartScore[],
  ctx: RenderContext,
): MsmMapRecord[] {
  // [knowledge] The first pass runs on elements: it finds the notes it targets as elements, and
  // a v3 ornament clones its principal's element into the notes it generates. An element is
  // built from the record alone, so a generated note inherits the fields of its principal and
  // nothing the record does not model (PARITY.md §14).
  const root = new Element('msm');
  const dated = (parent: Element, name: string): Element => {
    const scope = new Element(name);
    const inner = new Element('dated');
    scope.appendChild(inner);
    parent.appendChild(scope);
    return inner;
  };
  const keysInto = (into: Element, from: MsmDatedRecord | null): void => {
    const index = mapIndex(from, 'keySignatureMap');
    const keys = index === null ? undefined : from?.maps[index];
    if (keys !== undefined) into.appendChild(builtMap(inIndexOrder(keys)).element);
  };
  keysInto(dated(root, 'global'), msm.global?.dated ?? null);
  const built = scores.map(({ part, map }) => {
    const into = dated(root, 'part');
    keysInto(into, msm.parts[part]?.dated ?? null);
    const one = builtMap(map);
    into.appendChild(one.element);
    return one;
  });
  applyOrnaments(
    ornaments,
    filterMap(built, ({ element }) => {
      const wrapped = GenericMap.createGenericMap(element);
      return isOk(wrapped) ? wrapped.value : null;
    }),
    ctx.options.expandOrnaments ?? DEFAULT_EXPAND_ORNAMENTS,
    ctx.report,
  );
  return built.map(({ map, element, entries }) => ({
    ...map,
    entries: element
      .getChildElements()
      .toArray()
      .map((e) => {
        const read = readMsmEntry(e);
        const was = entries.get(e);
        return was === undefined ? read : { ...read, ref: was.ref, children: was.children };
      }),
  }));
}

/** `map` as a new element, and the entry each of its child elements was built from. */
function builtMap(map: MsmMapRecord): {
  readonly map: MsmMapRecord;
  readonly element: Element;
  readonly entries: ReadonlyMap<Element, MsmEntryRecord>;
} {
  const element = new Element(map.localName);
  const entries = new Map<Element, MsmEntryRecord>();
  for (const entry of map.entries) {
    const child = entryElement(entry);
    entries.set(child, entry);
    element.appendChild(child);
  }
  return { map, element, entries };
}

/**
 * The global symbolic → millisecond crossing. Rubato and tempo are interleaved in one pass
 * over the collected maps, exactly as the reference has them: rubato shifts a map's symbolic
 * dates and tempo immediately converts that map.
 *
 * The interleave is a shape preserved, not a dependency. Each pass maps only the table it is
 * handed and keeps no state between calls, and the maps collected here are disjoint, so
 * splitting the loop in two would be equivalent but for the order of the tempo map's
 * diagnostics, which it reports once per map. It stays interleaved because this is a
 * parity-frozen path and the reference's shape is the shape.
 *
 * The interleaving is why this stage's signature skips a phase: each map passes through
 * `displaced` alone inside the loop body, so the state as a whole goes from `symbolic`
 * straight to `milliseconds`. The part scope, where the two passes run over different map
 * sets, does rest in `displaced` — {@link renderPartRubato} to {@link renderPartTiming}.
 */
function renderGlobalTiming(
  collected: At<CollectedMaps, 'symbolic'>,
  mpm: GlobalInstructions,
  performance: Performance,
  ctx: RenderContext,
): At<CollectedMaps, 'milliseconds'> {
  const { rubato } = mpm;
  const tables = collected.tables.map((table) => {
    const displaced = rubato === null ? table.notes : renderRubato(table.notes, rubato);
    return { ...table, notes: renderTempo(displaced, performance.ppq, mpm.tempo, ctx.report) };
  });
  return { ...collected, tables } as CollectedMaps as At<CollectedMaps, 'milliseconds'>;
}

/** The global millisecond-domain passes: both act on the pedal map, in this order. */
function renderGlobalMilliseconds(
  collected: At<CollectedMaps, 'milliseconds'>,
  mpm: GlobalInstructions,
  ctx: RenderContext,
): At<CollectedMaps, 'milliseconds'> {
  const { asynchrony, imprecisionTiming } = mpm;
  const { pedal } = collected;
  const shifted =
    asynchrony === null || pedal === null
      ? collected
      : withTable(collected, pedal, (notes) => renderAsynchrony(notes, asynchrony));
  return imprecisionTiming === null ? shifted : imprecisePedal(shifted, imprecisionTiming, ctx);
}

/**
 * Stage 3. Every MSM part in document order. A part with no MPM counterpart is still
 * performed — it just falls back to the global maps throughout — but a part with no
 * `<dated>` is skipped entirely, since there is nothing to render into.
 */
function renderParts(state: WithGlobalRender, performance: Performance): MsmRecord {
  const parts = state.clone.parts.map((msmPart) => {
    const mpmPart = correspondingPart(
      msmPartIdentity(msmPart),
      performance.parts,
      (part) => part.identity,
    );
    if (mpmPart === null)
      state.ctx.report(
        `No MPM part found that corresponds to MSM part ${writtenText(INTEGER_CODEC, msmPart.number) ?? ''} "${msmPart.name ?? ''}"`,
      );
    const { dated } = msmPart;
    if (dated === null) return msmPart;
    return {
      ...msmPart,
      dated: renderPart(dated, mpmPart?.environment ?? null, state, performance),
    };
  });
  return { ...state.clone, parts };
}

/**
 * One part. {@link collectPartMaps} reads the score and the part's other maps into tables of
 * performed entries, once; every stage maps those tables to new tables as pure functions, each
 * map's where the reference renders it; and {@link writePart} writes them back into the part's
 * `<dated>`, once. A part's own ornaments run their first pass on elements built from the score
 * as its table holds it, read back into the table after ({@link renderPartOrnamentation}).
 *
 * Postcondition: `dated` as performed, a new record.
 */
function renderPart(
  dated: MsmDatedRecord,
  mpmPart: EnvironmentView | null,
  state: WithGlobalRender,
  performance: Performance,
): MsmDatedRecord {
  const { ctx, global } = state;
  const mpm = readPartInstructions(mpmPart, performance, ctx);
  const { ppq } = performance;
  return pipe(
    renderPartLoudness(dated, mpm, global, ppq, ctx),
    (part) => renderPartArticulation(part, mpm, ctx),
    (part) => renderPartRubato(part, mpm),
    (part) => renderPartOrnamentation(part, mpm, state.clone, ctx),
    (part) => renderPartTiming(part, mpm, ppq, ctx),
    (part) => renderPartMilliseconds(part, mpm, ppq, ctx),
    (part) => writePart(part, dated),
  );
}

/**
 * Collect the part's MSM maps and read the score into a table, then give the notes their
 * loudness: dynamics, metrical accentuation, then a global map's figures.
 */
function renderPartLoudness(
  dated: MsmDatedRecord,
  mpm: PartInstructions,
  global: GlobalRender,
  ppq: number,
  ctx: RenderContext,
): At<VoicedPartTable, 'symbolic'> {
  return pipe(
    collectPartMaps(dated),
    (part) => renderPartVoices(part, mpm, ctx),
    (part) => renderPartAccentuation(part, mpm, global, ppq),
    // a global map's figures last, once both passes their loudness is read from have run
    (part) => renderGlobalFigureLoudness(part, mpm, global, ppq, ctx),
  );
}

/**
 * The part's score and its other MSM maps, each read into a seeded table ({@link collectMaps}).
 * The score's table is the part's `notes`; the rest are walked after it, in collection order.
 */
function collectPartMaps(dated: MsmDatedRecord): At<PartTable, 'symbolic'> {
  const index = mapIndex(dated, 'score');
  const map = index === null ? undefined : dated.maps[index];
  const score = index === null || map === undefined ? null : { index, map: inIndexOrder(map) };
  const others = collectMaps(dated, PART_MAPS);
  // Entering the first phase, as in {@link collectGlobalMaps}: the tables have just seeded each
  // row's `date.perf` from its `date`, so nothing has displaced a performance date yet.
  return {
    collected: { ...others, score },
    notes: score === null ? [] : tableOf(score.map, score.index, true).notes,
  } as PartTable as At<PartTable, 'symbolic'>;
}

/**
 * The part's two *voices*: the sub-note control curves, which are the only passes that make a
 * new map rather than annotating one. Dynamics yields the `channelVolumeMap`, movement the
 * `positionMap`, and each is appended to the part's `<dated>` and read into a seeded table like a
 * collected map. The notes get their velocities from the dynamics, or with no dynamicsMap
 * anywhere the default velocity, in the table.
 *
 * This is the stage that widens {@link PartTable} into {@link VoicedPartTable}, and that
 * widening carries an ordering edge on its own: see {@link RenderInput}.
 *
 * Neither new map is added to `collected.tables`, deliberately, so that neither the rubato loop
 * of {@link renderPartRubato} nor the tempo loop of {@link renderPartTiming} reaches them;
 * {@link renderPartMilliseconds} gives them their own treatment.
 *
 * Generic in the phase because it is indifferent to it: both passes read the *symbolic* date —
 * a row's `date`, the score's key, which no render pass ever writes — and neither reads a
 * performance date. What places it first is that meico places it first, not anything rubato
 * could disturb.
 */
function renderPartVoices<P extends Phase>(
  state: At<PartTable, P>,
  mpm: PartInstructions,
  ctx: RenderContext,
): At<VoicedPartTable, P> {
  // A part without a score renders no dynamics and reports nothing about them.
  const { notes, channelVolumeMap } =
    mpm.dynamics === null
      ? { notes: defaultVelocities(state.notes), channelVolumeMap: null }
      : state.collected.score === null
        ? { notes: state.notes, channelVolumeMap: null }
        : renderDynamics(state.notes, mpm.dynamics, ctx.report);
  const positionMap = mpm.movement === null ? null : renderPositionMap(mpm.movement, ctx);
  // a made map is read into a seeded table, like a collected one
  const made = (map: MsmMapRecord | null): MapTable | null =>
    map === null ? null : tableOf(map, null, true);
  return {
    ...state,
    notes,
    channelVolume: made(channelVolumeMap),
    position: made(positionMap),
  };
}

/**
 * Metrical accentuation: the beat position of every note, turned into a velocity offset. The
 * part's own `timeSignatureMap` if it brought one, the global one otherwise — which is the
 * one thing this stage needs from {@link GlobalRender}.
 *
 * Generic in the phase, because this stage and rubato commute: the beat is measured from a
 * row's symbolic `date`, which rubato does not touch (rubato rewrites `date.perf` and
 * `date.end.perf`). It reads and writes `velocity`; rubato reads and writes neither. A negative
 * control that ran this stage *after* rubato left the suite green and every byte of all twenty
 * traced render scenarios unchanged. The real edge is the one above it — dynamics must have
 * run — and {@link VoicedPartTable} enforces that one.
 */
function renderPartAccentuation<P extends Phase>(
  state: At<VoicedPartTable, P>,
  mpm: PartInstructions,
  global: GlobalRender,
  ppq: number,
): At<VoicedPartTable, P> {
  if (mpm.metricalAccentuation === null) return state;
  return {
    ...state,
    notes: renderAccentuation(
      state.notes,
      mpm.metricalAccentuation,
      timeSignaturesFor(state, global),
      ppq,
    ),
  };
}

/** The time signatures accentuation counts beats against: the part's, else the global ones. */
function timeSignaturesFor(state: PartTable, global: GlobalRender): readonly TimeSignature[] {
  const { timeSignatureMap } = state.collected;
  return timeSignaturesOf(timeSignatureMap !== null ? timeSignatureMap : global.timeSignatureMap);
}

/**
 * The notes of a figure a *global* ornament generated, as loud as its principal would have
 * been.
 *
 * A part's own ornaments are instantiated after the dynamics and accentuation passes, so the
 * notes they generate inherit the principal's `velocity` (`ornamentInstantiation.ts`,
 * `NOT_INHERITED`). A global map's are instantiated before either pass has run
 * ({@link distributeGlobalOrnamentation}), and both passes then read each generated note at its
 * own laid-out date: a grace note struck a beat early took the loudness the dynamics had there,
 * the middle of a crescendo that arrives at its principal, and a figure was louder or softer
 * than the same figure in a part's map. So the two passes run once more here, over a stand-in
 * for each generated note dated where its principal is (`ornament.anchor.date`), and what they
 * give the stand-in is the generated note's velocity ({@link figureVelocities}). A part's
 * figures are not in the score yet at this point, so only a global map's are touched; a score
 * without one is left alone.
 *
 * Generic in the phase for the reason {@link renderPartAccentuation} is: both passes read the
 * symbolic date and write `velocity`, nothing a phase is about.
 */
function renderGlobalFigureLoudness<P extends Phase>(
  state: At<VoicedPartTable, P>,
  mpm: PartInstructions,
  global: GlobalRender,
  ppq: number,
  ctx: RenderContext,
): At<VoicedPartTable, P> {
  // as `renderPartVoices` and `renderPartAccentuation` do it, the stand-ins in the notes' place
  const loudness = (standIns: PerformedNotes): PerformedNotes => {
    const voiced =
      mpm.dynamics === null
        ? defaultVelocities(standIns)
        : renderDynamics(standIns, mpm.dynamics, ctx.report).notes;
    return mpm.metricalAccentuation === null
      ? voiced
      : renderAccentuation(voiced, mpm.metricalAccentuation, timeSignaturesFor(state, global), ppq);
  };
  return { ...state, notes: figureVelocities(state.notes, loudness) };
}

/**
 * The part's write-back: `dated` with the score's table and every other map's written back
 * (`writtenMap`), and the maps the voices stage made appended, once, after every pass has run:
 * no stage can follow it.
 */
function writePart(
  state: At<VoicedPartTable, 'milliseconds'>,
  dated: MsmDatedRecord,
): MsmDatedRecord {
  const { score } = state.collected;
  const scoreTable: MapTable | null =
    score === null ? null : { index: score.index, map: score.map, notes: state.notes };
  const made = filterMap([state.channelVolume, state.position], (table) =>
    table === null ? null : writtenMap(table),
  );
  return writeTables(
    dated,
    scoreTable === null ? state.collected.tables : [scoreTable, ...state.collected.tables],
    made,
  );
}

/**
 * Articulation, first half: everything that can be expressed in the symbolic domain. It
 * shifts `date.perf`, scales `duration.perf` and changes `velocity`, and parks the
 * millisecond-domain modifiers on the notes as `articulation.*Ms` attributes for
 * {@link renderPartMilliseconds} to consume once milliseconds exist. A part without a score is
 * not articulated and reports nothing.
 *
 * Unlike the loudness stages before it, this one is pinned to the `symbolic` phase, in both
 * directions. It must not sink below rubato: rubato's transformation of `date.perf` is
 * non-linear in the date, so articulating before and after it give different numbers. And its
 * millisecond half must not rise above the tempo pass — the same constraint one phase later.
 * Both are compile errors.
 */
function renderPartArticulation(
  state: At<VoicedPartTable, 'symbolic'>,
  mpm: PartInstructions,
  ctx: RenderContext,
): At<VoicedPartTable, 'symbolic'> {
  if (mpm.articulation === null || state.collected.score === null) return state;
  // [knowledge] meico re-sorts the score when an onset moved. The sort keys on `@date`, which no
  // pass writes, and the score was indexed in date order by `collectPartMaps`, so it moves no
  // entry and no child: the table keeps the score's order and drops the flag.
  return { ...state, notes: renderArticulation(state.notes, mpm.articulation, ctx.report).notes };
}

/**
 * Rubato, over every map collected for timing processing — the stage that displaces the
 * performed dates, and the reason the `symbolic` phase ends here. Rubato keeps no state from one
 * table to the next, so the maps' order does not matter.
 */
function renderPartRubato(
  state: At<VoicedPartTable, 'symbolic'>,
  mpm: PartInstructions,
): At<VoicedPartTable, 'displaced'> {
  const { rubato } = mpm;
  if (rubato === null) return state as VoicedPartTable as At<VoicedPartTable, 'displaced'>;
  const notes = renderRubato(state.notes, rubato);
  const tables = state.collected.tables.map((t) => ({
    ...t,
    notes: renderRubato(t.notes, rubato),
  }));
  return { ...state, notes, collected: { ...state.collected, tables } } as VoicedPartTable as At<
    VoicedPartTable,
    'displaced'
  >;
}

/**
 * Ornamentation, still in the symbolic domain: the part's own ornaments write their `ornament.*`
 * markers (`applyOrnaments`), and the tick-domain markers are folded into the table
 * ({@link ornamentNotes}); {@link ornamentMilliseconds} folds the millisecond ones in once the
 * tempo pass has run — the same two-half arrangement articulation has. A part without a score is
 * not ornamented.
 *
 * Placed after rubato because meico places it there, and it is not indifferent to that: the
 * v3 ornament instantiation reads and writes `date.perf`, which rubato has just moved.
 */
function renderPartOrnamentation(
  state: At<VoicedPartTable, 'displaced'>,
  mpm: PartInstructions,
  msm: MsmRecord,
  ctx: RenderContext,
): At<VoicedPartTable, 'displaced'> {
  const { ornamentation } = mpm;
  const { score } = state.collected;
  if (ornamentation === null || score === null) return state;
  if (!ornamentation.own) return { ...state, notes: ornamentNotes(state.notes) };
  // The score as its table holds it, ornamented, and read back into the table: generated notes
  // and markers included.
  const part = msm.parts.findIndex((p) => p.dated?.maps[score.index] !== undefined);
  const [ornamented] = ornamentScores(
    ornamentation.ornaments,
    msm,
    [{ part, map: writtenMap({ index: score.index, map: score.map, notes: state.notes }) }],
    ctx,
  );
  // Sound: one score in, one out.
  const map = ornamented as MsmMapRecord;
  const table = tableOf(map, score.index, false);
  return {
    ...state,
    collected: { ...state.collected, score: { index: score.index, map } },
    notes: ornamentNotes(table.notes),
  };
}

/**
 * The part's symbolic → millisecond crossing: where symbolic time finally becomes
 * `milliseconds.date` / `milliseconds.date.end`. Everything after this point works in
 * milliseconds, which is what the phase in the return type states.
 */
function renderPartTiming(
  state: At<VoicedPartTable, 'displaced'>,
  mpm: PartInstructions,
  ppq: number,
  ctx: RenderContext,
): At<VoicedPartTable, 'milliseconds'> {
  // The score first, then the other maps in collection order: each reports the tempo map's
  // diagnostics, in this order.
  const timed = (table: PerformedNotes): PerformedNotes =>
    renderTempo(table, ppq, mpm.tempo, ctx.report);
  const notes = timed(state.notes);
  const tables = state.collected.tables.map((t) => ({ ...t, notes: timed(t.notes) }));
  return { ...state, notes, collected: { ...state.collected, tables } } as VoicedPartTable as At<
    VoicedPartTable,
    'milliseconds'
  >;
}

/**
 * The part's millisecond-domain passes. Every one of them reads `milliseconds.date`, so
 * none may run before {@link renderPartTiming} — hence the phase in the parameter type.
 *
 * - *pedal, channelVolume and position maps* get their own tempo/asynchrony treatment. The last
 *   two deliberately skip rubato, which would put its high-frequency wobble into the dynamics
 *   and position curves.
 * - *score*, in the table: asynchrony, then articulation's millisecond modifiers, then
 *   ornamentation's ({@link ornamentMilliseconds}) — the deferred halves, in that order — and
 *   finally the four imprecision maps.
 *
 * A part with no `<score>` still gets its pedal/volume/position maps rendered; only the
 * score block is skipped, and its imprecision maps take no stream ordinal.
 */
function renderPartMilliseconds(
  state: At<VoicedPartTable, 'milliseconds'>,
  mpm: PartInstructions,
  ppq: number,
  ctx: RenderContext,
): At<VoicedPartTable, 'milliseconds'> {
  const { asynchrony, imprecisionTiming } = mpm;
  const shift = (notes: PerformedNotes): PerformedNotes =>
    asynchrony === null ? notes : renderAsynchrony(notes, asynchrony);
  const { pedal } = state.collected;
  const shifted = pedal === null ? state.collected : withTable(state.collected, pedal, shift);
  const collected =
    imprecisionTiming === null ? shifted : imprecisePedal(shifted, imprecisionTiming, ctx);

  // the voices' own tempo and asynchrony, and no rubato
  const voice = (table: MapTable | null): MapTable | null =>
    table === null
      ? null
      : { ...table, notes: shift(renderTempo(table.notes, ppq, mpm.tempo, ctx.report)) };
  const channelVolume = voice(state.channelVolume);
  const position = voice(state.position);

  const voiced = { ...state, collected, channelVolume, position };
  if (state.collected.score === null) return voiced;
  let { notes } = state;
  notes = shift(notes);
  if (mpm.articulation !== null) notes = articulateMilliseconds(notes);
  if (mpm.ornamentation !== null) notes = ornamentMilliseconds(notes);

  const imprecise = (instructions: ImprecisionInstructions | null): void => {
    if (instructions !== null) notes = renderImprecision(notes, instructions, true, ctx);
  };
  imprecise(mpm.imprecisionTiming);
  imprecise(mpm.imprecisionDynamics);
  imprecise(mpm.imprecisionToneduration);
  imprecise(mpm.imprecisionTuning);
  return { ...voiced, notes };
}

/**
 * The indexes of the MSM parts a *global* map of `mapType` reaches: all of them, minus those
 * whose MPM part declares its own map of that type (a local map shadows the global one), each
 * looked up as `Msm.getPart` finds an MPM part's MSM part ({@link msmPartOf}).
 * O(MPM parts × MSM parts).
 */
function affectedByGlobalMap(
  msm: MsmRecord,
  mapType: string,
  performance: Performance,
): readonly number[] {
  const shadowed = new Set(
    filterMap(performance.parts, ({ environment, part, identity }) => {
      if (!environment.maps.has(mapType)) return null;
      const { midiChannel, midiPort } = midiPlacementOf(part);
      return msmPartOf(msm.parts, identity.number, identity.name, midiChannel, midiPort);
    }),
  );
  return filterMap(msm.parts, (_, index) => (shadowed.has(index) ? null : index));
}

/**
 * The index of the MSM part `Msm.getPart` finds for an MPM part: the first whose `@number` is
 * `number`, else the first whose `@name` is `name`, else the first on MIDI port `midiPort` and
 * channel `midiChannel`, each by `parseInt`; null where none is. O(parts).
 */
function msmPartOf(
  parts: readonly MsmPartRecord[],
  number: number,
  name: string,
  midiChannel: number,
  midiPort: number,
): number | null {
  const first = (found: (part: MsmPartRecord) => boolean): number | null => {
    const index = parts.findIndex(found);
    return index < 0 ? null : index;
  };
  return (
    first((part) => part.number !== null && parsedInteger(part.number) === number) ??
    first((part) => part.name !== null && part.name === name) ??
    first(
      (part) =>
        part.midiPort !== null &&
        parsedInteger(part.midiPort) === midiPort &&
        part.midiChannel !== null &&
        parsedInteger(part.midiChannel) === midiChannel,
    )
  );
}
