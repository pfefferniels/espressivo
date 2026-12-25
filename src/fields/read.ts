/**
 * Lenient readings of record fields: each the rule a raw reader applies to an attribute's text,
 * applied to the field the record holds for it.
 *
 * A well-formed number reads as its value under `parseFloat` and Java's `Double.parseDouble`
 * alike (`NUMBER_CODEC`), so only a malformed text needs its own spelling read; these functions
 * read it as the raw readers do, and answer what they answer for every text.
 */
import { parseJavaDouble } from '../supplementary/parseJavaDouble.js';
import type { AttributeCodec } from '../xml/attributeTable.js';
import { isMalformed, type Field } from './fields.js';

/**
 * `field` as `parseFloat` reads the attribute: its value, `parseFloat` of a malformed text, or
 * null where absent. O(text).
 */
export function parsedNumber(field: Field<number>): number | null {
  if (field === null) return null;
  return isMalformed(field) ? parseFloat(field.malformed) : field;
}

/**
 * `field` as `parseInt` reads the attribute, with no radix: its value, `parseInt` of a malformed
 * text (`"1.5"` is 1, `"1e2"` is 1, `"0x10"` is 16, `"x"` NaN), or null where absent.
 * Precondition: `field` was read with an integer codec, whose well-formed texts `parseInt`
 * reads as their value. O(text).
 */
export function parsedInteger(field: Field<number>): number | null {
  if (field === null) return null;
  return isMalformed(field) ? parseInt(field.malformed) : field;
}

/**
 * `field` as its codec decodes the attribute's text: its value, the codec's reading of a
 * malformed text, or null where absent. Precondition: `codec`'s `decode` is total. O(text).
 */
export function lenientValue<V>(codec: AttributeCodec<V>, field: Exclude<Field<V>, null>): V;
export function lenientValue<V>(codec: AttributeCodec<V>, field: Field<V>): V | null;
export function lenientValue<V>(codec: AttributeCodec<V>, field: Field<V>): V | null {
  if (field === null) return null;
  // Sound: a field that is not malformed is a value of the codec's domain.
  return isMalformed(field) ? codec.decode(field.malformed) : (field as V);
}

/** {@link parsedNumber}, with NaN for an absent attribute, as `readNumericAttributeValue`. */
export function numberOrNaN(field: Field<number>): number {
  return parsedNumber(field) ?? NaN;
}

/**
 * `field` as `Double.parseDouble` reads the attribute: its value, a malformed text's Java
 * reading, or null where absent or where Java would throw. O(text).
 */
export function javaDouble(field: Field<number>): number | null {
  if (field === null) return null;
  if (!isMalformed(field)) return field;
  try {
    return parseJavaDouble(field.malformed, 'an MPM numeric attribute');
  } catch {
    // [knowledge] The raw readers answer "no value" for a text Java refuses (`readDefValue`);
    // the refusal itself is not part of any reading.
    return null;
  }
}

/**
 * `field` as `Integer.parseInt` reads the attribute: its value, or null where absent or where
 * Java would throw, for a malformed text (`"8.0"`, `" 8"`) and for a value outside `int`.
 * Precondition: `field` was read with an integer codec, whose malformed texts Java refuses.
 */
export function javaInteger(field: Field<number>): number | null {
  // `| 0` is the identity on the values of a Java `int` and on no other number.
  return field === null || isMalformed(field) || (field | 0) !== field ? null : field;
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
