/**
 * The MSM record's symbolic time: the change of its resolution, `@pulsesPerQuarter`, which
 * rescales every field that counts ticks, the coarsest resolution its notes need, and where its
 * last note ends.
 *
 * Port of meico.msm.Msm's `convertPPQ`, `getMinimalPPQ` and `getEndDate`, over the record.
 */
import { numberOrNaN, parsedInteger, parsedNumber } from '../../fields/read.js';
import { foldl } from '../../prelude/index.js';
import type { MsmDatedRecord, MsmEntryRecord, MsmRecord } from './document.js';
import { MissingNodeError } from '../../xml/errors.js';
import { ENTRY_TIME_FIELDS } from './tables.js';

/**
 * `msm` at `ppq` pulses per quarter: `@pulsesPerQuarter` set to `ppq`, and every time field of
 * every entry ({@link ENTRY_TIME_FIELDS}) the entry carries multiplied by `ppq` over the old
 * resolution, both as `parseFloat` and `parseInt` read them (a malformed text is NaN). `msm`
 * itself where its resolution is `ppq` already, or where it has none and `ppq` is 0, as meico's
 * `getPPQ` reads an absent resolution as 0.
 *
 * Precondition: `ppq` is an integer. Postcondition: a new record, `msm` as it was. O(entries).
 * @throws {MissingNodeError} `msm` has no resolution and `ppq` is not 0: meico's `setPPQ` finds
 *   no attribute to set
 */
export function convertPulsesPerQuarter(msm: MsmRecord, ppq: number): MsmRecord {
  const old = parsedInteger(msm.pulsesPerQuarter);
  if (old === ppq || (old === null && ppq === 0)) return msm;
  if (old === null) throw new MissingNodeError(`no attribute 'pulsesPerQuarter' found`);
  const entry = (e: MsmEntryRecord): MsmEntryRecord => {
    const scaled: Record<string, number> = {};
    for (const key of ENTRY_TIME_FIELDS) {
      const value = parsedNumber(e[key]);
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
  const ppq = parsedInteger(msm.pulsesPerQuarter);
  if (ppq === null) return 1;
  return foldl(scoreNotes(msm), 1, (subdivisions, note) =>
    subdividing(
      subdividing(subdivisions, Math.round(numberOrNaN(note.duration)), ppq),
      Math.round(numberOrNaN(note.date)),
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
    const end = numberOrNaN(note.date) + numberOrNaN(note.duration);
    return end > latest ? end : latest;
  });
}
