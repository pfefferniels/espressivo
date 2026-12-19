/**
 * Attribute reads over a raw MPM or MSM tree — the only way the readers in this directory, and
 * the expression and comparison layers above them, read an attribute value.
 *
 * Reads use {@link attribute} from `xml/tree.js` rather than `Element.getAttribute`, because its
 * three-namespace lookup is what resolves `xml:id` under the bare name `id` — the spelling every
 * id in this port is read with. `xml/tree.js`'s `allChildElements` and its two-argument
 * `firstChildElement` are NOT used by these readers: navigate with `Element.getChildElements` /
 * `Element.getFirstChildElement`, whose cost is a scan of one child list.
 *
 * Writing is not here. The expression transform owns the one writer (`src/expression/edits.ts`),
 * and an {@link AttributeReader} is how it lets a reader see the document as its planned edits
 * would leave it.
 */
import type { Element } from '../../xml/XomTypes.js';
import { attribute } from '../../xml/tree.js';

/** The raw text of `name` on `element`, or null when the attribute is absent. */
export function readAttributeValue(element: Element, name: string): string | null {
  return attribute(name, element)?.getValue() ?? null;
}

/**
 * `name` read as a number with `parseFloat` semantics — the renderer's own reading for
 * every attribute that is not a style-resolvable level (levels go through
 * `styleScope.resolveLevel`, which must try the def lookup first).
 *
 * NaN for both "absent" and "not a number"; callers that care distinguish them with
 * {@link readAttributeValue}. `parseFloat` is lenient in the same way the renderer is:
 * `"120bpm"` reads as 120.
 */
export function readNumericAttributeValue(element: Element, name: string): number {
  const raw = readAttributeValue(element, name);
  return raw === null ? NaN : parseFloat(raw);
}

/** The text of `@name` on `element` as a run sees it, or null when the attribute is absent. */
export type AttributeReader = (element: Element, name: string) => string | null;

/** The parsed tree, unamended. */
export const readParsed: AttributeReader = readAttributeValue;

/**
 * `@name` read through `read` with `parseFloat` semantics — the renderer's own reading for every
 * attribute that is not a style-resolvable level. NaN for both absent and non-numeric.
 */
export function readNumber(read: AttributeReader, element: Element, name: string): number {
  const raw = read(element, name);
  return raw === null ? NaN : parseFloat(raw);
}

/** `parseFloat` of an attribute that is physically present, or null when it is not. */
export function presentNumber(
  read: AttributeReader,
  element: Element,
  name: string,
): number | null {
  return read(element, name) === null ? null : readNumber(read, element, name);
}
