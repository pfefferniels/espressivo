/**
 * Which children of an `<ornamentDef>` the renderer performs.
 *
 * `OrnamentDef.parseData` walks every child and builds a transformer for each `<temporalSpread>`
 * and each `<dynamicsGradient>` it meets, overwriting the one it built before. Of several
 * children of one name the LAST is therefore performed and every earlier one is dead: it is
 * parsed, and its malformed values reported, but nothing reads the result. The expression
 * estimates and the comparison read the performed child through {@link performedTransformer}.
 */
import type { Element } from '../../xml/XomTypes.js';
import { isNonEmpty, last } from '../../prelude/index.js';

/** The two transformer children an `<ornamentDef>` can carry, by local name. */
export type OrnamentTransformerName = 'temporalSpread' | 'dynamicsGradient';

/**
 * The `<name>` child of `ornamentDef` the renderer performs, or null when it has none.
 *
 * Children are matched by local name in any namespace, as the renderer matches them. Of several,
 * the last in document order. O(children of `ornamentDef`).
 */
export function performedTransformer(
  ornamentDef: Element,
  name: OrnamentTransformerName,
): Element | null {
  const children = ornamentDef.getChildElements(name).toArray();
  return isNonEmpty(children) ? last(children) : null;
}
