/**
 * The MSM record's symbolic time: the change of its resolution, `@pulsesPerQuarter`, which
 * rescales every field that counts ticks.
 *
 * Port of meico.msm.Msm's `convertPPQ`, over the record.
 */
import { parsedInteger, parsedNumber } from '../../fields/read.js';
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
