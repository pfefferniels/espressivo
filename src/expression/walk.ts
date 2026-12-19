/**
 * The walks every dimension planner shares — instructions of a map, defs of a style collection —
 * and the scalar site, the shape most rows take.
 *
 * Walk order is the engine's report order: environments global first then parts in document
 * order, and inside a map the date-stable view `datedView.ts` reproduces. The style name in
 * scope at each instruction is computed once per map walk, by `styleNamesOf`'s single forward
 * pass.
 */
import type { Element } from '../xml/XomTypes.js';
import { mapOk, zipWith, type Result } from '../prelude/index.js';
import { readAttributeValue } from '../mpm/read/attributes.js';
import { orderedEntries, styleNamesOf, type DatedEntry } from '../mpm/read/datedView.js';
import { editTo, type Edit } from './edits.js';
import { readNumber, type AttributeReader } from '../mpm/read/attributes.js';
import { combine, counted, edited, noted, type Findings } from './findings.js';
import { gateAndTransform, type GateRefusal } from './gate.js';
import { environmentsOf, type MpmEnvironment, type PerformanceView } from '../mpm/read/mpmTree.js';
import type { ResolvedOptions } from './options.js';
import { bindRowSpace, rowFor, type RegistryRow } from './registry.js';
import { defContainerLabel, type SiteRef } from './siteRef.js';
import type { ScaleSpace } from './transforms.js';

/** What every dimension planner reads: one performance, its factor, the options, the document. */
export interface PlanContext {
  readonly performance: PerformanceView;
  readonly factor: number;
  readonly options: ResolvedOptions;
  /** The document as amended by the dimensions planned before this one. */
  readonly read: AttributeReader;
}

/** One entry of a map's date-stable view, with the style the renderer resolves it against. */
export interface InstructionSite {
  readonly environment: MpmEnvironment;
  readonly mapName: string;
  readonly entry: DatedEntry;
  /** The `<style>` name in scope at this entry (`datedView.styleNameAt`), or null. */
  readonly styleName: string | null;
}

/**
 * Every entry of `mapName` in every environment of `performance`, `<style>` switches included,
 * in walk order. Complexity: one `orderedEntries` and one `styleNamesOf` per map.
 */
export function mapEntriesOf(
  performance: PerformanceView,
  mapName: string,
): readonly InstructionSite[] {
  return environmentsOf(performance).flatMap((environment) => {
    const map = environment.maps.get(mapName);
    if (map === undefined) return [];
    const entries = orderedEntries(map);
    return zipWith(entries, styleNamesOf(entries), (entry, styleName) => ({
      environment,
      mapName,
      entry,
      styleName,
    }));
  });
}

/** The entries of {@link mapEntriesOf} whose element is named `elementName`. */
export function instructionsOf(
  performance: PerformanceView,
  mapName: string,
  elementName: string,
): readonly InstructionSite[] {
  return mapEntriesOf(performance, mapName).filter(
    (site) => site.entry.element.getLocalName() === elementName,
  );
}

/** One def element inside a `<styleDef>`, with the label its sites are reported under. */
export interface DefSite {
  readonly environment: MpmEnvironment;
  readonly styleDef: Element;
  readonly def: Element;
  /** `'rubatoStyles/MEI export'` — the `SiteRef` container label for a def under it. */
  readonly container: string;
}

/** Every `<defElement>` of every `<styleDef>` of one collection, in every environment. */
export function defsOf(
  performance: PerformanceView,
  collectionName: string,
  defElement: string,
): readonly DefSite[] {
  return environmentsOf(performance).flatMap((environment) => {
    const collection = environment.styleCollections.get(collectionName);
    if (collection === undefined) return [];
    return collection
      .getChildElements('styleDef')
      .toArray()
      .flatMap((styleDef) => {
        const container = defContainerLabel(
          collectionName,
          readAttributeValue(styleDef, 'name') ?? '',
        );
        return styleDef
          .getChildElements(defElement)
          .toArray()
          .map((def) => ({ environment, styleDef, def, container }));
      });
  });
}

/**
 * The last `<defElement name="name">` child of a `styleDef`, or null.
 *
 * Last, because `GenericStyle.parseDefs` builds its index by assigning into a map keyed by name
 * in document order, so a duplicate name keeps the later element.
 */
export function findNamedDef(styleDef: Element, defElement: string, name: string): Element | null {
  return (
    styleDef
      .getChildElements(defElement)
      .toArray()
      .findLast((def) => readAttributeValue(def, 'name') === name) ?? null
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
 * Read `element@row.attribute` through `read`, gate and transform it by `factor`, and plan the
 * write. Precondition: the attribute is present.
 */
export function planScalar(
  read: AttributeReader,
  row: RegistryRow,
  element: Element,
  factor: number,
): Result<PlannedValue, GateRefusal> {
  const value = readNumber(read, element, row.attribute);
  return mapOk(gateAndTransform(row, unparameterizedSpaceOf(row), value, factor), (planned) => ({
    value: planned,
    edit: editTo(read, element, row.attribute, planned),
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
