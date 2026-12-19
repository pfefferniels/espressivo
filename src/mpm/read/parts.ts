/**
 * Which MPM `<part>` performs an MSM `<part>`: `Performance.getCorrespondingPart`, the one
 * matching rule the renderer, the expression estimates and the comparison all use.
 *
 * Both sides are identified the renderer's way ({@link partIdentity}). `@number` goes through
 * `parseInt`, so `"1.5"` is 1, `"1e2"` is 1 and `"0x10"` is 16, and an absent or unparseable
 * number is NaN, which equals nothing. `@name` is read as written, and an absent one as `''`, so
 * an MSM part that carries no name matches the first MPM part that carries none either. An MPM
 * part the renderer refuses to parse ({@link isRenderableMpmPart}) is never a candidate.
 */
import type { Element } from '../../xml/XomTypes.js';
import { attribute, getAttributeValue } from '../../xml/tree.js';
import { find } from '../../prelude/index.js';

/** The two keys an MSM part is matched to an MPM part by, as the renderer reads them. */
export interface PartIdentity {
  /** `parseInt` of `@number`; NaN when the attribute is absent or no integer prefix parses. */
  readonly number: number;
  /** `@name` as written; `''` when absent, which is the renderer's reading, not a default. */
  readonly name: string;
}

/** The identity of an MSM or MPM `<part>`, read the way the renderer reads both. */
export function partIdentity(part: Element): PartIdentity {
  return {
    number: parseInt(getAttributeValue('number', part)),
    name: getAttributeValue('name', part),
  };
}

/** The attributes `Part.fromXml` refuses a `<part>` without, or with empty. */
const REQUIRED_MPM_PART_ATTRIBUTES = ['number', 'midi.channel', 'midi.port'] as const;

/**
 * Whether `Part.fromXml` parses this MPM `<part>` at all: `@number`, `@midi.channel` and
 * `@midi.port` each present and non-empty. A refused part is reported and skipped by
 * `Performance.readFrom`, so it never performs and never corresponds to an MSM part.
 *
 * [knowledge] The children are not read, and need not be: `Part.fromXml` also refuses a part
 * whose `<dated>` fails to parse, but `Dated` and `Header` parse inside `attemptParse`, and every
 * map and styleDef in them is read through its own `Result` and skipped with a report, so that
 * arm needs a `MeicoError` no parsed document raises. A failed `<header>` would leave the part
 * without a local header rather than refuse it.
 */
export function isRenderableMpmPart(part: Element): boolean {
  return REQUIRED_MPM_PART_ATTRIBUTES.every((name) => {
    const value = attribute(name, part)?.getValue();
    return value !== undefined && value !== '';
  });
}

/**
 * The candidate that performs the MSM part identified by `msm`: the first whose number equals
 * its number, else the first whose name equals its name, else null.
 *
 * Precondition: `candidates` are renderable MPM parts in document order. Numbers compare with
 * `===`, so NaN matches nothing and `-0` matches `0`. O(candidates) calls of `identityOf`.
 */
export function correspondingPart<T extends NonNullable<unknown>>(
  msm: PartIdentity,
  candidates: readonly T[],
  identityOf: (candidate: T) => PartIdentity,
): T | null {
  return (
    find(candidates, (candidate) => identityOf(candidate).number === msm.number) ??
    find(candidates, (candidate) => identityOf(candidate).name === msm.name)
  );
}
