/**
 * The two transformers an ornament definition applies to the chords of one ornament in pass one
 * of ornamentation: the dynamics gradient, which writes `ornament.dynamics`, and the temporal
 * spread, which writes the onset, duration and note-off markers. Both write onto note elements
 * of the score clone the render owns (RULE I1) and add to any marker a note already carries, so
 * several transformers stack. Passes two and three (`ornamentation.ts`) fold the markers in.
 *
 * Floating-point operation order here feeds rendered velocity and timing: do not reassociate it.
 */
import { Attribute, type Element } from '../../../xml/XomTypes.js';
import { attribute } from '../../../xml/tree.js';
import { head, isNonEmpty, last } from '../../../prelude/index.js';
import { NoteOffShift, type FrameClock } from '../../read/frame.js';
import type { GradientEndpoints } from '../../read/ornament.js';

/** The chords of one ornament, in playing order, each the notes it strikes together. */
export type Chords = readonly (readonly Element[])[];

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
function addDynamics(amount: number, chord: readonly Element[]): void {
  for (const note of chord) {
    const existing = attribute('ornament.dynamics', note);
    if (existing !== null) existing.setValue(String(amount + parseFloat(existing.getValue())));
    else note.addAttribute(new Attribute('ornament.dynamics', String(amount)));
  }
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

/** The markers a spread writes on each clock: a chord's onset offset and its duration. */
const MARKERS: Readonly<Record<FrameClock, { readonly date: string; readonly duration: string }>> =
  {
    ticks: { date: 'ornament.date.offset', duration: 'ornament.duration' },
    milliseconds: {
      date: 'ornament.milliseconds.date.offset',
      duration: 'ornament.milliseconds.duration',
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
  let previous: readonly Element[] | null = null;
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
  chord: readonly Element[],
  previous: readonly Element[] | null,
): readonly Element[] | null {
  const markers = MARKERS[spread.clock];
  for (const note of chord) {
    const existing = attribute(markers.date, note);
    if (existing !== null) existing.setValue(String(dateOffset + parseFloat(existing.getValue())));
    else note.addAttribute(new Attribute(markers.date, String(dateOffset)));
  }
  switch (spread.noteOffShift) {
    case NoteOffShift.False:
      return null;
    case NoteOffShift.True:
      for (const note of chord) note.addAttribute(new Attribute('ornament.noteoff.shift', 'true'));
      return null;
    case NoteOffShift.Monophonic:
      if (previous !== null) endWhereNextBegins(previous, dateOffset, markers);
      return chord;
  }
}

/** Each note of `chord` that carries an onset offset made to last until `nextOffset`. */
function endWhereNextBegins(
  chord: readonly Element[],
  nextOffset: number,
  markers: { readonly date: string; readonly duration: string },
): void {
  for (const note of chord) {
    const offset = attribute(markers.date, note);
    if (offset === null) continue;
    const duration = String(nextOffset - parseFloat(offset.getValue()));
    const existing = attribute(markers.duration, note);
    if (existing !== null) existing.setValue(duration);
    else note.addAttribute(new Attribute(markers.duration, duration));
  }
}
