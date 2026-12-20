/**
 * The clock rules of a v3 ornament frame: which clock a domain is counted on, and whether an
 * offset is used on the clock of its frame's length. The frame a spread is read as is the
 * record's (`performedFrameOf` and `frameOf`, in `tests/mpm/record/ornament.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { frameClockOf, v3OffsetOnFrameClock } from '../../../src/mpm/read/frame.js';
import type { TemporalDomain } from '../../../src/mpm/read/temporalValue.js';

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
