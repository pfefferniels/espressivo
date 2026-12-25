/**
 * The two transformers pass one of ornamentation applies to an ornament's chords: the dynamics
 * gradient and the temporal spread, each written as markers onto the score entries, added to a
 * marker a note already carries.
 */
import { describe, it, expect } from 'vitest';
import { NoteOffShift } from '../../../src/mpm/read/frame.js';
import { ScoreEntry } from '../../../src/mpm/render/ornamentScore.js';
import { readable } from '../../../src/fields/read.js';
import {
  applyGradient,
  spreadChords,
  type MarkerField,
  type ResolvedSpread,
} from '../../../src/mpm/render/ornamentTransformers.js';
import { attributeList, msmEntryOf } from '../../support/msmMaps.js';

/** A score entry of one `<note>` carrying `attributes`. */
function note(attributes: Record<string, string> = {}): ScoreEntry {
  return new ScoreEntry(msmEntryOf(`<note${attributeList(attributes)}/>`));
}

/** The marker `field` of every entry of `entries`, null where one has none. */
function markers(entries: readonly ScoreEntry[], field: MarkerField): (number | null)[] {
  return entries.map((n) => readable(n.entry[field]));
}

/** Three single-note chords. */
function three(): [ScoreEntry, ScoreEntry, ScoreEntry] {
  return [note(), note(), note()];
}

describe('applyGradient', () => {
  it('ramps linearly over the chords, scaled', () => {
    // the "arpeggio" of the reference fixture at date 1440: -1..1 at scale 2
    const notes = three();
    applyGradient(
      notes.map((n) => [n]),
      { from: -1, to: 1 },
      2,
    );
    expect(markers(notes, 'ornamentDynamics')).toEqual([-2, 0, 2]);
  });

  it.each([
    ['a constant offset for equal endpoints', { from: 5, to: 5 }, 1, [5, 5, 5]],
    ['the whole ramp scaled down', { from: -4, to: 4 }, 0.5, [-2, 0, 2]],
    // what an ornament without @scale does: its scale reads as 0
    ['zero at scale 0', { from: -1, to: 1 }, 0, [0, 0, 0]],
  ])('gives %s', (_, gradient, scale, expected) => {
    const notes = three();
    applyGradient(
      notes.map((n) => [n]),
      gradient,
      scale,
    );
    expect(markers(notes, 'ornamentDynamics')).toEqual(expected);
  });

  it('gives a single chord the end of the ramp', () => {
    const only = note();
    applyGradient([[only]], { from: -1, to: 3 }, 2);
    expect(markers([only], 'ornamentDynamics')).toEqual([6]);
  });

  it('gives every note of a chord the same value', () => {
    const [low, mid, high] = three();
    applyGradient([[low], [mid, high]], { from: 0, to: 10 }, 1);
    expect(markers([low, mid, high], 'ornamentDynamics')).toEqual([0, 10, 10]);
  });

  it('adds to the value a note carries, and does nothing for no chords', () => {
    const carrying = note({ 'ornament.dynamics': '5' });
    applyGradient([[carrying]], { from: 2, to: 2 }, 1);
    applyGradient([], { from: 2, to: 2 }, 1);
    expect(markers([carrying], 'ornamentDynamics')).toEqual([7]);
  });
});

describe('spreadChords', () => {
  const spread = (overrides: Partial<ResolvedSpread>): ResolvedSpread => ({
    start: 0,
    length: 0,
    clock: 'ticks',
    intensity: 1,
    noteOffShift: NoteOffShift.False,
    ...overrides,
  });
  const singles = (notes: readonly ScoreEntry[]) => notes.map((n) => [n]);

  it('spreads the chords evenly over the frame at intensity 1', () => {
    // the "arpeggio" of the reference fixture: frame.start -22, frameLength 44
    const notes = three();
    spreadChords(singles(notes), spread({ start: -22, length: 44 }));
    expect(markers(notes, 'ornamentDateOffset')).toEqual([-22, 0, 22]);
    expect(markers(notes, 'ornamentMillisecondsDateOffset')).toEqual([null, null, null]);
  });

  it('bends the spacing by the intensity, on the millisecond markers on that clock', () => {
    // the "spreadMs" of the reference fixture: 0^2 * 60 - 30, 0.5^2 * 60 - 30, and the last at
    // the frame's end
    const notes = three();
    spreadChords(
      singles(notes),
      spread({ start: -30, length: 60, intensity: 2, clock: 'milliseconds' }),
    );
    expect(markers(notes, 'ornamentMillisecondsDateOffset')).toEqual([-30, -15, 30]);
    expect(markers(notes, 'ornamentDateOffset')).toEqual([null, null, null]);
  });

  it('places a single chord at the end of the frame, and does nothing for no chords', () => {
    const only = note();
    spreadChords([[only]], spread({ start: 10, length: 40 }));
    spreadChords([], spread({ start: 10, length: 40 }));
    expect(markers([only], 'ornamentDateOffset')).toEqual([50]);
  });

  it('gives the first of several chords no offset at an intensity below 0, which has none', () => {
    const notes = three();
    spreadChords(singles(notes), spread({ length: 100, intensity: -1 }));
    expect(notes.map((n) => n.entry.ornamentDateOffset)).toEqual([null, 200, 100]);
  });

  it('gives every note of a chord the same offset', () => {
    const [a, b, c] = three();
    spreadChords([[a], [b, c]], spread({ start: -20, length: 40 }));
    expect(markers([a, b, c], 'ornamentDateOffset')).toEqual([-20, 20, 20]);
  });

  it('adds to the offset a note carries', () => {
    const carrying = note({ 'ornament.date.offset': '10' });
    spreadChords([[carrying]], spread({ start: 5 }));
    expect(markers([carrying], 'ornamentDateOffset')).toEqual([15]);
  });

  it('touches no note-off without a note-off shift', () => {
    const notes = three();
    spreadChords(singles(notes), spread({ start: -22, length: 44 }));
    expect(notes.map((n) => n.entry.ornamentNoteoffShift)).toEqual([null, null, null]);
    expect(markers(notes, 'ornamentDuration')).toEqual([null, null, null]);
  });

  it('marks every note under noteoff.shift="true"', () => {
    const notes = three();
    spreadChords(
      singles(notes),
      spread({ start: -30, length: 60, noteOffShift: NoteOffShift.True }),
    );
    expect(notes.map((n) => n.entry.ornamentNoteoffShift)).toEqual(['true', 'true', 'true']);
    expect(markers(notes, 'ornamentDuration')).toEqual([null, null, null]);
  });

  it('ends each chord where the next begins under noteoff.shift="monophonic"', () => {
    const notes = three();
    spreadChords(singles(notes), spread({ length: 60, noteOffShift: NoteOffShift.Monophonic }));
    expect(markers(notes, 'ornamentDateOffset')).toEqual([0, 30, 60]);
    // the last keeps its own duration
    expect(markers(notes, 'ornamentDuration')).toEqual([30, 30, null]);
  });

  it('writes a monophonic duration on the millisecond markers on that clock', () => {
    const [first, second] = three();
    spreadChords(
      [[first], [second]],
      spread({ length: 100, clock: 'milliseconds', noteOffShift: NoteOffShift.Monophonic }),
    );
    expect(markers([first], 'ornamentMillisecondsDuration')).toEqual([100]);
    expect(markers([first], 'ornamentDuration')).toEqual([null]);
  });

  it('gives a single monophonic chord no duration', () => {
    const only = note();
    spreadChords([[only]], spread({ length: 50, noteOffShift: NoteOffShift.Monophonic }));
    expect(markers([only], 'ornamentDateOffset')).toEqual([50]);
    expect(markers([only], 'ornamentDuration')).toEqual([null]);
  });
});
