/**
 * the corpus level: `N` performances in, one matrix and everything read off it.
 *
 * The whole product rests on one rule: every cell of every matrix is a value of one function.
 * That is what makes a dendrogram or an MDS plot mean anything — one window, one settings
 * record, one weight/JND/invariance vector for the entire run, so a distance in row 3 and a
 * distance in row 40 are comparable. The window is derived once, from the MSM's score end or
 * from the maximum last date across the corpus, and does not vary with the pair, which is why
 * the guarantee survives even though it is corpus-derived.
 *
 * ## Labels, and why they are required unique
 *
 * Every tie in the products is broken on a label, and the medoid is the one product
 * whose entire value is naming a real performer. Two documents legitimately labelled
 * `"Welte 1905"` each holding a performance called `"default"` would make "the most typical
 * Hofmann" ambiguous, so a collision is an `InvalidOptionError` naming every colliding label and
 * the item indices that produced it.
 *
 * An item naming no performance in a multi-performance document expands to one item per
 * performance, labelled `«docLabel»:«perfName»` — the natural reading of the official
 * multi-performance samples.
 *
 * ## Each document is read once
 *
 * An item is prepared once (`document.ts`'s `prepareDocument`: performance selection, tick grid,
 * scopes, map views) and read once per scale factor a pair places it at (`reading.ts`). A
 * reading is a function of the prepared document, the factor and the time-signature source, and
 * the source is the score's for every pair, so the factor is the whole key: a corpus whose items
 * share one `@pulsesPerQuarter` reads each item once, and a mixed one reads an item once per
 * distinct `lcm(ppq_i, ppq_j)/ppq_i`. Every pair then compares the readings it is handed.
 *
 * ## What this module is not
 *
 * Not a second comparison. Every cell comes from `comparePair`, the engine `compareInterior` is
 * a read in front of, with the same options record, so a corpus number and a pairwise number for
 * the same two documents under the same window are the same number.
 */
import { fromEntriesExact, groupBy } from '../prelude/index.js';
import { elementAt, elementAtOrNull, numberAt, upperBoundBy } from '../prelude/seq.js';
import { agglomerate, pam, silhouette, SILHOUETTE_RELIABLE_MINIMUM } from './clustering.js';
import type { Linkage } from './clustering.js';
import { classicalMds, seriationOrder } from './embedding.js';
import {
  comparePair,
  effectiveJnd,
  note,
  pairTimeSignatureSource,
  requirePositiveTempos,
  sortNotes,
  type InteriorCompareOptions,
  type PairCompareOptions,
} from './compare.js';
import {
  pairDocuments,
  prepareDocument,
  type ComparisonPair,
  type PairWindowInputs,
  type PreparedDocument,
} from './document.js';
import { performancesOf, type PerformanceView } from '../mpm/record/view.js';
import type { MpmRead } from '../mpm/record/xml.js';
import { readComparisonMsm, type ComparisonMsm } from './msm.js';
import { normalizePpq, type PpqReading } from './ppq.js';
import { evaluableScopes, readDocumentAt, type DocumentReading } from './reading.js';
import { CorpusLabelCollisionError, CorpusOptionRangeError, CorpusSizeError } from './errors.js';
import {
  COMPARISON_DIMENSIONS,
  COMPARISON_JND_KEYS,
  comparisonRowFor,
  type ComparisonDimension,
  type ComparisonJndKey,
} from './registry.js';
import type {
  ComparisonNote,
  ComparisonNoteKind,
  ComparisonSiteRef,
  ComparisonReport,
  CorpusReport,
  ResolvedComparisonSettings,
} from './report.js';

/** One item as the facade hands it over: already read, selectors unresolved. */
export interface InteriorCorpusItem {
  readonly document: MpmRead;
  readonly performance?: string | number;
  readonly label?: string;
}

export interface InteriorCorpusOptions extends Omit<
  InteriorCompareOptions,
  'a' | 'b' | 'performanceA' | 'performanceB' | 'profile'
> {
  readonly items: readonly InteriorCorpusItem[];
  readonly maxItems: number;
  readonly normalization: 'fixed' | 'corpus';
  readonly linkage: Linkage;
  readonly k?: number;
  /**
   * the MDS axes, or null where the caller did not ask.
   *
   * the distinction: an explicit value outside `[1, N−1]` is the knowable branch and errors,
   * while the default must never error — a two-item corpus has one axis, and a caller who never
   * set the option has made no mistake to be told about. The three-state degradation governs a
   * field the caller did not request.
   */
  readonly embeddingAxes: number | null;
  readonly noiseFloor: boolean;
  /** Omit or null for none. */
  readonly scape?: { readonly bins: number } | null;
}

/** One expanded row of the corpus: a document, a performance in it, and its label. */
interface ExpandedItem {
  /** `performancesOf(record)`, navigated once per document and shared by its expansions. */
  readonly performances: readonly PerformanceView[];
  readonly itemIndex: number;
  readonly performance: string;
  readonly selector: string | number;
  readonly label: string;
}

/**
 * the expansion: an item naming no performance in a multi-performance document becomes one
 * item per performance.
 *
 * A single-performance document expands to itself and keeps the caller's label unchanged, so the
 * ordinary case — one file, one label — reads the way a caller expects. The
 * `«docLabel»:«perfName»` form appears only where a document really carried several.
 */
function expand(items: readonly InteriorCorpusItem[]): readonly ExpandedItem[] {
  const expanded: ExpandedItem[] = [];
  for (const [itemIndex, item] of items.entries()) {
    const docLabel = item.label ?? `items[${String(itemIndex)}]`;
    const performances = performancesOf(item.document.record);

    if (item.performance !== undefined) {
      // A caller's `performance: 7` is a question about the document, so a miss is an answer —
      // the label falls back to the selector as written — rather than a defect.
      const named =
        typeof item.performance === 'number'
          ? elementAtOrNull(performances, item.performance)
          : (performances.find((candidate) => candidate.name === item.performance) ?? null);
      expanded.push({
        performances,
        itemIndex,
        performance: named?.name ?? String(item.performance),
        selector: item.performance,
        label: docLabel,
      });
      continue;
    }

    if (performances.length <= 1) {
      expanded.push({
        performances,
        itemIndex,
        performance: performances[0]?.name ?? '',
        selector: 0,
        label: docLabel,
      });
      continue;
    }

    for (const performance of performances)
      expanded.push({
        performances,
        itemIndex,
        performance: performance.name,
        selector: performance.name,
        label: `${docLabel}:${performance.name}`,
      });
  }
  return expanded;
}

/** Every label that appears more than once, with the item indices that produced it. */
function collisions(items: readonly ExpandedItem[]): ReadonlyMap<string, readonly number[]> {
  // `groupBy` preserves encounter order inside each bucket, which is what makes the reported
  // index list read in item order.
  const byLabel = groupBy(items, (item) => item.label);
  const bad = new Map<string, readonly number[]>();
  for (const [label, group] of byLabel)
    if (group.length > 1)
      bad.set(
        label,
        group.map((item) => item.itemIndex),
      );
  return bad;
}

/** The median of a list, or null for an empty one — the `normalizationConstants`. */
function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((x, y) => x - y);
  const middle = sorted.length >> 1;
  const upper = elementAt(sorted, middle, SAMPLE);
  return sorted.length % 2 === 1 ? upper : (elementAt(sorted, middle - 1, SAMPLE) + upper) / 2;
}

/** What an out-of-range read into a sorted sample is called (`indexing.ts`). */
const SAMPLE = 'the sorted sample';
/** …and into the corpus's own per-item sequences. */
const LABELS = 'the corpus label list';
const ITEMS = 'the expanded item list';
const MATRIX = 'a corpus N x N matrix';

/** The `p`-th percentile of a sorted list by linear interpolation, or 0 for an empty one. */
function percentileOf(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return elementAt(sorted, 0, SAMPLE);
  const position = fraction * (sorted.length - 1);
  const low = Math.floor(position);
  const high = Math.min(sorted.length - 1, low + 1);
  const below = elementAt(sorted, low, SAMPLE);
  return below + (elementAt(sorted, high, SAMPLE) - below) * (position - low);
}

export function compareCorpusInterior(options: InteriorCorpusOptions): CorpusReport {
  const items = expand(options.items);
  const collided = collisions(items);
  if (collided.size > 0) throw new CorpusLabelCollisionError(collided);
  if (items.length > options.maxItems) throw new CorpusSizeError(items.length, options.maxItems);

  const n = items.length;
  if (options.k !== undefined && options.k > n)
    throw new CorpusOptionRangeError('k', options.k, n, n);
  // No `n > 1` guard on the test: `embeddingAxes`' declared domain is `[1, N−1]`,
  // which at `N ≤ 1` is empty, so a guard that skipped small corpora accepted everything where
  // nothing is legal — `compareMpmCorpus({ items: [one], embeddingAxes: 7 })` reported
  // `axes === 7`, and an empty corpus with `embeddingAxes: 5` reported five all-null variance
  // shares. The first branch: `items.length` sits in the same option bag, so the caller
  // could have known without reading a document.
  if (options.embeddingAxes !== null && options.embeddingAxes > Math.max(0, n - 1))
    throw new CorpusOptionRangeError('embeddingAxes', options.embeddingAxes, Math.max(0, n - 1), n);
  const axes = options.embeddingAxes ?? Math.min(2, Math.max(1, n - 1));

  const labels = items.map((item) => item.label);
  const notes: ComparisonNote[] = [];

  /** Per-pair notes, keyed on their content so a document's note is stated once. */
  const pairNotes = new Map<
    string,
    {
      readonly entry: ComparisonNote;
      readonly site: ComparisonSiteRef | null;
      readonly itemIndex: number | null;
      /** A set, so a pair cannot be counted twice. */
      readonly pairs: Set<string>;
    }
  >();
  /**
   * A pair's identity in a note's `pairs` set — the two labels, canonically ordered.
   *
   * Keyed on labels rather than on `"i,j"` because the emitted sentence needs the labels: the
   * rejects duplicate labels before this runs, so the two keyings are in bijection and
   * `pairs.size` counts the same pairs either way.
   */
  const key0 = (i: number, j: number) => {
    const left = elementAt(labels, i, LABELS);
    const right = elementAt(labels, j, LABELS);
    return left < right ? `${left} | ${right}` : `${right} | ${left}`;
  };

  // One window for the whole matrix, derived from the corpus rather than from a pair: the
  // maximum last date across every item, handed to every pairwise call as `corpusEndQuarters` so
  // no cell can pick a different one.
  const msm = n === 0 || options.msm == null ? null : readComparisonMsm(options.msm);
  const windowInputs = {
    msmEndQuarters: msm === null ? null : msm.endQuarters,
    window: options.window ?? null,
  };
  const { prepared, corpusEnd } = prepareCorpus(items, msm, windowInputs);
  const pairOptions: PairCompareOptions = {
    window: options.window,
    weights: options.weights,
    jnd: options.jnd,
    plausibleRange: options.plausibleRange,
    invariance: options.invariance,
    lambdaDate: options.lambdaDate,
  };
  const comparePrepared = (
    x: number,
    y: number,
    extra: Partial<PairCompareOptions> = {},
  ): ComparisonReport => {
    const pair = pairDocuments(
      elementAt(prepared, x, ITEMS).document,
      elementAt(prepared, y, ITEMS).document,
      { ...windowInputs, corpusEndQuarters: corpusEnd },
    );
    return comparePair(pair, msm, readingsOf(pair, prepared, x, y), { ...pairOptions, ...extra });
  };

  /**
   * Item indices in label order — the canonical sequence every corpus-level sum accumulates in
   * (the sweep).
   *
   * Floating-point addition is not associative, so a sum over the caller's item order is not the
   * same double under a permutation even though it is the same set of numbers, and every
   * published corpus figure has to be a function of the corpus rather than of how it was listed.
   */
  const labelOrder = labels
    .map((label, index) => ({ label, index }))
    // The index fallback makes the order total, so two equal labels cannot be ordered by
    // whatever the sort received. Unreachable while duplicate labels are rejected.
    .sort((x, y) => (x.label < y.label ? -1 : y.label < x.label ? 1 : x.index - y.index))
    .map((entry) => entry.index);

  const pairwise = new Map<string, ComparisonReport>();
  const aggregate = new Array<number>(n * n).fill(0);
  const byDimension = fromEntriesExact(COMPARISON_DIMENSIONS, () =>
    (new Array(n * n) as number[]).fill(0),
  );
  const signed = new Array<Record<ComparisonDimension, number | null>>(n * n);

  for (let i = 0; i < n; ++i) {
    for (let j = i + 1; j < n; ++j) {
      const report = comparePrepared(i, j);
      pairwise.set(`${String(i)},${String(j)}`, report);

      // Both triangles written from the same number, so `m[i*n+j] === m[j*n+i]` is bit-symmetry
      // by construction rather than by an appeal to the metric being symmetric.
      aggregate[i * n + j] = report.aggregate.distance;
      aggregate[j * n + i] = report.aggregate.distance;
      for (const dimension of COMPARISON_DIMENSIONS) {
        const value = report.dimensions[dimension].distance;
        byDimension[dimension][i * n + j] = value;
        byDimension[dimension][j * n + i] = value;
      }
      const meanSigned = fromEntriesExact(
        COMPARISON_DIMENSIONS,
        (dimension) => report.dimensions[dimension].meanSigned,
      );
      signed[i * n + j] = meanSigned;
      // The descriptor is antisymmetric where the distance is symmetric: "A is faster than B"
      // read the other way round is "B is slower than A".
      signed[j * n + i] = fromEntriesExact(COMPARISON_DIMENSIONS, (dimension) => {
        const value = meanSigned[dimension];
        return value === null ? null : -value;
      });

      // Every kind, not just `length-mismatch`: filtering to one kind makes
      // `capped`, `plausibility`, `renderer-*`, `grid-truncated`, `invariance-space` and
      // `estimate-degradation` unobservable at the corpus facade, and `plausibleRange` inert
      // here, since notes are its only product.
      //
      // Collected now and emitted after the loop, because the pairwise pass is `N(N−1)/2`
      // comparisons and most notes are about a document rather than a pair, so a document's note
      // would be repeated `N−1` times. Measured on the five-item vendored corpus: 664
      // `structural` notes over 10 pairs, of which 654 name a document — `O(N²)` copies of an
      // `O(N)` fact.
      for (const entry of report.notes) {
        // `document` is pair-relative and meaningless once the pair is gone: the same file is
        // `a` in one comparison and `b` in the next. `itemIndex` is the corpus-level identity.
        const itemIndex = entry.document === 'a' ? i : entry.document === 'b' ? j : null;

        // The same is true of the copy inside `site`. Keying on `entry.site` puts one
        // document-level fact in one bucket or two depending on whether that document was the
        // `i` or the `j` of the pairs it appeared in — precisely what a permutation changes:
        // measured, 100 notes against 104 for the same three-item corpus under two orders.
        //
        // Every corpus note that carries a site also carries an `itemIndex` (measured: 4 of 4,
        // and 0 site-bearing notes without one), so `site.document` names nothing `itemIndex`
        // does not name better. Pinned to `'a'` because the field cannot be null in
        // `ComparisonSiteRef` and a varying value would be misinformation.
        const site = entry.site === null ? null : { ...entry.site, document: 'a' as const };
        const key = JSON.stringify([
          entry.kind,
          entry.dimension,
          itemIndex,
          site,
          entry.startQuarters,
          entry.endQuarters,
          entry.message,
        ]);
        const seen = pairNotes.get(key);
        // A set: a note repeated inside one pairwise report would otherwise push its pair twice,
        // carrying the count to `=== totalPairs` and promoting a note that fired on a handful of
        // pairs into an unprefixed corpus-wide statement.
        if (seen === undefined)
          pairNotes.set(key, { entry, site, itemIndex, pairs: new Set([key0(i, j)]) });
        else seen.pairs.add(key0(i, j));
      }
    }
  }

  // The collected per-pair notes, one per distinct fact.
  //
  // The label a note carries follows what it is about: a note naming a document gets that item's
  // label, a note about a pair that said something different for each pair gets both labels, and
  // a note that said the same thing for every pair gets neither — it is then a fact about the
  // corpus, and prefixing it with whichever pair was enumerated first would misattribute it. The
  // `estimate-degradation` note for the MPM-derived scope rule is that case.
  const totalPairs = (n * (n - 1)) / 2;
  for (const { entry, site, itemIndex, pairs } of pairNotes.values()) {
    // Every pair the note fired on, canonically ordered — not `pairs[0]`, which makes
    // the emitted text depend on the enumeration order (`"C | B: …"` under one listing and
    // `"B | C: …"` under another) and silently drops the rest where a note fired on
    // some-but-not-all pairs: measured, `suspectPairs` naming five pairs beside a single
    // `length-mismatch` note, one report contradicting itself.
    //
    // Sorted by label within each pair and then between pairs, so the sentence is a function of
    // the corpus and not of how it was listed.
    const named = [...pairs].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));

    const prefix =
      itemIndex !== null
        ? `${elementAt(labels, itemIndex, LABELS)}: `
        : pairs.size === totalPairs && totalPairs > 1
          ? ''
          : `${named.join('; ')}: `;
    notes.push({
      ...entry,
      site,
      document: null,
      itemIndex,
      message: `${prefix}${entry.message}`,
    });
  }

  // the normalization, written out as a formula rather than stamped as a constant.
  const normalizationConstants =
    options.normalization === 'corpus'
      ? fromEntriesExact(COMPARISON_DIMENSIONS, (dimension) => {
          const nonzero: number[] = [];
          for (let i = 0; i < n; ++i)
            for (let j = i + 1; j < n; ++j) {
              const value = numberAt(byDimension[dimension], i * n + j, MATRIX);
              if (value !== 0) nonzero.push(value);
            }
          return median(nonzero);
        })
      : null;
  if (normalizationConstants !== null) {
    // The aggregate is rebuilt from the derived weights, so `aggregate` and `byDimension` stay
    // one function of one weight vector. A dimension with an empty nonzero set keeps the fixed
    // default `ω_k` and its constant is null — stamped, per A3d.
    for (let i = 0; i < n; ++i)
      for (let j = 0; j < n; ++j) {
        if (i === j) continue;
        let total = 0;
        for (const dimension of COMPARISON_DIMENSIONS) {
          const constant = normalizationConstants[dimension];
          const omega =
            constant === null || constant === 0 ? options.weights[dimension] : 1 / constant;
          total += omega * numberAt(byDimension[dimension], i * n + j, MATRIX);
        }
        aggregate[i * n + j] = total;
      }
    notes.push(
      note(
        'structural',
        null,
        null,
        null,
        null,
        'normalization: "corpus" — ω_k = 1 / median(nonzero d_k) over this matrix, so ' +
          'the aggregate compares dimensions on the spread they exhibit HERE rather than on ' +
          'their JND scales. The derived vector is corpus-dependent and carries the same ' +
          'reproducibility caveat the corpus window does; a dimension whose nonzero set is ' +
          'empty keeps the fixed default and its constant is null',
      ),
    );
  }

  const matrix = { n, values: aggregate };
  const dendrogram = agglomerate(matrix, options.linkage, labels);
  const partition = options.k === undefined ? null : pam(matrix, options.k, labels);
  const scores = partition === null ? null : silhouette(matrix, partition.clusters, labels);
  const embedding = classicalMds(matrix, Math.max(1, axes), labels);
  const seriation = seriationOrder(embedding, labels);

  if (partition !== null && !partition.exhaustive)
    notes.push(
      note(
        'estimate-degradation',
        null,
        null,
        null,
        null,
        `PAM's medoids are BUILD + SWAP's, not the global optimum: C(${String(n)}, ${String(
          options.k ?? 0,
        )}) is past the exhaustive limit. Measured on random corpora the heuristic misses the ` +
          'optimum about 6 % of the time, worst excess 41 %, so a medoid read as "the most ' +
          'typical performance" here is a local answer',
      ),
    );
  if (partition !== null && n < SILHOUETTE_RELIABLE_MINIMUM)
    notes.push(
      note(
        'estimate-degradation',
        null,
        null,
        null,
        null,
        `silhouette is noisy below ${String(SILHOUETTE_RELIABLE_MINIMUM)} items and this corpus ` +
          `has ${String(n)}: it should inform a choice of k rather than decide one`,
      ),
    );

  // The corpus MEDOID — a single one, whatever `k` was asked for — is what the profiles are
  // taken against: "who is extreme in what", relative to the one performance that is most
  // typical of the whole corpus.
  const corpusMedoid = pam(matrix, 1, labels)?.medoids[0] ?? null;
  const profiles = items.map((_item, index) =>
    profileOf(index, corpusMedoid, n, byDimension, signed, aggregate, labelOrder),
  );

  const suspectPairs: { i: number; j: number; reason: ComparisonNoteKind }[] = [];
  for (let i = 0; i < n; ++i)
    for (let j = i + 1; j < n; ++j) {
      const report = pairwise.get(`${String(i)},${String(j)}`);
      if (report?.comparability.suspectPair === true)
        suspectPairs.push({ i, j, reason: 'length-mismatch' });
    }

  const context = options.noiseFloor ? contextOf(aggregate, n) : null;
  const scape =
    options.scape == null
      ? null
      : corpusScape(options.scape.bins, items, corpusMedoid, n, (index, medoid, bins) =>
          comparePrepared(index, medoid, { scape: { bins } }),
        );
  const first = pairwise.values().next().value;

  return {
    n,
    labels,
    items: items.map((item) => ({
      itemIndex: item.itemIndex,
      performance: item.performance,
    })),
    matrices: { aggregate, byDimension },
    dendrogram,
    medoids: partition?.medoids ?? null,
    clusters: partition?.clusters ?? null,
    silhouette: scores,
    silhouetteReliable: n >= SILHOUETTE_RELIABLE_MINIMUM,
    embedding,
    seriationOrder: seriation,
    profiles,
    normalizationConstants,
    context,
    suspectPairs,
    scape,
    // A corpus of fewer than two items ran no comparison, so there is no report to read the
    // window and the echo off. The values are the ones the design gives a degenerate shape: an empty
    // window, stamped as pair-derived because nothing derived it.
    window: first?.window ?? {
      startQuarters: 0,
      endQuarters: 0,
      rule: 'pair-derived' as const,
      metricGuarantee: 'window-restricted' as const,
    },
    settings: first?.inputs.settings ?? degenerateSettings(options),
    notes: sortNotes(notes),
  };
}

/**
 * the Sapp variant: per (start, size) cell, which item is closest to the corpus medoid.
 *
 * Computed after the matrix, from `N − 1` extra comparisons against the medoid alone — a `2/N`
 * overhead on the `N(N−1)/2` the matrix already cost, which is what makes the corpus variant
 * affordable. Each of those comparisons asks for its own pairwise scape, so every cell of every
 * candidate row comes from the same prefix-summed aggregate density the pairwise product
 * reports; the reduction is an argmin over item indices and introduces no new arithmetic.
 *
 * Ties go to the lowest label: two performances equally typical over a bar is one of
 * the structural ties expected here rather than a measure-zero one.
 */
function corpusScape(
  bins: number,
  items: readonly ExpandedItem[],
  medoid: number | null,
  n: number,
  compare: (index: number, medoid: number, bins: number) => ComparisonReport,
): CorpusReport['scape'] {
  if (medoid === null || n < 2) return { bins: 0, kind: 'closest-to-medoid', medoid, cells: [] };

  const rows = new Map<number, readonly number[]>();
  let width = 0;
  for (let index = 0; index < n; ++index) {
    if (index === medoid) continue;
    const report = compare(index, medoid, bins);
    rows.set(index, report.scape?.cells ?? []);
    width = report.scape?.bins ?? width;
  }

  const cellCount = (width * (width + 1)) / 2;
  // The medoid is at distance 0 from itself and would win every cell outright, so the reduction
  // is over the others: "which of the rest plays most like the typical one here".
  const cells = new Array<number>(cellCount).fill(medoid);
  for (let cell = 0; cell < cellCount; ++cell) {
    let best = -1;
    let bestValue = Number.POSITIVE_INFINITY;
    for (const [index, values] of rows) {
      const value = numberAt(values, cell, "a scape row's cells");
      if (
        value < bestValue ||
        (value === bestValue && best >= 0 && lowerLabel(items, index, best))
      ) {
        best = index;
        bestValue = value;
      }
    }
    cells[cell] = best < 0 ? medoid : best;
  }

  return { bins: width, kind: 'closest-to-medoid', medoid, cells };
}

/** Code-unit order on labels — the tie rule, reaching the scape. */
function lowerLabel(items: readonly ExpandedItem[], x: number, y: number): boolean {
  return elementAt(items, x, ITEMS).label < elementAt(items, y, ITEMS).label;
}

/**
 * The echo for a corpus too small to have run a comparison — `N ≤ 1`, which the design makes legal.
 *
 * Built from the options rather than from a report, so the field is the settings the run would
 * have used rather than a null a caller has to interpret.
 */
function degenerateSettings(options: InteriorCorpusOptions): ResolvedComparisonSettings {
  const plausibleRange: Partial<Record<ComparisonJndKey, readonly [number, number]>> = {};
  for (const key of COMPARISON_JND_KEYS) {
    const band = options.plausibleRange[key] ?? comparisonRowFor(key).plausibleRange;
    if (band !== null) plausibleRange[key] = band;
  }
  return {
    window: { start: options.window?.start ?? 0, end: options.window?.end ?? 0 },
    weights: { ...options.weights },
    jnd: effectiveJnd(options.jnd),
    plausibleRange,
    invariance: { ...options.invariance },
  };
}

/** One corpus item prepared once, with one reading per scale factor a pair places it at. */
interface PreparedItem {
  readonly document: PreparedDocument;
  readonly readings: ReadonlyMap<number, DocumentReading>;
}

/**
 * Every item prepared and read, and the corpus-shared window end: the maximum over the items of
 * the window end each one's self-pair takes, or null for an empty corpus.
 *
 * Items are visited in order, and each is prepared, read at the self-pair's factor and checked as
 * the self-comparison would check it before the next is touched, so the first error a corpus
 * raises is the one the item-by-item self-comparison raised: a selection error names document
 * `a`, and so does a non-positive tempo, at the item's own tick scale. A pair's checks on scopes
 * its self-pair never evaluates stay with the pair ({@link comparePair}).
 *
 * Then each item is read once per further factor any pair or scape row can place it at (see
 * {@link placementFactors}). O(N · factors · read) for N items; the factors number one where the
 * items share a `@pulsesPerQuarter`.
 */
function prepareCorpus(
  items: readonly ExpandedItem[],
  msm: ComparisonMsm | null,
  windowInputs: Omit<PairWindowInputs, 'corpusEndQuarters'>,
): { readonly prepared: readonly PreparedItem[]; readonly corpusEnd: number | null } {
  if (items.length === 0) return { prepared: [], corpusEnd: null };

  let corpusEnd = 0;
  const selfRead: { document: PreparedDocument; self: ComparisonPair; reading: DocumentReading }[] =
    [];
  for (const item of items) {
    const document = prepareDocument(item.performances, item.selector, 'a');
    const self = pairDocuments(document, document, { ...windowInputs, corpusEndQuarters: null });
    const reading = readDocumentAt(
      document,
      self.a.scaleFactor,
      pairTimeSignatureSource(self, msm),
      evaluableScopes(document),
    );
    requirePositiveTempos(self, msm, { a: reading, b: reading });
    corpusEnd = Math.max(corpusEnd, self.window.endQuarters);
    selfRead.push({ document, self, reading });
  }

  const grids = [...new Map(selfRead.map(({ document }) => [document.ppq.value, document.ppq]))];
  const prepared = selfRead.map(({ document, self, reading }): PreparedItem => {
    const further = [
      ...placementFactors(
        document.ppq,
        grids.map(([, ppq]) => ppq),
      ),
    ].filter((factor) => factor !== reading.scaleFactor);
    return {
      document,
      readings: new Map([
        [reading.scaleFactor, reading],
        ...further.map(
          (factor) =>
            [
              factor,
              readDocumentAt(
                document,
                factor,
                pairTimeSignatureSource(self, msm),
                evaluableScopes(document),
              ),
            ] as const,
        ),
      ]),
    };
  });
  return { prepared, corpusEnd };
}

/**
 * Every scale factor a document on the grid `ppq` takes in a pair with a document on any of
 * `grids`, as `a` and as `b` — `normalizePpq`'s own factors, so a pair finds its reading under the
 * exact double it computes. O(grids).
 */
function placementFactors(ppq: PpqReading, grids: readonly PpqReading[]): ReadonlySet<number> {
  return new Set(
    grids.flatMap((other) => [normalizePpq(ppq, other).factorA, normalizePpq(other, ppq).factorB]),
  );
}

/**
 * The readings of items `x` and `y` at the factors `pair` places them at.
 *
 * Throws when an item has no reading at its factor: {@link prepareCorpus} read every factor a
 * pair can take, so a miss is an engine invariant.
 */
function readingsOf(
  pair: ComparisonPair,
  prepared: readonly PreparedItem[],
  x: number,
  y: number,
): { readonly a: DocumentReading; readonly b: DocumentReading } {
  const at = (index: number, factor: number): DocumentReading => {
    const reading = elementAt(prepared, index, ITEMS).readings.get(factor);
    if (reading === undefined)
      throw new Error('comparison: a corpus item was paired at a scale it was not read at');
    return reading;
  };
  return { a: at(x, pair.a.scaleFactor), b: at(y, pair.b.scaleFactor) };
}

function profileOf(
  index: number,
  medoid: number | null,
  n: number,
  byDimension: Record<ComparisonDimension, readonly number[]>,
  signed: readonly Record<ComparisonDimension, number | null>[],
  aggregate: readonly number[],
  /** Item indices in label order — one canonical summation sequence (the form). */
  order: readonly number[],
): CorpusReport['profiles'][number] {
  const toMedoid = fromEntriesExact(COMPARISON_DIMENSIONS, (dimension) =>
    medoid === null ? 0 : numberAt(byDimension[dimension], index * n + medoid, MATRIX),
  );
  const toMedoidSigned = fromEntriesExact(COMPARISON_DIMENSIONS, (dimension) =>
    medoid === null || index === medoid
      ? null
      : (elementAt(signed, index * n + medoid, MATRIX)[dimension] ?? null),
  );
  // Summed in label order (the sweep). `toMeanDistance` is a published per-item number and
  // the mean of the same set of distances under any permutation, but accumulated in the caller's
  // item order it is not the same double: measured, it differs bit-wise in 4 of 24 permutation
  // cases on the six-item vendored corpus. Same disease as `partitionCost`'s, same
  // exact repair rather than an epsilon.
  let total = 0;
  for (const other of order)
    if (other !== index) total += numberAt(aggregate, index * n + other, MATRIX);
  return { toMedoid, toMedoidSigned, toMeanDistance: n > 1 ? total / (n - 1) : 0 };
}

/**
 * the per-piece percentile context — context, never a rescaling.
 *
 * survey-lit L10's finding is that a raw number is not portable across pieces: the modal
 * correlation between two random performances is 0.67 for Mazurka 17/4 and 0.87 for 68/3, so
 * "two MPM files alone cannot tell you whether 0.8 is close". This says where a pair sits in this
 * corpus's own distribution. The matrices are untouched, so every metric guarantee stands
 * — the reason it is a separate block rather than a transform.
 */
function contextOf(aggregate: readonly number[], n: number): CorpusReport['context'] {
  const offDiagonal: number[] = [];
  for (let i = 0; i < n; ++i)
    for (let j = i + 1; j < n; ++j) offDiagonal.push(numberAt(aggregate, i * n + j, MATRIX));
  const sorted = offDiagonal.toSorted((x, y) => x - y);

  const percentile = new Array<number>(n * n).fill(0);
  for (let i = 0; i < n; ++i)
    for (let j = 0; j < n; ++j) {
      if (i === j) continue;
      const value = numberAt(aggregate, i * n + j, MATRIX);
      // The fraction of pairs at or below this one — a rank, so equal distances share a rank.
      //
      // "How many are at or below `value`" in a sorted sequence is its upper bound:
      // `upperBoundBy` returns the first index whose key is greater than the target, which is
      // the count of those that are not. `O(log n)` rather than `O(n)`, inside an n² sweep, so
      // the block is n² log n rather than cubic in the corpus size. `lowerBoundBy` is the wrong
      // one: the matrix is symmetric, so every off-diagonal value is in `sorted` and the two
      // differ in every single cell.
      //
      // They could only part company on a `sorted` that is not really ordered, i.e. one holding
      // a NaN. The finiteness discipline forbids that, and the property suite walks every number of every
      // corpus result to check.
      const below = upperBoundBy(sorted, (x) => x, value);
      percentile[i * n + j] = sorted.length === 0 ? 0 : below / sorted.length;
    }

  return {
    percentile,
    corpusMedian: median(sorted) ?? 0,
    corpusIqr: percentileOf(sorted, 0.75) - percentileOf(sorted, 0.25),
    // Sapp's sense: the boundary of the bottom half of the ranked distances.
    noiseFloor: percentileOf(sorted, 0.5),
  };
}
