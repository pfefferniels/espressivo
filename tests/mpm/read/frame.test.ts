/**
 * The element reader of an ornament frame, `readPerformedFrame` (the frame performed, for
 * `TemporalSpread` and the comparison), the clock rules of a v3 frame, and `performedTransformer`,
 * which picks the child an `<ornamentDef>` performs. Where the renderer has a reading of its own,
 * each is pinned against it on a separate parse. The frame as written is the record's
 * (`frameOf`, in `tests/mpm/record/ornament.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import {
  frameClockOf,
  readPerformedFrame,
  v3OffsetOnFrameClock,
} from '../../../src/mpm/read/frame.js';
import { performedTransformer } from '../../../src/mpm/read/ornament.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import { OrnamentDef } from '../../../src/mpm/elements/styles/defs/OrnamentDef.js';
import { TemporalSpread } from '../../../src/mpm/elements/styles/defs/TemporalSpread.js';
import { DynamicsGradient } from '../../../src/mpm/elements/styles/defs/DynamicsGradient.js';
import type { Element } from '../../../src/xml/XomTypes.js';
import { rootOf } from '../../support/xom.js';
import type { TemporalDomain } from '../../../src/mpm/read/temporalValue.js';

function spread(attributes: string): Element {
  return rootOf(`<mpm xmlns="${MPM_NAMESPACE}"><temporalSpread ${attributes}/></mpm>`)
    .getChildElements()
    .get(0);
}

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
    return rootOf(`<ornamentDef xmlns="${MPM_NAMESPACE}" name="g">${children}</ornamentDef>`);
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
});
