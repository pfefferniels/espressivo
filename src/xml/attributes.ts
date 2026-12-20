import { Attribute, Element } from './XomTypes.js';
import { attribute } from './tree.js';

/** Finding and making one attribute by its qualified name, `xml:id` included. */

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** `@name` as a number, or undefined where the element does not carry it. */
export function readNumber(element: Element, name: string): number | undefined {
  const text = attribute(name, element)?.getValue();
  return text === undefined ? undefined : parseFloat(text);
}

/**
 * The name {@link attribute} has to be given to find `attributeName`.
 *
 * `attribute` matches LOCAL names, so the one attribute whose qualified name differs from its
 * local one has to be asked for by the local half: `xml:id` is found as `id`, and asking for
 * `'xml:id'` finds nothing at all. That is deliberate over there, where `attribute` transcribes
 * `Helper.getAttribute` (see its comment), so the adjustment belongs here.
 */
function lookupName(attributeName: string): string {
  return attributeName === 'xml:id' ? 'id' : attributeName;
}

/**
 * The attribute `@name` names on `element`, `xml:id` included, found by {@link attribute}'s
 * priority, or null where the element does not carry it. O(attributes).
 */
export function attributeOf(element: Element, name: string): Attribute | null {
  return attribute(lookupName(name), element);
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
