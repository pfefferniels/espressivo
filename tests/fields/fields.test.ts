/**
 * The text a record's field is written as on an element read (`writtenText`), from its contract:
 * absence, a malformed text, a value its codec spells, and one the codec would change.
 */
import { describe, expect, it } from 'vitest';
import { writtenText } from '../../src/fields/fields.js';
import {
  BOOLEAN_CODEC,
  INTEGER_CODEC,
  NUMBER_CODEC,
  STRING_CODEC,
  absentAt,
  type AttributeCodec,
} from '../../src/xml/attributeTable.js';

describe('writtenText', () => {
  it('writes no attribute for an absent field, and a malformed one as it was read', () => {
    expect(writtenText(NUMBER_CODEC, null)).toBeUndefined();
    expect(writtenText(NUMBER_CODEC, { malformed: '7 0' })).toBe('7 0');
  });

  it('writes a value of a codec that encodes as String as String spells it, read back or not', () => {
    // `NaN` and `-0` do not read back as themselves; `1e21` reads back through its exponent.
    for (const value of [720, 0.25, -3, 1e21, -0, NaN, Infinity])
      expect(writtenText(NUMBER_CODEC, value)).toBe(String(value));
    expect(writtenText(INTEGER_CODEC, 2.5)).toBe('2.5');
    expect(writtenText(STRING_CODEC, 'a "b" & c')).toBe('a "b" & c');
    expect(writtenText(BOOLEAN_CODEC, false)).toBe('false');
  });

  it('writes a value in its codec’s own spelling where that reads back as the value', () => {
    const tenths: AttributeCodec<number> = { encode: (v) => v.toFixed(1), decode: parseFloat };
    expect(writtenText(tenths, 720)).toBe('720.0');
    // 0.25 spelled `0.3` reads back as another value: it is written as stated.
    expect(writtenText(tenths, 0.25)).toBe('0.25');
  });

  it('writes a value its codec spells by absence as String spells it', () => {
    expect(writtenText(absentAt(0, NUMBER_CODEC), 0)).toBe('0');
    expect(writtenText(absentAt(0, NUMBER_CODEC), 4)).toBe('4');
  });
});
