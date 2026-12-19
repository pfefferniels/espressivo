/**
 * `readFrame`, the one reader of an ornament frame, shared by the planner and the estimates.
 */
import { describe, expect, it } from 'vitest';
import { amend } from '../../../src/expression/edits.js';
import { readParsed } from '../../../src/mpm/read/attributes.js';
import { readFrame } from '../../../src/mpm/read/frame.js';
import { parseMpmRoot } from '../../../src/mpm/read/mpmDocument.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import type { Element } from '../../../src/xml/XomTypes.js';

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
          { attribute: 'frame.start', value: -20, suffix: '' },
          { attribute: 'frameLength', value: 40, suffix: '' },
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
      value: { format: 'v2', bounds: [{ attribute: 'frameLength', value: 40, suffix: '' }] },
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
          { attribute: 'frame.offset', value: -22, suffix: 'ms' },
          { attribute: 'frameLength', value: 80, suffix: '%' },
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
    });
  });
});
