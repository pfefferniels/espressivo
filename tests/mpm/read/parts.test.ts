/**
 * `correspondingPart`, `partIdentity` and `isRenderableMpmPart`: the one rule by which an MSM
 * part finds the MPM part that performs it, pinned against `Performance.getCorrespondingPart`
 * and `Part.fromXml` on separate parses.
 */
import { describe, expect, it } from 'vitest';
import {
  correspondingPart,
  isRenderableMpmPart,
  partIdentity,
  type PartIdentity,
} from '../../../src/mpm/read/parts.js';
import { parseMpmRoot } from '../../../src/mpm/read/mpmDocument.js';
import { Part } from '../../../src/mpm/elements/Part.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import type { Element } from '../../../src/xml/XomTypes.js';
import {
  PART_CASES,
  partCaseMpm,
  partCaseMsm,
  rendererPartIndex,
} from '../../support/partCorrespondence.js';

function part(attributes: string): Element {
  return parseMpmRoot(`<part xmlns="${MPM_NAMESPACE}" ${attributes}/>`);
}

describe('partIdentity — the renderer’s reading of @number and @name', () => {
  it.each([
    ['number="3" name="a"', 3, 'a'],
    ['number="1.5"', 1, ''],
    ['number="1e2"', 1, ''],
    ['number="0x10"', 16, ''],
    ['number=" 7"', 7, ''],
    ['number="abc"', NaN, ''],
    ['', NaN, ''],
    ['name=""', NaN, ''],
  ] as const)('reads %j as %d, %j', (attributes, number, name) => {
    expect(partIdentity(part(attributes))).toEqual({ number, name });
  });
});

describe('isRenderableMpmPart — Part.fromXml’s refusal rule', () => {
  it.each([
    'number="1" midi.channel="0" midi.port="0"',
    'number="abc" midi.channel="0" midi.port="0"',
    'midi.channel="0" midi.port="0"',
    'number="" midi.channel="0" midi.port="0"',
    'number="1" midi.port="0"',
    'number="1" midi.channel="" midi.port="0"',
    'number="1" midi.channel="0"',
    'number="1" midi.channel="0" midi.port=""',
  ])('agrees with Part.fromXml on %j', (attributes) => {
    expect(isRenderableMpmPart(part(attributes))).toBe(Part.fromXml(part(attributes)).ok);
  });

  // `<header>` and `<dated>` are parsed inside `attemptParse`, whose `err` arm a parsed document
  // does not reach: every map and every styleDef is read through its own `Result` and skipped
  // with a report. A part with a well-formed attribute set is therefore parsed whatever its
  // children hold, which is why the predicate reads attributes alone.
  it.each([
    ['an unknown map', '<dated><fooMap><bar/></fooMap></dated>'],
    ['a map nested in a map', '<dated><tempoMap><dynamicsMap/></tempoMap></dated>'],
    ['two maps of one type', '<dated><tempoMap/><tempoMap/></dated>'],
    ['a map with no attributes it needs', '<dated><tempoMap><tempo/></tempoMap></dated>'],
    ['a <dated> inside a <dated>', '<dated><dated><tempoMap/></dated></dated>'],
    ['two <dated>', '<dated/><dated><tempoMap/></dated>'],
    ['a styleDef with no name', '<header><tempoStyles><styleDef/></tempoStyles></header>'],
    [
      'a style collection nested in another',
      '<header><tempoStyles><dynamicsStyles/></tempoStyles></header>',
    ],
    ['two <header>', '<header/><header><tempoStyles/></header>'],
    ['a map in the <header>', '<header><tempoMap/></header>'],
  ])('parses a renderable part with %s', (_, children) => {
    const xml = parseMpmRoot(
      `<part xmlns="${MPM_NAMESPACE}" number="1" midi.channel="0" midi.port="0">${children}</part>`,
    );
    expect(isRenderableMpmPart(xml)).toBe(true);
    expect(Part.fromXml(xml).ok).toBe(true);
  });
});

describe('correspondingPart', () => {
  const identities: readonly PartIdentity[] = [
    { number: 2, name: 'a' },
    { number: 1, name: 'b' },
    { number: 1, name: 'c' },
    { number: NaN, name: '' },
  ];
  const match = (msm: PartIdentity) => correspondingPart(msm, identities, (identity) => identity);

  it('takes the first part with the number before any part with the name', () => {
    expect(match({ number: 1, name: 'a' })).toBe(identities[1]);
  });

  it('falls back to the first part with the name', () => {
    expect(match({ number: 9, name: 'c' })).toBe(identities[2]);
  });

  it('never matches a NaN number, and matches an absent name to an absent one', () => {
    expect(match({ number: NaN, name: 'z' })).toBeNull();
    expect(match({ number: NaN, name: '' })).toBe(identities[3]);
  });

  it('answers null for no candidates', () => {
    const none: readonly PartIdentity[] = [];
    expect(correspondingPart({ number: 1, name: 'a' }, none, (identity) => identity)).toBeNull();
  });

  it.each(PART_CASES)('picks the part the renderer performs: $name', (c) => {
    const mpm = parseMpmRoot(partCaseMpm(c));
    const performance = mpm.getChildElements().get(0);
    const candidates = performance.getChildElements('part').toArray();
    const msmPart = parseMpmRoot(partCaseMsm(c)).getChildElements('part').get(0);
    const picked = correspondingPart(
      partIdentity(msmPart),
      candidates.filter(isRenderableMpmPart),
      partIdentity,
    );
    const index = picked === null ? null : candidates.indexOf(picked);
    expect(index).toBe(c.renderer);
    expect(rendererPartIndex(c)).toBe(c.renderer);
  });
});
