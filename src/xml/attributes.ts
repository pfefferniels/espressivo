import { Attribute, Element } from './XomTypes.js';
import { attribute } from './tree.js';

/**
 * Reading an attribute back as the value that would have written it, and patching one in place.
 *
 * These are the primitives the `Add<X>Options` writing surfaces are built on: the attribute
 * tables of `attributeTable.ts`, from which the MPM maps' `add<X>` / `get<X>OptionsOf` /
 * `update<X>At` derive, and the MSM element readers. A writer turns an options object into
 * attributes with `String(value)`; these read that spelling back. The law they hold, asserted
 * with `tests/support/optionsRoundTrip.ts` and in `tests/msm/writingSurface.test.ts`:
 *
 * > for any element `add<X>` produced, `add<X>(get<X>OptionsOf(…))` produces the same element,
 * > attribute for attribute and byte for byte.
 *
 * What they read is the document **as written**, not as a renderer resolves it: an absent
 * attribute reads as `undefined` and stays distinguishable from one that spells out its own
 * default, which is what makes the round trip an inverse at all. A table row with a
 * `readDefault` gives that up, for an attribute its writer always writes. Nothing here adds
 * vocabulary — an attribute the options type does not name is not read, and — see
 * {@link setAttributeText} — not disturbed either.
 */

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** `@name` as a number, or undefined where the element does not carry it. */
export function readNumber(element: Element, name: string): number | undefined {
  const text = attribute(name, element)?.getValue();
  return text === undefined ? undefined : parseFloat(text);
}

/** `@name` verbatim. */
export function readString(element: Element, name: string): string | undefined {
  return attribute(name, element)?.getValue();
}

/**
 * The name {@link attribute} has to be given to find `attributeName`.
 *
 * `attribute` matches LOCAL names, so the one attribute whose qualified name differs from its
 * local one has to be asked for by the local half: `xml:id` is found as `id`, and asking for
 * `'xml:id'` finds nothing at all. That is deliberate over there and byte-visible — see the
 * comment on `tree.ts`'s `attribute` — so the adjustment belongs here.
 */
function lookupName(attributeName: string): string {
  return attributeName === 'xml:id' ? 'id' : attributeName;
}

/** `@xml:id`. */
export function readId(element: Element): string | undefined {
  return attribute(lookupName('xml:id'), element)?.getValue();
}

/**
 * The attribute `@name` names on `element`, `xml:id` included, found by {@link attribute}'s
 * priority, or null where the element does not carry it. O(attributes).
 */
export function attributeOf(element: Element, name: string): Attribute | null {
  return attribute(lookupName(name), element);
}

/** `@name` as written, `xml:id` included, or null where the element does not carry it. */
export function attributeTextOf(element: Element, name: string): string | null {
  const existing = attributeOf(element, name);
  return existing === null ? null : existing.getValue();
}

/** The namespace {@link newAttribute} puts `@name` in: XML's for `xml:id`, none otherwise. */
export function newAttributeNamespace(name: string): string {
  return name === 'xml:id' ? XML_NAMESPACE : '';
}

/**
 * A new attribute `name="text"`, in {@link newAttributeNamespace}'s namespace. Postcondition: its
 * qualified name is `name`.
 */
export function newAttribute(name: string, text: string): Attribute {
  const namespace = newAttributeNamespace(name);
  return namespace === '' ? new Attribute(name, text) : new Attribute(name, namespace, text);
}

/**
 * Write `text` into `@name`, or remove `@name` where `text` is undefined.
 *
 * An existing attribute is written **through**, not replaced. `Element.addAttribute` is
 * documented as remove-then-append, so re-setting one would move it to the end of the
 * serialized order and an edited document would differ from its source by attribute order alone,
 * on every attribute anything touched. A newly added attribute does land at the end; there is no
 * position for it to keep. Finding the existing one goes through {@link lookupName}, without
 * which `xml:id` is never found: removing it is then a silent no-op, and re-setting it takes the
 * append arm — which no writer's output shows only because every one of them puts `xml:id` last.
 *
 * Every other attribute is left where it is, so a consumer's foreign annotation survives every
 * patch.
 */
export function setAttributeText(element: Element, name: string, text: string | undefined): void {
  const existing = attribute(lookupName(name), element);

  if (text === undefined) {
    if (existing !== null) element.removeAttribute(existing);
    return;
  }

  if (existing !== null) {
    existing.setValue(text);
    return;
  }

  element.addAttribute(newAttribute(name, text));
}
