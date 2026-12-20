import type { Element } from '../../../../xml/XomTypes.js';
import { getAttributeValue } from '../../../../xml/tree.js';
import type { Articulation } from '../../../data/articulation.js';
import { articulatedBy } from '../../../render/articulation.js';
import { readPerformedNote, writePerformedNote } from '../../../render/performedNotes.js';

/**
 * Apply `articulation` to `note`, in place: {@link articulatedBy} on the tree. Returns whether the
 * note's date moved, which the caller needs because a moved note may have to be re-sorted into
 * the map; false for a null note.
 *
 * The referenced `articulationDef` is applied first, then the local modifiers on top, so a local
 * value always wins over the def's. Within the duration block `duration` is read once, up front,
 * so `absoluteDuration`, `relativeDuration` and `absoluteDurationChange` do not compose: the last
 * one to fire simply overwrites. `absoluteDurationMs` short-circuits the entire tick-domain branch
 * (see the header on the two-phase split).
 *
 * PARITY NOTE — the `absoluteDurationChange` branch is the one place where this port knowingly
 * does not reproduce the Java reference: Java's loop there never terminates. See DELIBERATE
 * DIVERGENCE #1 at {@link articulatedBy}.
 */
export function articulateNote(articulation: Articulation, note: Element | null): boolean {
  if (note === null) return false;
  const { note: articulated, dateChanged } = articulatedBy(
    articulation,
    readPerformedNote(note, parseFloat(getAttributeValue('date', note))),
  );
  writePerformedNote(note, articulated);
  return dateChanged;
}
