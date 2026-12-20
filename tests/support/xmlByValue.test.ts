import { describe, expect, it } from 'vitest';
import {
  assertSameXmlByValue,
  canonicalMeicoUuids,
  describeXmlDifference,
  firstXmlDifference,
  readsAsNumber,
  sameAttributeValue,
} from './xmlByValue.js';

const MSM = (notes: string): string =>
  `<msm title="t"><part number="1"><dated><score>${notes}</score></dated></part></msm>`;

describe('XML by value: what is equal', () => {
  it('a number in Java spelling equals the same number in JavaScript spelling', () => {
    expect(sameAttributeValue('1', '1.0')).toBe(true);
    expect(sameAttributeValue('720', '720.0')).toBe(true);
    expect(sameAttributeValue('0.0001', '1.0E-4')).toBe(true);
    expect(sameAttributeValue('1e-7', '1.0E-7')).toBe(true);
    expect(sameAttributeValue('12345678', '1.2345678E7')).toBe(true);
    expect(sameAttributeValue('1e+21', '1.0E21')).toBe(true);
    expect(sameAttributeValue('63.5', '63.5')).toBe(true);
  });

  it('negative zero equals zero', () => {
    // `String(-0)` is "0": the port cannot spell Java's "-0.0", and the sign carries no meaning
    // in any MSM or MPM value (see the note at the head of xmlByValue.ts).
    expect(sameAttributeValue('0', '-0.0')).toBe(true);
    expect(sameAttributeValue('-0', '0.0')).toBe(true);
  });

  it('NaN and the infinities are equal as text', () => {
    expect(sameAttributeValue('NaN', 'NaN')).toBe(true);
    expect(sameAttributeValue('Infinity', 'Infinity')).toBe(true);
    expect(sameAttributeValue('-Infinity', '-Infinity')).toBe(true);
  });

  it('documents that differ only in spelling and attribute order are equal', () => {
    const ours = MSM('<note duration="720" date="0" xml:id="n1" midi.pitch="60"/>');
    const theirs = MSM('<note xml:id="n1" date="0.0" midi.pitch="60.0" duration="720.0" />');
    expect(firstXmlDifference(ours, theirs)).toBeNull();
    expect(firstXmlDifference(theirs, ours)).toBeNull();
  });

  it('serialization is not compared: declaration, prefixes, quotes, escapes, empty elements', () => {
    const ours = '<a:mpm xmlns:a="urn:x" t="x&amp;y"><a:b></a:b></a:mpm>';
    const theirs = `<?xml version="1.0"?>\n<mpm xmlns="urn:x" t='x&#38;y'><b /></mpm>`;
    expect(firstXmlDifference(ours, theirs)).toBeNull();
  });

  it('an attribute compared by presence alone may differ in value', () => {
    const ours = MSM('<note date="0" velocity="71.3"/>');
    const theirs = MSM('<note date="0.0" velocity="64.0"/>');
    expect(firstXmlDifference(ours, theirs, { presenceOnly: new Set(['velocity']) })).toBeNull();
  });
});

describe('XML by value: what differs, and where', () => {
  const theirs = MSM(
    '<note xml:id="n1" date="0.0" velocity="64.0"/><note xml:id="n2" date="720.0"/>',
  );

  it('a changed value, with its path and both values', () => {
    const ours = MSM('<note xml:id="n1" date="0" velocity="65"/><note xml:id="n2" date="720"/>');
    expect(firstXmlDifference(ours, theirs)).toEqual({
      path: '/msm/part/dated/score/note[1]',
      kind: 'attribute',
      attribute: 'velocity',
      actual: '65',
      expected: '64.0',
    });
  });

  it('a value that differs past the last digit Java writes', () => {
    expect(sameAttributeValue('0.30000000000000004', '0.3')).toBe(false);
  });

  it('a number against a text that is not one', () => {
    expect(sameAttributeValue('1', 'one')).toBe(false);
    expect(sameAttributeValue('1', ' 1')).toBe(false);
    expect(sameAttributeValue('1', '1d')).toBe(false);
  });

  it('a missing attribute', () => {
    const ours = MSM('<note xml:id="n1" date="0"/><note xml:id="n2" date="720"/>');
    expect(firstXmlDifference(ours, theirs)).toMatchObject({
      path: '/msm/part/dated/score/note[1]',
      attribute: 'velocity',
      actual: null,
      expected: '64.0',
    });
  });

  it('an extra attribute', () => {
    const ours = MSM(
      '<note xml:id="n1" date="0" velocity="64"/><note xml:id="n2" date="720" velocity="1"/>',
    );
    expect(firstXmlDifference(ours, theirs)).toMatchObject({
      path: '/msm/part/dated/score/note[2]',
      attribute: 'velocity',
      actual: '1',
      expected: null,
    });
  });

  it('an attribute in another namespace', () => {
    const ours = MSM('<note id="n1" date="0" velocity="64"/><note xml:id="n2" date="720"/>');
    expect(firstXmlDifference(ours, theirs)).toMatchObject({ attribute: 'xml:id', actual: null });
  });

  it('a swapped child order', () => {
    const ours = MSM('<note xml:id="n2" date="720"/><note xml:id="n1" date="0" velocity="64"/>');
    expect(firstXmlDifference(ours, theirs)).toMatchObject({
      path: '/msm/part/dated/score/note[1]',
      attribute: 'xml:id',
    });
    const swapped = '<a><b/><c/></a>';
    expect(firstXmlDifference(swapped, '<a><c/><b/></a>')).toEqual({
      path: '/a/c',
      kind: 'name',
      attribute: null,
      actual: 'b',
      expected: 'c',
    });
  });

  it('a missing or an extra child', () => {
    expect(firstXmlDifference('<a><b/></a>', '<a><b/><c/></a>')).toEqual({
      path: '/a/node()[2]',
      kind: 'child',
      attribute: null,
      actual: null,
      expected: '<c>',
    });
    expect(firstXmlDifference('<a><b/><c/></a>', '<a><b/></a>')).toMatchObject({
      kind: 'child',
      actual: '<c>',
      expected: null,
    });
  });

  it('changed text, and text where the other has an element', () => {
    expect(firstXmlDifference('<a><t>one</t></a>', '<a><t>two</t></a>')).toEqual({
      path: '/a/t/node()[1]',
      kind: 'text',
      attribute: null,
      actual: 'one',
      expected: 'two',
    });
    expect(firstXmlDifference('<a>1</a>', '<a>1.0</a>')).toMatchObject({ kind: 'text' });
    expect(firstXmlDifference('<a>x</a>', '<a><x/></a>')).toMatchObject({ kind: 'child' });
    expect(firstXmlDifference('<a><!--x--></a>', '<a><!--y--></a>')).toMatchObject({
      kind: 'text',
    });
  });

  it('text split by CDATA is one run', () => {
    expect(firstXmlDifference('<a>x<![CDATA[y]]>z</a>', '<a>xyz</a>')).toBeNull();
  });

  it('a renamed element, and an element in another namespace', () => {
    expect(firstXmlDifference('<a><b/></a>', '<a><c/></a>')).toMatchObject({
      path: '/a/c',
      kind: 'name',
    });
    expect(firstXmlDifference('<a xmlns="urn:x"/>', '<a xmlns="urn:y"/>')).toEqual({
      path: '/a',
      kind: 'name',
      attribute: null,
      actual: '{urn:x}a',
      expected: '{urn:y}a',
    });
  });

  it('an attribute compared by presence alone must still be present', () => {
    const ours = MSM('<note xml:id="n1" date="0"/><note xml:id="n2" date="720"/>');
    expect(firstXmlDifference(ours, theirs, { presenceOnly: new Set(['velocity']) })).toMatchObject(
      { attribute: 'velocity', actual: null },
    );
  });

  it('reports the path, the attribute and both values', () => {
    const ours = MSM('<note xml:id="n1" date="0" velocity="65"/><note xml:id="n2" date="720"/>');
    expect(() => {
      assertSameXmlByValue(ours, theirs);
    }).toThrow(
      'XML differs by value at /msm/part/dated/score/note[1]/@velocity: attribute differs: ' +
        'actual "65", expected "64.0"',
    );
    expect(
      describeXmlDifference({
        path: '/a/node()[2]',
        kind: 'child',
        attribute: null,
        actual: null,
        expected: '<c>',
      }),
    ).toBe('/a/node()[2]: child differs: actual nothing, expected "<c>"');
  });

  it('a text that is not well-formed XML throws', () => {
    expect(() => firstXmlDifference('<a>', '<a/>')).toThrow();
  });
});

describe('readsAsNumber', () => {
  it('accepts what Double.toString and String write, and no other text', () => {
    for (const text of ['0', '-5', '720.0', '0.25', '1.0E-4', '1e-7', '1e+21', '-0.0', '.5'])
      expect(readsAsNumber(text), text).toBe(true);
    for (const text of ['', 'NaN', 'Infinity', ' 1', '1d', '0x10', 'one', '1,0'])
      expect(readsAsNumber(text), text).toBe(false);
  });
});

describe('canonicalMeicoUuids', () => {
  it('names each UUID by its first occurrence, so references stay checkable', () => {
    const a = 'meico_0123abcd-0000-0000-0000-000000000000';
    const b = 'meico_ffffffff-1111-1111-1111-111111111111';
    expect(canonicalMeicoUuids(`<m xml:id="${b}"/><g target.id="${a}"/><n xml:id="${a}"/>`)).toBe(
      '<m xml:id="meico_UUID_1"/><g target.id="meico_UUID_2"/><n xml:id="meico_UUID_2"/>',
    );
  });
});
