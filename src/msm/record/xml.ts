/**
 * The XML adapter of the MSM record: {@link readMsm} reads text into a record and its layout,
 * {@link writeMsm} writes a record through a layout.
 *
 * The record holds every attribute the tables of `tables.ts` model, as a value. The layout holds
 * the rest of the document, each piece where the document puts it: the elements the record does
 * not model (the headers, anything outside a `<global>`, `<part>` or `<dated>` the record reads),
 * the attributes it does not model, and the text between elements. Neither holds a value's
 * spelling or an element's attribute order: `writeMsm` writes each field in its codec's spelling
 * (`writtenText`), after the element's unmodelled attributes, in table order.
 *
 * Each row finds its attribute as meico's readers do (`attributeLookup.ts`), and the layout keeps
 * the name of one found under a name other than the row's own, so that it is written back under
 * it. An attribute no row finds is the layout's.
 */
import type { AttributeCodec } from '../../xml/attributeTable.js';
import { Attribute, Builder, Element, type XomNode } from '../../xml/XomTypes.js';
import {
  attributeNameOf,
  putField,
  rowLookups,
  scanAttributes,
  writtenAs,
  type AttributeLookup,
  type AttributeName,
  type RowLookups,
} from '../../xml/attributeLookup.js';
import { elementAt, err, ok, type Result } from '../../prelude/index.js';
import {
  decodeField,
  encodeField,
  nodeRef,
  writtenText,
  type FieldsOf,
  type NodeRef,
} from '../../fields/fields.js';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmGlobalRecord,
  MsmMapRecord,
  MsmPartRecord,
  MsmRecord,
} from './document.js';
import { MSM_TABLE, PART_TABLE, entryTable, type ENTRY_TABLE } from './tables.js';

/** A table row with its value type erased, so that one walk reads every table. */
interface ErasedRow {
  readonly name: string;
  readonly codec: AttributeCodec<never>;
  readonly lookup: AttributeLookup;
}

/** An attribute table with its value types erased. */
type Rows = Readonly<Record<string, ErasedRow>>;

/**
 * How a table reads an element into a node: its rows' keys and rows in table order, their
 * lookups, and the node's template, every field null.
 */
interface TableRead {
  readonly keys: readonly string[];
  readonly rows: readonly ErasedRow[];
  /** Each row with its key, in table order: what the writer walks. */
  readonly fields: readonly (readonly [string, ErasedRow])[];
  readonly lookups: RowLookups;
  readonly template: Readonly<Record<string, unknown>>;
}

/**
 * The {@link TableRead} of `rows` for nodes shaped as `shape` makes them from the fields an
 * element without attributes holds. O(rows).
 */
function tableRead(
  rows: Rows,
  shape: (absent: Readonly<Record<string, null>>) => Readonly<Record<string, unknown>>,
): TableRead {
  const keys = Object.keys(rows);
  const ordered = Object.values(rows);
  return {
    keys,
    rows: ordered,
    fields: Object.entries(rows),
    lookups: rowLookups(ordered),
    // [knowledge] Built whole and copied by spread, never key by key: V8 turns an object that
    // gains more than a dozen properties by computed-key stores into a hash table, which makes a
    // node several times slower to build and to read.
    template: shape(Object.fromEntries(keys.map((key) => [key, null] as const))),
  };
}

/** Sound: every table of `tables.ts` is a record of rows, each with a name and a codec. */
function rowsOf(table: object): Rows {
  return table as Rows;
}

/** The node kinds {@link readMsm} reads, by the slot they fill. */
type Node =
  MsmRecord | MsmGlobalRecord | MsmPartRecord | MsmDatedRecord | MsmMapRecord | MsmEntryRecord;

const MSM_READ = tableRead(rowsOf(MSM_TABLE), (absent) => ({
  kind: 'msm',
  ref: null,
  localName: '',
  ...absent,
  global: null,
  parts: [],
}));

const PART_READ = tableRead(rowsOf(PART_TABLE), (absent) => ({
  kind: 'part',
  ref: null,
  ...absent,
  dated: null,
}));

const ENTRY_READS = new Map<Rows, TableRead>();

/** The {@link TableRead} of an entry named `localName`, built once per table. */
function entryRead(localName: string): TableRead {
  const rows = rowsOf(entryTable(localName));
  const known = ENTRY_READS.get(rows);
  if (known !== undefined) return known;
  const read = tableRead(rows, (absent) => ({
    kind: 'entry',
    ref: null,
    localName: '',
    ...absent,
    children: [],
  }));
  ENTRY_READS.set(rows, read);
  return read;
}

/** How one read goes: each element's ref, empty for an unplaced read, and what it gathers. */
interface Reading {
  readonly refOf: ReadonlyMap<Element, NodeRef>;
  /**
   * Per node, the attributes read under a name other than their row's own, by row name; null for
   * a read that keeps no layout, which takes no attribute out of its element either.
   */
  readonly names: Map<NodeRef, Map<string, AttributeName>> | null;
}

/**
 * A new node of `read`'s template holding every field `element` carries an attribute for, for
 * the caller to complete. Where `reading` keeps a layout, every attribute a field is read from is
 * taken out of `element`, and its name kept where it is not the one its row writes.
 * O(attributes + rows).
 */
function readNode(element: Element, read: TableRead, reading: Reading): Record<string, unknown> {
  // [knowledge] One spread of the template, then a store per property: a second spread in the
  // same literal copies key by key and cost a third of reading a score note.
  const node: Record<string, unknown> = { ...read.template };
  const { names } = reading;
  const taken: Attribute[] | null = names === null ? null : [];
  scanAttributes(element, read.lookups, (index, attribute) => {
    const row = elementAt(read.rows, index, 'a table row');
    node[elementAt(read.keys, index, 'a table key')] = decodeField(row.codec, attribute.getValue());
    if (taken === null) return;
    taken.push(attribute);
    if (writtenAs(attribute, row.name)) return;
    const ref = reading.refOf.get(element);
    if (ref === undefined) return;
    const held = names?.get(ref);
    if (held === undefined) names?.set(ref, new Map([[row.name, attributeNameOf(attribute)]]));
    else held.set(row.name, attributeNameOf(attribute));
  });
  if (taken !== null) for (const attribute of taken) element.removeAttribute(attribute);
  return node;
}

/** The element children of `element`, in document order. */
function childElements(element: Element, localName?: string): readonly Element[] {
  return element.getChildElements(localName).toArray();
}

/** The first element child of `element` named `localName`, or null. */
function firstChild(element: Element, localName: string): Element | null {
  return element.getFirstChildElement(localName);
}

function refOf(element: Element, reading: Reading): NodeRef | null {
  return reading.refOf.get(element) ?? null;
}

function readEntry(element: Element, reading: Reading): MsmEntryRecord {
  const localName = element.getLocalName();
  const node = readNode(element, entryRead(localName), reading);
  node['ref'] = refOf(element, reading);
  node['localName'] = localName;
  node['children'] = childElements(element).map((child) => readEntry(child, reading));
  // Sound: the entry template holds a field per row of the entry table, as `MsmEntryRecord` does.
  return node as unknown as MsmEntryRecord;
}

function readMap(element: Element, reading: Reading): MsmMapRecord {
  return {
    kind: 'map',
    ref: refOf(element, reading),
    localName: element.getLocalName(),
    entries: childElements(element).map((child) => readEntry(child, reading)),
  };
}

function readDated(element: Element | null, reading: Reading): MsmDatedRecord | null {
  if (element === null) return null;
  return {
    kind: 'dated',
    ref: refOf(element, reading),
    maps: childElements(element).map((child) => readMap(child, reading)),
  };
}

function readGlobal(element: Element | null, reading: Reading): MsmGlobalRecord | null {
  if (element === null) return null;
  return {
    kind: 'global',
    ref: refOf(element, reading),
    dated: readDated(firstChild(element, 'dated'), reading),
  };
}

function readPart(element: Element, reading: Reading): MsmPartRecord {
  const node = readNode(element, PART_READ, reading);
  node['ref'] = refOf(element, reading);
  node['dated'] = readDated(firstChild(element, 'dated'), reading);
  // Sound: the part template holds a field per row of the part table, as `MsmPartRecord` does.
  return node as unknown as MsmPartRecord;
}

/** The record `root` reads as, under `reading`. */
function readRoot(root: Element, reading: Reading): MsmRecord {
  const node = readNode(root, MSM_READ, reading);
  node['ref'] = refOf(root, reading);
  node['localName'] = root.getLocalName();
  node['global'] = readGlobal(firstChild(root, 'global'), reading);
  node['parts'] = childElements(root, 'part').map((part) => readPart(part, reading));
  // Sound: the root template holds a field per row of the root table, as `MsmRecord` does.
  return node as unknown as MsmRecord;
}

/** Why {@link readMsm} has no record for a text. */
export interface MsmReadError {
  readonly kind: 'notWellFormed';
  /** The XML parser's message. */
  readonly message: string;
}

const LAYOUT: unique symbol = Symbol('MsmLayout');

/**
 * What {@link writeMsm} needs beyond a record to write it as a document: everything the record
 * does not model. Opaque: only {@link readMsm} makes one.
 */
export interface MsmLayout {
  readonly [LAYOUT]: {
    /** The document read, every attribute a field was read from taken out. */
    readonly skeleton: string;
    /** The ref of every node read. */
    readonly nodes: readonly NodeRef[];
    /** Per node, the attributes read under a name other than their row's own, by row name. */
    readonly names: ReadonlyMap<NodeRef, ReadonlyMap<string, AttributeName>>;
    /** Per map, how many of its first entries lead its element ({@link withMapsOrdered}). */
    readonly ordered: ReadonlyMap<NodeRef, number>;
  };
}

/**
 * `layout`, writing each map of `ordered` as meico's `GenericMap` orders a map it indexes: the
 * elements of the record map's first `ordered.get(map)` entries first, in record order, new ones
 * among them, and every other node of the map after them, text included, in the order
 * {@link writeMsm} leaves it in. A map ordered by `layout` already is ordered by `ordered`
 * instead.
 *
 * Precondition: each key of `ordered` is the ref of a map `layout` read, and its count is at
 * most the entries of the map the record written holds. O(maps of `ordered`).
 */
export function withMapsOrdered(
  layout: MsmLayout,
  ordered: ReadonlyMap<NodeRef, number>,
): MsmLayout {
  const inner = layout[LAYOUT];
  return { [LAYOUT]: { ...inner, ordered: new Map([...inner.ordered, ...ordered]) } };
}

/** A document read: its record, and the layout that writes it back. */
export interface MsmRead {
  readonly record: MsmRecord;
  readonly layout: MsmLayout;
}

/**
 * Every element of the tree under `root`, `root` first, in document order: the position of an
 * element in it is its {@link NodeRef}. O(elements).
 */
function documentOrder(root: Element): readonly Element[] {
  const order: Element[] = [];
  const visit = (element: Element): void => {
    order.push(element);
    for (const child of element.getChildElements()) visit(child);
  };
  visit(root);
  return order;
}

/** The tree `text` parses to, and its elements in document order. */
function parse(
  text: string,
): Result<{ readonly root: Element; readonly order: readonly Element[] }, MsmReadError> {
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
  return ok({ root, order: documentOrder(root) });
}

/** The record nodes under `node`, `node` included, in record order. */
function childrenOf(node: Node): readonly Node[] {
  switch (node.kind) {
    case 'msm':
      return node.global === null ? node.parts : [node.global, ...node.parts];
    case 'global':
    case 'part':
      return node.dated === null ? [] : [node.dated];
    case 'dated':
      return node.maps;
    case 'map':
      return node.entries;
    case 'entry':
      return node.children;
  }
}

/** Every ref the record under `node` holds, `node`'s included. O(nodes). */
function refsOf(node: Node, into: NodeRef[]): void {
  if (node.ref !== null) into.push(node.ref);
  for (const child of childrenOf(node)) refsOf(child, into);
}

/**
 * Read an MSM document into its record and layout.
 *
 * Validation is XML well-formedness only: a root of any name reads as a document whose global
 * environment is its first `<global>` child and whose parts are its `<part>` children; the
 * record holds the root's name for a caller that requires `msm`. An attribute whose text does
 * not spell a value of its row's domain is not refused; the record holds it as a `Malformed`
 * field, the attribute-level error, for each reader to apply its own rule to.
 *
 * Postconditions: `writeMsm(record, layout)` is the document read, but for spelling and
 * attribute order: the same elements in the same order with the same text between them, and on
 * each the same attributes with the same values. Read again, it reads as `record`. O(text).
 */
export function readMsm(text: string): Result<MsmRead, MsmReadError> {
  const parsed = parse(text);
  if (!parsed.ok) return parsed;
  const { root, order } = parsed.value;
  const names = new Map<NodeRef, Map<string, AttributeName>>();
  const record = readRoot(root, {
    refOf: new Map(order.map((element, index) => [element, nodeRef(index)] as const)),
    names,
  });
  const nodes: NodeRef[] = [];
  refsOf(record, nodes);
  return ok({
    record,
    layout: { [LAYOUT]: { skeleton: root.toXML(), nodes, names, ordered: new Map() } },
  });
}

/**
 * The record {@link readMsm} reads `text` as, every ref null, without the layout: for a reader
 * that never writes the document back. O(text).
 */
export function readMsmRecord(text: string): Result<MsmRecord, MsmReadError> {
  const parsed = parse(text);
  if (!parsed.ok) return parsed;
  return ok(readMsmElement(parsed.value.root));
}

/**
 * The record the document under `root` reads as, every ref null: what {@link readMsm} reads for
 * the text of `root`, for a reader that holds a tree rather than a text. `root` is left as it is.
 * O(subtree).
 */
export function readMsmElement(root: Element): MsmRecord {
  return readRoot(root, { refOf: new Map(), names: null });
}

/**
 * The record the MSM entry `element` reads as, every ref null, its element children read as
 * entries: what {@link readMsmElement} reads for an element in a map. `element` is left as it is.
 * O(subtree).
 */
export function readMsmEntry(element: Element): MsmEntryRecord {
  return readEntry(element, { refOf: new Map(), names: null });
}

/**
 * A new entry named `localName`, holding `fields` and null in every other field, with no
 * children and no ref: an entry `writeMsm` writes as a new element. O(fields of the table).
 */
export function msmEntry(
  localName: string,
  fields: Partial<FieldsOf<typeof ENTRY_TABLE>>,
): MsmEntryRecord {
  return { ...(entryRead(localName).template as MsmEntryRecord), localName, ...fields };
}

/**
 * A new element for `entry` alone, in no namespace: its fields in table order, each in its
 * codec's spelling or as it was read where malformed (`writtenText`), and its children, each such
 * an element. O(subtree).
 */
export function entryElement(entry: MsmEntryRecord): Element {
  const element = new Element(entry.localName);
  writeFields(element, entry, writtenText);
  for (const child of entry.children) element.appendChild(entryElement(child));
  return element;
}

/**
 * A new element for `map` alone, in no namespace, holding an {@link entryElement} per entry, in
 * order. O(subtree).
 */
export function mapElement(map: MsmMapRecord): Element {
  const element = new Element(map.localName);
  for (const entry of map.entries) element.appendChild(entryElement(entry));
  return element;
}

/** The table read `node`'s fields are written with; null for a node that holds none. */
function tableOfNode(node: Node): TableRead | null {
  switch (node.kind) {
    case 'msm':
      return MSM_READ;
    case 'part':
      return PART_READ;
    case 'entry':
      return entryRead(node.localName);
    case 'global':
    case 'dated':
    case 'map':
      return null;
  }
}

/** The local name of the element `node` is written as. */
function localNameOf(node: Node): string {
  switch (node.kind) {
    case 'msm':
    case 'map':
    case 'entry':
      return node.localName;
    case 'global':
    case 'part':
    case 'dated':
      return node.kind;
  }
}

/** Sound: every field of a node is the value of its row's codec, a malformed text, or null. */
function fieldOf(node: Node, key: string): never {
  return (node as unknown as Readonly<Record<string, unknown>>)[key] as never;
}

/**
 * Append every field `node` holds to `element`, in table order, each under the name `names`
 * gives its row, or the row's own. O(fields).
 */
function writeFields(
  element: Element,
  node: Node,
  spell: typeof writtenText,
  names?: ReadonlyMap<string, AttributeName>,
): void {
  const table = tableOfNode(node);
  if (table === null) return;
  for (const [key, row] of table.fields) {
    const text = spell(row.codec, fieldOf(node, key));
    if (text === undefined) continue;
    putField(element, row.name, names?.get(row.name), text);
  }
}

/**
 * The text of the element `entry` is read from as a diagnostic quotes it: its local name in no
 * namespace and its fields in table order, each as `writeMsm` writes it; its children and the
 * attributes the record does not model are left out. O(fields).
 */
export function entryText(entry: MsmEntryRecord): string {
  const element = new Element(entry.localName);
  writeFields(element, entry, writtenText);
  return element.toXML();
}

/** The state of one {@link writeMsm} call: the skeleton's elements, and the layout's names and orders. */
interface Fill {
  readonly order: readonly Element[];
  readonly names: ReadonlyMap<NodeRef, ReadonlyMap<string, AttributeName>>;
  readonly ordered: ReadonlyMap<NodeRef, number>;
}

/**
 * Bring the element children of `element` that are record nodes to what `node` holds, and return
 * their elements in record order. A laid-out child keeps its place while the record keeps the
 * document's order, and is moved right before its record successor otherwise, or to the end
 * where it has none; a new child is put there too. O(subtree).
 */
function writeChildren(element: Element, node: Node, fill: Fill): readonly Element[] {
  const children = childrenOf(node);
  const elements: Element[] = [];
  const kept = new Set<Element>();
  let reached = Infinity;
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const child = elementAt(children, index, 'a record child');
    if (child.ref === null) {
      elements.push(createElement(child, fill));
      continue;
    }
    const childElement = elementAt(fill.order, child.ref, 'the layout of a record node');
    if (childElement.getParent() !== element) childElement.detach();
    else if (child.ref < reached) {
      reached = child.ref;
      kept.add(childElement);
    }
    writeNode(childElement, child, fill);
    elements.push(childElement);
  }
  elements.reverse();
  element.reorderChildren(placed(element, elements, kept));
  return elements;
}

/**
 * The child nodes of `element` once `elements`, its record children in record order, are in
 * place: each of `kept` where it is, every other one right before the next record child kept
 * after it, or last where none is, and every node that is no record child where it is.
 * O(children).
 */
function placed(
  element: Element,
  elements: readonly Element[],
  kept: ReadonlySet<Element>,
): readonly XomNode[] {
  const before = new Map<Element, readonly Element[]>();
  let pending: Element[] = [];
  for (const child of elements) {
    if (!kept.has(child)) pending.push(child);
    else {
      before.set(child, pending);
      pending = [];
    }
  }
  const moved = new Set(elements.filter((child) => !kept.has(child)));
  const nodes: XomNode[] = [];
  for (let index = 0; index < element.getChildCount(); index += 1) {
    const child = element.getChild(index);
    if (child instanceof Element && moved.has(child)) continue;
    const run = child instanceof Element ? before.get(child) : undefined;
    if (run !== undefined) nodes.push(...run);
    nodes.push(child);
  }
  nodes.push(...pending);
  return nodes;
}

/** A new element for `node`, in no namespace, holding its fields and children. O(subtree). */
function createElement(node: Node, fill: Fill): Element {
  const element = new Element(localNameOf(node));
  writeFields(element, node, encodeField);
  writeChildren(element, node, fill);
  return element;
}

/**
 * Fill the laid-out `element` and its subtree with what `node` says, and bring the children
 * the layout orders to its front. O(subtree).
 */
function writeNode(element: Element, node: Node, fill: Fill): void {
  const names = node.ref === null ? undefined : fill.names.get(node.ref);
  writeFields(element, node, writtenText, names);
  const children = writeChildren(element, node, fill);
  const leading = node.ref === null ? undefined : fill.ordered.get(node.ref);
  if (leading !== undefined) element.reorderChildren(children.slice(0, leading));
}

/**
 * Write `record` as text through `layout`, the layout {@link readMsm} returned with the record
 * this one was edited from.
 *
 * Every field is written from the record, in its codec's spelling (`writtenText`), after the
 * element's unmodelled attributes and in table order, under the name it was read under; a null
 * field is no attribute. What the record does not model is written as it was read: the names of
 * the elements, their unmodelled attributes and elements, and the text between them. A node
 * removed from the record removes its
 * element; a node with no ref is written as a new element in no namespace, holding its fields in
 * table order and no whitespace, right before its record successor, or last in its container
 * where it has none. A laid-out node the record moves is moved likewise.
 *
 * Preconditions: every ref in `record` is one the layout read, on a node of the kind read, and
 * none occurs twice. Postcondition: read again, the text reads as `record`, refs aside, where
 * each field holds a value its codec decodes from its own encoding. O(text + nodes × fields).
 */
export function writeMsm(record: MsmRecord, layout: MsmLayout): string {
  const { skeleton, nodes, names, ordered } = layout[LAYOUT];
  const parsed = parse(skeleton);
  // The skeleton is a tree's serialization; parsing is deterministic.
  if (!parsed.ok) throw new Error(`the layout's skeleton does not parse: ${parsed.error.message}`);
  const { root, order } = parsed.value;
  const kept: NodeRef[] = [];
  refsOf(record, kept);
  const keptRefs = new Set(kept);
  for (const ref of nodes)
    if (!keptRefs.has(ref)) elementAt(order, ref, 'the layout of a record node').detach();
  writeNode(root, record, { order, names, ordered });
  return root.toXML();
}
