/**
 * The pair reader: two MPM texts in, one normalized plain-data view of both out.
 *
 * The whole boundary between "a document" and "a comparison": nothing above it re-reads XML,
 * nothing in it evaluates a curve. It produces the substrate a comparison assumes exists — a
 * common tick grid, matched scopes, resolved maps, ordered instruction views, a window with its
 * two stamps, and the comparability evidence.
 *
 * It works in two stages. {@link prepareDocument} reads one document's selected performance:
 * its tick grid, its scopes with their map views, its last date and instruction count — every
 * fact that does not depend on the other document. {@link pairDocuments} joins two prepared
 * documents on a common grid. A corpus prepares each item once and pairs the prepared values;
 * {@link readComparisonPair} does both stages for one pair.
 *
 * ## Reading discipline
 *
 * A document is read into its record (`mpm/record`'s `readMpm`), which repairs nothing, where
 * meico's `Mpm` rewrites the document in its own constructor: `rubatoDef` gains
 * `intensity`/`lateStart`/`earlyEnd` and has present values respelled,
 * `accentuationPatternDef` gains `length="4"` and has its children reordered,
 * `GenericMap.parseData` ends in an unconditional `sortXml()`, and
 * `Dated.addMap`/`Header.addStyleType` delete duplicates. The design forbids mutating an input, and a
 * reader that provoked those edits could not honestly report what the document says.
 *
 * Navigation and ordering are `mpm/record/view`'s: `performancesOf` reproduces
 * `Header`/`Dated`'s descendant-axis, last-one-wins discovery without repairing anything, and
 * `orderedEntriesOf` reproduces `GenericMap.parseData`'s insertion loop including its
 * NaN-to-front behaviour, with the positional `<style>` scope the renderer actually uses rather
 * than the public date-based lookup.
 *
 * ## What this layer does not do
 *
 * No curve evaluation, no densities, no registry. Span-end rules are exported as data
 * (`spanEnds.ts`) for the evaluators to apply; `⊥` markers are produced and carried but never
 * priced; levels are resolved to the renderer's number and tagged, but no `T` is applied.
 */
import { head, isNonEmpty } from '../prelude/index.js';
import { elementAt } from '../prelude/seq.js';
import { readMpm, type MpmRead } from '../mpm/record/xml.js';
import { performancesOf, type PerformanceView } from '../mpm/record/view.js';
import {
  PerformanceSelectionAmbiguousError,
  PerformanceSelectionNotFoundError,
  PerformanceSelectorInvalidError,
  type ComparisonDocumentRole,
} from './errors.js';
import {
  normalizePpq,
  readPpq,
  toCommonTicks,
  toQuarters,
  type PpqNormalization,
  type PpqReading,
} from './ppq.js';
import { matchScopes, readScopes, type ComparisonScope, type ScopePairing } from './parts.js';
import { computeWindow, type ComparisonWindow } from './window.js';

/** A performance selector: an index, a `@name`, or nothing. */
export type PerformanceSelector = string | number;

/**
 * One document's selected performance, read once: everything a comparison takes from it that
 * does not depend on the document it is compared with.
 */
export interface PreparedDocument {
  /** The selected `<performance>`, as `performancesOf` sees it. */
  readonly performance: PerformanceView;
  readonly ppq: PpqReading;
  /** Global scope first, then every `<part>` in document order, each with its map views. */
  readonly scopes: readonly ComparisonScope[];
  /** Last dated instruction, in the document's own ticks. 0 for a document with no dated one. */
  readonly lastDateTicks: number;
  /** Every dated entry across every resolved map of every scope — the comparability count. */
  readonly instructionCount: number;
}

/** One side of the pair: a prepared document placed on the pair's common grid. */
export interface ComparisonDocument extends PreparedDocument {
  readonly role: ComparisonDocumentRole;
  /** Multiply a date in this document's own ticks by this to reach the common grid. */
  readonly scaleFactor: number;
  /** Last dated instruction, in quarters on the common grid. */
  readonly lastDateQuarters: number;
}

/** The evidence that the two documents plausibly encode the same piece. */
export interface Comparability {
  readonly lastDateA: number;
  readonly lastDateB: number;
  /** `min/max` of the two last dates, in `[0, 1]`; 1 when both are 0. */
  readonly lengthRatio: number;
  readonly ppqA: number;
  readonly ppqB: number;
  readonly partCountA: number;
  readonly partCountB: number;
  readonly partNumbersMatched: boolean;
  readonly instructionCountA: number;
  readonly instructionCountB: number;
}

/** Everything W2c needs, and nothing it has to re-derive. */
export interface ComparisonPair {
  readonly a: ComparisonDocument;
  readonly b: ComparisonDocument;
  readonly ppq: PpqNormalization;
  readonly window: ComparisonWindow;
  /** Global row first, then parts by `@number`, then unnumbered — a total order. */
  readonly scopes: readonly ScopePairing[];
  readonly comparability: Comparability;
}

/**
 * A document, as text or as the record and layout the caller already read.
 *
 * The facade reads `a`, then `b`, then the MSM so that the FIRST failure reported is the
 * earliest one and each carries its document's role — a text this layer read itself
 * could only report "one of them". Passing the read document through rather than the text is
 * what keeps that from costing a second parse of a 300 KB document.
 */
export type MpmSource = string | MpmRead;

export interface ReadComparisonPairOptions {
  readonly a: MpmSource;
  /** Omit to compare two performances inside `a`. */
  readonly b?: MpmSource;
  readonly performanceA?: PerformanceSelector;
  readonly performanceB?: PerformanceSelector;
  /** The MSM score end in quarters, when an MSM was supplied and could answer. */
  readonly msmEndQuarters?: number | null;
  /** `options.window`, already validated by the facade. */
  readonly window?: { readonly start: number; readonly end: number } | null;
  /** The corpus-shared end, when this pair is one cell of a corpus matrix. */
  readonly corpusEndQuarters?: number | null;
}

/**
 * Pick one `<performance>`, with the three failure modes kept distinct.
 *
 * A single-performance document needs no selector; two or more without one is ambiguous and
 * throws, which is the strictness the design keeps when it otherwise relaxes `b`.
 */
function selectPerformance(
  performances: readonly PerformanceView[],
  selector: PerformanceSelector | undefined,
  role: ComparisonDocumentRole,
): PerformanceView {
  const candidates = performances.map((performance) => performance.name);

  if (!isNonEmpty(performances))
    throw new PerformanceSelectionNotFoundError(role, selector ?? null, candidates);

  if (selector === undefined) {
    if (performances.length > 1) throw new PerformanceSelectionAmbiguousError(role, candidates);
    return head(performances);
  }

  if (typeof selector === 'number') {
    if (!Number.isInteger(selector) || selector < 0)
      throw new PerformanceSelectorInvalidError(role, selector);
    // Bounds tested here because "performance 7 of a document with 3" is a DOMAIN error carrying
    // the candidates, not `elementAt`'s internal `RangeError`.
    if (selector >= performances.length)
      throw new PerformanceSelectionNotFoundError(role, selector, candidates);
    return elementAt(performances, selector, 'the document performance list');
  }

  const found = performances.find((performance) => performance.name === selector);
  if (found === undefined) throw new PerformanceSelectionNotFoundError(role, selector, candidates);
  return found;
}

/**
 * The last dated instruction of a performance, in its own ticks, and the total entry count.
 *
 * Unparseable dates are `NaN` in the view and are skipped here rather than propagated: they
 * are already positioned at the front of the map by the renderer's own insertion loop, so
 * they cannot be the last date, and letting one `NaN` reach `Math.max` would poison the
 * pair-derived window for both documents.
 *
 * Counted over each scope's **resolved** maps, so a global map inherited by three parts is
 * counted once per part — which is the right unit, because that is how many times it is
 * performed, and the design evaluates every dimension per part.
 */
function summarize(scopes: readonly ComparisonScope[]): {
  lastDateTicks: number;
  instructionCount: number;
} {
  let lastDateTicks = 0;
  let instructionCount = 0;
  for (const scope of scopes) {
    if (scope.scope === 'part' && !scope.renderable) continue;
    for (const view of scope.views.values()) {
      for (const entry of view.entries) {
        instructionCount += 1;
        if (Number.isFinite(entry.date) && entry.date > lastDateTicks) lastDateTicks = entry.date;
      }
    }
  }
  return { lastDateTicks, instructionCount };
}

/**
 * Read the performance `selector` picks from `performances` (a document's `performancesOf`):
 * its tick grid, its scopes with the view of every map they resolve, its last dated instruction
 * and its instruction count.
 *
 * Throws the performance-selection errors, naming `role`, when `selector` picks nothing or is
 * ambiguous. Reads the record and writes nothing. O(maps · entries²) worst case, one
 * `orderedEntriesOf` per map.
 */
export function prepareDocument(
  performances: readonly PerformanceView[],
  selector: PerformanceSelector | undefined,
  role: ComparisonDocumentRole,
): PreparedDocument {
  const performance = selectPerformance(performances, selector, role);
  const scopes = readScopes(performance);
  return { performance, ppq: readPpq(performance.performance), scopes, ...summarize(scopes) };
}

/** What a pair's window is taken from besides its two documents; each null when absent. */
export interface PairWindowInputs {
  /** The MSM score end in quarters, when an MSM was supplied and could answer. */
  readonly msmEndQuarters: number | null;
  /** `options.window`, already validated by the facade. */
  readonly window: { readonly start: number; readonly end: number } | null;
  /** The corpus-shared end, when this pair is one cell of a corpus matrix. */
  readonly corpusEndQuarters: number | null;
}

/** `document` placed on the common grid of `ppq` with the factor `scaleFactor`. */
function placed(
  document: PreparedDocument,
  role: ComparisonDocumentRole,
  scaleFactor: number,
  lcm: number,
): ComparisonDocument {
  return {
    ...document,
    role,
    scaleFactor,
    lastDateQuarters: toQuarters(toCommonTicks(document.lastDateTicks, scaleFactor), lcm),
  };
}

/**
 * Pair two prepared documents: their common tick grid, their matched scopes, the window and the
 * comparability evidence. Reads no XML. O(parts) beyond what {@link matchScopes} costs.
 */
export function pairDocuments(
  preparedA: PreparedDocument,
  preparedB: PreparedDocument,
  inputs: PairWindowInputs,
): ComparisonPair {
  const ppq = normalizePpq(preparedA.ppq, preparedB.ppq);
  const a = placed(preparedA, 'a', ppq.factorA, ppq.lcm);
  const b = placed(preparedB, 'b', ppq.factorB, ppq.lcm);

  const scopes = matchScopes(a.scopes, b.scopes);
  const partRows = scopes.filter((pairing) => pairing.scope === 'part');

  const window = computeWindow({
    msmEndQuarters: inputs.msmEndQuarters,
    explicit: inputs.window,
    corpusEndQuarters: inputs.corpusEndQuarters,
    lastDateQuartersA: a.lastDateQuarters,
    lastDateQuartersB: b.lastDateQuarters,
  });

  const longest = Math.max(a.lastDateQuarters, b.lastDateQuarters);
  const shortest = Math.min(a.lastDateQuarters, b.lastDateQuarters);

  return {
    a,
    b,
    ppq,
    window,
    scopes,
    comparability: {
      lastDateA: a.lastDateQuarters,
      lastDateB: b.lastDateQuarters,
      // 1 for two empty documents: they are the same length, and 0/0 is not a ratio.
      lengthRatio: longest === 0 ? 1 : shortest / longest,
      ppqA: ppq.a,
      ppqB: ppq.b,
      partCountA: a.scopes.filter((scope) => scope.scope === 'part').length,
      partCountB: b.scopes.filter((scope) => scope.scope === 'part').length,
      partNumbersMatched: partRows.length > 0 && partRows.every((pairing) => pairing.matched),
      instructionCountA: a.instructionCount,
      instructionCountB: b.instructionCount,
    },
  };
}

/**
 * Read and normalize a pair: {@link prepareDocument} on each side, then {@link pairDocuments}.
 *
 * `b` defaults to `a`, so that comparing two performances inside one document is
 * not stricter here than in the corpus entry point; the ambiguity error still fires when a
 * selector is missing. The parse order is `a` then `b`, so the first failure reported is the
 * earliest one.
 */
export function readComparisonPair(options: ReadComparisonPairOptions): ComparisonPair {
  const readA = readSource(options.a);
  const readB = options.b === undefined ? readA : readSource(options.b);

  return pairDocuments(
    prepareDocument(performancesOf(readA.record), options.performanceA, 'a'),
    prepareDocument(performancesOf(readB.record), options.performanceB, 'b'),
    {
      msmEndQuarters: options.msmEndQuarters ?? null,
      window: options.window ?? null,
      corpusEndQuarters: options.corpusEndQuarters ?? null,
    },
  );
}

/**
 * `source` read: a document already read as it is, MPM text through `readMpm`.
 *
 * Precondition: text is well-formed XML; the facade parses and reports first (RULE E4), so a
 * text reaching here unread is a test's or an interior caller's literal.
 * O(text) for text, O(1) otherwise.
 */
export function readSource(source: MpmSource): MpmRead {
  if (typeof source !== 'string') return source;
  const read = readMpm(source);
  if (!read.ok) throw new Error(`MPM text is not well-formed: ${read.error.message}`);
  return read.value;
}

/** A date in one document's own ticks, expressed in quarters on the common grid. */
export function documentDateToQuarters(
  date: number,
  document: ComparisonDocument,
  ppq: PpqNormalization,
): number {
  return toQuarters(toCommonTicks(date, document.scaleFactor), ppq.lcm);
}
