/**
 * The `rubato` dimension: `@intensity` independently, and `(@lateStart, @earlyEnd)` as one joint
 * trim, on `<rubatoDef>`s and inline `<rubato>` elements alike.
 *
 * The window pair is not two boundary-power values. Mapped independently they cross at the `s`
 * solving `ee^s + (1−ls)^s = 1` — `s ≈ 1.36` for a window trimmed to (.4,.6) — and both renderer
 * paths answer a crossed pair by resetting it to (0,1): a discontinuous jump to no window at
 * all. So the pair goes through its total trim `t = lateStart + (1 − earlyEnd)`, is transformed
 * there, and is split back on the preserved ratio (`transforms.jointTrimWindow`).
 *
 * The stages: plan each site's intensity ({@link planIntensity}); read each site's window and
 * find the cross-site windows ({@link elementWindowOf}); plan every remaining window
 * ({@link planWindow}).
 */
import { filterMap, ok, traverse, type Result } from '../prelude/index.js';
import type { RubatoDefRecord, RubatoRecord } from '../mpm/record/document.js';
import { findStyleDef } from '../mpm/record/view.js';
import { editTo, type EngineFault } from './edits.js';
import {
  NO_FINDINGS,
  PRESENT,
  combine,
  combineAll,
  counted,
  edited,
  noted,
  type Findings,
} from './findings.js';
import {
  LOOP_ATTRIBUTE,
  RUBATO_DEF_ELEMENT,
  RUBATO_STYLE_COLLECTION,
  type RegistryRow,
} from './registry.js';
import { instructionSiteRef, siteRefOf, type SiteRef } from './siteRef.js';
import { jointTrimWindow } from './transforms.js';
import {
  defsOf,
  findNamedDef,
  instructionsOf,
  isPresent,
  numberAt,
  planScalar,
  requireRow,
  scalarSiteFindings,
  textAt,
  type InstructionSite,
  type PlanContext,
} from './walk.js';
import { RUBATO_MAP } from '../mpm/names.js';

/** The neutral of a rubato window's head trim, and of its tail (`1 − earlyEnd`). */
const RUBATO_NEUTRAL_LATE_START = 0;
const RUBATO_NEUTRAL_EARLY_END = 1;

/** What planning the rubato dimension produced. */
export interface RubatoPlan {
  readonly findings: Findings;
  /** The smallest `s` at which a trimmed window reaches the guard; null when none is trimmed. */
  readonly rubatoMaxS: number | null;
}

/** One site's window: the bounds it physically carries, and where to report them. */
interface RubatoWindow {
  readonly node: RubatoRecord | RubatoDefRecord;
  readonly site: SiteRef;
  readonly lateStart: number | null;
  readonly earlyEnd: number | null;
}

/** The three rows the dimension reads. */
interface RubatoRows {
  readonly intensity: RegistryRow;
  readonly lateStart: RegistryRow;
  readonly earlyEnd: RegistryRow;
}

/**
 * Plan the rubato dimension.
 *
 * Fails only with an engine fault: a planned window that came out crossed, which the
 * `minRubatoWindow` precondition rules out.
 */
export function planRubato(context: PlanContext): Result<RubatoPlan, EngineFault> {
  const { performance, sites } = context;
  const rows: RubatoRows = {
    intensity: requireRow('rubato', 'intensity'),
    lateStart: requireRow('rubato', 'lateStart'),
    earlyEnd: requireRow('rubato', 'earlyEnd'),
  };

  const defs = defsOf(performance, RUBATO_STYLE_COLLECTION, RUBATO_DEF_ELEMENT).map(
    ({ environment, container, styleDef, def }) => ({
      findings: combine(
        PRESENT,
        planIntensity(
          context,
          rows.intensity,
          def,
          siteRefOf(sites, environment, container, def, def, rows.intensity.attribute),
        ),
      ),
      window: windowOf(
        rows,
        def,
        siteRefOf(sites, environment, container, def, def, rows.lateStart.attribute),
      ),
      styleDef,
    }),
  );
  const windowsByDef = new Map(defs.map(({ window }) => [window.node, window]));
  const elements = instructionsOf(performance, RUBATO_MAP, 'rubato').map((site) =>
    elementWindowOf(context, rows, site, windowsByDef),
  );
  const excludedDefs = new Set<RubatoRecord | RubatoDefRecord>(
    filterMap(elements, ({ crossedDef }) => crossedDef),
  );

  // A cross-site element was counted where it was found. The def it excludes is counted here,
  // and only if it has a window to lose: a def carrying neither bound loses nothing.
  const windows = [
    ...defs.map(({ window }) =>
      excludedDefs.has(window.node)
        ? { window: null, excluded: hasBound(window) ? counted('skipped') : NO_FINDINGS }
        : { window, excluded: NO_FINDINGS },
    ),
    ...elements.map(({ window, crossedDef }) => ({
      window: crossedDef === null ? window : null,
      excluded: NO_FINDINGS,
    })),
  ];
  const planned = traverse(windows, ({ window, excluded }) =>
    window === null ? ok({ findings: excluded, bound: null }) : planWindow(context, rows, window),
  );
  if (!planned.ok) return planned;

  return ok({
    findings: combineAll([
      ...defs.map(({ findings }) => findings),
      ...elements.map(({ findings }) => findings),
      ...planned.value.map(({ findings }) => findings),
    ]),
    rubatoMaxS: smallestBound(planned.value.map(({ bound }) => bound)),
  });
}

function windowOf(
  rows: RubatoRows,
  node: RubatoRecord | RubatoDefRecord,
  site: SiteRef,
): RubatoWindow {
  return {
    node,
    site,
    lateStart: numberAt(node, rows.lateStart.attribute),
    earlyEnd: numberAt(node, rows.earlyEnd.attribute),
  };
}

function hasBound(window: RubatoWindow): boolean {
  return window.lateStart !== null || window.earlyEnd !== null;
}

/** One site's `@intensity`, where present. */
function planIntensity(
  context: PlanContext,
  row: RegistryRow,
  node: RubatoRecord | RubatoDefRecord,
  site: SiteRef,
): Findings {
  if (!isPresent(node, row.attribute)) return NO_FINDINGS;
  return scalarSiteFindings(row, planScalar(row, node, context.factor), site);
}

/**
 * One `<rubato>` element: its intensity, its span note, its window, and the def whose window it
 * crosses, if any.
 *
 * Inheritance resolves per attribute, so a def (0.1, 0.9) with an element supplying
 * `lateStart="0.85"` has effective window (0.85, 0.9), and trimming the def alone to (0.18, 0.82)
 * crosses it. Skipping the element does not help — the def is what moves — so both sites are
 * excluded, and the report names the element.
 */
function elementWindowOf(
  context: PlanContext,
  rows: RubatoRows,
  site: InstructionSite<RubatoRecord>,
  windowsByDef: ReadonlyMap<RubatoRecord | RubatoDefRecord, RubatoWindow>,
): {
  readonly findings: Findings;
  readonly window: RubatoWindow;
  readonly crossedDef: RubatoDefRecord | null;
} {
  const { sites } = context;
  const { environment, mapName, entry, instruction } = site;
  const window = windowOf(
    rows,
    instruction,
    instructionSiteRef(sites, environment, mapName, entry, rows.lateStart.attribute),
  );
  const def = rubatoDefOf(context, site);
  const defWindow = def === null ? undefined : windowsByDef.get(def);
  const crossedDef =
    def !== null && defWindow !== undefined && crossesSites(window, defWindow) ? def : null;
  return {
    findings: combine(
      PRESENT,
      planIntensity(
        context,
        rows.intensity,
        instruction,
        instructionSiteRef(sites, environment, mapName, entry, rows.intensity.attribute),
      ),
      spanNote(instruction, instructionSiteRef(sites, environment, mapName, entry, LOOP_ATTRIBUTE)),
      crossedDef === null
        ? NO_FINDINGS
        : combine(
            counted('skipped'),
            noted(
              'cross-site-rubato-window',
              'rubato',
              window.site,
              'this element overrides exactly one bound of its def’s window, so the effective ' +
                'window spans both sites and neither can be trimmed on its own',
            ),
          ),
    ),
    window,
    crossedDef,
  };
}

/**
 * The read-it obligation for `rubato@loop`, as a note. `@frameLength` is excluded for having no
 * neutral, but what it means depends on this flag; it is never inherited from the def, so it is
 * read and reported on the element.
 */
function spanNote(rubato: RubatoRecord, site: SiteRef): Findings {
  const loop = textAt(rubato, LOOP_ATTRIBUTE);
  if (loop === null) return NO_FINDINGS;
  return noted(
    'span-flags',
    'rubato',
    site,
    `@loop = ${JSON.stringify(loop)}${
      loop === 'false'
        ? ': @frameLength is also the span cutoff here, so the trimmed window applies once ' +
          'rather than repeating'
        : ': @frameLength is a pure period, and the trimmed window repeats across the span'
    }`,
  );
}

/** The `<rubatoDef>` a `<rubato>` element inherits from, or null. */
function rubatoDefOf(
  context: PlanContext,
  site: InstructionSite<RubatoRecord>,
): RubatoDefRecord | null {
  const nameRef = textAt(site.instruction, 'name.ref');
  if (nameRef === null) return null;
  const style = findStyleDef(
    RUBATO_STYLE_COLLECTION,
    site.styleName,
    site.environment,
    context.performance.global,
  );
  return style === null ? null : findNamedDef(style.styleDef, RUBATO_DEF_ELEMENT, nameRef);
}

/**
 * Whether an element's effective window draws one bound from the element and the other from its
 * def. An element overriding both bounds is self-contained; one overriding neither inherits the
 * def's window whole; one overriding a bound the def does not supply falls back to the neutral,
 * which is not a second site.
 */
function crossesSites(element: RubatoWindow, def: RubatoWindow): boolean {
  const lateFromDef = element.lateStart === null && def.lateStart !== null;
  const earlyFromDef = element.earlyEnd === null && def.earlyEnd !== null;
  return (element.lateStart !== null && earlyFromDef) || (lateFromDef && element.earlyEnd !== null);
}

/**
 * Transform one site's window and write back only the bounds it physically carries.
 *
 * A site carrying neither bound has the neutral window, which the transform fixes, so there is
 * nothing to do. A site carrying one has the neutral for the other, and the trim is still
 * entirely its own.
 *
 * @returns the window's findings, and the `s` at which its trim reaches the guard.
 */
function planWindow(
  context: PlanContext,
  rows: RubatoRows,
  window: RubatoWindow,
): Result<{ readonly findings: Findings; readonly bound: number | null }, EngineFault> {
  const { factor, options } = context;
  const unwritten = (findings: Findings) => ok({ findings, bound: null });
  if (!hasBound(window)) return unwritten(NO_FINDINGS);

  const outOfDomain = filterMap(
    [
      { row: rows.lateStart, value: window.lateStart },
      { row: rows.earlyEnd, value: window.earlyEnd },
    ],
    ({ row, value }) => (value === null || row.valueDomain(value) ? null : { row, value }),
  ).at(0);
  if (outOfDomain !== undefined) {
    return unwritten(
      combine(
        counted('skipped'),
        noted(
          'out-of-domain-input',
          'rubato',
          window.site,
          `@${outOfDomain.row.attribute} = ${outOfDomain.value} is outside the domain the design gives it`,
        ),
      ),
    );
  }

  const effective = {
    lateStart: window.lateStart ?? RUBATO_NEUTRAL_LATE_START,
    earlyEnd: window.earlyEnd ?? RUBATO_NEUTRAL_EARLY_END,
  };
  const trimmed = jointTrimWindow(effective, factor, options.minRubatoWindow);
  if (!trimmed.ok) {
    // [knowledge] The guard clamps the trim to `1 − minRubatoWindow`, and the option's domain
    // keeps that far enough below 1 for the split's roundings, so an ordered pair is guaranteed.
    // A crossed pair here is an engine defect: the renderer would reset it to (0,1) silently.
    if (trimmed.error === 'saturation-to-boundary') {
      return {
        ok: false,
        error:
          `rubato window (${effective.lateStart}, ${effective.earlyEnd}) at ` +
          `${window.site.container}#${window.site.index} produced a crossed pair at s = ${factor}`,
      };
    }
    return unwritten(
      combine(
        counted('skipped'),
        noted(
          'out-of-domain-input',
          'rubato',
          window.site,
          `the effective window (${effective.lateStart}, ${effective.earlyEnd}) is outside ` +
            '0 ≤ lateStart < earlyEnd ≤ 1',
        ),
      ),
    );
  }

  const totalTrim =
    effective.lateStart -
    RUBATO_NEUTRAL_LATE_START +
    (RUBATO_NEUTRAL_EARLY_END - effective.earlyEnd);
  return ok({
    findings: combine(
      counted('transformed'),
      window.lateStart === null
        ? NO_FINDINGS
        : edited(editTo(window.node, rows.lateStart.attribute, trimmed.value.lateStart)),
      window.earlyEnd === null
        ? NO_FINDINGS
        : edited(editTo(window.node, rows.earlyEnd.attribute, trimmed.value.earlyEnd)),
    ),
    bound: guardBoundFor(totalTrim, options.minRubatoWindow),
  });
}

/**
 * The per-document rubato bound for one trim: the `s` at which `1 − (1−t)^s` first reaches
 * `1 − minWindow`, i.e. `ln(minWindow) / ln(1 − t)`. Past it the guard rather than the
 * arithmetic decides the window. Null for an untrimmed window, which never reaches it.
 */
function guardBoundFor(totalTrim: number, minWindow: number): number | null {
  if (!(totalTrim > 0) || totalTrim >= 1) return null;
  const bound = Math.log(minWindow) / Math.log(1 - totalTrim);
  return Number.isFinite(bound) ? bound : null;
}

/** The least of the bounds that exist, or null when none does. */
function smallestBound(bounds: readonly (number | null)[]): number | null {
  const present = filterMap(bounds, (bound) => bound);
  return present.length === 0 ? null : Math.min(...present);
}
