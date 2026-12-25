/**
 * The library's error hierarchy.
 *
 * `MeicoError` is the single root ARCHITECTURE.md RULE E2 specifies for the public facade;
 * it lives here rather than in `src/api/errors.ts` because `MissingNodeError` is thrown from
 * `src/xml/tree.ts` (RULE N2a) and a layer-1 module may not import from layer 6 (RULE M1).
 * `src/api/errors.ts` re-exports these two rather than redeclaring them: a second
 * `MeicoError` would give the facade a root that `instanceof` cannot see from the interior.
 *
 * Nothing on the conversion path throws any of these for a document it can go on with: the
 * interior skips what it cannot use and reports it (RULE E1).
 */

/** Base class for every error this library raises deliberately. */
export class MeicoError extends Error {}

/**
 * Thrown by the `require*` accessors in {@link module:xml/tree} when the node they were
 * asked for is absent. The non-throwing siblings (`firstChildElement`, `attribute`,
 * `parentElement`) return `null` instead and are the right choice wherever absence is a
 * possible outcome rather than a broken invariant.
 */
export class MissingNodeError extends MeicoError {}

/**
 * A numeric argument lies outside the range its callee can serve — the library's analogue of
 * the built-in `RangeError`. It extends {@link MeicoError} rather than `RangeError` so that
 * `instanceof MeicoError` keeps catching everything the library raises deliberately.
 *
 * Thrown by {@link RandomNumberProvider}'s index guards for a `NaN`, infinite or absurdly
 * large index; the guard tests finiteness rather than only screening for the loud failures
 * because `-Infinity` was the silently wrong one, quietly returning the first value in the
 * series (PARITY.md, "Fixed bugs", P4).
 */
export class OutOfRangeError extends MeicoError {}
