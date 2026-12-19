/**
 * Attribute writes for the expression engine — the only place it writes an XML attribute
 * value. Reads are `src/mpm/read/attributes.ts`'s.
 *
 * Three rules, all byte-visible:
 *
 * - Writes go through the live {@link Attribute}'s `setValue`, which mutates only
 *   `Attribute._value` while the serializer walks `_attributes` front
 *   to back — that is what makes a write order-preserving.
 *   `Element.addAttribute` removes and re-pushes, MOVING the attribute
 *   to the end of the list (`date bpm beatLength` becomes `date beatLength bpm`).
 * - The engine never creates an attribute: {@link writeAttributeValue} refuses a site that
 *   does not already exist and says so in its return value (`gate.ts` carries the reasons).
 * - Every number reaches the document through {@link numberToString}, so the formatting of
 *   every written value can be changed, or audited, in one place.
 */
import type { Element } from '../xml/XomTypes.js';
import { attribute } from '../xml/tree.js';
import type { TemporalText } from '../mpm/read/temporalValue.js';

/**
 * The single formatting rule for every number the engine writes: `String(x)`.
 *
 * `String` is what the surrounding port already uses on this path (`TempoDef.setValue`,
 * `DynamicsDef.setValue`), so a value written here is spelled the way the same value
 * written through the MPM classes would be. Deliberately not `toFixed` or any rounding:
 * rounding is a lossy edit the caller never asked for. The validation gate — not this
 * function — is what keeps non-finite values out of the document.
 */
export function numberToString(value: number): string {
  return String(value);
}

/**
 * Set an EXISTING attribute's value in place, preserving its position in the serialized
 * attribute list.
 *
 * @returns true when the attribute existed and was written, false when it was absent — in
 *   which case nothing is created and the document is untouched.
 */
export function writeAttributeValue(element: Element, name: string, value: string): boolean {
  const attr = attribute(name, element);
  if (attr === null) return false;
  attr.setValue(value);
  return true;
}

/** {@link writeAttributeValue} with {@link numberToString} applied. */
export function writeNumericAttributeValue(element: Element, name: string, value: number): boolean {
  return writeAttributeValue(element, name, numberToString(value));
}

/**
 * Put a scaled number back under the suffix it was found with. The number goes through
 * {@link numberToString} — the engine's one formatting choke point — and the suffix is
 * concatenated verbatim, so `"80%"` scaled by 1.5 is `"120%"` and `"44"` scaled by 2 is `"88"`,
 * where the renderer's own `formatTemporalValue` would write `"88ticks"`.
 */
export function formatTemporalText(temporal: TemporalText): string {
  return `${numberToString(temporal.value)}${temporal.suffix}`;
}
