/**
 * The text view of MPM v3's temporal-value grammar (`parseTemporalText`), pinned against the
 * renderer's own reading of a value.
 *
 * The text view keeps the author's suffix bytes where the renderer's view resolves a domain, so
 * these tests pin that the two views accept the same texts, read the same numbers and resolve a
 * suffix to the same domain. How a `<temporalSpread>` is read, generation and legacy
 * `@time.unit` included, is the record's (`tests/mpm/record/ornament.test.ts`).
 *
 * The one place the two views deliberately disagree is serialization, and it has its own
 * describe: the renderer rebuilds a value's text from its resolved domain (canonicalizing `"44"`
 * into `"44ticks"`), while the expression transform puts the author's own suffix bytes back.
 */
import { describe, expect, it } from 'vitest';
import {
  domainOfSuffix,
  formatTemporalValue,
  parseTemporalText,
  parseTemporalValueLenient,
  parseTemporalValueStrict,
} from '../../../src/mpm/read/temporalValue.js';
import { TEMPORAL_SPREAD_TABLE } from '../../../src/mpm/record/tables.js';

/**
 * Every shape of the grammar and of its neighbourhood, accepted and rejected alike.
 *
 * The rejections carry the weight: the accepted forms would agree under almost any regex, while
 * `"1e3ticks"`, `".5"` and `" 44"` are exactly where a plausible re-implementation drifts from
 * the schematron the renderer enforces.
 */
const GRAMMAR_CORPUS: readonly string[] = [
  // Accepted, suffixed.
  '360ticks',
  '20.5ms',
  '80%',
  '-22.0ms',
  '-100ticks',
  '0ticks',
  '-0.0ticks',
  '0.0%',
  '100%',
  '1234567890123ms',
  // Accepted, suffix-less — what the format's own sample corpus writes.
  '44',
  '-22.0',
  '0',
  '0.0',
  '300.0',
  // Rejected: the spelling of the number.
  '.5ms',
  '1e3ticks',
  '+44ticks',
  'Infinityticks',
  'NaNticks',
  '1.ms',
  '1..0ms',
  '.5',
  '1e3',
  '+44',
  'Infinity',
  'NaN',
  // Rejected: the spelling of the suffix, or its neighbourhood.
  '44 ticks',
  ' 44ticks',
  '44ticks ',
  '44TICKS',
  '44th',
  '44?',
  '44s',
  '80%%',
  '80 %',
  'abc%',
  'ticks',
  '%',
  '',
  '44ticks\n',
];

describe('temporalValue — the grammar, pinned against the real v3 parser', () => {
  it.each(GRAMMAR_CORPUS)('agrees on acceptance and value: %j', (text) => {
    const replica = parseTemporalText(text);
    const real = parseTemporalValueLenient(text);
    expect(replica === null).toBe(real === null);
    if (replica === null || real === null) return;
    // Object.is, not toBe on the number alone: `-0.0ticks` must stay -0 on both sides.
    expect(Object.is(replica.value, real.value)).toBe(true);
  });

  it.each(GRAMMAR_CORPUS)('agrees on which values carry a unit of their own: %j', (text) => {
    const replica = parseTemporalText(text);
    const strict = parseTemporalValueStrict(text);
    expect(replica !== null && replica.suffix !== '').toBe(strict !== null);
  });

  it.each(['360ticks', '20.5ms', '80%', '-22.0ms'])(
    'maps each suffix onto the domain the real parser resolves it to: %j',
    (text) => {
      const { suffix } = parseTemporalText(text)!;
      const real = parseTemporalValueStrict(text)!;
      expect(suffix === '' ? null : domainOfSuffix(suffix)).toBe(real.domain);
    },
  );

  it('keeps the bare number of a percentage, as the real parser does', () => {
    // "80%" is 80, not 0.8: resolving it against a principal note is the renderer's job.
    expect(parseTemporalText('80%')).toEqual({ value: 80, suffix: '%' });
    expect(parseTemporalValueStrict('80%')).toEqual({ value: 80, domain: 'relative' });
  });

  it('accepts the 309-digit overflow both readers accept, and leaves it non-finite', () => {
    const huge = `${'9'.repeat(309)}ticks`;
    expect(parseTemporalText(huge)!.value).toBe(Infinity);
    expect(parseTemporalValueStrict(huge)!.value).toBe(Infinity);
    // The gate is what refuses it; the parser's job is only to agree with the renderer's.
  });
});

/** How the record writes a temporal value: its number's spelling, then the suffix it was read with. */
const encodeTemporal = TEMPORAL_SPREAD_TABLE.attributes.frameOffset.codec.encode;

describe('temporalValue — a written value keeps the author’s unit', () => {
  it.each([
    ['360ticks', 2, '720ticks'],
    ['80%', 1.5, '120%'],
    ['20.5ms', 2, '41ms'],
    ['-22.0ms', 2, '-44ms'],
    ['-22.0ms', 0.5, '-11ms'],
    ['44', 2, '88'],
    ['-22.0', 2, '-44'],
    ['0.0%', 3, '0%'],
  ])('scales %j by %d into %j', (text, factor, expected) => {
    const parsed = parseTemporalText(text)!;
    expect(encodeTemporal({ ...parsed, value: parsed.value * factor })).toBe(expected);
  });

  it('writes a negative-scaled-to-zero offset as an unsigned 0, keeping its unit', () => {
    // `s · x` is -0 for a negative x at s = 0; the transform normalizes the sign, and this is
    // the spelling that reaches the document either way.
    const parsed = parseTemporalText('-22.0ms')!;
    expect(encodeTemporal({ ...parsed, value: parsed.value * 0 })).toBe('0ms');
    expect(encodeTemporal({ ...parsed, value: 0 })).toBe('0ms');
  });

  it('diverges from the renderer’s formatter exactly where the design says it does', () => {
    // Same number, same domain, two jobs: the renderer writes canonical v3, the record writes
    // back the unit it found. A suffix-less value is the whole case.
    expect(encodeTemporal({ value: 88, suffix: '' })).toBe('88');
    expect(formatTemporalValue({ value: 88, domain: 'ticks' })).toBe('88ticks');
    // Where the author did write a suffix the two agree: spelling, not meaning.
    expect(encodeTemporal({ value: 120, suffix: '%' })).toBe('120%');
    expect(formatTemporalValue({ value: 120, domain: 'relative' })).toBe('120%');
  });

  it('round-trips every accepted form of the corpus unchanged at factor 1', () => {
    for (const text of GRAMMAR_CORPUS) {
      const parsed = parseTemporalText(text);
      if (parsed === null) continue;
      // Only the number's spelling may normalize (`-22.0` → `-22`), never the unit's.
      expect(encodeTemporal(parsed)?.replace(/^[-0-9.]+/, '')).toBe(text.replace(/^[-0-9.]+/, ''));
    }
  });
});
