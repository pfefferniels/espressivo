/**
 * The corpus reads each item once per scale factor, whatever the number of pairs (RULE T3:
 * the reads are counted, never timed).
 *
 * Two readers are counted. `orderedEntries` is the navigation every map view is built by, so
 * its count is the number of map views the run built; `readTempoSegments` is called once per
 * scope reading (`reading.ts`'s `readScope`), so its count is the number of scope readings. The
 * expected counts are computed here from the documents alone — the distinct map elements each
 * item's performance resolves, its evaluable scopes, and the factors `lcm(ppq_i, ppq_j)/ppq_i`
 * its partners place it at — so neither side of an assertion comes from the code under test.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { compareMpmCorpus } from '../../src/api/comparison.js';
import type { XmlText } from '../../src/api/types.js';
import { prepareDocument, type PreparedDocument } from '../../src/comparison/document.js';
import { evaluableScopes } from '../../src/comparison/reading.js';
import { readTempoSegments } from '../../src/comparison/tempoCurve.js';
import { orderedEntries } from '../../src/mpm/read/datedView.js';
import { parseMpmRoot } from '../../src/mpm/read/mpmDocument.js';
import { readPerformances } from '../../src/mpm/read/mpmTree.js';

vi.mock('../../src/comparison/tempoCurve.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/comparison/tempoCurve.js')>();
  return { ...actual, readTempoSegments: vi.fn(actual.readTempoSegments) };
});
vi.mock('../../src/mpm/read/datedView.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/mpm/read/datedView.js')>();
  return { ...actual, orderedEntries: vi.fn(actual.orderedEntries) };
});

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name: string) => readFileSync(join(FIXTURES, `${name}.mpm`), 'utf-8') as XmlText;

/** `text` with every `@pulsesPerQuarter` rewritten to `ppq`, which also rescales nothing else. */
const atPpq = (text: string, ppq: number) =>
  text.replace(/pulsesPerQuarter="\d+"/g, `pulsesPerQuarter="${String(ppq)}"`) as XmlText;

interface Item {
  readonly mpm: XmlText;
  readonly performance: string | number;
  readonly label: string;
}

/** What the corpus prepares for `item`, prepared here independently. */
const preparedOf = (item: Item): PreparedDocument =>
  prepareDocument(readPerformances(parseMpmRoot(item.mpm)), item.performance, 'a');

/** The number of distinct map elements `document`'s scopes resolve — one view each. */
const viewCountOf = (document: PreparedDocument): number =>
  new Set(document.scopes.flatMap((scope) => [...scope.maps.values()])).size;

const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));

/** `{ lcm(p, q) / p : q ∈ grids }` — the factors a document on `p` is placed at. */
const factorsOf = (p: number, grids: readonly number[]): ReadonlySet<number> =>
  new Set(grids.map((q) => q / gcd(p, q)));

/** The counts a run over `items` makes, with every counter reset first. */
function countReads(items: readonly Item[]): { readonly views: number; readonly scopes: number } {
  vi.mocked(orderedEntries).mockClear();
  vi.mocked(readTempoSegments).mockClear();
  compareMpmCorpus({ items, window: { start: 0, end: 8 } });
  return {
    views: vi.mocked(orderedEntries).mock.calls.length,
    scopes: vi.mocked(readTempoSegments).mock.calls.length,
  };
}

/** The counts reading each item once per placement factor predicts for `items`. */
function expectedReads(items: readonly Item[]): {
  readonly views: number;
  readonly scopes: number;
} {
  const prepared = items.map(preparedOf);
  const grids = [...new Set(prepared.map((document) => document.ppq.value))];
  return {
    views: prepared.reduce((total, document) => total + viewCountOf(document), 0),
    scopes: prepared.reduce(
      (total, document) =>
        total + factorsOf(document.ppq.value, grids).size * evaluableScopes(document).length,
      0,
    ),
  };
}

const TELEMANN = fixture('telemann-grave');
const ALBERT = fixture('albert-du-mein-einzig-licht');
const VULPIUS = fixture('vulpius-die-helle-sonn');
const BACH = fixture('bach-bwv1007-minuet2');

describe('a corpus reads each item once per scale factor', () => {
  beforeEach(() => {
    vi.mocked(orderedEntries).mockClear();
    vi.mocked(readTempoSegments).mockClear();
  });

  it('reads every item of a one-grid corpus exactly once, for ten pairs', () => {
    const items: readonly Item[] = [
      { mpm: TELEMANN, performance: 'Baroque', label: 'T-Baroque' },
      { mpm: TELEMANN, performance: 'Fast', label: 'T-Fast' },
      { mpm: TELEMANN, performance: 'Romantic', label: 'T-Romantic' },
      { mpm: ALBERT, performance: 0, label: 'A-0' },
      { mpm: ALBERT, performance: 1, label: 'A-1' },
    ];
    const expected = expectedReads(items);
    // One factor per item on one grid: the scope count is the evaluable scopes, summed.
    expect(expected.scopes).toBe(
      items.map(preparedOf).reduce((total, doc) => total + evaluableScopes(doc).length, 0),
    );
    expect(countReads(items)).toEqual(expected);
  });

  it('reads an item once more per further factor a mixed-grid partner places it at', () => {
    const items: readonly Item[] = [
      { mpm: TELEMANN, performance: 'Baroque', label: 'T@720' },
      { mpm: VULPIUS, performance: 'Baroque', label: 'V@480' },
      { mpm: BACH, performance: 0, label: 'B@480' },
      { mpm: atPpq(ALBERT, 960), performance: 0, label: 'A@960' },
    ];
    const expected = expectedReads(items);
    // 720 meets 480 and 960 at factors 2 and 4, 480 meets 720 and 960 at 3 and 2, 960 meets
    // 720 at 3 and 480 at 1: the self factor 1 plus those.
    expect(
      [720, 480, 960].map((p) => [...factorsOf(p, [720, 480, 960])].sort((x, y) => x - y)),
    ).toEqual([
      [1, 2, 4],
      [1, 2, 3],
      [1, 3],
    ]);
    expect(countReads(items)).toEqual(expected);
  });

  it('does not read an item again when it is the medoid of a scape', () => {
    const items: readonly Item[] = [
      { mpm: TELEMANN, performance: 'Baroque', label: 'T-Baroque' },
      { mpm: TELEMANN, performance: 'Fast', label: 'T-Fast' },
      { mpm: TELEMANN, performance: 'Romantic', label: 'T-Romantic' },
    ];
    const expected = expectedReads(items);
    vi.mocked(orderedEntries).mockClear();
    vi.mocked(readTempoSegments).mockClear();
    compareMpmCorpus({ items, window: { start: 0, end: 8 }, scape: { bins: 4 } });
    expect({
      views: vi.mocked(orderedEntries).mock.calls.length,
      scopes: vi.mocked(readTempoSegments).mock.calls.length,
    }).toEqual(expected);
  });
});
