/**
 * The MSM-dependent half of the report (the carve-out), computed from the score and the
 * TRANSFORMED document.
 *
 * `report.ts` declares the four fields and ships them null; this fills them in when a caller
 * supplies `options.msm`. Nothing here decides a transform: these walks read the document as
 * the planned edits leave it, through an {@link AttributeReader}. Reading the output means the
 * estimates are about the values a caller will render, and that this module holds no copy of
 * the transform arithmetic that could drift from the engine's.
 *
 * ## `null` is a third answer
 *
 * Each count is `number | null`, and the null does more work than "no MSM was given": `0` means
 * the document has sites of this family and none is at risk, `n` that many are, and `null` that
 * at least one site's risk this MSM does not determine.
 *
 * The third case is not hypothetical. Three of the four cliffs are millisecond quantities
 * (the pass-two commit guard, the toneduration offsets, and the milliseconds half of
 * the frame), and a note's millisecond length exists only in an MSM that has already been
 * performed — see `msmFacts.ts` for why a score cannot supply it. Answering `0` there
 * would report "no risk found" for a question that was never asked, which is the failure mode
 * in numeric form. A caller who wants the millisecond cliffs passes `performMsm({msm, mpm})` on
 * the pre-exaggeration pair, the baseline the renderer's guards are measured against; a caller
 * who passes a raw score gets the symbolic estimates and an explicit null for the rest.
 *
 * ## What "at risk" means
 *
 * Each cliff is a renderer guard that fires when an offset reaches a note's length, and the
 * note it fires on is not knowable from the MPM — an ornament names its notes by id, an
 * imprecision distribution covers a span, an articulation applies to whatever the map reaches.
 * So the comparison is against the SHORTEST note in the score: a site counts as at risk when
 * its transformed magnitude reaches that length, i.e. when there exists a note the guard could
 * fire on. A screening estimate, in the words: "the report carries the frame magnitude
 * and flags cliff risk rather than a bound".
 */
import { filterMap, head, isNonEmpty, last } from '../prelude/index.js';
import { readParsed, type AttributeReader } from '../mpm/read/attributes.js';
import {
  FRAME_LENGTH_ATTRIBUTE,
  readFrame,
  usedFrameBounds,
  type FrameBound,
} from '../mpm/read/frame.js';
import { performedTransformer } from '../mpm/read/ornament.js';
import { correspondingPart, isRenderableMpmPart, partIdentity } from '../mpm/read/parts.js';
import {
  NOTEOFF_SHIFT_ATTRIBUTE,
  ORNAMENT_DEF_ELEMENT,
  ORNAMENT_STYLE_COLLECTION,
  TEMPORAL_SPREAD_ELEMENT,
  TRANSITION_TO_ATTRIBUTE,
  DISTRIBUTION_ELEMENTS,
  DISTRIBUTION_LIST_ELEMENT,
  MEASUREMENT_ELEMENT,
  IMPRECISION_DIMENSION_MAPS,
  imprecisionGroupAttributes,
} from './registry.js';
import { orderedEntries } from '../mpm/read/datedView.js';
import { environmentsOf, type MpmEnvironment, type PerformanceView } from '../mpm/read/mpmTree.js';
import {
  shortestNoteInMilliseconds,
  shortestNoteInTicks,
  type MsmFacts,
  type MsmPart,
} from '../mpm/read/msmFacts.js';
import type { MsmDependentEstimates } from './report.js';
import type { TemporalDomain } from '../mpm/read/temporalValue.js';
import { ARTICULATION_MAP, ARTICULATION_STYLE, DYNAMICS_MAP } from '../mpm/names.js';
import type { Element } from '../xml/XomTypes.js';

/** `<articulationDef>` and inline `<articulation>` carry the same twelve modifiers. */
const ARTICULATION_DEF_ELEMENT = 'articulationDef';
const ARTICULATION_ELEMENT = 'articulation';

/** the two millisecond levers — the pair the pass-two commit guard compares. */
const ARTICULATION_DELAY_MS = 'absoluteDelayMs';
const ARTICULATION_DURATION_CHANGE_MS = 'absoluteDurationChangeMs';

/**
 * A `%` frame bound is a percentage OF the principal note, so the note's own length is 100 in
 * that domain whatever the score says — the one cliff comparison no MSM is needed for.
 */
const RELATIVE_NOTE_LENGTH = 100;

/** The MPM's own tick grid, used when a `<performance>` declares none (`Performance`'s default). */
const DEFAULT_PERFORMANCE_PPQ = 720;

/**
 * One site's verdict: at risk, clear, or not decidable from this MSM. A site with nothing to
 * measure has no verdict at all.
 */
type Risk = 'at-risk' | 'clear' | 'undecidable';

/**
 * The count of `at-risk` verdicts, or null when any verdict is `undecidable`. A document can
 * hold one site that is provably at risk and another whose domain this MSM cannot answer, and
 * the family must then read null rather than 1, which would read as "one, and that is all".
 */
function riskCount(verdicts: readonly (Risk | null)[]): number | null {
  if (verdicts.includes('undecidable')) return null;
  return verdicts.filter((verdict) => verdict === 'at-risk').length;
}

/** One magnitude against a length that may be unavailable. */
function riskAgainst(magnitude: number, length: number | null): Risk {
  if (length === null) return 'undecidable';
  return magnitude >= length ? 'at-risk' : 'clear';
}

/**
 * The estimates for one performance, given the score.
 *
 * @param performance the performance's structure; element identity only, values come from `read`.
 * @param accentuationRan whether the `accentuation` dimension was walked, which is what
 *   {@link MsmDependentEstimates.beatsUnverifiable} reports on.
 * @param read the document as the run leaves it: the parsed tree amended by the planned edits.
 */
export function estimatesFromMsm(
  performance: PerformanceView,
  facts: MsmFacts,
  accentuationRan: boolean,
  read: AttributeReader = readParsed,
): MsmDependentEstimates {
  const milliseconds = shortestNoteInMilliseconds(facts);
  return {
    unreachableLevels: unreachableLevels(read, performance, facts),
    articulationCommitCliffs: articulationCommitCliffs(read, performance, milliseconds),
    ornamentSpreadCliffs: ornamentSpreadCliffs(read, performance, facts, milliseconds),
    imprecisionDurationCliffs: imprecisionDurationCliffs(read, performance, milliseconds),
    // Unchanged by the MSM, deliberately: the flag reports how `velocityCoefficients` was
    // computed, and that number is the planner's — computed over the def's own `@beat`
    // anchors, without an MSM to name the beats the score reaches. Flipping the flag here
    // while leaving the coefficient alone would make the report describe a computation that
    // never happened.
    beatsUnverifiable: accentuationRan,
  };
}

// ---------------------------------------------------------------------------
// the levels a dynamics map never delivers
// ---------------------------------------------------------------------------

/**
 * Notes whose dynamics the map cannot reach, however large the factor.
 *
 * Two shapes, both from `DynamicsMap.renderDynamicsToMap`:
 *
 * - Before the first instruction: `DynamicsMap.renderDynamicsToMap` writes a flat
 *   `velocity="100.0"` onto every note earlier than the first instruction's date, so those
 *   notes carry a constant the document never wrote and no exaggeration of it can move.
 * - Under an unterminated transition: `GenericMap.nextDateOfType` answers `Number.MAX_VALUE`
 *   for the last instruction in a map, so a final `<dynamics>` carrying `@transition.to`
 *   ramps across an unbounded span and never arrives — its target is scaled by the transform
 *   and still never rendered.
 *
 * A part with no dynamics map at all — neither its own nor a global one — is the first case
 * taken to the whole part: `DynamicsMap.renderDynamicsToMap`'s static form writes 100.0 onto
 * every note. Always a number, never null: both facts are symbolic,
 * and every MSM has them.
 */
function unreachableLevels(
  read: AttributeReader,
  performance: PerformanceView,
  facts: MsmFacts,
): number {
  return facts.parts
    .map((part) => {
      const dated = part.notes.filter((note) => Number.isFinite(note.date));
      const map = governingDynamicsMap(performance, part);
      const instructions =
        map === null
          ? []
          : orderedEntries(map).filter(
              (entry) =>
                entry.element.getLocalName() === 'dynamics' &&
                read(entry.element, 'volume') !== null,
            );
      if (!isNonEmpty(instructions)) return dated.length;

      const firstDate = head(instructions).date;
      const lastEntry = last(instructions);
      const unterminated = read(lastEntry.element, TRANSITION_TO_ATTRIBUTE) !== null;
      return dated.filter(
        (note) => note.date < firstDate || (unterminated && note.date >= lastEntry.date),
      ).length;
    })
    .reduce((sum, count) => sum + count, 0);
}

/**
 * The dynamics map that governs one MSM part: its own MPM part's, or the global one.
 *
 * A part with a local map of a type does not additionally receive the global map of that type
 * — `Performance.resolvePartMaps` hands the global map only to
 * the parts that have none.
 */
function governingDynamicsMap(performance: PerformanceView, part: MsmPart): Element | null {
  const local = correspondingEnvironment(performance, part)?.maps.get(DYNAMICS_MAP);
  return local ?? performance.global.maps.get(DYNAMICS_MAP) ?? null;
}

/**
 * The MPM part corresponding to an MSM part: `Performance.getCorrespondingPart`'s rule
 * (`correspondingPart`) over the parts the renderer parses. The identities are read from the
 * parsed tree: the transform never writes `@number` or `@name`.
 */
function correspondingEnvironment(
  performance: PerformanceView,
  part: MsmPart,
): MpmEnvironment | null {
  return correspondingPart(
    part.identity,
    performance.parts.filter((environment) => isRenderableMpmPart(environment.element)),
    (environment) => partIdentity(environment.element),
  );
}

// ---------------------------------------------------------------------------
// the articulation commit cliff
// ---------------------------------------------------------------------------

/**
 * Articulation sites whose millisecond modifiers can invert a note.
 *
 * Pass two commits its three millisecond modifiers only if `dateNew < endNew` and otherwise
 * discards ALL of them, reverting the note to its unexaggerated date *and* end.
 * `@absoluteDelayMs` moves the onset alone and
 * `@absoluteDurationChangeMs` moves the end alone, so the guard fires exactly when
 * `delay − change` reaches the note's rendered length.
 */
function articulationCommitCliffs(
  read: AttributeReader,
  performance: PerformanceView,
  millisecondNoteLength: number | null,
): number | null {
  return riskCount(
    articulationSites(performance).map((site) => {
      const delay = numberOrNull(read, site, ARTICULATION_DELAY_MS);
      const change = numberOrNull(read, site, ARTICULATION_DURATION_CHANGE_MS);
      if (delay === null && change === null) return null;
      return riskAgainst((delay ?? 0) - (change ?? 0), millisecondNoteLength);
    }),
  );
}

function articulationSites(performance: PerformanceView): readonly Element[] {
  return environmentsOf(performance).flatMap((environment) => {
    const map = environment.maps.get(ARTICULATION_MAP);
    return [
      ...styleDefsOf(environment, ARTICULATION_STYLE).flatMap((styleDef) =>
        styleDef.getChildElements(ARTICULATION_DEF_ELEMENT).toArray(),
      ),
      ...(map === undefined ? [] : map.getChildElements(ARTICULATION_ELEMENT).toArray()),
    ];
  });
}

// ---------------------------------------------------------------------------
// the ornament spread cliff
// ---------------------------------------------------------------------------

/**
 * `<temporalSpread>` sites whose frame can drive a note's `duration.perf` negative.
 *
 * The cliff is conditional on `@noteoff.shift`: absent, the whole offset is absorbed by the
 * duration with no floor; `"true"` moves the note end with the onset,
 * the safe mode; `"monophonic"` makes a wider frame *lengthen* notes, the opposite sign. Only
 * the absent case is a shortening cliff, so only it is counted.
 *
 * Each bound of the frame is compared in its OWN domain, which in MPM v3 may differ
 * between the two (`frame.offset="360ticks" frameLength="80%"`). A note's
 * offset is drawn from within `[offset, offset + length]`, so either bound's own magnitude
 * reaching a note's length is enough for the guard to have a note to fire on. Only the spread
 * each `<ornamentDef>` performs is counted (`performedTransformer`), and of it only the bounds
 * the renderer uses (`usedFrameBounds`): `frame.offset="-22.0ms" frameLength="80%"` is legal, and
 * its offset is dropped.
 */
function ornamentSpreadCliffs(
  read: AttributeReader,
  performance: PerformanceView,
  facts: MsmFacts,
  millisecondNoteLength: number | null,
): number | null {
  const lengths: Readonly<Record<TemporalDomain, number | null>> = {
    // The frame counts PERFORMANCE ticks and the score counts MSM ticks, so the note length
    // is converted to the frame's grid — `performance ÷ msm`, not the other way round. The two
    // are equal in every fixture of this corpus, which is exactly why the direction has to be
    // reasoned about rather than observed.
    ticks: scaleOrNull(shortestNoteInTicks(facts), performancePpq(read, performance) / facts.ppq),
    milliseconds: millisecondNoteLength,
    relative: RELATIVE_NOTE_LENGTH,
  };
  return riskCount(
    temporalSpreads(performance).map((spread) =>
      read(spread, NOTEOFF_SHIFT_ATTRIBUTE) === null ? spreadRisk(read, spread, lengths) : null,
    ),
  );
}

/**
 * One frame's verdict, or null when it carries no bound.
 *
 * A frame the shared reader refuses is undecidable: the renderer ignores a malformed v3 value
 * and applies its default, which this estimate has no transformed value for. So is a bound that
 * reads as no finite number, and a bound whose domain this MSM has no note length in. One
 * undecidable bound makes the whole frame undecidable: a note's offset is drawn from within
 * `[offset, offset + length]`, so a verdict from the other bound alone would be a guess.
 */
function spreadRisk(
  read: AttributeReader,
  spread: Element,
  lengths: Readonly<Record<TemporalDomain, number | null>>,
): Risk | null {
  const frame = readFrame(read, spread);
  if (!frame.ok) return 'undecidable';
  const bounds = usedFrameBounds(frame.value);
  if (bounds.length === 0) return null;
  const verdicts = bounds.map((bound) => {
    const magnitude = performedMagnitude(bound);
    return Number.isFinite(magnitude)
      ? riskAgainst(magnitude, lengths[bound.domain])
      : 'undecidable';
  });
  if (verdicts.includes('undecidable')) return 'undecidable';
  return verdicts.includes('at-risk') ? 'at-risk' : 'clear';
}

/**
 * How far one bound reaches from the principal note's date, as the renderer performs it: an
 * offset reaches its magnitude either way, a length is clamped at 0 first, so a negative length
 * reaches nowhere (`-Infinity` included).
 */
function performedMagnitude(bound: FrameBound): number {
  return bound.attribute === FRAME_LENGTH_ATTRIBUTE
    ? Math.max(0, bound.value)
    : Math.abs(bound.value);
}

/** The `<temporalSpread>` each `<ornamentDef>` of the performance performs, in walk order. */
function temporalSpreads(performance: PerformanceView): readonly Element[] {
  return environmentsOf(performance).flatMap((environment) =>
    styleDefsOf(environment, ORNAMENT_STYLE_COLLECTION).flatMap((styleDef) =>
      filterMap(styleDef.getChildElements(ORNAMENT_DEF_ELEMENT).toArray(), (ornamentDef) =>
        performedTransformer(ornamentDef, TEMPORAL_SPREAD_ELEMENT),
      ),
    ),
  );
}

function performancePpq(read: AttributeReader, performance: PerformanceView): number {
  const declared = numberOrNull(read, performance.element, 'pulsesPerQuarter');
  return declared !== null && declared > 0 ? declared : DEFAULT_PERFORMANCE_PPQ;
}

function scaleOrNull(value: number | null, factor: number): number | null {
  if (value === null) return null;
  const scaled = value * factor;
  return Number.isFinite(scaled) ? scaled : null;
}

// ---------------------------------------------------------------------------
// the toneduration cliff
// ---------------------------------------------------------------------------

/**
 * Toneduration distributions whose offsets can put a note's end before its start.
 *
 * `ImprecisionMap.renderImprecisionToMap` applies the domain's offset to
 * `@milliseconds.date.end` and to nothing else, so the guard is reached when the widest value
 * a distribution can draw reaches a note's rendered length — and the same code path skips any note carrying
 * no `@milliseconds.date.end`, which is the second reason a raw score cannot answer this.
 *
 * The magnitude is the largest of the distribution's atomic group, which is exactly the
 * set the transform scaled together.
 */
function imprecisionDurationCliffs(
  read: AttributeReader,
  performance: PerformanceView,
  millisecondNoteLength: number | null,
): number | null {
  const mapName = IMPRECISION_DIMENSION_MAPS.imprecisionDuration;
  if (mapName === undefined) return 0;
  return riskCount(
    environmentsOf(performance).flatMap((environment) => {
      const map = environment.maps.get(mapName);
      if (map === undefined) return [];
      return map
        .getChildElements()
        .toArray()
        .filter((distribution) => DISTRIBUTION_ELEMENTS.includes(distribution.getLocalName()))
        .map((distribution) => {
          const widest = widestDrawableValue(read, distribution);
          return widest === null ? null : riskAgainst(widest, millisecondNoteLength);
        });
    }),
  );
}

/**
 * The largest magnitude one distribution can contribute — the maximum over its atomic group,
 * plus the `<measurement>` values of a `distribution.list`, whose whole list is the group.
 */
function widestDrawableValue(read: AttributeReader, distribution: Element): number | null {
  const localName = distribution.getLocalName();
  const magnitudesOf = (element: Element, groupElement: string): readonly number[] =>
    imprecisionGroupAttributes('imprecisionDuration', groupElement).flatMap((name) => {
      const value = numberOrNull(read, element, name);
      return value === null ? [] : [Math.abs(value)];
    });
  const magnitudes = [
    ...magnitudesOf(distribution, localName),
    ...(localName === DISTRIBUTION_LIST_ELEMENT
      ? distribution
          .getChildElements(MEASUREMENT_ELEMENT)
          .toArray()
          .flatMap((measurement) => magnitudesOf(measurement, MEASUREMENT_ELEMENT))
      : []),
  ];
  return magnitudes.length === 0 ? null : Math.max(...magnitudes);
}

// ---------------------------------------------------------------------------
// Shared readers
// ---------------------------------------------------------------------------

function styleDefsOf(environment: MpmEnvironment, collectionName: string): readonly Element[] {
  const collection = environment.styleCollections.get(collectionName);
  return collection === undefined ? [] : collection.getChildElements('styleDef').toArray();
}

/**
 * `parseFloat` of an attribute that must be both present and finite.
 *
 * Absent and unreadable collapse onto the same `null` on purpose: every caller here is asking
 * "is there a magnitude to compare", and a `@limit.upper="wide"` supplies one no more than a
 * missing attribute does.
 */
function numberOrNull(read: AttributeReader, element: Element, name: string): number | null {
  const text = read(element, name);
  if (text === null) return null;
  const value = parseFloat(text);
  return Number.isFinite(value) ? value : null;
}
