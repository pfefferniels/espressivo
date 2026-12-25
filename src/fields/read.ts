/**
 * The readings of record fields: the value a field holds, and the text it stands for.
 */
import { isMalformed, type Field } from './fields.js';

/**
 * The value of `field`, or null where the attribute is absent or its text is no value of its
 * domain. O(1).
 */
// [knowledge] This is the whole rule for a broken number: it reads as if the attribute were not
// there. A default takes its place where the attribute has one, and what cannot do without it is
// skipped, so a broken number costs as little as possible and never reaches the arithmetic as NaN.
// meico drops more, a whole map for one date, or aborts the render (PARITY.md §1).
export function readable<V>(field: Field<V>): V | null {
  // Sound: a field that is neither null nor malformed is a value of its domain.
  return isMalformed(field) ? null : (field as V | null);
}

/**
 * The text a numeric field stands for: a malformed text as written, a number as `String` spells
 * it, null where absent. O(1).
 */
export function numberText(field: Field<number>): string | null {
  if (field === null) return null;
  return isMalformed(field) ? field.malformed : String(field);
}

/**
 * The text of a number-or-name attribute (`@bpm`, `@volume`, `@transition.to`): a number as
 * `String` spells it, whatever its spelling in the document, and a name as written. Null where
 * absent. O(1).
 */
// [knowledge] The renderer looks the attribute's raw text up among the style's definitions
// before it reads a number from it (`numericBpmValue`), and the record holds any text Java reads
// as a number as that number. A definition whose name reads as a number is therefore found under
// different texts: for `bpm="120.0"` the renderer finds one named `"120.0"`, a reader of this
// text one named `"120"`.
export function levelText(field: number | string): string;
export function levelText(field: Field<number | string>): string | null;
export function levelText(field: Field<number | string>): string | null {
  return typeof field === 'number' ? String(field) : field;
}
