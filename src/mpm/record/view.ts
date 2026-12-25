/**
 * The record read as the renderer reads the document: performances and their environments, a
 * map's entries in the order the renderer walks them, the `<style>` in scope at each, and the
 * style definitions and levels a name resolves to.
 *
 * Each function is a rule meico's renderer classes apply (`Performance`, `GenericMap`, the style
 * and def classes) over record nodes: it finds what the renderer finds, in the same order, and
 * reads each attribute by the rule the renderer applies to its text (`read.ts`).
 */
import { DYNAMICS_STYLE, TEMPO_STYLE } from '../names.js';
import { numberIn } from '../../supplementary/number.js';
import { elementAt, filterMap, optionAt, scanl } from '../../prelude/index.js';
import { numberText, readable } from '../../fields/read.js';
import { isMalformed } from '../../fields/fields.js';
import { DISTRIBUTION_LOCAL_NAME } from './tables.js';
import type { PartIdentity } from '../read/parts.js';
import type {
  DefRecord,
  DistributionRecord,
  DynamicsDefRecord,
  EnvironmentRecord,
  InstructionRecord,
  MapRecord,
  MpmRecord,
  PartRecord,
  PerformanceRecord,
  StyleCollectionRecord,
  StyleDefRecord,
  StyleSwitchRecord,
  TempoDefRecord,
} from './document.js';

/**
 * The resolution of a performance that declares none, as MPM documents it: what the renderer,
 * the comparison, the expression estimates and meico's `Performance` assume.
 */
export const DEFAULT_PULSES_PER_QUARTER = 720;

/** Which environment of a performance: its `<global>` or one of its `<part>`s. */
export type EnvironmentScope = 'global' | 'part';

/** One environment of a performance, its maps and style collections indexed by local name. */
export interface EnvironmentView {
  readonly scope: EnvironmentScope;
  /** Position among the performance's `<part>` children; null for the global environment. */
  readonly partIndex: number | null;
  /** The part; null for the global environment. */
  readonly part: PartRecord | null;
  /**
   * The last map of each local name, a map nested in another included: `'tempoMap'`,
   * `'imprecisionMap.timing'`, …
   */
  readonly maps: ReadonlyMap<string, MapRecord>;
  /**
   * The last style collection of each local name, a collection nested in another included:
   * `'tempoStyles'`, `'dynamicsStyles'`, …
   */
  readonly styleCollections: ReadonlyMap<string, StyleCollectionRecord>;
}

/** One performance and its environments. */
export interface PerformanceView {
  /** Position among the document's performances. */
  readonly index: number;
  /** `@name`, or `''` where absent — the renderer's own default for an unnamed performance. */
  readonly name: string;
  readonly performance: PerformanceRecord;
  /** The first `<global>`, or an empty environment where the performance has none. */
  readonly global: EnvironmentView;
  readonly parts: readonly EnvironmentView[];
}

/** The last of each local name among `nodes`, in document order. O(nodes). */
function lastByLocalName<T extends { readonly localName: string }>(
  nodes: readonly T[],
): ReadonlyMap<string, T> {
  return new Map(nodes.map((node) => [node.localName, node] as const));
}

/** `maps` and the maps nested in each, in document order. O(maps). */
function withNestedMaps(maps: readonly MapRecord[]): readonly MapRecord[] {
  return maps.flatMap((map) => [map, ...withNestedMaps(map.maps)]);
}

/** `collections` and the collections nested in each, in document order. O(collections). */
function withNestedCollections(
  collections: readonly StyleCollectionRecord[],
): readonly StyleCollectionRecord[] {
  return collections.flatMap((collection) => [
    collection,
    ...withNestedCollections(collection.styleCollections),
  ]);
}

/**
 * The environment a global or a part holds: its maps and style collections as the renderer
 * indexes them, every one of each local name in document order, the last kept.
 * O(maps + collections).
 */
function environmentOf(
  scope: EnvironmentScope,
  partIndex: number | null,
  part: PartRecord | null,
  environment: EnvironmentRecord | null,
): EnvironmentView {
  return {
    scope,
    partIndex,
    part,
    maps: lastByLocalName(withNestedMaps(environment?.dated?.maps ?? [])),
    styleCollections: lastByLocalName(
      withNestedCollections(environment?.header?.styleCollections ?? []),
    ),
  };
}

/**
 * The global environment of `performance`: its first `<global>`, or an empty environment where it
 * has none. O(maps + collections).
 */
export function globalEnvironmentOf(performance: PerformanceRecord): EnvironmentView {
  return environmentOf('global', null, null, performance.global);
}

/** The environments of the parts of `performance`, in document order. O(nodes). */
export function partEnvironmentsOf(performance: PerformanceRecord): readonly EnvironmentView[] {
  return performance.parts.map((part, partIndex) => environmentOf('part', partIndex, part, part));
}

/** `performance`, the `index`-th of its document, with its environments. O(nodes). */
function performanceViewOf(performance: PerformanceRecord, index: number): PerformanceView {
  return {
    index,
    name: performance.name ?? '',
    performance,
    global: globalEnvironmentOf(performance),
    parts: partEnvironmentsOf(performance),
  };
}

/**
 * The performances of `record`, in document order, each with its environments, as
 * the renderer reads a document. O(nodes).
 */
export function performancesOf(record: MpmRecord): readonly PerformanceView[] {
  return record.performances.map(performanceViewOf);
}

/**
 * The performances the renderer renders, in document order: those with a non-empty `@name`,
 * without which meico refuses a `<performance>`. O(nodes).
 */
export function renderedPerformancesOf(record: MpmRecord): readonly PerformanceView[] {
  return performancesOf(record).filter((performance) => performance.name !== '');
}

/**
 * The resolution the renderer gives `performance`: its `@pulsesPerQuarter`,
 * {@link DEFAULT_PULSES_PER_QUARTER} where that is absent or not above 0. O(1).
 */
export function pulsesPerQuarterOf(performance: PerformanceRecord): number {
  const declared = readable(performance.pulsesPerQuarter);
  return declared !== null && declared > 0 ? declared : DEFAULT_PULSES_PER_QUARTER;
}

/** Global first, then the parts in document order. O(parts). */
export function environmentsOf(performance: PerformanceView): readonly EnvironmentView[] {
  return [performance.global, ...performance.parts];
}

/**
 * One entry of a map as the renderer orders it: the instruction, its `@date` as a number,
 * and its position among the map's element children.
 */
export interface OrderedEntry {
  readonly instruction: InstructionRecord;
  readonly date: number;
  readonly documentIndex: number;
}

/**
 * The attribute that keeps `instruction` out of its map, or null where the renderer walks it: a
 * `date` it does not state, a style's name, a number it cannot be performed without and spells as
 * none (a beat length, a scale, an offset), or what a distribution draws from. O(1), or
 * O(measurements) for a distribution.
 */
// [knowledge] A `<tempo>` without a `@beatLength` stays in the map and one with a broken one does
// not: meico's MEI import closes a transition with the former, and meico times what follows it at
// 100 bpm. An `<asynchrony>` without an offset, a list without a measurement and a compensating
// triangle without a degree of correlation have no such reading, only a NaN or an exception.
// A `<rubato>` whose frame length and a `<movement>` whose position is broken may still get one
// from the definition in scope or the movement before, so their passes decide.
export function lackedBy(instruction: InstructionRecord): string | null {
  if (readable(instruction.date) === null) return 'date';
  switch (instruction.kind) {
    case 'style':
      return instruction.nameRef === null ? 'name.ref' : null;
    case 'tempo':
      return isMalformed(instruction.beatLength) ? 'beatLength' : null;
    case 'accentuationPattern':
      return isMalformed(instruction.scale) ? 'scale' : null;
    case 'asynchrony':
      return readable(instruction.millisecondsOffset) === null ? 'milliseconds.offset' : null;
    case 'distribution':
      return drawLackedBy(instruction);
    case 'dynamics':
    case 'articulation':
    case 'rubato':
    case 'movement':
    case 'ornament':
    case 'unmodelled':
      return null;
  }
}

/** What a distribution cannot draw a number without ({@link lackedBy}). O(measurements). */
function drawLackedBy(distribution: DistributionRecord): string | null {
  switch (distribution.localName) {
    case DISTRIBUTION_LOCAL_NAME.list:
      return distribution.measurements.some(({ value }) => readable(value) !== null)
        ? null
        : 'measurement';
    case DISTRIBUTION_LOCAL_NAME.compensatingTriangle: {
      const degree = readable(distribution.degreeOfCorrelation);
      return degree === null || degree === 0 ? 'degreeOfCorrelation' : null;
    }
    default:
      return null;
  }
}

/**
 * The entries of `map` the renderer walks, in its order: every element child nothing keeps out
 * ({@link lackedBy}), sorted by date, those of one date in document order.
 * O(entries log entries).
 */
// [knowledge] An instruction with a broken number is left out rather than kept as a gap, so that
// the one before it stays in force: one broken attribute costs one instruction.
export function orderedEntriesOf(map: MapRecord): readonly OrderedEntry[] {
  return filterMap([...map.entries.entries()], ([documentIndex, instruction]) => {
    if (lackedBy(instruction) !== null) return null;
    // Sound: an instruction that lacks nothing has a readable `@date`.
    return { instruction, date: readable(instruction.date) as number, documentIndex };
  }).toSorted((a, b) => a.date - b.date);
}

/** The nearest `<style>` switch at or before `index` in `entries`, or null. O(index). */
export function styleSwitchAt(
  entries: readonly OrderedEntry[],
  index: number,
): StyleSwitchRecord | null {
  for (let j = index; j >= 0; --j) {
    const instruction = elementAt(entries, j, 'ordered entry').instruction;
    if (instruction.kind === 'style') return instruction;
  }
  return null;
}

/** The style name in scope at `index`: its switch's `@name.ref`, or null with no switch. */
export function styleNameAt(entries: readonly OrderedEntry[], index: number): string | null {
  return nameOfStyle(styleSwitchAt(entries, index));
}

function nameOfStyle(style: StyleSwitchRecord | null): string | null {
  return style === null ? null : (style.nameRef ?? '');
}

/** {@link styleNameAt} for every entry, in one pass. O(entries). */
export function styleNamesOf(entries: readonly OrderedEntry[]): readonly (string | null)[] {
  const states = scanl<OrderedEntry, StyleSwitchRecord | null>(entries, null, (style, entry) =>
    entry.instruction.kind === 'style' ? entry.instruction : style,
  );
  return entries.map((_entry, index) => nameOfStyle(optionAt(states, index + 1, STYLE_SCOPE)));
}

const STYLE_SCOPE = 'the style-scope scan';

/** The two level domains whose instructions name a definition or state a number. */
export type LevelDomain = 'tempo' | 'dynamics';

/** The style collection and the definition kind each level domain resolves through. */
const LEVEL_DOMAINS: Readonly<
  Record<LevelDomain, { readonly styleKind: string; readonly defKind: 'tempoDef' | 'dynamicsDef' }>
> = {
  tempo: { styleKind: TEMPO_STYLE, defKind: 'tempoDef' },
  dynamics: { styleKind: DYNAMICS_STYLE, defKind: 'dynamicsDef' },
};

/** A style definition found, and the environment whose header holds it. */
export interface ResolvedStyleDef {
  readonly styleDef: StyleDefRecord;
  readonly environment: EnvironmentView;
}

/**
 * What a level string reads as: a definition's value, a literal number, or nothing. A definition
 * is found by its `@name`, which is the level string.
 */
export type LevelReading =
  | {
      readonly kind: 'def';
      readonly name: string;
      readonly value: number;
      readonly def: TempoDefRecord | DynamicsDefRecord;
      readonly styleDef: StyleDefRecord;
      readonly environment: EnvironmentView;
    }
  | { readonly kind: 'literal'; readonly value: number }
  | { readonly kind: 'unresolvable'; readonly value: number };

/**
 * The `<styleDef>` named `styleName` in collection `styleKind`: the part's own collection
 * first, wholesale, then the global one; within a collection the last of that name. Null for a
 * null or empty name and where neither has one. O(style definitions).
 */
export function findStyleDef(
  styleKind: string,
  styleName: string | null,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): ResolvedStyleDef | null {
  if (styleName === null || styleName === '') return null;
  const candidates =
    environment === globalEnvironment ? [globalEnvironment] : [environment, globalEnvironment];
  for (const candidate of candidates) {
    const collection = candidate.styleCollections.get(styleKind);
    if (collection === undefined) continue;
    const styleDef = collection.styleDefs.findLast((def) => def.name === styleName);
    if (styleDef !== undefined) return { styleDef, environment: candidate };
  }
  return null;
}

/** A definition's `@value`, or null where it states none. O(1). */
export function defValueOf(def: TempoDefRecord | DynamicsDefRecord): number | null {
  return readable(def.value);
}

/** True where `def` is a definition of `kind`. */
function isLevelDef(
  def: DefRecord,
  kind: 'tempoDef' | 'dynamicsDef',
): def is TempoDefRecord | DynamicsDefRecord {
  return def.kind === kind;
}

/**
 * What `levelString` reads as under `style`: the last definition of that name with a readable
 * value, else the number the string is (`supplementary/number.ts`), else unresolvable.
 * O(definitions + text).
 */
export function readLevel(
  levelString: string,
  style: ResolvedStyleDef | null,
  domain: LevelDomain,
): LevelReading {
  if (style !== null) {
    const { defKind } = LEVEL_DOMAINS[domain];
    const named = style.styleDef.defs.filter(
      (def): def is TempoDefRecord | DynamicsDefRecord =>
        isLevelDef(def, defKind) && def.name === levelString,
    );
    const readable = filterMap(named, (def) => {
      const value = defValueOf(def);
      return value === null ? null : { def, value };
    });
    const found = readable.at(-1);
    if (found !== undefined)
      return {
        kind: 'def',
        name: levelString,
        value: found.value,
        def: found.def,
        styleDef: style.styleDef,
        environment: style.environment,
      };
  }
  const literal = numberIn(levelString);
  return literal === null
    ? { kind: 'unresolvable', value: NaN }
    : { kind: 'literal', value: literal };
}

/** {@link readLevel} under the style {@link findStyleDef} finds for `styleName`. */
export function resolveLevel(
  levelString: string,
  domain: LevelDomain,
  styleName: string | null,
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): LevelReading {
  const style = findStyleDef(
    LEVEL_DOMAINS[domain].styleKind,
    styleName,
    environment,
    globalEnvironment,
  );
  return readLevel(levelString, style, domain);
}

/**
 * The identity an MSM part matches `part` by (`partIdentity`'s rule for the MSM part): `@number`,
 * NaN where absent, and `@name`, empty where absent. O(1).
 */
export function partIdentityOf(part: PartRecord): PartIdentity {
  return { number: readable(part.number) ?? NaN, name: part.name ?? '' };
}

/** Where an MSM part is looked for by `part`'s MIDI placement (meico's `Msm.getPart`). */
export interface MidiPlacement {
  readonly midiChannel: number;
  readonly midiPort: number;
}

/** `@midi.channel` and `@midi.port` of `part`, NaN where absent. O(1). */
export function midiPlacementOf(part: PartRecord): MidiPlacement {
  return {
    midiChannel: readable(part.midiChannel) ?? NaN,
    midiPort: readable(part.midiPort) ?? NaN,
  };
}

/**
 * Why the renderer refuses `part`, or null where it renders it: it states `@number`,
 * `@midi.channel` and `@midi.port`, the attributes meico's `Part` refuses a part without. O(1).
 *
 * [knowledge] The children are not read, and need not be: meico's `Part` also refuses a part
 * whose `<dated>` fails to parse, but its `Dated` and `Header` read every map and styleDef on its
 * own and skip one they cannot read, so no parsed document reaches that refusal. A failed
 * `<header>` would leave the part without a local header rather than refuse it.
 */
export function refusalOfPart(part: PartRecord): string | null {
  const required = [
    ['number', part.number],
    ['midi.channel', part.midiChannel],
    ['midi.port', part.midiPort],
  ] as const;
  const refused = required.find(([, field]) => readable(field) === null);
  if (refused === undefined) return null;
  const [name, field] = refused;
  const text = numberText(field);
  return text === null
    ? `Missing part/@${name}. The part is not performed.`
    : `Cannot read part/@${name}: "${text}" is not an integer. The part is not performed.`;
}

/** Whether the renderer renders `part`: it has no {@link refusalOfPart}. O(1). */
export function isRenderablePart(part: PartRecord): boolean {
  return refusalOfPart(part) === null;
}

/**
 * The local name of the element `instruction` was read from, or is written as: its kind, or
 * for a distribution or an unmodelled element the name it carries. O(1).
 */
export function localNameOf(instruction: InstructionRecord): string {
  return instruction.kind === 'distribution' || instruction.kind === 'unmodelled'
    ? instruction.localName
    : instruction.kind;
}
