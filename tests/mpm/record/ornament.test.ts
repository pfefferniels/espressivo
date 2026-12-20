/**
 * The record's ornament readings answer what the element readers the renderer runs answer, for
 * the element each record node was read from: over every ornament, ornament definition and pool
 * note under `tests/`, and over a document written to reach each rule's edges. The frame as
 * written, `frameOf`, has no element reader to answer to, so its rules are pinned one by one.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Builder, type Element } from '../../../src/xml/XomTypes.js';
import { readPerformedFrame, usedFrameBounds } from '../../../src/mpm/read/frame.js';
import {
  FrameDomain,
  TemporalSpread,
} from '../../../src/mpm/elements/styles/defs/TemporalSpread.js';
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
  TemporalSpreadRecord,
} from '../../../src/mpm/record/document.js';
import { amend } from '../../../src/expression/edits.js';
import {
  ABSENT_REPETITIONS,
  frameOf,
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
      expect(spreadIntensityOf(spread)).toBe(readSpreadIntensity(spreadElement));
    }
    const gradient = performedGradientOf(def);
    const gradientElement = performedTransformer(element, 'dynamicsGradient');
    expect(gradient === null).toBe(gradientElement === null);
    if (gradient !== null && gradientElement !== null)
      expect(gradientEndpointsOf(gradient)).toEqual(readGradientEndpoints(gradientElement));
    compared += 1;
  }
  for (const [node, element] of nodesWithElements(text, 'ornament')) {
    // Sound: a node of kind `ornament` is an `OrnamentRecord`.
    const ornament = node as unknown as OrnamentRecord;
    expect(ornamentScaleOf(ornament)).toBe(readOrnamentScale(element));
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

/** The `<temporalSpread>` with `attributes`, as the record reads it, beside its element. */
function spreadOf(attributes: string): readonly [TemporalSpreadRecord, Element] {
  const text =
    `<mpm xmlns="${NS}"><performance name="p"><global><header><ornamentationStyles>` +
    `<styleDef name="S"><ornamentDef name="o"><temporalSpread ${attributes}/></ornamentDef>` +
    '</styleDef></ornamentationStyles></header></global></performance></mpm>';
  const [node, element] = elementAt(nodesWithElements(text, 'temporalSpread'), 0, 'the spread');
  // Sound: a node of kind `temporalSpread` is a `TemporalSpreadRecord`.
  return [node as unknown as TemporalSpreadRecord, element];
}

/** {@link frameOf} of the `<temporalSpread>` with `attributes`. */
const frameWith = (attributes: string) => frameOf(spreadOf(attributes)[0]);

describe('frameOf — v2', () => {
  it('reads bare doubles with parseFloat, and no suffix', () => {
    expect(frameWith('frame.start="-20.0" frameLength="40.0"')).toEqual({
      ok: true,
      value: {
        format: 'v2',
        bounds: [
          { attribute: 'frame.start', value: -20, suffix: '', domain: 'ticks' },
          { attribute: 'frameLength', value: 40, suffix: '', domain: 'ticks' },
        ],
      },
    });
  });

  it('keeps the renderer’s lenience: a non-numeric v2 bound is a NaN bound, not a refusal', () => {
    const frame = frameWith('frame.start="wide" frameLength="40.0"');
    expect(frame.ok && frame.value.bounds[0]?.value).toBeNaN();
  });

  it('reads a malformed v2 bound with parseFloat, as the renderer does', () => {
    const frame = frameWith('frame.start="12abc" frameLength="40"');
    expect(frame.ok && frame.value.bounds[0]?.value).toBe(12);
  });

  it('treats an absent bound as no bound', () => {
    expect(frameWith('frameLength="40.0"')).toEqual({
      ok: true,
      value: {
        format: 'v2',
        bounds: [{ attribute: 'frameLength', value: 40, suffix: '', domain: 'ticks' }],
      },
    });
    expect(frameWith('intensity="1.0"')).toEqual({ ok: true, value: { format: 'v2', bounds: [] } });
  });
});

describe('frameOf — v3', () => {
  it('keeps each value’s own unit suffix', () => {
    expect(frameWith('frame.offset="-22ms" frameLength="80%"')).toEqual({
      ok: true,
      value: {
        format: 'v3',
        bounds: [
          { attribute: 'frame.offset', value: -22, suffix: 'ms', domain: 'milliseconds' },
          { attribute: 'frameLength', value: 80, suffix: '%', domain: 'relative' },
        ],
      },
    });
  });

  it('reads the legacy frame.start alias when frame.offset is absent', () => {
    const frame = frameWith('frame.start="10ticks" frameLength="40"');
    expect(frame.ok && frame.value.bounds.map(({ attribute }) => attribute)).toEqual([
      'frame.start',
      'frameLength',
    ]);
  });

  it('refuses a value outside the v3 grammar, naming the attribute', () => {
    const frame = frameWith('frame.offset="1e2ms" frameLength="80%"');
    expect(frame.ok).toBe(false);
    expect(!frame.ok && frame.error.attribute).toBe('frame.offset');
    expect(!frame.ok && frame.error.detail).toMatch(/no MPM v3 temporal value/);
  });

  it('refuses the offset before the length when both are outside the grammar', () => {
    const frame = frameWith('frame.offset="1e2ms" frameLength="abc%"');
    expect(!frame.ok && frame.error.attribute).toBe('frame.offset');
  });
});

describe('frameOf — through an amended record', () => {
  it('reads the planned values, keeping the format the record decides', () => {
    const [spread] = spreadOf('frame.offset="-22ms" frameLength="80%"');
    if (spread.ref === null) throw new Error('a read spread has a ref');
    const amended = amend(spread, [
      { node: spread.ref, attribute: 'frameLength', value: { value: 120, suffix: '%' } },
    ]);
    const frame = frameOf(amended);
    expect(frame.ok && frame.value.bounds[1]).toEqual({
      attribute: 'frameLength',
      value: 120,
      suffix: '%',
      domain: 'relative',
    });
  });
});

describe('frameOf — each bound on the renderer’s clock', () => {
  it.each([
    ['time.unit="milliseconds"', 'milliseconds', FrameDomain.Milliseconds],
    ['time.unit="ticks"', 'ticks', FrameDomain.Ticks],
    // v2 has no relative domain: the renderer counts this frame in ticks.
    ['time.unit="relative"', 'ticks', FrameDomain.Ticks],
    ['', 'ticks', FrameDomain.Ticks],
  ] as const)('reads a v2 frame under %j on %s', (unit, domain, renderer) => {
    const [spread, element] = spreadOf(`frame.start="-20.0" frameLength="40.0" ${unit}`);
    const frame = frameOf(spread);
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([domain, domain]);
    expect(new TemporalSpread(element).frameDomain).toBe(renderer);
  });

  it('reads a suffix-less v3 bound under the legacy @time.unit, relative included', () => {
    const [spread, element] = spreadOf('frame.offset="-20" frameLength="40%" time.unit="relative"');
    const frame = frameOf(spread);
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([
      'relative',
      'relative',
    ]);
    expect(new TemporalSpread(element).getFrameOffset()?.domain).toBe('relative');
  });

  it.each([
    ['frame.offset="5ms" frameLength="44ticks"', ['frameLength']],
    ['frame.offset="5ms"', []],
    ['frame.offset="360ticks" frameLength="50%"', ['frame.offset', 'frameLength']],
    ['frame.start="-22" frameLength="44" time.unit="milliseconds"', ['frame.start', 'frameLength']],
  ] as const)('counts the bounds of %j the renderer uses: %j', (attributes, used) => {
    const frame = frameWith(attributes);
    expect(frame.ok && usedFrameBounds(frame.value).map((bound) => bound.attribute)).toEqual(used);
  });
});
