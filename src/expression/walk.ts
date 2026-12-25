/**
 * The walks every dimension planner shares — instructions of a map, defs of a style collection —
 * the readings of a record node's attributes they plan from, and the scalar site, the shape most
 * rows take.
 *
 * Walk order is the engine's report order: environments global first then parts in document
 * order, and inside a map the date-stable order `orderedEntriesOf` reproduces. The style name in
 * scope at each instruction is computed once per map walk, by `styleNamesOf`'s single forward
 * pass.
 */
import { mapOk, zipWith, type Result } from '../prelude/index.js';
import type {
  DefRecord,
  InstructionRecord,
  RecordNode,
  StyleDefRecord,
} from '../mpm/record/document.js';
import { attributeText } from '../mpm/record/schema.js';
import { numberIn } from '../supplementary/number.js';
import {
  environmentsOf,
  localNameOf,
  orderedEntriesOf,
  styleNamesOf,
  type EnvironmentView,
  type OrderedEntry,
  type PerformanceView,
} from '../mpm/record/view.js';
import { editTo, fieldOf, type Edit } from './edits.js';
import { combine, counted, edited, noted, type Findings } from './findings.js';
import { gateAndTransform, type GateRefusal } from './gate.js';
import type { ResolvedOptions } from './options.js';
import { bindRowSpace, rowFor, type RegistryRow } from './registry.js';
import { defContainerLabel, type DocumentSites, type SiteRef } from './siteRef.js';
import type { ScaleSpace } from './transforms.js';

/** What every dimension planner reads: one performance, its factor, the options, the sites. */
export interface PlanContext {
  /** The performance, read from the record as amended by the dimensions planned before this one. */
  readonly performance: PerformanceView;
  readonly factor: number;
  readonly options: ResolvedOptions;
  /** Where each element of the document sits, for the site references the report carries. */
  readonly sites: DocumentSites;
}

/** Whether `node` carries `@attribute`. Precondition: its kind has a row for it. */
export function isPresent(node: RecordNode, attribute: string): boolean {
  return fieldOf(node, attribute) !== null;
}

/**
 * `node@attribute` as the text the document is written with (`attributeText`): a value in its
 * codec's spelling, a malformed text or a name as read; null where absent. Precondition: the
 * node's kind has a row for it.
 */
export function textAt(node: RecordNode, attribute: string): string | null {
  fieldOf(node, attribute);
  return attributeText(node, attribute);
}

/**
 * `node@attribute` as a number, or null where it is absent or holds none: a name, or a text that is
 * no number, which the renderer reads as absent. Precondition: the node's kind has a row for it.
 */
export function numberAt(node: RecordNode, attribute: string): number | null {
  const field = fieldOf(node, attribute);
  if (typeof field === 'number') return field;
  const text = attributeText(node, attribute);
  return text === null ? null : numberIn(text);
}

/** {@link numberAt}, with NaN for null: a value no domain admits, so the gate refuses it. */
export function readNumber(node: RecordNode, attribute: string): number {
  return numberAt(node, attribute) ?? NaN;
}

/** The instruction kinds a map holds, named as their elements are. */
type InstructionKind = InstructionRecord['kind'];

/** One entry of a map's date-stable order, with the style the renderer resolves it against. */
export interface InstructionSite<I extends InstructionRecord = InstructionRecord> {
  readonly environment: EnvironmentView;
  readonly mapName: string;
  readonly entry: OrderedEntry;
  readonly instruction: I;
  /** The `<style>` name in scope at this entry (`styleNameAt`), or null. */
  readonly styleName: string | null;
}

/**
 * Every entry of `mapName` in every environment of `performance`, `<style>` switches included,
 * in walk order. Complexity: one `orderedEntriesOf` and one `styleNamesOf` per map.
 */
export function mapEntriesOf(
  performance: PerformanceView,
  mapName: string,
): readonly InstructionSite[] {
  return environmentsOf(performance).flatMap((environment) => {
    const map = environment.maps.get(mapName);
    if (map === undefined) return [];
    const entries = orderedEntriesOf(map);
    return zipWith(entries, styleNamesOf(entries), (entry, styleName) => ({
      environment,
      mapName,
      entry,
      instruction: entry.instruction,
      styleName,
    }));
  });
}

/** The entries of {@link mapEntriesOf} whose element is named `elementName`. */
export function instructionsOf<K extends InstructionKind>(
  performance: PerformanceView,
  mapName: string,
  elementName: K,
): readonly InstructionSite<Extract<InstructionRecord, { readonly kind: K }>>[] {
  return mapEntriesOf(performance, mapName).filter(
    (site): site is InstructionSite<Extract<InstructionRecord, { readonly kind: K }>> =>
      localNameOf(site.instruction) === elementName,
  );
}

/** The definition kinds a style holds, named as their elements are. */
type DefKind = Exclude<DefRecord['kind'], 'unmodelled'>;

/** One def inside a `<styleDef>`, with the label its sites are reported under. */
interface DefSite<D extends DefRecord = DefRecord> {
  readonly environment: EnvironmentView;
  readonly styleDef: StyleDefRecord;
  readonly def: D;
  /** `'rubatoStyles/MEI export'` — the `SiteRef` container label for a def under it. */
  readonly container: string;
}

/** True where `def` is a definition of `kind`. */
function isDefOf<K extends DefKind>(
  def: DefRecord,
  kind: K,
): def is Extract<DefRecord, { readonly kind: K }> {
  return def.kind === kind;
}

/** Every `<defKind>` of every `<styleDef>` of one collection, in every environment. */
export function defsOf<K extends DefKind>(
  performance: PerformanceView,
  collectionName: string,
  defKind: K,
): readonly DefSite<Extract<DefRecord, { readonly kind: K }>>[] {
  return environmentsOf(performance).flatMap((environment) => {
    const collection = environment.styleCollections.get(collectionName);
    if (collection === undefined) return [];
    return collection.styleDefs.flatMap((styleDef) => {
      const container = defContainerLabel(collectionName, styleDef.name);
      return styleDef.defs
        .filter((def) => isDefOf(def, defKind))
        .map((def) => ({ environment, styleDef, def, container }));
    });
  });
}

/**
 * The last `<defKind name="name">` of a `styleDef`, or null.
 *
 * Last, because `GenericStyle.parseDefs` builds its index by assigning into a map keyed by name
 * in document order, so a duplicate name keeps the later element.
 */
export function findNamedDef<K extends DefKind>(
  styleDef: StyleDefRecord,
  defKind: K,
  name: string,
): Extract<DefRecord, { readonly kind: K }> | null {
  return (
    styleDef.defs
      .filter((def) => isDefOf(def, defKind))
      .findLast((def) => 'name' in def && def.name === name) ?? null
  );
}

/** A registry row that must exist. Its absence is a programmer error, not a document one. */
export function requireRow(elementLocalName: string, attribute: string): RegistryRow {
  const row = rowFor(elementLocalName, attribute);
  if (row === null) throw new Error(`the registry has no row for ${elementLocalName}@${attribute}`);
  return row;
}

/**
 * A row's scale space with no run-time parameter to bind.
 *
 * Precondition: the row is neither a `level` row (`levels.ts` binds the center) nor a
 * `joint-trim` row (`rubato.ts` transforms the pair).
 */
export function unparameterizedSpaceOf(row: RegistryRow): ScaleSpace {
  const space = bindRowSpace(row.space, null);
  if (space === null)
    throw new Error(`@${row.attribute} has no scalar scale space (${row.space.kind})`);
  return space;
}

/** A transformed scalar: the value the gate admitted, and the edit that writes it, if any. */
export interface PlannedValue {
  readonly value: number;
  readonly edit: Edit | null;
}

/**
 * Read `node@row.attribute`, gate and transform it by `factor`, and plan the write.
 * Precondition: the attribute is present.
 */
export function planScalar(
  row: RegistryRow,
  node: RecordNode,
  factor: number,
): Result<PlannedValue, GateRefusal> {
  const value = readNumber(node, row.attribute);
  return mapOk(gateAndTransform(row, unparameterizedSpaceOf(row), value, factor), (planned) => ({
    value: planned,
    edit: editTo(node, row.attribute, planned),
  }));
}

/** A planned scalar as one site: transformed with its edit, or skipped with the gate's note. */
export function scalarSiteFindings(
  row: RegistryRow,
  planned: Result<PlannedValue, GateRefusal>,
  site: SiteRef,
): Findings {
  return planned.ok
    ? combine(counted('transformed'), edited(planned.value.edit))
    : refusedSite(row, planned.error, site);
}

/** A site the gate refused: counted skipped, with the refusal as its note. */
export function refusedSite(row: RegistryRow, refusal: GateRefusal, site: SiteRef): Findings {
  return combine(noted(refusal.kind, row.dimension, site, refusal.detail), counted('skipped'));
}
