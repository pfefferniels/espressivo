/**
 * The XML adapter of the MSM record: {@link readMsm} reads text into a record and its layout,
 * {@link madeMsm} reads a tree of made elements as `readMsm` reads the text written for it, and
 * {@link writeMsm} writes a record through a layout.
 *
 * The record holds every attribute the tables of `tables.ts` model, as a value. The layout holds
 * the rest of the document, each piece where the document puts it (`xml/layout.ts`): the
 * elements the record does not model (the headers, anything outside a `<global>`, `<part>` or
 * `<dated>` the record reads), the attributes it does not model, and the text between elements.
 * Neither holds a value's spelling or an element's attribute order: `writeMsm` writes each field
 * in its codec's spelling (`writtenText`), after the element's unmodelled attributes, in table
 * order. Reading builds the record and the layout from the parser's DOM, and writing writes text
 * from the two, with no element tree between.
 *
 * Each row finds its attribute as meico's readers do (`attributeLookup.ts`), and the layout keeps
 * the name of one found under a name other than the row's own, so that it is written back under
 * it. An attribute no row finds is the layout's.
 */
import type { AttributeCodec } from '../../xml/attributeTable.js';
import { Element, escapeTextValue } from '../../xml/XomTypes.js';
import { newAttribute } from '../../xml/attributes.js';
import {
  attributeNameOf,
  rowAttributeName,
  rowLookups,
  scanAttributes,
  writtenAs,
  type AttributeLookup,
  type AttributeName,
  type RowLookups,
} from '../../xml/attributeLookup.js';
import {
  attributeText,
  attributesOf,
  childDefault,
  childElementsOf,
  closed,
  contentOf,
  laidOutElement,
  laidOutText,
  layOutUnmodelled,
  madeLaidOutElement,
  localNameOf,
  namespaceOf,
  parseLaidOut,
  reserve,
  startTag,
  treeAttributesOf,
  type DomElement,
  type LaidOutElement,
  type ParsedAttribute,
} from '../../xml/layout.js';
import { elementAt, ok, type Result } from '../../prelude/index.js';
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
  MsmNode,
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

/** A row as the writer walks it: its key, the row, and the name it writes a field under. */
type WrittenRow = readonly [key: string, row: ErasedRow, name: AttributeName];

/**
 * How a table reads an element into a node: its rows' keys and rows in table order, their
 * lookups, and the node's template, every field null.
 */
interface TableRead {
  readonly keys: readonly string[];
  readonly rows: readonly ErasedRow[];
  /** Each row with its key and the name it writes, in table order: what the writer walks. */
  readonly fields: readonly WrittenRow[];
  /** Per row key, the row's position in {@link fields}. */
  readonly positions: ReadonlyMap<string, number>;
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
    fields: Object.entries(rows).map(([key, row]) => [key, row, rowAttributeName(row.name)]),
    positions: new Map(keys.map((key, position) => [key, position])),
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
type Node = MsmNode;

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
    copyOf: null,
  }));
  ENTRY_READS.set(rows, read);
  return read;
}

/**
 * How one read goes: the elements it lays the document out into, in document order, and per
 * node the attributes read under a name other than their row's own, by row name; both null for
 * a read that keeps no layout, whose nodes carry no ref.
 */
interface Reading {
  readonly elements: LaidOutElement[] | null;
  readonly names: Map<NodeRef, ReadonlyMap<string, AttributeName>> | null;
}

/** A read that keeps no layout. */
const UNPLACED: Reading = { elements: null, names: null };

/** A node read from an element's attributes, before the caller completes it. */
interface NodeRead {
  readonly node: Record<string, unknown>;
  /** The attributes no field is read from. */
  readonly rest: readonly ParsedAttribute[];
  /** Per row name, the attribute a field was read from where it is not the row's own name. */
  readonly names: ReadonlyMap<string, AttributeName> | null;
}

/**
 * A new node of `read`'s template holding every field `attributes`, those of an element in the
 * namespace `namespace`, carry, for the caller to complete. Where `laidOut`, also the attributes
 * no field is read from and the name of each attribute read under a name other than its row's
 * own; otherwise `rest` is `attributes` and `names` null. O(attributes + rows).
 */
function readNode(
  attributes: readonly ParsedAttribute[],
  namespace: string,
  read: TableRead,
  laidOut: boolean,
): NodeRead {
  // [knowledge] One spread of the template, then a store per property: a second spread in the
  // same literal copies key by key and cost a third of reading a score note.
  const node: Record<string, unknown> = { ...read.template };
  // Widened by the cast: the callback below assigns it, which control flow does not see.
  let names = null as Map<string, AttributeName> | null;
  const taken: ParsedAttribute[] = [];
  scanAttributes(attributes, namespace, read.lookups, (index, attribute) => {
    const row = elementAt(read.rows, index, 'a table row');
    node[elementAt(read.keys, index, 'a table key')] = decodeField(row.codec, attribute.value);
    if (!laidOut) return;
    taken.push(attribute);
    if (writtenAs(attribute, row.name)) return;
    (names ??= new Map()).set(row.name, attributeNameOf(attribute));
  });
  return {
    node,
    rest: taken.length === 0 ? attributes : attributes.filter((a) => !taken.includes(a)),
    names,
  };
}

/** Keep `names`, read for the node `ref`, where `reading` keeps a layout. */
function keepNames(
  reading: Reading,
  ref: NodeRef | null,
  names: ReadonlyMap<string, AttributeName> | null,
): void {
  if (names !== null && ref !== null) reading.names?.set(ref, names);
}

/**
 * Read the element children of `element`, laid out at `index`, with `visit`, in document order:
 * `visit` reads each, laying it out under `index` where `reading` keeps a layout. Returns
 * `element`'s laid-out content, or null where `reading` keeps no layout. O(children).
 */
function readChildren(
  element: DomElement,
  index: number | null,
  reading: Reading,
  visit: (child: DomElement, parent: number | null) => void,
): readonly (string | number)[] | null {
  const { elements } = reading;
  if (elements === null) {
    for (const child of childElementsOf(element)) visit(child, null);
    return null;
  }
  // Every reader of a child lays the child out first, at the next index.
  return contentOf(element, (child) => {
    const at = elements.length;
    visit(child, index);
    return at;
  });
}

/** The next index of `reading`'s layout, held for an element read now; null for no layout. */
function reserveIn(reading: Reading): number | null {
  return reading.elements === null ? null : reserve(reading.elements);
}

/** The ref of the element laid out at `index`; null for no layout. */
function refAt(index: number | null): NodeRef | null {
  return index === null ? null : nodeRef(index);
}

/**
 * Lay `element`, named `localName`, out at `index` of `reading`'s layout, as a record node
 * holding `rest` and `content`. Does nothing where `reading` keeps no layout.
 */
function layOut(
  reading: Reading,
  index: number | null,
  element: DomElement,
  localName: string,
  rest: readonly ParsedAttribute[],
  content: readonly (string | number)[] | null,
  parent: number | null,
): void {
  if (reading.elements === null || index === null || content === null) return;
  reading.elements[index] = laidOutElement(element, localName, rest, content, parent, true);
}

/** Lay `element` out as no record node, where `reading` keeps a layout. */
function layOutOther(element: DomElement, parent: number | null, reading: Reading): void {
  if (reading.elements !== null) layOutUnmodelled(reading.elements, element, parent);
}

/**
 * The entry `element` reads as under `reading`, laid out under `parent`, its element children read
 * as entries. O(subtree).
 */
function readEntry(element: DomElement, parent: number | null, reading: Reading): MsmEntryRecord {
  const localName = localNameOf(element);
  const index = reserveIn(reading);
  const ref = refAt(index);
  const read = entryRead(localName);
  const laidOut = reading.elements !== null;
  const { node, rest, names } = readNode(
    attributesOf(element),
    namespaceOf(element),
    read,
    laidOut,
  );
  keepNames(reading, ref, names);
  const children: MsmEntryRecord[] = [];
  const content = readChildren(element, index, reading, (child, at) => {
    children.push(readEntry(child, at, reading));
  });
  layOut(reading, index, element, localName, rest, content, parent);
  node['ref'] = ref;
  node['localName'] = localName;
  node['children'] = children;
  // Sound: the entry template holds a field per row of the entry table, as `MsmEntryRecord` does.
  return node as unknown as MsmEntryRecord;
}

/** The map `element` reads as under `reading`, every element child an entry. O(subtree). */
function readMap(element: DomElement, parent: number | null, reading: Reading): MsmMapRecord {
  const localName = localNameOf(element);
  const index = reserveIn(reading);
  const entries: MsmEntryRecord[] = [];
  const content = readChildren(element, index, reading, (child, at) => {
    entries.push(readEntry(child, at, reading));
  });
  layOut(reading, index, element, localName, attributesOf(element), content, parent);
  return { kind: 'map', ref: refAt(index), localName, entries };
}

/** The `<dated>` `element` reads as under `reading`, every element child a map. O(subtree). */
function readDated(element: DomElement, parent: number | null, reading: Reading): MsmDatedRecord {
  const index = reserveIn(reading);
  const maps: MsmMapRecord[] = [];
  const content = readChildren(element, index, reading, (child, at) => {
    maps.push(readMap(child, at, reading));
  });
  layOut(reading, index, element, localNameOf(element), attributesOf(element), content, parent);
  return { kind: 'dated', ref: refAt(index), maps };
}

/**
 * The first `<dated>` child of an environment's `element`, read, every other child laid out as
 * no record node; null where there is none. The content of `element` is returned beside it.
 */
function readEnvironment(
  element: DomElement,
  index: number | null,
  reading: Reading,
): {
  readonly dated: MsmDatedRecord | null;
  readonly content: readonly (string | number)[] | null;
} {
  let dated: MsmDatedRecord | null = null;
  const content = readChildren(element, index, reading, (child, at) => {
    if (dated === null && localNameOf(child) === 'dated') dated = readDated(child, at, reading);
    else layOutOther(child, at, reading);
  });
  return { dated, content };
}

/** The global environment `element` reads as under `reading` ({@link readEnvironment}). */
function readGlobal(element: DomElement, parent: number | null, reading: Reading): MsmGlobalRecord {
  const index = reserveIn(reading);
  const { dated, content } = readEnvironment(element, index, reading);
  layOut(reading, index, element, localNameOf(element), attributesOf(element), content, parent);
  return { kind: 'global', ref: refAt(index), dated };
}

/** The part `element` reads as under `reading`: its fields and its environment. O(subtree). */
function readPart(element: DomElement, parent: number | null, reading: Reading): MsmPartRecord {
  const index = reserveIn(reading);
  const ref = refAt(index);
  const { node, rest, names } = readNode(
    attributesOf(element),
    namespaceOf(element),
    PART_READ,
    reading.elements !== null,
  );
  keepNames(reading, ref, names);
  const { dated, content } = readEnvironment(element, index, reading);
  layOut(reading, index, element, localNameOf(element), rest, content, parent);
  node['ref'] = ref;
  node['dated'] = dated;
  // Sound: the part template holds a field per row of the part table, as `MsmPartRecord` does.
  return node as unknown as MsmPartRecord;
}

/**
 * The record `root` reads as, under `reading`: its global environment its first `<global>`
 * child, its parts its `<part>` children, every other child laid out as no record node.
 */
function readRoot(root: DomElement, reading: Reading): MsmRecord {
  const localName = localNameOf(root);
  const index = reserveIn(reading);
  const ref = refAt(index);
  const laidOut = reading.elements !== null;
  const { node, rest, names } = readNode(attributesOf(root), namespaceOf(root), MSM_READ, laidOut);
  keepNames(reading, ref, names);
  let global: MsmGlobalRecord | null = null;
  const parts: MsmPartRecord[] = [];
  const content = readChildren(root, index, reading, (child, at) => {
    const name = localNameOf(child);
    if (global === null && name === 'global') global = readGlobal(child, at, reading);
    else if (name === 'part') parts.push(readPart(child, at, reading));
    else layOutOther(child, at, reading);
  });
  layOut(reading, index, root, localName, rest, content, null);
  node['ref'] = ref;
  node['localName'] = localName;
  node['global'] = global;
  node['parts'] = parts;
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
    /** Every element of the document read, in document order, as laid out. */
    readonly elements: readonly LaidOutElement[];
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
  const parsed = parseLaidOut(text);
  if (!parsed.ok) return parsed;
  const elements: LaidOutElement[] = [];
  const names = new Map<NodeRef, ReadonlyMap<string, AttributeName>>();
  const record = readRoot(parsed.value, { elements, names });
  return ok({ record, layout: { [LAYOUT]: { elements, names, ordered: new Map() } } });
}

/**
 * The record {@link readMsm} reads `text` as, every ref null, without the layout: for a reader
 * that never writes the document back. O(text).
 */
export function readMsmRecord(text: string): Result<MsmRecord, MsmReadError> {
  const parsed = parseLaidOut(text);
  if (!parsed.ok) return parsed;
  return ok(readRoot(parsed.value, UNPLACED));
}

/** The root of `element`'s text, which a tree's serialization is: it parses. */
function rootOfTree(element: Element): DomElement {
  const parsed = parseLaidOut(element.toXML());
  if (!parsed.ok) throw new Error(`a tree's text does not parse: ${parsed.error.message}`);
  return parsed.value;
}

/**
 * The record the document under `root` reads as, every ref null: what {@link readMsmRecord}
 * reads for the text of `root`, for a reader that holds a tree rather than a text. `root` is left
 * as it is. O(subtree).
 */
export function readMsmElement(root: Element): MsmRecord {
  return readRoot(rootOfTree(root), UNPLACED);
}

/**
 * The record the MSM entry `element` reads as, every ref null, its element children read as
 * entries: what {@link readMsmElement} reads for an element in a map. `element` is left as it is.
 * O(subtree).
 */
export function readMsmEntry(element: Element): MsmEntryRecord {
  const localName = element.getLocalName();
  const read = entryRead(localName);
  const { node } = readNode(treeAttributesOf(element), element.getNamespaceURI(), read, false);
  node['localName'] = localName;
  node['children'] = element.getChildElements().toArray().map(readMsmEntry);
  // Sound: the entry template holds a field per row of the entry table, as `MsmEntryRecord` does.
  return node as unknown as MsmEntryRecord;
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
  for (const [key, row] of entryRead(entry.localName).fields) {
    const text = writtenText(row.codec, fieldOf(entry, key));
    if (text !== undefined) element.addAttribute(newAttribute(row.name, text));
  }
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
function nodeLocalName(node: Node): string {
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
 * The positions in `table`'s rows of the fields `node`, a node of `table`, holds (not null), in
 * table order. O(the properties of `node` + held × log held).
 */
function heldFields(node: Node, table: TableRead): number[] {
  const held: number[] = [];
  let ascending = true;
  let last = -1;
  // [knowledge] The node's own keys are walked, not the table's: within a for-in over `node`, V8
  // reads `node[key]` through the node's enum cache, while a read by each row's key goes
  // megamorphic over the many keys of the tables and was a third of writing an MSM.
  for (const key in node) {
    const value: unknown = fieldOf(node, key);
    if (value === null) continue;
    const position = table.positions.get(key);
    if (position === undefined) continue;
    if (position < last) ascending = false;
    last = position;
    held.push(position);
  }
  // A node built from its table's template holds its fields in table order already.
  return ascending ? held : held.sort((a, b) => a - b);
}

/**
 * Every field `node` holds, as written on an element named with `elementPrefix`, in table order,
 * each spelled by `spell` under the name `names` gives its row, or the row's own.
 * O(the properties of `node` + held fields × log held fields).
 */
function fieldsText(
  node: Node,
  spell: typeof writtenText,
  elementPrefix: string,
  names?: ReadonlyMap<string, AttributeName>,
): string {
  const table = tableOfNode(node);
  if (table === null) return '';
  let text = '';
  for (const position of heldFields(node, table)) {
    const [key, row, name] = elementAt(table.fields, position, 'a table row');
    const value = spell(row.codec, fieldOf(node, key));
    if (value === undefined) continue;
    text += attributeText(names?.get(row.name) ?? name, value, elementPrefix);
  }
  return text;
}

/**
 * The text of the element `entry` is read from as a diagnostic quotes it: its local name in no
 * namespace and its fields in table order, each as `writeMsm` writes it; its children and the
 * attributes the record does not model are left out. O(fields).
 */
export function entryText(entry: MsmEntryRecord): string {
  return `<${entry.localName}${fieldsText(entry, writtenText, '')} />`;
}

/** The state of one {@link writeMsm} call: the layout, and where each laid-out child stays. */
interface Writing {
  readonly elements: readonly LaidOutElement[];
  readonly names: ReadonlyMap<NodeRef, ReadonlyMap<string, AttributeName>>;
  readonly ordered: ReadonlyMap<NodeRef, number>;
  /**
   * Per laid-out element, its position among its container's record children where it keeps its
   * place in the container ({@link childrenText}), and -1 where it does not.
   */
  readonly kept: Int32Array;
}

/** The ref of the read entry `node` copies; null for any other node. */
function copied(node: Node): NodeRef | null {
  return node.kind === 'entry' ? node.copyOf : null;
}

/** The text of `node` where the default namespace in scope is `inherited`. O(subtree). */
function nodeText(node: Node, inherited: string, writing: Writing): string {
  if (node.ref !== null) return laidOutNodeText(node, node.ref, false, inherited, writing);
  const original = copied(node);
  return original === null
    ? newElementText(node, inherited, writing)
    : laidOutNodeText(node, original, true, inherited, writing);
}

/**
 * A new element for `node`, in no namespace, holding its fields in table order, each as its codec
 * encodes it, and its children in record order. O(subtree).
 */
function newElementText(node: Node, inherited: string, writing: Writing): string {
  const localName = nodeLocalName(node);
  const element = { qualifiedName: localName, prefix: '', namespaceURI: '' };
  let inner = '';
  for (const child of childrenOf(node)) inner += nodeText(child, '', writing);
  return closed(startTag(element, inherited) + fieldsText(node, encodeField, ''), localName, inner);
}

/**
 * The laid-out element `ref` filled with what `node` says, the children the layout orders first;
 * where `copy`, for a node that copies the one laid out there ({@link childrenText}).
 * O(subtree).
 */
function laidOutNodeText(
  node: Node,
  ref: NodeRef,
  copy: boolean,
  inherited: string,
  writing: Writing,
): string {
  const element = elementAt(writing.elements, ref, 'the layout of a record node');
  // [knowledge] The fields follow the unmodelled attributes unchecked: none of those carries the
  // name a field is written under. A row finds an attribute wherever the element carries one of
  // the row's own name (`attributeLookup.ts`), a found one is written under its own name and is
  // not unmodelled, and the parser lets no two attributes of an element share a name.
  const open =
    startTag(element, inherited) +
    element.attributes +
    fieldsText(node, writtenText, element.prefix, writing.names.get(ref));
  const inner = childrenText(node, ref, copy, element, childDefault(element, inherited), writing);
  return closed(open, element.qualifiedName, inner);
}

/**
 * The children of the laid-out element `ref`, `element`, once the record children of `node` are
 * in place: each laid-out record child keeps its place while the record keeps the document's
 * order, and is moved right before its record successor otherwise, or to the end where it has
 * none; a new child is put there too; text and elements the record does not model stay where
 * they are. A map the layout orders has its leading record children first, and the rest after
 * them in that order. Where `copy`, `node` copies the node laid out at `ref`, and a child that
 * copies one of that node's children takes its place as the child itself would. O(children),
 * plus the children's own text.
 */
function childrenText(
  node: Node,
  ref: NodeRef,
  copy: boolean,
  element: LaidOutElement,
  inherited: string,
  writing: Writing,
): string {
  const children = childrenOf(node);
  if (children.length === 0 && element.content.length === 0) return '';
  const { elements, kept } = writing;
  // [knowledge] The places of a copy's children are the element's own children's, which the
  // element itself, or another copy of it, may have set: they are cleared before and after.
  if (copy) clearPlaces(element, writing);
  // Scanning back from the last, a laid-out child of this element keeps its place where it
  // precedes, in the document, every child kept after it.
  let reached = Infinity;
  for (let position = children.length - 1; position >= 0; position -= 1) {
    const at = elementAt(children, position, 'a record child');
    const child = copy ? (at.ref ?? copied(at)) : at.ref;
    if (child === null || child >= reached) continue;
    if (elementAt(elements, child, 'the layout of a record node').parent !== ref) continue;
    reached = child;
    kept[child] = position;
  }
  const leading = copy ? 0 : (writing.ordered.get(ref) ?? 0);
  const write = (position: number): string =>
    nodeText(elementAt(children, position, 'a record child'), inherited, writing);
  let text = '';
  for (let position = 0; position < leading; position += 1) text += write(position);
  // Every child between two kept ones is moved: it goes right before the next one kept.
  let next = 0;
  const upTo = (end: number): void => {
    for (; next < end; next += 1) if (next >= leading) text += write(next);
  };
  for (const item of element.content) {
    if (typeof item === 'string') text += item;
    else if (!elementAt(elements, item, 'a laid-out child').node)
      text += laidOutText(elements, item, inherited);
    else {
      const position = kept[item] ?? -1;
      // A laid-out record child that does not keep its place here is written where the record
      // puts it, or nowhere.
      if (position < 0) continue;
      upTo(position);
      if (position >= leading) text += write(position);
      next = position + 1;
    }
  }
  upTo(children.length);
  if (copy) clearPlaces(element, writing);
  return text;
}

/** Mark every laid-out record child of `element` as keeping no place. O(children). */
function clearPlaces(element: LaidOutElement, writing: Writing): void {
  for (const item of element.content)
    if (typeof item === 'number' && elementAt(writing.elements, item, 'a laid-out child').node)
      writing.kept[item] = -1;
}

/**
 * An element of a document made rather than parsed, as the text written for it holds it: its
 * name, with no prefix, its namespace and attributes, its text and then its element children.
 */
export interface MadeTree {
  readonly localName: string;
  /** The element's namespace; the empty string for none. */
  readonly namespaceURI: string;
  /** Its attributes, in the order they are written. */
  readonly attributes: readonly ParsedAttribute[];
  /** The text it holds before its children; the empty string for none. */
  readonly text: string;
  readonly children: readonly MadeTree[];
}

/** The layout one {@link madeMsm} call builds. */
interface Making {
  readonly elements: LaidOutElement[];
  readonly names: Map<NodeRef, ReadonlyMap<string, AttributeName>>;
}

/**
 * The content of `tree`, laid out at `index`: its text, then each child, which `visit` reads
 * under `index`, laying it out at the next index first. O(children).
 */
function madeContent(
  tree: MadeTree,
  index: number,
  making: Making,
  visit: (child: MadeTree, parent: number) => void,
): (string | number)[] {
  const content: (string | number)[] = tree.text === '' ? [] : [escapeTextValue(tree.text)];
  for (const child of tree.children) {
    content.push(making.elements.length);
    visit(child, index);
  }
  return content;
}

/**
 * Lay `tree` out at `index` under `parent`: as a record node holding the attributes `rest`, or
 * as no record node. O(attributes).
 */
function placeMade(
  making: Making,
  index: number,
  tree: MadeTree,
  rest: readonly ParsedAttribute[],
  content: readonly (string | number)[],
  parent: number | null,
  node: boolean,
): void {
  making.elements[index] = madeLaidOutElement(
    tree.localName,
    tree.namespaceURI,
    rest,
    content,
    parent,
    node,
  );
}

/** Lay `tree` and its subtree out under `parent` as no record node. O(subtree). */
function layOutMadeOther(tree: MadeTree, parent: number, making: Making): void {
  const index = reserve(making.elements);
  const content = madeContent(tree, index, making, (child, at) => {
    layOutMadeOther(child, at, making);
  });
  placeMade(making, index, tree, tree.attributes, content, parent, false);
}

/**
 * The fields `tree` carries for `read`, its node's ref and the attributes no field is read from:
 * {@link readNode} of a laid-out element at a reserved index. O(attributes + rows).
 */
function madeNode(
  tree: MadeTree,
  read: TableRead,
  making: Making,
): {
  readonly index: number;
  readonly node: Record<string, unknown>;
  readonly rest: readonly ParsedAttribute[];
} {
  const index = reserve(making.elements);
  const { node, rest, names } = readNode(tree.attributes, tree.namespaceURI, read, true);
  if (names !== null) making.names.set(nodeRef(index), names);
  node['ref'] = nodeRef(index);
  return { index, node, rest };
}

/** The entry `tree` reads as, laid out under `parent`, its children read as entries. */
function madeEntryNode(tree: MadeTree, parent: number, making: Making): MsmEntryRecord {
  const { index, node, rest } = madeNode(tree, entryRead(tree.localName), making);
  const children: MsmEntryRecord[] = [];
  const content = madeContent(tree, index, making, (child, at) => {
    children.push(madeEntryNode(child, at, making));
  });
  placeMade(making, index, tree, rest, content, parent, true);
  node['localName'] = tree.localName;
  node['children'] = children;
  // Sound: the entry template holds a field per row of the entry table, as `MsmEntryRecord` does.
  return node as unknown as MsmEntryRecord;
}

/** The map `tree` reads as, laid out under `parent`, every child an entry. O(subtree). */
function madeMapNode(tree: MadeTree, parent: number, making: Making): MsmMapRecord {
  const index = reserve(making.elements);
  const entries: MsmEntryRecord[] = [];
  const content = madeContent(tree, index, making, (child, at) => {
    entries.push(madeEntryNode(child, at, making));
  });
  placeMade(making, index, tree, tree.attributes, content, parent, true);
  return { kind: 'map', ref: nodeRef(index), localName: tree.localName, entries };
}

/** The `<dated>` `tree` reads as, laid out under `parent`, every child a map. O(subtree). */
function madeDatedNode(tree: MadeTree, parent: number, making: Making): MsmDatedRecord {
  const index = reserve(making.elements);
  const maps: MsmMapRecord[] = [];
  const content = madeContent(tree, index, making, (child, at) => {
    maps.push(madeMapNode(child, at, making));
  });
  placeMade(making, index, tree, tree.attributes, content, parent, true);
  return { kind: 'dated', ref: nodeRef(index), maps };
}

/**
 * The first `<dated>` child of an environment's `tree`, laid out at `index`, read, every other
 * child laid out as no record node; null where there is none. The content of `tree` is returned
 * beside it.
 */
function madeEnvironment(
  tree: MadeTree,
  index: number,
  making: Making,
): { readonly dated: MsmDatedRecord | null; readonly content: readonly (string | number)[] } {
  let dated: MsmDatedRecord | null = null;
  const content = madeContent(tree, index, making, (child, at) => {
    if (dated === null && child.localName === 'dated') dated = madeDatedNode(child, at, making);
    else layOutMadeOther(child, at, making);
  });
  return { dated, content };
}

/**
 * The document `root` reads as, and the layout that writes it: what {@link readMsm} returns for
 * the text of `root`, in which each element carries its attributes in order and holds its text
 * and then its children, with no other text.
 *
 * Postconditions: the record and the layout are those `readMsm` reads from that text, refs
 * included; `writeMsm` writes the record through the layout as that text, by value, each node's
 * fields after its unmodelled attributes. O(nodes + attributes).
 */
export function madeMsm(root: MadeTree): MsmRead {
  const making: Making = { elements: [], names: new Map() };
  const { index, node, rest } = madeNode(root, MSM_READ, making);
  let global: MsmGlobalRecord | null = null;
  const parts: MsmPartRecord[] = [];
  const content = madeContent(root, index, making, (child, at) => {
    if (global === null && child.localName === 'global') {
      const environment = reserve(making.elements);
      const { dated, content: inner } = madeEnvironment(child, environment, making);
      placeMade(making, environment, child, child.attributes, inner, at, true);
      global = { kind: 'global', ref: nodeRef(environment), dated };
    } else if (child.localName === 'part') {
      const { index: part, node: fields, rest: unread } = madeNode(child, PART_READ, making);
      const { dated, content: inner } = madeEnvironment(child, part, making);
      placeMade(making, part, child, unread, inner, at, true);
      fields['dated'] = dated;
      // Sound: the part template holds a field per row of the part table, as `MsmPartRecord` does.
      parts.push(fields as unknown as MsmPartRecord);
    } else layOutMadeOther(child, at, making);
  });
  placeMade(making, index, root, rest, content, null, true);
  node['localName'] = root.localName;
  node['global'] = global;
  node['parts'] = parts;
  return {
    // Sound: the root template holds a field per row of the root table, as `MsmRecord` does.
    record: node as unknown as MsmRecord,
    layout: { [LAYOUT]: { elements: making.elements, names: making.names, ordered: new Map() } },
  };
}

/** The layout of a document with no element read: every node of a record written with it is new. */
const NO_LAYOUT: MsmLayout = { [LAYOUT]: { elements: [], names: new Map(), ordered: new Map() } };

/**
 * Write `record` as text through `layout`, the layout {@link readMsm} or {@link madeMsm} returned
 * with the record this one was edited from; with no layout, every node is new.
 *
 * Every field is written from the record, in its codec's spelling (`writtenText`), after the
 * element's unmodelled attributes and in table order, under the name it was read under; a null
 * field is no attribute. What the record does not model is written as it was read: the names of
 * the elements, their unmodelled attributes and elements, and the text between them. A node
 * removed from the record removes its element; a node with no ref is written as a new element in
 * no namespace, holding its fields in table order and no whitespace, right before its record
 * successor, or last in its container where it has none. A laid-out node the record moves is
 * moved likewise. An entry with no ref that copies one read (`copyOf`) is written where a new one
 * is, as the element it copies is written: its name, namespace, unmodelled attributes and text,
 * then the copy's fields, under the names the copied element has them; a child of the copy that
 * copies a child of that element takes the child's place.
 *
 * Preconditions: every ref and every `copyOf` in `record` is one the layout read, on a node of
 * the kind read, and no ref occurs twice; with no layout, every ref and `copyOf` is null.
 * Postcondition: read again, the text reads as `record`, refs and `copyOf` aside, where each field
 * holds a value its codec decodes from its own encoding. O(text + nodes × fields).
 */
export function writeMsm(record: MsmRecord, layout: MsmLayout = NO_LAYOUT): string {
  const { elements, names, ordered } = layout[LAYOUT];
  return nodeText(record, '', {
    elements,
    names,
    ordered,
    kept: new Int32Array(elements.length).fill(-1),
  });
}
