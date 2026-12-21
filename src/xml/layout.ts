/**
 * A parsed document as a record adapter lays it out, and the text writer over it: what the MSM
 * adapter (`src/msm/record/xml.ts`) reads beside a record and writes a record back through, with
 * no element tree between the text and the record, and what the MPM adapter
 * (`src/mpm/record/xml.ts`) writes its skeleton with.
 *
 * An adapter reads the parser's DOM ({@link parseLaidOut}'s root): each element's name, its
 * attributes as the lookup of `attributeLookup.ts` scans them ({@link attributesOf}), and its
 * child nodes. It lays every element out, in document order, as a {@link LaidOutElement}: what
 * its record does not model, in the form it is written in. The writer joins the record's fields
 * to that form as `XomTypes`' serializer writes an element: the same name and namespace
 * declarations, the same escaping, ` />` for an element without children (RULE M5).
 */
import type { Element as DomElement, Node as DomNode, Text as DomText } from '@xmldom/xmldom';
import { err, ok, type Result } from '../prelude/index.js';
import type { AttributeName, LookupAttribute } from './attributeLookup.js';
import {
  attributeDeclaration,
  childDefaultNamespace,
  elementDeclaration,
  escapeAttributeValue,
  escapeTextValue,
  parseDocument,
} from './XomTypes.js';

export type { DomElement };

/** An attribute of a parsed element, as {@link attributesOf} reads it. */
export interface ParsedAttribute extends LookupAttribute {
  readonly qualifiedName: string;
  readonly value: string;
}

/** The local name of `element` in the DOM, as `XomTypes`' `Element.wrap` names it. O(1). */
export function localNameOf(element: DomElement): string {
  return element.localName ?? element.nodeName;
}

/** The namespace of `element`, the empty string for none. O(1). */
export function namespaceOf(element: DomElement): string {
  return element.namespaceURI ?? '';
}

/**
 * The attributes of `element`, in document order, without its namespace declarations: every
 * attribute whose name starts with `xmlns`, as `Element.wrap` leaves them out. O(attributes).
 */
export function attributesOf(element: DomElement): ParsedAttribute[] {
  const { attributes } = element;
  const parsed: ParsedAttribute[] = [];
  for (let index = 0; index < attributes.length; index += 1) {
    const attribute = attributes.item(index);
    // Sound: an index below the map's length holds an attribute.
    if (attribute === null) throw new Error(`no attribute at ${String(index)}`);
    const qualifiedName = attribute.name;
    if (qualifiedName.startsWith('xmlns')) continue;
    parsed.push({
      qualifiedName,
      localName: attribute.localName ?? qualifiedName,
      namespaceURI: attribute.namespaceURI ?? '',
      value: attribute.value,
    });
  }
  return parsed;
}

/** True where `node` is an element. */
function isElement(node: DomNode): node is DomElement {
  return node.nodeType === 1;
}

/** The element children of `element`, in document order. O(children). */
export function childElementsOf(element: DomElement): DomElement[] {
  const children: DomElement[] = [];
  for (let node = element.firstChild; node !== null; node = node.nextSibling)
    if (isElement(node)) children.push(node);
  return children;
}

/** Why a text has no layout: the XML parser's message. */
interface NotWellFormed {
  readonly kind: 'notWellFormed';
  readonly message: string;
}

/**
 * The root element `text` parses to, as `XomTypes`' `Builder` parses a document; an error with
 * the parser's message where it does not parse or has no root. O(text).
 */
export function parseLaidOut(text: string): Result<DomElement, NotWellFormed> {
  try {
    return ok(parseDocument(text).root);
  } catch (cause) {
    // `parseDocument` throws its own `ParsingException` for a document with no root element, and
    // lets `@xmldom/xmldom`'s `ParseError` escape for a fatal parser error; both mean the same
    // here.
    return err({
      kind: 'notWellFormed',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

/**
 * An element of a laid-out document: its name, what its record does not model, in the form it is
 * written in, and where it stands. Its index in the document's elements, in document order, is
 * the `NodeRef` of the record node read from it.
 */
export interface LaidOutElement {
  readonly qualifiedName: string;
  readonly prefix: string;
  /** The element's namespace; the empty string for none. */
  readonly namespaceURI: string;
  /**
   * The attributes the record does not model, in document order, each as it is written, with its
   * leading space and the namespace declaration that follows it ({@link attributeText}).
   */
  readonly attributes: string;
  /** Its child nodes, in document order: a text as it is written, or a child element's index. */
  readonly content: readonly (string | number)[];
  /** The index of its parent; null for the root. */
  readonly parent: number | null;
  /** Whether the adapter read the element as a record node. */
  readonly node: boolean;
}

/**
 * The attribute `name="value"` as it is written on an element whose prefix is `elementPrefix`,
 * with its leading space and the namespace declaration that follows it. O(value).
 */
export function attributeText(name: AttributeName, value: string, elementPrefix: string): string {
  const { qualifiedName, namespaceURI } = name;
  const colon = qualifiedName.indexOf(':');
  const prefix = colon < 0 ? '' : qualifiedName.slice(0, colon);
  return ` ${qualifiedName}="${escapeAttributeValue(value)}"${attributeDeclaration(prefix, namespaceURI, elementPrefix)}`;
}

/** `attributes` written as {@link LaidOutElement.attributes} holds them. O(attributes). */
function attributesText(attributes: readonly ParsedAttribute[], elementPrefix: string): string {
  let text = '';
  for (const attribute of attributes)
    text += attributeText(attribute, attribute.value, elementPrefix);
  return text;
}

/**
 * The laid-out element of `element`, named `localName`, at `parent`: `attributes` are the
 * attributes its record does not model, `content` its child nodes, and `node` whether it was read
 * as a record node. O(attributes).
 */
export function laidOutElement(
  element: DomElement,
  localName: string,
  attributes: readonly ParsedAttribute[],
  content: readonly (string | number)[],
  parent: number | null,
  node: boolean,
): LaidOutElement {
  const prefix = element.prefix ?? '';
  return {
    qualifiedName: prefix === '' ? localName : `${prefix}:${localName}`,
    prefix,
    namespaceURI: namespaceOf(element),
    attributes: attributesText(attributes, prefix),
    content,
    parent,
    node,
  };
}

/**
 * The laid-out element of an element made rather than parsed: named `localName` with no prefix,
 * in `namespaceURI` (`''` for none), at `parent`, otherwise as {@link laidOutElement}.
 * O(attributes).
 */
export function madeLaidOutElement(
  localName: string,
  namespaceURI: string,
  attributes: readonly ParsedAttribute[],
  content: readonly (string | number)[],
  parent: number | null,
  node: boolean,
): LaidOutElement {
  return {
    qualifiedName: localName,
    prefix: '',
    namespaceURI,
    attributes: attributesText(attributes, ''),
    content,
    parent,
    node,
  };
}

/**
 * The child nodes of `element` as {@link LaidOutElement.content} holds them: each text as it is
 * written, and each element child as the index `child` lays it out at. Comments, processing
 * instructions and CDATA sections are left out, as `Element.wrap` leaves them out. Calls `child`
 * once per element child, in document order. O(children).
 */
export function contentOf(
  element: DomElement,
  child: (element: DomElement) => number,
): (string | number)[] {
  const content: (string | number)[] = [];
  for (let node = element.firstChild; node !== null; node = node.nextSibling) {
    if (isElement(node)) content.push(child(node));
    else if (node.nodeType === 3) content.push(escapeTextValue((node as DomText).data));
  }
  return content;
}

/**
 * The text of `element` before its first element child, as the layout writes it: the data of its
 * text children there, joined. Comments, processing instructions and CDATA sections are passed
 * over, as {@link contentOf} leaves them out, so the texts either side of one are written, and
 * read back, as one text. O(children).
 */
export function leadingTextOf(element: DomElement): string {
  let text = '';
  for (let node = element.firstChild; node !== null && !isElement(node); node = node.nextSibling)
    if (node.nodeType === 3) text += (node as DomText).data;
  return text;
}

/** `content` without the texts before its first element child. O(content). */
function withoutLeadingText(content: (string | number)[]): (string | number)[] {
  const first = content.findIndex((item) => typeof item === 'number');
  return first < 0 ? [] : content.slice(first);
}

/**
 * Lay out `element` and its subtree into `elements`, as no record node: every attribute and every
 * child as the document has it. Returns the element's index. O(subtree).
 */
export function layOutUnmodelled(
  elements: LaidOutElement[],
  element: DomElement,
  parent: number | null,
): number {
  return layOutSubtree(elements, element, parent, KEEP_ALL);
}

/** What a laid-out document keeps of each element, by the element's index. */
export interface Kept {
  /** Whether the element keeps `attribute`. */
  readonly attribute: (index: number, attribute: ParsedAttribute) => boolean;
  /** Whether the element keeps the text before its first element child ({@link leadingTextOf}). */
  readonly leadingText: (index: number) => boolean;
}

/** Every attribute and every text kept. */
const KEEP_ALL: Kept = { attribute: () => true, leadingText: () => true };

/**
 * The document under `root` laid out whole, in document order, every element as no record node
 * holding what `kept` keeps of it. O(document).
 */
export function layOutDocument(root: DomElement, kept: Kept): LaidOutElement[] {
  const elements: LaidOutElement[] = [];
  layOutSubtree(elements, root, null, kept);
  return elements;
}

/** {@link layOutDocument} of `element`, appended to `elements` under `parent`. O(subtree). */
function layOutSubtree(
  elements: LaidOutElement[],
  element: DomElement,
  parent: number | null,
  kept: Kept,
): number {
  const index = reserve(elements);
  const content = contentOf(element, (child) => layOutSubtree(elements, child, index, kept));
  const attributes = attributesOf(element).filter((attribute) => kept.attribute(index, attribute));
  elements[index] = laidOutElement(
    element,
    localNameOf(element),
    attributes,
    kept.leadingText(index) ? content : withoutLeadingText(content),
    parent,
    false,
  );
  return index;
}

/**
 * The next index of `elements`, held for an element whose subtree is laid out before it is:
 * the caller puts the element there once its content is known. O(1).
 */
export function reserve(elements: LaidOutElement[]): number {
  elements.push(RESERVED);
  return elements.length - 1;
}

const RESERVED: LaidOutElement = {
  qualifiedName: '',
  prefix: '',
  namespaceURI: '',
  attributes: '',
  content: [],
  parent: null,
  node: false,
};

/**
 * The start of `element`'s start tag where the default namespace in scope is `inheritedDefault`:
 * `<`, its name and its namespace declaration, as `XomTypes` writes them. O(1).
 */
export function startTag(
  element: Pick<LaidOutElement, 'qualifiedName' | 'prefix' | 'namespaceURI'>,
  inheritedDefault: string,
): string {
  return `<${element.qualifiedName}${elementDeclaration(element.prefix, element.namespaceURI, inheritedDefault)}`;
}

/** The default namespace in scope for `element`'s children. O(1). */
export function childDefault(
  element: Pick<LaidOutElement, 'prefix' | 'namespaceURI'>,
  inheritedDefault: string,
): string {
  return childDefaultNamespace(element.prefix, element.namespaceURI, inheritedDefault);
}

/**
 * The element whose start tag is `open` and whose name is `qualifiedName`, holding `inner`: ` />`
 * where `inner` is empty, the content and the end tag otherwise. O(1).
 */
export function closed(open: string, qualifiedName: string, inner: string): string {
  return inner === '' ? `${open} />` : `${open}>${inner}</${qualifiedName}>`;
}

/**
 * The text of the element at `index` of `elements` and its subtree, written as laid out, where
 * the default namespace in scope is `inheritedDefault`. O(subtree).
 */
export function laidOutText(
  elements: readonly LaidOutElement[],
  index: number,
  inheritedDefault: string,
): string {
  // Sound: an index of a laid-out document's content is the index of one of its elements.
  const element = elements[index] as LaidOutElement;
  const inner = childDefault(element, inheritedDefault);
  let text = '';
  for (const item of element.content)
    text += typeof item === 'string' ? item : laidOutText(elements, item, inner);
  return closed(
    startTag(element, inheritedDefault) + element.attributes,
    element.qualifiedName,
    text,
  );
}
