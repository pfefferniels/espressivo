import type { Element } from './XomTypes.js';
import type { AttributeLookup } from './attributeLookup.js';
import { attributeTextOf, newAttribute, setAttributeText } from './attributes.js';
import { fromEntriesExact, identity, mapValues } from '../prelude/index.js';
import { javaDoubleOrNull } from '../supplementary/parseJavaDouble.js';

/**
 * Attribute tables: each attribute of an element kind named once, with the codec that spells its
 * value, and the kind's writer, options reader and patcher derived from that one table.
 *
 * A table is a record over the fields of an options type `O`, one row per field. Its type is
 * total over `O`, so a field without a row or a row without a field does not compile, and it
 * checks each row against its field: the codec against the field's type, `required` against the
 * field's optionality.
 *
 * The derived functions hold the law of `attributes.ts`, asserted in
 * `tests/xml/attributeTable.test.ts`, "readAttributes": for any element {@link writeAttributes}
 * produced, {@link writeAttributes} applied to what {@link readAttributes} answers produces the
 * same element, byte for byte.
 */

// [knowledge] A table's key order is the order its attributes are written in: `Object.keys`
// enumerates the string keys of an ordinary object in the order they were created, array-index
// keys excepted (ECMAScript OrdinaryOwnPropertyKeys), and no field name is an array index.
// Reordering two rows reorders the serialized attributes of every element written from the
// table, which equivalence with meico does not compare (`docs/equivalence.md`).

/**
 * How a value is spelled as attribute text, and read back from it.
 *
 * `decode` inverts `encode` on every text `encode` produces: `encode(decode(encode(v)))` is
 * `encode(v)`. A text no encoder produced, such as `720.0` read with {@link NUMBER_CODEC}, may
 * come back spelled differently.
 */
export interface AttributeCodec<V> {
  /**
   * The attribute text `value` is written as, or undefined for a value spelled by the
   * attribute's absence: nothing is written, and a patch removes the attribute.
   */
  readonly encode: (value: V) => string | undefined;
  /**
   * The value `text` stands for. Total, a malformed number decoding to `NaN`, unless the codec
   * states the precondition that `text` is well formed: a domain with no lenient reading of a
   * malformed text leaves it to the reader that holds one.
   */
  readonly decode: (text: string) => V;
  /**
   * Whether `text` spells a value of the codec's domain; a codec without one reads every text.
   * Every text `encode` produces for a value of the domain is well formed. The options reader
   * decodes every text, so the tables it reads hold codecs whose `decode` is total; a reader that
   * must tell a value from a malformed text, such as the MPM record (`src/mpm/record/`), asks it.
   */
  readonly wellFormed?: (text: string) => boolean;
}

// [knowledge] A well-formed number is a finite decimal with no surrounding space. `parseFloat`
// and Java's `Double.parseDouble` agree on every such text, so a reader that applies either to
// a well-formed text reads the value `decode` answers, and only a malformed text needs its own
// spelling to be read leniently.
const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** {@link DECIMAL} without the exponent. */
const PLAIN_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * A number, written as `String` spells it (`720`, `0.25`) and read with `parseFloat`. Well
 * formed where the text is a finite decimal: `720.0` and `-5e-1` are, `1e400`, ` 720` and `NaN`
 * are not.
 */
export const NUMBER_CODEC: AttributeCodec<number> = {
  encode: String,
  decode: parseFloat,
  // [knowledge] A decimal without an exponent in at most 308 characters is below 10^308, so
  // finite: only a longer text or one with an exponent pays the `parseFloat` that decides it.
  // Every field a record reads is checked here, and a second `parseFloat` per number was the
  // largest share of reading a performed MSM.
  wellFormed: (text) =>
    (text.length <= 308 && PLAIN_DECIMAL.test(text)) ||
    (DECIMAL.test(text) && Number.isFinite(parseFloat(text))),
};

/**
 * An integer, written as `String` spells it and read with `parseInt`, the reading meico gives
 * the structural numbers it parses with `Integer.parseInt`. Well formed where the text is an
 * optionally signed run of digits.
 */
export const INTEGER_CODEC: AttributeCodec<number> = {
  encode: String,
  decode: (text) => parseInt(text, 10),
  wellFormed: (text) => /^[+-]?\d+$/.test(text),
};

/** Text, verbatim both ways. */
export const STRING_CODEC: AttributeCodec<string> = { encode: String, decode: identity };

/**
 * A flag, written `true` or `false`; any text other than `true` decodes to false, and only the
 * two are well formed.
 */
export const BOOLEAN_CODEC: AttributeCodec<boolean> = {
  encode: String,
  decode: (text) => text === 'true',
  wellFormed: (text) => text === 'true' || text === 'false',
};

/**
 * `codec`, except that `omitted` is spelled by the attribute's absence: it is never written, and
 * a patch to it removes the attribute. Every other value is encoded as `codec` encodes it, and
 * every text decodes as `codec` decodes it and is well formed where `codec` says so.
 *
 * Precondition: `codec` decodes no text it encodes back to `omitted`, so the law of
 * {@link AttributeCodec} carries over. Values compare with `===`, so `-0` is omitted with `0` and
 * `NaN` is never omitted.
 */
export function absentAt<V>(omitted: V, codec: AttributeCodec<V>): AttributeCodec<V> {
  return {
    ...codec,
    encode: (value) => (value === omitted ? undefined : codec.encode(value)),
  };
}

/**
 * A flag whose absence means false: `true` is written `true`, and `false` as no attribute. Read
 * back, `true` is true, any other text false, and no attribute `undefined`.
 */
export const TRUE_OR_ABSENT_CODEC: AttributeCodec<boolean> = absentAt(false, BOOLEAN_CODEC);

/**
 * A number or a name, such as `@bpm="120"` or `@bpm="Allegro"`.
 *
 * A text decodes to a number wherever Java's `Double.parseDouble` reads one in it, in any
 * spelling: `"120"`, `"120.0"`, `"1.2E2"` and `"NaN"` are numbers, `"Allegro"` and `""` names.
 * A number is written as `String` spells it, so a name that reads as a number is not one this
 * codec can write back as a name. Every text is well formed.
 */
export const NUMBER_OR_STRING_CODEC: AttributeCodec<number | string> = {
  encode: String,
  decode: (text) => javaDoubleOrNull(text) ?? text,
};

/**
 * One row of an {@link AttributeTable}: the attribute a field is written to and how.
 *
 * @typeParam V the field's type, without `undefined`.
 * @typeParam R `true` where the options type requires the field.
 */
export interface AttributeField<V, R extends boolean = boolean> {
  /** The attribute's qualified name. `xml:id` is written in the XML namespace. */
  readonly name: string;
  readonly codec: AttributeCodec<V>;
  /**
   * How a record adapter finds the attribute (`attributeLookup.ts`); `priority` where absent.
   * The readers of this module find every attribute by `priority`.
   */
  readonly lookup?: AttributeLookup;
  /** Whether {@link readAttributes} refuses an element that does not carry the attribute. */
  readonly required: R;
  /**
   * The value {@link writeAttributes} writes where the options leave the field undefined, for an
   * attribute every element it writes carries. Reading and patching do not apply it: an element
   * without the attribute reads as {@link readDefault}, and a patch carrying `undefined` removes
   * the attribute unless the row has a {@link readDefault}.
   */
  readonly writeDefault?: V;
  /**
   * The value an absent attribute stands for. {@link readAttributes} answers it where the
   * element does not carry the attribute, and {@link patchAttributes} writes it for a patch
   * carrying `undefined` rather than removing the attribute. Without one, an absent attribute
   * reads as `undefined`. Writing does not apply it; that is {@link writeDefault}'s.
   *
   * The law at the head of this module holds for such a row only where the writer spells an
   * undefined field as this value: through a `writeDefault` equal to it, or a codec that spells
   * it by absence ({@link absentAt}).
   */
  readonly readDefault?: V;
}

/** True where `K` is a required field of `O`. */
type IsRequired<O, K extends keyof O> = Partial<Pick<O, K>> extends Pick<O, K> ? false : true;

/**
 * The attributes an options type `O` is written to: a row per field, in write order (see the
 * note at the head of this module).
 */
export type AttributeTable<O> = {
  readonly [K in keyof O]-?: AttributeField<NonNullable<O[K]>, IsRequired<O, K>>;
};

/** The fields of `table`, in the order they are written. O(fields). */
function fieldsOf<O>(table: AttributeTable<O>): readonly (keyof O & string)[] {
  // `Object.keys` is typed `string[]` whatever it is given. A table's keys are exactly
  // `keyof O`, which the mapped type above makes total, and every one is a field name.
  return Object.keys(table) as (keyof O & string)[];
}

/**
 * Append the attributes `options` spells to `element`, in `table` order. A field `options`
 * leaves undefined is written as its row's `writeDefault`, or not at all where the row has none;
 * a value its codec spells by absence is not written either.
 *
 * Precondition: `element` carries none of the table's attributes; a fresh element does not.
 * Postcondition: `element` gains one attribute per field written, after any it already had.
 * O(fields).
 */
export function writeAttributes<O>(element: Element, table: AttributeTable<O>, options: O): void {
  for (const key of fieldsOf(table)) {
    const field = table[key];
    const value = options[key] ?? field.writeDefault;
    if (value == null) continue;
    const text = field.codec.encode(value);
    if (text !== undefined) element.addAttribute(newAttribute(field.name, text));
  }
}

/**
 * What `element` says in the terms of `O`: every field of `table` decoded from its attribute,
 * and its row's `readDefault` where the attribute is absent, `undefined` where the row has none.
 * Null where a required attribute is absent.
 *
 * Every key of `O` is present in the answer, an absent attribute's included, so the answer used
 * as a patch ({@link patchAttributes}) removes what the element does not carry, or writes it at
 * its row's `readDefault`. Attributes the table does not name are not read.
 * O(fields × attributes of `element`).
 */
export function readAttributes<O>(element: Element, table: AttributeTable<O>): O | null {
  const fields = fieldsOf(table);
  const texts = fromEntriesExact(fields, (key) => attributeTextOf(element, table[key].name));
  if (fields.some((key) => table[key].required && texts[key] === null)) return null;
  const options = mapValues(texts, (text, key) =>
    text === null ? table[key].readDefault : table[key].codec.decode(text),
  );
  // Sound: `options` has a key per field of `O`, holding the field's own decoded type or its
  // row's default of that type, and `undefined` only under a field the guard above found
  // optional.
  return options as O;
}

/**
 * Patch `element` in place: a field the patch does not carry leaves its attribute alone, one it
 * carries as `undefined` is written as its row's `readDefault`, or removes the attribute where
 * the row has none, and any other value is encoded and written, or removes the attribute where
 * its codec spells the value by absence.
 *
 * An existing attribute keeps its position and a new one is appended, in `table` order
 * ({@link setAttributeText}); attributes the table does not name are untouched.
 * O(fields × attributes of `element`).
 */
export function patchAttributes<O>(
  element: Element,
  table: AttributeTable<O>,
  patch: Partial<O>,
): void {
  for (const key of fieldsOf(table)) {
    if (!(key in patch)) continue;
    const field = table[key];
    const value = patch[key] ?? field.readDefault;
    setAttributeText(element, field.name, value == null ? undefined : field.codec.encode(value));
  }
}
