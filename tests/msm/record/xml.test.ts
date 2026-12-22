import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readMsm, withMapsOrdered, writeMsm, type MsmRead } from '../../../src/msm/record/xml.js';
import type { MsmEntryRecord, MsmMapRecord, MsmRecord } from '../../../src/msm/record/document.js';
import { Builder, DOMParser, Element } from '../../../src/xml/XomTypes.js';
import { xmlValueDifference } from '../../support/xmlValues.js';

/** Every `.msm` file under `directory`, by path relative to the repository root. */
function msmFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return msmFilesUnder(path);
    return entry.name.endsWith('.msm') ? [path] : [];
  });
}

/** `text` read, or a failed test. */
function read(text: string): MsmRead {
  const result = readMsm(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** The first part's score. */
function scoreOf(record: MsmRecord): MsmMapRecord {
  return record.parts[0]!.dated!.maps.find((map) => map.localName === 'score')!;
}

/** The record with the first part's map `localName` replaced by `map`, or `map` appended. */
function withMap(record: MsmRecord, localName: string, map: MsmMapRecord): MsmRecord {
  const part = record.parts[0]!;
  const dated = part.dated!;
  const maps = dated.maps.some((m) => m.localName === localName)
    ? dated.maps.map((m) => (m.localName === localName ? map : m))
    : [...dated.maps, map];
  return { ...record, parts: [{ ...part, dated: { ...dated, maps } }, ...record.parts.slice(1)] };
}

/** The record with the first part's score holding `entries`. */
function withScore(record: MsmRecord, entries: readonly MsmEntryRecord[]): MsmRecord {
  return withMap(record, 'score', { ...scoreOf(record), entries });
}

/** An entry named `localName` with the fields given and every other field null. */
function entry(localName: string, fields: Partial<MsmEntryRecord>): MsmEntryRecord {
  const { record } = read(`<msm><part><dated><m><${localName}/></m></dated></part></msm>`);
  return { ...record.parts[0]!.dated!.maps[0]!.entries[0]!, ref: null, ...fields };
}

/** A part with a pretty-printed score of two notes and a time signature map. */
const PRETTY =
  '<msm title="t" pulsesPerQuarter="720" xml:id="m">\n' +
  '  <global>\n    <header/>\n    <dated>\n      <timeSignatureMap>\n' +
  '        <timeSignature date="0.0" numerator="3" denominator="4"/>\n' +
  '      </timeSignatureMap>\n    </dated>\n  </global>\n' +
  '  <part name="p" number="1" midi.channel="0" midi.port="0">\n    <header/>\n    <dated>\n' +
  '      <score>\n' +
  '        <note xml:id="n1" date="0.0" duration="720.0" midi.pitch="60.0" staff="1"/>\n' +
  '        <note xml:id="n2" date="720.0" duration="720.0" midi.pitch="62.0" staff="2"/>\n' +
  '      </score>\n    </dated>\n  </part>\n</msm>';

describe('readMsm then writeMsm, unedited', () => {
  const files = msmFilesUnder('tests');

  it('finds the MSM documents of the test tree, performed ones included', () => {
    expect(files.length).toBeGreaterThan(60);
    expect(files.some((path) => path.includes('performance-reference'))).toBe(true);
  });

  it.each(files)('writes %s as a text that says what it says and reads back alike', (path) => {
    const text = readFileSync(path, 'utf8');
    const { record, layout } = read(text);
    const written = writeMsm(record, layout);
    expect(xmlValueDifference(text, written)).toBeNull();
    expect(read(written).record).toEqual(record);
  });
});

describe('readMsm', () => {
  it('refuses a text that is not well-formed XML', () => {
    expect(readMsm('<msm><part></msm>').ok).toBe(false);
  });

  it('reads the root, the global environment and the parts', () => {
    const { record } = read(PRETTY);
    expect(record).toMatchObject({
      kind: 'msm',
      localName: 'msm',
      title: 't',
      pulsesPerQuarter: 720,
    });
    expect(record.global?.dated?.maps.map((map) => map.localName)).toEqual(['timeSignatureMap']);
    expect(record.parts).toHaveLength(1);
    expect(record.parts[0]).toMatchObject({ name: 'p', number: 1, midiChannel: 0, midiPort: 0 });
    expect(scoreOf(record).entries.map((note) => note.xmlId)).toEqual(['n1', 'n2']);
    expect(scoreOf(record).entries[1]).toMatchObject({
      localName: 'note',
      date: 720,
      duration: 720,
      midiPitch: 62,
      velocity: null,
    });
  });

  it('decodes each attribute by its row, absent as null and malformed as its text', () => {
    const { record } = read(
      '<msm pulsesPerQuarter="720.0"><global><dated><timeSignatureMap>' +
        '<timeSignature date="0" numerator="3.5" denominator="4.0"/></timeSignatureMap>' +
        '<programChangeMap><programChange date="x" value="1e1"/></programChangeMap>' +
        '<channelVolumeMap><volume date="0" value="1e1"/></channelVolumeMap>' +
        '</dated></global></msm>',
    );
    expect(record.pulsesPerQuarter).toEqual({ malformed: '720.0' });
    expect(record.title).toBeNull();
    const [timeSignatures, programChanges, volumes] = record.global!.dated!.maps;
    expect(timeSignatures!.entries[0]).toMatchObject({
      numerator: 3.5,
      denominator: { malformed: '4.0' },
    });
    expect(programChanges!.entries[0]).toMatchObject({
      date: { malformed: 'x' },
      value: { malformed: '1e1' },
    });
    expect(volumes!.entries[0]).toMatchObject({ value: 10 });
  });

  it('finds an attribute as meico does: by its three lookups, or in no namespace alone', () => {
    const { record } = read(
      '<msm xmlns:x="urn:x"><part xml:number="2" xml:name="p"><dated><score>' +
        '<note id="a" date="0" x:duration="5" xml:velocity="50" x:midi.pitch="1"/>' +
        '<note xml:id="b" xml:date="5" xml:milliseconds.date="7" velocity="64"/>' +
        '</score></dated></part></msm>',
    );
    expect(record.parts[0]).toMatchObject({ number: 2, name: null });
    const [first, second] = scoreOf(record).entries;
    expect(first).toMatchObject({ id: 'a', xmlId: null, date: 0, duration: null });
    expect(first).toMatchObject({ velocity: 50, midiPitch: null });
    expect(second).toMatchObject({ id: null, xmlId: 'b', date: null, millisecondsDate: 7 });
  });

  it("finds an accidental's @value in no namespace only, and any other entry's by priority", () => {
    const { record } = read(
      '<msm><global><dated><keySignatureMap><keySignature date="0">' +
        '<accidental xml:value="1"/></keySignature></keySignatureMap>' +
        '<programChangeMap><programChange date="0" xml:value="40"/></programChangeMap>' +
        '</dated></global></msm>',
    );
    const [keys, programs] = record.global!.dated!.maps;
    expect(keys!.entries[0]!.children[0]).toMatchObject({ localName: 'accidental', value: null });
    expect(programs!.entries[0]).toMatchObject({ value: 40 });
  });

  it("finds a priority row in the element's own namespace before XML's", () => {
    const { record } = read(
      '<msm xmlns="urn:own" xmlns:o="urn:own"><part><dated><score>' +
        '<note xml:velocity="1" o:velocity="2"/></score></dated></part></msm>',
    );
    expect(scoreOf(record).entries[0]).toMatchObject({ velocity: 2 });
  });

  it('reads the elements inside an entry as entries', () => {
    const { record } = read(
      '<msm><global><dated><keySignatureMap><keySignature date="0">' +
        '<accidental midi.pitch="5" pitchname="f" value="1"/></keySignature>' +
        '</keySignatureMap></dated></global></msm>',
    );
    const keySignature = record.global!.dated!.maps[0]!.entries[0]!;
    expect(keySignature.children).toHaveLength(1);
    expect(keySignature.children[0]).toMatchObject({ localName: 'accidental', value: 1 });
  });

  it('gives every node read a distinct ref', () => {
    const { record } = read(PRETTY);
    const refs = [
      record.ref,
      record.global!.ref,
      record.global!.dated!.ref,
      record.parts[0]!.ref,
      record.parts[0]!.dated!.ref,
      scoreOf(record).ref,
      ...scoreOf(record).entries.map((note) => note.ref),
    ];
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs).not.toContain(null);
  });
});

describe('writeMsm', () => {
  it('writes every field in its codec spelling after the unmodelled attributes', () => {
    const { record, layout } = read(PRETTY);
    const written = writeMsm(record, layout);
    expect(written).toContain('<note staff="1" date="0" duration="720" midi.pitch="60"');
    expect(written).toContain('\n        <note staff="2"');
    expect(xmlValueDifference(PRETTY, written)).toBeNull();
  });

  it('writes a changed value from the record and leaves the rest alone', () => {
    const { record, layout } = read(PRETTY);
    const notes = scoreOf(record).entries;
    const written = writeMsm(
      withScore(record, [{ ...notes[0]!, velocity: 80, date: null }, notes[1]!]),
      layout,
    );
    expect(
      xmlValueDifference(PRETTY.replace('date="0.0" duration', 'velocity="80" duration'), written),
    ).toBeNull();
  });

  it('writes a field under the name it was read under, keeping one of its name in another namespace', () => {
    const text =
      '<msm><part><dated><score><note date="0" xml:velocity="50" xml:date="9"/></score>' +
      '</dated></part></msm>';
    const { record, layout } = read(text);
    const [note] = scoreOf(record).entries;
    const written = writeMsm(withScore(record, [{ ...note!, velocity: 64 }]), layout);
    expect(written).toContain('xml:velocity="64"');
    expect(written).toContain('xml:date="9"');
    expect(written).not.toContain(' velocity=');
    expect(scoreOf(read(written).record).entries[0]).toMatchObject({ velocity: 64, date: 0 });
  });

  it('writes a malformed value as it was read', () => {
    const text = '<msm><part><dated><score><note date=" 5"/></score></dated></part></msm>';
    const { record, layout } = read(text);
    expect(writeMsm(record, layout)).toContain('date=" 5"');
  });

  it('removes a removed entry and only its element', () => {
    const { record, layout } = read(PRETTY);
    const written = writeMsm(withScore(record, [scoreOf(record).entries[1]!]), layout);
    expect(written).not.toContain('n1');
    expect(written).toContain('\n        \n        <note staff="2"');
  });

  it('writes an added entry right before its successor, and last where it has none', () => {
    const { record, layout } = read(PRETTY);
    const [n1, n2] = scoreOf(record).entries;
    const added = entry('rest', { date: 360, duration: 360 });
    const last = entry('note', { date: 1440, duration: 720, midiPitch: 64, xmlId: 'n3' });
    const written = writeMsm(withScore(record, [n1!, added, n2!, last]), layout);
    expect(written).toContain('/>\n        <rest date="360" duration="360" /><note staff="2"');
    expect(written).toContain(
      '\n      <note date="1440" duration="720" midi.pitch="64" xml:id="n3" /></score>',
    );
    expect(read(written).record.parts[0]!.dated!.maps[0]!.entries.map((e) => e.localName)).toEqual([
      'note',
      'rest',
      'note',
      'note',
    ]);
  });

  it('appends an added map at the end of its dated', () => {
    const { record, layout } = read(PRETTY);
    const map: MsmMapRecord = {
      kind: 'map',
      ref: null,
      localName: 'channelVolumeMap',
      entries: [],
    };
    const written = writeMsm(withMap(record, 'channelVolumeMap', map), layout);
    expect(written).toContain('</score>\n    <channelVolumeMap /></dated>');
  });

  it('moves a laid-out entry the record reorders', () => {
    const { record, layout } = read(PRETTY);
    const [n1, n2] = scoreOf(record).entries;
    const written = writeMsm(withScore(record, [n2!, n1!]), layout);
    const notes = read(written).record.parts[0]!.dated!.maps[0]!.entries;
    expect(notes.map((note) => note.xmlId)).toEqual(['n2', 'n1']);
  });

  it("writes a map's leading entries first, a new one among them, and every other node after", () => {
    const { record, layout } = read(
      '<msm><part><dated><score>\n  <rest/>\n  <note date="0"/>\n</score></dated></part></msm>',
    );
    const score = scoreOf(record);
    const [rest, note] = score.entries;
    const edited = withScore(record, [note!, entry('note', { date: 360 }), rest!]);
    expect(writeMsm(edited, layout)).toContain(
      '<score>\n  <note date="0" /><note date="360" /><rest />\n  \n</score>',
    );
    const ordered = withMapsOrdered(layout, new Map([[score.ref!, 2]]));
    expect(writeMsm(edited, ordered)).toContain(
      '<score><note date="0" /><note date="360" />\n  <rest />\n  \n</score>',
    );
  });

  it('writes from the record and the layout alone, parsing nothing and building no tree', () => {
    const { record, layout } = read(PRETTY);
    const [n1, n2] = scoreOf(record).entries;
    const volumes = Array.from({ length: 100 }, (_, date) => entry('volume', { date, value: 100 }));
    const edited = withMap(
      withScore(record, [n1!, entry('rest', { date: 360 }), n2!]),
      'channelVolumeMap',
      { kind: 'map', ref: null, localName: 'channelVolumeMap', entries: volumes },
    );
    const parses = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const trees = vi.spyOn(Element.prototype, 'toXML');
    let written: string;
    try {
      written = writeMsm(edited, layout);
      expect(parses).not.toHaveBeenCalled();
      expect(trees).not.toHaveBeenCalled();
    } finally {
      parses.mockRestore();
      trees.mockRestore();
    }
    expect(read(written).record.parts[0]!.dated!.maps[1]!.entries).toHaveLength(100);
  });

  it('writes what the tree serializer writes of every node the record leaves as read', () => {
    // Fields in table order and codec spelling, so that only the layout decides the bytes: names
    // and namespace declarations, escaped text and attribute values, empty elements.
    const text =
      '<msm xmlns="urn:m" xmlns:x="urn:x" x:k="a &amp; &lt;b&gt; &quot;c&quot;" title="t">' +
      '<head><x:i x:v="1">a &gt; b &amp; c &lt; d "e"<j /></x:i><y xmlns="urn:y"><z xmlns="" /></y></head>' +
      '<global><dated><o:m xmlns:o="urn:o" o:a="1" x:b="2"><o:e /></o:m></dated></global>' +
      '<part x:p="&#9;" name="p" number="1" midi.channel="0" midi.port="0"><dated>' +
      '<score><note x:mark="&gt;" date="0" /><x:note date="1"><n /></x:note></score></dated></part></msm>';
    const { record, layout } = read(text);
    expect(writeMsm(record, layout)).toBe(new Builder().build(text).getRootElement().toXML());
  });

  it('writes a new element in no namespace where a default namespace is in scope', () => {
    const text =
      '<msm xmlns="urn:m"><part name="p" number="1" midi.channel="0" midi.port="0"><dated>' +
      '<score><note date="0" /></score></dated></part></msm>';
    const { record, layout } = read(text);
    const added = entry('rest', { date: 1, children: [entry('mark', {})] });
    const written = writeMsm(withScore(record, [...scoreOf(record).entries, added]), layout);
    expect(written).toContain('<note date="0" /><rest xmlns="" date="1"><mark /></rest></score>');
  });

  it('reads back what it wrote', () => {
    const { record, layout } = read(PRETTY);
    const [n1, n2] = scoreOf(record).entries;
    const edited = withScore(record, [{ ...n1!, velocity: 90 }, n2!]);
    const again = read(writeMsm(edited, layout)).record;
    expect(scoreOf(again).entries[0]).toMatchObject({ velocity: 90, xmlId: 'n1' });
  });
});

describe('the root xml:id', () => {
  it('is read as xmlId, and is null where the root carries none', () => {
    expect(read(PRETTY).record.xmlId).toBe('m');
    expect(read('<msm title="t"/>').record.xmlId).toBeNull();
  });

  it('is written from the record, with a layout or without one', () => {
    const { record, layout } = read(PRETTY);
    expect(read(writeMsm({ ...record, xmlId: 'aligned' }, layout)).record.xmlId).toBe('aligned');
    const made: MsmRecord = {
      kind: 'msm',
      ref: null,
      localName: 'msm',
      title: 't',
      xmlId: 'aligned',
      pulsesPerQuarter: 720,
      global: null,
      parts: [],
    };
    expect(read(writeMsm(made)).record.xmlId).toBe('aligned');
    expect(writeMsm({ ...made, xmlId: null })).not.toContain('xml:id');
  });
});

/** `value` with every `ref` it holds, at any depth, null. */
function refsCleared(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(refsCleared);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, key === 'ref' ? null : refsCleared(field)]),
  );
}

describe('writeMsm with no layout', () => {
  it.each(msmFilesUnder('tests'))(
    'writes %s, read with its refs, as a new document of the same record',
    (path) => {
      const { record } = read(readFileSync(path, 'utf8'));
      expect(refsCleared(read(writeMsm(record)).record)).toEqual(refsCleared(record));
    },
  );

  it('writes a copy of a read entry as a new entry of its own fields', () => {
    const { record } = read(PRETTY);
    const first = scoreOf(record).entries[0]!;
    const copy = { ...first, ref: null, copyOf: first.ref, xmlId: 'n3', date: 1440 };
    const written = writeMsm(withScore(record, [...scoreOf(record).entries, copy]));
    expect(scoreOf(read(written).record).entries.map((note) => note.xmlId)).toEqual([
      'n1',
      'n2',
      'n3',
    ]);
  });
});
