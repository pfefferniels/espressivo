/**
 * The two transformers an ornament definition applies to the chords of one ornament in pass one
 * of ornamentation: the dynamics gradient, which writes `ornament.dynamics`, and the temporal
 * spread, which writes the onset, duration and note-off markers. Both write onto the entries of
 * the scores pass one works on (`ornamentScore.ts`) and add to any marker a note already
 * carries, so several transformers stack. Passes two and three (`ornamentation.ts`) fold the
 * markers in.
 *
 * Floating-point operation order here feeds rendered velocity and timing: do not reassociate it.
 */
import { head, isNonEmpty, last } from '../../prelude/index.js';
import { readable } from '../../fields/read.js';
import { NoteOffShift, type FrameClock } from '../read/frame.js';
import type { GradientEndpoints } from '../read/ornament.js';
import { writtenNumber, type ScoreEntry } from './ornamentScore.js';

/** The chords of one ornament, in playing order, each the notes it strikes together. */
export type Chords = readonly (readonly ScoreEntry[])[];

/** A numeric marker a transformer writes, by its field. */
export type MarkerField =
  | 'ornamentDynamics'
  | 'ornamentDateOffset'
  | 'ornamentDuration'
  | 'ornamentMillisecondsDateOffset'
  | 'ornamentMillisecondsDuration'
  | 'ornamentMillisecondsFromendOffset';

/**
 * `amount` added to the marker `field` of `note`, as meico adds to an attribute: the number it
 * carries plus `amount`, or `amount` where it carries none. A sum that is not finite is not
 * written, so the note stays where it is: a negative `@intensity` sends the first of several
 * chords to infinity. O(1).
 */
export function addToMarker(note: ScoreEntry, field: MarkerField, amount: number): void {
  const existing = readable(note.entry[field]);
  const sum = existing === null ? amount : amount + existing;
  if (Number.isFinite(sum)) note.write({ [field]: writtenNumber(sum) });
}

/**
 * Ramp `ornament.dynamics` across `chords` from `gradient.from · scale` to `gradient.to · scale`,
 * adding to the value a note already carries: chord `n` of `k > 1` gets
 * `scale·(to − from)/(k − 1)·n + from·scale`. A single chord gets `to · scale`, the end of the
 * ramp. Nothing for no chords. O(notes).
 */
export function applyGradient(chords: Chords, gradient: GradientEndpoints, scale: number): void {
  if (!isNonEmpty(chords)) return;
  if (chords.length > 1) {
    const constFac = (scale * (gradient.to - gradient.from)) / (chords.length - 1);
    const fromVelocity = gradient.from * scale;
    for (const [n, chord] of chords.entries()) addDynamics(constFac * n + fromVelocity, chord);
  } else addDynamics(gradient.to * scale, head(chords));
}

/** `ornament.dynamics` of every note of `chord` raised by `amount`, or set to it. */
function addDynamics(amount: number, chord: readonly ScoreEntry[]): void {
  for (const note of chord) addToMarker(note, 'ornamentDynamics', amount);
}

/** A temporal spread with its frame resolved to numbers on one clock. */
export interface ResolvedSpread {
  /** Where the first chord lands, relative to the note's own onset. */
  readonly start: number;
  /** How far after `start` the last chord lands; not negative. */
  readonly length: number;
  readonly clock: FrameClock;
  /** The exponent that bends the spacing of the chords between: 1 is even. */
  readonly intensity: number;
  readonly noteOffShift: NoteOffShift;
}

/** The markers a spread writes, by the field each is held in. */
interface SpreadMarkers {
  /** A chord's onset offset. */
  readonly date: MarkerField;
  /** A chord's duration, under `noteoff.shift="monophonic"`. */
  readonly duration: MarkerField;
}

/** The markers a spread writes on each clock. */
const MARKERS: Readonly<Record<FrameClock, SpreadMarkers>> = {
  ticks: { date: 'ornamentDateOffset', duration: 'ornamentDuration' },
  milliseconds: {
    date: 'ornamentMillisecondsDateOffset',
    duration: 'ornamentMillisecondsDuration',
  },
};

/**
 * Spread `chords` over `spread`'s frame: chord `i` of `n` is offset by
 * `(i / (n − 1))^intensity · length + start`, the last by `start + length`, each offset added to
 * one the note already carries. Under `noteoff.shift="true"` every note is marked to keep its
 * duration; under `"monophonic"` each chord's notes end where the next chord begins. Nothing for
 * no chords. O(notes).
 */
export function spreadChords(chords: Chords, spread: ResolvedSpread): void {
  if (!isNonEmpty(chords)) return;
  let previous: readonly ScoreEntry[] | null = null;
  // Every chord but the last, which is written afterwards at the frame's far end. With one
  // chord `lastIndex` is 0, the first step breaks, and the division by zero never happens.
  const lastIndex = chords.length - 1;
  for (const [i, chord] of chords.entries()) {
    if (i === lastIndex) break;
    const dateOffset = Math.pow(i / lastIndex, spread.intensity) * spread.length + spread.start;
    previous = offsetChord(spread, dateOffset, chord, previous);
  }
  offsetChord(spread, spread.start + spread.length, last(chords), previous);
}

/**
 * One chord's onset offset written in the markers of `spread`'s clock, and the note-offs that
 * follow from it.
 * @returns the chord itself where the next call shortens it (monophonic), otherwise null
 */
function offsetChord(
  spread: ResolvedSpread,
  dateOffset: number,
  chord: readonly ScoreEntry[],
  previous: readonly ScoreEntry[] | null,
): readonly ScoreEntry[] | null {
  const markers = MARKERS[spread.clock];
  for (const note of chord) addToMarker(note, markers.date, dateOffset);
  switch (spread.noteOffShift) {
    case NoteOffShift.False:
      return null;
    case NoteOffShift.True:
      markNoteOffShift(chord);
      return null;
    case NoteOffShift.Monophonic:
      if (previous !== null) endWhereNextBegins(previous, dateOffset, markers);
      return chord;
  }
}

/** Every note of `chord` marked to keep its duration (`ornament.noteoff.shift="true"`). */
export function markNoteOffShift(chord: readonly ScoreEntry[]): void {
  for (const note of chord) note.write({ ornamentNoteoffShift: 'true' });
}

/**
 * Each note of `chord` that carries an onset offset in `markers.date` made to last until
 * `nextOffset`: its `markers.duration` set to `nextOffset` less that offset.
 * O(notes).
 */
export function endWhereNextBegins(
  chord: readonly ScoreEntry[],
  nextOffset: number,
  markers: SpreadMarkers,
): void {
  for (const note of chord) {
    const offset = readable(note.entry[markers.date]);
    if (offset === null) continue;
    note.write({ [markers.duration]: writtenNumber(nextOffset - offset) });
  }
}
