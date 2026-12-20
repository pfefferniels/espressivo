/**
 * The `articulation` dimension: the seven live modifiers, on `<articulationDef>` and on inline
 * `<articulation>` alike.
 *
 * Two element-kind rules change what is written, not only what is reported. On a def the three
 * tick-duration attributes compose; on an inline element the original duration is read once,
 * so they do not, and the precedence `absoluteDurationChange > relativeDuration >
 * absoluteDuration` makes the losers inert. The exclusions make the dimension lopsided: meico's
 * own `stacc` carries `absoluteDurationMs` (excluded — its neutral lives in the MSM) beside
 * `absoluteVelocityChange` (included), so exaggerating it renders "more staccato" as "softer",
 * never "shorter". Such a site is `partial`, never `transformed`.
 */
import { ARTICULATION_MAP, ARTICULATION_STYLE } from '../mpm/names.js';
import type { ArticulationDefRecord, ArticulationRecord } from '../mpm/record/document.js';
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
import { EXCLUDED_ARTICULATION_LEVERS, rowsOf, type RegistryRow } from './registry.js';
import { INLINE_DURATION_PRECEDENCE } from '../mpm/read/articulation.js';
import { instructionSiteRef, siteRefOf, type SiteRef } from './siteRef.js';
import {
  defsOf,
  instructionsOf,
  isPresent,
  planScalar,
  readNumber,
  type PlanContext,
} from './walk.js';

/** The gain neutral, against which an inline `@absoluteDurationChange` counts as set. */
const GAIN_NEUTRAL = 0;

/** The ratio neutral, against which an inline `@relativeDuration` counts as set. */
const RATIO_NEUTRAL = 1;

/** Plan the articulation dimension over every def, then every inline instruction. */
export function planArticulation(context: PlanContext): Findings {
  const rows = rowsOf('articulation');
  const defs = defsOf(context.performance, ARTICULATION_STYLE, 'articulationDef').map(
    ({ environment, container, styleDef, def }) =>
      planSite(context, rows, def, (attribute) =>
        siteRefOf(context.sites, environment, container, styleDef, def, attribute),
      ),
  );
  const inline = instructionsOf(context.performance, ARTICULATION_MAP, 'articulation').map(
    ({ environment, mapName, entry, instruction }) =>
      planSite(context, rows, instruction, (attribute) =>
        instructionSiteRef(context.sites, environment, mapName, entry, attribute),
      ),
  );
  // The four velocity-touching dimensions report coefficients whenever they run, so a caller
  // summing them can tell "contributes nothing" (zeros) from "not computed" (null).
  return combine(REPORTS_VELOCITY, ...defs, ...inline);
}

/**
 * One def or inline element: its excluded levers, its live modifiers, the affine velocity pair,
 * and its velocity contribution.
 *
 * The site is `skipped` when nothing could be transformed and something was refused, `partial`
 * when an excluded lever rides beside what was transformed, and `transformed` otherwise. The
 * contribution is coefficients, not a scalar maximum: it is affine in the note's incoming
 * velocity, and no finite MPM-only maximum exists.
 */
function planSite(
  context: PlanContext,
  rows: readonly RegistryRow[],
  node: ArticulationRecord | ArticulationDefRecord,
  siteFor: (attribute: string) => SiteRef,
): Findings {
  const { factor } = context;
  const present = rows.filter((row) => isPresent(node, row.attribute));
  const excluded = EXCLUDED_ARTICULATION_LEVERS.filter((lever) => isPresent(node, lever));
  if (present.length === 0 && excluded.length === 0) return NO_FINDINGS;

  const exclusionNotes = combineAll(
    excluded.map((lever) =>
      noted(
        'articulation-component-excluded',
        'articulation',
        siteFor(lever),
        `@${lever} is a replacement rather than a deviation: its neutral is the attribute's ` +
          'own absence and its effective neutral lives in the MSM, out of reach',
      ),
    ),
  );
  if (present.length === 0) return combine(PRESENT, exclusionNotes, counted('skipped'));

  const winner = node.kind === 'articulation' ? inlineDurationWinner(node) : null;
  const components = present.map((row) => {
    const site = siteFor(row.attribute);
    if (winner !== null && row.attribute !== winner && isDurationLever(row.attribute)) {
      return {
        row,
        value: null,
        findings: combine(
          counted('inert'),
          noted(
            'inline-duration-precedence',
            'articulation',
            site,
            `an inline <articulation> reads the original duration once, so @${winner} wins ` +
              `outright and @${row.attribute} has no effect here`,
          ),
        ),
        refused: false,
      };
    }
    const planned = planScalar(row, node, factor);
    return planned.ok
      ? { row, value: planned.value.value, findings: edited(planned.value.edit), refused: false }
      : {
          row,
          value: null,
          findings: noted(planned.error.kind, row.dimension, site, planned.error.detail),
          refused: true,
        };
  });
  const valueOf = (attribute: string): number | null =>
    components.find(({ row, value }) => row.attribute === attribute && value !== null)?.value ??
    null;
  const relativeVelocity = valueOf('relativeVelocity');
  const absoluteVelocityChange = valueOf('absoluteVelocityChange');
  const transformed = components.some(({ value }) => value !== null);
  const refused = components.some((component) => component.refused);

  return combine(
    PRESENT,
    exclusionNotes,
    ...components.map(({ findings }) => findings),
    relativeVelocity !== null && absoluteVelocityChange !== null
      ? noted(
          'articulation-affine-velocity-pair',
          'articulation',
          siteFor('relativeVelocity'),
          "this site carries both halves of the affine pair v' = v·r + c, whose rendered effect " +
            'is NOT monotone in s and whose exactly-neutral configuration is not a fixed point',
        )
      : NO_FINDINGS,
    contributed(
      relativeVelocity === null ? 0 : Math.abs(relativeVelocity - RATIO_NEUTRAL),
      absoluteVelocityChange === null ? 0 : Math.abs(absoluteVelocityChange),
    ),
    !transformed
      ? refused
        ? counted('skipped')
        : NO_FINDINGS
      : counted(excluded.length > 0 ? 'partial' : 'transformed'),
  );
}

/**
 * The inline duration attribute that wins, or null when none is set to a non-neutral value.
 * The renderer's guards are exact float equality against each attribute's own neutral.
 */
function inlineDurationWinner(articulation: ArticulationRecord): string | null {
  return (
    INLINE_DURATION_PRECEDENCE.find((attribute) => {
      if (!isPresent(articulation, attribute)) return false;
      const neutral = attribute === 'relativeDuration' ? RATIO_NEUTRAL : GAIN_NEUTRAL;
      return readNumber(articulation, attribute) !== neutral;
    }) ?? null
  );
}

/** The three attributes inline duration precedence arbitrates between. */
function isDurationLever(attribute: string): boolean {
  return INLINE_DURATION_PRECEDENCE.includes(attribute);
}
