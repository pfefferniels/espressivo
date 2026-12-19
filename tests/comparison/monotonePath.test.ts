/**
 * The least-cost monotone path, against its contract: Wagner–Fischer over a caller's moves.
 */
import { describe, expect, it } from 'vitest';
import { leastCostMonotonePath, type AlignmentMove } from '../../src/comparison/monotonePath.js';

const SUBSTITUTE = 0;
const PLAIN: readonly AlignmentMove[] = [
  { a: 1, b: 1 },
  { a: 1, b: 0 },
  { a: 0, b: 1 },
];

/** The least offered cost, the earliest move on a tie. */
const cheapest = (costs: readonly (number | undefined)[]): number => {
  let chosen = -1;
  let best = Number.POSITIVE_INFINITY;
  for (const [move, cost] of costs.entries())
    if (cost !== undefined && cost < best) {
      best = cost;
      chosen = move;
    }
  return chosen;
};

/** Levenshtein distance by the path, with its steps. */
function levenshtein(x: string, y: string) {
  return leastCostMonotonePath(
    x.length,
    y.length,
    PLAIN,
    (source, i, j, move) => source + (move === SUBSTITUTE && x[i - 1] === y[j - 1] ? 0 : 1),
    cheapest,
  );
}

describe('leastCostMonotonePath', () => {
  it('is the edit distance under unit costs', () => {
    expect(levenshtein('kitten', 'sitting').cost).toBe(3);
    expect(levenshtein('flaw', 'lawn').cost).toBe(2);
    expect(levenshtein('', 'abc').cost).toBe(3);
  });

  it('is the empty path at cost 0 between two empty sequences', () => {
    expect(levenshtein('', '')).toEqual({ cost: 0, steps: [] });
  });

  it('runs from (0, 0) to (n, m), each step ending where its move takes it', () => {
    const path = levenshtein('kitten', 'sitting');
    let [i, j] = [0, 0];
    for (const step of path.steps) {
      const move = PLAIN[step.move];
      if (move === undefined) throw new Error('no such move');
      [i, j] = [i + move.a, j + move.b];
      expect([step.i, step.j]).toEqual([i, j]);
    }
    expect([i, j]).toEqual([6, 7]);
  });

  it('offers a move only where its source lies in the grid, and extends each once', () => {
    const offered: string[] = [];
    leastCostMonotonePath(
      1,
      2,
      PLAIN,
      (source, i, j, move) => {
        offered.push(`${String(i)}${String(j)}:${String(move)}`);
        return source + 1;
      },
      (costs, i, j) => {
        if (i === 0) expect(costs.slice(0, 2)).toEqual([undefined, undefined]);
        if (j === 0) expect([costs[0], costs[2]]).toEqual([undefined, undefined]);
        return cheapest(costs);
      },
    );
    expect(offered).toEqual([
      '01:2',
      '02:2',
      '10:1',
      '11:0',
      '11:1',
      '11:2',
      '12:0',
      '12:1',
      '12:2',
    ]);
  });

  it('costs +Infinity and cuts the path where choose takes no move', () => {
    const path = leastCostMonotonePath(
      2,
      2,
      PLAIN,
      (source) => source + 1,
      (costs, i, j) => (i === 1 && j === 1 ? -1 : cheapest(costs)),
    );
    // (2, 2) is still reached around (1, 1): substitute is never the only way.
    expect(path.cost).toBe(3);
    const blocked = leastCostMonotonePath(
      1,
      1,
      PLAIN,
      (source) => source + 1,
      () => -1,
    );
    expect(blocked).toEqual({ cost: Number.POSITIVE_INFINITY, steps: [] });
  });

  it('follows choose on a tie, not the cheaper-looking default', () => {
    // Every move costs 1; a choose that prefers the last offered move deletes, then inserts.
    const path = leastCostMonotonePath(
      1,
      1,
      PLAIN,
      (source) => source + 1,
      (costs) => costs.findLastIndex((cost) => cost !== undefined),
    );
    expect(path.steps.map((step) => step.move)).toEqual([1, 2]);
    expect(path.cost).toBe(2);
  });
});
