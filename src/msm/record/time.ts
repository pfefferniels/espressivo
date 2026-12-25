/**
 * The MSM record's symbolic time: the change of its resolution, `@pulsesPerQuarter`, which
 * rescales every field that counts ticks, the coarsest resolution its notes need, and where its
 * last note ends.
 *
 * Port of meico.msm.Msm's `convertPPQ`, `getMinimalPPQ` and `getEndDate`, over the record.
 */
import { readable } from '../../fields/read.js';
import { foldl } from '../../prelude/index.js';
import type { MsmDatedRecord, MsmEntryRecord, MsmRecord } from './document.js';
import { ENTRY_TIME_FIELDS } from './tables.js';

/** The resolution of an MSM that states none: meico's own for the MSM it makes. */
const DEFAULT_PULSES_PER_QUARTER = 720;

/**
 * The resolution `msm`'s ticks count in: its `@pulsesPerQuarter`, or
 * {@link DEFAULT_PULSES_PER_QUARTER} where that is absent or not above 0. O(1).
 */
export function resolutionOf(msm: MsmRecord): number {
  const declared = readable(msm.pulsesPerQuarter);
  return declared !== null && declared > 0 ? declared : DEFAULT_PULSES_PER_QUARTER;
}

/**
 * `msm` at `ppq` pulses per quarter: `@pulsesPerQuarter` set to `ppq`, and every time field of
 * every entry ({@link ENTRY_TIME_FIELDS}) the entry states multiplied by `ppq` over the old
 * resolution ({@link resolutionOf}). `msm` itself where it states `ppq` already.
 *
 * Precondition: `ppq` is an integer above 0. Postcondition: a new record, `msm` as it was.
 * O(entries).
 */
export function convertPulsesPerQuarter(msm: MsmRecord, ppq: number): MsmRecord {
  if (msm.pulsesPerQuarter === ppq) return msm;
  const old = resolutionOf(msm);
  const entry = (e: MsmEntryRecord): MsmEntryRecord => {
    const scaled: Record<string, number> = {};
    for (const key of ENTRY_TIME_FIELDS) {
      const value = readable(e[key]);
      if (value !== null) scaled[key] = (value * ppq) / old;
    }
    return { ...e, ...scaled, children: e.children.map(entry) };
  };
  const dated = (d: MsmDatedRecord | null): MsmDatedRecord | null =>
    d === null
      ? null
      : { ...d, maps: d.maps.map((map) => ({ ...map, entries: map.entries.map(entry) })) };
  return {
    ...msm,
    pulsesPerQuarter: ppq,
    global: msm.global === null ? null : { ...msm.global, dated: dated(msm.global.dated) },
    parts: msm.parts.map((part) => ({ ...part, dated: dated(part.dated) })),
  };
}

/**
 * The `<note>` entries of the first `<score>` of each part's `<dated>`, part by part, in order.
 * O(maps + entries).
 */
function scoreNotes(msm: MsmRecord): readonly MsmEntryRecord[] {
  return msm.parts.flatMap((part) => {
    const score = part.dated?.maps.find((map) => map.localName === 'score');
    return score === undefined ? [] : score.entries.filter((entry) => entry.localName === 'note');
  });
}

/**
 * The first number of subdivisions of a quarter from `from` on, doubling, at most `ppq`, whose
 * tick length, `ppq` over it truncated, divides `value`; `from` where none does.
 * O(log(ppq / from)).
 */
function subdividing(from: number, value: number, ppq: number): number {
  for (let subdivisions = from; subdivisions <= ppq; subdivisions *= 2)
    if (value % Math.trunc(ppq / subdivisions) === 0) return subdivisions;
  return from;
}

/**
 * The number of subdivisions of a quarter, a power of two, that the notes of `msm`'s scores
 * ({@link scoreNotes}) need at its resolution: from 1, each note's rounded duration and then its
 * rounded date moves it on to the first count from it that divides them ({@link subdividing}).
 * A note without either moves it nowhere on that one, nor does a document with no resolution.
 *
 * The count only grows and each search starts at it, so the answer depends on the order of the
 * notes and can exceed what any one note needs (PARITY.md §1). O(notes × log ppq).
 */
// [knowledge] Java divides `ppq / subdivs` as integers (`Msm.java:262` and `:270`), hence the
// truncation; a float division agrees only while the count divides the resolution.
export function minimalPulsesPerQuarter(msm: MsmRecord): number {
  const ppq = readable(msm.pulsesPerQuarter);
  if (ppq === null) return 1;
  return foldl(scoreNotes(msm), 1, (subdivisions, note) =>
    subdividing(
      subdividing(subdivisions, Math.round(readable(note.duration) ?? NaN), ppq),
      Math.round(readable(note.date) ?? NaN),
      ppq,
    ),
  );
}

/**
 * The latest end, `date` plus `duration`, of a note of `msm`'s scores ({@link scoreNotes}), in
 * ticks; 0 where none ends after 0. A note without either ends at NaN, after no date.
 * O(notes).
 */
export function endDate(msm: MsmRecord): number {
  return foldl(scoreNotes(msm), 0.0, (latest, note) => {
    const end = (readable(note.date) ?? NaN) + (readable(note.duration) ?? NaN);
    return end > latest ? end : latest;
  });
}
