import type { AttributeLookup } from './attributeLookup.js';
import { identity } from '../prelude/index.js';
import { javaDoubleOrNull } from '../supplementary/parseJavaDouble.js';

/**
 * Attribute codecs and table rows: each attribute of an element kind named once, with the codec
 * that spells its value. The MSM and MPM record tables are built from these rows, and their
 * readers and writers spell every attribute through the row's codec.
 */

// [knowledge] A table's key order is the order a new element's attributes are written in:
// `Object.entries` enumerates the string keys of an ordinary object in the order they were
// created, array-index keys excepted (ECMAScript OrdinaryOwnPropertyKeys), and no field name is
// an array index. Reordering two rows reorders the serialized attributes of every new element of
// the kind, which equivalence with meico does not compare (`docs/equivalence.md`).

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
   * Every text `encode` produces for a value of the domain is well formed. A reader that must
   * tell a value from a malformed text, such as the MPM record (`src/mpm/record/`), asks it.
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
 * `codec`, except that `omitted` is spelled by the attribute's absence: it is never written.
 * Every other value is encoded as `codec` encodes it, and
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
 * back, `true` is true and any other text false.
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
 * One row of an attribute table: the attribute a field is held in and how it is spelled.
 *
 * @typeParam V the field's type.
 * @typeParam R `true` where meico's element requires the attribute.
 */
export interface AttributeField<V, R extends boolean = boolean> {
  /** The attribute's qualified name. `xml:id` is written in the XML namespace. */
  readonly name: string;
  readonly codec: AttributeCodec<V>;
  /** How a record reader finds the attribute (`attributeLookup.ts`); `priority` where absent. */
  readonly lookup?: AttributeLookup;
  /**
   * Whether meico requires the element to carry the attribute. No reader refuses an element on
   * it: a record holds null for an attribute the element does not carry.
   */
  readonly required: R;
  /**
   * The value a new element is written with where its field is null, for an attribute meico
   * writes on every element of the kind. Reading does not apply it.
   */
  readonly writeDefault?: V;
}
