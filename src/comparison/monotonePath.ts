/**
 * The least-cost monotone path through an alignment grid: the Wagner–Fischer recurrence, over a
 * caller's move set, costs and tie rule.
 *
 * Cell `(i, j)` stands for the first `i` items of one sequence aligned with the first `j` of the
 * other. A move consumes a fixed number of items from each side, so every path from `(0, 0)` to
 * `(n, m)` is a monotone alignment, and the least cost of a cell is a function of the least costs
 * of the cells its moves come from.
 */
import { elementAt, numberAt } from '../prelude/seq.js';

/** A move: it consumes `a` items of the first sequence and `b` of the second, `a + b > 0`. */
export interface AlignmentMove {
  readonly a: number;
  readonly b: number;
}

/** One move of a path, by its index in the move set, and the cell it ends at. */
export interface PathStep {
  readonly move: number;
  readonly i: number;
  readonly j: number;
}

/** What {@link leastCostMonotonePath} chose: the cost at `(n, m)` and the moves that reach it. */
export interface MonotonePath {
  /** The chosen path's cost at `(n, m)`: +Infinity where `choose` took no move there. */
  readonly cost: number;
  /**
   * The chosen moves from `(0, 0)` to `(n, m)`. Where `choose` took no move at some cell on the
   * way back, the path is cut there and holds only the steps after it.
   */
  readonly steps: readonly PathStep[];
}

/**
 * The path from `(0, 0)` to `(n, m)` that `choose` selects cell by cell.
 *
 * Cells are filled in row-major order. At each cell but `(0, 0)`, whose cost is 0, `extend` is
 * called once for every move whose source cell lies in the grid, in `moves` order, with the
 * source's cost; it returns the cost of arriving by that move. `choose` then receives those
 * costs, `undefined` for a move whose source lies outside the grid, and returns the index of the
 * move taken, or -1 for none; the cell's cost is the taken move's, or `+Infinity` for none.
 * `costs` is valid only during the call. Precondition: at most 127 moves.
 *
 * Complexity: one call to `choose` and at most `|moves|` calls to `extend` per cell, and O(nm)
 * space.
 */
export function leastCostMonotonePath(
  n: number,
  m: number,
  moves: readonly AlignmentMove[],
  extend: (sourceCost: number, i: number, j: number, move: number) => number,
  choose: (costs: readonly (number | undefined)[], i: number, j: number) => number,
): MonotonePath {
  const width = m + 1;
  const cost = new Float64Array((n + 1) * width);
  const taken = new Int8Array((n + 1) * width).fill(-1);
  const costAt = (i: number, j: number): number =>
    numberAt(cost, i * width + j, 'the alignment cost table');
  const costs: (number | undefined)[] = new Array<number | undefined>(moves.length);

  for (let i = 0; i <= n; ++i)
    for (let j = 0; j <= m; ++j) {
      if (i === 0 && j === 0) continue;
      for (const [index, move] of moves.entries()) {
        const fits = i >= move.a && j >= move.b;
        costs[index] = fits ? extend(costAt(i - move.a, j - move.b), i, j, index) : undefined;
      }
      const choice = choose(costs, i, j);
      cost[i * width + j] = choice < 0 ? Number.POSITIVE_INFINITY : chosenCost(costs, choice);
      taken[i * width + j] = choice;
    }

  const steps: PathStep[] = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const choice = numberAt(taken, i * width + j, 'the alignment backpointer table');
    if (choice < 0) break;
    steps.push({ move: choice, i, j });
    const move = elementAt(moves, choice, 'the alignment move set');
    i -= move.a;
    j -= move.b;
  }
  return { cost: costAt(n, m), steps: steps.reverse() };
}

/** The cost of the move `choose` took; a move that does not fit is a broken `choose`. */
function chosenCost(costs: readonly (number | undefined)[], choice: number): number {
  const value = costs[choice];
  if (value === undefined)
    throw new Error(`choose took move ${String(choice)}, which does not fit`);
  return value;
}
