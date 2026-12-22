/**
 * The XML adapter of the MPM record: {@link readMpm} reads text into a record and its layout,
 * {@link writeMpm} writes a record through a layout.
 *
 * The record holds every attribute the schema models, as a value, and the text of each element
 * whose value is its text (`Schema.text`). The layout holds the rest of the document, each piece
 * where the document puts it: every element's name and namespace, the elements and attributes the
 * record does not model, and the text between elements. Neither holds a value's spelling or an
 * element's attribute order: `writeMpm` writes each field in its codec's spelling
 * (`writtenText`), after the element's unmodelled attributes, in table order.
 *
 * Which elements the record models, and under which key, is the schema table of `schema.ts`.
 * Reading and writing both walk it, so the two cannot disagree on what a node is. Reading walks
 * the parser's DOM, and keeps the document with every attribute a field is read from left out
 * as the layout's skeleton, written by the text writer of `xml/layout.ts`; writing fills a tree
 * parsed from it.
 */
import { Builder, Element, Text } from '../../xml/XomTypes.js';
import { attributeOf, newAttribute } from '../../xml/attributes.js';
import {
  attributeNameOf,
  putField,
  rowLookups,
  scanAttributes,
  writtenAs,
  type AttributeName,
  type RowLookups,
} from '../../xml/attributeLookup.js';
import {
  attributesOf,
  childElementsOf,
  laidOutText,
  layOutDocument,
  leadingTextOf,
  localNameOf,
  namespaceOf,
  parseLaidOut,
  type DomElement,
  type ParsedAttribute,
} from '../../xml/layout.js';
import { elementAt, err, lowerBoundBy, ok, optionAt, type Result } from '../../prelude/index.js';
import { MPM_NAMESPACE } from '../names.js';
import {
  decodeField,
  encodeField,
  nodeRef,
  writtenText,
  type NodeRef,
} from '../../fields/fields.js';
import type {
  DistributionRecord,
  DynamicsGradientRecord,
  HeaderRecord,
  InstructionRecord,
  MapRecord,
  MpmRecord,
  OrnamentDefRecord,
  OrnamentRecord,
  PerformanceRecord,
  PoolNoteRecord,
  TemporalSpreadRecord,
} from './document.js';
import {
  ROOT,
  SCHEMA_OF_KIND,
  fresh,
  schemaOf,
  slotNodes,
  type ErasedRow,
  type NodeProperties,
  type Rows,
  type Schema,
  type Slot,
} from './schema.js';

/** A table's rows in table order, with their lookups. */
interface TableLookups {
  readonly rows: readonly (readonly [string, ErasedRow])[];
  readonly lookups: RowLookups;
}

/** Each table's {@link TableLookups}, built once per table. */
const LOOKUPS = new WeakMap<Rows, TableLookups>();

/** The {@link TableLookups} of `fields`. O(rows) the first time, O(1) after. */
function lookupsOf(fields: Rows): TableLookups {
  const known = LOOKUPS.get(fields);
  if (known !== undefined) return known;
  const rows = Object.entries(fields);
  const compiled = { rows, lookups: rowLookups(rows.map(([, row]) => row)) };
  LOOKUPS.set(fields, compiled);
  return compiled;
}

/**
 * Every element of the document under `root`, `root` first, in document order: the position of
 * an element in it is its {@link NodeRef}. O(elements).
 */
function documentOrder(root: DomElement): readonly DomElement[] {
  const order: DomElement[] = [];
  const visit = (element: DomElement): void => {
    order.push(element);
    for (const child of childElementsOf(element)) visit(child);
  };
  visit(root);
  return order;
}

/** The elements of `slot` under `element`, in document order, each with its schema. */
function slotElements(element: DomElement, slot: Slot): readonly [DomElement, Schema][] {
  const found: [DomElement, Schema][] = [];
  const visit = (parent: DomElement): void => {
    for (const child of childElementsOf(parent)) {
      const schema = slot.select(localNameOf(child));
      if (schema !== null) found.push([child, schema]);
      else if (slot.descendants) visit(child);
      if (slot.single && found.length > 0) return;
    }
  };
  visit(element);
  return found;
}

/**
 * What one read gathers beside the record: each element's {@link NodeRef}, and per node the
 * attributes its fields are read from and those read under a name other than their row's own;
 * an empty `refOf` and null for the rest for a read that keeps no layout, whose nodes carry no
 * ref.
 */
interface Reading {
  readonly refOf: ReadonlyMap<DomElement, NodeRef>;
  /** Per node, the qualified names of the attributes its fields are read from. */
  readonly taken: Map<NodeRef, Set<string>> | null;
  /** Per node, the modelled attributes read under a name other than their row's own. */
  readonly names: Map<NodeRef, Map<string, AttributeName>> | null;
  /** The nodes whose text, their element's text before its first element child, a field holds. */
  readonly texts: Set<NodeRef> | null;
}

/** A read that keeps no layout. */
const UNPLACED: Reading = { refOf: new Map(), taken: null, names: null, texts: null };

/**
 * The record node `element` reads as under `schema`. Where `reading` keeps a layout, the
 * attributes a field is read from are kept in it, with the name of each read under a name other
 * than the one the row writes, and the node where a field holds its element's text. O(subtree).
 */
function readNode(element: DomElement, schema: Schema, reading: Reading): NodeProperties {
  const ref = reading.refOf.get(element) ?? null;
  const node: Record<string, unknown> = { kind: schema.kind, ref };
  if (schema.localName === null) node['localName'] = localNameOf(element);
  const { rows, lookups } = lookupsOf(schema.fields);
  const found: (ParsedAttribute | undefined)[] = [];
  scanAttributes(attributesOf(element), namespaceOf(element), lookups, (index, attribute) => {
    found[index] = attribute;
  });
  const { taken, names } = reading;
  for (const [index, [key, row]] of rows.entries()) {
    const attribute = found[index];
    node[key] = decodeField(row.codec, attribute?.value ?? null);
    if (attribute === undefined || ref === null || taken === null || names === null) continue;
    const held = taken.get(ref);
    if (held === undefined) taken.set(ref, new Set([attribute.qualifiedName]));
    else held.add(attribute.qualifiedName);
    if (writtenAs(attribute, row.name)) continue;
    const named = names.get(ref);
    if (named === undefined) names.set(ref, new Map([[row.name, attributeNameOf(attribute)]]));
    else named.set(row.name, attributeNameOf(attribute));
  }
  if (schema.text !== undefined) {
    node[schema.text] = leadingTextOf(element);
    if (ref !== null) reading.texts?.add(ref);
  }
  for (const slot of schema.slots) {
    const children = slotElements(element, slot).map(([child, childSchema]) =>
      readNode(child, childSchema, reading),
    );
    node[slot.key] = slot.single ? (children[0] ?? null) : children;
  }
  // Sound: `node` has the kind and ref every node has, and `localName` where its kind needs one.
  return node as unknown as NodeProperties;
}

/** Why {@link readMpm} has no record for a text. */
export interface MpmReadError {
  readonly kind: 'notWellFormed';
  /** The XML parser's message. */
  readonly message: string;
}

const LAYOUT: unique symbol = Symbol('MpmLayout');

/** The refs of a node's record children, by slot key, in the order the document has them. */
type SlotRefs = ReadonlyMap<string, readonly (NodeRef | null)[]>;

/**
 * What {@link writeMpm} needs beyond a record to write it as a document: everything the record
 * does not model. Opaque: only {@link readMpm} makes one.
 */
export interface MpmLayout {
  readonly [LAYOUT]: {
    /** The document read, every attribute a field was read from taken out. */
    readonly skeleton: string;
    /** Per node, the modelled attributes read under a name other than their row's own. */
    readonly names: ReadonlyMap<NodeRef, ReadonlyMap<string, AttributeName>>;
    /** Every node read, by ref, with the refs of its slots' nodes. */
    readonly slots: ReadonlyMap<NodeRef, SlotRefs>;
  };
}

/** A document read: its record, and the layout that writes it back. */
export interface MpmRead {
  readonly record: MpmRecord;
  readonly layout: MpmLayout;
}

/** The tree `text` parses to, and each element's {@link NodeRef}. */
function parseWithRefs(
  text: string,
): Result<{ readonly root: Element; readonly order: readonly Element[] }, MpmReadError> {
  let root: Element;
  try {
    root = new Builder().build(text).getRootElement();
  } catch (cause) {
    // `Builder` throws its own `ParsingException` for a document with no root element, and lets
    // `@xmldom/xmldom`'s `ParseError` escape for a fatal parser error; both mean the same here.
    return err({
      kind: 'notWellFormed',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  }
  return ok({ root, order: treeOrder(root) });
}

/**
 * Every element of the tree under `root`, `root` first, in document order, as
 * {@link documentOrder} orders a parsed one. O(elements).
 */
function treeOrder(root: Element): readonly Element[] {
  const order: Element[] = [];
  const visit = (element: Element): void => {
    order.push(element);
    for (const child of element.getChildElements()) visit(child);
  };
  visit(root);
  return order;
}

/** The record `root` reads as under `reading`. */
function readRoot(root: DomElement, reading: Reading): MpmRecord {
  // Sound: `ROOT` reads the properties `MpmRecord` declares, and each schema its slots reach
  // reads those of the node type its slot holds (`document.ts` mirrors the schemas here).
  return readNode(root, ROOT, reading) as unknown as MpmRecord;
}

/** Every node of the record under `node`, `node` included, with its slots' refs. O(nodes). */
function slotRefsByRef(node: NodeProperties, into: Map<NodeRef, SlotRefs>): void {
  const { slots } = schemaOf(node);
  if (node.ref !== null)
    into.set(
      node.ref,
      new Map(slots.map((slot) => [slot.key, slotNodes(node, slot).map((child) => child.ref)])),
    );
  for (const slot of slots) for (const child of slotNodes(node, slot)) slotRefsByRef(child, into);
}

/**
 * Read an MPM document into its record and layout.
 *
 * Validation is XML well-formedness only, as `parseMpmDocument`'s: a root of any name reads as
 * a document whose performances are its `<performance>` children. An attribute whose text does
 * not spell a value of its row's domain is not refused; the record holds it as a `Malformed`
 * field, the attribute-level error, for each reader to apply its own rule to.
 *
 * Postconditions: `writeMpm(record, layout)` is the document read, but for spelling and
 * attribute order: the same elements in the same order with the same text between them, and on
 * each the same attributes with the same values. Read again, it reads as `record`. O(text).
 */
export function readMpm(text: string): Result<MpmRead, MpmReadError> {
  const parsed = parseLaidOut(text);
  if (!parsed.ok) return parsed;
  const root = parsed.value;
  const names = new Map<NodeRef, Map<string, AttributeName>>();
  const taken = new Map<NodeRef, Set<string>>();
  const texts = new Set<NodeRef>();
  const refOf = new Map(documentOrder(root).map((element, index) => [element, nodeRef(index)]));
  const record = readRoot(root, { refOf, taken, names, texts });
  const slots = new Map<NodeRef, SlotRefs>();
  slotRefsByRef(record as unknown as NodeProperties, slots);
  // The document laid out in the order `refOf` numbers it, so that an element's index is its ref.
  const skeleton = laidOutText(
    layOutDocument(root, {
      attribute: (index, attribute) => {
        const read = taken.get(nodeRef(index));
        return read === undefined || !read.has(attribute.qualifiedName);
      },
      leadingText: (index) => !texts.has(nodeRef(index)),
    }),
    0,
    '',
  );
  return ok({ record, layout: { [LAYOUT]: { skeleton, names, slots } } });
}

/**
 * The record {@link readMpm} reads `text` as, every ref null, without the layout: for a reader
 * that never writes the document back. O(text).
 */
export function readMpmRecord(text: string): Result<MpmRecord, MpmReadError> {
  const parsed = parseLaidOut(text);
  if (!parsed.ok) return parsed;
  return ok(readRoot(parsed.value, UNPLACED));
}

/** The record node each kind {@link readElement} reads names. */
interface NodeOfKind {
  readonly map: MapRecord;
  readonly header: HeaderRecord;
  readonly performance: PerformanceRecord;
  readonly distribution: DistributionRecord;
  readonly ornament: OrnamentRecord;
  readonly ornamentDef: OrnamentDefRecord;
  readonly temporalSpread: TemporalSpreadRecord;
  readonly dynamicsGradient: DynamicsGradientRecord;
  readonly note: PoolNoteRecord;
}

/**
 * The record node `element` reads as under the schema of `kind`: what {@link readMpm} reads
 * for it inside a document, every ref null. `element` is left as it is.
 *
 * Precondition: `element` is an element of `kind`, a map of any name for `'map'`, a
 * `distribution.*` element for `'distribution'`, an ornament's pool `<note>` for `'note'`.
 * O(subtree).
 */
export function readElement<K extends keyof NodeOfKind>(element: Element, kind: K): NodeOfKind[K] {
  const schema = SCHEMA_OF_KIND.get(kind);
  if (schema === undefined) throw new Error(`no schema reads a node of kind ${kind}`);
  const parsed = parseLaidOut(element.toXML());
  // A tree's serialization is well formed.
  if (!parsed.ok) throw new Error(`a tree's text does not parse: ${parsed.error.message}`);
  // Sound: the schema of `kind` reads the properties of `NodeOfKind[K]` (`document.ts`).
  return readNode(parsed.value, schema, UNPLACED) as unknown as NodeOfKind[K];
}

/**
 * The text of the element `node` is written as when meico writes a new one of its kind, in the
 * MPM namespace with its fields in table order and its children left out: how a diagnostic
 * quotes an instruction or a pool note. O(fields).
 */
export function elementTextOf(node: InstructionRecord | PoolNoteRecord): string {
  const properties = node as unknown as NodeProperties;
  const schema = schemaOf(properties);
  const element = new Element(schema.localName ?? (properties.localName as string), MPM_NAMESPACE);
  for (const [key, row] of Object.entries(schema.fields)) {
    const text = writtenText(row.codec, properties[key] as never);
    if (text !== undefined) element.addAttribute(newAttribute(row.name, text));
  }
  return element.toXML();
}

/** Every ref the record under `node` holds, `node`'s included. O(nodes). */
function refsOf(node: NodeProperties, into: Set<NodeRef>): void {
  if (node.ref !== null) into.add(node.ref);
  for (const slot of schemaOf(node).slots)
    for (const child of slotNodes(node, slot)) refsOf(child, into);
}

/** The state of one {@link writeMpm} call: the skeleton it fills, and the layout's names. */
interface Fill {
  readonly order: readonly Element[];
  readonly layout: MpmLayout[typeof LAYOUT];
}

/**
 * The refs of `ref`'s slot `key` as read. Precondition: the layout read a node with `ref`, of a
 * kind with that slot.
 */
function laidOutRefs(fill: Fill, ref: NodeRef, key: string): readonly (NodeRef | null)[] {
  const refs = fill.layout.slots.get(ref)?.get(key);
  if (refs === undefined) throw new Error(`the layout read no slot ${key} of node ${String(ref)}`);
  return refs;
}

/** Put `element` right before `successor`, or last in `container` where there is none. */
function insertBefore(element: Element, successor: Element | null, container: Element): void {
  const parent = successor?.getParent() ?? null;
  if (successor === null || parent === null) container.appendChild(element);
  else parent.insertChild(element, parent.indexOf(successor));
}

/**
 * The positions in `order` of a longest strictly increasing run of its numbers, null entries
 * left out: of the record children of a slot, by the position each had among the slot's nodes
 * as read, the most that can keep their places, the rest being moved. Patience sorting, with the
 * run read back from its last element. O(n log n).
 */
function longestIncreasingRun(order: readonly (number | null)[]): ReadonlySet<number> {
  // `tails[k]` is the position of the least last number of an increasing run of length k + 1.
  const tails: number[] = [];
  const before: (number | null)[] = order.map(() => null);
  order.forEach((value, position) => {
    if (value === null) return;
    const length = lowerBoundBy(tails, (tail) => numberOrThrow(order, tail), value);
    before[position] = length === 0 ? null : elementAt(tails, length - 1, 'a run tail');
    tails[length] = position;
  });
  const run = new Set<number>();
  for (let at = tails.at(-1) ?? null; at !== null; at = optionAt(before, at, 'a run link'))
    run.add(at);
  return run;
}

/** The number at `position` of `order`. Precondition: it is not null. */
function numberOrThrow(order: readonly (number | null)[], position: number): number {
  const value = optionAt(order, position, 'a run position');
  if (value === null) throw new Error(`a run holds the empty position ${String(position)}`);
  return value;
}

/**
 * Append every field `node` holds to the laid-out `element`, in table order, each under the
 * name it was read under, and put its text first in it. O(fields × attributes).
 */
function writeFields(element: Element, schema: Schema, node: NodeProperties, fill: Fill): void {
  const names = node.ref === null ? undefined : fill.layout.names.get(node.ref);
  for (const [key, row] of Object.entries(schema.fields)) {
    const text = writtenText(row.codec, node[key] as never);
    if (text === undefined) continue;
    putField(element, row.name, names?.get(row.name), text);
  }
  writeText(element, schema, node);
}

/**
 * Put the text `node` holds, where its kind has one, first in `element`: in a laid-out element,
 * where the text the layout left out of it stood; in a new one, before its children. Nothing for
 * an empty text. O(text).
 */
function writeText(element: Element, schema: Schema, node: NodeProperties): void {
  if (schema.text === undefined) return;
  // Sound: a schema's text key holds a string (`document.ts`).
  const text = node[schema.text] as string;
  if (text !== '') element.insertChild(new Text(text), 0);
}

/** A new element for `node`, as meico writes a new element of its kind. O(subtree). */
function createElement(node: NodeProperties, schema: Schema, fill: Fill): Element {
  const localName = schema.localName ?? (node.localName as string);
  const element = new Element(localName, MPM_NAMESPACE);
  const rows = schema.writeFields?.(localName) ?? schema.fields;
  for (const [key, row] of Object.entries(rows)) {
    const value = node[key] ?? row.writeDefault ?? null;
    const text = encodeField(row.codec, value as never);
    if (text !== undefined) element.addAttribute(newAttribute(row.name, text));
  }
  writeText(element, schema, node);
  writeSlots(element, schema, node, fill);
  return element;
}

/**
 * Bring the children of `element` in each slot of `schema` to what `node` holds
 * ({@link writeSlot}). The slots that lead are written after the others, so that the first element
 * of the later slots, which a leading slot's new node goes right before, is in its place.
 * O(subtree + n log n) for a slot of n children.
 */
function writeSlots(element: Element, schema: Schema, node: NodeProperties, fill: Fill): void {
  const firsts = schema.slots
    .filter((slot) => slot.leads !== true)
    .map((slot) => writeSlot(element, slot, node, fill, null));
  schema.slots
    .filter((slot) => slot.leads === true)
    .reduceRight<Element | null>(
      (after, slot) => writeSlot(element, slot, node, fill, after),
      firsts.find((first) => first !== null) ?? null,
    );
}

/**
 * Bring the children of `element` in `slot` to what `node` holds: of the children the slot held
 * as read, a longest run the record keeps in the document's order keeps its places, and every
 * other child, a new one included, is put right before its record successor, or, where it has
 * none, right before `after`, or last in `element` where `after` is null, as `writeMsm` places
 * one. The children are placed from the last, so each successor is in place before the child put
 * before it. Returns the element of the slot's first child; `after` where the slot holds none.
 * O(subtree + n log n) for n children.
 */
function writeSlot(
  element: Element,
  slot: Slot,
  node: NodeProperties,
  fill: Fill,
  after: Element | null,
): Element | null {
  const laidOut = new Map(
    (node.ref === null ? [] : laidOutRefs(fill, node.ref, slot.key)).map(
      (ref, index) => [ref, index] as const,
    ),
  );
  const children = slotNodes(node, slot);
  const kept = longestIncreasingRun(
    children.map((child) => (child.ref === null ? null : (laidOut.get(child.ref) ?? null))),
  );
  let successor = after;
  for (const [position, child] of [...children.entries()].reverse()) {
    const childSchema = schemaOf(child);
    let childElement: Element;
    if (child.ref === null) {
      childElement = createElement(child, childSchema, fill);
      insertBefore(childElement, successor, element);
    } else {
      childElement = elementAt(fill.order, child.ref, 'the layout of a record node');
      if (!kept.has(position)) {
        childElement.detach();
        insertBefore(childElement, successor, element);
      }
      writeNode(childElement, childSchema, child, fill);
    }
    successor = childElement;
  }
  return successor;
}

/** Fill the laid-out `element` and its subtree with what `node` says. O(subtree). */
function writeNode(element: Element, schema: Schema, node: NodeProperties, fill: Fill): void {
  writeFields(element, schema, node, fill);
  writeSlots(element, schema, node, fill);
}

/**
 * Write `record` as text through `layout`, the layout {@link readMpm} returned with the record
 * this one was edited from, or as a new document where there is no layout.
 *
 * Every field is written from the record, in its codec's spelling (`writtenText`), after the
 * element's unmodelled attributes and in table order, under the name it was read under; a
 * null field is no attribute. A node's text, an author's name or a comment, is written first in
 * its element, escaped by `escapeTextValue`, and nothing for an empty one. What the record does
 * not model is written as it was read: the names of the elements, their unmodelled attributes and
 * elements, and the text between them.
 * A node removed from the record removes its element, and only it, as meico's `removeChild`
 * does; a node with no ref is written as meico writes a new element of its kind, attributes in
 * table order with each row's `writeDefault` for a null field and no whitespace, right before
 * its record successor in its slot, or last in its container where it has none, as meico appends
 * a part, a map or a style collection; a new `<metadata>`, whose slot leads, right before the
 * first performance where there is one. A laid-out node the record moves is moved likewise; of
 * the nodes a slot held as read, a longest run the record keeps in the document's order stays in
 * place, so a node moved alone is the only element that moves.
 *
 * With no layout, every node is written as a new one, whatever ref it carries: the document is the
 * root element alone, in the MPM namespace, every element written as meico writes a new element of
 * its kind.
 *
 * Preconditions: with a layout, every ref in `record` is one the layout read, on a node of the
 * kind read, and none occurs twice. No node the record keeps was read inside
 * the element of one it removes, as a map nested in an entry of another is. A new distribution
 * carries only the fields of its own family's table.
 * Postcondition: read again, the text reads as `record`, refs aside, where each field holds a
 * value its codec decodes from its own encoding, each text one `parsedTextValue` keeps as it is,
 * and a new node's null field whose row has a `writeDefault` holds that default.
 * O(text + nodes × fields).
 */
export function writeMpm(record: MpmRecord, layout?: MpmLayout): string {
  // Sound: a record is a tree of nodes, as `writtenTree` states.
  if (layout === undefined)
    return createElement(fresh(record as unknown as NodeProperties), ROOT, NEW_DOCUMENT).toXML();
  return writtenTree(record, layout).root.toXML();
}

/** What {@link createElement} writes a document with no layout through: no element read. */
const NEW_DOCUMENT: Fill = {
  order: [],
  layout: { skeleton: '', names: new Map(), slots: new Map() },
};

/** The tree {@link writeMpm} serializes, and the skeleton's elements in document order. */
function writtenTree(
  record: MpmRecord,
  layout: MpmLayout,
): { readonly root: Element; readonly order: readonly Element[] } {
  const fields = layout[LAYOUT];
  const parsed = parseWithRefs(fields.skeleton);
  // The skeleton is a tree's serialization; parsing is deterministic.
  if (!parsed.ok) throw new Error(`the layout's skeleton does not parse: ${parsed.error.message}`);
  const { root, order } = parsed.value;
  // Sound: a record is a tree of nodes, each with the kind and ref `NodeProperties` names and
  // its slots under the keys its schema gives them.
  const kept = new Set<NodeRef>();
  refsOf(record as unknown as NodeProperties, kept);
  for (const ref of fields.slots.keys())
    if (!kept.has(ref)) elementAt(order, ref, 'the layout of a record node').detach();
  writeNode(root, ROOT, record as unknown as NodeProperties, { order, layout: fields });
  return { root, order };
}

/** One element of the document {@link writeMpm} writes, as plain data. */
export interface DocumentElement {
  /** The ref of the element as read; null for an element the record adds. */
  readonly ref: NodeRef | null;
  readonly localName: string;
  /** The position of the element's parent in the same list; null for the root. */
  readonly parent: number | null;
  /** The position among the parent's element children; 0 for the root. */
  readonly index: number;
  /**
   * `@id` in no namespace, the element's own or the XML namespace, in that priority, as the
   * three-namespace lookup of `xml/tree.ts` finds it; null where the element carries none.
   */
  readonly id: string | null;
}

/**
 * Every element of the document `writeMpm(record, layout)` writes, the root first, in document
 * order, each after its parent. Preconditions: those of {@link writeMpm}.
 * O(text + nodes × fields).
 */
export function documentElements(record: MpmRecord, layout: MpmLayout): readonly DocumentElement[] {
  const { root, order } = writtenTree(record, layout);
  const refOf = new Map(order.map((element, index) => [element, nodeRef(index)] as const));
  const elements: DocumentElement[] = [];
  const visit = (element: Element, parent: number | null, index: number): void => {
    const position = elements.length;
    elements.push({
      ref: refOf.get(element) ?? null,
      localName: element.getLocalName(),
      parent,
      index,
      id: attributeOf(element, 'id')?.getValue() ?? null,
    });
    element
      .getChildElements()
      .toArray()
      .forEach((child, childIndex) => {
        visit(child, position, childIndex);
      });
  };
  visit(root, null, 0);
  return elements;
}
