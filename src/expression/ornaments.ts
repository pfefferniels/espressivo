/**
 * The three ornament dimensions: `ornamentSpread` (the frame), `ornamentSpacing` (the roll's
 * spacing exponent) and `ornamentDynamics` (the gradient endpoints). All three write into the
 * children of an `<ornamentDef>`, never into the `<ornament>` instructions that name it.
 */
import {
  andThen,
  err,
  groupBy,
  head,
  isNonEmpty,
  mapErr,
  mapOk,
  ok,
  traverse,
  type Result,
} from '../prelude/index.js';
import { editTo } from './edits.js';
import { ABSENT_ORNAMENT_SCALE, type OrnamentTransformerName } from '../mpm/read/ornament.js';
import type {
  DynamicsGradientRecord,
  OrnamentDefRecord,
  TemporalSpreadRecord,
} from '../mpm/record/document.js';
import {
  frameOf,
  ornamentScaleOf,
  performedGradientOf,
  performedSpreadOf,
} from '../mpm/record/ornament.js';
import { findStyleDef } from '../mpm/record/view.js';
import {
  NO_FINDINGS,
  PRESENT,
  REPORTS_VELOCITY,
  combine,
  combineAll,
  contributed,
  counted,
  edited,
  noted,
  type Findings,
} from './findings.js';
import {
  FRAME_LENGTH_ATTRIBUTE,
  FRAME_OFFSET_ATTRIBUTE,
  FRAME_START_ATTRIBUTE,
  FRAME_TIME_UNIT_ATTRIBUTE,
  type Frame,
  type FrameBound,
  type FrameRefusal,
} from '../mpm/read/frame.js';
import { gateAndTransform } from './gate.js';
import {
  DYNAMICS_GRADIENT_ELEMENT,
  NOTEOFF_SHIFT_ATTRIBUTE,
  ORNAMENT_DEF_ELEMENT,
  ORNAMENT_MAP,
  ORNAMENT_STYLE_COLLECTION,
  TEMPORAL_SPREAD_ELEMENT,
  TRANSITION_TO_ATTRIBUTE,
  rowsOf,
  type ExpressionDimension,
} from './registry.js';
import { defContainerLabel, siteRefOf, type SiteRef } from './siteRef.js';
import {
  defsOf,
  findNamedDef,
  instructionsOf,
  isPresent,
  planScalar,
  requireRow,
  scalarSiteFindings,
  textAt,
  unparameterizedSpaceOf,
  type PlanContext,
} from './walk.js';

/** The record node of each transformer kind. */
interface Transformers {
  readonly temporalSpread: TemporalSpreadRecord;
  readonly dynamicsGradient: DynamicsGradientRecord;
}

/** Each transformer kind's children of an `<ornamentDef>`, and the one the renderer performs. */
const TRANSFORMERS: {
  readonly [C in OrnamentTransformerName]: {
    readonly all: (def: OrnamentDefRecord) => readonly Transformers[C][];
    readonly performed: (def: OrnamentDefRecord) => Transformers[C] | null;
  };
} = {
  temporalSpread: { all: (def) => def.temporalSpreads, performed: performedSpreadOf },
  dynamicsGradient: { all: (def) => def.dynamicsGradients, performed: performedGradientOf },
};

/** One child of an `<ornamentDef>`, with the factory for its sites. */
interface OrnamentChild<C extends OrnamentTransformerName> {
  readonly ornamentDef: OrnamentDefRecord;
  readonly node: Transformers[C];
  /** Whether the renderer performs it: the last child of its name (`performedSpreadOf`). */
  readonly performed: boolean;
  readonly siteFor: (attribute: string) => SiteRef;
}

/** Every `<childName>` of every `<ornamentDef>` in the performance, in walk order. */
function ornamentChildren<C extends OrnamentTransformerName>(
  context: PlanContext,
  childName: C,
): readonly OrnamentChild<C>[] {
  const transformers = TRANSFORMERS[childName];
  return defsOf(context.performance, ORNAMENT_STYLE_COLLECTION, ORNAMENT_DEF_ELEMENT).flatMap(
    ({ environment, container, def: ornamentDef }) => {
      const label = defContainerLabel(container, ornamentDef.name);
      const performed = transformers.performed(ornamentDef);
      return transformers.all(ornamentDef).map((node) => ({
        ornamentDef,
        node,
        performed: node === performed,
        siteFor: (attribute: string) =>
          siteRefOf(context.sites, environment, label, ornamentDef, node, attribute),
      }));
    },
  );
}

/**
 * Plan `dimension` at the child of each `<ornamentDef>` the renderer performs, and leave every
 * earlier child of the same name as found.
 *
 * [knowledge] A child the renderer does not perform is not scaled: writing it changes no
 * performed note, and counting it as transformed would report a change that is not there. It is
 * counted inert, with a `transformer-shadowed` note at the first attribute of `dimension` it
 * carries, and is silent when it carries none.
 */
function planPerformedChildren<C extends OrnamentTransformerName>(
  context: PlanContext,
  childName: C,
  dimension: ExpressionDimension,
  plan: (child: OrnamentChild<C>) => Findings,
): readonly Findings[] {
  return ornamentChildren(context, childName).map((child) => {
    if (child.performed) return plan(child);
    const carried = rowsOf(dimension).find((row) => isPresent(child.node, row.attribute));
    return carried === undefined
      ? NO_FINDINGS
      : combine(
          counted('inert'),
          noted(
            'transformer-shadowed',
            dimension,
            child.siteFor(carried.attribute),
            `a later <${childName}> in this <ornamentDef> is the one the renderer performs, ` +
              'so this one is dead and is left exactly as found',
          ),
        );
  });
}

// ---------------------------------------------------------------------------
// ornamentSpread
// ---------------------------------------------------------------------------

/**
 * `<temporalSpread>`'s frame, as one geometric pair under one factor, in either MPM generation.
 *
 * `[offset, offset + length]` is a frame, not two numbers: scaling the length alone drags the
 * centroid late. Both bounds are gains with neutral 0, and the pair is atomic on failure — one
 * bound refused means neither is written. A v3 value keeps its unit suffix as bytes, so
 * `frameLength="80%"` at `s = 1.5` comes back `"120%"` and a suffix-less `"44"` at 2 comes back
 * `"88"`.
 */
export function planOrnamentSpread(context: PlanContext): Findings {
  return combineAll(
    planPerformedChildren(context, TEMPORAL_SPREAD_ELEMENT, 'ornamentSpread', (spread) =>
      planSpread(context, spread),
    ),
  );
}

/** A frame bound with its gated, transformed value. */
type PlannedBound = FrameBound & { readonly planned: number };

function planSpread(
  context: PlanContext,
  { node: spread, siteFor }: OrnamentChild<'temporalSpread'>,
): Findings {
  const { factor } = context;
  const frame = frameOf(spread);
  if (frame.ok && frame.value.bounds.length === 0) return NO_FINDINGS;

  // Read and gate refuse the same way: whichever step turns the pair down, neither bound is
  // written. `traverse` stops at the first refused bound and discards the ones already planned.
  const planned = andThen(
    andThen(mapErr(frame, asPairRefusal), (found) => requireScalableLength(spread, found)),
    (scalable) =>
      mapOk(
        traverse(scalable.bounds, (bound) => planBound(bound, factor)),
        (bounds) => ({ format: scalable.format, bounds }),
      ),
  );
  if (!planned.ok) {
    return combine(
      counted('skipped'),
      noted(
        'atomic-group-skipped',
        'ornamentSpread',
        siteFor(planned.error.attribute),
        planned.error.detail,
      ),
    );
  }
  return combine(
    counted('transformed'),
    ...planned.value.bounds.map(({ attribute, planned: value, suffix }) =>
      edited(editTo(spread, attribute, { value, suffix })),
    ),
    frameRegimeNotes(spread, siteFor, planned.value.format, planned.value.bounds),
  );
}

/** A reader refusal restated as the frame's: one malformed bound costs the pair. */
function asPairRefusal(refusal: FrameRefusal): FrameRefusal {
  return {
    attribute: refusal.attribute,
    detail: `${refusal.detail} — the frame is one geometric pair, so neither bound is written`,
  };
}

/**
 * Refuse a v3 frame that carries an offset and no `@frameLength`.
 *
 * The row rests on "an absent bound is already at its neutral", which v2's two 0.0 defaults make
 * true. v3 kept the offset default at 0 but made the absent length 100% of the principal note,
 * the widest frame there is. Creating the length is forbidden, and scaling the offset alone would
 * move the figure without resizing it, so the whole site is refused.
 */
function requireScalableLength(
  spread: TemporalSpreadRecord,
  frame: Frame,
): Result<Frame, FrameRefusal> {
  if (
    frame.format === 'v2' ||
    frame.bounds.length === 0 ||
    isPresent(spread, FRAME_LENGTH_ATTRIBUTE)
  )
    return ok(frame);
  return err({
    attribute: FRAME_LENGTH_ATTRIBUTE,
    detail:
      '@frameLength is absent, and in v3 an absent @frameLength is 100% of the principal ' +
      'note rather than v2’s 0.0 — so the missing bound is not at its neutral, and scaling ' +
      'the offset alone would move the figure without resizing it. Nothing is created and ' +
      'neither bound is written',
  });
}

/**
 * One bound through the gate of the row that governs it. A v3 `frame.start` is the legacy alias
 * of `frame.offset`, governed by the `frame.start` row: the same signed gain over the same domain.
 */
function planBound(bound: FrameBound, factor: number): Result<PlannedBound, FrameRefusal> {
  const row = requireRow(TEMPORAL_SPREAD_ELEMENT, bound.attribute);
  return mapOk(
    mapErr(gateAndTransform(row, unparameterizedSpaceOf(row), bound.value, factor), (refusal) =>
      asPairRefusal({ attribute: bound.attribute, detail: refusal.detail }),
    ),
    (planned) => ({ ...bound, planned }),
  );
}

/**
 * The read-it obligations of a written frame, as notes: which unit it is in, a v3 alias the
 * renderer never reads, and `@noteoff.shift`.
 *
 * None of these attributes is written, but each changes what a given `s` means.
 * `@noteoff.shift` decides which attribute absorbs the scaled offset, and `"monophonic"` flips
 * the sign of the effect on note length; v3 kept it unchanged, so both generations read it alike.
 */
function frameRegimeNotes(
  spread: TemporalSpreadRecord,
  siteFor: (attribute: string) => SiteRef,
  format: Frame['format'],
  bounds: readonly FrameBound[],
): Findings {
  const shift = textAt(spread, NOTEOFF_SHIFT_ATTRIBUTE);
  return combine(
    format === 'v3' ? v3FrameUnitNotes(spread, siteFor, bounds) : v2FrameUnitNote(spread, siteFor),
    shift === null
      ? NO_FINDINGS
      : noted(
          'frame-noteoff-shift',
          'ornamentSpread',
          siteFor(NOTEOFF_SHIFT_ATTRIBUTE),
          `@noteoff.shift = ${JSON.stringify(shift)}${
            shift === 'monophonic'
              ? ': widening this frame LENGTHENS notes — the opposite sign from the default, ' +
                'where the offset is absorbed by duration.perf with no floor'
              : ': the note end moves with the onset, which is the range-safe mode'
          }`,
        ),
  );
}

/**
 * The v2 frame unit: one `@time.unit` for the whole element, or the default domain. The
 * `ornamentSpread` sampling range is stated for the tick domain, so the caller's `s` depends on it.
 *
 * `@time.unit` is excluded as an enum but load-bearing for the factor: in the milliseconds frame
 * domain the same `s` is absolute rather than tempo-relative, and a caller cannot judge that
 * from a document it has not parsed, so every transformed spread reports which regime it was in.
 */
function v2FrameUnitNote(
  spread: TemporalSpreadRecord,
  siteFor: (attribute: string) => SiteRef,
): Findings {
  const unit = textAt(spread, FRAME_TIME_UNIT_ATTRIBUTE);
  return noted(
    'frame-time-unit',
    'ornamentSpread',
    siteFor(FRAME_TIME_UNIT_ATTRIBUTE),
    unit === null
      ? 'no @time.unit: the frame is in the default domain, and the sampling range applies ' +
          'as written'
      : `@time.unit = ${JSON.stringify(unit)}: the ornamentSpread range is stated for the ` +
          'tick domain, so a millisecond frame wants a smaller s for the same audible width',
  );
}

/**
 * The v3 frame units, one per value, sited at the first frame attribute; and the shadowed alias.
 *
 * `frame.offset="22ms" frameLength="90%"` is legal and puts the two bounds of one frame on two
 * clocks, so each bound's domain is named, with where a suffix-less value's domain came from.
 */
function v3FrameUnitNotes(
  spread: TemporalSpreadRecord,
  siteFor: (attribute: string) => SiteRef,
  bounds: readonly FrameBound[],
): Findings {
  if (!isNonEmpty(bounds)) return NO_FINDINGS;
  const units = bounds.map((bound) => frameDomainPhrase(spread, bound)).join(', ');
  const shadowed =
    isPresent(spread, FRAME_OFFSET_ATTRIBUTE) && isPresent(spread, FRAME_START_ATTRIBUTE);
  return combine(
    noted(
      'frame-time-unit',
      'ornamentSpread',
      siteFor(head(bounds).attribute),
      `v3 per-value units — ${units}: the ornamentSpread range is stated for the tick domain, ` +
        'so a millisecond frame wants a smaller s for the same audible width',
    ),
    shadowed
      ? noted(
          'frame-alias-shadowed',
          'ornamentSpread',
          siteFor(FRAME_START_ATTRIBUTE),
          '@frame.start is the legacy alias of @frame.offset and this spread carries both, so ' +
            'the renderer reads @frame.offset and never this one: it is left exactly as found',
        )
      : NO_FINDINGS,
  );
}

/** One bound's domain and where that domain came from, for the v3 `frame-time-unit` note. */
function frameDomainPhrase(spread: TemporalSpreadRecord, bound: FrameBound): string {
  if (bound.suffix !== '')
    return `@${bound.attribute} = ${bound.domain} (its own "${bound.suffix}")`;
  const legacy = textAt(spread, FRAME_TIME_UNIT_ATTRIBUTE);
  const source =
    legacy === null
      ? 'no suffix and no @time.unit, so the ticks default'
      : `no suffix, so the legacy @time.unit = ${JSON.stringify(legacy)}`;
  return `@${bound.attribute} = ${bound.domain} (${source})`;
}

// ---------------------------------------------------------------------------
// ornamentSpacing
// ---------------------------------------------------------------------------

/** `<temporalSpread>@intensity` — the spacing curve of the roll, an exponent, not a width. */
export function planOrnamentSpacing(context: PlanContext): Findings {
  const row = requireRow(TEMPORAL_SPREAD_ELEMENT, 'intensity');
  return combineAll(
    planPerformedChildren(
      context,
      TEMPORAL_SPREAD_ELEMENT,
      'ornamentSpacing',
      ({ node, siteFor }) =>
        !isPresent(node, row.attribute)
          ? NO_FINDINGS
          : scalarSiteFindings(row, planScalar(row, node, context.factor), siteFor(row.attribute)),
    ),
  );
}

// ---------------------------------------------------------------------------
// ornamentDynamics
// ---------------------------------------------------------------------------

/**
 * `<dynamicsGradient>`'s endpoints — the single site, and usually inert.
 *
 * The rendered contribution is `constFac·n + from·scale` with `constFac = scale·(to−from)/(n−1)`:
 * every term carries `@scale`, which is absent≙0 and written 0.0 by the MEI converter for every
 * arpeggio. Scaling the endpoints is then as dead as scaling `@scale`, which is reported as a
 * state rather than produced as a silent identity document. `@transition.to` is scaled only
 * where present: absent, it defaults to `@transition.from`, so materializing it would turn a
 * flat offset into a ramp.
 */
export function planOrnamentDynamics(context: PlanContext): Findings {
  const scales = ornamentScales(context);
  return combine(
    REPORTS_VELOCITY,
    ...planPerformedChildren(context, DYNAMICS_GRADIENT_ELEMENT, 'ornamentDynamics', (gradient) =>
      planGradient(context, gradient, scales.get(gradient.ornamentDef) ?? ABSENT_ORNAMENT_SCALE),
    ),
  );
}

function planGradient(
  context: PlanContext,
  { node: gradient, siteFor }: OrnamentChild<'dynamicsGradient'>,
  scale: number,
): Findings {
  const { factor } = context;
  const present = rowsOf('ornamentDynamics').filter((row) => isPresent(gradient, row.attribute));
  if (!isNonEmpty(present)) return NO_FINDINGS;

  // A gradient carrying only `@transition.to` is well-formed: `DynamicsGradient` parses the two
  // endpoints independently. The note fires only when it is `@transition.to` that is missing.
  const targetAbsent = !isPresent(gradient, TRANSITION_TO_ATTRIBUTE)
    ? noted(
        'transition-to-absent',
        'ornamentDynamics',
        siteFor(TRANSITION_TO_ATTRIBUTE),
        '@transition.to is absent, so it defaults to @transition.from: materializing it ' +
          'would silently turn a flat offset into a ramp',
      )
    : NO_FINDINGS;
  if (scale === ABSENT_ORNAMENT_SCALE) {
    return combine(
      PRESENT,
      targetAbsent,
      counted('inert'),
      noted(
        'ornament-scale-zero',
        'ornamentDynamics',
        siteFor(head(present).attribute),
        'every referencing <ornament> has @scale absent or 0, and every term of the ' +
          'rendered contribution carries it, so this gradient is dead whatever s is',
      ),
    );
  }

  const rows = present.map((row) => ({ row, planned: planScalar(row, gradient, factor) }));
  const rowFindings = rows.map(({ row, planned }) => {
    if (!planned.ok)
      return noted(planned.error.kind, row.dimension, siteFor(row.attribute), planned.error.detail);
    const { value, edit } = planned.value;
    return combine(
      edited(edit),
      Math.abs(value) > 1
        ? noted(
            'gradient-outside-nominal-range',
            'ornamentDynamics',
            siteFor(row.attribute),
            `${value} is outside the nominal [−1,1]; nothing anywhere enforces that ` +
              'range and the values are plain velocity units, so this is reported, not corrected',
          )
        : NO_FINDINGS,
    );
  });
  const written = combineAll(rowFindings);
  const refused = rows.some(({ planned }) => !planned.ok);
  const magnitude = Math.max(
    0,
    ...rows.map(({ planned }) => (planned.ok ? Math.abs(planned.value.value) : 0)),
  );
  const estimate = magnitude * scale;
  return combine(
    PRESENT,
    targetAbsent,
    written,
    written.edits.length === 0 && refused ? counted('skipped') : counted('transformed'),
    Number.isFinite(estimate)
      ? contributed(0, estimate)
      : noted(
          'non-finite-result',
          'ornamentDynamics',
          siteFor(head(present).attribute),
          `the velocity estimate ${magnitude} × ${scale} overflows, so no coefficient is ` +
            'reported for this site — the written endpoints are unaffected',
        ),
  );
}

/**
 * The largest `|@scale|` any in-scope `<ornament>` applies to each `<ornamentDef>`.
 *
 * An ornament before the map's first `<style>` switch, or whose `@name.ref` resolves to no def,
 * is skipped by the renderer and is therefore not a reference. Complexity: O(ornaments).
 */
function ornamentScales(context: PlanContext): ReadonlyMap<OrnamentDefRecord, number> {
  const { performance } = context;
  const references = instructionsOf(performance, ORNAMENT_MAP, 'ornament').flatMap((site) => {
    const ornament = site.instruction;
    const nameRef = textAt(ornament, 'name.ref');
    if (nameRef === null) return [];
    const style = findStyleDef(
      ORNAMENT_STYLE_COLLECTION,
      site.styleName,
      site.environment,
      performance.global,
    );
    const def = style === null ? null : findNamedDef(style.styleDef, ORNAMENT_DEF_ELEMENT, nameRef);
    if (def === null) return [];
    const scale = ornamentScaleOf(ornament);
    return [{ def, magnitude: Number.isFinite(scale) ? Math.abs(scale) : ABSENT_ORNAMENT_SCALE }];
  });
  return new Map(
    [...groupBy(references, ({ def }) => def)].map(([def, group]) => [
      def,
      Math.max(ABSENT_ORNAMENT_SCALE, ...group.map(({ magnitude }) => magnitude)),
    ]),
  );
}
