/**
 * The tempo pass: a `<tempoMap>` read from its record, and the performed notes timed in
 * milliseconds under it.
 *
 * Port of meico.mpm.elements.maps.TempoMap's reading and rendering.
 */
import {
  elementAt,
  lowerBoundBy,
  optionAt,
  replay,
  reporting,
  type Report,
  type Reported,
} from '../../prelude/index.js';
import type { MapRecord, TempoRecord } from '../record/document.js';
import { levelText, parsedNumber } from '../../fields/read.js';
import type { OrderedEntry } from '../record/view.js';
import {
  resolveTempo,
  tempoAt,
  type ConstantTempo,
  type Tempo,
  type TempoLevel,
  type TransitioningTempo,
} from '../data/tempo.js';
import { levelValue, mapReadingOf, nextDatesOf } from './mapReading.js';
import type { RenderScope } from './scope.js';
import {
  doneAll,
  revise,
  type PerformedNote,
  type PerformedNotes,
  type Revision,
} from './performedNotes.js';

/** A `<tempoMap>` as the tempo pass reads it. */
export interface TempoInstructions {
  /** How many entries the map indexes, of any kind: a map of none times notes at 100 bpm. */
  readonly size: number;
  /**
   * Per indexed entry, in order, its tempo and what reading it reported: null for an entry that
   * is no `<tempo>` or lacks `@bpm` or `@beatLength`. The pass reports an entry's reading each
   * time it reads it.
   */
  readonly tempos: readonly Reported<Tempo | null>[];
}

const NO_TEMPO: Reported<Tempo | null> = { value: null, reports: [] };

/** One `<tempo>` resolved under the style named `styleName`, or null where unreadable. */
function tempoOf(
  tempo: TempoRecord,
  entry: OrderedEntry,
  endDate: number,
  styleName: string | null,
  scope: RenderScope,
  report: Report,
): Tempo | null {
  const beatLength = parsedNumber(tempo.beatLength);
  if (tempo.bpm === null || beatLength === null) return null;
  const level = (field: number | string): TempoLevel => ({
    text: levelText(field),
    value: levelValue(field, 'tempo', styleName, scope, report),
  });
  const bpm = level(tempo.bpm);
  const transitionTo = tempo.transitionTo === null ? null : level(tempo.transitionTo);
  return resolveTempo(
    { startDate: entry.date, endDate, beatLength },
    bpm,
    transitionTo,
    parsedNumber(tempo.meanTempoAt),
  );
}

/**
 * `map` read for the tempo pass under `scope`: each `<tempo>`'s span runs to the next one's
 * date, and its levels resolve under the style in scope at it. O(entries² + entries × styles).
 */
export function readTempoInstructions(map: MapRecord, scope: RenderScope): TempoInstructions {
  const { entries, styleNames } = mapReadingOf(map);
  const ends = nextDatesOf(entries, 'tempo');
  return {
    size: entries.length,
    tempos: entries.map((entry, index) => {
      const { instruction } = entry;
      if (instruction.kind !== 'tempo') return NO_TEMPO;
      return reporting((report) =>
        tempoOf(
          instruction,
          entry,
          elementAt(ends, index, 'tempo span end'),
          optionAt(styleNames, index, 'style in scope'),
          scope,
          report,
        ),
      );
    }),
  };
}

/** A tempo instruction the pass has read, and the milliseconds at its start. */
interface TimedTempo {
  readonly tempo: Tempo;
  readonly startDateMilliseconds: number;
}

/** A note waiting for the instruction its end falls under. */
interface PendingEnd {
  readonly row: number;
  readonly endDate: number;
}

// [knowledge] meico reads a performed onset with `parseFloat` of the attribute's value, and the
// value of an absent attribute is the empty string, so an entry without `date.perf` is timed at
// NaN. Every map a render collects is seeded with one; an entry without one reaches here only
// through a map the caller did not seed.
function performedOnset(note: PerformedNote): number {
  return note.datePerf ?? NaN;
}

/** Milliseconds of `date` ticks at meico's default of 100 bpm, a quarter a beat. */
function millisecondsWithoutTempo(date: number, ppq: number): number {
  return (600.0 * date) / ppq;
}

/** Milliseconds from a constant tempo's start to `date`. */
function millisecondsAtConstantTempo(date: number, ppq: number, tempo: ConstantTempo): number {
  return (15000.0 * (date - tempo.startDate)) / (tempo.bpm * tempo.beatLength * ppq);
}

/**
 * Milliseconds from a transition's start to `date`: Simpson's rule over the inverse tempo, one
 * pair of intervals per sixteenth.
 *
 * RENDERING MATH — meico's, term for term; reordering a sum changes the last bits.
 */
function millisecondsInTransition(date: number, ppq: number, tempo: TransitioningTempo): number {
  let N = 2.0 * Math.floor((date - tempo.startDate) / (ppq / 4));
  if (N === 0.0) N = 2.0;
  const n = N / 2.0;
  const x = (date - tempo.startDate) / N;
  const resultConst = ((date - tempo.startDate) * 5000.0) / (N * tempo.beatLength * ppq);
  let resultSum = 1.0 / tempo.bpm + 1.0 / tempoAt(tempo, date);
  for (let k = 1; k < n; ++k) resultSum += 2.0 / tempoAt(tempo, tempo.startDate + 2 * k * x);
  for (let k = 1; k <= n; ++k) resultSum += 4.0 / tempoAt(tempo, tempo.startDate + (2 * k - 1) * x);
  return resultConst * resultSum;
}

/**
 * Milliseconds from `tempo`'s start to `date` under it, or from tick 0 at 100 bpm where `tempo`
 * is null. O(sixteenths in the span) for a transition, O(1) otherwise.
 */
export function computeDiffTiming(date: number, ppq: number, tempo: Tempo | null): number {
  if (tempo === null) return millisecondsWithoutTempo(date, ppq);
  return tempo.kind === 'constant'
    ? millisecondsAtConstantTempo(date, ppq, tempo)
    : millisecondsInTransition(date, ppq, tempo);
}

/** A row timed at 100 bpm: its onset, and its end where it has a performed duration. */
function timedWithoutTempo(timed: Revision, ppq: number): Revision {
  const note = timed.row;
  const date = performedOnset(note);
  timed.set('millisecondsDate', millisecondsWithoutTempo(date, ppq));
  if (note.durationPerf === null) return timed;
  const endDate = date + note.durationPerf;
  return timed.set('millisecondsDateEnd', millisecondsWithoutTempo(endDate, ppq));
}

/**
 * A row in a scope with no tempo map: its performed dates are its millisecond dates, one tick a
 * millisecond, and a row with a performed duration gets the end it implies.
 */
function untimed(timed: Revision): Revision {
  const { datePerf, dateEndPerf, durationPerf } = timed.row;
  if (datePerf !== null) timed.set('millisecondsDate', datePerf);
  if (dateEndPerf !== null) return timed.set('millisecondsDateEnd', dateEndPerf);
  if (durationPerf === null || datePerf === null) return timed;
  const dateEnd = datePerf + durationPerf;
  return timed.set('dateEndPerf', dateEnd).set('millisecondsDateEnd', dateEnd);
}

/** Milliseconds of `date` along `timed` from its start, its tempo carried on outside its span. */
function millisecondsAlong(date: number, ppq: number, timed: TimedTempo): number {
  return computeDiffTiming(date, ppq, timed.tempo) + timed.startDateMilliseconds;
}

/**
 * Milliseconds of performed date `date` under the first of `read` whose span ends at or after
 * it: along that instruction, or at 100 bpm from tick 0 where `date` is not after its start
 * (before the first instruction, or past one that does not read).
 *
 * Precondition: `read` is non-empty, in map order, and `date` is not after its last one's span.
 * O(log read + sixteenths spanned).
 */
function millisecondsAt(date: number, ppq: number, read: readonly TimedTempo[]): number {
  const timed = elementAt(
    read,
    lowerBoundBy(read, (t) => t.tempo.endDate, date),
    'tempo in force',
  );
  return date <= timed.tempo.startDate
    ? computeDiffTiming(date, ppq, null)
    : millisecondsAlong(date, ppq, timed);
}

/**
 * `notes` timed under `tempo`: each row's `millisecondsDate`, and its `millisecondsDateEnd`
 * where it has a performed end or duration; with no tempo map, one tick a millisecond, and with
 * a map of no entries, 100 bpm.
 *
 * An onset is timed as meico times it, by the instruction its symbolic date falls in: dated at or
 * before that instruction's start, at 100 bpm from tick 0 wherever it was moved; otherwise along
 * it, its tempo carried on where rubato or an ornament moved the onset out of its span, except
 * before the start of a transition, where the onset is timed by {@link millisecondsAt}. An end
 * is timed by {@link millisecondsAt}, under the instruction whose span reaches it.
 *
 * The instructions are read in order only until every row is timed, and each one read reports
 * its reading to `report`, so a table that ends early hears only the instructions it reached.
 *
 * Precondition: `notes` is in symbolic date order. Postcondition: the rows of `notes`, in order.
 * O(rows × log instructions read + instructions read + sixteenths spanned).
 */
// [knowledge] meico times an onset along the instruction its symbolic date falls in, wherever
// rubato or an ornament moved it, and an end at or before that instruction's start at 100 bpm
// from tick 0. Before its start a transition's curve is the `pow` of a negative fraction, NaN, so a
// chord rolled back across the start of a tempo curve came out with a NaN onset, read downstream
// as a note at its tick, seconds off its chord, ending before it starts (PARITY.md §1); such an
// onset, and every end, goes to the instruction whose span holds it. Past its end the curve is
// carried on as meico carries it, as is a constant tempo either way: a note on a tempo change
// that rubato's `lateStart` delays takes the old tempo, curve or not, over the delay in ordinary
// scores (bach-bwv1007-minuet2 in tests/comparison/fixtures), and the instruction holding it would
// move their MIDI bytes. Performances are fitted against that timing: timing such onsets under the
// instruction holding them moved 24 onsets of welte225.org's Träumerei as published, by up to
// 43 ms, mostly away from the recording it was fitted to. The onset dated at or before its
// instruction's start keeps meico's 100 bpm: the Java reference times
// all-maps-reference/ornamentation's `n3` so.
export function renderTempo(
  notes: PerformedNotes,
  ppq: number,
  tempo: TempoInstructions | null,
  report: Report,
): PerformedNotes {
  if (tempo === null) return doneAll(notes.map(revise).map(untimed));
  if (tempo.size === 0) return doneAll(notes.map(revise).map((row) => timedWithoutTempo(row, ppq)));

  // One revision a row, so a row whose onset and end are timed under different instructions is
  // still copied once.
  const out = notes.map(revise);
  let row = 0;
  const read: TimedTempo[] = [];
  const pending: PendingEnd[] = [];

  for (const reading of tempo.tempos) {
    const td = replay(reading, report);
    if (td === null) continue;

    const previous = read.at(-1);
    const timed: TimedTempo = {
      tempo: td,
      startDateMilliseconds:
        previous === undefined
          ? computeDiffTiming(td.startDate, ppq, null)
          : millisecondsAlong(td.startDate, ppq, previous),
    };
    read.push(timed);

    for (; row < out.length; ++row) {
      const revision = elementAt(out, row, 'performed note');
      const note = revision.row;
      if (note.date > td.endDate) break;

      const date = performedOnset(note);
      if (note.date <= td.startDate) {
        revision.set('millisecondsDate', computeDiffTiming(date, ppq, null));
      } else if (td.kind === 'transitioning' && date < td.startDate) {
        revision.set('millisecondsDate', millisecondsAt(date, ppq, read));
      } else {
        revision.set('millisecondsDate', millisecondsAlong(date, ppq, timed));
      }

      if (note.dateEndPerf !== null) {
        pending.push({ row, endDate: note.dateEndPerf });
      } else if (note.durationPerf !== null) {
        const endDate = date + note.durationPerf;
        revision.set('dateEndPerf', endDate);
        pending.push({ row, endDate });
      }
    }

    // Resolve the pending ends that fall under this tempo instruction, packing the rest back
    // down to the front of the array in their old order.
    //
    // NOT a prefix drain like rubato's: every entry is examined, because a note ending past
    // this span may sit in front of one ending inside it.
    let kept = 0;
    for (const pd of pending) {
      if (pd.endDate > td.endDate) {
        pending[kept++] = pd;
        continue;
      }
      elementAt(out, pd.row, 'performed note').set(
        'millisecondsDateEnd',
        millisecondsAt(pd.endDate, ppq, read),
      );
    }
    pending.length = kept;

    if (row >= out.length && pending.length === 0) break;
  }
  return doneAll(out);
}
