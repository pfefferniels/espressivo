/**
 * The MSM one `convertMei` call fills: a draft of each element it writes, mutable while the walk
 * runs (ARCHITECTURE.md RULE I1, boundary 2), and frozen once the walk is over into the record of
 * the document and the layout it is written through ({@link frozenMsm}).
 *
 * A draft holds what the element would: its name and namespace, its attributes as text in the
 * order they were set, its children and its text. Each function here does to a draft what the
 * `Element` method it names does to an element, so that the converter reads and writes its MSM as
 * meico's converter reads and writes its XOM tree.
 *
 * [knowledge] A draft keeps attribute text, not field values: the converter compares texts it
 * wrote (a `<goto>`'s date with another's, a tie partner's `midi.pitch` with a note's), parses
 * them back with `parseFloat` and `parseInt` as meico does, and reads attributes no table models
 * (`@layer`, `@semi`, `@dur`). The record is read from the texts once, at the freeze, as
 * `readMsm` reads the element written (`madeMsm`).
 */
import { madeMsm, type MadeTree, type MsmRead } from '../msm/record/xml.js';
import { MissingNodeError } from '../xml/errors.js';
import { attribute } from '../xml/tree.js';
import type { Element } from '../xml/XomTypes.js';

/** The namespace of `xml:id`. */
export const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** An attribute of a draft: its name, and its text, which the conversion may set again. */
export interface DraftAttribute {
  readonly qualifiedName: string;
  readonly localName: string;
  /** The empty string for none. */
  readonly namespaceURI: string;
  value: string;
}

/**
 * A draft of an MSM element: an entry of a map at any depth, a map, an environment or the root.
 * Its children are element children; `text` is its text, which a `<lyrics>` holds and no draft
 * with children does.
 */
export interface Draft {
  readonly localName: string;
  /** The empty string for none, as for every MSM element; a clone of an MEI element keeps its. */
  readonly namespaceURI: string;
  readonly attributes: DraftAttribute[];
  readonly children: Draft[];
  text: string;
}

/**
 * A draft of an MSM document. `root` is the `<msm>` element, whose children are not used;
 * `global` and each of `parts` hold the maps of their `<dated>` as their children, which the
 * freeze puts after an empty `<header>` and in a `<dated>`, as meico's `Msm.createMsm` and
 * `Msm.makePart` lay them out.
 */
export interface MsmDraft {
  readonly root: Draft;
  readonly global: Draft;
  readonly parts: Draft[];
}

/** A new draft named `localName` in no namespace, with no attribute and no content. */
export function newDraft(localName: string): Draft {
  return { localName, namespaceURI: '', attributes: [], children: [], text: '' };
}

/**
 * A draft of `element` with its name, namespace and attributes and no content: what meico's
 * `Helper.cloneElement` makes of it. O(attributes).
 */
export function draftOf(element: Element): Draft {
  const attributes = element.getAttributeList().map((attribute) => ({
    qualifiedName: attribute.getQualifiedName(),
    localName: attribute.getLocalName(),
    namespaceURI: attribute.getNamespaceURI(),
    value: attribute.getValue(),
  }));
  return {
    localName: element.getLocalName(),
    namespaceURI: element.getNamespaceURI(),
    attributes,
    children: [],
    text: '',
  };
}

/** A copy of `draft` with its attributes and no content, as `Helper.cloneElement`. O(attributes). */
export function shallowCopy(draft: Draft): Draft {
  return { ...draft, attributes: draft.attributes.map((a) => ({ ...a })), children: [], text: '' };
}

/** A copy of `draft` and its content at any depth, sharing nothing with it. O(subtree). */
export function deepCopy(draft: Draft): Draft {
  return { ...shallowCopy(draft), children: draft.children.map(deepCopy), text: draft.text };
}

/**
 * The first attribute of `draft` whose local or qualified name is `name`, in any namespace:
 * `Element.getAttribute(name)`'s answer. Null where none is. O(attributes).
 */
export function attributeNamed(draft: Draft, name: string): DraftAttribute | null {
  return draft.attributes.find((a) => a.localName === name || a.qualifiedName === name) ?? null;
}

/** The text of {@link attributeNamed}; null where `draft` carries none. O(attributes). */
export function valueNamed(draft: Draft, name: string): string | null {
  return attributeNamed(draft, name)?.value ?? null;
}

/**
 * The attribute of local name `name` that `tree.ts`'s `attribute` finds: the first in no
 * namespace, else the first in `draft`'s own, else the first in the XML namespace; null where
 * none is. O(attributes).
 */
export function foundAttribute(draft: Draft, name: string): DraftAttribute | null {
  const named = draft.attributes.filter((a) => a.localName === name);
  return (
    named.find((a) => a.namespaceURI === '') ??
    named.find((a) => a.namespaceURI === draft.namespaceURI) ??
    named.find((a) => a.namespaceURI === XML_NAMESPACE) ??
    null
  );
}

/**
 * {@link foundAttribute}, where its absence is a broken invariant of the conversion.
 * @throws {MissingNodeError} `draft` carries no such attribute, with `requireAttribute`'s message
 */
export function requireAttribute(draft: Draft, name: string): DraftAttribute {
  const found = foundAttribute(draft, name);
  if (found === null) throw new MissingNodeError(`no attribute '${name}' found`);
  return found;
}

/** The text of {@link requireAttribute}. @throws {MissingNodeError} as it */
export function requireValue(draft: Draft, name: string): string {
  return requireAttribute(draft, name).value;
}

/** `draft`'s `xml:id` attribute; null where it carries none. O(attributes). */
export function xmlIdOf(draft: Draft): DraftAttribute | null {
  return (
    draft.attributes.find((a) => a.localName === 'id' && a.namespaceURI === XML_NAMESPACE) ?? null
  );
}

/**
 * Put `attribute` last on `draft`, as `Element.addAttribute` does: first removing the attribute it
 * replaces, which for one in no namespace is {@link attributeNamed}'s and for one in a namespace
 * the one of its local name there. O(attributes).
 */
function putAttribute(draft: Draft, attribute: DraftAttribute): void {
  const { localName, namespaceURI } = attribute;
  const replaced =
    namespaceURI === ''
      ? attributeNamed(draft, localName)
      : (draft.attributes.find(
          (a) => a.localName === localName && a.namespaceURI === namespaceURI,
        ) ?? null);
  if (replaced !== null) removeAttribute(draft, replaced);
  draft.attributes.push(attribute);
}

/** Set `name`, in no namespace, to `value` on `draft`, as `Element.addAttribute`. O(attributes). */
export function setAttribute(draft: Draft, name: string, value: string): void {
  putAttribute(draft, { qualifiedName: name, localName: name, namespaceURI: '', value });
}

/** Set `draft`'s `xml:id` to `value`, as `Element.addAttribute`. O(attributes). */
export function setXmlId(draft: Draft, value: string): void {
  putAttribute(draft, {
    qualifiedName: 'xml:id',
    localName: 'id',
    namespaceURI: XML_NAMESPACE,
    value,
  });
}

/**
 * Give `draft` the id `element` carries, under its name and namespace, as `ids.ts`'s `copyId`;
 * nothing where `element` carries none. Answers the attribute set, or null. O(attributes).
 */
export function copyIdInto(element: Element, draft: Draft): DraftAttribute | null {
  const id = attribute('id', element);
  if (id === null) return null;
  const copy = {
    qualifiedName: id.getQualifiedName(),
    localName: id.getLocalName(),
    namespaceURI: id.getNamespaceURI(),
    value: id.getValue(),
  };
  putAttribute(draft, copy);
  return copy;
}

/** Remove `attribute` from `draft`, where it is one of its attributes. O(attributes). */
export function removeAttribute(draft: Draft, attribute: DraftAttribute): void {
  const at = draft.attributes.indexOf(attribute);
  if (at !== -1) draft.attributes.splice(at, 1);
}

/** The children of `draft` of local name `name`, in order. O(children). */
export function childrenNamed(draft: Draft, name: string): Draft[] {
  return draft.children.filter((child) => child.localName === name);
}

/** The first child of `draft` of local name `name`; null where none is. O(children). */
export function childNamed(draft: Draft, name: string): Draft | null {
  return draft.children.find((child) => child.localName === name) ?? null;
}

/**
 * {@link childNamed}, where its absence is a broken invariant of the conversion.
 * @throws {MissingNodeError} `draft` holds no such child, with `requireFirstChildElement`'s
 *   message
 */
export function requireChild(draft: Draft, name: string): Draft {
  const found = childNamed(draft, name);
  if (found === null) throw new MissingNodeError(`no child element '${name}' found`);
  return found;
}

/** Remove `child` from `draft`'s children, where it is one of them. O(children). */
export function removeChild(draft: Draft, child: Draft): void {
  const at = draft.children.indexOf(child);
  if (at !== -1) draft.children.splice(at, 1);
}

/**
 * Every draft below `draft` at any depth for which `matches` holds, in document order: an element
 * before its children. O(subtree).
 */
export function descendantsWhere(draft: Draft, matches: (d: Draft) => boolean): Draft[] {
  const found: Draft[] = [];
  const visit = (parent: Draft): void => {
    for (const child of parent.children) {
      if (matches(child)) found.push(child);
      visit(child);
    }
  };
  visit(draft);
  return found;
}

/**
 * The drafts below `draft` at any depth for which `matches` holds, in reverse document order, one
 * at a time: each child's subtree, last child first, before the child itself. A caller that stops
 * at the first hit pays for the drafts it passed; `draft` must not change while it iterates.
 * O(1) a step, amortized over the subtree.
 */
export function* lastFirstWhere(draft: Draft, matches: (d: Draft) => boolean): Generator<Draft> {
  for (let at = draft.children.length - 1; at >= 0; at -= 1) {
    const child = draft.children[at];
    if (child === undefined) continue;
    yield* lastFirstWhere(child, matches);
    if (matches(child)) yield child;
  }
}

/**
 * Insert `entry` into `map` by its date, as meico's `Helper.addToMap`: where `entry` has a date,
 * right after the last draft below `map`, at any depth and in document order, whose date is not
 * later, at the front where every one is later, and last where none below `map` has a date; last
 * where `entry` has none. A draft found below a child of `map` puts `entry` first, as meico's
 * `indexOf` answers -1 for it.
 *
 * O(the drafts below `map` after the one found, plus `map`'s children).
 */
export function insertByDate(entry: Draft, map: Draft): void {
  const dateText = valueNamed(entry, 'date');
  if (dateText === null) {
    map.children.push(entry);
    return;
  }
  const date = parseFloat(dateText);
  let sawDated = false;
  for (const dated of lastFirstWhere(map, (d) => attributeNamed(d, 'date') !== null)) {
    sawDated = true;
    if (parseFloat(requireValue(dated, 'date')) <= date) {
      // [knowledge] Searched from the end: an entry is mostly put after the last one, and no
      // draft is twice among `map`'s children, so the last index is the only one.
      map.children.splice(map.children.lastIndexOf(dated) + 1, 0, entry);
      return;
    }
  }
  if (sawDated) map.children.unshift(entry);
  else map.children.push(entry);
}

/**
 * The draft of a new MSM document: its root carrying `title`, its `xml:id` `id` and
 * `pulsesPerQuarter` `ppq`, and a global environment holding the eight empty global maps in
 * meico's order, as `Msm.createMsm` makes it; no part. O(1).
 */
export function newMsmDraft(title: string, id: string, ppq: number): MsmDraft {
  const root = newDraft('msm');
  setAttribute(root, 'title', title);
  setXmlId(root, id);
  setAttribute(root, 'pulsesPerQuarter', String(ppq));
  const global = newDraft('global');
  global.children.push(
    ...[
      'timeSignatureMap',
      'keySignatureMap',
      'markerMap',
      'sectionMap',
      'phraseMap',
      'sequencingMap',
      'pedalMap',
      'miscMap',
    ].map(newDraft),
  );
  return { root, global, parts: [] };
}

/**
 * The draft of a new part carrying `name`, `number`, `midi.channel` and `midi.port`, holding the
 * empty part maps in meico's order and a `miscMap` holding an empty `tupletSpanMap`, as
 * `Msm.makePartFromString` makes it. O(1).
 */
export function newPartDraft(
  name: string,
  number: string,
  midiChannel: number,
  midiPort: number,
): Draft {
  const part = newDraft('part');
  setAttribute(part, 'name', name);
  setAttribute(part, 'number', number);
  setAttribute(part, 'midi.channel', String(midiChannel));
  setAttribute(part, 'midi.port', String(midiPort));
  const miscMap = newDraft('miscMap');
  miscMap.children.push(newDraft('tupletSpanMap'));
  const maps = ['timeSignatureMap', 'keySignatureMap', 'markerMap', 'sequencingMap', 'pedalMap'];
  part.children.push(...maps.map(newDraft), newDraft('phraseMap'), miscMap, newDraft('score'));
  return part;
}

/** An element in no namespace named `localName`, holding `children` and nothing else. */
function plainTree(localName: string, children: readonly MadeTree[] = []): MadeTree {
  return { localName, namespaceURI: '', attributes: [], text: '', children };
}

/** The environment `draft` drafts, as written: an empty `<header>`, then its maps in a `<dated>`. */
function environmentTree(draft: Draft): MadeTree {
  return {
    localName: draft.localName,
    namespaceURI: draft.namespaceURI,
    attributes: draft.attributes,
    text: draft.text,
    children: [plainTree('header'), plainTree('dated', draft.children)],
  };
}

/**
 * The document `draft` drafts, made ({@link madeMsm}): its root holding the global environment
 * and then the parts, each as {@link environmentTree} writes it.
 *
 * Precondition: `draft` has the shape {@link MsmDraft} states: the root's children unused, and
 * no draft holding text and children both. Postcondition: the record and layout `readMsm` reads
 * from the text meico's XOM writes for the elements drafted; `draft` is not changed.
 * O(drafts + attributes).
 */
export function frozenMsm(draft: MsmDraft): MsmRead {
  return madeMsm({
    localName: draft.root.localName,
    namespaceURI: draft.root.namespaceURI,
    attributes: draft.root.attributes,
    text: '',
    children: [draft.global, ...draft.parts].map(environmentTree),
  });
}
