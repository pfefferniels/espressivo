/**
 * The facade's error types (ARCHITECTURE.md RULE E2).
 *
 * The interior (L0–L5) keeps Java's logs-and-returns-null behaviour bug-for-bug (RULE E1);
 * the facade is where that turns into something a caller can branch on. Every function in
 * {@link module:api/pipeline} converts an interior `null`-meaning-failure into one of these
 * and never returns `null` itself.
 *
 * `MeicoError` and `MissingNodeError` are re-exported, not redeclared: `MissingNodeError` is
 * thrown from `src/xml/tree.ts` (RULE N2a) and a layer-1 module may not import from layer 6,
 * so both live in `src/xml/errors.ts`. Declaring a second `MeicoError` here would give the
 * facade a root that `instanceof` cannot see from the interior.
 */
export { MeicoError, MissingNodeError } from '../xml/errors.js';

import { MeicoError } from '../xml/errors.js';

/**
 * The input is not well-formed XML, its root element is not the expected one, or an
 * attribute the MSM schema requires to be numeric does not parse as a number.
 */
export class ParseError extends MeicoError {}

/**
 * The document parsed, but there is nothing to work with: an MEI with no convertible
 * movement, an MSM that carries no performance attributes (RULE E3), or a render that
 * produced no MIDI.
 */
export class EmptyDocumentError extends MeicoError {}

/** The requested performance — by name or by index — is not in the MPM. */
export class PerformanceNotFoundError extends MeicoError {}

/**
 * An option value is outside its domain: `ppq <= 0`, a non-finite `seed`, a
 * `movementSampleMaxStep` that is not positive, an unknown exaggeration dimension, an
 * exaggeration factor outside its dimension's admissible domain, or a `PerformOptions` field
 * passed where nothing is performed.
 */
export class InvalidOptionError extends MeicoError {}

/**
 * A `spotlight` selection could not be turned into a set of spared dimensions: at least one
 * `xml:id` names nothing in the document, or names an element type that governs no
 * exaggeration dimension.
 *
 * The message lists every offender with its kind, `unresolved` or `unmappable`, and the run
 * does not happen. Reporting only the first would make fixing a stale
 * selection an iteration; running on the ids that did resolve would silently attenuate
 * dimensions the caller meant to spare.
 *
 * It is a caller error rather than a document condition: an id the caller holds no longer
 * points where they think it does. `spotlightMpm(mpm, { ids: [], … })` is the way to ask for
 * no selection, and it returns the canonical document rather than raising this.
 */
export class SelectionNotFoundError extends MeicoError {}

/**
 * The expression engine broke one of its own invariants — a guard that should have held did
 * not, so the run was abandoned rather than allowed to write a document nobody intends.
 *
 * No document and no validated option can provoke it, at any factor: raising it means the
 * engine has a defect. The engine checks its plan before writing — every rubato window it
 * planned is still ordered (`lateStart < earlyEnd`), and every edit addresses one existing
 * attribute other than `@date`, at most once — and a violation abandons the run with the
 * document unwritten. `ExaggerateOptions.minRubatoWindow` is validated against the smallest
 * window the rubato guard can honour, which is what keeps the first check unreachable.
 *
 * The engine reports a broken invariant as a value — `src/expression/**` has no typed-error
 * vocabulary of its own, because the hierarchy lives here — and this is where it becomes
 * catchable.
 */
export class EngineInvariantError extends MeicoError {}

/**
 * The comparison engine broke one of its own invariants — the attribution table failed to close,
 * a scope had no global environment, a dimension returned something the aggregation cannot use.
 *
 * Distinct from {@link EngineInvariantError} rather than a reuse of it, because that class
 * documents itself as one no document can provoke and under comparison a pathological pair
 * can. Both engines can also run inside one expression, where a caught
 * error has to say which of them broke without anyone parsing a message.
 */
export class ComparisonEngineError extends MeicoError {}
