/**
 * The three shape dimensions — `tempoShape`, `dynamicsShape`, `pedalShape` — and the
 * `@subNoteDynamics` read-it note.
 *
 * Each scales a curve parameter that the renderer reads only on a transition it actually
 * renders, so each carries the renderer's inertness rules: a site the renderer never consults
 * is `inert`, not `absent`, and a consumer diffing reports can tell "this document does not use
 * curvature" from "this document uses curvature where it does nothing".
 */
import { groupBy } from '../prelude/index.js';
import { MOVEMENT_MAP } from '../mpm/names.js';
import { presentNumber } from '../mpm/read/attributes.js';
import {
  NO_FINDINGS,
  PRESENT,
  combine,
  combineAll,
  counted,
  noted,
  type Findings,
} from './findings.js';
import {
  LEVEL_ATTRIBUTES,
  LEVEL_MAPS,
  SUB_NOTE_DYNAMICS_ATTRIBUTE,
  TEMPO_BEAT_LENGTH_ATTRIBUTE,
  TRANSITION_TO_ATTRIBUTE,
  rowsOf,
  type RegistryRow,
} from './registry.js';
import { instructionSiteRef } from './siteRef.js';
import { resolveLevel, type LevelDomain } from '../mpm/read/styleScope.js';
import {
  instructionsOf,
  planScalar,
  requireRow,
  scalarSiteFindings,
  type InstructionSite,
  type PlanContext,
} from './walk.js';
import type { AttributeReader } from '../mpm/read/attributes.js';
import type { PerformanceView } from '../mpm/read/mpmTree.js';
import type { Element } from '../xml/XomTypes.js';

/**
 * The level the renderer invents when a level string resolves to nothing: `numericBpmValue`
 * and `numericDynamicsValue` both fall through to it, and report it.
 *
 * [knowledge] Used only to decide whether the renderer sees an instruction as constant. It must
 * stay out of the level dimensions' center population: a rendering default is not a reading of
 * the document, and averaging it in would move every level the author did write.
 */
const RENDERER_UNRESOLVED_LEVEL = 100;

/** One scalar site of `row` on `element`, through the gate. */
function planSite(context: PlanContext, row: RegistryRow, element: Element, site: InstructionSite) {
  return scalarSiteFindings(
    row,
    planScalar(context.read, row, element, context.factor),
    instructionSiteRef(site.environment, site.mapName, site.entry, row.attribute),
  );
}

// ---------------------------------------------------------------------------
// tempoShape
// ---------------------------------------------------------------------------

/**
 * `@meanTempoAt` — where in the span the mean tempo falls, on a logit over (0,1).
 *
 * Three inertness rules, all the renderer's: without `@beatLength` it skips the whole `<tempo>`;
 * without `@transition.to` there is no transition whose mean position this could move; and a
 * pair whose endpoints resolve equal is deleted at parse, so `@meanTempoAt` is never read. The
 * third is why `bpm="A" transition.to="A"` through a `<tempoDef>` is as constant as `120`/`120`.
 */
export function planTempoShape(context: PlanContext): Findings {
  const row = requireRow('tempo', 'meanTempoAt');
  return combineAll(
    instructionsOf(context.performance, LEVEL_MAPS.tempo, 'tempo').map((site) => {
      const { read } = context;
      const element = site.entry.element;
      if (read(element, row.attribute) === null) return NO_FINDINGS;
      const siteRef = instructionSiteRef(site.environment, site.mapName, site.entry, row.attribute);
      if (read(element, TEMPO_BEAT_LENGTH_ATTRIBUTE) === null) {
        return combine(
          counted('inert'),
          noted(
            'missing-beat-length',
            'tempoShape',
            siteRef,
            'the renderer skips a <tempo> without @beatLength entirely',
          ),
        );
      }
      if (isConstantLevel(read, context.performance, 'tempo', site)) {
        return combine(
          counted('inert'),
          noted(
            'constant-instruction',
            'tempoShape',
            siteRef,
            read(element, TRANSITION_TO_ATTRIBUTE) === null
              ? 'without @transition.to there is no transition whose mean position this could move'
              : 'the two endpoints resolve to the same tempo, so the renderer deletes the ' +
                  'transition at parse and never reads @meanTempoAt',
          ),
        );
      }
      return combine(PRESENT, planSite(context, row, element, site));
    }),
  );
}

// ---------------------------------------------------------------------------
// dynamicsShape
// ---------------------------------------------------------------------------

/**
 * `@curvature` and `@protraction` — a pure time reparameterization of the swell, whose output
 * never leaves `[volume, transition.to]`. They are their own dimension because they are the
 * only range-safe dynamics attributes: fused with `dynamics`, a caller asking for wider contrast
 * would get a late-blooming swell too. The renderer force-zeroes both on a constant instruction.
 */
export function planDynamicsShape(context: PlanContext): Findings {
  const rows = rowsOf('dynamicsShape');
  return combineAll(
    instructionsOf(context.performance, LEVEL_MAPS.dynamics, 'dynamics').map((site) => {
      const { read } = context;
      const element = site.entry.element;
      const present = rows.filter((row) => read(element, row.attribute) !== null);
      if (present.length === 0) return NO_FINDINGS;
      const constant = isConstantLevel(read, context.performance, 'dynamics', site);
      return combine(
        PRESENT,
        ...present.map((row) =>
          constant
            ? combine(
                counted('inert'),
                noted(
                  'constant-instruction',
                  'dynamicsShape',
                  instructionSiteRef(site.environment, site.mapName, site.entry, row.attribute),
                  'the renderer force-zeroes the curve parameters on a constant instruction',
                ),
              )
            : planSite(context, row, element, site),
        ),
      );
    }),
  );
}

/**
 * Whether the renderer reads this instruction as constant: no `@transition.to`, or a target
 * that resolves to the same number as the instruction's own level.
 *
 * Shared by both shape dimensions: `isConstantDynamics` and `isConstantTempo` are one predicate
 * over two attribute names. The comparison resolves an unresolvable level to the renderer's
 * fallback ({@link RENDERER_UNRESOLVED_LEVEL}), because `resolveLevel` reports it as NaN and
 * `NaN === NaN` is false: a pair of MEI placeholders would otherwise read as a gesture, and the
 * engine would write curve parameters the renderer never consults.
 */
function isConstantLevel(
  read: AttributeReader,
  performance: PerformanceView,
  domain: LevelDomain,
  site: InstructionSite,
): boolean {
  const element = site.entry.element;
  const target = read(element, TRANSITION_TO_ATTRIBUTE);
  const level = read(element, LEVEL_ATTRIBUTES[domain]);
  if (target === null || level === null) return true;
  const rendered = (text: string): number => {
    const reading = resolveLevel(
      text,
      domain,
      site.styleName,
      site.environment,
      performance.global,
      read,
    );
    return reading.kind === 'unresolvable' ? RENDERER_UNRESOLVED_LEVEL : reading.value;
  };
  return rendered(target) === rendered(level);
}

/**
 * The read-it obligation for `@subNoteDynamics`, as one note per flagged instruction.
 *
 * With the flag true the level values become CC 7 curve points, which `fitVelocities` never
 * scans and the MIDI writer hard-clips at 0..127: the `velocityRange` clamp is the wrong model
 * there, so `dimensions.dynamics.clamps` is not a guarantee for such an instruction.
 */
export function reportSubNoteDynamics(context: PlanContext): Findings {
  return combineAll(
    instructionsOf(context.performance, LEVEL_MAPS.dynamics, 'dynamics').map(
      ({ environment, mapName, entry }) =>
        context.read(entry.element, SUB_NOTE_DYNAMICS_ATTRIBUTE) === 'true'
          ? noted(
              'sub-note-dynamics',
              'dynamics',
              instructionSiteRef(environment, mapName, entry, SUB_NOTE_DYNAMICS_ATTRIBUTE),
              'this instruction renders as CC 7 curve points, which fitVelocities never scans and ' +
                'the MIDI writer hard-clips: the velocityRange clamp does not bound what is heard here',
            )
          : NO_FINDINGS,
    ),
  );
}

// ---------------------------------------------------------------------------
// pedalShape
// ---------------------------------------------------------------------------

/**
 * `<movement>@curvature` and `@protraction` — the dynamics Bézier pair, in `movementMap`.
 *
 * They move the instant the pedal level crosses the receiver's on/off point without touching
 * any date. The gate is load-bearing here because this family has no clamps of its own: an
 * out-of-range control point makes the date component non-monotone, and the sampler then emits
 * `<position>` events whose dates go backwards. {@link movementInertReason} carries the three
 * inert cases; the last movement of each map is one of them.
 */
export function planPedalShape(context: PlanContext): Findings {
  const rows = rowsOf('pedalShape');
  const byMap = groupBy(
    instructionsOf(context.performance, MOVEMENT_MAP, 'movement'),
    (site) => site.environment,
  );
  return combineAll(
    [...byMap.values()].flatMap((movements) =>
      movements.map((site, index) => {
        const element = site.entry.element;
        const present = rows.filter((row) => context.read(element, row.attribute) !== null);
        if (present.length === 0) return NO_FINDINGS;
        const inert = movementInertReason(context.read, element, index === movements.length - 1);
        return combine(
          PRESENT,
          ...present.map((row) =>
            inert === null
              ? planSite(context, row, element, site)
              : combine(
                  counted('inert'),
                  noted(
                    'movement-inert',
                    'pedalShape',
                    instructionSiteRef(site.environment, MOVEMENT_MAP, site.entry, row.attribute),
                    inert,
                  ),
                ),
          ),
        );
      }),
    ),
  );
}

/** Why a movement's curve is unobservable, or null when it is rendered and observable. */
function movementInertReason(
  read: AttributeReader,
  element: Element,
  isLast: boolean,
): string | null {
  if (isLast) {
    return (
      'the last movement of a map is never rendered — a movement is a transition TOWARDS ' +
      'the next one'
    );
  }
  const target = presentNumber(read, element, TRANSITION_TO_ATTRIBUTE);
  if (target === null) {
    return (
      'without @transition.to a movement renders as a degenerate three-event stack, on ' +
      'which the curve parameters do nothing'
    );
  }
  const position = presentNumber(read, element, 'position');
  if (position !== null && position === target) {
    return 'a flat segment (@transition.to === @position) makes both curve parameters unobservable';
  }
  return null;
}
