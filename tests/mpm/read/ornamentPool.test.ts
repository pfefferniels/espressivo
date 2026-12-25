/**
 * `parseOrnamentRepetitions`, the rule a `@repetitions` text is read by. The pool an ornament
 * holds is the record's (`poolOf`, in `tests/mpm/record/ornament.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { parseOrnamentRepetitions } from '../../../src/mpm/read/ornamentPool.js';

describe('parseOrnamentRepetitions', () => {
  it.each([
    ['2', 2, 0],
    ['1.0', 1, 0],
    ['1d', 0, 1],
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
