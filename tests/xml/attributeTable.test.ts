/**
 * The attribute-table module against its contracts, on a table of its own rather than an MPM
 * kind's, so that what is pinned here is the derivation and not any one kind's vocabulary.
 */
import { describe, it, expect } from 'vitest';
import { Attribute, Element } from '../../src/xml/XomTypes.js';
import {
  BOOLEAN_CODEC,
  NUMBER_CODEC,
  NUMBER_OR_STRING_CODEC,
  STRING_CODEC,
  TRUE_OR_ABSENT_CODEC,
  absentAt,
  patchAttributes,
  readAttributes,
  writeAttributes,
  type AttributeTable,
} from '../../src/xml/attributeTable.js';

interface Probe {
  readonly at: number;
  readonly level: number | string;
  readonly target?: number | string;
  readonly id?: string;
}

/** Declared out of alphabetical and out of field-type order, so the write order is its own. */
const PROBE: AttributeTable<Probe> = {
  at: { name: 'date', codec: NUMBER_CODEC, required: true },
  target: { name: 'transition.to', codec: NUMBER_OR_STRING_CODEC, required: false },
  level: { name: 'level', codec: NUMBER_OR_STRING_CODEC, required: true },
  id: { name: 'xml:id', codec: STRING_CODEC, required: false },
};

function written(options: Probe): Element {
  const e = new Element('probe');
  writeAttributes(e, PROBE, options);
  return e;
}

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

describe('writeAttributes', () => {
  it('writes the defined fields in table order, xml:id in the XML namespace', () => {
    const e = written({ at: 720, level: 0.25, target: 'Presto', id: 'p1' });
    expect(e.toXML()).toBe('<probe date="720" transition.to="Presto" level="0.25" xml:id="p1" />');
    expect(e.getAttribute('id', 'http://www.w3.org/XML/1998/namespace')?.getValue()).toBe('p1');
  });

  it('writes nothing for an undefined field', () => {
    expect(written({ at: 0, level: 'f' }).toXML()).toBe('<probe date="0" level="f" />');
  });
});

describe('readAttributes', () => {
  it('reads back what writeAttributes wrote, so writing it again gives the same bytes', () => {
    const samples: readonly Probe[] = [
      { at: 0, level: 1 },
      { at: 720, level: 'Allegro', target: 92.5, id: 'p2' },
      { at: 1.5, level: 1e21, target: '120bpm' },
    ];
    for (const sample of samples) {
      const read = readAttributes(written(sample), PROBE);
      expect(read).not.toBeNull();
      expect(written(read!).toXML()).toBe(written(sample).toXML());
    }
  });

  it('answers every field, an absent attribute as a present undefined', () => {
    const read = readAttributes(written({ at: 0, level: 1 }), PROBE);
    expect(read).toStrictEqual({ at: 0, target: undefined, level: 1, id: undefined });
  });

  it('refuses an element without a required attribute, and only then', () => {
    const e = new Element('probe');
    e.addAttribute(new Attribute('date', '0'));
    expect(readAttributes(e, PROBE)).toBeNull();
    e.addAttribute(new Attribute('level', '3'));
    expect(readAttributes(e, PROBE)).not.toBeNull();
  });
});

describe('patchAttributes', () => {
  it('leaves an omitted field alone, removes an undefined one, writes the rest in place', () => {
    const e = written({ at: 0, level: 1, target: 2, id: 'p3' });
    e.addAttribute(new Attribute('corresp', 'arg1'));

    patchAttributes(e, PROBE, { level: 'mf', target: undefined });
    expect(e.toXML()).toBe('<probe date="0" level="mf" xml:id="p3" corresp="arg1" />');
  });

  it('appends a new attribute after the existing ones, in table order', () => {
    const e = written({ at: 0, level: 1 });
    patchAttributes(e, PROBE, { id: 'p4', target: 3 });
    expect(e.toXML()).toBe('<probe date="0" level="1" transition.to="3" xml:id="p4" />');
  });

  it("makes an element say what another says, given the other's readAttributes answer", () => {
    const e = written({ at: 0, level: 1, target: 2, id: 'p5' });
    const other = written({ at: 480, level: 'p' });
    patchAttributes(e, PROBE, readAttributes(other, PROBE)!);
    expect(e.toXML()).toBe(other.toXML());
  });
});

describe('a row with a writeDefault', () => {
  interface Flagged {
    readonly at: number;
    readonly loop?: boolean;
  }
  const FLAGGED: AttributeTable<Flagged> = {
    at: { name: 'date', codec: NUMBER_CODEC, required: true },
    loop: { name: 'loop', codec: BOOLEAN_CODEC, required: false, writeDefault: false },
  };

  it('is written where the options leave the field undefined', () => {
    const e = new Element('flagged');
    writeAttributes(e, FLAGGED, { at: 0 });
    expect(e.toXML()).toBe('<flagged date="0" loop="false" />');
  });

  it('is not read back where the attribute is absent, and a patch to undefined removes it', () => {
    const e = new Element('flagged');
    writeAttributes(e, FLAGGED, { at: 0, loop: true });
    patchAttributes(e, FLAGGED, { loop: undefined });
    expect(e.toXML()).toBe('<flagged date="0" />');
    expect(readAttributes(e, FLAGGED)).toStrictEqual({ at: 0, loop: undefined });
  });
});

describe('a row with a readDefault', () => {
  interface Scaled {
    readonly at: number;
    readonly scale?: number;
  }
  const SCALED: AttributeTable<Scaled> = {
    at: { name: 'date', codec: NUMBER_CODEC, required: true },
    scale: { name: 'scale', codec: NUMBER_CODEC, required: false, writeDefault: 0, readDefault: 0 },
  };

  it('reads an absent attribute as the default', () => {
    const e = new Element('scaled');
    e.addAttribute(new Attribute('date', '0'));
    expect(readAttributes(e, SCALED)).toStrictEqual({ at: 0, scale: 0 });
  });

  it('is written by a patch to undefined, in place or appended, never removed', () => {
    const e = new Element('scaled');
    writeAttributes(e, SCALED, { at: 0, scale: 0.5 });
    e.addAttribute(new Attribute('corresp', 'arg1'));
    patchAttributes(e, SCALED, { scale: undefined });
    expect(e.toXML()).toBe('<scaled date="0" scale="0" corresp="arg1" />');

    const bare = new Element('scaled');
    bare.addAttribute(new Attribute('date', '0'));
    bare.addAttribute(new Attribute('corresp', 'arg1'));
    patchAttributes(bare, SCALED, { scale: undefined });
    expect(bare.toXML()).toBe('<scaled date="0" corresp="arg1" scale="0" />');
  });

  it('round-trips with a writeDefault equal to it', () => {
    const e = new Element('scaled');
    writeAttributes(e, SCALED, { at: 0 });
    const again = new Element('scaled');
    writeAttributes(again, SCALED, readAttributes(e, SCALED)!);
    expect(again.toXML()).toBe('<scaled date="0" scale="0" />');
  });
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

  it('spell a false flag by absence where the codec says so, on write and on patch', () => {
    interface Flag {
      readonly on?: boolean;
    }
    const FLAG: AttributeTable<Flag> = {
      on: { name: 'on', codec: TRUE_OR_ABSENT_CODEC, required: false },
    };
    const e = new Element('flag');
    writeAttributes(e, FLAG, { on: false });
    expect(e.toXML()).toBe('<flag />');
    patchAttributes(e, FLAG, { on: true });
    expect(e.toXML()).toBe('<flag on="true" />');
    patchAttributes(e, FLAG, { on: false });
    expect(e.toXML()).toBe('<flag />');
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
