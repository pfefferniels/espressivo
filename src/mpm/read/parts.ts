/**
 * Which MPM `<part>` performs an MSM `<part>`: `Performance.getCorrespondingPart`, the one
 * matching rule the renderer, the expression estimates and the comparison all use.
 *
 * Both sides are identified the renderer's way, the MSM part by {@link partIdentity} and the MPM
 * part by the record's `partIdentityOf` (`src/mpm/record/view.ts`). `@number` goes through
 * `parseInt`, so `"1.5"` is 1, `"1e2"` is 1 and `"0x10"` is 16, and an absent or unparseable
 * number is NaN, which equals nothing. `@name` is read as written, and an absent one as `''`, so
 * an MSM part that carries no name matches the first MPM part that carries none either. An MPM
 * part the renderer does not render (`isRenderablePart`) is never a candidate.
 */
import type { Element } from '../../xml/XomTypes.js';
import { getAttributeValue } from '../../xml/tree.js';
import { INTEGER_CODEC } from '../../xml/attributeTable.js';
import { find } from '../../prelude/index.js';
import { decodeField, type Field } from '../../fields/fields.js';
import { parsedInteger } from '../../fields/read.js';
import type { MsmPartRecord } from '../../msm/record/document.js';

/** The two keys an MSM part is matched to an MPM part by, as the renderer reads them. */
export interface PartIdentity {
  /** `parseInt` of `@number`; NaN when the attribute is absent or no integer prefix parses. */
  readonly number: number;
  /** `@name` as written; `''` when absent, which is the renderer's reading, not a default. */
  readonly name: string;
}

/** The identity of an MSM part record, read the way the renderer reads it. O(text). */
export function msmPartIdentity(part: Pick<MsmPartRecord, 'number' | 'name'>): PartIdentity {
  return { number: parsedInteger(part.number) ?? NaN, name: part.name ?? '' };
}

/**
 * The identity of an MSM `<part>` element, by {@link msmPartIdentity}'s rule: the reading of the
 * class surface, which holds a tree. O(attributes).
 */
export function partIdentity(part: Element): PartIdentity {
  // `getAttributeValue` answers `''` for an absent attribute, which reads as no number and no
  // name, as an absent field does.
  const number: Field<number> = decodeField(INTEGER_CODEC, getAttributeValue('number', part));
  return msmPartIdentity({ number, name: getAttributeValue('name', part) });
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
