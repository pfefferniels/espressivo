/**
 * What the renderer makes of each instruction of one map, read off the record: the readings
 * `perform` takes, for a consumer that draws or inspects a document rather than renders it
 * (`docs/reading.md`).
 *
 * Each reading answers one value per entry of `orderedEntriesOf(map)`, at the same index, and
 * null where the renderer's pass skips the entry: an entry of another kind, a `<style>` switch
 * among them, or one that lacks what the pass needs. A level name resolves, and a `@name.ref`
 * finds its definition, in the style in scope at the entry, looked up in `environment` and then
 * in `global`, as the renderer looks them up. What reading the map reports goes to `report`.
 *
 * Precondition of every reading: `map` is a map of `environment`, and `global` is the global
 * environment of the same performance (`environment` itself for a global map).
 */
import { discard, replay, type Report } from '../../prelude/index.js';
import type { MapRecord } from '../record/document.js';
import type { EnvironmentView } from '../record/view.js';
import type { Tempo } from '../data/tempo.js';
import type { Dynamics } from '../data/dynamics.js';
import type { Movement } from '../data/movement.js';
import type { Rubato } from '../data/rubato.js';
import type { Articulation } from '../data/articulation.js';
import type { MetricalAccentuation } from '../data/metricalAccentuation.js';
import { StyleDefinitions, type RenderScope } from './scope.js';
import { readTempoInstructions } from './tempo.js';
import { readDynamicsInstructions } from './dynamics.js';
import { readMovementInstructions } from './movement.js';
import { readRubatoInstructions } from './rubato.js';
import { readArticulationInstructions } from './articulation.js';
import { readAccentuationInstructions } from './velocity.js';

/** The scope one reading resolves names in, with no definitions read yet. */
function scopeOf(environment: EnvironmentView, global: EnvironmentView): RenderScope {
  return { environment, global, definitions: new StyleDefinitions() };
}

/**
 * The tempo of each entry of `map`, as the tempo pass reads it: null for an entry that is no
 * `<tempo>`, or lacks `@bpm` or `@beatLength`, where the pass times notes at 100 bpm instead.
 * Each span runs to the next `<tempo>`'s date, `Number.MAX_VALUE` after the last one.
 * O(entries² + entries × styles).
 */
export function tempoReadingsOf(
  map: MapRecord,
  environment: EnvironmentView,
  global: EnvironmentView,
  report: Report = discard,
): readonly (Tempo | null)[] {
  return readTempoInstructions(map, scopeOf(environment, global)).tempos.map((reading) =>
    replay(reading, report),
  );
}

/**
 * The dynamics of each entry of `map`, as the dynamics pass reads it: null for an entry that is
 * no `<dynamics>` or lacks `@volume`. A level that names no definition and spells no number
 * reads as 100, reported. O(entries² + entries × styles).
 */
export function dynamicsReadingsOf(
  map: MapRecord,
  environment: EnvironmentView,
  global: EnvironmentView,
  report: Report = discard,
): readonly (Dynamics | null)[] {
  return readDynamicsInstructions(map, scopeOf(environment, global)).dynamics.map((reading) =>
    replay(reading, report),
  );
}

/**
 * The movement of each entry of `map`, as the movement pass reads it: null for an entry that is
 * no `<movement>`, or one with no `@position` and no `@transition.to` before it to inherit one
 * from, reported. A movement names no style, so it needs no environment. O(entries²).
 */
export function movementReadingsOf(
  map: MapRecord,
  report: Report = discard,
): readonly (Movement | null)[] {
  return readMovementInstructions(map).movements.map((reading) => replay(reading, report));
}

/**
 * The rubato of each entry of `map`, as the rubato pass reads it: null for an entry that is no
 * `<rubato>`, or one whose frame length neither it nor the `<rubatoDef>` it names declares.
 * O(entries² + entries × styles).
 */
export function rubatoReadingsOf(
  map: MapRecord,
  environment: EnvironmentView,
  global: EnvironmentView,
  report: Report = discard,
): readonly (Rubato | null)[] {
  return readRubatoInstructions(map, scopeOf(environment, global), report).rubatos;
}

/**
 * The articulation of each entry of `map`, as the articulation pass reads it: null for an entry
 * that is no `<articulation>`. A modifier the instruction does not declare reads as its neutral
 * value; the default articulation a `<style>` switch names is not folded in.
 * O(entries² + entries × styles).
 */
export function articulationReadingsOf(
  map: MapRecord,
  environment: EnvironmentView,
  global: EnvironmentView,
  report: Report = discard,
): readonly (Articulation | null)[] {
  return readArticulationInstructions(map, scopeOf(environment, global), report).articulations.map(
    (entry) => (entry === null ? null : entry.articulation),
  );
}

/**
 * The pattern of each entry of `map`, as the accentuation pass reads it: null for an entry that
 * is no `<accentuationPattern>`, lacks `@name.ref` or `@scale`, or has no style in scope. A
 * pattern whose style is in scope but defines no pattern of its name reads with a null
 * `accentuationPatternDef`, which aborts a render. O(entries² + entries × styles).
 */
export function accentuationReadingsOf(
  map: MapRecord,
  environment: EnvironmentView,
  global: EnvironmentView,
  report: Report = discard,
): readonly (MetricalAccentuation | null)[] {
  return readAccentuationInstructions(map, scopeOf(environment, global), report).patterns;
}
