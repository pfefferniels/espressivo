/**
 * The expression facade: MPM ⇒ MPM, exaggerated.
 *
 * A second entry point beside {@link module:api/pipeline}, under the same rules and for a
 * different operation. Where that module converts and renders, this one **edits a document**:
 * text in, text out, nothing performed and nothing extracted. What it adds to the engine
 * in `src/expression/` is exactly what a facade adds anywhere in this package:
 *
 * - **the typed-error boundary** (RULE E2). The engine has no error vocabulary of its own —
 *   `src/expression/**` may import the leaves, the MPM name constants, the MPM record and the
 *   value rules of a few raw readers, and nothing else, so the hierarchy cannot live down there
 *   — and it answers with values: a refusal sentence for an option a caller got wrong, an
 *   `EngineFault` for an invariant the engine broke. Both become typed here, and no function in
 *   this module returns `null`;
 * - **the document boundary** (RULE F2). XML crosses as text and the record stays interior:
 *   `readMpm` reads the text and `writeMpm` writes the edited record through the layout read
 *   with it, which is the text {@link canonicalMpm} returns for an untouched document and
 *   therefore the one P1's identity predicate is asserted on;
 * - **the carve-out, made mechanical.** `options.msm` is read for the report's estimates and
 *   for nothing else. The guarantee is not a promise in a comment: {@link toEngineOptions}
 *   builds the interior's option object field by field, so there is no path by which an MSM
 *   could reach a written byte.
 *
 * Everything returned is plain data (RULE F1) — the report is already plain in the engine, and
 * `-0` is normalized to `+0` at this boundary, as the comparison's is;
 * `tests/api/expression-facade.test.ts` pins the JSON round trip at this level too.
 */
import {
  expressionDocument,
  planExaggeration,
  selectPerformances,
  type ExaggerationPlan,
} from '../expression/applier.js';
import { applyEdits, type EngineFault } from '../expression/edits.js';
import { readMsmFacts, type MsmFacts } from '../mpm/read/msmFacts.js';
import type { MpmRecord } from '../mpm/record/document.js';
import type { PerformanceView } from '../mpm/record/view.js';
import { holdsNewNode } from '../mpm/record/schema.js';
import {
  documentElements,
  readMpm,
  writeMpm,
  type MpmLayout,
  type MpmRead,
} from '../mpm/record/xml.js';
import {
  IDENTITY_FACTOR,
  resolveRun,
  type ExaggerateOptions as EngineOptions,
  type ResolvedRun,
} from '../expression/options.js';
import {
  EXPRESSION_DIMENSIONS,
  type ExaggerationFactors,
  type ExpressionDimension,
} from '../expression/registry.js';
import type { ExaggerationReport } from '../expression/report.js';
import { resolveSelection, type Selection } from '../expression/selection.js';
import { weightedFactors as computeWeightedFactors } from '../expression/weights.js';
import type { ExaggerationWeights } from '../expression/weights.js';
import { andThen, collect, err, filterMap, mapOk, type Result } from '../prelude/index.js';
import { normalizeZeros } from './plainData.js';
import {
  EngineInvariantError,
  InvalidOptionError,
  PerformanceNotFoundError,
  SelectionNotFoundError,
} from './errors.js';
import { readMpmText, readMsmText } from './parse.js';
import {
  accepted,
  allOf,
  orInvalidOption,
  rejected,
  requireOptionBag,
  type Checked,
} from './validate.js';
import type {
  ExaggerateOptions,
  ExaggerateOptionsBase,
  ExaggerateRecordOptions,
  ExaggerationResult,
  RecordExaggerationResult,
  RecordSpotlightResult,
  SpotlightOptions,
  SpotlightResult,
  XmlText,
} from './types.js';

/**
 * The fifteen dimensions, in registry order — the complete set of keys
 * {@link ExaggerateOptions.factors} accepts.
 */
export { EXPRESSION_DIMENSIONS } from '../expression/registry.js';

// ---------------------------------------------------------------------------
// Input parsing.
// ---------------------------------------------------------------------------

/**
 * The canonical form of an MPM: what an untouched document is written as once it has been read
 * into its record — every modelled value in its codec's spelling, after the element's other
 * attributes, and the `xmlns` declarations normalized.
 *
 * It exists because it is the only thing an identity claim can be *tested* against:
 * `exaggerateMpm(mpm, {factors: {}}).mpm === mpm` is false for most MPM whatever the engine
 * does. P1 is contracted against this instead. It says what `mpm` says, value for value.
 *
 * It is a function of the facade, with the facade's checks, because a caller compares it against
 * `exaggerateMpm`'s output on the SAME text, so the two must agree on the failure path as
 * exactly as on the success path.
 *
 * @throws {ParseError} the input is not XML text, is not well-formed, or has a root element
 *   other than `<mpm>` — the same three rejections, with the same messages, as
 *   {@link exaggerateMpm}
 */
export function canonicalMpm(mpm: XmlText): XmlText {
  const { record, layout } = readMpmText('MPM', mpm);
  return writeMpm(record, layout);
}

// ---------------------------------------------------------------------------
// Option validation (RULE E2's InvalidOptionError)
// ---------------------------------------------------------------------------

/**
 * The interior's option object, built field by field.
 *
 * The enumeration is the point: `factors` is a separate parameter of `resolveRun` and `msm`
 * is not an option of the planner at all, so listing the five the engine does take is what
 * makes the carve-out structural rather than documentary. A spread of `options` would pass
 * the MSM into the engine and rely on it to ignore it.
 */
function toEngineOptions(options: ExaggerateOptionsBase): EngineOptions {
  return {
    performance: options.performance,
    scope: options.scope,
    center: options.center,
    velocityRange: options.velocityRange,
    minRubatoWindow: options.minRubatoWindow,
  };
}

/**
 * Validate every option **before the document is parsed**, per and keep what that
 * validation produced.
 *
 * The ordering is a contract, not an accident: a caller who both misspells a dimension and
 * hands over a malformed document is told about the misspelling, because that is the error
 * they can act on and the other one may not even be theirs.
 *
 * The engine's own resolvers are the checkers — there is exactly one definition of "a legal
 * factor record", and it is `options.ts`'s. This returns what they resolved rather than
 * discarding it: {@link resolveRun}'s value goes straight to {@link planExaggeration}, so the
 * engine resolves nothing a second time.
 */
function resolveExaggerateOptions(options: ExaggerateOptionsBase): Result<ResolvedRun, string> {
  // Two bags, so two readability rows before any domain row (RULE E4): `resolveRun` walks
  // `factors` key by key, and `Object.keys` faults rather than reporting.
  return andThen(
    andThen(
      requireOptionBag(options, 'options must be an object carrying at least `factors`'),
      () =>
        allOf(
          mapOk(
            requireOptionBag(
              options.factors,
              'options.factors must be a record of dimension names to numbers; pass {} for the identity',
            ),
            () => undefined,
          ),
          // Spelled exactly as `selectPerformance` spells it, because the two must agree: a
          // caller who narrows one facade by index and the other by the same index gets one
          // answer.
          checkPerformanceIndex(options.performance),
        ),
    ),
    () => resolveRun(options.factors, toEngineOptions(options)),
  );
}

/** A `performance` selector given as an index must be one an array could have. */
function checkPerformanceIndex(selector: string | number | undefined): Checked {
  if (typeof selector !== 'number') return accepted;
  return Number.isInteger(selector) && selector >= 0
    ? accepted
    : rejected(`performance index must be a non-negative integer, got ${String(selector)}`);
}

// ---------------------------------------------------------------------------
// The facade
// ---------------------------------------------------------------------------

/**
 * Exaggerate an MPM's expression: every dimension's deviation from its neutral, scaled.
 *
 * The transform is **pure and deterministic**: the same `(mpm, factors)` always
 * yields the same bytes, no RNG is involved, and the input string is untouched.
 *
 * **Structural invariance.** The returned document has the same skeleton as the input's
 * canonical form: no `@date` is ever written, no element is added or removed, and no attribute
 * is added or removed. Only attribute *values* change. The report says which dimensions were
 * written and how many writes each made, and names every individual site it refused, clamped,
 * skipped or found inert — it does not enumerate the written sites, so this half is a claim
 * about the document's shape, not a site-level diff manifest. It is universal: it holds for
 * every document, every dimension and every factor, including the ones symbolic invariance
 * below carves out.
 *
 * **Symbolic invariance, and its one exception.** Performing the result against the same
 * MSM normally yields the same notes at the same symbolic dates, durations and pitches — and,
 * for the notes the score already had, under the same ids; only milliseconds, velocities and
 * control changes move. Notes that a v3 ornament *generates* match by position and date, never
 * by id: the renderer draws a fresh random `meico_<uuid>` for each of them on every render, so
 * two renders of the *same untransformed* document already disagree on those ids. That holds
 * for every MPM v2 document and for every v3 document whose ornament frames are measured in
 * milliseconds. It does not hold for `ornamentSpread` or `ornamentSpacing` on an MPM v3
 * ornament that generates notes into a tick-resolved frame (a `ticks` suffix, a `%` of the
 * principal, or no suffix at all): the v3 renderer derives those notes' symbolic dates and
 * durations from the frame,
 * so widening or reshaping it necessarily relocates them, and past the cliff it can carve
 * a surviving principal down to a zero-length note. There is no way to both widen the window
 * an ornament's notes occupy and leave those notes where they were; a caller that needs the
 * guarantee holds those two dimensions at 1.
 * `tests/integration/expression-transform.test.ts` pins the boundary in both directions.
 *
 * A factor of 1, or a missing key, is the identity for that dimension and short-circuits it:
 * `factors: {}` and an all-ones record both return {@link canonicalMpm} byte for byte,
 * with `report.totalWrites === 0`.
 *
 * ```ts
 * const { mpm, report } = exaggerateMpm(text, { factors: { tempo: 1.6, dynamics: 1.4 } });
 * if (report.totalWrites === 0) skipSample();          // the exact no-op contract
 * ```
 *
 * @param options `factors` is required; see {@link ExaggerateOptions} for the rest. Omitting
 *   `performance` transforms **all** of them, which is where this diverges from `performMsm`.
 * @throws {InvalidOptionError} an `options` value that is not an object, a `factors` that is
 *   not a record, an unknown dimension key, a non-finite factor, a factor outside its
 *   dimension's admissible domain, an unknown `scope`, an inverted or non-positive
 *   `velocityRange`, a `minRubatoWindow` outside `[2⁻⁵⁰, 1)`, a `center` that is not a
 *   positive finite number, or a `performance` index that is not a non-negative integer
 * @throws {ParseError} the MPM — or the optional MSM — is not XML text, is not well-formed, or
 *   has the wrong root element
 * @throws {PerformanceNotFoundError} `options.performance` names or indexes nothing
 * @throws {EngineInvariantError} the engine broke one of its own invariants, which no document
 *   and no validated option can provoke
 */
export function exaggerateMpm(mpm: XmlText, options: ExaggerateOptions): ExaggerationResult {
  const run = orInvalidOption(resolveExaggerateOptions(options));

  const read = readMpmText('MPM', mpm);
  // `== null`, not `=== undefined`: the interior's `resolveOptions` normalises every one of
  // its five options with `??`, so `null` means "absent" for the rest of this option bag, and
  // the facade's own two guards have to spell absence the same way or one bag would carry two
  // meanings for one value (ARCHITECTURE RULE N5; `eqeqeq` blesses the idiom for null).
  const facts = options.msm == null ? null : readMsmFactsText(options.msm);
  const exaggeration = exaggerated(read, run, facts);
  return {
    mpm: writeMpm(exaggeration.record, exaggeration.read.layout),
    report: exaggeration.report,
  };
}

/**
 * {@link exaggerateMpm} for a caller that holds the record: `mpm` is a record with the layout it
 * is written through, such as `readMpm` returns, nodes the record added since included, and the
 * result is the transformed record with its layout: `mpm.layout`, which the transform leaves valid
 * because it changes attribute values only, or, where the record holds a node it added, the
 * layout of the text it writes, read again so that the node has a ref the engine can address.
 *
 * Precondition: `mpm.record` and `mpm.layout` meet `writeMpm`'s preconditions with a layout.
 * Postcondition: `writeMpm` of the result is `exaggerateMpm` of `writeMpm(mpm.record,
 * mpm.layout)` with the same options, the score given as its text, and the report is the same.
 * The result is not plain data (RULE F2b). O(text + elements × dimensions), without the text.
 *
 * @throws {InvalidOptionError} as {@link exaggerateMpm}
 * @throws {PerformanceNotFoundError} `options.performance` names or indexes nothing
 * @throws {EngineInvariantError} as {@link exaggerateMpm}
 */
export function exaggerateMpmRecord(
  mpm: MpmRead,
  options: ExaggerateRecordOptions,
): RecordExaggerationResult {
  const run = orInvalidOption(resolveExaggerateOptions(options));
  const facts = options.msm == null ? null : readMsmFacts(options.msm);
  const { read, record, report } = exaggerated(mpm, run, facts);
  return { mpm: { record, layout: read.layout }, report };
}

/**
 * The record `read` holds, exaggerated under `run`, and the report, its zeros normalized; `facts`
 * fill in the report's estimates where given.
 */
function exaggerated(
  given: MpmRead,
  run: ResolvedRun,
  facts: MsmFacts | null,
): { readonly read: MpmRead; readonly record: MpmRecord; readonly report: ExaggerationReport } {
  const read = placed(given);
  const performances = requireSelectedPerformances(read.record, run.options.performance);
  const document = expressionDocument(read.record, documentElements(read.record, read.layout));
  const { record, report } = commit(
    read.record,
    planExaggeration(document, performances, run, facts),
  );
  return { read, record, report: normalizeZeros(report) };
}

/**
 * `read` with a ref on every node: as it is where every node has one, and otherwise as the text it
 * writes reads, which gives a node the record added a ref of the new layout, as the text forms
 * read it. The engine addresses every edit and every selected element by ref. O(nodes), and
 * O(text) where a node is new.
 */
function placed(read: MpmRead): MpmRead {
  if (!holdsNewNode(read.record)) return read;
  const again = readMpm(writeMpm(read.record, read.layout));
  if (!again.ok)
    throw new EngineInvariantError(
      `MPM: a record written through its layout does not read back — ${again.error.message}`,
    );
  return again.value;
}

/**
 * The MSM `msm` as the facts the transform describes its edits by, read once into its record.
 * The MPM is read into its record too (`readMpmText`).
 */
function readMsmFactsText(msm: XmlText): MsmFacts {
  return readMsmFacts(readMsmText(msm));
}

/**
 * Apply a plan to the record it was planned over, and hand back the edited record and the
 * report.
 *
 * An engine fault, from the planner or from `applyEdits`' own checks, becomes an
 * {@link EngineInvariantError}; options have already been validated, so nothing here is the
 * caller's fault.
 */
function commit(
  record: MpmRecord,
  planned: Result<ExaggerationPlan, EngineFault>,
): { readonly record: MpmRecord; readonly report: ExaggerationReport } {
  const applied = andThen(planned, (plan) =>
    mapOk(applyEdits(record, plan.edits), (edited) => ({ record: edited, report: plan.report })),
  );
  if (!applied.ok)
    throw new EngineInvariantError(
      `MPM: the exaggeration engine failed an internal invariant — ${applied.error}`,
    );
  return applied.value;
}

/**
 * The performances the selector names, or a {@link PerformanceNotFoundError} when it names
 * none.
 *
 * The planner reads a selector matching nothing as an empty run, which is already the exact
 * "this sample is a no-op" — but a caller who named a performance asked a question, and
 * answering it with an unchanged document would hide a typo behind a valid-looking result.
 * The messages are `selectPerformance`'s, so the two facades read alike. A null selector means
 * all performances, and is never an error.
 */
function requireSelectedPerformances(
  record: MpmRecord,
  selector: string | number | null,
): readonly PerformanceView[] {
  const performances = selectPerformances(record, selector);
  if (selector === null || performances.length > 0) return performances;
  throw new PerformanceNotFoundError(
    typeof selector === 'number'
      ? `MPM: no performance at index ${selector}; the document has ${record.performances.length}`
      : `MPM: no performance named '${selector}'`,
  );
}

// ---------------------------------------------------------------------------
// Spotlight — the prototype's shader, with its defects designed out.
// ---------------------------------------------------------------------------

/**
 * Bring a selection of instructions forward by damping everything else.
 *
 * This is `Shader.bringOut` generalized. It is **not** a second transform:
 * once the selected elements' types are mapped onto dimensions, spotlight is
 * {@link exaggerateMpm} with a derived factor vector — the spared dimensions at 1, every other
 * dimension at `attenuation` — run in `gesture` scope. Everything the engine guarantees
 * therefore holds here unchanged, structural invariance included.
 *
 * **Why `gesture` and not `global`.** Under `global` scope a factor below 1 pulls every level
 * *toward the performance-wide center*, so quiet background material is re-levelled **louder**
 * — the exact inverse of damping it (a `p` at 48 in a {48, 48, 97} map renders at 59.3 under
 * attenuation 0.1). `gesture` holds each transition pair's geometric mean fixed and shrinks the
 * log-ratio between its endpoints, which is what "damp the gesture, leave the level" means. The
 * price is that on a **piecewise-constant** map — the shape mpmify and inference produce — the
 * two level dimensions have nothing to shrink and are reported `inert` rather than silently
 * claimed as transformed.
 *
 * **The selection is all-or-nothing.** Any id that resolves to nothing, or to an element type
 * governing no dimension, aborts the run with a {@link SelectionNotFoundError} naming every
 * offender. With `performance` given, ids are resolved only inside the selected performance:
 * an id naming an element the run never reads cannot decide which dimensions it spares. `ids: []` is the way to say "no selection": it returns {@link canonicalMpm} with
 * `report.totalWrites === 0` and an all-ones `report.appliedFactors`, because an empty spare
 * set means the identity and never total suppression.
 *
 * ```ts
 * const { mpm, spared } = spotlightMpm(text, { ids: ['t2', 'dyn4'], attenuation: 0.25 });
 * // spared === ['tempo', 'tempoShape', 'dynamics', 'dynamicsShape']
 * ```
 *
 * @param options `ids` and `attenuation` are both required; see {@link SpotlightOptions}
 * @throws {InvalidOptionError} `ids` is not an array of strings, `attenuation` is missing,
 *   non-finite, `<= 0` or `> 1`, or `performance` is not a name or a non-negative integer
 * @throws {ParseError} the MPM is not XML text, is not well-formed, or has the wrong root
 * @throws {PerformanceNotFoundError} `options.performance` names or indexes nothing; checked
 *   before the selection, which is resolved inside the selected performance
 * @throws {SelectionNotFoundError} an id resolves to nothing in the searched performances, or to
 *   an unmappable element type
 * @throws {EngineInvariantError} the engine broke one of its own invariants
 */
export function spotlightMpm(mpm: XmlText, options: SpotlightOptions): SpotlightResult {
  const attenuation = orInvalidOption(checkSpotlightOptions(options));
  const read = readMpmText('MPM', mpm);
  const { record, layout, ...rest } = spotlit(read, options, attenuation);
  return { mpm: writeMpm(record, layout), ...rest };
}

/**
 * {@link spotlightMpm} for a caller that holds the record, as {@link exaggerateMpmRecord} is for
 * {@link exaggerateMpm}: `mpm` is a record with its layout, and the result holds the spotlit
 * record with its layout, as {@link exaggerateMpmRecord} returns it.
 *
 * Precondition: `mpm.record` and `mpm.layout` meet `writeMpm`'s preconditions with a layout.
 * Postcondition: `writeMpm` of the result is `spotlightMpm` of `writeMpm(mpm.record,
 * mpm.layout)` with the same options, and the report, `spared` and `resolvedIds` are the same.
 * The result is not plain data (RULE F2b). O(text + elements × dimensions), without the text.
 *
 * @throws {InvalidOptionError} as {@link spotlightMpm}
 * @throws {PerformanceNotFoundError} `options.performance` names or indexes nothing
 * @throws {SelectionNotFoundError} as {@link spotlightMpm}
 * @throws {EngineInvariantError} as {@link spotlightMpm}
 */
export function spotlightMpmRecord(mpm: MpmRead, options: SpotlightOptions): RecordSpotlightResult {
  const attenuation = orInvalidOption(checkSpotlightOptions(options));
  const { record, layout, ...rest } = spotlit(mpm, options, attenuation);
  return { mpm: { record, layout }, ...rest };
}

/**
 * The record `read` holds with everything `options.ids` does not select damped by
 * `attenuation`, the report, its zeros normalized, and what the selection resolved to.
 */
function spotlit(
  given: MpmRead,
  options: SpotlightOptions,
  attenuation: number,
): Omit<SpotlightResult, 'mpm'> & { readonly record: MpmRecord; readonly layout: MpmLayout } {
  const read = placed(given);
  const selector = options.performance ?? null;
  const performances = requireSelectedPerformances(read.record, selector);
  const elements = documentElements(read.record, read.layout);
  const selection = resolveSelection(
    elements,
    options.ids,
    selector === null
      ? null
      : filterMap(performances, (performance) => performance.performance.ref),
  );
  requireResolvedSelection(selection);

  // Cannot refuse — `spotlightFactors` builds a full record out of 1 and an attenuation the
  // guard above has already put in (0,1], and `gesture` is one of the two scopes — but the
  // resolution is the engine's and the answer is a `Result`, so it is unwrapped like any other
  // rather than asserted away.
  const run = orInvalidOption(
    resolveRun(spotlightFactors(selection.spared, attenuation), {
      performance: options.performance,
      scope: 'gesture',
    }),
  );
  const { record, report } = commit(
    read.record,
    planExaggeration(expressionDocument(read.record, elements), performances, run, null),
  );

  return {
    record,
    layout: read.layout,
    report: normalizeZeros(report),
    spared: selection.spared,
    // Copied out of the interior's own array — a facade output is freshly created, never a
    // view onto interior state. The entries are already plain data; the arrays are not.
    resolvedIds: selection.resolved.map((entry) => ({
      id: entry.id,
      element: entry.element,
      dimensions: [...entry.dimensions],
    })),
  };
}

/**
 * the factor vector: the spared dimensions at 1, everything else at `attenuation`.
 *
 * The empty-spare-set branch is the one that matters. An empty selection derives an empty
 * spared set, and the arithmetic answer — attenuate all fifteen — is the prototype's worst
 * defect: a `bringOut` of nothing returned a flattened performance and called it a spotlight.
 * the design makes it the identity instead, so "I have selected nothing" and "I have selected
 * everything" both leave the document alone.
 *
 * The spared dimensions are written out as an explicit 1 rather than omitted. Both are the
 * identity, but the explicit form is what makes `report.dimensions[d].requestedFactor`
 * read `1` instead of `null` — the run did ask for the identity there, and a caller comparing
 * two spotlights should be able to see which dimensions were spared from the report alone.
 */
function spotlightFactors(
  spared: readonly ExpressionDimension[],
  attenuation: number,
): ExaggerationFactors {
  const factors: Partial<Record<ExpressionDimension, number>> = {};
  const isSpared = new Set(spared);
  for (const dimension of EXPRESSION_DIMENSIONS)
    factors[dimension] =
      spared.length === 0 || isSpared.has(dimension) ? IDENTITY_FACTOR : attenuation;
  return factors;
}

/**
 * the pre-parse validation for spotlight, returning the attenuation it accepted.
 *
 * `ids` is read as `unknown` because being a list of strings is its readability row: the
 * selection is walked element by element and matched against the document's ids, so a
 * non-string element resolves nothing and would be reported as a missing id rather than as
 * the wrong shape. `attenuation` needs no such row — `Number.isFinite` is total.
 */
function checkSpotlightOptions(options: SpotlightOptions): Result<number, string> {
  return andThen(
    requireOptionBag(options, 'options must be an object carrying `ids` and `attenuation`'),
    () => {
      const ids: unknown = options.ids;
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))
        return err('options.ids must be an array of xml:id strings; pass [] for no selection');

      const attenuation = options.attenuation;
      if (!Number.isFinite(attenuation))
        return err(
          `options.attenuation is required and must be a finite number in (0,1], got ${String(attenuation)}`,
        );
      if (attenuation <= 0 || attenuation > 1)
        return err(
          `options.attenuation must lie in (0,1] — 1 is the identity, and 0 would collapse every ` +
            `transition pair onto its own geomean and delete the gesture — got ${attenuation}`,
        );

      return mapOk(checkPerformanceIndex(options.performance), () => attenuation);
    },
  );
}

/**
 * every offender at once, or no run at all.
 *
 * The message is the whole report, one line per offender with its kind, because the alternative
 * to naming them all is a caller fixing a stale selection one id per exception.
 */
function requireResolvedSelection(selection: Selection): void {
  // `collect` and not `traverse`: `collect` is the accumulating applicative, and this is the one place
  // in the facade where every offender at once is the contract rather than a nicety.
  const checked = collect(selection.offenders, (offender) =>
    err(`  - ${offender.kind}: ${offender.detail}`),
  );
  if (checked.ok) return;
  throw new SelectionNotFoundError(
    `MPM: ${checked.error.length} of the ${
      checked.error.length + selection.resolved.length
    } selected ids could not be spotlit, so nothing was transformed:\n${checked.error.join('\n')}`,
  );
}

// ---------------------------------------------------------------------------
// Weights — one scalar, fifteen factors.
// ---------------------------------------------------------------------------

/**
 * The lerp: expand one scalar into a factor record, `sᵈ = 1 + wᵈ·(s − 1)`.
 *
 * This is the prototype's `Exaggerate.applyWeights`, which is how a single "how exaggerated?"
 * control becomes a per-dimension vector: a weight of 1 passes the scalar through, 0 pins its
 * dimension to the identity, and anything between damps it. `s = 1` is the identity record for
 * **any** weights, so the neutral position of a slider is neutral whatever preset is loaded.
 *
 * Every dimension appears in the result, so what comes back is exactly what the run applied.
 * See {@link PROTOTYPE_WEIGHTS} for the prototype's tuned vector and `docs/expression.md` for
 * the ranges
 * to sample `s` from.
 *
 * ```ts
 * exaggerateMpm(mpm, { factors: weightedFactors(1.6, PROTOTYPE_WEIGHTS) });
 * ```
 *
 * A weight above 1 can drive a factor below 0 (`weightedFactors(0.3, {ornamentSpread: 1.5})` is
 * −0.05), which for the dimensions whose scale spaces run over a half-line is outside the
 * admissible domain. That is rejected by {@link exaggerateMpm}, not here, so the error names
 * the dimension in the same words whichever way the record was built.
 *
 * @param s the single scalar; 1 is the identity
 * @param weights how much of `s` each dimension takes; a missing key passes it through
 * @throws {InvalidOptionError} `s` or a weight is not finite, or `weights` holds a key that is
 *   not one of `EXPRESSION_DIMENSIONS`
 */
export function weightedFactors(s: number, weights: ExaggerationWeights): ExaggerationFactors {
  // `computeWeightedFactors` is total arithmetic whose only failures are programmer errors at
  // a leaf with no pipeline around it, so it throws rather than returning a `Result` that a
  // dozen call sites would unwrap without being able to recover. This is its typed-error
  // boundary (RULE E2).
  try {
    return computeWeightedFactors(s, weights);
  } catch (cause) {
    throw new InvalidOptionError(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/**
 * The mpm-renderer prototype's tuned weight profile, preserved as data.
 *
 * A heuristic, not a recommendation: the numbers are one person's taste, nothing in DESIGN
 * derives them, and no test here validates them musically. They ship because the prototype
 * applied them to every render invisibly, and a documented constant is the difference between a
 * reproducible baseline and a lost one. The default is no weighting.
 *
 * See the constant's own documentation for the correspondence onto the fifteen
 * dimensions, including the two the prototype fused and the five it could not express.
 */
export { PROTOTYPE_WEIGHTS } from '../expression/weights.js';
