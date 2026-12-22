/**
 * The rules over values and texts the ornament frame — `<temporalSpread>`'s offset and length —
 * is read by: its attribute names, the v3 unit marker, the defaults and clamps of a performed
 * frame, and the clock a value is counted on. The readings of a frame are the record's
 * (`src/mpm/record/ornament.ts`): `performedFrameOf`, the frame the renderer performs, and
 * `frameOf`, the frame as written, which the expression transform scales and measures.
 *
 * The generation is detected per element, because one performance may hold both. A v2 frame
 * reads as bare doubles under `parseFloat`, the renderer's own v2 reading, lenience included. A
 * v3 frame reads each value through the v3 grammar; a value outside it is never slid onto
 * `parseFloat`, which would read `frameLength="80abc"` as 80 and invent a well-formed frame out
 * of a malformed one.
 */
import type { Report } from '../../prelude/index.js';
import {
  formatTemporalValue,
  type TemporalDomain,
  type TemporalValue,
  type WrittenSuffix,
} from './temporalValue.js';

/**
 * The v2 enum that decides whether a `<temporalSpread>` frame is measured in PPQ-relative
 * ticks or in absolute milliseconds. v3's spec deletes the attribute; its reader does not: a
 * suffix-less v3 value still falls back to it (`legacyDomainOf` in `src/mpm/record/ornament.ts`).
 */
export const FRAME_TIME_UNIT_ATTRIBUTE = 'time.unit';

/**
 * The two spellings of the ornament frame's offset and the one spelling of its length.
 * `@frame.offset`'s mere PRESENCE is what makes a `<temporalSpread>` v3, and `@frame.start` is
 * both the v2 name and the alias v3 still reads where `@frame.offset` is absent
 * (`performedFrameOf` in `src/mpm/record/ornament.ts`).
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

/** The refusal of a v3 frame value `text` outside the v3 grammar, on `attribute`. */
export function malformedV3Bound(attribute: string, text: string): FrameRefusal {
  return {
    attribute,
    detail:
      `@${attribute} = ${JSON.stringify(text)} is no MPM v3 temporal value (a decimal ` +
      'number, optionally suffixed ms, % or ticks), so the renderer ignores it and ' +
      'applies its default',
  };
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
 * Whether a spread also moves note-offs (MPM's `noteoff.shift`). `Monophonic` additionally
 * shortens each note to end where the next one begins, so the ornament never overlaps.
 *
 * Unchanged in v3 — `temporalSpread.xml:39-41` only restates the `false` default.
 */
export enum NoteOffShift {
  False = 'false',
  True = 'true',
  Monophonic = 'monophonic',
}

/**
 * MPM v3's `alignment`: whether the ornament sits at the beginning or at the end of its
 * principal note (`ornamentDef.xml:25-33`, closed value list, default `at start`). The value is
 * accepted on both an `<ornamentDef>` and its `<temporalSpread>`, the def's winning, and
 * {@link parseOrnamentAlignment} is the one place that decides what a legal value is.
 */
export type OrnamentAlignment = 'at start' | 'at end';

/** The `alignment` default (`ornamentDef.xml:28`). */
export const DEFAULT_ORNAMENT_ALIGNMENT: OrnamentAlignment = 'at start';

/**
 * Read an `alignment` attribute value. The value list is closed, so anything else is a
 * document error; the caller logs it and falls back (RULE E1 — the interior logs and
 * carries on, it does not throw).
 */
export function parseOrnamentAlignment(raw: string): OrnamentAlignment | null {
  if (raw === 'at start' || raw === 'at end') return raw;
  return null;
}
