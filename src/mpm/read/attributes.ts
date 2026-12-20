/**
 * Attribute reads over a raw MPM or MSM tree: the way the element readers in this directory read
 * an attribute value.
 *
 * Reads use {@link attribute} from `xml/tree.js` rather than `Element.getAttribute`, because its
 * three-namespace lookup is what resolves `xml:id` under the bare name `id` — the spelling every
 * id in this port is read with. `xml/tree.js`'s `allChildElements` and its two-argument
 * `firstChildElement` are NOT used by these readers: navigate with `Element.getChildElements` /
 * `Element.getFirstChildElement`, whose cost is a scan of one child list.
 */
import type { Element } from '../../xml/XomTypes.js';
import { attribute } from '../../xml/tree.js';

/** The raw text of `name` on `element`, or null when the attribute is absent. */
export function readAttributeValue(element: Element, name: string): string | null {
  return attribute(name, element)?.getValue() ?? null;
}

/**
 * `name` read as a number with `parseFloat` semantics — the renderer's own reading for
 * every attribute that is not a style-resolvable level (levels must try the def lookup first).
 *
 * NaN for both "absent" and "not a number"; callers that care distinguish them with
 * {@link readAttributeValue}. `parseFloat` is lenient in the same way the renderer is:
 * `"120bpm"` reads as 120.
 */
export function readNumericAttributeValue(element: Element, name: string): number {
  const raw = readAttributeValue(element, name);
  return raw === null ? NaN : parseFloat(raw);
}
