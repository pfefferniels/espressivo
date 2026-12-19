/**
 * The segment lookups and the aggregate pass: their contracts, and the work they do.
 *
 * Work is counted, never timed. A lookup's probes are reads of `startTicks` or of the segment
 * array, counted through a getter or a proxy; the bounds are the complexity each contract states.
 */
import { describe, expect, it } from 'vitest';
import {
  coveringSegmentAt,
  heldSegmentAt,
  lastStartingAtOrBefore,
  type TickSpan,
} from '../../src/comparison/segments.js';
import { readComparisonPair, readScopeMapViews } from '../../src/comparison/document.js';
import type { ComparisonPair } from '../../src/comparison/document.js';
import { readTempoSegments, type TempoCurve } from '../../src/comparison/tempoCurve.js';
import { tempoDistance } from '../../src/comparison/tempoDistance.js';
import { readDynamicsSegments, type DynamicsCurve } from '../../src/comparison/dynamicsCurve.js';
import { dynamicsDistance } from '../../src/comparison/dynamicsDistance.js';
import { offsetAt, readAsynchronySegments } from '../../src/comparison/asynchronyCurve.js';
import { lawAt, readImprecisionSpans } from '../../src/comparison/imprecisionLaws.js';
import {
  defaultThresholds,
  defaultWeights,
  segmentPass,
  type DensityCell,
  type DimensionDensity,
} from '../../src/comparison/aggregate.js';
import type { ComparisonWindow } from '../../src/comparison/window.js';

const N = 1000;
/** `⌈log₂(n + 1)⌉`, the probe bound of a binary search over `n` elements. */
const searchBound = (n: number): number => Math.ceil(Math.log2(n + 1));

/** `[start, end)` segments whose `startTicks` reads are counted. */
function countedSpans(bounds: readonly (readonly [number, number])[]): {
  readonly spans: readonly TickSpan[];
  readonly reads: () => number;
} {
  let reads = 0;
  const spans = bounds.map(([start, end]) => ({
    get startTicks() {
      ++reads;
      return start;
    },
    endTicks: end,
  }));
  return { spans, reads: () => reads };
}

/** `xs` behind a proxy that counts reads of its elements. */
function countedArray<T>(xs: readonly T[]): {
  readonly xs: readonly T[];
  readonly reads: () => number;
} {
  let reads = 0;
  const proxy = new Proxy(xs, {
    get(target, property, receiver) {
      if (typeof property === 'string' && /^\d+$/.test(property)) ++reads;
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
  return { xs: proxy, reads: () => reads };
}

/** `n` contiguous segments of 720 ticks from 0, the last running to `+∞`. */
const contiguous = (n: number): readonly (readonly [number, number])[] =>
  Array.from({ length: n }, (_, index) => [
    index * 720,
    index === n - 1 ? Number.POSITIVE_INFINITY : (index + 1) * 720,
  ]);

/** Every kind of tick a lookup meets: on a start, inside, before, past the end, and NaN. */
const probeTicks = (n: number): readonly number[] => [
  Number.NaN,
  Number.NEGATIVE_INFINITY,
  -1,
  0,
  ...Array.from({ length: 50 }, (_, k) => Math.floor((k * n * 720) / 50) + 17),
  n * 720 - 1,
  n * 720 * 2,
  Number.POSITIVE_INFINITY,
];

describe('the segment lookups: contracts', () => {
  // Co-starting at 10, a gap over [30, 40), and an unbounded tail.
  const segments: readonly TickSpan[] = [
    { startTicks: 0, endTicks: 10 },
    { startTicks: 10, endTicks: 10 },
    { startTicks: 10, endTicks: 30 },
    { startTicks: 40, endTicks: Number.POSITIVE_INFINITY },
  ];
  const [first, , third, fourth] = segments;

  it('lastStartingAtOrBefore answers the last segment starting at or before the tick', () => {
    expect(lastStartingAtOrBefore(segments, 0)).toBe(first);
    expect(lastStartingAtOrBefore(segments, 10)).toBe(third);
    expect(lastStartingAtOrBefore(segments, 35)).toBe(third);
    expect(lastStartingAtOrBefore(segments, Number.POSITIVE_INFINITY)).toBe(fourth);
    expect(lastStartingAtOrBefore(segments, -1)).toBeNull();
    expect(lastStartingAtOrBefore(segments, Number.NaN)).toBeNull();
    expect(lastStartingAtOrBefore([], 0)).toBeNull();
  });

  it('coveringSegmentAt answers the segment containing the tick, half-open', () => {
    expect(coveringSegmentAt(segments, 9)).toBe(first);
    expect(coveringSegmentAt(segments, 10)).toBe(third);
    expect(coveringSegmentAt(segments, 30)).toBeNull();
    expect(coveringSegmentAt(segments, 1e9)).toBe(fourth);
    expect(coveringSegmentAt(segments, Number.POSITIVE_INFINITY)).toBeNull();
    expect(coveringSegmentAt(segments, Number.NaN)).toBeNull();
  });

  it('heldSegmentAt falls back to the last segment wherever nothing contains the tick', () => {
    expect(heldSegmentAt(segments, 9)).toBe(first);
    expect(heldSegmentAt(segments, 10)).toBe(third);
    expect(heldSegmentAt(segments, 30)).toBe(fourth);
    expect(heldSegmentAt(segments, -1)).toBe(fourth);
    expect(heldSegmentAt(segments, Number.NaN)).toBe(fourth);
    expect(heldSegmentAt(segments, Number.POSITIVE_INFINITY)).toBe(fourth);
    expect(heldSegmentAt([], 0)).toBeNull();
  });
});

describe('the segment lookups: work', () => {
  for (const [name, lookup] of [
    ['lastStartingAtOrBefore', lastStartingAtOrBefore],
    ['coveringSegmentAt', coveringSegmentAt],
    ['heldSegmentAt', heldSegmentAt],
  ] as const)
    it(`${name} reads at most ⌈log₂(n + 1)⌉ starts per call`, () => {
      const { spans, reads } = countedSpans(contiguous(N));
      for (const ticks of probeTicks(N)) {
        const before = reads();
        lookup(spans, ticks);
        expect(reads() - before).toBeLessThanOrEqual(searchBound(N));
      }
    });
});

// ---------------------------------------------------------------------------------------------
// The curves the comparison reads, at map size N
// ---------------------------------------------------------------------------------------------

const TICKS_PER_QUARTER = 720;

const docWith = (maps: string): string =>
  '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
  `<global><header/><dated>${maps}</dated></global></performance></mpm>`;

/** `N` instructions one quarter apart: transitions, with a skip every 17th. */
function tempoMap(offset: number): string {
  return Array.from({ length: N }, (_, index) => {
    const date = `${String(index * TICKS_PER_QUARTER)}.0`;
    const bpm = String(60 + ((index * 7 + offset) % 50));
    if (index % 17 === 5) return `<tempo date="${date}" bpm="${bpm}"/>`;
    const to = String(60 + ((index * 11 + offset) % 50));
    return `<tempo date="${date}" bpm="${bpm}" beatLength="0.25" transition.to="${to}" meanTempoAt="0.4"/>`;
  }).join('');
}

function dynamicsMap(offset: number): string {
  return Array.from({ length: N }, (_, index) => {
    const date = `${String(index * TICKS_PER_QUARTER + 360)}.0`;
    if (index % 19 === 7) return `<dynamics date="${date}"/>`;
    const volume = String(40 + ((index * 7 + offset) % 60));
    const to = String(40 + ((index * 13 + offset) % 60));
    return `<dynamics date="${date}" volume="${volume}" transition.to="${to}" curvature="0.3"/>`;
  }).join('');
}

function pairOf(a: string, b: string): ComparisonPair {
  return readComparisonPair({ a: docWith(a), b: docWith(b) });
}

/** One side's global-scope view of `mapName`. */
function viewOf(pair: ComparisonPair, side: 'a' | 'b', mapName: string) {
  const document = pair[side];
  const scope = document.scopes.find((candidate) => candidate.scope === 'global');
  if (scope === undefined) throw new Error('no global scope');
  return {
    view: readScopeMapViews(scope).get(mapName) ?? null,
    scaleFactor: document.scaleFactor,
    environment: scope.environment,
    globalEnvironment: document.performance.global,
  };
}

const windowOf = (quarters: number): ComparisonWindow => ({
  startQuarters: 0,
  endQuarters: quarters,
  rule: 'explicit',
  metricGuarantee: 'unconditional',
});

describe('the distances search each curve once per cell', () => {
  it('tempoDistance reads O(log n) segments per grid cell', () => {
    const pair = pairOf(
      `<tempoMap>${tempoMap(0)}</tempoMap>`,
      `<tempoMap>${tempoMap(3)}</tempoMap>`,
    );
    const curve = (side: 'a' | 'b'): TempoCurve => {
      const { view, scaleFactor, environment, globalEnvironment } = viewOf(pair, side, 'tempoMap');
      return readTempoSegments(view, scaleFactor, environment, globalEnvironment);
    };
    const a = countedArray(curve('a').segments);
    const b = countedArray(curve('b').segments);
    const result = tempoDistance(
      { ...curve('a'), segments: a.xs },
      { ...curve('b'), segments: b.xs },
      windowOf(N),
      TICKS_PER_QUARTER,
    );

    expect(result.cells.length).toBeGreaterThanOrEqual(N);
    const perLookup = searchBound(Math.max(a.xs.length, b.xs.length)) + 2;
    expect(a.reads() + b.reads()).toBeLessThanOrEqual(2 * result.cells.length * perLookup);
  });

  it('dynamicsDistance reads O(log n) segments per grid cell', () => {
    const pair = pairOf(
      `<dynamicsMap>${dynamicsMap(0)}</dynamicsMap>`,
      `<dynamicsMap>${dynamicsMap(5)}</dynamicsMap>`,
    );
    const curve = (side: 'a' | 'b'): DynamicsCurve => {
      const { view, scaleFactor, environment, globalEnvironment } = viewOf(
        pair,
        side,
        'dynamicsMap',
      );
      return readDynamicsSegments(view, scaleFactor, environment, globalEnvironment);
    };
    const a = countedArray(curve('a').segments);
    const b = countedArray(curve('b').segments);
    const result = dynamicsDistance(
      { ...curve('a'), segments: a.xs },
      { ...curve('b'), segments: b.xs },
      windowOf(N),
      TICKS_PER_QUARTER,
    );

    expect(result.cells.length).toBeGreaterThanOrEqual(N);
    const perLookup = searchBound(Math.max(a.xs.length, b.xs.length)) + 2;
    expect(a.reads() + b.reads()).toBeLessThanOrEqual(2 * result.cells.length * perLookup);
  });
});

describe('the step lookups search, not scan', () => {
  it('offsetAt reads O(log n) segments per call', () => {
    const map = Array.from(
      { length: N },
      (_, index) =>
        `<asynchrony date="${String(index * TICKS_PER_QUARTER)}.0" milliseconds.offset="${String(index % 30)}"/>`,
    ).join('');
    const pair = pairOf(`<asynchronyMap>${map}</asynchronyMap>`, '');
    const { view, scaleFactor } = viewOf(pair, 'a', 'asynchronyMap');
    const curve = readAsynchronySegments(view, scaleFactor);
    const segments = countedArray(curve.segments);
    const counted = { ...curve, segments: segments.xs };

    for (const ticks of probeTicks(N)) {
      const before = segments.reads();
      offsetAt(counted, ticks);
      expect(segments.reads() - before).toBeLessThanOrEqual(searchBound(N) + 1);
    }
  });

  it('lawAt reads O(log n) spans per call', () => {
    const map = Array.from(
      { length: N },
      (_, index) =>
        `<distribution.uniform date="${String(index * TICKS_PER_QUARTER)}.0" limit.lower="-10" limit.upper="10"/>`,
    ).join('');
    const pair = pairOf(`<imprecisionMap.timing>${map}</imprecisionMap.timing>`, '');
    const { view, scaleFactor } = viewOf(pair, 'a', 'imprecisionMap.timing');
    const reading = readImprecisionSpans(view, 'imprecisionTiming', scaleFactor);
    const spans = countedArray(reading.spans);
    const counted = { ...reading, spans: spans.xs };

    for (const ticks of probeTicks(N)) {
      const before = spans.reads();
      lawAt(counted, ticks);
      expect(spans.reads() - before).toBeLessThanOrEqual(searchBound(N) + 1);
    }
  });
});

describe('the segment pass', () => {
  /** `n` unit cells of a sampled density that crosses the 1-JND threshold in every cell. */
  function density(n: number): {
    readonly density: DimensionDensity;
    readonly reads: () => number;
  } {
    const cells: DensityCell[] = Array.from({ length: n }, (_, index) => ({
      startQuarters: index,
      endQuarters: index + 1,
      mass: 1,
      densityAt: (quarters: number) => 2 * (quarters - index),
    }));
    const counted = countedArray(cells);
    return {
      density: { dimension: 'tempo', cells: counted.xs, atoms: [], distance: n },
      reads: counted.reads,
    };
  }

  const readsFor = (n: number): number => {
    const { density: tempo, reads } = density(n);
    segmentPass([tempo], defaultWeights(), defaultThresholds(), 0, n);
    return reads();
  };

  it('reads O(n log n) cells over n cells, not O(n²)', () => {
    // n log n doubles to 2.2× here; n² would quadruple.
    expect(readsFor(2 * N) / readsFor(N)).toBeLessThan(2.5);
  });
});
