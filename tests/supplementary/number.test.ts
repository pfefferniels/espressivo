/**
 * `isNumber` and `numberIn` against their contract: the one grammar of a number in an MSM or MPM
 * attribute.
 */
import { describe, expect, it } from 'vitest';
import { isNumber, numberIn } from '../../src/supplementary/number.js';

describe('numberIn', () => {
  it.each([
    ['0', 0],
    ['-0', -0],
    ['720', 720],
    ['720.0', 720],
    ['+720', 720],
    ['.5', 0.5],
    ['5.', 5],
    ['1.0E-4', 0.0001],
    ['1e+21', 1e21],
    ['1.7976931348623157e308', Number.MAX_VALUE],
    ['1e-999', 0],
    [' \t\r\n720\n', 720],
  ])('is the finite decimal the text spells: %j is %d', (text, value) => {
    expect(numberIn(text)).toBe(value);
    expect(isNumber(text)).toBe(true);
  });

  it.each([
    '',
    ' ',
    '.',
    '+',
    '-',
    'e5',
    '1e',
    '1.2.3',
    '1,5',
    '12abc',
    '7 20',
    '90d',
    '90f',
    '0x10',
    'NaN',
    'Infinity',
    '-Infinity',
    '1e309',
    '\u00a0720',
    '٣',
  ])('is null for any other text: %j', (text) => {
    expect(numberIn(text)).toBeNull();
    expect(isNumber(text)).toBe(false);
  });

  // The grammar decides a text of 308 characters without reading it.
  it.each([
    [308, true],
    [309, false],
  ])('is a number of %d nines only where that is finite: %s', (length, finite) => {
    const text = '9'.repeat(length);
    expect(isNumber(text)).toBe(finite);
    expect(numberIn(text)).toBe(finite ? Number(text) : null);
  });

  it('takes a finite number of more than 308 characters', () => {
    expect(numberIn(`1.${'0'.repeat(400)}`)).toBe(1);
  });
});
