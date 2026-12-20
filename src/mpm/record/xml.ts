/**
 * The XML adapter of the MPM record: {@link readMpm} reads text into a record and its layout,
 * {@link writeMpm} writes a record back through that layout.
 *
 * The layout is everything byte-equivalence needs beyond the record's values: each value's
 * spelling, each element's attribute order, the whitespace between elements, and every element
 * and attribute the record does not model. It is the source text itself, which the writer parses
 * again and patches where the record differs from the one read with it, so what an edit does not
 * touch is written exactly as `serializeMpmDocument(parseMpmDocument(text))` writes it.
 *
 * Which elements the record models, and under which key, is one table of schemas here: a
 * schema names an element kind's attribute table and the slots its record children are found
 * in. Reading and writing both walk it, so the two cannot disagree on what a node is.
 */
import { Builder, Element } from '../../xml/XomTypes.js';
import { attributeTextOf, newAttribute, setAttributeText } from '../../xml/attributes.js';
import { elementAt, err, ok, type Result } from '../../prelude/index.js';
import { MPM_NAMESPACE, isMapName, isStyleCollectionName } from '../names.js';
import { decodeField, encodeField, nodeRef, sameField, type NodeRef } from './fields.js';
import type { MpmRecord } from './document.js';
import {
  ACCENTUATION_PATTERN_DEF_TABLE,
  ACCENTUATION_PATTERN_TABLE,
  ACCENTUATION_TABLE,
  ARTICULATION_DEF_TABLE,
  ARTICULATION_TABLE,
  ASYNCHRONY_TABLE,
  DISTRIBUTION_FIELDS,
  DISTRIBUTION_TABLES,
  DYNAMICS_DEF_TABLE,
  DYNAMICS_GRADIENT_TABLE,
  DYNAMICS_TABLE,
  MEASUREMENT_TABLE,
  MOVEMENT_TABLE,
  NO_FIELDS,
  ORNAMENT_DEF_TABLE,
  ORNAMENT_TABLE,
  PART_TABLE,
  PERFORMANCE_TABLE,
  POOL_NOTE_TABLE,
  RUBATO_DEF_TABLE,
  RUBATO_TABLE,
  STYLE_DEF_TABLE,
  STYLE_SWITCH_TABLE,
  TEMPO_DEF_TABLE,
  TEMPO_TABLE,
  TEMPORAL_SPREAD_TABLE,
  UNMODELLED_FIELDS,
} from './tables.js';

/** A table row with its value type erased, so that one walk reads every table. */
interface ErasedRow {
  readonly name: string;
  readonly codec: {
    encode(value: unknown): string | undefined;
    decode(text: string): unknown;
    wellFormed?(text: string): boolean;
  };
  readonly writeDefault?: unknown;
}

/** An attribute table with its value types erased. */
type Rows = Readonly<Record<string, ErasedRow>>;

/** Where a node's record children of one kind are found, and under which key it holds them. */
interface Slot {
  readonly key: string;
  /** True where the node holds at most one, the first the document has. */
  readonly single: boolean;
  /**
   * True where they are found among all descendants, not descending into one found; false
   * where among the element children only.
   */
  readonly descendants: boolean;
  /** The schema of an element of `localName` this slot holds, or null for one it does not. */
  readonly select: (localName: string) => Schema | null;
}

/** An element kind the record models. */
interface Schema {
  readonly kind: string;
  readonly fields: Rows;
  /** The local name of every element of the kind, or null where the node carries its own. */
  readonly localName: string | null;
  /** The table a new element of `localName` is written with; {@link fields} where absent. */
  readonly writeFields?: (localName: string) => Rows;
  readonly slots: readonly Slot[];
}

/** A schema for the elements named `localName` with attribute table `fields`. */
function leaf(kind: string, fields: Rows, slots: readonly Slot[] = []): Schema {
  return { kind, fields, localName: kind, slots };
}

/** A slot holding the element children named `localName`, each read with `schema`. */
function childrenNamed(key: string, localName: string, schema: Schema): Slot {
  return {
    key,
    single: false,
    descendants: false,
    select: (n) => (n === localName ? schema : null),
  };
}

/** A slot holding the first element child named `localName`, read with `schema`. */
function firstNamed(key: string, localName: string, schema: Schema): Slot {
  return {
    key,
    single: true,
    descendants: false,
    select: (n) => (n === localName ? schema : null),
  };
}

/** A slot holding every element child, each read with the schema `bySchema` picks. */
function allChildren(key: string, bySchema: (localName: string) => Schema): Slot {
  return { key, single: false, descendants: false, select: bySchema };
}

const UNMODELLED: Schema = {
  kind: 'unmodelled',
  fields: UNMODELLED_FIELDS,
  localName: null,
  slots: [],
};

const POOL_NOTE = leaf('note', POOL_NOTE_TABLE.attributes);
const MEASUREMENT = leaf('measurement', MEASUREMENT_TABLE.attributes);
const ACCENTUATION = leaf('accentuation', ACCENTUATION_TABLE.attributes);
const TEMPORAL_SPREAD = leaf('temporalSpread', TEMPORAL_SPREAD_TABLE.attributes);
const DYNAMICS_GRADIENT = leaf('dynamicsGradient', DYNAMICS_GRADIENT_TABLE.attributes);

/** The table each known family's element is written with, by local name. */
const DISTRIBUTION_TABLE_OF: ReadonlyMap<string, Rows> = new Map(
  Object.values(DISTRIBUTION_TABLES).map((table) => [table.localName, table.attributes] as const),
);

const DISTRIBUTION: Schema = {
  kind: 'distribution',
  fields: DISTRIBUTION_FIELDS,
  localName: null,
  writeFields: (localName) => DISTRIBUTION_TABLE_OF.get(localName) ?? DISTRIBUTION_FIELDS,
  slots: [childrenNamed('measurements', 'measurement', MEASUREMENT)],
};

/** The instruction kinds a map holds, by local name; `distribution.*` is matched by prefix. */
const INSTRUCTIONS: ReadonlyMap<string, Schema> = new Map(
  [
    leaf('tempo', TEMPO_TABLE.attributes),
    leaf('dynamics', DYNAMICS_TABLE.attributes),
    leaf('articulation', ARTICULATION_TABLE.attributes),
    leaf('rubato', RUBATO_TABLE.attributes),
    leaf('asynchrony', ASYNCHRONY_TABLE.attributes),
    leaf('accentuationPattern', ACCENTUATION_PATTERN_TABLE.attributes),
    leaf('movement', MOVEMENT_TABLE.attributes),
    leaf('ornament', ORNAMENT_TABLE.attributes, [childrenNamed('notes', 'note', POOL_NOTE)]),
    leaf('style', STYLE_SWITCH_TABLE.attributes),
  ].map((schema) => [schema.kind, schema] as const),
);

/** The schema of a map's element child named `localName`. */
function instructionSchema(localName: string): Schema {
  if (localName.startsWith('distribution.')) return DISTRIBUTION;
  return INSTRUCTIONS.get(localName) ?? UNMODELLED;
}

/** The definition kinds a style holds, by local name. */
const DEFS: ReadonlyMap<string, Schema> = new Map(
  [
    leaf('tempoDef', TEMPO_DEF_TABLE.attributes),
    leaf('dynamicsDef', DYNAMICS_DEF_TABLE.attributes),
    leaf('articulationDef', ARTICULATION_DEF_TABLE.attributes),
    leaf('rubatoDef', RUBATO_DEF_TABLE.attributes),
    leaf('accentuationPatternDef', ACCENTUATION_PATTERN_DEF_TABLE.attributes, [
      childrenNamed('accentuations', 'accentuation', ACCENTUATION),
    ]),
    leaf('ornamentDef', ORNAMENT_DEF_TABLE.attributes, [
      childrenNamed('temporalSpreads', 'temporalSpread', TEMPORAL_SPREAD),
      childrenNamed('dynamicsGradients', 'dynamicsGradient', DYNAMICS_GRADIENT),
    ]),
  ].map((schema) => [schema.kind, schema] as const),
);

const MAP: Schema = {
  kind: 'map',
  fields: NO_FIELDS,
  localName: null,
  slots: [allChildren('entries', instructionSchema)],
};

const STYLE_DEF = leaf('styleDef', STYLE_DEF_TABLE.attributes, [
  allChildren('defs', (localName) => DEFS.get(localName) ?? UNMODELLED),
]);

const STYLE_COLLECTION: Schema = {
  kind: 'styleCollection',
  fields: NO_FIELDS,
  localName: null,
  slots: [childrenNamed('styleDefs', 'styleDef', STYLE_DEF)],
};

// [knowledge] Maps and style collections are found among all descendants of their `<dated>`
// and `<header>`, as the renderer and the raw readers find them, but not inside one another:
// every element belongs to at most one record node, so a map nested in a map is content of the
// outer one, kept in the layout, where the raw readers would also index the inner one.
const HEADER = leaf('header', NO_FIELDS, [
  {
    key: 'styleCollections',
    single: false,
    descendants: true,
    select: (localName) => (isStyleCollectionName(localName) ? STYLE_COLLECTION : null),
  },
]);

const DATED = leaf('dated', NO_FIELDS, [
  {
    key: 'maps',
    single: false,
    descendants: true,
    select: (localName) => (isMapName(localName) ? MAP : null),
  },
]);

/** The slots of a global or a part environment. */
const ENVIRONMENT_SLOTS: readonly Slot[] = [
  firstNamed('header', 'header', HEADER),
  firstNamed('dated', 'dated', DATED),
];

const GLOBAL = leaf('global', NO_FIELDS, ENVIRONMENT_SLOTS);
const PART = leaf('part', PART_TABLE.attributes, ENVIRONMENT_SLOTS);

const PERFORMANCE = leaf('performance', PERFORMANCE_TABLE.attributes, [
  firstNamed('global', 'global', GLOBAL),
  childrenNamed('parts', 'part', PART),
]);

const ROOT: Schema = {
  kind: 'mpm',
  fields: NO_FIELDS,
  localName: null,
  slots: [childrenNamed('performances', 'performance', PERFORMANCE)],
};

/** Every schema by the kind of the node it reads, for writing a node by its kind. */
const SCHEMA_OF_KIND: ReadonlyMap<string, Schema> = new Map(
  [
    ROOT,
    PERFORMANCE,
    GLOBAL,
    PART,
    HEADER,
    DATED,
    STYLE_COLLECTION,
    STYLE_DEF,
    MAP,
    DISTRIBUTION,
    UNMODELLED,
    POOL_NOTE,
    MEASUREMENT,
    ACCENTUATION,
    TEMPORAL_SPREAD,
    DYNAMICS_GRADIENT,
    ...INSTRUCTIONS.values(),
    ...DEFS.values(),
  ].map((schema) => [schema.kind, schema] as const),
);

// [knowledge] `note.order` is found in any namespace, by local or qualified name, and every
// other attribute by `attribute`'s no-namespace → own → XML priority: the renderer reads the one
// with the one-argument `Element.getAttribute` (`readNoteOrderText`), so a foreign-namespace
// `x:note.order` orders an ornament's pool, and a record that read it otherwise would disagree
// with what is performed.
const ANY_NAMESPACE_ATTRIBUTES: ReadonlySet<string> = new Set(['note.order']);

/** The text of `element`'s attribute `name` as the record reads it, or null. O(attributes). */
function attributeText(element: Element, name: string): string | null {
  if (!ANY_NAMESPACE_ATTRIBUTES.has(name)) return attributeTextOf(element, name);
  return element.getAttribute(name)?.getValue() ?? null;
}

/**
 * Write `text` into `element`'s attribute `name`, found as {@link attributeText} finds it, or
 * remove it where `text` is undefined. An existing attribute keeps its place; a new one is
 * appended. O(attributes).
 */
function writeAttributeText(element: Element, name: string, text: string | undefined): void {
  if (!ANY_NAMESPACE_ATTRIBUTES.has(name)) {
    setAttributeText(element, name, text);
    return;
  }
  const existing = element.getAttribute(name);
  if (existing === null) {
    if (text !== undefined) element.addAttribute(newAttribute(name, text));
  } else if (text === undefined) element.removeAttribute(existing);
  else existing.setValue(text);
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

/** The elements of `slot` under `element`, in document order, each with its schema. */
function slotElements(element: Element, slot: Slot): readonly [Element, Schema][] {
  const found: [Element, Schema][] = [];
  const visit = (parent: Element): void => {
    for (const child of parent.getChildElements()) {
      const schema = slot.select(child.getLocalName());
      if (schema !== null) found.push([child, schema]);
      else if (slot.descendants) visit(child);
      if (slot.single && found.length > 0) return;
    }
  };
  visit(element);
  return found;
}

/** A record node's properties, keyed as its type declares them. */
interface NodeProperties {
  readonly kind: string;
  readonly ref: NodeRef | null;
  /** The element's local name, for a kind whose elements are not all named alike. */
  readonly localName?: string;
  readonly [key: string]: unknown;
}

/** The record node `element` reads as under `schema`. O(subtree). */
function readNode(
  element: Element,
  schema: Schema,
  refOf: ReadonlyMap<Element, NodeRef>,
): NodeProperties {
  const node: Record<string, unknown> = { kind: schema.kind, ref: refOf.get(element) ?? null };
  if (schema.localName === null) node['localName'] = element.getLocalName();
  for (const [key, row] of Object.entries(schema.fields))
    node[key] = decodeField(row.codec, attributeText(element, row.name));
  for (const slot of schema.slots) {
    const children = slotElements(element, slot).map(([child, childSchema]) =>
      readNode(child, childSchema, refOf),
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

/**
 * What {@link writeMpm} needs beyond a record to write it as the document it was read from.
 * Opaque: only {@link readMpm} makes one.
 */
export interface MpmLayout {
  readonly [LAYOUT]: { readonly source: string; readonly record: MpmRecord };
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
  return ok({ root, order: documentOrder(root) });
}

/**
 * Read an MPM document into its record and layout.
 *
 * Validation is XML well-formedness only, as `parseMpmDocument`'s: a root of any name reads as
 * a document whose performances are its `<performance>` children. An attribute whose text does
 * not spell a value of its row's domain is not refused; the record holds it as a `Malformed`
 * field, the attribute-level error, for each reader to apply its own rule to.
 *
 * Postcondition: `writeMpm(record, layout)` is `serializeMpmDocument(parseMpmDocument(text))`.
 * O(text).
 */
export function readMpm(text: string): Result<MpmRead, MpmReadError> {
  const parsed = parseWithRefs(text);
  if (!parsed.ok) return parsed;
  const { root, order } = parsed.value;
  const refOf = new Map(order.map((element, index) => [element, nodeRef(index)] as const));
  // Sound: `ROOT` reads the properties `MpmRecord` declares, and each schema its slots reach
  // reads those of the node type its slot holds (`document.ts` mirrors the schemas here).
  const record = readNode(root, ROOT, refOf) as unknown as MpmRecord;
  return ok({ record, layout: { [LAYOUT]: { source: text, record } } });
}

/** The child nodes `node` holds in `slot`, in order. */
function slotNodes(node: NodeProperties, slot: Slot): readonly NodeProperties[] {
  const held = node[slot.key];
  // Sound: a slot's key holds a node or null where single, an array of nodes otherwise, as
  // `readNode` builds it and the record types declare it.
  if (slot.single) return held === null || held === undefined ? [] : [held as NodeProperties];
  return held as readonly NodeProperties[];
}

/** The schema a node of the record is written with. */
function schemaOf(node: NodeProperties): Schema {
  const schema = SCHEMA_OF_KIND.get(node.kind);
  if (schema === undefined) throw new Error(`no record node has kind ${node.kind}`);
  return schema;
}

/** Every node of the record under `node`, `node` included, by its ref. O(nodes). */
function nodesByRef(node: NodeProperties, into: Map<NodeRef, NodeProperties>): void {
  if (node.ref !== null) into.set(node.ref, node);
  for (const slot of schemaOf(node).slots)
    for (const child of slotNodes(node, slot)) nodesByRef(child, into);
}

/** The state of one {@link writeMpm} call: the tree it patches and the record read with it. */
interface Patch {
  readonly order: readonly Element[];
  readonly original: ReadonlyMap<NodeRef, NodeProperties>;
}

/** Put `element` right after `previous`, or first in `container` where there is none. */
function insertAfter(element: Element, previous: Element | null, container: Element): void {
  const parent = previous?.getParent() ?? null;
  if (previous === null || parent === null) container.insertChild(element, 0);
  else parent.insertChild(element, parent.indexOf(previous) + 1);
}

/**
 * Bring `element`'s attributes to what `node` says where it differs from `original`, the node
 * read from `element`: a changed field is written in its codec's spelling at its attribute's
 * place, a field now null is removed, a field now present is appended. O(fields × attributes).
 */
function patchAttributes(
  element: Element,
  schema: Schema,
  node: NodeProperties,
  original: NodeProperties,
): void {
  for (const [key, row] of Object.entries(schema.fields)) {
    const was = original[key] as never;
    const is = node[key] as never;
    if (!sameField(row.codec, was, is))
      writeAttributeText(element, row.name, encodeField(row.codec, is));
  }
}

/** A new element for `node`, as meico writes a new element of its kind. O(subtree). */
function createElement(node: NodeProperties, schema: Schema, patch: Patch): Element {
  const localName = schema.localName ?? (node.localName as string);
  const element = new Element(localName, MPM_NAMESPACE);
  const rows = schema.writeFields?.(localName) ?? schema.fields;
  for (const [key, row] of Object.entries(rows)) {
    const value = node[key] ?? row.writeDefault ?? null;
    const text = encodeField(row.codec, value as never);
    if (text !== undefined) element.addAttribute(newAttribute(row.name, text));
  }
  writeSlots(element, schema, node, null, patch);
  return element;
}

/**
 * Bring the children of `element` in each slot of `schema` to what `node` holds: a laid-out
 * child keeps its place while the record keeps the document's order, and is moved right after
 * its record predecessor otherwise; a new child is put there too. O(subtree).
 */
function writeSlots(
  element: Element,
  schema: Schema,
  node: NodeProperties,
  original: NodeProperties | null,
  patch: Patch,
): void {
  for (const slot of schema.slots) {
    const laidOut = new Map(
      (original === null ? [] : slotNodes(original, slot)).map(
        (child, index) => [child.ref, index] as const,
      ),
    );
    let previous: Element | null = null;
    let reached = -1;
    for (const child of slotNodes(node, slot)) {
      const childSchema = schemaOf(child);
      const ref = child.ref;
      let childElement: Element;
      if (ref === null) {
        childElement = createElement(child, childSchema, patch);
        insertAfter(childElement, previous, element);
      } else {
        childElement = elementAt(patch.order, ref, 'the layout of a record node');
        const position = laidOut.get(ref);
        if (position !== undefined && position > reached) reached = position;
        else {
          childElement.detach();
          insertAfter(childElement, previous, element);
        }
        writeNode(childElement, childSchema, child, patch);
      }
      previous = childElement;
    }
  }
}

/** Bring the laid-out `element` and its subtree to what `node` says. O(subtree). */
function writeNode(element: Element, schema: Schema, node: NodeProperties, patch: Patch): void {
  const original = (node.ref === null ? undefined : patch.original.get(node.ref)) ?? null;
  if (original !== null) patchAttributes(element, schema, node, original);
  writeSlots(element, schema, node, original, patch);
}

/**
 * Write `record` as text through `layout`, the layout {@link readMpm} returned with the record
 * this one was edited from.
 *
 * What the edit did not change is written as it was read: spellings, attribute order,
 * whitespace and every unmodelled element and attribute. A changed field is written in its
 * codec's spelling at its attribute's place; a field set to null removes its attribute; a field
 * set where the element had none is appended. A node removed from the record removes its
 * element, and only it, as meico's `removeChild` does; a node with no ref is written as meico
 * writes a new element of its kind, attributes in table order with each row's `writeDefault` for
 * a null field and no whitespace, right after its predecessor in the record, or first in its
 * container where it has none. A laid-out node the record moves is moved likewise.
 *
 * Preconditions: every ref in `record` is one the layout's record holds, and none occurs twice.
 * A new distribution carries only the fields of its own family's table.
 * Postcondition: for the record read with `layout`, the text is
 * `serializeMpmDocument(parseMpmDocument(text))` of the text read. O(text + nodes × fields).
 */
export function writeMpm(record: MpmRecord, layout: MpmLayout): string {
  const { source, record: read } = layout[LAYOUT];
  const parsed = parseWithRefs(source);
  // The layout's source parsed when `readMpm` made the layout; parsing is deterministic.
  if (!parsed.ok) throw new Error(`the layout's source no longer parses: ${parsed.error.message}`);
  const { root, order } = parsed.value;
  // Sound: a record is a tree of nodes, each with the kind and ref `NodeProperties` names and
  // its slots under the keys its schema gives them.
  const original = new Map<NodeRef, NodeProperties>();
  nodesByRef(read as unknown as NodeProperties, original);
  const kept = new Map<NodeRef, NodeProperties>();
  nodesByRef(record as unknown as NodeProperties, kept);
  for (const ref of original.keys())
    if (!kept.has(ref)) elementAt(order, ref, 'the layout of a record node').detach();
  writeNode(root, ROOT, record as unknown as NodeProperties, { order, original });
  return root.toXML();
}
