/**
 * Reading a record node's attribute by its XML name (`attributeField`, `attributeText`), and the
 * lenient readings of a field (`src/mpm/record/read.ts`), against their contracts.
 */
import { describe, expect, it } from 'vitest';
import type { InstructionRecord } from '../../../src/mpm/record/document.js';
import {
  javaDouble,
  javaInteger,
  levelText,
  numberText,
  parsedInteger,
  parsedNumber,
} from '../../../src/fields/read.js';
import { SCHEMA_OF_KIND, attributeField, attributeText } from '../../../src/mpm/record/schema.js';
import { elementAt } from '../../../src/prelude/index.js';
import { mpmReadOf } from '../../support/documents.js';

const NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** The entries of the global map of a document whose global `<dated>` holds `map`. */
function entriesOf(map: string): readonly InstructionRecord[] {
  const { record } = mpmReadOf(
    `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><dated>${map}` +
      '</dated></global></performance></mpm>',
  );
  const dated = elementAt(record.performances, 0, 'performance').global?.dated ?? null;
  if (dated === null) throw new Error('no global dated');
  return elementAt(dated.maps, 0, 'map').entries;
}

const ENTRIES = entriesOf(
  '<tempoMap>' +
    '<tempo date="0.0" bpm="Allegro" beatLength="0.250" transition.to="1e2" xml:id="t"/>' +
    '<rubato date="1" frameLength="12abc" loop="true"/>' +
    '<ornament date="2" name.ref="o" repetitions="0.0" scale="x"/>' +
    '<style date="3" name.ref="S"/>' +
    '<gesture date="4" bpm="90"/>' +
    '</tempoMap>',
);
const entry = (index: number): InstructionRecord => elementAt(ENTRIES, index, 'map entry');
const TEMPO = entry(0);
const RUBATO = entry(1);
const ORNAMENT = entry(2);
const STYLE = entry(3);
const FOREIGN = entry(4);

describe('attributeField', () => {
  it('finds one row per attribute name, since no table names an attribute twice', () => {
    for (const schema of SCHEMA_OF_KIND.values()) {
      const names = Object.values(schema.fields).map((row) => row.name);
      expect({ kind: schema.kind, names: new Set(names).size }).toEqual({
        kind: schema.kind,
        names: names.length,
      });
    }
  });

  it('is the field the node holds under its XML name, xml:id included', () => {
    expect(attributeField(TEMPO, 'beatLength')).toBe(0.25);
    expect(attributeField(TEMPO, 'xml:id')).toBe('t');
    expect(attributeField(RUBATO, 'frameLength')).toEqual({ malformed: '12abc' });
  });

  it('is null for an absent attribute and undefined for one the kind has no row for', () => {
    expect(attributeField(TEMPO, 'meanTempoAt')).toBeNull();
    expect(attributeField(STYLE, 'bpm')).toBeUndefined();
    expect(attributeField(FOREIGN, 'bpm')).toBeUndefined();
  });
});

describe('attributeText', () => {
  it('spells a number as its codec writes it, whatever its spelling read, and a name as read', () => {
    expect(attributeText(TEMPO, 'beatLength')).toBe('0.25');
    expect(attributeText(TEMPO, 'transition.to')).toBe('100');
    expect(attributeText(TEMPO, 'bpm')).toBe('Allegro');
    expect(attributeText(RUBATO, 'loop')).toBe('true');
  });

  it('keeps a malformed text as read', () => {
    expect(attributeText(RUBATO, 'frameLength')).toBe('12abc');
    expect(attributeText(ORNAMENT, 'scale')).toBe('x');
  });

  it('spells a value its codec writes as no attribute by String', () => {
    // `repetitions` is written only where it is not 0, yet this one was read from a text.
    expect(attributeText(ORNAMENT, 'repetitions')).toBe('0');
  });

  it('is null where the attribute is absent or the kind has no row for it', () => {
    expect(attributeText(TEMPO, 'meanTempoAt')).toBeNull();
    expect(attributeText(STYLE, 'bpm')).toBeNull();
    expect(attributeText(FOREIGN, 'bpm')).toBeNull();
  });
});

describe('the lenient field readings', () => {
  it('read a value as itself and a malformed text as the raw readers do', () => {
    expect(parsedNumber(0.25)).toBe(0.25);
    expect(parsedNumber({ malformed: '12abc' })).toBe(12);
    expect(parsedNumber({ malformed: 'abc' })).toBeNaN();
    expect(parsedNumber(null)).toBeNull();
  });

  it('read an integer field as parseInt reads its text', () => {
    expect(parsedInteger(7)).toBe(7);
    expect(parsedInteger({ malformed: '1e3' })).toBe(1);
    expect(parsedInteger({ malformed: '0x10' })).toBe(16);
    expect(parsedInteger({ malformed: '.5' })).toBeNaN();
    expect(parsedInteger(null)).toBeNull();
  });

  it('read a malformed text as Java does, and null where Java throws', () => {
    expect(javaDouble(-0)).toBe(-0);
    expect(javaDouble({ malformed: ' 7 ' })).toBe(7);
    expect(javaDouble({ malformed: '12abc' })).toBeNull();
    expect(javaDouble(null)).toBeNull();
  });

  it('read an integer field as Java does, and null where Java throws', () => {
    expect(javaInteger(8)).toBe(8);
    expect(javaInteger(-2147483648)).toBe(-2147483648);
    expect(javaInteger(2147483647)).toBe(2147483647);
    expect(javaInteger(2147483648)).toBeNull();
    expect(javaInteger(NaN)).toBeNull();
    expect(javaInteger({ malformed: '8.0' })).toBeNull();
    expect(javaInteger({ malformed: ' 8' })).toBeNull();
    expect(javaInteger(null)).toBeNull();
  });

  it('spell a numeric field as its text', () => {
    expect(numberText(-0)).toBe('0');
    expect(numberText({ malformed: '1,5' })).toBe('1,5');
    expect(numberText(null)).toBeNull();
  });

  it('spell a level as the number or the name it was read as', () => {
    expect(levelText(120)).toBe('120');
    expect(levelText('Allegro')).toBe('Allegro');
    expect(levelText(null)).toBeNull();
  });
});
