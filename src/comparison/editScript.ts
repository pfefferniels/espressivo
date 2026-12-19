/**
 * the edit path: the sequential-pricing DP, written once over a declared interface.
 *
 * Nothing in this file knows what a tempo instruction is. A caller supplies two date-ordered
 * instruction sequences and two functions — `represent`, which maps a STATE (a whole instruction
 * list) to the dimension's density representation `Φ`, and `norm`, which is the weighted `L¹`
 * integral `‖·‖₁` the semantic level already uses — and gets back the argmin over monotone
 * alignments together with the script's two totals.
 *
 * ## Pricing is SEQUENTIAL, and the DP cell is what makes that affordable
 *
 *     scriptCost = Σ_i ‖Φ(M_i) − Φ(M_{i−1})‖₁     M_0 = A, M_n = B
 *
 * The state at DP cell `(i, j)` is determined by the cell:
 *
 *     S(i, j) = b[0..j) ++ a[i..n)
 *
 * — the prefix already converted to B's, the suffix still A's — so `S(0,0) = A`, `S(n,m) = B`, and
 * each move steps from one such state to another. Every transition price is therefore a function
 * of the cell and the move alone, which keeps a state-dependent cost inside an ordinary `O(nm)`
 * recurrence. `Φ` is memoized per cell: `(n+1)(m+1)` representations and `~3nm` norms.
 *
 * Two theorems follow from the telescoping form and the `L¹` triangle inequality, both pinned
 * rather than asserted: `scriptCost ≥ ‖Φ(B) − Φ(A)‖₁ = d_curve`, and therefore
 * `reworking = scriptCost − d_curve ≥ 0`. Pricing each op against the ORIGINAL A has neither —
 * the counterexample, a legal no-op restatement whose deletion is free against A and real
 * once the substitution has landed, makes `reworking` NEGATIVE by a factor of two.
 *
 * ## Two orders, two totals
 *
 * The DP walks its path in ALIGNMENT order; the script is delivered in APPLICATION (date) order,
 * because a reader following along in the score walks it that way. Those are not the same order —
 * a delete at bar 40 can precede an insert at bar 3 along the DP path — and a sequential price
 * depends on the order, so the two totals are two numbers:
 *
 * - `scriptCost` is the DP's own path total, the quantity the recurrence minimized;
 * - `replayedDelta` is what the SAME op set costs applied in the delivered date order.
 *
 * Both telescope from A to B, so both are `≥ d_curve`; neither dominates the other in general,
 * and each op's reported `cost` is its REPLAY cost, so `Σ ops.cost = replayedDelta` exactly.
 * The replay is also the verification the design asks for: the state after the last op must BE `B`,
 * which is checked as `norm(Φ(final), Φ(B)) === 0` — an exact zero, since the final state is
 * `b`'s own records in `b`'s own order.
 *
 * ## Determinism
 *
 * Ties at a DP cell resolve `substitute > delete > insert`, applied while the table is filled,
 * so the traceback merely follows a backpointer. That precedence is deterministic but NOT
 * transposition-covariant — transposing the inputs maps "delete `a_i`" to "insert `a_i`", so at
 * a tied cell each direction takes its own delete branch and the two are not mirrors. The
 * remedy is not a cleverer precedence but computing the script ONCE in a canonical orientation
 * and inverting it ({@link invertSteps}); the precedence keeps its determinism role and
 * mirroring becomes true by construction.
 */

import { filterMap, zipWith } from '../prelude/index.js';

import { elementAt, numberAt } from '../prelude/seq.js';
import { leastCostMonotonePath, type AlignmentMove } from './monotonePath.js';

/** What the DP needs of an instruction: where it sits. Everything else belongs to the caller. */
export interface EditableInstruction {
  /** The instruction's date in COMMON ticks — both sides already on one grid. */
  readonly dateTicks: number;
}

/**
 * A dimension's `Φ` and `‖·‖₁`, supplied by the caller.
 *
 * `represent` must be a pure function of the state's CONTENT: the DP memoizes it per cell and the
 * replay calls it again on states the fill already saw, so a representation depending on call
 * order would make `scriptCost` and `replayedDelta` incomparable.
 *
 * `norm` must be a metric on representations — non-negative, symmetric, triangle inequality —
 * since that is what makes `scriptCost ≥ d` a theorem. Every shipped instance is one of the own
 * `d_k` integrals, which the metric suites already pin.
 */
export interface EditPricing<I extends EditableInstruction, S> {
  readonly represent: (state: readonly I[]) => S;
  /**
   * `‖x − y‖₁`, with the two STATES beside their representations.
   *
   * The states are passed only so a caller may localize an EXACT computation: two states of one
   * transition differ by a single instruction, so the curves are identical outside a bounded
   * interval, and a caller that can establish that interval structurally may integrate over it
   * instead of over the window. `norm` remains one metric on representations either way — the
   * states are evidence, never a second argument the answer depends on.
   */
  readonly norm: (x: S, y: S, previous: readonly I[], next: readonly I[]) => number;
}

export type EditMove = 'substitute' | 'delete' | 'insert' | 'fragment' | 'consolidate';

/**
 * How many instructions a `fragment` or `consolidate` may span [convention].
 *
 * The DP gains `O(nm·k)` transitions for a span bound of `k`, so this is a cost knob as well as a
 * semantic one. Four covers the case the design names — "consolidating five steps into one transition"
 * is four steps plus the survivor — and a longer run is expressible as a move followed by plain
 * ops, at a price the DP compares against.
 */
export const MAX_MOVE_SPAN = 4;

/**
 * How far below the primitive a move must land before it counts as cheaper [convention].
 *
 * Relative, and for the same reason {@link embedding}'s `TIE_EPSILON` is: `Math.pow` is
 * approximated to the implementation's taste, so the rubato warp moves by an ulp between V8
 * versions and a move that wins by that much wins on noise. It bought nothing to begin with —
 * `telemann-grave` part 0's rubatoMap paid the identical 187.72740008694802 with the
 * consolidate and without it — so the band removes a move rather than repricing one.
 *
 * `1e-9` is `embedding`'s figure, far above double rounding on these magnitudes and far below
 * the smallest saving any fixture here shows.
 */
const MOVE_MARGIN = 1e-9;

/** One step of the script, before a dimension dresses it as a reported `EditOp`. */
export interface EditStep<I extends EditableInstruction> {
  readonly move: EditMove;
  /** The FIRST A-side instruction the move consumes; null where it consumes none. */
  readonly a: I | null;
  /** The FIRST B-side instruction the move produces; null where it produces none. */
  readonly b: I | null;
  /**
   * Every instruction the move consumes on each side, in sequence order. A plain op has at most
   * one of each; a `consolidate` has several `aItems` and one `bItems`, a `fragment` the reverse.
   * The counts travel because they are not derivable from the dates.
   */
  readonly aItems: readonly I[];
  readonly bItems: readonly I[];
  /** Position of {@link a} in the A sequence, or null where the move consumes none. */
  readonly indexA: number | null;
  readonly indexB: number | null;
  /** The SEQUENTIAL price in the delivered (date) order, in JND·quarters. */
  readonly cost: number;
  /** `cost === 0` by pricing: the state performs the same function before and after. */
  readonly free: boolean;
  /** Position in the delivered order. */
  readonly applicationIndex: number;
  /** Position in cost-descending order. */
  readonly costRank: number;
}

export interface EditScriptResult<I extends EditableInstruction> {
  /** Delivered in application (date) order, each carrying both orders. */
  readonly steps: readonly EditStep<I>[];
  /** The DP's own path total — the quantity the recurrence minimized. */
  readonly scriptCost: number;
  /** The same op set applied in the delivered order; `Σ steps.cost` exactly. */
  readonly replayedDelta: number;
  /** `‖Φ(B) − Φ(A)‖₁`: the lower bound both totals are theorems about. */
  readonly directDistance: number;
  /** Indices into {@link steps}, cost-descending — U3's "what matters most". */
  readonly topByCost: readonly number[];
  readonly opCounts: EditOpCounts;
  /**
   * `norm(Φ(state after the last op), Φ(B))`, which the verification requires to be 0. Exposed
   * rather than asserted, so a future move kind that failed to reach B is visible.
   */
  readonly replayResidual: number;
}

export interface EditOpCounts {
  readonly insert: number;
  readonly delete: number;
  readonly substitute: number;
  readonly fragment: number;
  readonly consolidate: number;
  readonly free: number;
}

export interface EditScriptSearch {
  /**
   * Whether `fragment` and `consolidate` are in the move set (the `moves`).
   *
   * A move is emitted only where treating a group as ONE edit is strictly cheaper than any
   * sequence of plain ops, so the op kind is a statement about the PRICE — these instructions are
   * best read as one gesture — and not a claim about what the author did.
   *
   * By the `L¹` triangle inequality a move is never dearer than the plain decomposition it
   * replaces, so enabling them can only lower `scriptCost`: the script moves TOWARD the lower
   * bound as its vocabulary grows, and `reworking` shrinks with it.
   */
  readonly moves?: boolean;
}

// ---------------------------------------------------------------------------
// The delivered order
// ---------------------------------------------------------------------------

/**
 * The date key an op is delivered and replayed at: `dateA ?? dateB`.
 *
 * A substitution between instructions at different dates is keyed on the A side, which is the
 * side the edit starts from — the script transforms A, so where the reader stands in the score
 * is A's date until the op has been applied.
 */
function dateKeyOf<I extends EditableInstruction>(step: {
  readonly a: I | null;
  readonly b: I | null;
}): number {
  return step.a?.dateTicks ?? step.b?.dateTicks ?? 0;
}

/** Move order for the delivery tie-break: the traceback precedence, spelled as a rank. */
const MOVE_RANK: Readonly<Record<EditMove, number>> = {
  substitute: 0,
  delete: 1,
  insert: 2,
  fragment: 3,
  consolidate: 4,
};

/** Everything the delivery order reads; both the traced steps and the inverted ones have it. */
interface DeliverableStep<I extends EditableInstruction> {
  readonly move: EditMove;
  readonly a: I | null;
  readonly b: I | null;
  readonly aItems: readonly I[];
  readonly bItems: readonly I[];
  readonly indexA: number | null;
  readonly indexB: number | null;
}

/**
 * A TOTAL order on the ops of one script, so the delivery order is a function of the inputs.
 *
 * Date first (the application order), then the tie-breaks reduced to what is available
 * inside one (part, map) script: the move rank, then the source indices. Two ops of one script
 * cannot tie on all of these — a move consumes at least one indexed instruction and no two moves
 * consume the same one — so the order is total by construction rather than by an argument that
 * the earlier keys separate everything.
 */
function compareDelivery<I extends EditableInstruction>(
  x: DeliverableStep<I>,
  y: DeliverableStep<I>,
): number {
  const dateDelta = dateKeyOf(x) - dateKeyOf(y);
  if (dateDelta !== 0) return dateDelta;
  const rankDelta = MOVE_RANK[x.move] - MOVE_RANK[y.move];
  if (rankDelta !== 0) return rankDelta;
  const aDelta = (x.indexA ?? -1) - (y.indexA ?? -1);
  if (aDelta !== 0) return aDelta;
  return (x.indexB ?? -1) - (y.indexB ?? -1);
}

// ---------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------

/**
 * `S(i, j) = b[0..j) ++ a[i..n)`, in the order a curve reader would see it.
 *
 * Sorted by date, with a surviving A instruction placed BEFORE a co-dated B one and ties inside
 * one side keeping that side's own order. The side preference is renderer-derived:
 * `datedView.orderedEntries` reproduces `GenericMap.parseData`'s backwards insertion scan, which
 * finds the last position whose date is `<=` the new one, so an element added to a map lands
 * AFTER the children already sitting at its date. A state is A's map with some of B's
 * instructions added to it, so B's sit after A's survivors — and since a co-dated predecessor
 * governs a zero-width span, that decides which of the two performs.
 *
 * It matters wherever both sides coexist at one date, which the DP fill reaches and so does the
 * replay: the delivered order puts `delete` before `insert` at a shared date, so A's
 * instruction is gone before B's arrives — but only for one instruction per side. With two at a
 * date the DP substitutes one and DELETES the other, and the survivor is still there when the
 * insertion lands. Measured over 4000 random pairs, 668 come out with a different `replayedDelta`
 * under the reversed rule; `editScript.test.ts` pins the smallest of them, and `stateFromFlags`
 * below carries the same comparator for the same reason.
 *
 * At `(n, m)` no A instruction survives, so the final state is `b`'s own records in `b`'s own
 * order and `Φ(S(n,m))` is `Φ(B)` bit for bit — which makes the replay residual an exact 0.
 *
 * Exported so the ordering rule can be pinned directly: through the DP it is observable only
 * statistically, since reversing the side preference moves some scripts on a random family and
 * none on any single hand-built pair.
 */
export function editStateAt<I extends EditableInstruction>(
  a: readonly I[],
  b: readonly I[],
  i: number,
  j: number,
): readonly I[] {
  const tagged: TaggedInstruction<I>[] = [
    ...b.slice(0, j).map((instruction, index) => ({ instruction, side: B_SIDE, index })),
    // `a`'s survivors keep their ORIGINAL indices, so the slice's own offsets are shifted back.
    ...a.slice(i).map((instruction, offset) => ({ instruction, side: A_SIDE, index: i + offset })),
  ];
  return tagged.sort(inStateOrder).map((entry) => entry.instruction);
}

/** An instruction with the two keys the state order needs beyond its date. */
interface TaggedInstruction<I> {
  readonly instruction: I;
  readonly side: typeof A_SIDE | typeof B_SIDE;
  readonly index: number;
}

/** The side keys, named: B before A at an equal date, which is the ordering rule above. */
const B_SIDE = 1 as const;
const A_SIDE = 0 as const;

/** What an out-of-range read into one of the two instruction lists is called (`indexing.ts`). */
const A_SEQUENCE = 'the A instruction sequence';
const B_SEQUENCE = 'the B instruction sequence';

/**
 * The state order, shared by {@link editStateAt} and {@link stateFromFlags}.
 *
 * The two have to agree on which side wins an equal date ({@link editStateAt}'s doc says why),
 * and one comparator is what keeps that from being falsifiable in one place and not the other.
 */
function inStateOrder<I extends EditableInstruction>(
  x: TaggedInstruction<I>,
  y: TaggedInstruction<I>,
): number {
  const dateDelta = x.instruction.dateTicks - y.instruction.dateTicks;
  if (dateDelta !== 0) return dateDelta;
  if (x.side !== y.side) return x.side - y.side;
  return x.index - y.index;
}

/**
 * The state after applying a SUBSET of the script — the replay's own state model.
 *
 * A step is identified by the instructions it consumes, so the state after a subset is
 * A minus every deleted-or-substituted-away instruction, plus every inserted-or-substituted-in
 * one. That is well defined for ANY subset, which is what lets the replay walk the ops in a
 * different order from the one the DP found them in.
 */
function stateFromFlags<I extends EditableInstruction>(
  a: readonly I[],
  b: readonly I[],
  removedA: readonly boolean[],
  addedB: readonly boolean[],
): readonly I[] {
  const tagged: TaggedInstruction<I>[] = [
    ...filterMap(a, (instruction, index) =>
      removedA[index] ? null : { instruction, side: A_SIDE, index },
    ),
    ...filterMap(b, (instruction, index) =>
      addedB[index] ? { instruction, side: B_SIDE, index } : null,
    ),
  ];
  // The same comparator {@link editStateAt} sorts with, for the reason its doc gives.
  return tagged.sort(inStateOrder).map((entry) => entry.instruction);
}

// ---------------------------------------------------------------------------
// The DP
// ---------------------------------------------------------------------------

/** The plain moves, as indices into the move set {@link movesOf} builds. */
const SUBSTITUTE = 0;
const DELETE = 1;
const INSERT = 2;

/** The move set: the three plain ops, then `fragment` for each span, then `consolidate`. */
function movesOf(moves: boolean): readonly AlignmentMove[] {
  const plain = [
    { a: 1, b: 1 },
    { a: 1, b: 0 },
    { a: 0, b: 1 },
  ];
  if (!moves) return plain;
  const spans = Array.from({ length: MAX_MOVE_SPAN - 1 }, (_, index) => index + 2);
  return [...plain, ...spans.map((k) => ({ a: 1, b: k })), ...spans.map((k) => ({ a: k, b: 1 }))];
}

/** What a move of {@link movesOf}'s set is called in the script. */
function moveKindOf(move: number, consumed: number, produced: number): EditMove {
  if (move === SUBSTITUTE) return 'substitute';
  if (move === DELETE) return 'delete';
  if (move === INSERT) return 'insert';
  return produced > consumed ? 'fragment' : 'consolidate';
}

/**
 * The minimal-cost monotone edit script from `a` to `b` under sequential pricing.
 *
 * `a` and `b` must already be date-ordered on a COMMON tick grid, which is what
 * `document.ts`'s ordered view plus the pair's ppq normalization produce.
 */
export function editScript<I extends EditableInstruction, S>(
  a: readonly I[],
  b: readonly I[],
  pricing: EditPricing<I, S>,
  search: EditScriptSearch = {},
): EditScriptResult<I> {
  const n = a.length;
  const m = b.length;
  const width = m + 1;

  // Φ per cell, computed once: the fill reads each from three transitions and the replay reads
  // two again, so this is the difference between (n+1)(m+1) representations and six per cell.
  const representations: (S | undefined)[] = new Array<S | undefined>((n + 1) * width);
  const phi = (i: number, j: number): S => {
    const slot = i * width + j;
    const cached = representations[slot];
    if (cached !== undefined) return cached;
    const built = pricing.represent(editStateAt(a, b, i, j));
    representations[slot] = built;
    return built;
  };

  // The recurrence extends every move into a cell before it moves on to the next cell, so holding
  // the last cell's state builds it once per cell rather than once per move, in O(n + m) space
  // where a per-cell memo like `phi`'s would take O(nm(n + m)). Any other order is still correct,
  // only slower.
  let heldSlot = -1;
  let heldState: readonly I[] = [];
  const stateOfCell = (i: number, j: number): readonly I[] => {
    const slot = i * width + j;
    if (slot !== heldSlot) {
      heldState = editStateAt(a, b, i, j);
      heldSlot = slot;
    }
    return heldState;
  };

  const moveSet = movesOf(search.moves === true);
  const extend = (source: number, i: number, j: number, move: number): number => {
    const { a: consumed, b: produced } = elementAt(moveSet, move, 'the edit move set');
    return (
      source +
      pricing.norm(
        phi(i - consumed, j - produced),
        phi(i, j),
        editStateAt(a, b, i - consumed, j - produced),
        stateOfCell(i, j),
      )
    );
  };

  // the precedence: a tie keeps the earlier candidate, so the order of the move set IS the
  // rule. `fragment` and `consolidate` rank below the plain ops and must clear
  // {@link MOVE_MARGIN} to win, which makes the op kind a statement about the price rather than
  // about the last ulp of it.
  const choose = (costs: readonly (number | undefined)[]): number => {
    let best = Number.POSITIVE_INFINITY;
    let chosen = -1;
    costs.forEach((candidate, move) => {
      if (candidate === undefined) return;
      const wins =
        move === SUBSTITUTE
          ? true
          : move <= INSERT
            ? candidate < best
            : candidate < best - MOVE_MARGIN * Math.abs(best);
      if (wins) {
        best = candidate;
        chosen = move;
      }
    });
    return chosen;
  };

  const path = leastCostMonotonePath(n, m, moveSet, extend, choose);

  // Delivery order next, then the replay that prices what is delivered.
  const traced = path.steps.map(({ move, i, j }): DeliverableStep<I> => {
    const { a: consumed, b: produced } = elementAt(moveSet, move, 'the edit move set');
    return {
      move: moveKindOf(move, consumed, produced),
      a: consumed === 0 ? null : elementAt(a, i - consumed, A_SEQUENCE),
      b: produced === 0 ? null : elementAt(b, j - produced, B_SEQUENCE),
      aItems: a.slice(i - consumed, i),
      bItems: b.slice(j - produced, j),
      indexA: consumed === 0 ? null : i - consumed,
      indexB: produced === 0 ? null : j - produced,
    };
  });

  const ordered = traced.toSorted(compareDelivery);

  const removedA = new Array<boolean>(n).fill(false);
  const addedB = new Array<boolean>(m).fill(false);
  let instructions = stateFromFlags(a, b, removedA, addedB);
  let state = pricing.represent(instructions);
  const replayCosts: number[] = [];
  let replayed = 0;
  for (const step of ordered) {
    // A step consumes a contiguous run of `a` and produces a contiguous run of `b`, so marking
    // one is a range fill. `stateFromFlags` only ever reads `removedA[index]` for
    // `index < a.length`, so the write past the end that `fill` clamps away is dead anyway.
    const fromA = step.indexA ?? 0;
    const fromB = step.indexB ?? 0;
    removedA.fill(true, fromA, fromA + step.aItems.length);
    addedB.fill(true, fromB, fromB + step.bItems.length);
    const nextInstructions = stateFromFlags(a, b, removedA, addedB);
    const next = pricing.represent(nextInstructions);
    const price = pricing.norm(state, next, instructions, nextInstructions);
    replayCosts.push(price);
    replayed += price;
    state = next;
    instructions = nextInstructions;
  }

  const replayResidual = pricing.norm(state, phi(n, m), instructions, editStateAt(a, b, n, m));

  // Cost rank: descending, ties by the delivered order, so the ranking is a permutation of the
  // delivery indices and never depends on the sort's own stability.
  const ranking = rankByCostDescending(replayCosts);
  const ranks = invertPermutation(ranking);

  // `replayCosts` is pushed once per delivered step and `ranks` is its inverse permutation, so
  // all three sequences are indexed by the same delivery position and can be zipped.
  const steps = zipWith(ordered, replayCosts, (step, price, index): EditStep<I> => ({
    move: step.move,
    aItems: step.aItems,
    bItems: step.bItems,
    a: step.a,
    b: step.b,
    indexA: step.indexA,
    indexB: step.indexB,
    cost: price,
    free: price === 0,
    applicationIndex: index,
    costRank: numberAt(ranks, index, 'the cost ranking'),
  }));

  return {
    steps,
    scriptCost: path.cost,
    replayedDelta: replayed,
    directDistance: pricing.norm(
      phi(0, 0),
      phi(n, m),
      editStateAt(a, b, 0, 0),
      editStateAt(a, b, n, m),
    ),
    topByCost: ranking,
    opCounts: countOps(steps),
    replayResidual,
  };
}

function countOps<I extends EditableInstruction>(steps: readonly EditStep<I>[]): EditOpCounts {
  return {
    insert: steps.filter((step) => step.move === 'insert').length,
    delete: steps.filter((step) => step.move === 'delete').length,
    substitute: steps.filter((step) => step.move === 'substitute').length,
    fragment: steps.filter((step) => step.move === 'fragment').length,
    consolidate: steps.filter((step) => step.move === 'consolidate').length,
    free: steps.filter((step) => step.free).length,
  };
}

// ---------------------------------------------------------------------------
// The mirror
// ---------------------------------------------------------------------------

/**
 * The script for the other direction, by inversion rather than by a second DP run.
 *
 * `insert ↔ delete`, `a ↔ b`, `indexA ↔ indexB`; `substitute` is its own inverse. The costs are
 * unchanged, which is the point: `‖Φ(M_i) − Φ(M_{i−1})‖₁` is symmetric, so a caller who inverts
 * gets bit-identical numbers instead of a second traceback's arbitrary choice among ties.
 *
 * The delivered order is recomputed, because the date key is `dateA ?? dateB` and the two sides
 * have swapped: an insert delivered at its B date becomes a delete at that same date, now read
 * off the A slot.
 */
export function invertSteps<I extends EditableInstruction>(
  steps: readonly EditStep<I>[],
): readonly EditStep<I>[] {
  const inverse: Readonly<Record<EditMove, EditMove>> = {
    insert: 'delete',
    delete: 'insert',
    substitute: 'substitute',
    // One became several, read the other way round, is several became one.
    fragment: 'consolidate',
    consolidate: 'fragment',
  };
  const flipped: (DeliverableStep<I> & { readonly cost: number; readonly free: boolean })[] =
    steps.map((step) => ({
      move: inverse[step.move],
      a: step.b,
      b: step.a,
      aItems: step.bItems,
      bItems: step.aItems,
      indexA: step.indexB,
      indexB: step.indexA,
      cost: step.cost,
      free: step.free,
    }));

  const ordered = flipped.toSorted(compareDelivery);
  const ranks = invertPermutation(rankByCostDescending(ordered.map((step) => step.cost)));

  return ordered.map((step, index) => ({
    ...step,
    applicationIndex: index,
    costRank: numberAt(ranks, index, 'the cost ranking'),
  }));
}

/**
 * The delivery indices in cost-descending order, ties by delivery index.
 *
 * Shared by the forward path and {@link invertSteps} so the two cannot disagree about what
 * `costRank` means — the same argument {@link inStateOrder} makes for the state order.
 */
function rankByCostDescending(costs: readonly number[]): readonly number[] {
  return costs
    .map((cost, index) => ({ cost, index }))
    .sort((x, y) => y.cost - x.cost || x.index - y.index)
    .map((entry) => entry.index);
}

/** `ranks[i]` is where `i` appears in `ranking` — the inverse of a permutation of `0 … n−1`. */
function invertPermutation(ranking: readonly number[]): readonly number[] {
  const ranks = new Array<number>(ranking.length).fill(0);
  for (const [rank, index] of ranking.entries()) ranks[index] = rank;
  return ranks;
}
