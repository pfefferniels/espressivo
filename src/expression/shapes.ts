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
import type {
  DynamicsRecord,
  InstructionRecord,
  MovementRecord,
  TempoRecord,
} from '../mpm/record/document.js';
import { resolveLevel, type LevelDomain, type PerformanceView } from '../mpm/record/view.js';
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
import {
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

/**
 * The level the renderer invents when a level string resolves to nothing: `numericBpmValue`
 * and `numericDynamicsValue` both fall through to it, and report it.
 *
 * [knowledge] Used only to decide whether the renderer sees an instruction as constant. It must
 * stay out of the level dimensions' center population: a rendering default is not a reading of
 * the document, and averaging it in would move every level the author did write.
 */
const RENDERER_UNRESOLVED_LEVEL = 100;

/** One scalar site of `row` on the site's instruction, through the gate. */
function planSite(context: PlanContext, row: RegistryRow, site: InstructionSite): Findings {
  return scalarSiteFindings(
    row,
    planScalar(row, site.instruction, context.factor),
    instructionSiteRef(context.sites, site.environment, site.mapName, site.entry, row.attribute),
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
      const tempo = site.instruction;
      if (!isPresent(tempo, row.attribute)) return NO_FINDINGS;
      const siteRef = instructionSiteRef(
        context.sites,
        site.environment,
        site.mapName,
        site.entry,
        row.attribute,
      );
      if (!isPresent(tempo, TEMPO_BEAT_LENGTH_ATTRIBUTE)) {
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
      if (isConstantLevel(context.performance, 'tempo', site)) {
        return combine(
          counted('inert'),
          noted(
            'constant-instruction',
            'tempoShape',
            siteRef,
            !isPresent(tempo, TRANSITION_TO_ATTRIBUTE)
              ? 'without @transition.to there is no transition whose mean position this could move'
              : 'the two endpoints resolve to the same tempo, so the renderer deletes the ' +
                  'transition at parse and never reads @meanTempoAt',
          ),
        );
      }
      return combine(PRESENT, planSite(context, row, site));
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
      const present = rows.filter((row) => isPresent(site.instruction, row.attribute));
      if (present.length === 0) return NO_FINDINGS;
      const constant = isConstantLevel(context.performance, 'dynamics', site);
      return combine(
        PRESENT,
        ...present.map((row) =>
          constant
            ? combine(
                counted('inert'),
                noted(
                  'constant-instruction',
                  'dynamicsShape',
                  instructionSiteRef(
                    context.sites,
                    site.environment,
                    site.mapName,
                    site.entry,
                    row.attribute,
                  ),
                  'the renderer force-zeroes the curve parameters on a constant instruction',
                ),
              )
            : planSite(context, row, site),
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
  performance: PerformanceView,
  domain: LevelDomain,
  site: InstructionSite<TempoRecord | DynamicsRecord>,
): boolean {
  const instruction: InstructionRecord = site.instruction;
  const target = textAt(instruction, TRANSITION_TO_ATTRIBUTE);
  const level = textAt(instruction, LEVEL_ATTRIBUTES[domain]);
  if (target === null || level === null) return true;
  const rendered = (text: string): number => {
    const reading = resolveLevel(
      text,
      domain,
      site.styleName,
      site.environment,
      performance.global,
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
      ({ environment, mapName, entry, instruction }) =>
        instruction.subNoteDynamics === true
          ? noted(
              'sub-note-dynamics',
              'dynamics',
              instructionSiteRef(
                context.sites,
                environment,
                mapName,
                entry,
                SUB_NOTE_DYNAMICS_ATTRIBUTE,
              ),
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
        const movement = site.instruction;
        const present = rows.filter((row) => isPresent(movement, row.attribute));
        if (present.length === 0) return NO_FINDINGS;
        const inert = movementInertReason(movement, index === movements.length - 1);
        return combine(
          PRESENT,
          ...present.map((row) =>
            inert === null
              ? planSite(context, row, site)
              : combine(
                  counted('inert'),
                  noted(
                    'movement-inert',
                    'pedalShape',
                    instructionSiteRef(
                      context.sites,
                      site.environment,
                      MOVEMENT_MAP,
                      site.entry,
                      row.attribute,
                    ),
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
function movementInertReason(movement: MovementRecord, isLast: boolean): string | null {
  if (isLast) {
    return (
      'the last movement of a map is never rendered — a movement is a transition TOWARDS ' +
      'the next one'
    );
  }
  const target = numberAt(movement, TRANSITION_TO_ATTRIBUTE);
  if (target === null) {
    return (
      'without @transition.to a movement renders as a degenerate three-event stack, on ' +
      'which the curve parameters do nothing'
    );
  }
  const position = numberAt(movement, 'position');
  if (position !== null && position === target) {
    return 'a flat segment (@transition.to === @position) makes both curve parameters unobservable';
  }
  return null;
}
