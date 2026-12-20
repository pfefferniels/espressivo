import { describe, expect, it } from 'vitest';
import type { MsmEntryRecord, MsmRecord } from '../../../src/msm/record/document.js';
import { convertPulsesPerQuarter } from '../../../src/msm/record/time.js';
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
