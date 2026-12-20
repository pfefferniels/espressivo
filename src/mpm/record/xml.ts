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
 * Which elements the record models, and under which key, is the schema table of `schema.ts`.
 * Reading and writing both walk it, so the two cannot disagree on what a node is.
 */
import { Builder, Element } from '../../xml/XomTypes.js';
import { attributeTextOf, newAttribute, setAttributeText } from '../../xml/attributes.js';
import { elementAt, err, ok, type Result } from '../../prelude/index.js';
import { MPM_NAMESPACE } from '../names.js';
import { decodeField, encodeField, nodeRef, sameField, type NodeRef } from './fields.js';
import type { MpmRecord } from './document.js';
import {
  ROOT,
  schemaOf,
  slotNodes,
  type NodeProperties,
  type Schema,
  type Slot,
} from './schema.js';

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
