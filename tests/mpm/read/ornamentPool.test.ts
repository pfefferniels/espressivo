/**
 * `readOrnamentNotePool` and `parseOrnamentRepetitions`, the one reading of an `<ornament>`'s
 * pool and repeat count that `OrnamentNote`, `OrnamentationMap` and the comparison share.
 */
import { describe, expect, it } from 'vitest';
import {
  parseOrnamentRepetitions,
  readOrnamentNotePool,
} from '../../../src/mpm/read/ornamentPool.js';
import { parseMpmRoot } from '../../../src/mpm/read/mpmDocument.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';

function ornament(children: string) {
  return parseMpmRoot(`<ornament xmlns="${MPM_NAMESPACE}" date="0.0">${children}</ornament>`);
}

describe('readOrnamentNotePool', () => {
  it('keeps the usable notes in document order, with their pitch, and ignores other children', () => {
    const pool = readOrnamentNotePool(
      ornament(
        '<note xml:id="b" midi.pitch="62"/><foo/><note xml:id="a" interval.diatonic="-1"/>' +
          '<note xml:id="c"/>',
      ),
    );
    expect(pool.map(({ id, pitchSpec }) => ({ id, pitchSpec }))).toEqual([
      { id: 'b', pitchSpec: { kind: 'midi', value: 62 } },
      { id: 'a', pitchSpec: { kind: 'diatonic', value: -1 } },
      { id: 'c', pitchSpec: { kind: 'chromatic', value: 0 } },
    ]);
  });

  it('drops and reports a note with no xml:id or with a pitch that is no number', () => {
    const messages: string[] = [];
    const pool = readOrnamentNotePool(
      ornament(
        '<note midi.pitch="62"/><note xml:id="a" midi.pitch="abc"/>' +
          '<note xml:id="b" midi.pitch="0x10"/><note xml:id="c" midi.pitch="1d"/>',
      ),
      (message) => messages.push(message),
    );
    expect(pool.map(({ id }) => id)).toEqual(['c']);
    expect(messages).toHaveLength(3);
  });

  it('answers an empty pool for an ornament with no children', () => {
    expect(readOrnamentNotePool(ornament(''))).toEqual([]);
  });
});

describe('parseOrnamentRepetitions', () => {
  it.each([
    ['2', 2, 0],
    ['1d', 1, 0],
    [' 2', 2, 0],
    ['-1', -1, 0],
    ['2abc', 0, 1],
    ['0x10', 0, 1],
    ['', 0, 1],
    ['-2', 0, 1],
    ['Infinity', 0, 1],
  ] as const)('reads %j as %d, reporting %d time(s)', (raw, value, reports) => {
    const messages: string[] = [];
    expect(parseOrnamentRepetitions(raw, (message) => messages.push(message))).toBe(value);
    expect(messages).toHaveLength(reports);
  });
});
