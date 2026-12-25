/**
 * What text counts as a number in an MSM or MPM attribute: the one grammar the codecs
 * (`attributeTable.ts`) and the readers of attributes that hold a number or something else share.
 */

// [knowledge] On every text of this grammar `parseFloat` and Java's `Double.parseDouble` answer
// the same value, so a document whose numbers are all of it plays as it does in meico. The rest
// of what Java reads is left out because no document means it: a type suffix (`90d`), a
// hexadecimal, and `NaN` or `Infinity`, which name no date, tempo or loudness.
const DECIMAL = /^[ \t\r\n]*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[ \t\r\n]*$/;

/** {@link DECIMAL} without the exponent and the space around it. */
const PLAIN_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/**
 * Whether `text` is a number: a finite decimal, with an exponent or without, and with the white
 * space XML knows around it or without. O(text).
 */
export function isNumber(text: string): boolean {
  // [knowledge] A decimal without an exponent in at most 308 characters is below 10^308, so
  // finite: only a longer text, one with an exponent or one with space pays the `parseFloat` that
  // decides it. Every field a record reads is checked here, and a second `parseFloat` per number
  // is the largest share of reading a performed MSM.
  return (
    (text.length <= 308 && PLAIN_DECIMAL.test(text)) ||
    (DECIMAL.test(text) && Number.isFinite(parseFloat(text)))
  );
}

/** The number `text` is ({@link isNumber}), or null where it is none. O(text). */
export function numberIn(text: string): number | null {
  return isNumber(text) ? parseFloat(text) : null;
}
