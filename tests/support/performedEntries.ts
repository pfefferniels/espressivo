import { zipWith } from '../../src/prelude/index.js';
import { describeXmlDifference, firstXmlDifference } from './xmlByValue.js';

/**
 * Every `<note>` and `<rest>` of `xml`, as written, in document order.
 *
 * Precondition: `xml` writes each such entry as one empty element, as the XML layer serializes
 * a performed MSM. Throws where it holds none. O(length of `xml`).
 */
export function performedEntries(xml: string): string[] {
  const found = xml.match(/<(note|rest) [^>]*\/>/g);
  if (found === null) throw new Error('the performed MSM holds no note or rest');
  return found;
}

/**
 * The first entry of `actual` that differs by value from the entry of `expected` at its index
 * (`firstXmlDifference`), described with that index, or null where the two lists are equal by
 * value entry for entry.
 *
 * Precondition: every entry of both is a well-formed element. O(total length).
 */
export function firstEntryDifference(
  actual: readonly string[],
  expected: readonly string[],
): string | null {
  if (actual.length !== expected.length)
    return `${String(actual.length)} entries, expected ${String(expected.length)}`;
  const differences = zipWith(actual, expected, (entry, wanted, i) => {
    const difference = firstXmlDifference(entry, wanted);
    return difference === null ? null : `entry ${String(i)}: ${describeXmlDifference(difference)}`;
  });
  return differences.find((d) => d !== null) ?? null;
}
