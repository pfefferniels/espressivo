/**
 * The expression and comparison reports quote each number as the record holds it, never as the
 * input spells it: a document whose every number is respelled (`720` as `720.000`, `0` as
 * `-0.0`) gets the report its canonical spelling gets, so `-0` is quoted as `0`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EXPRESSION_DIMENSIONS,
  compareMpm,
  exaggerateMpm,
  type ExaggerationFactors,
  type XmlText,
} from '../../src/index.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'integration', 'fixtures');
const fixture = (directory: string, name: string, extension: 'msm' | 'mpm') =>
  readFileSync(join(FIXTURES, directory, `${name}.${extension}`), 'utf-8') as XmlText;

/**
 * `mpm` with every attribute that holds a decimal number respelled: a zero as `zero`, an integer
 * with three zero decimals, a fraction with two trailing zeros. The XML declaration is kept.
 */
function respelled(mpm: XmlText, zero: string): XmlText {
  const body = mpm.startsWith('<?xml') ? mpm.indexOf('?>') + 2 : 0;
  const numbers = mpm
    .slice(body)
    .replace(/="(-?\d+(?:\.\d+)?)"/g, (_, text: string) =>
      Number(text) === 0
        ? `="${zero}"`
        : Number.isInteger(Number(text))
          ? `="${text}.000"`
          : `="${text}00"`,
    );
  return (mpm.slice(0, body) + numbers) as XmlText;
}

const FACTORS: ExaggerationFactors = Object.fromEntries(
  EXPRESSION_DIMENSIONS.map((dimension) => [dimension, 4]),
);

/** The exaggeration's report, and the comparison of the document with its exaggeration. */
function reportsOf(mpm: XmlText, msm: XmlText): unknown {
  const exaggerated = exaggerateMpm(mpm, { factors: FACTORS });
  const compared = compareMpm({ a: mpm, b: exaggerated.mpm, msm, performanceA: 0 });
  return { exaggeration: exaggerated.report, comparison: compared.report };
}

describe('the reports quote values, not spellings', () => {
  it.each([
    ['all-maps-reference', 'all_maps'],
    ['all-maps-reference', 'ornamentation'],
    ['reference', 'comprehensive'],
  ])('%s/%s', (directory, name) => {
    const mpm = fixture(directory, name, 'mpm');
    const msm = fixture(directory, name, 'msm');
    const canonical = respelled(mpm, '0');
    // Non-vacuity: the respelling changes the text.
    expect(respelled(mpm, '-0.0')).not.toBe(canonical);
    expect(reportsOf(respelled(mpm, '-0.0'), msm)).toEqual(reportsOf(canonical, msm));
  });
});
