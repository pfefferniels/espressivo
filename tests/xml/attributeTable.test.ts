/**
 * The attribute codecs against their contracts, apart from any one table's vocabulary.
 */
import { describe, it, expect } from 'vitest';
import {
  NUMBER_CODEC,
  NUMBER_OR_STRING_CODEC,
  STRING_CODEC,
  TRUE_OR_ABSENT_CODEC,
  absentAt,
} from '../../src/xml/attributeTable.js';

describe('NUMBER_CODEC', () => {
  const WELL_FORMED: readonly (readonly [string, boolean])[] = [
    ['720', true],
    ['720.0', true],
    ['-5e-1', true],
    ['.5', true],
    ['5.', true],
    ['+0', true],
    ['1e308', true],
    ['1e309', false],
    ['9'.repeat(308), true],
    // 309 characters: past the length that is finite by its shape alone, either way
    [`1${'0'.repeat(308)}`, true],
    [`-${'9'.repeat(308)}`, true],
    ['9'.repeat(309), false],
    ['1e400', false],
    [' 720', false],
    ['720 ', false],
    ['NaN', false],
    ['Infinity', false],
    ['', false],
    ['.', false],
    ['+', false],
    ['1e', false],
    ['1.2.3', false],
  ];

  /** The text as a test title: quoted, a long one by its head and length. */
  const titled = (text: string): string =>
    text.length > 12 ? `${text.slice(0, 4)}… (${String(text.length)} characters)` : `'${text}'`;

  it.each(WELL_FORMED.map(([text, is]) => [titled(text), text, is] as const))(
    'is well formed on %s exactly where it is a finite decimal',
    (_title, text, is) => {
      expect(NUMBER_CODEC.wellFormed?.(text)).toBe(is);
      if (is) expect(Number.isFinite(NUMBER_CODEC.decode(text))).toBe(true);
    },
  );
});

describe('absentAt', () => {
  const NONZERO = absentAt(0, NUMBER_CODEC);
  const NONEMPTY = absentAt('', STRING_CODEC);

  it('spells the omitted value by absence and every other as the codec does', () => {
    expect(NONZERO.encode(0)).toBeUndefined();
    expect(NONZERO.encode(-0)).toBeUndefined();
    expect(NONZERO.encode(2)).toBe('2');
    expect(NONZERO.encode(NaN)).toBe('NaN');
    expect(NONEMPTY.encode('')).toBeUndefined();
    expect(NONEMPTY.encode(' ')).toBe(' ');
  });

  it('decodes every text as the codec does, the omitted value spelled out included', () => {
    expect(NONZERO.decode('0')).toBe(0);
    expect(NONZERO.decode('2.5')).toBe(2.5);
    expect(NONEMPTY.decode('')).toBe('');
  });
});

describe('the codecs', () => {
  it('spell a number as String does: no trailing .0', () => {
    expect(NUMBER_CODEC.encode(720)).toBe('720');
    expect(NUMBER_CODEC.encode(0.25)).toBe('0.25');
  });

  it('spell a false flag by absence where the codec says so', () => {
    expect(TRUE_OR_ABSENT_CODEC.encode(true)).toBe('true');
    expect(TRUE_OR_ABSENT_CODEC.encode(false)).toBeUndefined();
    expect(TRUE_OR_ABSENT_CODEC.decode('true')).toBe(true);
    expect(TRUE_OR_ABSENT_CODEC.decode('false')).toBe(false);
  });

  it('read a number-or-name as a number wherever Java reads one, in any spelling', () => {
    for (const [text, value] of [
      ['120', 120],
      ['120.0', 120],
      ['1.2E2', 120],
      ['1e+21', 1e21],
      ['NaN', NaN],
      ['-Infinity', -Infinity],
    ] as const)
      expect(NUMBER_OR_STRING_CODEC.decode(text)).toBe(value);
    for (const text of ['Allegro', '120bpm', '0x10', ''])
      expect(NUMBER_OR_STRING_CODEC.decode(text)).toBe(text);
  });
});
