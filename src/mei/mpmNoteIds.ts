import type { Attribute, Element } from '../xml/XomTypes.js';
import { attribute, descendantElements, requireAttribute } from '../xml/tree.js';
import { insertionIndexBy } from '../prelude/seq.js';

/**
 * Repairing MPM `noteid` references after MSM repetitions have been resolved. Lives under
 * `src/mei/` because only the MEI→MSM/MPM path produces the note-id chain it consumes.
 *
 * Port of `meico.mei.Helper.updateMpmNoteidsAfterResolvingRepetitions`.
 * @author Axel Berndt
 */

/**
 * `GenericMap.applySequencingMap()` copies articulation elements without renumbering their
 * `noteid`, so the copies all point at the original note. This walks the mapping returned by
 * meico's `Msm.resolveRepetitions()` and repoints them. The map mutates in place.
 *
 * `noteIdMappings` is a chain, not a lookup table: it maps each note id to the id its next
 * copy received. For each key in iteration order, the elements whose `noteid` is `#key` at that
 * moment are taken in document order: the first keeps the original id, and the n-th gets the id
 * found after n-1 steps along the chain, until the chain ends. A rewrite made for one key is
 * seen by the keys after it.
 *
 * O(n log n + k + r·g) for n elements under the map, k keys, r rewrites and g the largest
 * number of elements sharing one `noteid`.
 *
 * @param noteIdMappings note id → id of the next copy of that note
 */
export function updateMpmNoteidsAfterResolvingRepetitions(
  map: { getXml(): Element },
  noteIdMappings: Map<string, string>,
): void {
  const byNoteid = new NoteidIndex(map.getXml());

  for (const key of noteIdMappings.keys()) {
    let current: string | undefined = key;
    // one occurrence keeps the original id
    for (const occurrence of byNoteid.withValue(`#${key}`).slice(1)) {
      // the chain ends where a note has no further copy
      current = noteIdMappings.get(current);
      if (current === undefined) break;
      byNoteid.repoint(occurrence, `#${current}`);
    }
  }
}

/** an element carrying a `noteid`, and its place in document order */
interface Occurrence {
  readonly noteid: Attribute;
  readonly position: number;
}

/**
 * The `noteid` attributes under a root, grouped by value, each group in document order, kept
 * current as values are rewritten through {@link NoteidIndex.repoint}.
 *
 * Invariant: `groups.get(v)` holds exactly the occurrences whose `noteid` is `v`, sorted by
 * `position`.
 */
class NoteidIndex {
  private readonly groups = new Map<string, Occurrence[]>();

  /** O(n log n) in the size of `root`'s subtree */
  constructor(root: Element) {
    const carriers = descendantElements(root, (e) => attribute('noteid', e) !== null);
    for (const [position, e] of carriers.entries())
      this.insert({ noteid: requireAttribute('noteid', e), position });
  }

  /** the occurrences whose `noteid` is `value`, in document order; a snapshot */
  withValue(value: string): Occurrence[] {
    return [...(this.groups.get(value) ?? [])];
  }

  /** set an occurrence's `noteid` to `value`. O(g) for g occurrences sharing either value. */
  repoint(occurrence: Occurrence, value: string): void {
    const group = this.groups.get(occurrence.noteid.getValue());
    if (group !== undefined) group.splice(group.indexOf(occurrence), 1);
    occurrence.noteid.setValue(value);
    this.insert(occurrence);
  }

  private insert(occurrence: Occurrence): void {
    const value = occurrence.noteid.getValue();
    const group = this.groups.get(value);
    if (group === undefined) this.groups.set(value, [occurrence]);
    else {
      const at = insertionIndexBy(group, (o) => o.position, occurrence.position);
      group.splice(at, 0, occurrence);
    }
  }
}
