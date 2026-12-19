/**
 * What planning finds, as an immutable value that concatenates.
 *
 * Every dimension planner answers with {@link Findings}: the edits it plans, the notes it raises,
 * and a {@link Tally} of how its sites ended. A site's findings are built from the small
 * constructors below and joined with {@link combine}, so a dimension's findings are the
 * concatenation of its sites' in walk order, and the report's per-dimension block is a function
 * of them ({@link dimensionReport}). `writes` and `totalWrites` are counts of planned edits, so
 * they cannot disagree with what `applyEdits` writes.
 *
 * Notes are ordered; tallies are not. Concatenation keeps note order, which is the order a
 * caller reads the document in.
 */
import type { Edit } from './edits.js';
import type { ExpressionDimension } from './registry.js';
import type {
  DimensionReport,
  ReportNote,
  ReportNoteKind,
  SiteState,
  VelocityCoefficients,
} from './report.js';
import type { SiteRef } from './siteRef.js';

/**
 * How one dimension's sites ended.
 *
 * `transformed` and `partial` are tallied apart because `transformed` outranks `partial` in
 * {@link dimensionReport}: a document holding one full site and one partial site reads
 * `transformed`. `present` is the `absent` discriminator — true once the walk saw any of the
 * dimension's attributes, whether or not a site was counted. `velocity` is null for a dimension
 * that reports no coefficients and the componentwise maximum over contributions otherwise.
 */
export interface Tally {
  readonly present: boolean;
  readonly transformed: number;
  readonly partial: number;
  readonly skipped: number;
  readonly inert: number;
  readonly clamps: number;
  readonly velocity: VelocityCoefficients | null;
}

/** What planning found at some sites: planned edits, raised notes, and how the sites ended. */
export interface Findings {
  readonly edits: readonly Edit[];
  readonly notes: readonly ReportNote[];
  readonly tally: Tally;
}

const EMPTY_TALLY: Tally = {
  present: false,
  transformed: 0,
  partial: 0,
  skipped: 0,
  inert: 0,
  clamps: 0,
  velocity: null,
};

/** The findings of a walk that found nothing: the identity of {@link combine}. */
export const NO_FINDINGS: Findings = { edits: [], notes: [], tally: EMPTY_TALLY };

function tallied(tally: Partial<Tally>): Findings {
  return { edits: [], notes: [], tally: { ...EMPTY_TALLY, ...tally } };
}

/** The walk saw this dimension's attributes. */
export const PRESENT: Findings = tallied({ present: true });

/** One site that ended in `state`. Counting a site also marks the dimension present. */
export function counted(state: 'transformed' | 'partial' | 'skipped' | 'inert'): Findings {
  return tallied({ present: true, [state]: 1 });
}

/** One value clamped into the caller's velocity range. */
export const CLAMPED: Findings = tallied({ clamps: 1 });

/** The dimension reports velocity coefficients, whether or not any site contributes. */
export const REPORTS_VELOCITY: Findings = tallied({
  velocity: { multiplicative: 0, additive: 0 },
});

/**
 * One site's velocity contribution, `v·multiplicative + additive`.
 *
 * Precondition: both coefficients are finite. A product of two finite estimates can overflow,
 * and the caller that forms one reports that instead of contributing it.
 */
export function contributed(multiplicative: number, additive: number): Findings {
  return tallied({ velocity: { multiplicative, additive } });
}

/** One note. */
export function noted(
  kind: ReportNoteKind,
  dimension: ExpressionDimension | null,
  site: SiteRef | null,
  detail: string,
): Findings {
  return { edits: [], notes: [{ kind, dimension, site, detail }], tally: EMPTY_TALLY };
}

/** One planned edit, or nothing when `editTo` found none due. */
export function edited(edit: Edit | null): Findings {
  return edit === null ? NO_FINDINGS : { edits: [edit], notes: [], tally: EMPTY_TALLY };
}

/** `parts` concatenated in order. */
export function combine(...parts: readonly Findings[]): Findings {
  return combineAll(parts);
}

/**
 * `parts` concatenated in order: edits and notes in sequence, tallies summed, velocity
 * coefficients maximized componentwise. Complexity: O(total edits + notes + |parts|).
 */
export function combineAll(parts: readonly Findings[]): Findings {
  if (parts.length === 1) return parts[0] ?? NO_FINDINGS;
  return {
    edits: parts.flatMap((part) => part.edits),
    notes: parts.flatMap((part) => part.notes),
    tally: parts.reduce((sum, part) => addTallies(sum, part.tally), EMPTY_TALLY),
  };
}

function addTallies(a: Tally, b: Tally): Tally {
  return {
    present: a.present || b.present,
    transformed: a.transformed + b.transformed,
    partial: a.partial + b.partial,
    skipped: a.skipped + b.skipped,
    inert: a.inert + b.inert,
    clamps: a.clamps + b.clamps,
    velocity: maxVelocity(a.velocity, b.velocity),
  };
}

function maxVelocity(
  a: VelocityCoefficients | null,
  b: VelocityCoefficients | null,
): VelocityCoefficients | null {
  if (a === null) return b;
  if (b === null) return a;
  return {
    multiplicative: Math.max(a.multiplicative, b.multiplicative),
    additive: Math.max(a.additive, b.additive),
  };
}

/**
 * One dimension's report block.
 *
 * `verdict`, where given, is a dimension-level state that overrides the site tally: `skipped`
 * for a dimension not walked at `s = 1`, `inert` for a level dimension whose center population
 * came out empty. Otherwise the state is derived by precedence
 * `transformed > partial > skipped > inert > absent`: one fully reachable site beside a lopsided
 * one reads `transformed`, and `skipped` outranks `inert` because a skip is actionable while
 * inertness is a property of the document.
 *
 * A *site* is one element where the registry groups attributes into a site (`dynamics` levels,
 * `articulation`, the ornament frame, a distribution) and one attribute elsewhere.
 * `articulation` counts `transformed`/`partial` per element and `inert` per component, since
 * inline duration precedence disables one attribute of an element whose others are written.
 */
export function dimensionReport(
  findings: Findings,
  verdict: SiteState | null,
  requestedFactor: number | null,
): DimensionReport {
  const { tally } = findings;
  return {
    requestedFactor,
    state: verdict ?? stateOf(tally),
    sitesTransformed: tally.transformed + tally.partial,
    sitesSkipped: tally.skipped,
    sitesInert: tally.inert,
    writes: findings.edits.length,
    clamps: tally.clamps,
    velocityCoefficients:
      tally.velocity === null
        ? null
        : { multiplicative: tally.velocity.multiplicative, additive: tally.velocity.additive },
  };
}

function stateOf(tally: Tally): SiteState {
  if (!tally.present) return 'absent';
  if (tally.transformed > 0) return 'transformed';
  if (tally.partial > 0) return 'partial';
  if (tally.skipped > 0) return 'skipped';
  return tally.inert > 0 ? 'inert' : 'skipped';
}
