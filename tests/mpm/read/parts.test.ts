/**
 * `correspondingPart`, `partIdentity` and the record's `isRenderablePart` and `partIdentityOf`:
 * the one rule by which an MSM part finds the MPM part that performs it, pinned against the
 * renderer on separate parses.
 */
import { describe, expect, it } from 'vitest';
import {
  correspondingPart,
  msmPartIdentity,
  partIdentity,
  type PartIdentity,
} from '../../../src/mpm/read/parts.js';
import { readMsm } from '../../../src/msm/record/xml.js';
import type { PartRecord } from '../../../src/mpm/record/document.js';
import { isRenderablePart, partIdentityOf } from '../../../src/mpm/record/view.js';
import { readMpm } from '../../../src/mpm/record/xml.js';
import { elementAt } from '../../../src/prelude/index.js';
import { rootOf } from '../../support/xom.js';
import { okValue } from '../../support/result.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import type { Element } from '../../../src/xml/XomTypes.js';
import {
  PART_CASES,
  partCaseMpm,
  partCaseMsm,
  rendererPartIndex,
} from '../../support/partCorrespondence.js';

/** The parts of the first performance of `mpm`, as the record reads them. */
function partRecords(mpm: string): readonly PartRecord[] {
  return elementAt(okValue(readMpm(mpm)).record.performances, 0, 'the performance').parts;
}

/** The `<part>` with `attributes` and `children`, as the record reads it. */
function partRecord(attributes: string, children = ''): PartRecord {
  const mpm =
    `<mpm xmlns="${MPM_NAMESPACE}"><performance name="p" pulsesPerQuarter="720">` +
    `<part ${attributes}>${children}</part></performance></mpm>`;
  return elementAt(partRecords(mpm), 0, 'the part');
}

function part(attributes: string): Element {
  return rootOf(`<part xmlns="${MPM_NAMESPACE}" ${attributes}/>`);
}

/** A part's attributes, and the identity the renderer reads from them. */
const IDENTITY_CASES = [
  ['number="3" name="a"', 3, 'a'],
  ['number="1.0"', 1, ''],
  ['number="1.5"', NaN, ''],
  ['number="1e2"', 100, ''],
  ['number="0x10"', NaN, ''],
  ['number=" 7"', 7, ''],
  ['number="-2"', -2, ''],
  ['number="abc"', NaN, ''],
  ['', NaN, ''],
  ['name=""', NaN, ''],
] as const;

describe('partIdentity — the renderer’s reading of @number and @name', () => {
  it.each(IDENTITY_CASES)('reads %j as %d, %j', (attributes, number, name) => {
    expect(partIdentity(part(attributes))).toEqual({ number, name });
  });
});

describe('msmPartIdentity — the same reading of an MSM part record', () => {
  it.each(IDENTITY_CASES)('reads %j as %d, %j', (attributes, number, name) => {
    const { record } = okValue(readMsm(`<msm><part ${attributes}/></msm>`));
    expect(msmPartIdentity(elementAt(record.parts, 0, 'the part'))).toEqual({ number, name });
  });
});

describe('isRenderablePart', () => {
  // meico's `Part` refuses a part without one of the three.
  it.each([
    ['number="1" midi.channel="0" midi.port="0"', true],
    ['number="+1" midi.channel="0" midi.port="0"', true],
    ['number="abc" midi.channel="0" midi.port="0"', false],
    ['number="1.5" midi.channel="0" midi.port="0"', false],
    ['number="1.0" midi.channel="0" midi.port="0"', true],
    ['number=" 1" midi.channel="0" midi.port="0"', true],
    ['number="1" midi.channel="0.0" midi.port="0"', true],
    ['number="1" midi.channel="0" midi.port="x"', false],
    ['midi.channel="0" midi.port="0"', false],
    ['number="" midi.channel="0" midi.port="0"', false],
    ['number="1" midi.port="0"', false],
    ['number="1" midi.channel="" midi.port="0"', false],
    ['number="1" midi.channel="0"', false],
    ['number="1" midi.channel="0" midi.port=""', false],
  ] as const)('reads %j as renderable: %s', (attributes, renderable) => {
    expect(isRenderablePart(partRecord(attributes))).toBe(renderable);
  });

  // A part with a well-formed attribute set is renderable whatever its children hold: every map
  // and every styleDef is read on its own and skipped with a report, which is why the predicate
  // reads attributes alone.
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
    const attributes = 'number="1" midi.channel="0" midi.port="0"';
    expect(isRenderablePart(partRecord(attributes, children))).toBe(true);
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
    const candidates = partRecords(partCaseMpm(c));
    const msmPart = rootOf(partCaseMsm(c)).getChildElements('part').get(0);
    const picked = correspondingPart(
      partIdentity(msmPart),
      candidates.filter(isRenderablePart),
      partIdentityOf,
    );
    const index = picked === null ? null : candidates.indexOf(picked);
    expect(index).toBe(c.renderer);
    expect(rendererPartIndex(c)).toBe(c.renderer);
  });
});
