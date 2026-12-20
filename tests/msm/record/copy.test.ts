import { describe, expect, it } from 'vitest';
import type { MsmEntryRecord, MsmMapRecord, MsmRecord } from '../../../src/msm/record/document.js';
import { readMsm, readMsmRecord, writeMsm, type MsmRead } from '../../../src/msm/record/xml.js';

const MEI = 'http://www.music-encoding.org/ns/mei';

/** A document whose one part's `<score>` holds `score`, read with its layout. */
function read(score: string): MsmRead {
  const text =
    '<msm><part name="p" number="1" midi.channel="0" midi.port="0"><dated>' +
    `<score>${score}</score></dated></part></msm>`;
  const result = readMsm(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** The score of `msm`'s only part. */
function scoreOf(msm: MsmRecord): MsmMapRecord {
  const score = msm.parts[0]?.dated?.maps[0];
  if (score === undefined) throw new Error('no score');
  return score;
}

/** `msm` with its score's entries `entries`. */
function withScore(msm: MsmRecord, entries: readonly MsmEntryRecord[]): MsmRecord {
  const part = msm.parts[0];
  if (part?.dated === null || part === undefined) throw new Error('no part');
  const maps = [{ ...scoreOf(msm), entries }];
  return { ...msm, parts: [{ ...part, dated: { ...part.dated, maps } }] };
}

/** A copy of `entry`, and of its children: no ref, copying the node `entry` is or copies. */
function copyOf(entry: MsmEntryRecord, fields: Partial<MsmEntryRecord> = {}): MsmEntryRecord {
  return {
    ...entry,
    ref: null,
    copyOf: entry.ref ?? entry.copyOf,
    children: entry.children.map((child) => copyOf(child)),
    ...fields,
  };
}

/** The text of the score `writeMsm` writes for `msm` through `layout`. */
function written(msm: MsmRecord, layout: MsmRead['layout']): string {
  return writeMsm(msm, layout)
    .replace(/^.*<score>/, '')
    .replace(/<\/score>.*$/, '');
}

const NOTE =
  '<note pitchname="c" date="0" xml:id="n">\n  <lyrics verse="1">la &amp; li</lyrics>' +
  '<lyrics verse="2">lo</lyrics>\n</note>';

describe('writeMsm: an entry that copies one read', () => {
  it('is written as the element it copies, its unmodelled attributes and text, with its fields', () => {
    const { record, layout } = read(NOTE);
    const [note] = scoreOf(record).entries as [MsmEntryRecord];
    const copied = withScore(record, [note, copyOf(note, { date: 720, xmlId: 'm' })]);
    expect(written(copied, layout)).toBe(
      `${NOTE}<note pitchname="c" date="720" xml:id="m">\n  <lyrics verse="1">la &amp; li</lyrics>` +
        '<lyrics verse="2">lo</lyrics>\n</note>',
    );
  });

  it('keeps the namespace and the prefixes of the element it copies', () => {
    const { record, layout } = read(`<mei:staffDef xmlns:mei="${MEI}" n="1" date="0"/>`);
    const [clone] = scoreOf(record).entries as [MsmEntryRecord];
    const copied = withScore(record, [copyOf(clone, { date: 5 }), clone]);
    expect(written(copied, layout)).toBe(
      `<mei:staffDef xmlns:mei="${MEI}" n="1" date="5" />` +
        `<mei:staffDef xmlns:mei="${MEI}" n="1" date="0" />`,
    );
  });

  it('holds the children the copy holds, each where the child it copies stands', () => {
    const { record, layout } = read(NOTE);
    const [note] = scoreOf(record).entries as [MsmEntryRecord];
    const [first, second] = note.children as [MsmEntryRecord, MsmEntryRecord];
    // The original first: the places its children took are not the copy's.
    const after = withScore(record, [note, { ...copyOf(note), children: [copyOf(second)] }]);
    expect(written(after, layout)).toBe(
      `${NOTE}<note pitchname="c" date="0" xml:id="n">\n  <lyrics verse="2">lo</lyrics>\n</note>`,
    );
    // The copy first: the places its children took are not the original's.
    const before = withScore(record, [
      { ...copyOf(note), children: [copyOf(second)] },
      { ...note, children: [second, first] },
    ]);
    expect(written(before, layout)).toBe(
      '<note pitchname="c" date="0" xml:id="n">\n  <lyrics verse="2">lo</lyrics>\n</note>' +
        '<note pitchname="c" date="0" xml:id="n">\n  <lyrics verse="2">lo</lyrics>' +
        '<lyrics verse="1">la &amp; li</lyrics>\n</note>',
    );
  });

  it('writes a copy of a copy as the element both copy, and reads back as the record', () => {
    const { record, layout } = read(NOTE);
    const [note] = scoreOf(record).entries as [MsmEntryRecord];
    const twice = copyOf(copyOf(note, { date: 1 }), { date: 2 });
    expect(twice.copyOf).toBe(note.ref);
    const copied = withScore(record, [note, twice]);
    const text = writeMsm(copied, layout);
    const back = readMsmRecord(text);
    if (!back.ok) throw new Error(back.error.message);
    const plain = (value: unknown) =>
      JSON.stringify(value, (key, v: unknown) => (key === 'ref' || key === 'copyOf' ? null : v));
    expect(plain(back.value)).toBe(plain(copied));
  });
});
