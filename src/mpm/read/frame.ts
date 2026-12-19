/**
 * The one reader of an ornament frame as written — `<temporalSpread>`'s offset and length —
 * shared by the expression transform's planner, which scales it, and its estimates, which
 * measure it.
 *
 * The generation is detected per element ({@link detectFrameFormat}), because that is how the
 * renderer detects it and one performance may hold both. A v2 frame reads as bare doubles under
 * `parseFloat`, the renderer's own v2 reading, lenience included. A v3 frame reads each value
 * through {@link parseTemporalText}, which keeps its unit suffix as bytes; a value outside the v3
 * grammar is refused rather than slid onto `parseFloat`, which would read
 * `frameLength="80abc"` as 80 and invent a well-formed frame out of a malformed one.
 */
import type { Element } from '../../xml/XomTypes.js';
import { err, filterMap, mapOk, ok, traverse, type Result } from '../../prelude/index.js';
import { readNumber, type AttributeReader } from './attributes.js';
import {
  FRAME_LENGTH_ATTRIBUTE,
  FRAME_START_ATTRIBUTE,
  detectFrameFormat,
  parseTemporalText,
  v3FrameOffsetAttribute,
  type FrameFormat,
  type TemporalSuffix,
} from './temporalValue.js';

/**
 * One bound of a frame as written: the attribute that physically carries it, its number, and
 * the unit bytes that follow the number (`''` for every v2 bound).
 *
 * `attribute` may be `frame.start` on a v3 spread: the legacy alias the v3 reader still accepts
 * when `@frame.offset` is absent.
 */
export interface FrameBound {
  readonly attribute: string;
  readonly value: number;
  readonly suffix: TemporalSuffix;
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
 * Read `spread`'s frame through `read`.
 *
 * An absent bound is not a bound. The format and which attribute carries the v3 offset depend
 * only on which attributes are present and on their suffixes, which no planned edit changes, so
 * they are decided on the parsed element. Refuses a v3 value outside the v3 grammar, naming the
 * first such attribute.
 */
export function readFrame(read: AttributeReader, spread: Element): Result<Frame, FrameRefusal> {
  const format = detectFrameFormat(spread);
  if (format === 'v2') {
    return ok({
      format,
      bounds: filterMap([FRAME_START_ATTRIBUTE, FRAME_LENGTH_ATTRIBUTE], (attribute) =>
        read(spread, attribute) === null
          ? null
          : { attribute, value: readNumber(read, spread, attribute), suffix: '' as const },
      ),
    });
  }
  const offset = v3FrameOffsetAttribute(spread);
  const present = filterMap([offset, FRAME_LENGTH_ATTRIBUTE], (attribute) => {
    if (attribute === null) return null;
    const text = read(spread, attribute);
    return text === null ? null : { attribute, text };
  });
  const bounds = traverse(present, ({ attribute, text }): Result<FrameBound, FrameRefusal> => {
    const temporal = parseTemporalText(text);
    return temporal === null
      ? err({
          attribute,
          detail:
            `@${attribute} = ${JSON.stringify(text)} is no MPM v3 temporal value (a decimal ` +
            'number, optionally suffixed ms, % or ticks), so the renderer ignores it and ' +
            'applies its default',
        })
      : ok({ attribute, value: temporal.value, suffix: temporal.suffix });
  });
  return mapOk(bounds, (values) => ({ format, bounds: values }));
}
