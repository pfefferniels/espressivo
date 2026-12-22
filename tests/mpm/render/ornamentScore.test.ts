/**
 * The scores pass one of ornamentation works on hold a map's entries as meico's `GenericMap`
 * indexes them: the lookups and additions here are the ones the walk and the instantiation make,
 * and the map read out is the order the performed MSM is written in.
 */
import { describe, it, expect } from 'vitest';
import { readMsmRecord } from '../../../src/msm/record/xml.js';
import type { MsmMapRecord } from '../../../src/msm/record/document.js';
import {
  OrnamentScore,
  ScoreEntry,
  noteOwners,
  notesById,
  readNumber,
  writtenNumber,
} from '../../../src/mpm/render/ornamentScore.js';

/** The maps of the first part of an MSM whose part's `<dated>` holds `maps`, by local name. */
function partMaps(maps: string, global = ''): ReadonlyMap<string, MsmMapRecord> {
  const read = readMsmRecord(
    `<msm title="t" pulsesPerQuarter="720"><global><dated>${global}</dated></global>` +
      `<part name="P" number="1" midi.channel="0" midi.port="0"><dated>${maps}</dated></part></msm>`,
  );
  if (!read.ok) throw new Error(read.error.message);
  const byName = new Map<string, MsmMapRecord>();
  for (const map of read.value.parts[0]?.dated?.maps ?? []) byName.set(map.localName, map);
  for (const map of read.value.global?.dated?.maps ?? [])
    byName.set(`global ${map.localName}`, map);
  return byName;
}

/** A score of `entries`, with no key signature. */
function scoreOf(entries: string): OrnamentScore {
  const score = partMaps(`<score>${entries}</score>`).get('score');
  if (score === undefined) throw new Error('no score');
  return new OrnamentScore(score, { local: null, global: null });
}

const ids = (entries: readonly ScoreEntry[]) =>
  entries.map(({ entry }) => entry.id ?? entry.xmlId ?? entry.localName);

describe('OrnamentScore lookups', () => {
  const score = scoreOf(
    '<note xml:id="c" date="720" midi.pitch="64"/>' +
      '<note xml:id="a" date="0" midi.pitch="60"/>' +
      '<rest xml:id="r" date="720"/>' +
      '<note xml:id="b" date="720" midi.pitch="62"/>' +
      '<note xml:id="undated" midi.pitch="62"/>' +
      '<note xml:id="d" date="1440" midi.pitch="65"/>',
  );

  it('indexes dated entries by date, keeping document order among equal dates', () => {
    expect(ids(score.notes())).toEqual(['a', 'c', 'b', 'd']);
  });

  it('answers a date it carries with every entry keyed there, notes or not', () => {
    expect(ids(score.at(720))).toEqual(['c', 'r', 'b']);
  });

  it('answers a date it does not carry with the next entry alone', () => {
    expect(ids(score.at(1000))).toEqual(['d']);
  });

  it('answers a date after every entry with none', () => {
    expect(score.at(2000)).toEqual([]);
  });

  it('never finds an entry without a date', () => {
    expect(ids(score.notes())).not.toContain('undated');
  });
});

describe('OrnamentScore additions and removals', () => {
  it('puts an added entry after every entry keyed at or before its date', () => {
    const score = scoreOf(
      '<note xml:id="a" date="0"/><note xml:id="b" date="720"/><note xml:id="c" date="1440"/>',
    );
    score.add(new ScoreEntry({ ...score.notes()[0]!.entry, xmlId: 'new' }), 720);
    expect(ids(score.notes())).toEqual(['a', 'b', 'new', 'c']);
  });

  it('keys a date that reads as NaN at or before no date: what follows it goes ahead', () => {
    const score = scoreOf('<note xml:id="x" date="abc"/><note xml:id="a" date="720"/>');
    expect(ids(score.notes())).toEqual(['a', 'x']);
    score.add(new ScoreEntry({ ...score.notes()[0]!.entry, xmlId: 'new' }), 1440);
    expect(ids(score.notes())).toEqual(['a', 'new', 'x']);
  });

  it('removes an entry by identity, and nothing for an entry it does not hold', () => {
    const score = scoreOf('<note xml:id="a" date="0"/><note xml:id="b" date="0"/>');
    const [a] = score.notes();
    score.remove(new ScoreEntry(a!.entry));
    expect(ids(score.notes())).toEqual(['a', 'b']);
    score.remove(a!);
    expect(ids(score.notes())).toEqual(['b']);
  });
});

describe('OrnamentScore.map', () => {
  it('holds the indexed entries in index order, then the others in their order', () => {
    const score = scoreOf(
      '<note xml:id="u1"/><note xml:id="b" date="720"/><marker message="m"/>' +
        '<note xml:id="a" date="0"/>',
    );
    expect(score.map().entries.map((entry) => entry.xmlId ?? entry.localName)).toEqual([
      'a',
      'b',
      'u1',
      'marker',
    ]);
  });

  it('holds each entry as written, its ref and children kept', () => {
    const score = scoreOf('<note xml:id="a" date="0" velocity="50"><child/></note>');
    const [a] = score.notes();
    a!.write({ velocity: writtenNumber(60) });
    const [written] = score.map().entries;
    expect(written?.velocity).toBe(60);
    expect(written?.children).toBe(a!.entry.children);
    expect(written?.children.map((child) => child.localName)).toEqual(['child']);
  });
});

describe('OrnamentScore.keyFifthsAt', () => {
  const keys = (sigs: string) => `<keySignatureMap>${sigs}</keySignatureMap>`;
  const sharps = (n: number, date: number) =>
    `<keySignature date="${date}">${'<accidental value="1.0"/>'.repeat(n)}</keySignature>`;
  const flats = (n: number, date: number) =>
    `<keySignature date="${date}">${'<accidental value="-1.0"/>'.repeat(n)}</keySignature>`;
  const scoreWith = (local: string, global: string) => {
    const maps = partMaps(`${local}<score/>`, global);
    const score = maps.get('score');
    if (score === undefined) throw new Error('no score');
    return new OrnamentScore(score, {
      local: maps.get('keySignatureMap') ?? null,
      global: maps.get('global keySignatureMap') ?? null,
    });
  };

  it("reads the part's own key signature in force at the date", () => {
    const score = scoreWith(keys(sharps(2, 0) + flats(3, 720)), keys(sharps(5, 0)));
    expect(score.keyFifthsAt(0)).toBe(2);
    expect(score.keyFifthsAt(719)).toBe(2);
    expect(score.keyFifthsAt(720)).toBe(-3);
  });

  it("falls back to the global key where the part's has none in force", () => {
    const score = scoreWith(keys(sharps(2, 720)), keys(flats(1, 0)));
    expect(score.keyFifthsAt(0)).toBe(-1);
    expect(score.keyFifthsAt(720)).toBe(2);
  });

  it('is C major where no map has a key signature in force', () => {
    expect(scoreWith('', '').keyFifthsAt(0)).toBe(0);
    expect(scoreWith(keys(sharps(1, 720)), '').keyFifthsAt(0)).toBe(0);
  });

  it('counts any positive value a sharp and any negative one a flat, and nothing else', () => {
    const mixed =
      '<keySignature date="0"><accidental value="1"/><accidental value="0.5"/>' +
      '<accidental value="0"/><accidental value="x"/><accidental value="-2"/>' +
      '<marker value="1"/></keySignature>';
    expect(scoreWith(keys(mixed), '').keyFifthsAt(0)).toBe(1);
  });

  it('passes over a key signature whose date reads as no number', () => {
    const score = scoreWith(keys(sharps(1, 0) + flats(2, 720).replace('720', 'abc')), '');
    expect(score.keyFifthsAt(5000)).toBe(1);
  });
});

describe('the notes of several scores', () => {
  const first = scoreOf(
    '<note id="p" xml:id="x" date="0"/><note xml:id="dup" date="0"/><note date="0"/>',
  );
  const second = scoreOf('<note xml:id="dup" date="720"/><rest xml:id="r" date="0"/>');

  it('are found by id, an @id before an @xml:id, the later of one id winning', () => {
    const byId = notesById([first, second]);
    expect([...byId.keys()]).toEqual(['p', 'dup']);
    expect(byId.get('dup')).toBe(second.notes()[0]);
  });

  it('each belong to the score they stand in', () => {
    const owners = noteOwners([first, second]);
    expect(owners.size).toBe(4);
    expect(owners.get(second.notes()[0]!)).toBe(second);
    expect(owners.get(first.notes()[2]!)).toBe(first);
  });
});

describe('numbers as pass one writes and reads them', () => {
  it('writes a finite number as itself and any other as the text String gives it', () => {
    expect(writtenNumber(1.5)).toBe(1.5);
    expect(Object.is(writtenNumber(-0), 0)).toBe(true);
    expect(writtenNumber(NaN)).toEqual({ malformed: 'NaN' });
    expect(writtenNumber(-Infinity)).toEqual({ malformed: '-Infinity' });
  });

  it('reads parseFloat of the text, and NaN or absence as null', () => {
    expect(readNumber(2)).toBe(2);
    expect(readNumber({ malformed: '5x' })).toBe(5);
    expect(readNumber({ malformed: 'NaN' })).toBeNull();
    expect(readNumber(null)).toBeNull();
  });
});
