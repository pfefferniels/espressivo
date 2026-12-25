/**
 * The record's ornament readings, rule by rule: what the renderer performs for a
 * `<temporalSpread>`, a `<dynamicsGradient>`, an `<ornament>` and its pool, read from the record
 * node of each, and the frame as written (`frameOf`).
 */
import { describe, expect, it } from 'vitest';
import { usedFrameBounds } from '../../../src/mpm/read/frame.js';
import type { OrnamentDefRecord, TemporalSpreadRecord } from '../../../src/mpm/record/document.js';
import { amend } from '../../../src/expression/edits.js';
import {
  frameOf,
  gradientEndpointsOf,
  noteOrderTextOf,
  ornamentDefinitionOf,
  ornamentScaleOf,
  performedFrameOf,
  performedGradientOf,
  performedSpreadOf,
  poolOf,
  repetitionsOf,
  spreadIntensityOf,
} from '../../../src/mpm/record/ornament.js';
import { schemaOf, slotNodes, type NodeProperties } from '../../../src/mpm/record/schema.js';
import { readElement, readMpm } from '../../../src/mpm/record/xml.js';
import { elementAt, reporting } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';
import { rootOf } from '../../support/xom.js';

const NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** `node` and every node under it. */
function nodesUnder(node: NodeProperties): readonly NodeProperties[] {
  return [
    node,
    ...schemaOf(node).slots.flatMap((slot) => slotNodes(node, slot).flatMap(nodesUnder)),
  ];
}

/** The nodes of kind `kind` in `text`'s record, in document order. */
function nodesOfKind(text: string, kind: string): readonly NodeProperties[] {
  // Sound: a record node is a tree of `NodeProperties` under its schema's keys.
  return nodesUnder(okValue(readMpm(text)).record as unknown as NodeProperties).filter(
    (node) => node.kind === kind,
  );
}

/** A document whose one style holds `defs`. */
const withDefs = (defs: string): string =>
  `<mpm xmlns="${NS}"><performance name="p"><global><header><ornamentationStyles>` +
  `<styleDef name="S">${defs}</styleDef></ornamentationStyles></header></global></performance></mpm>`;

/** The `<temporalSpread>` with `attributes`, as the record reads it inside a document. */
function spreadOf(attributes: string): TemporalSpreadRecord {
  const text = withDefs(`<ornamentDef name="o"><temporalSpread ${attributes}/></ornamentDef>`);
  // Sound: a node of kind `temporalSpread` is a `TemporalSpreadRecord`.
  return elementAt(
    nodesOfKind(text, 'temporalSpread'),
    0,
    'the spread',
  ) as unknown as TemporalSpreadRecord;
}

/** {@link frameOf} of the `<temporalSpread>` with `attributes`. */
const frameWith = (attributes: string) => frameOf(spreadOf(attributes));

/** An element named `name` with `attributes` and `children`, in the MPM namespace. */
const element = (name: string, attributes: string, children = ''): string =>
  `<${name} xmlns="${NS}" ${attributes}>${children}</${name}>`;

const ornamentOf = (attributes: string, children = '') =>
  readElement(rootOf(element('ornament', `date="0" ${attributes}`, children)), 'ornament');

describe('performedFrameOf — the frame the renderer performs', () => {
  const v2 = (start: number, length: number, domain = 'ticks') => ({
    format: 'v2',
    start,
    length,
    domain,
  });
  const v3 = (offset: number, offsetDomain: string, length: number, lengthDomain: string) => ({
    format: 'v3',
    offset: { value: offset, domain: offsetDomain },
    length: { value: length, domain: lengthDomain },
  });

  it.each([
    ['frame.start="-22.0" frameLength="44.0"', v2(-22, 44)],
    ['frame.start="-22.0" frameLength="-44.0"', v2(-22, 0)],
    ['frame.start="-22.0" frameLength="-Infinity"', v2(-22, 0)],
    ['frame.start="-22.0" frameLength="abc"', v2(-22, 0)],
    ['frame.start="wide"', v2(0, 0)],
    ['frameLength="44.0" time.unit="milliseconds"', v2(0, 44, 'milliseconds')],
    // v2 has no relative domain: the renderer counts this frame in ticks.
    ['frameLength="44.0" time.unit="relative"', v2(0, 44)],
    ['', v2(0, 0)],
    ['frame.offset="-22ticks" frameLength="44ticks"', v3(-22, 'ticks', 44, 'ticks')],
    ['frame.offset="-22ms" frameLength="80%"', v3(-22, 'milliseconds', 80, 'relative')],
    ['frame.start="-22ticks" frameLength="44"', v3(-22, 'ticks', 44, 'ticks')],
    ['frame.offset="1ticks" frame.start="2ticks"', v3(1, 'ticks', 100, 'relative')],
    ['frameLength="-44%"', v3(0, 'ticks', 0, 'relative')],
    ['frameLength="abc%"', v3(0, 'ticks', 100, 'relative')],
    [`frame.offset="${'9'.repeat(309)}ticks"`, v3(0, 'ticks', 100, 'relative')],
    ['frame.offset="44" time.unit="milliseconds"', v3(44, 'milliseconds', 100, 'relative')],
  ] as const)('reads %j as %j', (attributes, frame) => {
    expect(performedFrameOf(spreadOf(attributes))).toEqual(frame);
  });

  it('reports each repair, an unusable offset before a clamped length', () => {
    const messages: string[] = [];
    performedFrameOf(spreadOf('frame.offset="1e2ticks" frameLength="-44%"'), (message) =>
      messages.push(message),
    );
    expect(messages).toEqual([
      'attribute frame.offset="1e2ticks" of a temporalSpread element is no MPM v3 temporal value; the attribute is ignored.',
      'negative frameLength "-44%" in a temporalSpread element; clamped to 0.',
    ]);
  });

  it('reads each spread in the generation it is written in, two in one document', () => {
    const text = withDefs(
      '<ornamentDef name="a"><temporalSpread frame.start="-22.0"/></ornamentDef>' +
        '<ornamentDef name="b"><temporalSpread frame.offset="-22.0"/></ornamentDef>',
    );
    const formats = nodesOfKind(text, 'temporalSpread').map(
      // Sound: a node of kind `temporalSpread` is a `TemporalSpreadRecord`.
      (node) => performedFrameOf(node as unknown as TemporalSpreadRecord).format,
    );
    expect(formats).toEqual(['v2', 'v3']);
  });
});

describe('performedFrameOf — the generation a spread is written in', () => {
  it.each([
    // v2: bare doubles, or nothing at all.
    ['', 'v2'],
    ['frame.start="-22.0" frameLength="44"', 'v2'],
    ['frameLength="44"', 'v2'],
    ['frame.start="-22.0"', 'v2'],
    ['intensity="2.0" noteoff.shift="monophonic"', 'v2'],
    ['frame.start="-22.0" frameLength="44" time.unit="milliseconds"', 'v2'],
    // v2 despite an alignment, which is v3-only but is not a frame value.
    ['frame.start="-22.0" alignment="at end"', 'v2'],
    // v3: the renamed attribute.
    ['frame.offset="-22.0ticks" frameLength="44ticks"', 'v3'],
    ['frame.offset="-22.0"', 'v3'],
    ['frame.offset="-22.0" frame.start="-11.0" frameLength="44"', 'v3'],
    // v3: a unit suffix anywhere on a frame value, including the mixed spelling.
    ['frame.start="-22.0" frameLength="44%"', 'v3'],
    ['frame.start="-22.0ms" frameLength="44"', 'v3'],
    ['frameLength="100%"', 'v3'],
    // v3 by the suffix alone: the generation is a format, not a validity, test.
    ['frameLength="abc%"', 'v3'],
    ['frame.start="--5ticks"', 'v3'],
  ] as const)('reads %j as %s', (attributes, format) => {
    expect(performedFrameOf(spreadOf(attributes)).format).toBe(format);
  });

  it('reads a v3 spread’s frame.start as its offset, where it has no frame.offset', () => {
    expect(performedFrameOf(spreadOf('frame.start="-22.0" frameLength="44%"'))).toEqual({
      format: 'v3',
      offset: { value: -22, domain: 'ticks' },
      length: { value: 44, domain: 'relative' },
    });
  });
});

describe('performedFrameOf — the legacy @time.unit of a v3 bound (D3)', () => {
  const offsetDomain = (attributes: string) => {
    const frame = performedFrameOf(spreadOf(attributes));
    return frame.format === 'v3' ? frame.offset.domain : null;
  };

  it.each([
    ['milliseconds', 'milliseconds'],
    ['relative', 'relative'],
    ['ticks', 'ticks'],
    ['nonsense', 'ticks'],
  ] as const)('reads a suffix-less value under @time.unit=%j as %s', (unit, domain) => {
    expect(offsetDomain(`frame.offset="44" time.unit="${unit}"`)).toBe(domain);
  });

  it('reads ticks with no @time.unit at all', () => {
    expect(offsetDomain('frame.offset="44"')).toBe('ticks');
  });

  it('lets a value’s own suffix win over a contradicting @time.unit', () => {
    expect(offsetDomain('frame.offset="44%" time.unit="milliseconds"')).toBe('relative');
  });
});

describe('performedSpreadOf and performedGradientOf — the last of each kind', () => {
  const defOf = (children: string): OrnamentDefRecord =>
    readElement(rootOf(element('ornamentDef', 'name="g"', children)), 'ornamentDef');

  it('picks the last <temporalSpread>', () => {
    const def = defOf(
      '<temporalSpread frameLength="40.0"/><dynamicsGradient transition.from="-1.0"/>' +
        '<temporalSpread frameLength="400.0"/>',
    );
    const spread = performedSpreadOf(def);
    expect(spread === null ? null : performedFrameOf(spread)).toMatchObject({ length: 400 });
  });

  it('picks the last <dynamicsGradient>', () => {
    const def = defOf(
      '<dynamicsGradient transition.from="-30.0"/><temporalSpread frameLength="40.0"/>' +
        '<dynamicsGradient transition.from="-10.0"/>',
    );
    const gradient = performedGradientOf(def);
    expect(gradient === null ? null : gradientEndpointsOf(gradient)).toEqual({
      from: -10,
      to: -10,
    });
  });

  it('answers null for a def without that child', () => {
    expect(performedGradientOf(defOf('<temporalSpread/>'))).toBeNull();
    expect(performedSpreadOf(defOf('<dynamicsGradient/>'))).toBeNull();
  });
});

describe('the attribute readings, a broken number as an absent one', () => {
  it.each([
    ['', 0],
    ['scale="1.5"', 1.5],
    ['scale="2abc"', 0],
    ['scale="abc"', 0],
    ['scale="Infinity"', 0],
  ] as const)('ornamentScaleOf reads %j as %d', (attributes, scale) => {
    expect(ornamentScaleOf(ornamentOf(attributes))).toBe(scale);
  });

  it.each([
    ['', 0, 0],
    ['transition.from="-20"', -20, -20],
    ['transition.to="10"', 0, 10],
    ['transition.from="-20" transition.to="10"', -20, 10],
    ['transition.from="abc" transition.to="10"', 0, 10],
    ['transition.from="-20" transition.to="abc"', -20, -20],
    ['transition.from="abc"', 0, 0],
  ] as const)('gradientEndpointsOf reads %j as %d → %d', (attributes, from, to) => {
    const gradient = readElement(
      rootOf(element('dynamicsGradient', attributes)),
      'dynamicsGradient',
    );
    expect(gradientEndpointsOf(gradient)).toEqual({ from, to });
  });

  it.each([
    ['', 1],
    ['intensity="3"', 3],
    ['intensity="-0"', -0],
    ['intensity="abc"', 1],
  ] as const)('spreadIntensityOf reads %j as %d', (attributes, intensity) => {
    expect(spreadIntensityOf(spreadOf(attributes))).toBe(intensity);
  });
});

describe('noteOrderTextOf', () => {
  it('reads the text as the renderer looks it up, a foreign namespace included', () => {
    expect(noteOrderTextOf(ornamentOf('note.order=" n1 "'))).toBe(' n1 ');
    expect(noteOrderTextOf(ornamentOf('xmlns:x="urn:x" x:note.order="n1"'))).toBe('n1');
    expect(noteOrderTextOf(ornamentOf(''))).toBeNull();
  });
});

describe('repetitionsOf', () => {
  it.each([
    ['', 0, 0],
    ['repetitions="2"', 2, 0],
    ['repetitions="1.0"', 1, 0],
    ['repetitions="1d"', 0, 1],
    ['repetitions="-1"', -1, 0],
    ['repetitions="-2"', 0, 1],
    ['repetitions="2abc"', 0, 1],
    ['repetitions="Infinity"', 0, 1],
    ['repetitions="NaN"', 0, 1],
    ['repetitions=""', 0, 1],
    ['repetitions="0x10"', 0, 1],
  ] as const)('reads %j as %d, reporting %d time(s)', (attributes, value, reports) => {
    const messages: string[] = [];
    expect(repetitionsOf(ornamentOf(attributes), (message) => messages.push(message))).toBe(value);
    expect(messages).toHaveLength(reports);
  });
});

describe('poolOf', () => {
  it('keeps the usable notes in document order, with their pitch, and ignores other children', () => {
    const pool = poolOf(
      ornamentOf(
        '',
        '<note xml:id="b" midi.pitch="62"/><foo/><note xml:id="a" interval.diatonic="-1"/>' +
          '<note xml:id="c"/>',
      ),
    );
    expect(pool).toEqual([
      { id: 'b', pitchSpec: { kind: 'midi', value: 62 } },
      { id: 'a', pitchSpec: { kind: 'diatonic', value: -1 } },
      { id: 'c', pitchSpec: { kind: 'chromatic', value: 0 } },
    ]);
  });

  it('drops and reports a note with no xml:id or with a pitch that is no number', () => {
    const messages: string[] = [];
    const pool = poolOf(
      ornamentOf(
        '',
        '<note midi.pitch="62"/><note xml:id="a" midi.pitch="abc"/>' +
          '<note xml:id="b" midi.pitch="0x10"/><note xml:id="c" midi.pitch="1e1"/>',
      ),
      (message) => messages.push(message),
    );
    expect(pool.map(({ id }) => id)).toEqual(['c']);
    expect(messages).toHaveLength(3);
  });

  it('reads a note stating two pitches by the most explicit, and reports it', () => {
    const messages: string[] = [];
    const pool = poolOf(
      ornamentOf('', '<note xml:id="a" interval.diatonic="2" midi.pitch="64"/>'),
      (message) => messages.push(message),
    );
    expect(pool).toEqual([{ id: 'a', pitchSpec: { kind: 'midi', value: 64 } }]);
    expect(messages).toHaveLength(1);
  });

  // PARITY.md D1 and D16: the pool child is `<note>`, and its pitch a number.
  it.each([
    ['<ornamentNote xml:id="a" midi.pitch="62"/>', [], 0],
    ['<note xml:id="a" interval.chromatic="0.5"/>', [{ kind: 'chromatic', value: 0.5 }], 0],
    ['<note xml:id="a" interval.chromatic="1e0"/>', [{ kind: 'chromatic', value: 1 }], 0],
    ['<note xml:id="a" interval.chromatic="1d"/>', [], 1],
    ['<note xml:id="a" interval.chromatic=""/>', [], 1],
    ['<note xml:id="a" midi.pitch="NaN"/>', [], 1],
    ['<note xml:id="a" midi.pitch="Infinity"/>', [], 1],
    [
      '<note xml:id="a" interval.chromatic="2" interval.diatonic="1"/>',
      [{ kind: 'chromatic', value: 2 }],
      1,
    ],
  ] as const)('reads %s as %j, reporting %d time(s)', (child, pitches, reports) => {
    const messages: string[] = [];
    const pool = poolOf(ornamentOf('', child), (message) => messages.push(message));
    expect(pool.map(({ pitchSpec }) => pitchSpec)).toEqual(pitches);
    expect(messages).toHaveLength(reports);
  });

  it('answers an empty pool for an ornament with no children', () => {
    expect(poolOf(ornamentOf(''))).toEqual([]);
  });
});

describe('frameOf — v2', () => {
  it('reads bare numbers, and no suffix', () => {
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

  it.each(['wide', '12abc'])('treats a bound that is no number, %j, as no bound', (bound) => {
    expect(frameWith(`frame.start="${bound}" frameLength="40.0"`)).toEqual(
      frameWith('frameLength="40.0"'),
    );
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
    const spread = spreadOf('frame.offset="-22ms" frameLength="80%"');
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
    ['time.unit="milliseconds"', 'milliseconds'],
    ['time.unit="ticks"', 'ticks'],
    // v2 has no relative domain: the renderer counts this frame in ticks.
    ['time.unit="relative"', 'ticks'],
    ['', 'ticks'],
  ] as const)('reads a v2 frame under %j on %s, as it is performed', (unit, domain) => {
    const spread = spreadOf(`frame.start="-20.0" frameLength="40.0" ${unit}`);
    const frame = frameOf(spread);
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([domain, domain]);
    expect(performedFrameOf(spread)).toMatchObject({ domain });
  });

  it('reads a suffix-less v3 bound under the legacy @time.unit, relative included', () => {
    const spread = spreadOf('frame.offset="-20" frameLength="40%" time.unit="relative"');
    const frame = frameOf(spread);
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([
      'relative',
      'relative',
    ]);
    expect(performedFrameOf(spread)).toMatchObject({ offset: { domain: 'relative' } });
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

/** The `<ornamentDef ${attributes}>` holding `body`, read, with what reading it reported. */
function definitionOf(attributes: string, body = '') {
  const text = withDefs(`<ornamentDef ${attributes}>${body}</ornamentDef>`);
  // Sound: a node of kind `ornamentDef` is an `OrnamentDefRecord`.
  const def = elementAt(
    nodesOfKind(text, 'ornamentDef'),
    0,
    'the def',
  ) as unknown as OrnamentDefRecord;
  return reporting((report) => ornamentDefinitionOf(def, report));
}

describe('ornamentDefinitionOf', () => {
  it('reads a def with no transformer as anchored at its start, in v2', () => {
    expect(definitionOf('name="trill"')).toEqual({
      value: {
        name: 'trill',
        spread: null,
        gradient: null,
        alignment: 'at start',
        sourceFormat: 'v2',
      },
      reports: [],
    });
  });

  it('reads the gradient, its end the start where it states none', () => {
    expect(
      definitionOf('name="d"', '<dynamicsGradient transition.from="-1" transition.to="1"/>').value
        ?.gradient,
    ).toEqual({ from: -1, to: 1 });
    expect(
      definitionOf('name="d"', '<dynamicsGradient transition.from="3"/>').value?.gradient,
    ).toEqual({ from: 3, to: 3 });
  });

  // As meico's factory does where a number does not parse (PARITY.md P1).
  it.each([
    ['dynamicsGradient/@transition.from', '<dynamicsGradient transition.from="1x"/>', '1x'],
    ['dynamicsGradient/@transition.to', '<dynamicsGradient transition.to="0x10"/>', '0x10'],
    ['temporalSpread/@frame.start', '<temporalSpread frame.start="abc"/>', 'abc'],
    ['temporalSpread/@frameLength', '<temporalSpread frameLength=""/>', ''],
    ['temporalSpread/@intensity', '<temporalSpread intensity="2,0"/>', '2,0'],
    [
      'temporalSpread/@intensity',
      '<temporalSpread frame.offset="0" intensity="abc"/><temporalSpread frameLength="10"/>',
      'abc',
    ],
  ])('refuses a def whose %s is no number: %s', (name, transformer, text) => {
    expect(definitionOf('name="d"', transformer)).toEqual({
      value: null,
      reports: [`Cannot parse ${name}: "${text}" is not a number.`],
    });
  });

  it('reads a number in any spelling', () => {
    const { value, reports } = definitionOf(
      'name="d"',
      '<temporalSpread frame.start=" -22.0 " frameLength="4.4e1" intensity="2"/>',
    );
    expect(value?.spread).toMatchObject({
      intensity: 2,
      frame: { format: 'v2', start: -22, length: 44 },
    });
    expect(reports).toEqual([]);
  });

  it('keeps a def whose v3 bound is no temporal value, at the bound’s default', () => {
    const { value } = definitionOf('name="d"', '<temporalSpread frame.offset="abc"/>');
    expect(value?.spread?.frame).toMatchObject({ format: 'v3', offset: { value: 0 } });
  });

  it('performs the last spread, its intensity and its note-off shift', () => {
    const { value } = definitionOf(
      'name="d"',
      '<temporalSpread frameLength="10" intensity="3"/>' +
        '<temporalSpread frame.start="-22.0" frameLength="44.0" intensity="2" noteoff.shift="monophonic"/>',
    );
    expect(value?.spread).toMatchObject({ intensity: 2, noteOffShift: 'monophonic' });
    expect(value?.sourceFormat).toBe('v2');
  });

  it.each([
    ['the def', 'alignment="at end"', '', 'at end'],
    [
      'its spread, as the reference implementation writes it',
      '',
      '<temporalSpread alignment="at end"/>',
      'at end',
    ],
    [
      'the def over its spread',
      'alignment="at start"',
      '<temporalSpread alignment="at end"/>',
      'at start',
    ],
  ])('reads the alignment %s states, as v3', (_, own, body, alignment) => {
    const { value, reports } = definitionOf(`name="turn" ${own}`, body);
    expect([value?.alignment, value?.sourceFormat, reports]).toEqual([alignment, 'v3', []]);
  });

  it('reads a def whose spread is v3 as v3, anchored at its start', () => {
    const { value } = definitionOf('name="turn"', '<temporalSpread frame.offset="0ticks"/>');
    expect([value?.alignment, value?.sourceFormat]).toEqual(['at start', 'v3']);
  });

  it('passes over an illegal alignment, reported, to the spread’s, else the start', () => {
    const fallsBack = definitionOf(
      'name="turn" alignment="AT END"',
      '<temporalSpread alignment="at end"/>',
    );
    expect(fallsBack.value?.alignment).toBe('at end');
    expect(fallsBack.reports).toEqual([
      'attribute alignment="AT END" of an ornamentDef element is no legal alignment ("at start" or "at end"); the attribute is ignored.',
    ]);
    const neither = definitionOf(
      'name="turn" alignment="left"',
      '<temporalSpread alignment="right"/>',
    );
    // the def was still written as v3: the attribute was there
    expect([neither.value?.alignment, neither.value?.sourceFormat]).toEqual(['at start', 'v3']);
    expect(neither.reports).toEqual([
      'attribute alignment="right" of a temporalSpread element is no legal alignment ("at start" or "at end"); the attribute is ignored.',
      'attribute alignment="left" of an ornamentDef element is no legal alignment ("at start" or "at end"); the attribute is ignored.',
    ]);
  });

  it('refuses a def with no name, and says so', () => {
    expect(definitionOf('', '<dynamicsGradient transition.from="1"/>')).toEqual({
      value: null,
      reports: ['Cannot generate OrnamentDef object. Missing name attribute.'],
    });
  });
});

describe('the ornament readings at the package root', () => {
  it('are the record module functions, and read a node mpmNode makes', async () => {
    const root = await import('../../../src/index.js');
    const own = await import('../../../src/mpm/record/ornament.js');
    for (const name of [
      'ornamentDefinitionOf',
      'performedFrameOf',
      'poolOf',
      'ornamentScaleOf',
      'gradientEndpointsOf',
    ] as const)
      expect(root[name], name).toBe(own[name]);
    expect(root.ornamentScaleOf(root.mpmNode('ornament', {}))).toBe(0);
    expect(root.poolOf(root.mpmNode('ornament', {}))).toEqual([]);
  });
});
