/**
 * The record's ornament readings answer what the element readers the renderer runs answer, for
 * the element each record node was read from: over every ornament, ornament definition and pool
 * note under `tests/`, and over a document written to reach each rule's edges.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Builder, type Element } from '../../../src/xml/XomTypes.js';
import { readParsed } from '../../../src/mpm/read/attributes.js';
import { readPerformedFrame } from '../../../src/mpm/read/frame.js';
import {
  performedTransformer,
  readGradientEndpoints,
  readNoteOrderText,
  readOrnamentScale,
  readSpreadIntensity,
} from '../../../src/mpm/read/ornament.js';
import { parseOrnamentRepetitions, readPoolNote } from '../../../src/mpm/read/ornamentPool.js';
import type {
  OrnamentDefRecord,
  OrnamentRecord,
  PoolNoteRecord,
} from '../../../src/mpm/record/document.js';
import {
  ABSENT_REPETITIONS,
  gradientEndpointsOf,
  isUsablePoolNote,
  noteOrderTextOf,
  ornamentScaleOf,
  performedFrameOf,
  performedGradientOf,
  performedSpreadOf,
  repetitionsOf,
  spreadIntensityOf,
} from '../../../src/mpm/record/ornament.js';
import { schemaOf, slotNodes, type NodeProperties } from '../../../src/mpm/record/schema.js';
import { readMpm } from '../../../src/mpm/record/xml.js';
import { elementAt } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';

/** Every `.mpm` file under `directory`. */
function mpmFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return mpmFilesUnder(path);
    return entry.name.endsWith('.mpm') ? [path] : [];
  });
}

/** `node` and every node under it. */
function nodesUnder(node: NodeProperties): readonly NodeProperties[] {
  return [
    node,
    ...schemaOf(node).slots.flatMap((slot) => slotNodes(node, slot).flatMap(nodesUnder)),
  ];
}

/** Every element under `root`, `root` first, in document order: the element of a ref. */
function elementsInOrder(root: Element): readonly Element[] {
  return [root, ...root.getChildElements().toArray().flatMap(elementsInOrder)];
}

/** The nodes of kind `kind` in `text`'s record, each beside the element it was read from. */
function nodesWithElements(text: string, kind: string): readonly [NodeProperties, Element][] {
  const { record } = okValue(readMpm(text));
  const elements = elementsInOrder(new Builder().build(text).getRootElement());
  // Sound: a record node is a tree of `NodeProperties` under its schema's keys.
  return nodesUnder(record as unknown as NodeProperties)
    .filter((node) => node.kind === kind)
    .map((node) => [node, elementAt(elements, Number(node.ref), 'element of a ref')]);
}

/** Every reading of the record against the element reader it answers for, over `text`. */
function expectReadingsAgree(text: string): number {
  let compared = 0;
  for (const [node, element] of nodesWithElements(text, 'ornamentDef')) {
    // Sound: a node of kind `ornamentDef` is an `OrnamentDefRecord`.
    const def = node as unknown as OrnamentDefRecord;
    const spread = performedSpreadOf(def);
    const spreadElement = performedTransformer(element, 'temporalSpread');
    expect(spread === null).toBe(spreadElement === null);
    if (spread !== null && spreadElement !== null) {
      expect(performedFrameOf(spread)).toEqual(readPerformedFrame(spreadElement));
      expect(spreadIntensityOf(spread)).toBe(readSpreadIntensity(readParsed, spreadElement));
    }
    const gradient = performedGradientOf(def);
    const gradientElement = performedTransformer(element, 'dynamicsGradient');
    expect(gradient === null).toBe(gradientElement === null);
    if (gradient !== null && gradientElement !== null)
      expect(gradientEndpointsOf(gradient)).toEqual(
        readGradientEndpoints(readParsed, gradientElement),
      );
    compared += 1;
  }
  for (const [node, element] of nodesWithElements(text, 'ornament')) {
    // Sound: a node of kind `ornament` is an `OrnamentRecord`.
    const ornament = node as unknown as OrnamentRecord;
    expect(ornamentScaleOf(ornament)).toBe(readOrnamentScale(readParsed, element));
    expect(noteOrderTextOf(ornament)).toBe(readNoteOrderText(element));
    const text = element.getAttributeValue('repetitions');
    const reports: string[] = [];
    const elementReports: string[] = [];
    expect(repetitionsOf(ornament, (message) => reports.push(message))).toBe(
      text === null
        ? ABSENT_REPETITIONS
        : parseOrnamentRepetitions(text, (message) => elementReports.push(message)),
    );
    expect(reports.length).toBe(elementReports.length);
    compared += 1;
  }
  for (const [node, element] of nodesWithElements(text, 'note')) {
    // Sound: a node of kind `note` is a `PoolNoteRecord`.
    expect(isUsablePoolNote(node as unknown as PoolNoteRecord)).toBe(
      readPoolNote(element) !== null,
    );
    compared += 1;
  }
  return compared;
}

const NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** `<temporalSpread>`s, one per def, written to reach every rule of the frame reader. */
const SPREADS = [
  '',
  'frame.start="120" frameLength="240"',
  'frame.start="120.50" frameLength="-30" time.unit="milliseconds"',
  'frame.start="12abc" frameLength="abc"',
  'frameLength="1e2" intensity="0.5"',
  'frame.start="360ticks" frameLength="50%"',
  'frame.offset="-20ms" frame.start="999" frameLength="80"',
  'frame.offset="10" frameLength="25" time.unit="relative"',
  'frame.offset="10" frameLength="25" time.unit="milliseconds"',
  'frame.start="abcms" frameLength="5"',
  'frameLength="abc%"',
  'frameLength="-5ticks"',
  `frameLength="${'9'.repeat(309)}ticks"`,
  'frame.start="0.0ticks" frameLength="-0.0%" intensity="x"',
];

const ORNAMENTS = [
  '',
  'scale="0.5" note.order="ascending pitch" repetitions="2"',
  'scale="abc" note.order="" repetitions="-0"',
  'scale="1.0e0" note.order="#a #b" repetitions="-2.0"',
  'note.order="[a|b]" repetitions="x"',
  'repetitions="-1"',
  `repetitions="1${'0'.repeat(400)}"`,
];

/** One `<ornamentDef>` per spread, each with a gradient `to` that does not parse. */
const SPREAD_DEFS = SPREADS.map(
  (attributes, index) =>
    `<ornamentDef name="d${String(index)}"><temporalSpread ${attributes}/>` +
    '<dynamicsGradient transition.from="20" transition.to="x"/></ornamentDef>',
).join('');

/** One `<ornament>` per attribute set, each with the same pool of six notes. */
const ORNAMENT_ENTRIES = ORNAMENTS.map(
  (attributes, index) =>
    `<ornament date="${String(index)}" name.ref="d0" ${attributes}>` +
    '<note xml:id="a" midi.pitch="60"/><note midi.pitch="61"/>' +
    '<note xml:id="b" interval.chromatic="x" midi.pitch="62"/>' +
    '<note xml:id="c" interval.chromatic="1e999"/><note xml:id="d" interval.diatonic="-2.5"/>' +
    '<note xml:id="e"/></ornament>',
).join('');

const EDGES = `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><header>
<ornamentationStyles><styleDef name="S">${SPREAD_DEFS}
<ornamentDef name="two"><temporalSpread frameLength="1"/><temporalSpread frameLength="2"/>
<dynamicsGradient transition.to="9"/><dynamicsGradient transition.from="3"/></ornamentDef>
<ornamentDef name="none"/></styleDef></ornamentationStyles></header>
<dated><ornamentationMap>${ORNAMENT_ENTRIES}</ornamentationMap></dated></global></performance></mpm>`;

describe('the record ornament readings', () => {
  it('answer the element readers for every ornament under tests/', () => {
    const files = mpmFilesUnder(join(__dirname, '..', '..'));
    const compared = files
      .map((path) => expectReadingsAgree(readFileSync(path, 'utf8')))
      .reduce((total, count) => total + count, 0);
    // Non-vacuity: the corpus holds ornaments, definitions and pool notes.
    expect(compared).toBeGreaterThan(10);
  });

  it('answer the element readers at every edge of their rules', () => {
    // Defs, ornaments and pool notes, each compared once.
    expect(expectReadingsAgree(EDGES)).toBe(SPREADS.length + 2 + ORNAMENTS.length * 7);
  });

  it('read the v2 and the v3 frame where each generation is written', () => {
    const frames = nodesWithElements(EDGES, 'ornamentDef').map(([node]) => {
      // Sound: a node of kind `ornamentDef` is an `OrnamentDefRecord`.
      const spread = performedSpreadOf(node as unknown as OrnamentDefRecord);
      return spread === null ? null : performedFrameOf(spread).format;
    });
    expect(frames).toEqual([
      'v2',
      'v2',
      'v2',
      'v2',
      'v2',
      'v3',
      'v3',
      'v3',
      'v3',
      'v3',
      'v3',
      'v3',
      'v3',
      'v3',
      'v2',
      null,
    ]);
  });
});
