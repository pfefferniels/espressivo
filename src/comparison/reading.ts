/**
 * The read stage: one prepared document's maps read into the curves, atoms and laws the eleven
 * dimensions compare, at one tick scale.
 *
 * A reading is a function of three things and nothing else: the prepared document
 * (`document.ts`), the factor that places its ticks on the common grid, and where the
 * accentuation grid comes from. Every pair that places a document at the same factor under the
 * same score therefore reads it identically, so a corpus reads each item once per distinct
 * factor and hands the same value to every pair (`corpus.ts`); a single pair reads each side
 * once (`compare.ts`). The partner document, the window and the JND vector enter only where a
 * reading is compared, never here.
 *
 * The per-dimension readers below are also what the edit path reads each intermediate state
 * with (`dimensions.ts`), so a dimension is read one way whether it is compared or edited.
 */
import { mapValues } from '../prelude/index.js';
import { readAccentuationSegments, type AccentuationCurve } from './accentuationCurve.js';
import type { BeatGrid } from './accentuationCurve.js';
import { readArticulationAtoms, type ArticulationAtoms } from './articulationAtoms.js';
import { readDefaultArticulation, type DefaultArticulationCurve } from './articulationDefault.js';
import { readAsynchronySegments, type AsynchronyCurve } from './asynchronyCurve.js';
import type { PreparedDocument } from './document.js';
import { readDynamicsSegments, type DynamicsCurve } from './dynamicsCurve.js';
import {
  IMPRECISION_DOMAINS,
  readImprecisionSpans,
  type ImprecisionDomain,
  type ImprecisionReading,
} from './imprecisionLaws.js';
import type { EntryResolution, OrderedMapView } from './mapView.js';
import { readOrnamentAtoms, type OrnamentAtoms } from './ornamentAtoms.js';
import type { ComparisonScope } from './parts.js';
import { readMovementSegments, type PedalCurve } from './pedalCurve.js';
import type { ComparisonDimension } from './registry.js';
import type { TimeSignatureSource } from './report.js';
import { readRubatoSegments, type RubatoCurve } from './rubatoCurve.js';
import { readTempoSegments, type TempoCurve } from './tempoCurve.js';

// ---------------------------------------------------------------------------
// Which map each dimension reads
// ---------------------------------------------------------------------------

const TEMPO_MAP = 'tempoMap';
const DYNAMICS_MAP = 'dynamicsMap';
const RUBATO_MAP = 'rubatoMap';
const ASYNCHRONY_MAP = 'asynchronyMap';
const ACCENTUATION_MAP = 'metricalAccentuationMap';
const MOVEMENT_MAP = 'movementMap';
const ARTICULATION_MAP = 'articulationMap';
const ORNAMENTATION_MAP = 'ornamentationMap';

/** The map container `dimension` reads, which is also the (part, map) scope of its edit script. */
export function containerOf(dimension: ComparisonDimension): string {
  switch (dimension) {
    case 'tempo':
      return TEMPO_MAP;
    case 'dynamics':
      return DYNAMICS_MAP;
    case 'rubato':
      return RUBATO_MAP;
    case 'asynchrony':
      return ASYNCHRONY_MAP;
    case 'accentuation':
      return ACCENTUATION_MAP;
    case 'pedal':
      return MOVEMENT_MAP;
    case 'articulation':
      return ARTICULATION_MAP;
    case 'ornamentation':
      return ORNAMENTATION_MAP;
    // Named rather than defaulted, as in `evaluateDimension`; `IMPRECISION_DOMAINS` is keyed by
    // exactly these three, so naming them here also makes that index total.
    case 'imprecisionTiming':
    case 'imprecisionDynamics':
    case 'imprecisionDuration':
      return IMPRECISION_DOMAINS[dimension];
  }
}

/**
 * Whether `scope`'s ornamentation map is the part's own rather than the global one it inherits —
 * the branch `readOrnamentationInstructions` takes on whether its map is a part's.
 */
export function ornamentationScopeOf(scope: ComparisonScope): 'part' | 'global' {
  return scope.scope === 'part' && scope.environment.maps.has(ORNAMENTATION_MAP)
    ? 'part'
    : 'global';
}

/** Where the accentuation reading's grid comes from: the score's, else the renderer's 4/4. */
export function timeSignatureSourceOf(beatGrid: BeatGrid | null): TimeSignatureSource {
  return beatGrid === null ? 'renderer-default' : beatGrid.source;
}

// ---------------------------------------------------------------------------
// The per-dimension readers, shared with the edit path
// ---------------------------------------------------------------------------

/** The articulation map's two components: the atoms and the `@defaultArticulation` steps. */
export interface ArticulationReading {
  readonly atoms: ArticulationAtoms;
  readonly steps: DefaultArticulationCurve;
}

/** The performed tempo curve of `view`, resolved against `resolution`. */
export function readTempo(view: OrderedMapView | null, resolution: EntryResolution): TempoCurve {
  return readTempoSegments(
    view,
    resolution.scaleFactor,
    resolution.environment,
    resolution.globalEnvironment,
  );
}

/** The performed dynamics curve of `view`, resolved against `resolution`. */
export function readDynamics(
  view: OrderedMapView | null,
  resolution: EntryResolution,
): DynamicsCurve {
  return readDynamicsSegments(
    view,
    resolution.scaleFactor,
    resolution.environment,
    resolution.globalEnvironment,
  );
}

/** The performed rubato curve of `view`, resolved against `resolution`. */
export function readRubato(view: OrderedMapView | null, resolution: EntryResolution): RubatoCurve {
  return readRubatoSegments(
    view,
    resolution.scaleFactor,
    resolution.environment,
    resolution.globalEnvironment,
  );
}

/** The performed asynchrony curve of `view` at `resolution`'s scale. */
export function readAsynchrony(
  view: OrderedMapView | null,
  resolution: EntryResolution,
): AsynchronyCurve {
  return readAsynchronySegments(view, resolution.scaleFactor);
}

/** The performed accentuation curve of `view`, stamped with the grid source it is sampled on. */
export function readAccentuation(
  view: OrderedMapView | null,
  resolution: EntryResolution,
  timeSignatureSource: TimeSignatureSource,
): AccentuationCurve {
  return readAccentuationSegments(
    view,
    resolution.scaleFactor,
    resolution.environment,
    resolution.globalEnvironment,
    timeSignatureSource,
  );
}

/** The performed pedal curve of the movement map `view` at `resolution`'s scale. */
export function readPedal(view: OrderedMapView | null, resolution: EntryResolution): PedalCurve {
  return readMovementSegments(view, resolution.scaleFactor);
}

/** Both articulation components of `view`, resolved against `resolution`. */
export function readArticulation(
  view: OrderedMapView | null,
  resolution: EntryResolution,
): ArticulationReading {
  return {
    atoms: readArticulationAtoms(
      view,
      resolution.scaleFactor,
      resolution.environment,
      resolution.globalEnvironment,
    ),
    steps: readDefaultArticulation(
      view,
      resolution.scaleFactor,
      resolution.environment,
      resolution.globalEnvironment,
    ),
  };
}

/** The performed ornament atoms of `view`, under the header branch `mapScope` selects. */
export function readOrnamentation(
  view: OrderedMapView | null,
  resolution: EntryResolution,
  mapScope: 'part' | 'global',
): OrnamentAtoms {
  return readOrnamentAtoms(
    view,
    resolution.scaleFactor,
    resolution.environment,
    resolution.globalEnvironment,
    mapScope,
  );
}

/** The imprecision spans of `view` in `domain`, at `resolution`'s scale. */
export function readImprecision(
  view: OrderedMapView | null,
  resolution: EntryResolution,
  domain: ImprecisionDomain,
): ImprecisionReading {
  return readImprecisionSpans(view, domain, resolution.scaleFactor);
}

// ---------------------------------------------------------------------------
// Scope and document readings
// ---------------------------------------------------------------------------

/** Every dimension's reading of one scope, on one tick scale. */
export interface ScopeReading {
  readonly tempo: TempoCurve;
  readonly rubato: RubatoCurve;
  readonly dynamics: DynamicsCurve;
  readonly accentuation: AccentuationCurve;
  readonly articulation: ArticulationReading;
  readonly ornamentation: OrnamentAtoms;
  readonly asynchrony: AsynchronyCurve;
  readonly pedal: PedalCurve;
  readonly imprecision: Readonly<Record<ImprecisionDomain, ImprecisionReading>>;
}

/**
 * Every map of `scope` read against `resolution`. O(Σ entries) per map beyond each reader's own
 * per-entry cost; reads the views `scope` already holds and no XML navigation.
 */
export function readScope(
  scope: ComparisonScope,
  resolution: EntryResolution,
  timeSignatureSource: TimeSignatureSource,
): ScopeReading {
  const view = (dimension: ComparisonDimension) => scope.views.get(containerOf(dimension)) ?? null;
  return {
    tempo: readTempo(view('tempo'), resolution),
    rubato: readRubato(view('rubato'), resolution),
    dynamics: readDynamics(view('dynamics'), resolution),
    accentuation: readAccentuation(view('accentuation'), resolution, timeSignatureSource),
    articulation: readArticulation(view('articulation'), resolution),
    ornamentation: readOrnamentation(
      view('ornamentation'),
      resolution,
      ornamentationScopeOf(scope),
    ),
    asynchrony: readAsynchrony(view('asynchrony'), resolution),
    pedal: readPedal(view('pedal'), resolution),
    imprecision: mapValues(IMPRECISION_DOMAINS, (container, domain) =>
      readImprecision(scope.views.get(container) ?? null, resolution, domain),
    ),
  };
}

/**
 * A prepared document read at one tick scale: the reading of each scope a comparison may
 * evaluate, keyed by the scope object the document owns.
 *
 * `scaleFactor` and `timeSignatureSource` are the whole key: a comparison that places the
 * document at another factor, or samples accentuation on a grid from another source, needs
 * another reading, and the driver checks both before it uses one (`compare.ts`).
 */
export interface DocumentReading {
  readonly scaleFactor: number;
  readonly timeSignatureSource: TimeSignatureSource;
  readonly scopes: ReadonlyMap<ComparisonScope, ScopeReading>;
}

/**
 * Read `scopes` of `document` with its ticks multiplied by `scaleFactor`.
 *
 * Precondition: every scope in `scopes` is one of `document.scopes`. Postcondition: the reading
 * holds exactly those scopes, each read against its own environment and the performance's global
 * one. O(Σ over `scopes` of {@link readScope}).
 */
export function readDocumentAt(
  document: PreparedDocument,
  scaleFactor: number,
  timeSignatureSource: TimeSignatureSource,
  scopes: Iterable<ComparisonScope>,
): DocumentReading {
  return {
    scaleFactor,
    timeSignatureSource,
    scopes: new Map(
      [...new Set(scopes)].map((scope) => [
        scope,
        readScope(
          scope,
          {
            scaleFactor,
            environment: scope.environment,
            globalEnvironment: document.performance.global,
          },
          timeSignatureSource,
        ),
      ]),
    ),
  };
}

/**
 * The scopes of `document` any comparison can evaluate: the global scope and every renderable
 * part. A part the renderer refuses (`isRenderablePart`) performs nothing and is never a side of a
 * scope pair.
 */
export function evaluableScopes(document: PreparedDocument): readonly ComparisonScope[] {
  return document.scopes.filter((scope) => scope.scope === 'global' || scope.renderable);
}

/**
 * The reading of `scope` in `reading`.
 *
 * Throws when the reading does not hold `scope`: the driver asked for a scope it did not read,
 * an engine invariant rather than a property of any document.
 */
export function scopeReadingOf(reading: DocumentReading, scope: ComparisonScope): ScopeReading {
  const found = reading.scopes.get(scope);
  if (found === undefined) throw new Error('comparison: a scope was evaluated without a reading');
  return found;
}
