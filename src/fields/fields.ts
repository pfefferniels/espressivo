/**
 * The values a record holds for an attribute: what a table row's codec reads, a malformed text
 * kept as an error value, or the attribute's absence.
 */
import type { AttributeCodec, AttributeField } from '../xml/attributeTable.js';
import { unsafeBrand, type Brand } from '../prelude/index.js';

/**
 * Which element of the document a record node was read from: the adapter's key from a node to
 * its layout. A node the caller builds has no layout and carries null.
 */
export type NodeRef = Brand<number, 'NodeRef'>;

/** The {@link NodeRef} of the element at `index` in the adapter's document order. */
export function nodeRef(index: number): NodeRef {
  return unsafeBrand<number, 'NodeRef'>(index);
}

/**
 * An attribute whose text does not spell a value of its row's domain (the codec's
 * `wellFormed`): the attribute-level error, carrying the text, so a lenient reader can apply its
 * own rule to it and a writer can leave it as it was.
 */
export interface Malformed {
  readonly malformed: string;
}

/**
 * What a record says about one attribute: the value, a {@link Malformed} text, or null where
 * the element does not carry it. A domain that admits every text, such as a name, has no
 * malformed arm.
 */
export type Field<V> = (string extends V ? V : V | Malformed) | null;

/** The value type of a table row. */
type RowValue<R> = R extends AttributeField<infer V, boolean> ? V : never;

/** What a record holds for each row of a table: a {@link Field} per attribute. */
export type FieldsOf<A> = { readonly [K in keyof A]: Field<RowValue<A[K]>> };

/** True where `field` is a {@link Malformed} text. O(1). */
export function isMalformed(field: unknown): field is Malformed {
  return typeof field === 'object' && field !== null && 'malformed' in field;
}

/**
 * The field `text` stands for under `codec`: null for no attribute, the decoded value where the
 * text is well formed, and a {@link Malformed} otherwise. O(text).
 */
export function decodeField<V>(codec: AttributeCodec<V>, text: string | null): Field<V> {
  if (text === null) return null;
  // Sound: `Field<V>` is `V | Malformed | null` or, for a domain that admits every text, a
  // codec without `wellFormed`, `V | null`, and only the first arm can return a `Malformed`.
  if (codec.wellFormed !== undefined && !codec.wellFormed(text))
    return { malformed: text } as Field<V>;
  return codec.decode(text);
}

/**
 * The text `field` is written as under `codec`, or undefined where it is written as no
 * attribute: null, or a value the codec spells by absence. A malformed text is written as it
 * was. O(text).
 */
export function encodeField<V>(codec: AttributeCodec<V>, field: Field<V>): string | undefined {
  if (field === null) return undefined;
  if (isMalformed(field)) return field.malformed;
  // Sound: a field that is neither null nor malformed is a value of the codec's domain.
  return codec.encode(field as V);
}

/**
 * The text `field` is written as on an element the record was read from: null as no attribute,
 * a malformed text as it was, and a value as its codec encodes it where that text reads back as
 * the same field. A codec may clamp a value or spell a default by absence, as meico's writer
 * does for a new element (`absentAt`); a number, flag or name it would so change is written as
 * `String` spells it instead, so a value the document states is written as stated. O(text).
 */
export function writtenText<V>(codec: AttributeCodec<V>, field: Field<V>): string | undefined {
  if (field === null) return undefined;
  if (isMalformed(field)) return field.malformed;
  // Sound: as in `encodeField`.
  const value = field as V;
  // [knowledge] A codec that encodes as `String` writes every value as the fallback below does,
  // so its round trip cannot change the text. Skipping it is most of the cost of writing a field
  // of a number, an integer or a name.
  if (codec.encode === String) return String(value);
  const text = codec.encode(value);
  if (text !== undefined && sameField(codec, decodeField(codec, text), field)) return text;
  return typeof value === 'object' ? text : String(value);
}

/**
 * Whether two fields say the same: both absent, both malformed with the same text, the same
 * number, flag or name (`Object.is`), or two structured values the codec writes alike. A value
 * written as `720.0` reads as the same field as one written `720`. O(text).
 */
export function sameField<V>(codec: AttributeCodec<V>, a: Field<V>, b: Field<V>): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (isMalformed(a) || isMalformed(b))
    return isMalformed(a) && isMalformed(b) && a.malformed === b.malformed;
  return encodeField(codec, a) === encodeField(codec, b);
}
