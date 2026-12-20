/**
 * The selection layer: MPM `xml:id`s in, the dimensions those elements govern out.
 *
 * This is the half of `spotlight` that reads the document; once the spared set is known,
 * spotlight is `exaggerate` with a factor vector and `gesture` scope, and nothing in the
 * planner needs to know a selection happened. This module never writes, and the planner never
 * resolves.
 *
 * The table is transcribed rather than derived because the type → dimension table is a
 * selection vocabulary and the registry is a write vocabulary. They agree on eight of the nine
 * entries and cannot agree on the ninth: `<ornament>` carries no exaggerable attribute of its
 * own — the three ornament dimensions write into the `<temporalSpread>` and
 * `<dynamicsGradient>` children of the `<ornamentDef>` it references by name — and a caller
 * selects the ornament they can see in their score, not the def behind it.
 * `tests/expression/selection.test.ts` cross-checks the other eight against `REGISTRY_ROWS`.
 *
 * A `<distribution.*>` element's dimension is not decided by its own name — all five
 * distribution shapes appear under all four imprecision maps — but by which map encloses it
 * (the three per-domain dimensions), so the walk carries the nearest enclosing
 * `imprecisionMap.*` down with it. Two consequences:
 *
 * - a distribution under `imprecisionMap.tuning` maps to no dimension, because the design excludes the
 *   tuning domain as inert (nothing in this codebase reads `tuning.offset`), so selecting one
 *   is an `unmappable` offender and not a silent identity;
 * - `<measurement>`, the child of a `<distribution.list>` that the registry actually writes, is
 *   not itself a `distribution.*` type and is `unmappable`. Selecting the enclosing
 *   `<distribution.list>` is what spares the domain — the whole list is one atomic group.
 */
import { IMPRECISION_MAP } from '../mpm/names.js';
import type { NodeRef } from '../mpm/record/fields.js';
import type { DocumentElement } from '../mpm/record/xml.js';
import { elementAt } from '../prelude/index.js';
import {
  DISTRIBUTION_ELEMENTS,
  EXPRESSION_DIMENSIONS,
  IMPRECISION_DIMENSION_MAPS,
  type ExpressionDimension,
} from './registry.js';

/**
 * The mapping table, minus the distribution family. Element LOCAL names, because that is what
 * the document carries once the namespace prefix is dropped — the same reading the record
 * indexes maps by.
 */
const TYPE_DIMENSIONS: ReadonlyMap<string, readonly ExpressionDimension[]> = new Map<
  string,
  readonly ExpressionDimension[]
>([
  ['tempo', ['tempo', 'tempoShape']],
  ['dynamics', ['dynamics', 'dynamicsShape']],
  ['rubato', ['rubato']],
  ['articulation', ['articulation']],
  ['accentuationPattern', ['accentuation']],
  ['ornament', ['ornamentSpread', 'ornamentSpacing', 'ornamentDynamics']],
  ['asynchrony', ['asynchrony']],
  ['movement', ['pedalShape']],
]);

/** Which imprecision dimension each `imprecisionMap.*` local name governs (`tuning`: none). */
const IMPRECISION_MAP_DIMENSIONS: ReadonlyMap<string, ExpressionDimension> = new Map(
  EXPRESSION_DIMENSIONS.flatMap((dimension) => {
    const map = IMPRECISION_DIMENSION_MAPS[dimension];
    return map === undefined ? [] : [[map, dimension] as const];
  }),
);

const DISTRIBUTION_TYPES = new Set<string>(DISTRIBUTION_ELEMENTS);

/**
 * The element local names the table names, apart from the distribution family.
 *
 * Exported so the suite can guard the table in both directions. Checking that a row spares what
 * the registry writes at that element needs no export; checking that no extra row exists does,
 * and that is the dangerous direction — an extra row makes an unselectable element
 * spotlight-able and spares dimensions it does not govern. A mutation adding `'styleDef'` to
 * the table passed the entire suite before this export existed.
 */
export const SELECTABLE_TYPES: readonly string[] = TYPE_DIMENSIONS.keys().toArray();

/** The other half of the vocabulary: the imprecision maps a `distribution.*` may be spared in. */
export const SELECTABLE_IMPRECISION_MAPS: readonly string[] = [
  ...IMPRECISION_MAP_DIMENSIONS.keys(),
];

/** One id that named an element the table maps to at least one dimension. */
export interface ResolvedSelection {
  readonly id: string;
  /** The local name of the element the id was found on. */
  readonly element: string;
  /** The dimensions this element type spares, in {@link EXPRESSION_DIMENSIONS} order. */
  readonly dimensions: readonly ExpressionDimension[];
}

/**
 * Why one id could not be turned into a spared set.
 *
 * `unresolved` — nothing in the document carries it. That covers a stale id, and also a score
 * id copied out of the MSM: an MPM has no `<note>` elements, so such an id resolves to nothing
 * rather than to something unmappable.
 *
 * `unmappable` — something does carry it, but its element type governs no dimension: a
 * `<style>` switch, a `<styleDef>`'s def, a `<measurement>`, a distribution in the inert tuning
 * domain.
 */
export interface SelectionOffender {
  readonly id: string;
  readonly kind: 'unresolved' | 'unmappable';
  /** The local name found, or null when nothing carried the id. */
  readonly element: string | null;
  /** A one-line reason, ready to be read by a human. */
  readonly detail: string;
}

/** What {@link resolveSelection} found: never partially applied, always fully reported. */
export interface Selection {
  readonly resolved: readonly ResolvedSelection[];
  readonly offenders: readonly SelectionOffender[];
  /** The union of every resolved element's dimensions, in {@link EXPRESSION_DIMENSIONS} order. */
  readonly spared: readonly ExpressionDimension[];
}

/** An element's local name and the map that decides what it means — what the table is keyed on. */
interface Located {
  readonly localName: string;
  /** The nearest enclosing `imprecisionMap.*`, or null outside one. */
  readonly imprecisionMap: string | null;
}

/**
 * Resolve every id against the document's elements and map what it found onto dimensions.
 *
 * `elements` is every element of the document, as `documentElements` lists them.
 * `performances`, when given, is the refs of the run's selected `<performance>`s, and an id is
 * looked for only inside them: an id naming a `<tempo>` in a performance the run does not
 * touch is `unresolved`, because sparing a dimension on its account would let an element the
 * run never reads decide the factor vector. Without it the whole document is searched, and an
 * id naming a `<tempo>` in one performance spares `tempo` in all of them: the spared set
 * parameterizes a factor vector, a property of the run rather than of a site.
 *
 * Duplicate ids in the input collapse to one entry, in first-mention order. A duplicate id in
 * the searched subtrees — which MPM forbids and no schema here enforces — resolves to the first
 * element in document order, the same choice the prototype's `node.get(0)` made.
 *
 * Failure is never partial: offenders are collected, never thrown, so the caller can report
 * every one of them at once. A run that has any offender must not happen at all.
 * Complexity: one walk of the searched subtrees.
 */
export function resolveSelection(
  elements: readonly DocumentElement[],
  ids: readonly string[],
  performances: readonly NodeRef[] | null = null,
): Selection {
  const wanted = [...new Set(ids)];
  const found = locateIds(elements, performances, new Set(wanted));
  const searched = performances === null ? 'the document' : 'the selected performance';

  const outcomes = wanted.map((id): ResolvedSelection | SelectionOffender => {
    const located = found.get(id);
    if (located === undefined) {
      return {
        id,
        kind: 'unresolved',
        element: null,
        detail: `no element in ${searched} carries xml:id ${JSON.stringify(id)}`,
      };
    }
    const element = located.localName;
    const dimensions = dimensionsOf(located);
    return dimensions.length === 0
      ? { id, kind: 'unmappable', element, detail: unmappableDetail(id, located) }
      : { id, element, dimensions };
  });
  const resolved = outcomes.filter((outcome): outcome is ResolvedSelection => !isOffender(outcome));
  const offenders = outcomes.filter(isOffender);
  return { resolved, offenders, spared: unionOfDimensions(resolved) };
}

function isOffender(outcome: ResolvedSelection | SelectionOffender): outcome is SelectionOffender {
  return 'kind' in outcome;
}

/** the table applied to one located element; empty when the type governs nothing. */
function dimensionsOf(located: Located): readonly ExpressionDimension[] {
  const localName = located.localName;
  if (DISTRIBUTION_TYPES.has(localName)) {
    const dimension =
      located.imprecisionMap === null
        ? undefined
        : IMPRECISION_MAP_DIMENSIONS.get(located.imprecisionMap);
    return dimension === undefined ? [] : [dimension];
  }
  return TYPE_DIMENSIONS.get(localName) ?? [];
}

/** The reason an `unmappable` id is unmappable, which for a distribution is its map. */
function unmappableDetail(id: string, located: Located): string {
  const localName = located.localName;
  const where = located.imprecisionMap === null ? '' : ` inside <${located.imprecisionMap}>`;
  return (
    `xml:id ${JSON.stringify(id)} is on <${localName}>${where}, which governs no exaggeration ` +
    `dimension; selectable types are ${TYPE_DIMENSIONS.keys().toArray().join(', ')} and a ` +
    `distribution under ${IMPRECISION_MAP_DIMENSIONS.keys().toArray().join(', ')}`
  );
}

/** Every resolved element's dimensions, deduplicated into registry order. */
function unionOfDimensions(resolved: readonly ResolvedSelection[]): readonly ExpressionDimension[] {
  const spared = new Set(resolved.flatMap((entry) => entry.dimensions));
  return EXPRESSION_DIMENSIONS.filter((dimension) => spared.has(dimension));
}

/**
 * One walk over `elements` in document order for all the ids at once, carrying the enclosing
 * imprecision map down. The searched subtrees are those of `performances`, each root a
 * candidate itself, or without them those of the root's children. First in document order
 * wins, so the walk never overwrites an entry. Precondition: each element's parent precedes it.
 * Complexity: O(elements).
 */
function locateIds(
  elements: readonly DocumentElement[],
  performances: readonly NodeRef[] | null,
  wanted: ReadonlySet<string>,
): ReadonlyMap<string, Located> {
  const selected = performances === null ? null : new Set(performances);
  const found = new Map<string, Located>();
  // Per element, by its position: whether it is searched, and the map its children are inside.
  const scan: { readonly searched: boolean; readonly mapInside: string | null }[] = [];
  for (const element of elements) {
    const parent = element.parent === null ? null : elementAt(scan, element.parent, 'a parent');
    const enclosingMap = parent === null ? null : parent.mapInside;
    const searched =
      parent !== null &&
      (selected === null || (element.ref !== null && selected.has(element.ref)) || parent.searched);
    scan.push({
      searched,
      mapInside: element.localName.startsWith(`${IMPRECISION_MAP}.`)
        ? element.localName
        : enclosingMap,
    });
    const id = element.id;
    if (searched && id !== null && wanted.has(id) && !found.has(id))
      found.set(id, { localName: element.localName, imprecisionMap: enclosingMap });
  }
  return found;
}
