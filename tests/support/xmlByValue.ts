import {
  DOMParser,
  onErrorStopParsing,
  type Element as DomElement,
  type Node as DomNode,
} from '@xmldom/xmldom';
import { parseJavaDouble } from '../../src/supplementary/parseJavaDouble.js';

/**
 * XML compared by value: the equivalence the gate holds this port's documents to against meico's.
 *
 * Two documents are equal by value where their document elements are, and two elements are where
 * they have
 * - the same name: namespace URI and local name;
 * - the same attributes, by namespace URI and local name, in any order, each with an equal value:
 *   the same text, or two texts that both read as numbers ({@link readsAsNumber}) and read as the
 *   same number;
 * - the same children in the same order: elements equal by value, text runs (adjacent text and
 *   CDATA read as one) equal as text, comments and processing instructions equal as text.
 *
 * Not compared: the XML declaration, namespace declarations and prefixes, attribute order, and how
 * a value is serialized (quotes, escapes, the form of an empty element, a number's spelling).
 */

// [knowledge] Equal numbers compare with `===`, so `-0.0` equals `0`. `String` writes negative
// zero as `0` and `parseFloat` reads it back as positive zero, so a sign of zero cannot survive a
// document this port writes and reads; and no MSM or MPM value means anything by it: a date, a
// duration, a velocity or a millisecond of either sign of zero renders the same MIDI.

/** Where two documents first differ, and what each has there. */
export interface XmlDifference {
  /**
   * The element, as an XPath step per ancestor: its qualified name, with its 1-based position
   * among same-named siblings where it has any (`/msm/part[2]/dated/score/note[14]`). A difference
   * in content ends in the child's position among all children (`.../score/node()[3]`). Names are
   * the expected document's.
   */
  readonly path: string;
  /**
   * What differs: the element's name, one attribute, a child of a different kind or a missing
   * one, or a text run.
   */
  readonly kind: 'name' | 'attribute' | 'child' | 'text';
  /** The attribute's qualified name where `kind` is `attribute`, null otherwise. */
  readonly attribute: string | null;
  /** What the actual document has there, null where it has nothing. */
  readonly actual: string | null;
  /** What the expected document has there, null where it has nothing. */
  readonly expected: string | null;
}

/** What a comparison forgives beyond spelling and order. */
export interface XmlByValueOptions {
  /**
   * Attributes compared by presence alone, by qualified name: each must be on an element where
   * the other document has it, with any value. For values neither side computes
   * deterministically, such as the draws of an imprecision map, which Java and this port take
   * from different generators.
   */
  readonly presenceOnly?: ReadonlySet<string>;
}

/**
 * The first difference between `actual` and `expected` read as XML by value, in document order
 * of `expected`, or null where they are equal by value.
 *
 * Precondition: both texts are well-formed XML; a text that is not throws the parser's error.
 * Postcondition: null exactly when the documents are equal by value under `options`, a relation
 * symmetric in the two documents. O(nodes + attributes) of both.
 */
export function firstXmlDifference(
  actual: string,
  expected: string,
  options: XmlByValueOptions = {},
): XmlDifference | null {
  const presenceOnly = options.presenceOnly ?? new Set<string>();
  return elementDifference(documentElement(actual), documentElement(expected), '', presenceOnly);
}

/** `difference` as one line: path, attribute, and both values. */
export function describeXmlDifference(difference: XmlDifference): string {
  const at =
    difference.attribute === null ? difference.path : `${difference.path}/@${difference.attribute}`;
  const quote = (text: string | null): string => (text === null ? 'nothing' : `"${text}"`);
  return `${at}: ${difference.kind} differs: actual ${quote(difference.actual)}, expected ${quote(difference.expected)}`;
}

/**
 * Nothing where `actual` and `expected` are equal by value; otherwise throws an error that
 * {@link describeXmlDifference describes} the first difference. O(nodes + attributes) of both.
 */
export function assertSameXmlByValue(
  actual: string,
  expected: string,
  options: XmlByValueOptions = {},
): void {
  const difference = firstXmlDifference(actual, expected, options);
  if (difference !== null)
    throw new Error(`XML differs by value at ${describeXmlDifference(difference)}`);
}

/**
 * Whether `text` reads as a number: a decimal literal as `Double.parseDouble` reads it, without
 * the surrounding whitespace or the `d`/`f` suffix it also takes. That covers every finite number
 * Java's `Double.toString` writes (`720.0`, `1.0E-4`, `-0.0`) and JavaScript's `String` writes
 * (`720`, `1e-7`, `1e+21`). `NaN` and the infinities are spelled alike on both sides and compare
 * as text.
 */
export function readsAsNumber(text: string): boolean {
  return DECIMAL.test(text);
}

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Whether two attribute values are equal by value: as text, or as numbers where both are. */
export function sameAttributeValue(actual: string, expected: string): boolean {
  if (actual === expected) return true;
  if (!readsAsNumber(actual) || !readsAsNumber(expected)) return false;
  return parseJavaDouble(actual, 'actual') === parseJavaDouble(expected, 'expected');
}

/**
 * Canonicalize generated meico UUIDs by first-occurrence order (`meico_UUID_1`, ...), so that
 * per-run ids compare equal while the references between them (`goto/@target.id` to
 * `marker/@xml:id`) stay checkable. O(text).
 */
export function canonicalMeicoUuids(xml: string): string {
  const names = new Map<string, string>();
  return xml.replace(
    /meico_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => {
      const known = names.get(id);
      if (known !== undefined) return known;
      const name = `meico_UUID_${String(names.size + 1)}`;
      names.set(id, name);
      return name;
    },
  );
}

function documentElement(xml: string): DomElement {
  const root = new DOMParser({ onError: onErrorStopParsing }).parseFromString(
    xml,
    'text/xml',
  ).documentElement;
  if (root === null) throw new Error('the text has no document element');
  return root;
}

/** One child of an element as the comparison sees it: adjacent text and CDATA are one run. */
type Content =
  | { readonly kind: 'element'; readonly element: DomElement }
  | { readonly kind: 'text' | 'comment' | 'processing instruction'; readonly text: string };

/** The children of `element` as {@link Content}, in document order. O(children). */
function contentOf(element: DomElement): readonly Content[] {
  const content: Content[] = [];
  for (const node of Array.from(element.childNodes)) {
    const kind = CONTENT_KIND.get(node.nodeType);
    if (kind === undefined) continue;
    if (kind === 'element') {
      content.push({ kind, element: node as DomElement });
      continue;
    }
    const text =
      kind === 'processing instruction'
        ? `${node.nodeName} ${node.nodeValue ?? ''}`
        : (node.nodeValue ?? '');
    const last = content.at(-1);
    if (kind === 'text' && last?.kind === 'text')
      content[content.length - 1] = { kind, text: last.text + text };
    else content.push({ kind, text });
  }
  return content;
}

/** The kind of content each DOM node type is; a node type not here is not content. */
const CONTENT_KIND: ReadonlyMap<number, Content['kind']> = new Map([
  [1, 'element'],
  [3, 'text'],
  [4, 'text'],
  [7, 'processing instruction'],
  [8, 'comment'],
] as const);

function expandedName(node: DomNode): string {
  const local = node.localName ?? node.nodeName;
  return node.namespaceURI === null ? local : `{${node.namespaceURI}}${local}`;
}

/** The attributes of `element` by expanded name, namespace declarations aside. */
function attributesOf(element: DomElement): ReadonlyMap<string, { name: string; value: string }> {
  const all = Array.from({ length: element.attributes.length }, (_, i) =>
    element.attributes.item(i),
  );
  return new Map(
    all
      .filter((a) => a !== null)
      .filter((a) => a.namespaceURI !== 'http://www.w3.org/2000/xmlns/')
      .map((a) => [expandedName(a), { name: a.nodeName, value: a.value }]),
  );
}

function describeContent(content: Content | undefined): string | null {
  if (content === undefined) return null;
  return content.kind === 'element'
    ? `<${content.element.nodeName}>`
    : `${content.kind} "${content.text}"`;
}

/** The XPath step of each element child of `content`, by its expected name and position. */
function stepsOf(content: readonly Content[]): readonly string[] {
  const elements = content.flatMap((c) => (c.kind === 'element' ? [c.element.nodeName] : []));
  const counts = elements.reduce(
    (m, name) => m.set(name, (m.get(name) ?? 0) + 1),
    new Map<string, number>(),
  );
  const seen = new Map<string, number>();
  return content.map((c) => {
    if (c.kind !== 'element') return '';
    const name = c.element.nodeName;
    const position = (seen.get(name) ?? 0) + 1;
    seen.set(name, position);
    return counts.get(name) === 1 ? name : `${name}[${String(position)}]`;
  });
}

function elementDifference(
  actual: DomElement,
  expected: DomElement,
  path: string,
  presenceOnly: ReadonlySet<string>,
): XmlDifference | null {
  const here = path === '' ? `/${expected.nodeName}` : path;
  if (expandedName(actual) !== expandedName(expected))
    return {
      path: here,
      kind: 'name',
      attribute: null,
      actual: expandedName(actual),
      expected: expandedName(expected),
    };
  return (
    attributeDifference(actual, expected, here, presenceOnly) ??
    childDifference(actual, expected, here, presenceOnly)
  );
}

function attributeDifference(
  actual: DomElement,
  expected: DomElement,
  path: string,
  presenceOnly: ReadonlySet<string>,
): XmlDifference | null {
  const ours = attributesOf(actual);
  const theirs = attributesOf(expected);
  const differs = (name: string, a: string | null, e: string | null): XmlDifference => ({
    path,
    kind: 'attribute',
    attribute: name,
    actual: a,
    expected: e,
  });
  const missingOrUnequal = firstAnswer(theirs, ([key, { name, value }]) => {
    const mine = ours.get(key);
    if (mine === undefined) return differs(name, null, value);
    if (presenceOnly.has(name) || sameAttributeValue(mine.value, value)) return null;
    return differs(name, mine.value, value);
  });
  return (
    missingOrUnequal ??
    firstAnswer(ours, ([key, { name, value }]) =>
      theirs.has(key) ? null : differs(name, value, null),
    )
  );
}

function childDifference(
  actual: DomElement,
  expected: DomElement,
  path: string,
  presenceOnly: ReadonlySet<string>,
): XmlDifference | null {
  const ours = contentOf(actual);
  const theirs = contentOf(expected);
  const steps = stepsOf(theirs);
  const positions = Array.from({ length: Math.max(ours.length, theirs.length) }, (_, i) => i);
  return firstAnswer(positions, (i) => {
    const mine = ours[i];
    const reference = theirs[i];
    const position = `${path}/node()[${String(i + 1)}]`;
    if (mine === undefined || reference === undefined || mine.kind !== reference.kind)
      return {
        path: position,
        kind: 'child',
        attribute: null,
        actual: describeContent(mine),
        expected: describeContent(reference),
      };
    if (mine.kind === 'element' && reference.kind === 'element')
      return elementDifference(
        mine.element,
        reference.element,
        `${path}/${steps[i] ?? ''}`,
        presenceOnly,
      );
    if (mine.kind === 'element' || reference.kind === 'element' || mine.text === reference.text)
      return null;
    return {
      path: position,
      kind: 'text',
      attribute: null,
      actual: mine.text,
      expected: reference.text,
    };
  });
}

/** The first non-null `answer(x)` over `xs`, in order, or null. Calls `answer` up to the first. */
function firstAnswer<A, B>(xs: Iterable<A>, answer: (x: A) => B | null): B | null {
  for (const x of xs) {
    const found = answer(x);
    if (found !== null) return found;
  }
  return null;
}
