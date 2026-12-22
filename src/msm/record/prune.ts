/**
 * The prunings of the MSM record: of its empty maps, which the MEI converter's cleanup makes, and
 * of its rests, for an application that wants none.
 *
 * Port of meico.msm.Msm's `deleteEmptyMaps` and `removeRests`, over the record.
 */
import { filterMap } from '../../prelude/index.js';
import type { MsmDatedRecord, MsmEntryRecord, MsmMapRecord, MsmRecord } from './document.js';

/**
 * `msm` with each map as `kept` keeps it: changed, or removed where `kept` answers null.
 * O(maps) calls of `kept`.
 */
function pruned(msm: MsmRecord, kept: (map: MsmMapRecord) => MsmMapRecord | null): MsmRecord {
  const dated = (node: MsmDatedRecord | null): MsmDatedRecord | null =>
    node === null ? null : { ...node, maps: filterMap(node.maps, kept) };
  return {
    ...msm,
    global: msm.global === null ? null : { ...msm.global, dated: dated(msm.global.dated) },
    parts: msm.parts.map((part) => ({ ...part, dated: dated(part.dated) })),
  };
}

/** True where `localName` names a map, as meico's `contains(local-name(), 'Map')` tells one. */
function namesMap(localName: string): boolean {
  return localName.includes('Map');
}

/**
 * `msm` without every map and entry, at any depth, whose local name contains `Map` and that holds
 * no entry or child in `msm`. One pass over what `msm` holds: a map that holds nothing but maps
 * this removes is kept, empty.
 *
 * Postcondition: a new record, sharing each entry it keeps that holds no children; `msm` as it
 * was. O(nodes).
 */
export function deleteEmptyMaps(msm: MsmRecord): MsmRecord {
  const entry = (node: MsmEntryRecord): MsmEntryRecord | null => {
    if (node.children.length > 0) return { ...node, children: filterMap(node.children, entry) };
    return namesMap(node.localName) ? null : node;
  };
  return pruned(msm, (node) =>
    namesMap(node.localName) && node.entries.length === 0
      ? null
      : { ...node, entries: filterMap(node.entries, entry) },
  );
}

/**
 * `msm` without every map and entry, at any depth, named `rest`, and what it holds.
 *
 * Postcondition: a new record, sharing each entry it keeps that holds no children; `msm` as it
 * was. O(nodes).
 */
export function removeRests(msm: MsmRecord): MsmRecord {
  const entry = (node: MsmEntryRecord): MsmEntryRecord | null => {
    if (node.localName === 'rest') return null;
    return node.children.length === 0
      ? node
      : { ...node, children: filterMap(node.children, entry) };
  };
  return pruned(msm, (node) =>
    node.localName === 'rest' ? null : { ...node, entries: filterMap(node.entries, entry) },
  );
}
