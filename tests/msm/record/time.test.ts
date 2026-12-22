import { describe, expect, it } from 'vitest';
import type { MsmEntryRecord, MsmRecord } from '../../../src/msm/record/document.js';
import {
  convertPulsesPerQuarter,
  endDate,
  minimalPulsesPerQuarter,
} from '../../../src/msm/record/time.js';
import { readMsmRecord } from '../../../src/msm/record/xml.js';
import { MissingNodeError } from '../../../src/xml/errors.js';

/** The record `text` reads as, or a failed test. */
function record(text: string): MsmRecord {
  const read = readMsmRecord(text);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

/** An MSM at `ppq` (none where null) whose part's score holds `entries`, global maps `global`. */
function msmAt(ppq: string | null, entries: string, global = ''): MsmRecord {
  const resolution = ppq === null ? '' : ` pulsesPerQuarter="${ppq}"`;
  return record(
    `<msm${resolution}><global><dated>${global}</dated></global>` +
      `<part number="1"><dated><score>${entries}</score></dated></part></msm>`,
  );
}

/** The entries of the first part's first map. */
function scoreOf(msm: MsmRecord): readonly MsmEntryRecord[] {
  return msm.parts[0]!.dated!.maps[0]!.entries;
}

describe('convertPulsesPerQuarter', () => {
  it('scales date, date.end and duration by the new resolution over the old', () => {
    const msm = msmAt('360', '<note date="90" date.end="270" duration="180" date.perf="90" />');
    const converted = convertPulsesPerQuarter(msm, 720);
    expect(converted.pulsesPerQuarter).toBe(720);
    expect(scoreOf(converted)[0]).toMatchObject({
      date: 180,
      dateEnd: 540,
      duration: 360,
      datePerf: 90,
    });
  });

  it('leaves absolute times and every other field alone', () => {
    const msm = msmAt(
      '360',
      '<note date="90" milliseconds.date="500" milliseconds.date.end="900" velocity="80" />',
    );
    expect(scoreOf(convertPulsesPerQuarter(msm, 720))[0]).toMatchObject({
      millisecondsDate: 500,
      millisecondsDateEnd: 900,
      velocity: 80,
    });
  });

  it('scales every map of every scope, and the entries inside an entry', () => {
    const msm = msmAt(
      '360',
      '<note date="90"><sub date="30" /></note>',
      '<markerMap><marker date="45" /></markerMap>',
    );
    const converted = convertPulsesPerQuarter(msm, 720);
    expect(scoreOf(converted)[0]!.children[0]!.date).toBe(60);
    expect(converted.global!.dated!.maps[0]!.entries[0]!.date).toBe(90);
  });

  it('reads a malformed time as parseFloat does, and leaves an absent one absent', () => {
    const msm = msmAt('360', '<note date="12abc" duration="x" />');
    const note = scoreOf(convertPulsesPerQuarter(msm, 720))[0]!;
    expect(note.date).toBe(24);
    expect(note.duration).toBeNaN();
    expect(note.dateEnd).toBeNull();
  });

  it('returns the record itself where its resolution is the new one', () => {
    const msm = msmAt('720', '<note date="90" />');
    expect(convertPulsesPerQuarter(msm, 720)).toBe(msm);
  });

  it('leaves the record it converts as it was', () => {
    const msm = msmAt('360', '<note date="90" />');
    const before = structuredClone(msm);
    convertPulsesPerQuarter(msm, 720);
    expect(msm).toEqual(before);
  });

  it('reads an absent resolution as 0, and refuses to convert from it as meico does', () => {
    const msm = msmAt(null, '<note date="90" />');
    expect(convertPulsesPerQuarter(msm, 0)).toBe(msm);
    expect(() => convertPulsesPerQuarter(msm, 720)).toThrow(MissingNodeError);
  });
});

/** An MSM at `ppq` whose part's score holds a note per `[date, duration]`, in order. */
function notesAt(ppq: number, notes: readonly (readonly [number, number])[], parts = 1): MsmRecord {
  const score = notes
    .map(([date, duration]) => `<note date="${String(date)}" duration="${String(duration)}"/>`)
    .join('');
  const part = `<part><dated><markerMap/><score>${score}</score></dated></part>`;
  return record(`<msm pulsesPerQuarter="${String(ppq)}">${part.repeat(parts)}</msm>`);
}

describe('minimalPulsesPerQuarter', () => {
  it('answers the subdivisions of a quarter the notes need', () => {
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 720],
          [720, 720],
        ]),
      ),
    ).toBe(1);
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 360],
          [360, 360],
        ]),
      ),
    ).toBe(2);
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 180],
          [180, 180],
        ]),
      ),
    ).toBe(4);
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 720],
          [720, 180],
          [900, 360],
        ]),
      ),
    ).toBe(4);
  });

  it('answers 1 without notes, or without a resolution', () => {
    expect(minimalPulsesPerQuarter(record('<msm pulsesPerQuarter="720"/>'))).toBe(1);
    expect(
      minimalPulsesPerQuarter(
        record(
          '<msm><part><dated><score><note date="0" duration="1"/></score></dated></part></msm>',
        ),
      ),
    ).toBe(1);
  });

  it('truncates the tick length as Java divides integers', () => {
    // Every expected value is what Java's arithmetic gives (PARITY.md §1).
    expect(minimalPulsesPerQuarter(notesAt(720, [[0, 22]]))).toBe(32);
    expect(minimalPulsesPerQuarter(notesAt(720, [[0, 11]]))).toBe(64);
    expect(minimalPulsesPerQuarter(notesAt(480, [[0, 7]]))).toBe(64);
    expect(minimalPulsesPerQuarter(notesAt(100, [[0, 24]]))).toBe(8);
    expect(minimalPulsesPerQuarter(notesAt(720, [[22, 720]]))).toBe(32);
    expect(minimalPulsesPerQuarter(notesAt(720, [[0, 22.4]]))).toBe(32);
  });

  it('depends on the order of the notes: each search starts at the count so far', () => {
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 22],
          [0, 720],
        ]),
      ),
    ).toBe(128);
    expect(
      minimalPulsesPerQuarter(
        notesAt(720, [
          [0, 720],
          [0, 22],
        ]),
      ),
    ).toBe(32);
  });
});

describe('endDate', () => {
  it('answers the latest end of a note, over every part', () => {
    expect(
      endDate(
        notesAt(720, [
          [0, 720],
          [720, 1440],
        ]),
      ),
    ).toBe(2160);
    expect(
      endDate(
        notesAt(720, [
          [0, 5760],
          [720, 720],
        ]),
      ),
    ).toBe(5760);
    const two = record(
      '<msm><part><dated><score><note date="0" duration="720"/></score></dated></part>' +
        '<part><dated><score><note date="1440" duration="720"/></score></dated></part></msm>',
    );
    expect(endDate(two)).toBe(2160);
  });

  it('reads no date or duration outside no namespace (PARITY.md §15)', () => {
    const namespaced = record(
      '<msm><part><dated><score><note date="0" xml:duration="720"/></score></dated></part></msm>',
    );
    expect(endDate(namespaced)).toBe(0);
  });

  it('answers 0 without a note that ends after 0', () => {
    expect(endDate(record('<msm pulsesPerQuarter="720"/>'))).toBe(0);
    expect(endDate(notesAt(720, [[0, 0]]))).toBe(0);
    expect(
      endDate(record('<msm><part><dated><score><note date="5"/></score></dated></part></msm>')),
    ).toBe(0);
  });
});
