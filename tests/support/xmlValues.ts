import { Builder, Element } from '../../src/xml/XomTypes.js';
import { javaDoubleOrNull } from '../../src/supplementary/parseJavaDouble.js';
import { parseTemporalText } from '../../src/mpm/read/temporalValue.js';

/**
 * Whether two XML texts say the same, value for value: the same elements, by local name and
 * namespace, in the same order with the same text between them, and on each element the same
 * attributes, by local name and namespace, in any order, each with the same value. A value is
 * the same where the texts are, where both read as the same number in any spelling (`120.0`,
 * `1.2E2`, `120`), and where both are the same MPM temporal value (`1.0ms`, `1ms`).
 *
 * Answers the first difference, located by a path of local names and child positions, or null
 * where there is none. O(text).
 */
export function xmlValueDifference(a: string, b: string): string | null {
  return elementDifference(rootOf(a), rootOf(b), '');
}

function rootOf(text: string): Element {
  return new Builder().build(text).getRootElement();
}

/** Two attribute texts that state the same value. */
function sameValue(a: string, b: string): boolean {
  if (a === b) return true;
  const x = javaDoubleOrNull(a);
  const y = javaDoubleOrNull(b);
  if (x !== null || y !== null)
    return x !== null && y !== null && (x === y || (isNaN(x) && isNaN(y)));
  const s = parseTemporalText(a);
  const t = parseTemporalText(b);
  return s !== null && t !== null && s.value === t.value && s.suffix === t.suffix;
}

/**
 * The attributes of a freshly parsed element, by `{namespace}localName`: read off the DOM node it
 * wraps, which the XOM layer exposes no list of, namespace declarations left out as it leaves them.
 */
function attributesOf(element: Element): ReadonlyMap<string, string> {
  const dom = element.getDomNode() as globalThis.Element;
  return new Map(
    Array.from(dom.attributes)
      .filter((attribute) => !attribute.name.startsWith('xmlns'))
      .map((attribute) => [
        `{${attribute.namespaceURI ?? ''}}${attribute.localName}`,
        attribute.value,
      ]),
  );
}

/**
 * The children of `element`, adjacent texts joined: the XOM layer drops a comment and keeps the
 * texts either side of it apart, which a reparse of its serialization joins.
 */
function childrenOf(element: Element): readonly (Element | string)[] {
  const children: (Element | string)[] = [];
  for (let i = 0; i < element.getChildCount(); i++) {
    const child = element.getChild(i);
    const last = children.at(-1);
    if (child instanceof Element) children.push(child);
    else if (typeof last === 'string') children[children.length - 1] = last + child.getValue();
    else children.push(child.getValue());
  }
  return children;
}

function elementDifference(a: Element, b: Element, path: string): string | null {
  const here = `${path}/${a.getLocalName()}`;
  if (a.getLocalName() !== b.getLocalName() || a.getNamespaceURI() !== b.getNamespaceURI())
    return (
      `${here}: element {${a.getNamespaceURI()}}${a.getLocalName()} against ` +
      `{${b.getNamespaceURI()}}${b.getLocalName()}`
    );
  const attributesA = attributesOf(a);
  const attributesB = attributesOf(b);
  for (const name of new Set([...attributesA.keys(), ...attributesB.keys()])) {
    const x = attributesA.get(name);
    const y = attributesB.get(name);
    if (x === undefined || y === undefined || !sameValue(x, y))
      return `${here}@${name}: ${JSON.stringify(x ?? null)} against ${JSON.stringify(y ?? null)}`;
  }
  const childrenA = childrenOf(a);
  const childrenB = childrenOf(b);
  if (childrenA.length !== childrenB.length)
    return `${here}: ${childrenA.length} children against ${childrenB.length}`;
  for (const [i, x] of childrenA.entries()) {
    const y = childrenB[i]!;
    if (x instanceof Element && y instanceof Element) {
      const difference = elementDifference(x, y, `${here}[${i}]`);
      if (difference !== null) return difference;
    } else if (x !== y) return `${here}[${i}]: ${describe(x)} against ${describe(y)}`;
  }
  return null;
}

function describe(child: Element | string): string {
  return typeof child === 'string' ? JSON.stringify(child) : `<${child.getLocalName()}>`;
}
