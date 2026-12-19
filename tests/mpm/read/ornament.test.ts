/**
 * The `<ornament>`, `<dynamicsGradient>` and `<temporalSpread>` attribute readers of
 * `src/mpm/read/ornament.ts`: the readings `OrnamentationMap`, `DynamicsGradient` and
 * `TemporalSpread` are built on.
 */
import { describe, expect, it } from 'vitest';
import { readParsed } from '../../../src/mpm/read/attributes.js';
import {
  hasV3NoteOrderGrammar,
  noteOrderList,
  readGradientEndpoints,
  readNoteOrderText,
  readOrnamentScale,
  readSpreadIntensity,
} from '../../../src/mpm/read/ornament.js';
import { parseMpmRoot } from '../../../src/mpm/read/mpmDocument.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import type { Element } from '../../../src/xml/XomTypes.js';

const element = (name: string, attributes: string): Element =>
  parseMpmRoot(`<${name} xmlns="${MPM_NAMESPACE}" ${attributes}/>`);

describe('readOrnamentScale', () => {
  it.each([
    ['', 0],
    ['scale="1.5"', 1.5],
    ['scale="2abc"', 2],
    ['scale="abc"', NaN],
    ['scale="Infinity"', Infinity],
  ] as const)('reads %j as %d', (attributes, scale) => {
    expect(readOrnamentScale(readParsed, element('ornament', attributes))).toBe(scale);
  });
});

describe('readGradientEndpoints', () => {
  it.each([
    ['', 0, 0],
    ['transition.from="-20"', -20, -20],
    ['transition.to="10"', 0, 10],
    ['transition.from="-20" transition.to="10"', -20, 10],
    ['transition.from="abc" transition.to="10"', NaN, 10],
    ['transition.from="abc"', NaN, NaN],
  ] as const)('reads %j as %d → %d', (attributes, from, to) => {
    expect(readGradientEndpoints(readParsed, element('dynamicsGradient', attributes))).toEqual({
      from,
      to,
    });
  });
});

describe('readSpreadIntensity', () => {
  it.each([
    ['', 1],
    ['intensity="3"', 3],
    ['intensity="-0"', -0],
    ['intensity="abc"', NaN],
  ] as const)('reads %j as %d', (attributes, intensity) => {
    expect(readSpreadIntensity(readParsed, element('temporalSpread', attributes))).toBe(intensity);
  });
});

describe('@note.order', () => {
  it('looks the text up as the renderer does, a foreign namespace included', () => {
    expect(readNoteOrderText(element('ornament', 'note.order=" n1 "'))).toBe(' n1 ');
    expect(readNoteOrderText(element('ornament', 'xmlns:x="urn:x" x:note.order="n1"'))).toBe('n1');
    expect(readNoteOrderText(element('ornament', ''))).toBeNull();
  });

  it.each([
    ['ascending pitch', ['ascending pitch']],
    [' descending pitch ', ['descending pitch']],
    ['ascending  pitch', ['ascending', 'pitch']],
    ['#n1 #n3', ['n1', 'n3']],
    ['n1 n1', ['n1', 'n1']],
    ['', ['']],
    ['#', ['']],
    ['# n1', ['', 'n1']],
  ] as const)('lists %j as %j', (text, list) => {
    expect(noteOrderList(text)).toEqual(list);
  });

  it.each([
    ['[n1 n2] n3', true],
    ['|: n1 n2 :|', true],
    ['#n1 #n2', false],
    ['ascending pitch', false],
  ] as const)('finds the v3 grammar in %j: %s', (text, v3) => {
    expect(hasV3NoteOrderGrammar(text)).toBe(v3);
  });
});
