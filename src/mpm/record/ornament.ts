/**
 * The ornament readings of record nodes: what the renderer performs for an `<ornament>`, its
 * pool and its definition's transformers, read from the fields the record holds for them.
 *
 * [knowledge] Each reading answers what its element reader in `src/mpm/read/` (`frame.ts`,
 * `ornament.ts`, `ornamentPool.ts`) answers for the element the record was read from, which the
 * renderer still reads directly; `tests/mpm/record/ornament.test.ts` holds the two to one answer
 * over every ornament under `tests/`, so a rule changed in one must change in both.
 */
import { discard, isNonEmpty, last, type Report } from '../../prelude/index.js';
import {
  clampV3FrameLength,
  DEFAULT_V3_FRAME_LENGTH,
  DEFAULT_V3_FRAME_OFFSET,
  V2_ABSENT_BOUND,
  V3_UNIT_SUFFIX,
  type FrameFormat,
  type PerformedFrame,
} from '../read/frame.js';
import { ABSENT_ORNAMENT_SCALE, type GradientEndpoints } from '../read/ornament.js';
import { parseOrnamentRepetitions } from '../read/ornamentPool.js';
import {
  domainOfSuffix,
  type TemporalDomain,
  type TemporalText,
  type TemporalValue,
} from '../read/temporalValue.js';
import type {
  DynamicsGradientRecord,
  OrnamentDefRecord,
  OrnamentRecord,
  PoolNoteRecord,
  TemporalSpreadRecord,
} from './document.js';
import { isMalformed, type Field } from './fields.js';
import { javaDouble, parsedNumber } from './read.js';
import { ORNAMENT_TABLE } from './tables.js';

/**
 * The transformer of a kind an `<ornamentDef>` performs: the last of them, or null where it has
 * none (`performedTransformer`). O(1).
 */
export function performedSpreadOf(def: OrnamentDefRecord): TemporalSpreadRecord | null {
  return isNonEmpty(def.temporalSpreads) ? last(def.temporalSpreads) : null;
}

/** {@link performedSpreadOf}, for the `<dynamicsGradient>`. O(1). */
export function performedGradientOf(def: OrnamentDefRecord): DynamicsGradientRecord | null {
  return isNonEmpty(def.dynamicsGradients) ? last(def.dynamicsGradients) : null;
}

/** `@scale` under `parseFloat`, 0 where absent (`readOrnamentScale`). O(text). */
export function ornamentScaleOf(ornament: OrnamentRecord): number {
  return parsedNumber(ornament.scale) ?? ABSENT_ORNAMENT_SCALE;
}

/**
 * `@transition.from` and `@transition.to` under `parseFloat`; an absent `from` is 0 and an
 * absent `to` is `from` (`readGradientEndpoints`). O(text).
 */
export function gradientEndpointsOf(gradient: DynamicsGradientRecord): GradientEndpoints {
  const from = parsedNumber(gradient.transitionFrom) ?? 0.0;
  return { from, to: parsedNumber(gradient.transitionTo) ?? from };
}

/** `@intensity` under `parseFloat`, 1 where absent (`readSpreadIntensity`). O(text). */
export function spreadIntensityOf(spread: TemporalSpreadRecord): number {
  return parsedNumber(spread.intensity) ?? 1.0;
}

/**
 * `@note.order` as text: the text read, or the text a list is written as; null where absent or
 * where a list writes no attribute. O(list).
 */
export function noteOrderTextOf(ornament: OrnamentRecord): string | null {
  const order = ornament.noteOrder;
  if (order === null || typeof order === 'string') return order;
  return ORNAMENT_TABLE.attributes.noteOrder.codec.encode(order) ?? null;
}

/** The repeat count of an `<ornament>` without `@repetitions`: its schema default. */
export const ABSENT_REPETITIONS = 0;

/**
 * `@repetitions` as the renderer reads it: {@link ABSENT_REPETITIONS} where absent, and 0, reported
 * to `report`, for a count below -1 or one Java cannot read (`parseOrnamentRepetitions`). O(text).
 */
export function repetitionsOf(ornament: OrnamentRecord, report: Report = discard): number {
  const field = ornament.repetitions;
  if (field === null) return ABSENT_REPETITIONS;
  if (isMalformed(field)) return parseOrnamentRepetitions(field.malformed, report);
  // A well-formed number is finite and is what Java reads its text as, sign of zero included,
  // so only the range test is left; the report quotes the number's own spelling.
  return field < -1 ? parseOrnamentRepetitions(String(field), report) : field;
}

/**
 * True where `note` joins the pool the renderer reads (`readPoolNote`): it has an `xml:id`, and
 * the first of `@midi.pitch`, `@interval.chromatic` and `@interval.diatonic` it carries is a
 * finite number under Java's reading, or it carries none. O(text).
 */
export function isUsablePoolNote(note: PoolNoteRecord): boolean {
  if (note.id === null) return false;
  const pitch = [note.midiPitch, note.intervalChromatic, note.intervalDiatonic].find(
    (field) => field !== null,
  );
  if (pitch === undefined) return true;
  const value = javaDouble(pitch);
  return value !== null && Number.isFinite(value);
}

/** True where a bound's text ends in a v3 unit, whether or not the rest parses. O(text). */
function hasV3Unit(field: Field<TemporalText>): boolean {
  if (field === null) return false;
  return isMalformed(field) ? V3_UNIT_SUFFIX.test(field.malformed) : field.suffix !== '';
}

/** The generation a `<temporalSpread>` is written in (`detectFrameFormat`). O(text). */
function frameFormatOf(spread: TemporalSpreadRecord): FrameFormat {
  if (spread.frameOffset !== null) return 'v3';
  return hasV3Unit(spread.frameStart) || hasV3Unit(spread.frameLength) ? 'v3' : 'v2';
}

/** The domain `@time.unit` names for an unsuffixed v3 value (`legacyFrameDomain`). */
function legacyDomainOf(spread: TemporalSpreadRecord): TemporalDomain {
  switch (spread.timeUnit) {
    case 'milliseconds':
      return 'milliseconds';
    case 'relative':
      return 'relative';
    // Absent, and anything unrecognised, mean ticks.
    case null:
    default:
      return 'ticks';
  }
}

/**
 * A v3 bound as performed: null where its text is no v3 temporal value or overflows, which the
 * renderer ignores (`performedV3Bound`). O(1).
 */
function performedV3Bound(
  spread: TemporalSpreadRecord,
  field: Field<TemporalText>,
): TemporalValue | null {
  if (field === null || isMalformed(field) || !Number.isFinite(field.value)) return null;
  return {
    value: field.value,
    domain: field.suffix === '' ? legacyDomainOf(spread) : domainOfSuffix(field.suffix),
  };
}

/** A v2 bound under `parseFloat`, null where absent. O(text). */
function v2Bound(field: Field<TemporalText>): number | null {
  if (field === null) return null;
  return isMalformed(field) ? parseFloat(field.malformed) : field.value;
}

/**
 * The frame the renderer performs for `spread` (`readPerformedFrame`): the v2 reading with its
 * absent bounds at 0 and its length clamped at 0, or the v3 reading with every unusable bound at
 * its default and a negative length clamped. O(text).
 */
export function performedFrameOf(spread: TemporalSpreadRecord): PerformedFrame {
  if (frameFormatOf(spread) === 'v2') {
    const length = v2Bound(spread.frameLength);
    return {
      format: 'v2',
      start: v2Bound(spread.frameStart) ?? V2_ABSENT_BOUND,
      length: length === null ? V2_ABSENT_BOUND : Math.max(0.0, length),
      domain: spread.timeUnit === 'milliseconds' ? 'milliseconds' : 'ticks',
    };
  }
  const offsetField = spread.frameOffset ?? spread.frameStart;
  const offset = performedV3Bound(spread, offsetField);
  const length = performedV3Bound(spread, spread.frameLength);
  return {
    format: 'v3',
    offset: offset ?? DEFAULT_V3_FRAME_OFFSET,
    length: length === null ? DEFAULT_V3_FRAME_LENGTH : clampV3FrameLength(length, discard),
  };
}
