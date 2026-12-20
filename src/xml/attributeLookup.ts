/**
 * How a record adapter finds the attribute each row of an attribute table reads: the one rule the
 * MSM and the MPM adapters share (`src/msm/record/xml.ts`, `src/mpm/record/xml.ts`), so that a
 * record holds what meico reads.
 *
 * A row names an attribute by its qualified name, `xml:id` in the XML namespace and any other in
 * none, and finds it by its {@link AttributeLookup}. An attribute one row names exactly is that
 * row's: no other row's lookup reaches it, so no attribute fills two fields. A row the element
 * carries no attribute for finds none. A field is written back under the name it was read under,
 * and writing it replaces no attribute of another namespace.
 */
import { Attribute, type Element } from './XomTypes.js';
import { newAttribute, newAttributeNamespace } from './attributes.js';

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/**
 * How a row finds its attribute on an element, each lookup one of meico's or this port's:
 *
 * - `priority`: meico's `Helper.getAttribute`: the row's local name in no namespace, else in
 *   the element's own namespace, else in the XML namespace.
 * - `exact`: XOM's `getAttribute(localName, namespace)`, of which its one-argument
 *   `getAttribute(localName)` is the form in no namespace: the row's local name in the namespace
 *   its qualified name gives it alone.
 * - `anyNamespace`: this port's one-argument `Element.getAttribute`: the row's name in any
 *   namespace, the first the element carries. Only for a row whose name has no prefix.
 */
export type AttributeLookup = 'priority' | 'exact' | 'anyNamespace';

/** What a lookup needs of an attribute: its local name, and its namespace, `''` for none. */
export interface LookupAttribute {
  readonly localName: string;
  readonly namespaceURI: string;
}

/** What a lookup needs of a row: its qualified name and, where not `priority`, its lookup. */
export interface LookupRow {
  readonly name: string;
  readonly lookup?: AttributeLookup;
}

/** One row a local name can reach, as {@link RowLookups} holds it. */
interface Candidate {
  /** The row's position in the rows the lookups were built from. */
  readonly row: number;
  readonly lookup: AttributeLookup;
  /** The namespace the row's qualified name gives it. */
  readonly namespace: string;
  /** The namespaces in which another row names this local name exactly. */
  readonly claimed: ReadonlySet<string>;
}

/** A table's rows compiled for one scan of an element's attributes ({@link scanAttributes}). */
export interface RowLookups {
  /** The rows each attribute local name can reach. */
  readonly byLocalName: ReadonlyMap<string, readonly Candidate[]>;
}

/** The local name of the row named `name`. */
function localNameOf(name: string): string {
  return name.slice(name.indexOf(':') + 1);
}

/**
 * The lookups of `rows`, in their order: a row's position in `rows` is the index
 * {@link scanAttributes} reports it under. Precondition: no two rows share a qualified name, and
 * an `anyNamespace` row's name has no prefix. O(rows).
 */
export function rowLookups(rows: readonly LookupRow[]): RowLookups {
  const named = rows.map((row, index) => ({
    index,
    lookup: row.lookup ?? 'priority',
    namespace: newAttributeNamespace(row.name),
    localName: localNameOf(row.name),
  }));
  const byLocalName = new Map<string, Candidate[]>();
  for (const row of named) {
    const claimed = new Set(
      named
        .filter((other) => other.index !== row.index && other.localName === row.localName)
        .map((other) => other.namespace),
    );
    const candidate = { row: row.index, lookup: row.lookup, namespace: row.namespace, claimed };
    const known = byLocalName.get(row.localName);
    if (known === undefined) byLocalName.set(row.localName, [candidate]);
    else known.push(candidate);
  }
  return { byLocalName };
}

/**
 * How well an attribute in `namespace` answers `candidate` on an element in `own`: 0 best, a
 * higher number worse, null where the candidate does not read it. O(1).
 */
function rankOf(candidate: Candidate, namespace: string, own: string): number | null {
  if (candidate.claimed.has(namespace)) return null;
  switch (candidate.lookup) {
    case 'exact':
      return namespace === candidate.namespace ? 0 : null;
    case 'anyNamespace':
      return 0;
    case 'priority':
      if (namespace === '') return 0;
      if (namespace === own) return 1;
      return namespace === XML_NAMESPACE ? 2 : null;
  }
}

/** An attribute a row may read, held until the whole element has been scanned. */
interface Pending<A> {
  readonly candidate: Candidate;
  readonly rank: number;
  readonly attribute: A;
}

/** True where `candidate` reads an attribute in `namespace` before any other it may read. */
function isFirstChoice(candidate: Candidate, namespace: string): boolean {
  switch (candidate.lookup) {
    case 'exact':
      return namespace === candidate.namespace;
    case 'priority':
      return namespace === '';
    case 'anyNamespace':
      return false;
  }
}

/**
 * Call `found` once for each row of `lookups` that finds an attribute among `attributes`, the
 * attributes of an element in the namespace `own` (`''` for none), in document order: the best
 * its lookup ranks, the first among equals. The rows are reported in no particular order. Writes
 * nothing. O(attributes × rows of a local name).
 */
export function scanAttributes<A extends LookupAttribute>(
  attributes: readonly A[],
  own: string,
  lookups: RowLookups,
  found: (row: number, attribute: A) => void,
): void {
  // [knowledge] An attribute a row reads before any other is reported at once: one in no
  // namespace, or the one an `exact` row names. That is every attribute of a document meico
  // wrote, and keeps the scan one map lookup an attribute; only another namespace waits for the
  // whole scan.
  let pending: Pending<A>[] | null = null;
  for (const attribute of attributes) {
    const candidates = lookups.byLocalName.get(attribute.localName);
    if (candidates === undefined) continue;
    const namespace = attribute.namespaceURI;
    for (const candidate of candidates) {
      if (isFirstChoice(candidate, namespace)) {
        if (!candidate.claimed.has(namespace)) found(candidate.row, attribute);
        continue;
      }
      const rank = rankOf(candidate, namespace, own);
      if (rank !== null) (pending ??= []).push({ candidate, rank, attribute });
    }
  }
  if (pending !== null) reportPending(attributes, pending, found);
}

/**
 * Report, per row of `pending`, its best attribute, unless the row found its first choice among
 * `attributes`, which {@link scanAttributes} has reported.
 */
function reportPending<A extends LookupAttribute>(
  attributes: readonly A[],
  pending: readonly Pending<A>[],
  found: (row: number, attribute: A) => void,
): void {
  const best = new Map<number, Pending<A>>();
  for (const hit of pending) {
    const held = best.get(hit.candidate.row);
    if (held === undefined || hit.rank < held.rank) best.set(hit.candidate.row, hit);
  }
  for (const { candidate, attribute } of best.values()) {
    // Only a `priority` row has a first choice that ranks above what it pends: its local name in
    // no namespace, unless another row names that exactly.
    const hasFirstChoice =
      candidate.lookup === 'priority' &&
      !candidate.claimed.has('') &&
      attributes.some((a) => a.localName === attribute.localName && a.namespaceURI === '');
    if (!hasFirstChoice) found(candidate.row, attribute);
  }
}

/**
 * The attribute among `attributes`, those of an element in the namespace `own`, that the row
 * `row` reads, or null: {@link scanAttributes} for one row read alone, with no other row to claim
 * an attribute. O(attributes).
 */
export function findAttribute<A extends LookupAttribute>(
  attributes: readonly A[],
  own: string,
  row: LookupRow,
): A | null {
  let attribute: A | null = null;
  scanAttributes(attributes, own, rowLookups([row]), (_, found) => {
    attribute = found;
  });
  return attribute;
}

/** The name an attribute carries: its qualified name and its namespace. */
export interface AttributeName {
  readonly qualifiedName: string;
  readonly namespaceURI: string;
}

/** The name `attribute` carries, apart from the attribute. O(1). */
export function attributeNameOf(attribute: AttributeName): AttributeName {
  return { qualifiedName: attribute.qualifiedName, namespaceURI: attribute.namespaceURI };
}

/**
 * True where `attribute` carries the name a row named `rowName` writes it under (`newAttribute`).
 * O(1).
 */
export function writtenAs(attribute: AttributeName, rowName: string): boolean {
  return (
    attribute.qualifiedName === rowName && attribute.namespaceURI === newAttributeNamespace(rowName)
  );
}

/** The name a row named `rowName` writes its field under (`newAttribute`). O(1). */
export function rowAttributeName(rowName: string): AttributeName {
  return { qualifiedName: rowName, namespaceURI: newAttributeNamespace(rowName) };
}

/** The attribute `name="text"`, in the namespace `name` carries. O(text). */
export function attributeNamed(name: AttributeName, text: string): Attribute {
  return name.namespaceURI === ''
    ? new Attribute(name.qualifiedName, text)
    : new Attribute(name.qualifiedName, name.namespaceURI, text);
}

/**
 * Put the field text `text` on `element` under `name`, the name it was read under, or under the
 * row's name `rowName` where `name` is undefined. Replaces first only an attribute of that same
 * local name and namespace, which can only be the field's own. O(attributes).
 */
export function putField(
  element: Element,
  rowName: string,
  name: AttributeName | undefined,
  text: string,
): void {
  element.putAttribute(
    name === undefined ? newAttribute(rowName, text) : attributeNamed(name, text),
  );
}
