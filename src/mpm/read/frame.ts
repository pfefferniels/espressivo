/**
 * The ornament frame — `<temporalSpread>`'s offset and length — read the one way the renderer,
 * the expression transform and the comparison all read it.
 *
 * One reading, two views of it. {@link readFrame} is the frame as written: which attribute
 * carries each bound, its number, its unit bytes and the clock the renderer counts it on; the
 * expression transform scales it and measures it. {@link readPerformedFrame} is the frame the
 * renderer performs: an absent v3 bound defaulted, a malformed or non-finite one reported and
 * defaulted, a negative length clamped to 0; `TemporalSpread` is built from it and the
 * comparison prices it. Both rest on the same generation detection ({@link detectFrameFormat}),
 * the same offset alias ({@link v3FrameOffsetAttribute}), the same grammar (`temporalValue.ts`)
 * and the same domain rules ({@link v2FrameDomain}, {@link resolveTemporalDomain}).
 *
 * The generation is detected per element, because one performance may hold both. A v2 frame
 * reads as bare doubles under `parseFloat`, the renderer's own v2 reading, lenience included. A
 * v3 frame reads each value through the v3 grammar; a value outside it is never slid onto
 * `parseFloat`, which would read `frameLength="80abc"` as 80 and invent a well-formed frame out
 * of a malformed one.
 */
import type { Element } from '../../xml/XomTypes.js';
import { attribute, requireAttribute } from '../../xml/tree.js';
import {
  discard,
  err,
  filterMap,
  mapOk,
  ok,
  traverse,
  type Report,
  type Result,
} from '../../prelude/index.js';
import { readParsed, type AttributeReader } from './attributes.js';
import {
  domainOfSuffix,
  formatTemporalValue,
  parseTemporalText,
  type TemporalDomain,
  type TemporalText,
  type TemporalValue,
  type WrittenSuffix,
} from './temporalValue.js';

/**
 * The v2 enum that decides whether a `<temporalSpread>` frame is measured in PPQ-relative
 * ticks or in absolute milliseconds. v3's spec deletes the attribute; its reader does not: a
 * suffix-less v3 value still falls back to it ({@link legacyFrameDomain}).
 */
export const FRAME_TIME_UNIT_ATTRIBUTE = 'time.unit';

/**
 * The two spellings of the ornament frame's offset and the one spelling of its length.
 * `@frame.offset`'s mere PRESENCE is what makes a `<temporalSpread>` v3
 * ({@link detectFrameFormat}), and `@frame.start` is both the v2 name and the alias v3 still
 * reads it under ({@link v3FrameOffsetAttribute}).
 */
export const FRAME_OFFSET_ATTRIBUTE = 'frame.offset';
export const FRAME_START_ATTRIBUTE = 'frame.start';
export const FRAME_LENGTH_ATTRIBUTE = 'frameLength';

/** Which MPM generation a `<temporalSpread>` element is written in. */
export type FrameFormat = 'v2' | 'v3';

/**
 * A trailing v3 unit suffix, as a format probe — not as a validity check.
 *
 * The probe deliberately ignores whether the rest of the value parses: `frameLength="abc%"` is
 * a malformed *v3* value, answered with log-and-default rather than a silent slide back onto the
 * v2 `parseFloat` path.
 */
export const V3_UNIT_SUFFIX = /(?:ms|%|ticks)$/;

/**
 * Decide whether one `<temporalSpread>` is v2 or v3 syntax.
 *
 * MPM documents carry no version marker at all (same namespace, no `@version`), so the
 * generation is inferred from two structural markers, both v3-only by construction: the
 * attribute `frame.offset` (v3 renamed `frame.start` to it and deleted the old name outright —
 * spec commit `71c1980`), and a unit suffix on any frame value (v2 values are bare doubles).
 *
 * - Detection is per ELEMENT, not per document. A performance may hold a v2 and a v3 spread
 *   side by side, and each keeps its own reading and its own byte discipline.
 * - ANY marker makes the whole element v3, including the mixed spelling
 *   `frame.start="-22.0" frameLength="44%"`. The `frame.start` value is then read through the
 *   alias. A per-attribute generation would have to serialize half a v2 and half a v3 element.
 * - `alignment` is v3-only but deliberately NOT a marker: it is not a frame value, its home is
 *   `ornamentDef`, and a `<temporalSpread>` carrying nothing but a reference-implementation-style
 *   `alignment` is otherwise pure v2 and must keep reading, and re-serializing, as v2.
 */
export function detectFrameFormat(spread: Element): FrameFormat {
  if (attribute(FRAME_OFFSET_ATTRIBUTE, spread) !== null) return 'v3';
  for (const name of [FRAME_START_ATTRIBUTE, FRAME_LENGTH_ATTRIBUTE]) {
    const value = attribute(name, spread);
    if (value !== null && V3_UNIT_SUFFIX.test(value.getValue())) return 'v3';
  }
  return 'v2';
}

/**
 * The one domain of a v2 frame: milliseconds when `@time.unit` says so, ticks for anything else,
 * absent included. v2 has no `relative` domain, so `time.unit="relative"` on a v2 spread is
 * ticks — the Java reference's own reading (`OrnamentDef.java:235-257`).
 */
export function v2FrameDomain(spread: Element): 'ticks' | 'milliseconds' {
  return attribute(FRAME_TIME_UNIT_ATTRIBUTE, spread)?.getValue() === 'milliseconds'
    ? 'milliseconds'
    : 'ticks';
}

/**
 * The legacy `@time.unit` fallback, for a v3 value written without a suffix.
 *
 * v3 removed `time.unit` from every element (`grep memberOf key="att.time.unit"` over the
 * spec returns nothing), but both frame attributes' own descriptions still point at it and
 * the format's own sample corpus still writes it — `Reger - Moment Musical op 13 no 4.mpm`
 * and the guidelines' first example both do. So it is honoured when present, and ticks is the
 * fallback of the fallback (`att.time.unit.xml:19`).
 *
 * Wider than {@link v2FrameDomain}, which has no `relative` at all. That divergence is reachable
 * only from the v3 path, so it cannot move a v2 byte.
 */
export function legacyFrameDomain(spread: Element): TemporalDomain {
  switch (attribute(FRAME_TIME_UNIT_ATTRIBUTE, spread)?.getValue()) {
    case 'milliseconds':
      return 'milliseconds';
    case 'relative':
      return 'relative';
    // Absent, and anything unrecognised, mean ticks; `undefined` is spelled out so that "the
    // attribute is missing" reads as a decision rather than the bottom of a fallthrough.
    case undefined:
    default:
      return 'ticks';
  }
}

/**
 * The clock a v3 value is on: its own suffix, else the legacy `@time.unit` of its element, else
 * ticks (PARITY.md §6.2 D3). The fallback chain is why v3 "removes the branch on the unit" only
 * half way: a suffix-less v3 value still defers to a sibling enum, and suffix-less is what the
 * format's own sample corpus writes.
 */
export function resolveTemporalDomain(suffix: WrittenSuffix, spread: Element): TemporalDomain {
  return suffix === '' ? legacyFrameDomain(spread) : domainOfSuffix(suffix);
}

/**
 * Which attribute physically carries the frame's offset on a v3 spread, or null when it carries
 * none. `frame.offset` first, then `frame.start` as the legacy alias the v3 reader still accepts
 * (PARITY.md §6.2 D3). When both are present the alias is dead: the reader never looks at it
 * and the writer never emits it.
 */
export function v3FrameOffsetAttribute(spread: Element): string | null {
  if (attribute(FRAME_OFFSET_ATTRIBUTE, spread) !== null) return FRAME_OFFSET_ATTRIBUTE;
  if (attribute(FRAME_START_ATTRIBUTE, spread) !== null) return FRAME_START_ATTRIBUTE;
  return null;
}

/** One v3 frame attribute as written: its name, its text, and its reading under the grammar. */
interface WrittenV3Bound {
  readonly attribute: string;
  readonly text: string;
  /** Null when the text is outside the v3 grammar. */
  readonly temporal: TemporalText | null;
}

/**
 * A frame as its attributes carry it, before any default, clamp or finiteness rule: a v2 bound is
 * `parseFloat` of its attribute, a v3 bound its text under the grammar. Null where the attribute
 * is absent.
 */
type WrittenFrame =
  | { readonly format: 'v2'; readonly offset: number | null; readonly length: number | null }
  | {
      readonly format: 'v3';
      readonly offset: WrittenV3Bound | null;
      readonly length: WrittenV3Bound | null;
    };

/**
 * The one reading both views are built on. The format and the attribute carrying the v3 offset
 * depend only on which attributes are present and on their suffixes, so they are decided on the
 * element itself; the values come through `read`.
 */
function readWrittenFrame(read: AttributeReader, spread: Element): WrittenFrame {
  if (detectFrameFormat(spread) === 'v2') {
    const v2Bound = (name: string): number | null => {
      const text = read(spread, name);
      return text === null ? null : parseFloat(text);
    };
    return {
      format: 'v2',
      offset: v2Bound(FRAME_START_ATTRIBUTE),
      length: v2Bound(FRAME_LENGTH_ATTRIBUTE),
    };
  }
  const v3Bound = (name: string | null): WrittenV3Bound | null => {
    if (name === null) return null;
    const text = read(spread, name);
    return text === null ? null : { attribute: name, text, temporal: parseTemporalText(text) };
  };
  return {
    format: 'v3',
    offset: v3Bound(v3FrameOffsetAttribute(spread)),
    length: v3Bound(FRAME_LENGTH_ATTRIBUTE),
  };
}

/**
 * One bound of a frame as written: the attribute that physically carries it, its number, the
 * unit bytes that follow the number (`''` for every v2 bound), and the clock the renderer counts
 * it on.
 *
 * `attribute` may be `frame.start` on a v3 spread: the legacy alias the v3 reader still accepts
 * when `@frame.offset` is absent.
 */
export interface FrameBound {
  readonly attribute: string;
  readonly value: number;
  readonly suffix: WrittenSuffix;
  readonly domain: TemporalDomain;
}

/** A frame as written: its generation and the bounds it physically carries, offset first. */
export interface Frame {
  readonly format: FrameFormat;
  readonly bounds: readonly FrameBound[];
}

/** Why a frame has no reading: the attribute at fault and a sentence saying why. */
export interface FrameRefusal {
  readonly attribute: string;
  readonly detail: string;
}

/**
 * Read `spread`'s frame as written, through `read`.
 *
 * An absent bound is not a bound. Each bound carries the domain the renderer counts it on: a v2
 * bound the element's {@link v2FrameDomain}, a v3 bound its own suffix's, else the legacy
 * fallback. Refuses a v3 value outside the v3 grammar, naming the first such attribute, offset
 * before length.
 */
export function readFrame(read: AttributeReader, spread: Element): Result<Frame, FrameRefusal> {
  const written = readWrittenFrame(read, spread);
  if (written.format === 'v2') {
    const domain = v2FrameDomain(spread);
    return ok({
      format: 'v2',
      bounds: filterMap(
        [
          [FRAME_START_ATTRIBUTE, written.offset],
          [FRAME_LENGTH_ATTRIBUTE, written.length],
        ] as const,
        ([attribute, value]) =>
          value === null ? null : { attribute, value, suffix: '' as const, domain },
      ),
    });
  }
  const present = filterMap([written.offset, written.length], (bound) => bound);
  const bounds = traverse(present, (bound): Result<FrameBound, FrameRefusal> => {
    const { attribute, text, temporal } = bound;
    return temporal === null
      ? err({
          attribute,
          detail:
            `@${attribute} = ${JSON.stringify(text)} is no MPM v3 temporal value (a decimal ` +
            'number, optionally suffixed ms, % or ticks), so the renderer ignores it and ' +
            'applies its default',
        })
      : ok({
          attribute,
          value: temporal.value,
          suffix: temporal.suffix,
          domain: resolveTemporalDomain(temporal.suffix, spread),
        });
  });
  return mapOk(bounds, (values) => ({ format: 'v3' as const, bounds: values }));
}

/**
 * The v2 frame's value for an absent bound: `TemporalSpread`'s field initialisers, the Java
 * reference's own (`OrnamentDef.java:235-257`).
 */
export const V2_ABSENT_BOUND = 0.0;

/**
 * The `frame.offset` default, `0.0ticks` (`att.time.frame.xml:16`). Applied only on the v3
 * reading — the v2 reading's equivalent is {@link V2_ABSENT_BOUND}.
 */
export const DEFAULT_V3_FRAME_OFFSET: TemporalValue = { value: 0.0, domain: 'ticks' };

/**
 * The `frameLength` default, `100%` (`temporalSpread.xml:38`, the element's own override of
 * `att.time.frameLength`). A bare `<temporalSpread>` in a v3 context spans the whole principal
 * note, where the v2 default of `0.0` spans nothing.
 */
export const DEFAULT_V3_FRAME_LENGTH: TemporalValue = { value: 100.0, domain: 'relative' };

/**
 * The frame the renderer performs, in the generation it was written in.
 *
 * v2 is the reading the Java reference does: `parseFloat` of each present bound, NaN included,
 * a negative length clamped to 0, one domain for the element. v3 carries a domain per value,
 * and every bound is usable: absent, malformed and non-finite values have their defaults.
 */
export type PerformedFrame =
  | {
      readonly format: 'v2';
      readonly start: number;
      readonly length: number;
      readonly domain: 'ticks' | 'milliseconds';
    }
  | { readonly format: 'v3'; readonly offset: TemporalValue; readonly length: TemporalValue };

/**
 * The v3 counterpart of `TemporalSpread.setFrameLength`'s clamp: a negative length becomes 0
 * while keeping its domain. This keeps the v2.1.4 `minInclusive 0.0` intent even though the v3
 * regex admits a leading `-` on `frameLength` (`temporalSpread.xml:34`); the reference
 * implementation clamps too. `-0` is not negative and is kept as written.
 */
export function clampV3FrameLength(length: TemporalValue, report: Report): TemporalValue {
  if (length.value >= 0.0) return length;
  report(
    `negative frameLength "${formatTemporalValue(length)}" in a temporalSpread element; clamped to 0.`,
  );
  return { value: 0.0, domain: length.domain };
}

/**
 * One v3 bound as the renderer uses it, or null when it cannot be used, having reported why. The
 * attribute is then treated as absent and its default applies — a malformed frame value must
 * never destroy the whole `ornamentDef` the way the reference implementation's
 * `NumberFormatException` does.
 */
function performedV3Bound(
  bound: WrittenV3Bound,
  spread: Element,
  report: Report,
): TemporalValue | null {
  const describe = (): string => requireAttribute(bound.attribute, spread).toXML();
  if (bound.temporal === null) {
    report(
      `attribute ${describe()} of a temporalSpread element is no MPM v3 temporal value; the attribute is ignored.`,
    );
    return null;
  }
  // A schema-valid 309-digit integer overflows to Infinity, and the formatter would write it
  // straight back out as the unreadable "Infinityticks". It is a value no frame can use, so it
  // takes the same route as a syntax error.
  if (!Number.isFinite(bound.temporal.value)) {
    report(
      `attribute ${describe()} of a temporalSpread element is out of range; the attribute is ignored.`,
    );
    return null;
  }
  return {
    value: bound.temporal.value,
    domain: resolveTemporalDomain(bound.temporal.suffix, spread),
  };
}

/**
 * The clock a v3 frame is counted on: milliseconds for a millisecond `frameLength`, ticks for a
 * tick or `%` one.
 *
 * A `%` length resolves against the principal note's symbolic tick duration, so it lands in
 * ticks: a %-frame breathes with rubato, which only tick placement gives.
 */
export type FrameClock = 'ticks' | 'milliseconds';

/** The clock a value in `domain` resolves onto: `%` and ticks onto ticks, milliseconds onto its own. */
export function frameClockOf(domain: TemporalDomain): FrameClock {
  return domain === 'milliseconds' ? 'milliseconds' : 'ticks';
}

/**
 * Whether the renderer uses a v3 frame's `offset` with its `length`, rather than dropping it to 0.
 *
 * The offset is used when it resolves onto the frame's clock ({@link frameClockOf} of the
 * length): `360ticks` or `10%` against a `50%` length, `5ms` against a `200ms` one. Otherwise
 * ticks and milliseconds are not convertible before the tempo pass has run, and the renderer
 * drops the offset (reporting it unless its value is 0): `5ms` against a `44ticks` or `50%`
 * length, `100ticks` or `10%` against a `200ms` one.
 */
export function v3OffsetOnFrameClock(offset: TemporalValue, length: TemporalValue): boolean {
  return frameClockOf(offset.domain) === frameClockOf(length.domain);
}

/**
 * The bounds of a frame as written that the renderer counts: every bound but a v3 offset off
 * its frame's clock ({@link v3OffsetOnFrameClock}), which it drops. An absent v3 length is the
 * default `100%`, so a lone `frame.offset="22ms"` is dropped too. O(1).
 */
export function usedFrameBounds(frame: Frame): readonly FrameBound[] {
  if (frame.format === 'v2') return frame.bounds;
  const length =
    frame.bounds.find((bound) => bound.attribute === FRAME_LENGTH_ATTRIBUTE) ??
    DEFAULT_V3_FRAME_LENGTH;
  return frame.bounds.filter((bound) => bound === length || v3OffsetOnFrameClock(bound, length));
}

/**
 * Read `spread`'s frame as the renderer performs it, reporting every value it ignores or clamps.
 *
 * Reads the element as parsed. Reports, in order: an unusable offset, an unusable length, a
 * clamped length — the order `TemporalSpread`'s constructor has always reported in.
 */
export function readPerformedFrame(spread: Element, report: Report = discard): PerformedFrame {
  const written = readWrittenFrame(readParsed, spread);
  if (written.format === 'v2') {
    return {
      format: 'v2',
      start: written.offset ?? V2_ABSENT_BOUND,
      length: written.length === null ? V2_ABSENT_BOUND : Math.max(0.0, written.length),
      domain: v2FrameDomain(spread),
    };
  }
  const offset = written.offset === null ? null : performedV3Bound(written.offset, spread, report);
  const length = written.length === null ? null : performedV3Bound(written.length, spread, report);
  return {
    format: 'v3',
    offset: offset ?? DEFAULT_V3_FRAME_OFFSET,
    length: length === null ? DEFAULT_V3_FRAME_LENGTH : clampV3FrameLength(length, report),
  };
}
