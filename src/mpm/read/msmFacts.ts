/**
 * The MSM facts an MPM reader needs beside its MPM — and nothing else.
 *
 * The expression transform reads an optional MSM to *describe* what it did, never to decide it,
 * and the comparison reads one for its window, its measure grid and its part count. Both read
 * a score, not a performance: note dates, note durations, the part identities the renderer
 * matches on, and — when the MSM has already been through a render — each note's millisecond
 * extent.
 *
 * It reads the MSM record (`readMsmRecord` in `src/msm/record/xml.ts`), which the facade reads
 * the text into once; no element and no attribute text reaches it.
 *
 * ## Ticks and milliseconds are different questions, and only one is always answerable
 *
 * A note's SYMBOLIC extent — `@date`, `@duration` — is in every MSM. Its RENDERED extent —
 * `@milliseconds.date`, `@milliseconds.date.end` — exists only after a performance has been
 * applied, and no arithmetic recovers it from the score: converting ticks to milliseconds
 * needs the tempo map, i.e. a render, which the design puts out of reach. So {@link MsmNote} reports
 * the millisecond pair as `null` for a raw score, and every estimate that would compare a
 * millisecond offset against it answers `null` rather than guessing (see the expression
 * transform's `estimates.ts`).
 *
 * For a caller: pass the score for the symbolic estimates, and pass `performMsm({msm, mpm})`'s
 * output — the performance of the document *before* exaggeration, which is the baseline the
 * renderer's cliffs are measured against — for the millisecond ones.
 */
import { parsedNumber } from '../../fields/read.js';
import type { Field } from '../../fields/fields.js';
import type {
  MsmEntryRecord,
  MsmMapRecord,
  MsmPartRecord,
  MsmRecord,
} from '../../msm/record/document.js';
import { msmPartIdentity, type PartIdentity } from './parts.js';

/** The MSM's own default tick grid, used when the root declares none. */
const DEFAULT_PPQ = 720;

/** One `<note>` of a `<score>`, in the two extents an MSM can carry. */
export interface MsmNote {
  /** `@date` — symbolic ticks at {@link MsmFacts.ppq}. `NaN` for an unparseable date. */
  readonly date: number;
  /** `@duration` — symbolic ticks. `NaN` when absent or unparseable. */
  readonly duration: number;
  /**
   * The rendered extent in milliseconds, or null when this MSM was never performed.
   *
   * Both bounds are required for the pair to be reported: `end` is what every millisecond
   * cliff compares against, and a note with an onset but no end bounds nothing.
   */
  readonly milliseconds: { readonly date: number; readonly end: number } | null;
}

/** One `<part>`, with the identity `Performance.getCorrespondingPart` matches it by. */
export interface MsmPart {
  /** Position among the MSM's `<part>` children. */
  readonly index: number;
  readonly identity: PartIdentity;
  /** Whether the part has a `<dated>`, without which the renderer renders nothing of it. */
  readonly hasDated: boolean;
  readonly notes: readonly MsmNote[];
}

/**
 * One `<timeSignature>` of the global `timeSignatureMap`, each attribute under `parseFloat`
 * and NaN where absent.
 */
export interface MsmTimeSignature {
  readonly date: number;
  readonly numerator: number;
  readonly denominator: number;
}

/** Everything the expression estimates and the comparison may know about the score. */
export interface MsmFacts {
  readonly ppq: number;
  readonly parts: readonly MsmPart[];
  /**
   * The global `timeSignatureMap`'s `<timeSignature>`s, in document order: the first `<global>`'s
   * first `<dated>`'s first map, empty where any of them is missing.
   */
  readonly timeSignatures: readonly MsmTimeSignature[];
}

/** `field` under `parseFloat`, NaN where absent. */
function numberOf(field: Field<number>): number {
  return parsedNumber(field) ?? NaN;
}

/** The first map named `localName` among `maps`, or null. */
function mapNamed(maps: readonly MsmMapRecord[], localName: string): MsmMapRecord | null {
  return maps.find((map) => map.localName === localName) ?? null;
}

/** The entries of `map` named `localName`, in document order; none where `map` is null. */
function entriesNamed(map: MsmMapRecord | null, localName: string): readonly MsmEntryRecord[] {
  return map === null ? [] : map.entries.filter((entry) => entry.localName === localName);
}

/** The facts of an MSM record. O(parts + notes + time signatures). */
export function readMsmFacts(msm: MsmRecord): MsmFacts {
  const ppq = numberOf(msm.pulsesPerQuarter);
  return {
    ppq: Number.isFinite(ppq) && ppq > 0 ? ppq : DEFAULT_PPQ,
    parts: msm.parts.map((part, index) => readPart(part, index)),
    timeSignatures: readTimeSignatures(msm),
  };
}

/** {@link MsmFacts.timeSignatures} of `msm`. O(maps + time signatures). */
function readTimeSignatures(msm: MsmRecord): readonly MsmTimeSignature[] {
  const maps = msm.global?.dated?.maps ?? [];
  return entriesNamed(mapNamed(maps, 'timeSignatureMap'), 'timeSignature').map((entry) => ({
    date: numberOf(entry.date),
    numerator: numberOf(entry.numerator),
    denominator: numberOf(entry.denominator),
  }));
}

function readPart(part: MsmPartRecord, index: number): MsmPart {
  const maps = part.dated?.maps ?? [];
  return {
    index,
    identity: msmPartIdentity(part),
    hasDated: part.dated !== null,
    notes: entriesNamed(mapNamed(maps, 'score'), 'note').map(readNote),
  };
}

function readNote(note: MsmEntryRecord): MsmNote {
  const millisecondsDate = numberOf(note.millisecondsDate);
  const millisecondsEnd = numberOf(note.millisecondsDateEnd);
  return {
    date: numberOf(note.date),
    duration: numberOf(note.duration),
    milliseconds:
      Number.isFinite(millisecondsDate) && Number.isFinite(millisecondsEnd)
        ? { date: millisecondsDate, end: millisecondsEnd }
        : null,
  };
}

/**
 * The shortest note in the score, in symbolic ticks — the length every tick-domain cliff is
 * measured against.
 *
 * Zero-length and unparseable notes are excluded: a grace note written `duration="0"` is
 * inverted by *every* positive offset, so counting it would make every site "at risk" and the
 * estimate would carry no information. Null when the score has no positive-duration note.
 */
export function shortestNoteInTicks(facts: MsmFacts): number | null {
  return shortest(facts, (note) => (note.duration > 0 ? note.duration : null));
}

/**
 * The shortest note in the score, in milliseconds, or null when this MSM was never performed.
 *
 * Same exclusion as {@link shortestNoteInTicks}, and for the same reason.
 */
export function shortestNoteInMilliseconds(facts: MsmFacts): number | null {
  return shortest(facts, (note) => {
    if (note.milliseconds === null) return null;
    const length = note.milliseconds.end - note.milliseconds.date;
    return length > 0 ? length : null;
  });
}

function shortest(facts: MsmFacts, lengthOf: (note: MsmNote) => number | null): number | null {
  let smallest: number | null = null;
  for (const part of facts.parts) {
    for (const note of part.notes) {
      const length = lengthOf(note);
      if (length === null || !Number.isFinite(length)) continue;
      if (smallest === null || length < smallest) smallest = length;
    }
  }
  return smallest;
}
