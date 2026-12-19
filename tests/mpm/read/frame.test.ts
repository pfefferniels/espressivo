/**
 * The one reader of an ornament frame: `readFrame` (the frame as written, for the planner and the
 * estimates) and `readPerformedFrame` (the frame performed, for `TemporalSpread` and the
 * comparison), plus `performedTransformer`, which picks the child an `<ornamentDef>` performs.
 * Where the renderer has a reading of its own, each is pinned against it on a separate parse.
 */
import { describe, expect, it } from 'vitest';
import { amend } from '../../../src/expression/edits.js';
import { readParsed } from '../../../src/mpm/read/attributes.js';
import {
  frameClockOf,
  readFrame,
  readPerformedFrame,
  usedFrameBounds,
  v3OffsetOnFrameClock,
} from '../../../src/mpm/read/frame.js';
import { performedTransformer } from '../../../src/mpm/read/ornament.js';
import { parseMpmRoot } from '../../../src/mpm/read/mpmDocument.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import { OrnamentDef } from '../../../src/mpm/elements/styles/defs/OrnamentDef.js';
import {
  FrameDomain,
  TemporalSpread,
} from '../../../src/mpm/elements/styles/defs/TemporalSpread.js';
import { DynamicsGradient } from '../../../src/mpm/elements/styles/defs/DynamicsGradient.js';
import type { Element } from '../../../src/xml/XomTypes.js';
import type { TemporalDomain } from '../../../src/mpm/read/temporalValue.js';

function spread(attributes: string): Element {
  return parseMpmRoot(`<mpm xmlns="${MPM_NAMESPACE}"><temporalSpread ${attributes}/></mpm>`)
    .getChildElements()
    .get(0);
}

describe('readFrame — v2', () => {
  it('reads bare doubles with parseFloat, and no suffix', () => {
    expect(readFrame(readParsed, spread('frame.start="-20.0" frameLength="40.0"'))).toEqual({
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
    const frame = readFrame(readParsed, spread('frame.start="wide" frameLength="40.0"'));
    expect(frame.ok && frame.value.bounds[0]?.value).toBeNaN();
  });

  it('treats an absent bound as no bound', () => {
    expect(readFrame(readParsed, spread('frameLength="40.0"'))).toEqual({
      ok: true,
      value: {
        format: 'v2',
        bounds: [{ attribute: 'frameLength', value: 40, suffix: '', domain: 'ticks' }],
      },
    });
    expect(readFrame(readParsed, spread('intensity="1.0"'))).toEqual({
      ok: true,
      value: { format: 'v2', bounds: [] },
    });
  });
});

describe('readFrame — v3', () => {
  it('keeps each value’s own unit suffix', () => {
    expect(readFrame(readParsed, spread('frame.offset="-22ms" frameLength="80%"'))).toEqual({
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
    const frame = readFrame(readParsed, spread('frame.start="10ticks" frameLength="40"'));
    expect(frame.ok && frame.value.bounds.map(({ attribute }) => attribute)).toEqual([
      'frame.start',
      'frameLength',
    ]);
  });

  it('refuses a value outside the v3 grammar, naming the attribute', () => {
    const frame = readFrame(readParsed, spread('frame.offset="1e2ms" frameLength="80%"'));
    expect(frame.ok).toBe(false);
    expect(!frame.ok && frame.error.attribute).toBe('frame.offset');
    expect(!frame.ok && frame.error.detail).toMatch(/no MPM v3 temporal value/);
  });
});

describe('readFrame — through an amended document', () => {
  it('reads the planned values, keeping the format the parsed element decides', () => {
    const element = spread('frame.offset="-22ms" frameLength="80%"');
    const read = amend(readParsed, [{ element, attribute: 'frameLength', text: '120%' }]);
    const frame = readFrame(read, element);
    expect(frame.ok && frame.value.bounds[1]).toEqual({
      attribute: 'frameLength',
      value: 120,
      suffix: '%',
      domain: 'relative',
    });
  });
});

describe('readFrame — each bound on the renderer’s clock', () => {
  it.each([
    ['time.unit="milliseconds"', 'milliseconds', FrameDomain.Milliseconds],
    ['time.unit="ticks"', 'ticks', FrameDomain.Ticks],
    // v2 has no relative domain: the renderer counts this frame in ticks.
    ['time.unit="relative"', 'ticks', FrameDomain.Ticks],
    ['', 'ticks', FrameDomain.Ticks],
  ] as const)('reads a v2 frame under %j on %s', (unit, domain, renderer) => {
    const attributes = `frame.start="-20.0" frameLength="40.0" ${unit}`;
    const frame = readFrame(readParsed, spread(attributes));
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([domain, domain]);
    expect(new TemporalSpread(spread(attributes)).frameDomain).toBe(renderer);
  });

  it('reads a suffix-less v3 bound under the legacy @time.unit, relative included', () => {
    const attributes = 'frame.offset="-20" frameLength="40%" time.unit="relative"';
    const frame = readFrame(readParsed, spread(attributes));
    expect(frame.ok && frame.value.bounds.map((bound) => bound.domain)).toEqual([
      'relative',
      'relative',
    ]);
    expect(new TemporalSpread(spread(attributes)).getFrameOffset()?.domain).toBe('relative');
  });
});

/** The frame `TemporalSpread` performs, built on its own parse. */
function rendererFrame(attributes: string): unknown {
  const real = new TemporalSpread(spread(attributes));
  return real.getSourceFormat() === 'v2'
    ? {
        format: 'v2',
        start: real.frameStart,
        length: real.getFrameLength(),
        domain: real.frameDomain,
      }
    : { format: 'v3', offset: real.getFrameOffset(), length: real.getFrameLengthValue() };
}

describe('readPerformedFrame — the frame TemporalSpread performs', () => {
  it.each([
    'frame.start="-22.0" frameLength="44.0"',
    'frame.start="-22.0" frameLength="-44.0"',
    'frame.start="-22.0" frameLength="-Infinity"',
    'frame.start="-22.0" frameLength="abc"',
    'frame.start="wide"',
    'frameLength="44.0" time.unit="milliseconds"',
    'frameLength="44.0" time.unit="relative"',
    '',
    'frame.offset="-22ticks" frameLength="44ticks"',
    'frame.offset="-22ms" frameLength="80%"',
    'frame.start="-22ticks" frameLength="44"',
    'frame.offset="1ticks" frame.start="2ticks"',
    'frameLength="-44%"',
    'frameLength="abc%"',
    `frame.offset="${'9'.repeat(309)}ticks"`,
    'frame.offset="44" time.unit="milliseconds"',
  ])('agrees on %j', (attributes) => {
    const performed = readPerformedFrame(spread(attributes));
    expect(performed).toEqual(rendererFrame(attributes));
  });

  it('reports what TemporalSpread reports, in the same order', () => {
    const attributes = 'frame.offset="1e2ticks" frameLength="-44%"';
    const ours: string[] = [];
    const theirs: string[] = [];
    readPerformedFrame(spread(attributes), (message) => ours.push(message));
    new TemporalSpread(spread(attributes), (message) => theirs.push(message));
    expect(ours).toHaveLength(2);
    expect(ours).toEqual(theirs);
  });
});

describe('performedTransformer — the child an <ornamentDef> performs', () => {
  function ornamentDef(children: string): Element {
    return parseMpmRoot(`<ornamentDef xmlns="${MPM_NAMESPACE}" name="g">${children}</ornamentDef>`);
  }

  it('picks the last <temporalSpread>, the one OrnamentDef keeps', () => {
    const children =
      '<temporalSpread frameLength="40.0"/><dynamicsGradient transition.from="-1.0"/>' +
      '<temporalSpread frameLength="400.0"/>';
    const picked = performedTransformer(ornamentDef(children), 'temporalSpread');
    expect(picked?.getAttributeValue('frameLength')).toBe('400.0');
    const real = OrnamentDef.createOrnamentDef(ornamentDef(children));
    expect(real.ok && real.value.getTemporalSpread()?.getFrameLength()).toBe(400);
  });

  it('picks the last <dynamicsGradient>, the one OrnamentDef keeps', () => {
    const children =
      '<dynamicsGradient transition.from="-30.0"/><temporalSpread frameLength="40.0"/>' +
      '<dynamicsGradient transition.from="-10.0"/>';
    const picked = performedTransformer(ornamentDef(children), 'dynamicsGradient');
    expect(picked?.getAttributeValue('transition.from')).toBe('-10.0');
    const real = OrnamentDef.createOrnamentDef(ornamentDef(children));
    const gradient: DynamicsGradient | null = real.ok ? real.value.getDynamicsGradient() : null;
    expect(gradient?.transitionFrom).toBe(-10);
  });

  it('answers null for a def without that child', () => {
    expect(performedTransformer(ornamentDef('<temporalSpread/>'), 'dynamicsGradient')).toBeNull();
  });
});

describe('the clock of a v3 frame', () => {
  it.each([
    ['ticks', 'ticks'],
    ['relative', 'ticks'],
    ['milliseconds', 'milliseconds'],
  ] as const)('puts %s on the %s clock', (domain, clock) => {
    expect(frameClockOf(domain)).toBe(clock);
  });

  const value = (domain: TemporalDomain) => ({ value: 5, domain });
  it.each([
    ['ticks', 'relative', true],
    ['relative', 'relative', true],
    ['relative', 'ticks', true],
    ['milliseconds', 'milliseconds', true],
    ['milliseconds', 'ticks', false],
    ['milliseconds', 'relative', false],
    ['ticks', 'milliseconds', false],
    ['relative', 'milliseconds', false],
  ] as const)('uses a %s offset on a %s length: %s', (offset, length, used) => {
    expect(v3OffsetOnFrameClock(value(offset), value(length))).toBe(used);
  });

  it.each([
    ['frame.offset="5ms" frameLength="44ticks"', ['frameLength']],
    ['frame.offset="5ms"', []],
    ['frame.offset="360ticks" frameLength="50%"', ['frame.offset', 'frameLength']],
    ['frame.start="-22" frameLength="44" time.unit="milliseconds"', ['frame.start', 'frameLength']],
  ] as const)('counts the bounds of %j the renderer uses: %j', (attributes, used) => {
    const frame = readFrame(readParsed, spread(attributes));
    expect(frame.ok && usedFrameBounds(frame.value).map((bound) => bound.attribute)).toEqual(used);
  });
});
