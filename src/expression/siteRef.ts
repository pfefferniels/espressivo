/**
 * {@link SiteRef} — the plain-data locator for one (element, attribute) pair, and
 * the derivations for the kinds of site the engine reaches: a map instruction, a `styleDef`'s
 * def, and any element under a container the caller holds.
 *
 * A `SiteRef` is what the report hands back to callers, so it is plain JSON: no record node
 * escapes into it (RULE F1's `structuredClone`-safety), and every numeric field is finite or null
 * (RULE N4).
 *
 * `index` is the load-bearing locator; the others are conveniences, since `xmlId` is absent from
 * 7 of the 16 reference fixtures altogether and `date` is absent on defs and unparseable on some
 * instructions. It is a position among the container's element children in DOCUMENT order, not
 * the position in `orderedEntriesOf`'s date-stable order: that order is an artefact of the
 * reader, while document order is what the caller sees in the file they passed in. The two
 * differ on any map whose children are not already date-sorted, which is precisely when a
 * locator is worth having.
 */
import { elementAt } from '../prelude/index.js';
import type { NodeRef } from '../mpm/record/fields.js';
import type { RecordNode, StyleDefRecord } from '../mpm/record/document.js';
import { parsedNumber } from '../mpm/record/read.js';
import { attributeField } from '../mpm/record/schema.js';
import type { EnvironmentView, OrderedEntry } from '../mpm/record/view.js';
import type { DocumentElement } from '../mpm/record/xml.js';

/** One transform site, as data. */
export interface SiteRef {
  readonly scope: 'global' | 'part';
  /** Position among the performance's `<part>` children; null in the global environment. */
  readonly partIndex: number | null;
  /** `'dynamicsMap'`, `'dynamicsStyles/MEI export'`, … — see {@link defContainerLabel}. */
  readonly container: string;
  /** `parseFloat(@date)` when the element's kind has a date and it is finite; null otherwise. */
  readonly date: number | null;
  /** Position among the container's element children, in document order. */
  readonly index: number;
  readonly attribute: string;
  /** `@xml:id` or `@id`, whichever the element carries; null when it carries neither. */
  readonly xmlId: string | null;
}

/** Where one element of the document sits: its parent's ref, its position there, and its id. */
interface Place {
  readonly parent: NodeRef | null;
  readonly index: number;
  readonly id: string | null;
}

/** Where each element of a document sits, by ref: what a {@link SiteRef} locates it by. */
export type DocumentSites = ReadonlyMap<NodeRef, Place>;

/**
 * The places of `elements`, the list `documentElements` returns, by ref. Precondition: each
 * element's parent precedes it in the list. O(elements).
 */
export function documentSites(elements: readonly DocumentElement[]): DocumentSites {
  return new Map(
    elements.flatMap(({ ref, parent, index, id }) =>
      ref === null
        ? []
        : [
            [
              ref,
              {
                parent: parent === null ? null : elementAt(elements, parent, 'a parent').ref,
                index,
                id,
              },
            ] as const,
          ],
    ),
  );
}

/** The place of `node`. Precondition: the node was read, so `sites` holds its ref. */
function placeOf(sites: DocumentSites, node: RecordNode): Place {
  const place = node.ref === null ? undefined : sites.get(node.ref);
  if (place === undefined) throw new Error(`a ${node.kind} has no place in the document read`);
  return place;
}

/**
 * The container label for a def site: the label of what holds the named element, and that
 * element's `@name`: `dynamicsStyles/MEI export` for a `styleDef` in its collection,
 * `ornamentationStyles/MEI export/arpeggio` for an `ornamentDef` in it. The name is part of the
 * label rather than a field of its own because only the pair identifies a def — one collection
 * can hold several `styleDef`s, two of which can hold a def of the same name with different
 * values. An element without `@name`, which nothing can name, adds an empty name.
 */
export function defContainerLabel(container: string, name: string | null): string {
  return `${container}/${name ?? ''}`;
}

/** `@date` as a reportable number: null where the kind has none, absent, or not finite. */
function reportableDate(node: RecordNode): number | null {
  const field = attributeField(node, 'date');
  if (field === undefined) return null;
  // Sound: every `date` row reads a number (`tables.ts`'s `DATE`).
  const date = parsedNumber(field as Parameters<typeof parsedNumber>[0]);
  return date !== null && Number.isFinite(date) ? date : null;
}

/** A `SiteRef` for an attribute of a map instruction. O(1). */
export function instructionSiteRef(
  sites: DocumentSites,
  environment: EnvironmentView,
  mapName: string,
  entry: OrderedEntry,
  attributeName: string,
): SiteRef {
  return {
    scope: environment.scope,
    partIndex: environment.partIndex,
    container: mapName,
    date: reportableDate(entry.instruction),
    index: entry.documentIndex,
    attribute: attributeName,
    xmlId: placeOf(sites, entry.instruction).id,
  };
}

/**
 * A `SiteRef` for an attribute of a def inside a `styleDef`. O(1).
 *
 * `environment` must be the environment the `styleDef` was FOUND in (what
 * `view.findStyleDef` returns), not the one the referencing instruction lives in: a part map
 * resolving a name through the global header writes a global site, and reporting it as a part
 * site would claim a part-local edit when the blast radius is the whole performance.
 */
export function defSiteRef(
  sites: DocumentSites,
  environment: EnvironmentView,
  collectionName: string,
  styleDef: StyleDefRecord,
  def: RecordNode,
  attributeName: string,
): SiteRef {
  return siteRefOf(
    sites,
    environment,
    defContainerLabel(collectionName, styleDef.name),
    styleDef,
    def,
    attributeName,
  );
}

/**
 * A `SiteRef` for any (node, attribute) pair whose container the caller already holds — the
 * general case behind the two above, for sites that are neither map instructions nor defs (a
 * `<distribution>` under an `imprecisionMap`, an `<accentuation>` under an
 * `accentuationPatternDef`). O(1).
 *
 * `index` is `-1` when `node`'s element is not an element child of `container`'s: a caller
 * error rather than a document condition, reported rather than thrown so that a bad locator can
 * never abort a transform that is otherwise correct.
 */
export function siteRefOf(
  sites: DocumentSites,
  environment: EnvironmentView,
  containerLabel: string,
  container: RecordNode,
  node: RecordNode,
  attributeName: string,
): SiteRef {
  const place = placeOf(sites, node);
  return {
    scope: environment.scope,
    partIndex: environment.partIndex,
    container: containerLabel,
    date: reportableDate(node),
    index: container.ref !== null && place.parent === container.ref ? place.index : -1,
    attribute: attributeName,
    xmlId: place.id,
  };
}
