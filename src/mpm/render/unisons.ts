/**
 * Unisons in an ornament over score notes: two or more notes of one pitch at one date, which the
 * score writes as separate notes (two voices, two layers or two parts meeting on a note) and an
 * instrument plays as ONE key. An arpeggio orders keys, so a unison takes one slot in it.
 *
 * The reference gives every note its own slot. For a pitch-ordered arpeggio that means two
 * notes the ordering cannot tell apart are put one after the other in whatever order the parts
 * and the score happen to list them, and the key is struck twice: once at each slot's onset,
 * with each slot's share of the dynamics gradient. With an id list the same happens when both
 * notes are named, and when only one is, the one left out stays at the written onset while the
 * named one moves. PARITY.md §1 records the fix and why it moves no reference byte.
 *
 * Both functions here only regroup: they return new arrays of the entries they were given (or,
 * for an id list, of the entries found in the scores), write nothing, and leave every note that
 * shares its key with no other exactly where the reference put it, in a slot of its own.
 */
import { numberOrNaN } from '../../fields/read.js';
import type { OrnamentScore, ScoreEntry } from './ornamentScore.js';

/**
 * The key a note strikes, as its date and pitch, or null for a note without a readable
 * `midi.pitch` or `date`, which is in unison with nothing: such a note keeps a slot of its own,
 * as in the reference.
 *
 * The date is part of the key because "the notes at the ornament's date" are not always at it:
 * `OrnamentScore.at` answers a date a score does not carry with its next entry, as meico does,
 * so the pool can hold a later note of a part that is silent at the date.
 */
function keyOf(note: ScoreEntry): string | null {
  const pitch = numberOrNaN(note.entry.midiPitch);
  const date = numberOrNaN(note.entry.date);
  return Number.isFinite(pitch) && Number.isFinite(date) ? `${date} ${pitch}` : null;
}

/**
 * `notes` as the keys they strike: one chord per key (date and pitch), holding every note of
 * that key, in the order each key is first met. Within a chord the notes keep the order they
 * were given in. O(notes).
 *
 * Used where an ornament pools every note at its date: the caller sorts the chords by pitch
 * afterwards, and since no two chords at one date share a pitch, that sort has no unison to
 * break by part and document order.
 */
export function unisonChords(notes: readonly ScoreEntry[]): ScoreEntry[][] {
  const chords: ScoreEntry[][] = [];
  const byKey = new Map<string, ScoreEntry[]>();
  for (const note of notes) {
    const key = keyOf(note);
    const chord = key === null ? undefined : byKey.get(key);
    if (chord !== undefined) {
      chord.push(note);
      continue;
    }
    const opened = [note];
    chords.push(opened);
    if (key !== null) byKey.set(key, opened);
  }
  return chords;
}

/**
 * The notes an explicit `note.order` id list names, as the keys they strike, in the order the
 * list names them: each named note brings every note of `scores` it is in unison with (same
 * `date`, same pitch) into its slot, whether the list names that note too or not.
 *
 * A note the list names again, directly or through a unison, stays in the slot of its first
 * mention, so no note is placed twice. That also settles the degenerate case of an id written
 * twice in the list: the reference gave it two slots, and the spread adds the second
 * offset onto the first.
 *
 * The unison partners are looked up in `scores`, the scores the ornament reaches: a global
 * ornament finds them in every part, a part's own ornament in that part only.
 * O(named × entries at their dates).
 */
export function listedUnisonChords(
  named: readonly ScoreEntry[],
  scores: readonly OrnamentScore[],
): ScoreEntry[][] {
  const chords: ScoreEntry[][] = [];
  const placed = new Set<ScoreEntry>();
  for (const note of named) {
    if (placed.has(note)) continue;
    const chord = [note, ...partnersOf(note, scores).filter((partner) => !placed.has(partner))];
    for (const member of chord) placed.add(member);
    chords.push(chord);
  }
  return chords;
}

/** Every other note of `scores` on `note`'s key, in score and index order. */
function partnersOf(note: ScoreEntry, scores: readonly OrnamentScore[]): ScoreEntry[] {
  const key = keyOf(note);
  if (key === null) return [];
  const date = numberOrNaN(note.entry.date);
  return scores.flatMap((score) =>
    score
      .at(date)
      .filter(
        (other) => other !== note && other.entry.localName === 'note' && keyOf(other) === key,
      ),
  );
}
