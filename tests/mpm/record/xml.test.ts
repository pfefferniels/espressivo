import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMpm, readMpmRecord, writeMpm, type MpmRead } from '../../../src/mpm/record/xml.js';
import type {
  AuthorRecord,
  CommentRecord,
  DynamicsRecord,
  InstructionRecord,
  MapRecord,
  MetadataRecord,
  MpmRecord,
  OrnamentRecord,
  PartRecord,
  PerformanceRecord,
  TempoRecord,
} from '../../../src/mpm/record/document.js';
import { SCHEMA_OF_KIND } from '../../../src/mpm/record/schema.js';
import { xmlValueDifference } from '../../support/xmlValues.js';

/** Every `.mpm` file under `tests/`, by path relative to the repository root. */
function mpmFilesUnder(directory: string): readonly string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return mpmFilesUnder(path);
    return entry.name.endsWith('.mpm') ? [path] : [];
  });
}

/** `text` read, or a failed test. */
function read(text: string): MpmRead {
  const result = readMpm(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** The record with the entries of its first performance's first global map replaced. */
function withEntries(record: MpmRecord, entries: readonly InstructionRecord[]): MpmRecord {
  const performance = record.performances[0]!;
  const dated = performance.global!.dated!;
  const map: MapRecord = { ...dated.maps[0]!, entries };
  return {
    ...record,
    performances: [
      {
        ...performance,
        global: {
          ...performance.global!,
          dated: { ...dated, maps: [map, ...dated.maps.slice(1)] },
        },
      },
    ],
  };
}

/** The entries of the first performance's first global map. */
function entriesOf(record: MpmRecord): readonly InstructionRecord[] {
  return record.performances[0]!.global!.dated!.maps[0]!.entries;
}

const NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** A tempo map whose attributes are spelled and ordered as meico would not write them. */
const SPELLED =
  `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><dated>` +
  '<tempoMap>\n  <tempo beatLength="0.250" date="0.0" bpm="120.0" xml:id="t1"/>\n' +
  '  <tempo date="1440.0" bpm="90" beatLength="0.25"/>\n</tempoMap>' +
  '</dated></global></performance></mpm>';

/** {@link SPELLED} as `writeMpm` writes it unedited. */
const WRITTEN =
  `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><dated>` +
  '<tempoMap>\n  <tempo date="0" bpm="120" beatLength="0.25" xml:id="t1" />\n' +
  '  <tempo date="1440" bpm="90" beatLength="0.25" />\n</tempoMap>' +
  '</dated></global></performance></mpm>';

describe('readMpm then writeMpm, unedited', () => {
  const files = mpmFilesUnder('tests');

  it('finds the MPM documents of the test tree', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it.each(files)('writes %s as a text that says what it says and reads back alike', (path) => {
    const text = readFileSync(path, 'utf8');
    const { record, layout } = read(text);
    const written = writeMpm(record, layout);
    expect(xmlValueDifference(text, written)).toBeNull();
    expect(read(written).record).toEqual(record);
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

describe('readMpmRecord', () => {
  it.each(mpmFilesUnder('tests'))('reads %s as readMpm does, every ref null', (path) => {
    const text = readFileSync(path, 'utf8');
    const alone = readMpmRecord(text);
    if (!alone.ok) throw new Error(alone.error.message);
    expect(alone.value).toEqual(refsCleared(read(text).record));
  });

  it('refuses a text that is not well-formed XML', () => {
    expect(readMpmRecord('<mpm>').ok).toBe(false);
  });
});

describe('xmlValueDifference, the comparison the round trip rests on', () => {
  const text =
    `<mpm xmlns="${NS}"><performance name="p"><global><dated><tempoMap foo="x">` +
    '<tempo date="0.0" bpm="120.0" beatLength="0.25"/>\n<bar/></tempoMap>' +
    '</dated></global></performance></mpm>';

  it('finds no difference in spelling and attribute order alone', () => {
    const respelled = text.replace('date="0.0" bpm="120.0"', 'bpm="1.2E2" date="0"');
    expect(xmlValueDifference(text, respelled)).toBeNull();
  });

  it.each([
    ['a modelled attribute', ' bpm="120.0"'],
    ['an unmodelled attribute', ' foo="x"'],
    ['a modelled element', '<tempo date="0.0" bpm="120.0" beatLength="0.25"/>'],
    ['an unmodelled element', '<bar/>'],
    ['the text between elements', '\n'],
  ])('finds %s dropped', (_what, dropped) => {
    expect(xmlValueDifference(text, text.replace(dropped, ''))).not.toBeNull();
  });

  it('finds a changed value', () => {
    expect(xmlValueDifference(text, text.replace('120.0', '120.5'))).not.toBeNull();
  });
});

describe('readMpm', () => {
  it('refuses a text that is not well-formed XML', () => {
    const result = readMpm('<mpm><performance></mpm>');
    expect(result.ok).toBe(false);
  });

  it('decodes each attribute by its row, absent as null and malformed as its text', () => {
    const text =
      `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="lots"><global><dated>` +
      '<tempoMap><tempo date="0.0" bpm="Allegro" beatLength="0.25x"/></tempoMap>' +
      '</dated></global></performance></mpm>';
    const { record } = read(text);
    const performance = record.performances[0]!;
    expect(performance.name).toBe('p');
    expect(performance.pulsesPerQuarter).toEqual({ malformed: 'lots' });
    const tempo = entriesOf(record)[0] as TempoRecord;
    expect(tempo).toMatchObject({
      kind: 'tempo',
      date: 0,
      bpm: 'Allegro',
      beatLength: { malformed: '0.25x' },
      transitionTo: null,
      id: null,
    });
  });

  it("finds an attribute in no namespace, else in the MPM namespace, else in XML's", () => {
    const text =
      `<mpm xmlns="${NS}" xmlns:m="${NS}"><performance><global><dated><tempoMap>` +
      '<tempo date="0" xml:bpm="1" m:bpm="2" xml:beatLength="0.5"/>' +
      '<tempo m:date="5" date="6" xml:bpm="3"/>' +
      '</tempoMap></dated></global></performance></mpm>';
    const [first, second] = entriesOf(read(text).record);
    expect(first).toMatchObject({ bpm: 2, beatLength: 0.5 });
    expect(second).toMatchObject({ date: 6, bpm: 3 });
  });

  it('keeps an element it does not model in its map, with its date', () => {
    const text =
      `<mpm xmlns="${NS}"><performance><global><dated><tempoMap>` +
      '<foo date="5" bar="x"/><tempo date="0" bpm="60" beatLength="0.25"/>' +
      '</tempoMap></dated></global></performance></mpm>';
    const entries = entriesOf(read(text).record);
    expect(entries.map((entry) => entry.kind)).toEqual(['unmodelled', 'tempo']);
    expect(entries[0]).toMatchObject({ localName: 'foo', date: 5 });
  });

  it('reads note.order in any namespace, as the renderer does', () => {
    const text =
      `<mpm xmlns="${NS}" xmlns:x="urn:x"><performance><global><dated><ornamentationMap>` +
      '<ornament date="0" name.ref="trill" x:note.order="#a #b"/>' +
      '</ornamentationMap></dated></global></performance></mpm>';
    expect(entriesOf(read(text).record)[0]).toMatchObject({ noteOrder: '#a #b' });
  });

  it('gives every node read a distinct ref', () => {
    const { record } = read(SPELLED);
    const [first, second] = entriesOf(record);
    expect(first!.ref).not.toBeNull();
    expect(second!.ref).not.toBeNull();
    expect(first!.ref).not.toBe(second!.ref);
  });

  it('reads the first metadata, its known children in document order, each text unescaped', () => {
    const { record } = read(
      `<mpm xmlns="${NS}"><performance name="p"/><metadata>` +
        '<comment>A &amp; B &lt;C&gt;</comment><foo/><author number="2" xml:id="a">X</author>' +
        '<relatedResources><resource uri="u" type="t"/><bar/><resource/></relatedResources>' +
        '<comment/></metadata><metadata><author>second</author></metadata></mpm>',
    );
    expect(refsCleared(record.metadata)).toEqual({
      kind: 'metadata',
      ref: null,
      children: [
        { kind: 'comment', ref: null, text: 'A & B <C>', id: null },
        { kind: 'author', ref: null, name: 'X', number: 2, id: 'a' },
        {
          kind: 'relatedResources',
          ref: null,
          resources: [
            { kind: 'resource', ref: null, uri: 'u', type: 't', id: null },
            { kind: 'resource', ref: null, uri: null, type: null, id: null },
          ],
        },
        { kind: 'comment', ref: null, text: '', id: null },
      ],
    });
    expect(read(`<mpm xmlns="${NS}"><performance/></mpm>`).record.metadata).toBeNull();
  });

  it('reads a text from before the first child element, the texts around a comment as one', () => {
    const text =
      `<mpm xmlns="${NS}"><metadata><author>Anna<!-- x --> Muster<![CDATA[ cdata]]><i>it</i>` +
      'tail</author><comment>\n  two\n  lines\n</comment></metadata></mpm>';
    const { record, layout } = read(text);
    const [author, comment] = record.metadata!.children as [AuthorRecord, CommentRecord];
    expect(author.name).toBe('Anna Muster');
    expect(comment.text).toBe('\n  two\n  lines\n');
    // The layout leaves out comments and CDATA sections, so the text is written as it reads.
    expect(writeMpm(record, layout)).toContain('<author>Anna Muster<i>it</i>tail</author>');
  });
});

describe('writeMpm', () => {
  it('writes every field in its codec spelling, in table order, the text between kept', () => {
    const { record, layout } = read(SPELLED);
    expect(writeMpm(record, layout)).toBe(WRITTEN);
  });

  it('writes an attribute under the name it was read under', () => {
    const text =
      `<mpm xmlns="${NS}" xmlns:x="urn:x"><performance><global><dated><ornamentationMap>` +
      '<ornament date="0" name.ref="trill" x:note.order="#a #b" id="o1"/>' +
      '</ornamentationMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const [ornament] = entriesOf(record) as [OrnamentRecord];
    const written = writeMpm(withEntries(record, [{ ...ornament, noteOrder: '#b' }]), layout);
    expect(written).toContain('<ornament date="0" name.ref="trill" x:note.order="#b"');
    expect(written).toContain(' id="o1"');
    expect(written).not.toContain('xml:id');
  });

  // The v2 list spelling of note.order: ids get one `#` each, a pitch keyword ends the list, and
  // an empty list is no attribute at all.
  it.each([
    [['a', '#b', ' c '], ' note.order="#a #b #c"'],
    [['a', 'descending pitch', 'b'], ' note.order="descending pitch"'],
    [[], ''],
  ])('writes the note.order list %j as%s', (noteOrder, attribute) => {
    const text =
      `<mpm xmlns="${NS}"><performance><global><dated><ornamentationMap>` +
      '<ornament date="0" name.ref="trill"/></ornamentationMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const [ornament] = entriesOf(record) as [OrnamentRecord];
    const written = writeMpm(withEntries(record, [{ ...ornament, noteOrder }]), layout);
    expect(written).toMatch(new RegExp(`<ornament date="0" name.ref="trill"${attribute} ?/>`));
  });

  it("keeps an attribute of a field's local name in another namespace", () => {
    const text =
      `<mpm xmlns="${NS}" xmlns:x="urn:x"><performance><global><dated><tempoMap>` +
      '<tempo date="0" xml:date="9" bpm="120" x:bpm="7" beatLength="0.25"/>' +
      '</tempoMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const [tempo] = entriesOf(record) as [TempoRecord];
    const written = writeMpm(withEntries(record, [{ ...tempo, bpm: 96 }]), layout);
    expect(written).toContain('xml:date="9"');
    expect(written).toContain('x:bpm="7"');
    expect(entriesOf(read(written).record)[0]).toMatchObject({ date: 0, bpm: 96 });
  });

  it('writes a value as stated where its codec would clamp it or leave it out', () => {
    const text =
      `<mpm xmlns="${NS}"><performance><global><dated><dynamicsMap>` +
      '<dynamics date="0" volume="60" curvature="2.0" subNoteDynamics="false"/>' +
      '</dynamicsMap><ornamentationMap><ornament date="0" name.ref="t" repetitions="0" noteid=""/>' +
      '</ornamentationMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const written = writeMpm(record, layout);
    expect(xmlValueDifference(text, written)).toBeNull();
    expect(read(written).record).toEqual(record);
  });

  it('writes a changed value from the record and leaves the rest alone', () => {
    const { record, layout } = read(SPELLED);
    const [first, second] = entriesOf(record) as [TempoRecord, TempoRecord];
    const edited = withEntries(record, [{ ...first, bpm: 96 }, second]);
    expect(writeMpm(edited, layout)).toBe(WRITTEN.replace('bpm="120"', 'bpm="96"'));
  });

  it('removes an attribute set to null and writes one newly set in table order', () => {
    const { record, layout } = read(SPELLED);
    const [first, second] = entriesOf(record) as [TempoRecord, TempoRecord];
    const edited = withEntries(record, [{ ...first, id: null, meanTempoAt: 0.5 }, second]);
    expect(writeMpm(edited, layout)).toBe(
      WRITTEN.replace(
        'bpm="120" beatLength="0.25" xml:id="t1" />',
        'bpm="120" meanTempoAt="0.5" beatLength="0.25" />',
      ),
    );
  });

  it('writes a value its codec spells by absence where the record sets it', () => {
    const text =
      `<mpm xmlns="${NS}"><performance><global><dated><dynamicsMap>` +
      '<dynamics date="0" volume="60" subNoteDynamics="true"/>' +
      '</dynamicsMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const [dynamics] = entriesOf(record) as [DynamicsRecord];
    const off = writeMpm(withEntries(record, [{ ...dynamics, subNoteDynamics: false }]), layout);
    expect(off).toContain('subNoteDynamics="false"');
    const gone = writeMpm(withEntries(record, [{ ...dynamics, subNoteDynamics: null }]), layout);
    expect(gone).not.toContain('subNoteDynamics');
  });

  it('writes an added instruction as meico writes a new one, right before its successor', () => {
    const { record, layout } = read(SPELLED);
    const [first, second] = entriesOf(record) as [TempoRecord, TempoRecord];
    const added: TempoRecord = {
      kind: 'tempo',
      ref: null,
      date: 720,
      bpm: 100,
      transitionTo: 80,
      meanTempoAt: null,
      beatLength: 0.25,
      id: 'new',
    };
    const edited = withEntries(record, [first, added, second]);
    expect(writeMpm(edited, layout)).toBe(
      WRITTEN.replace(
        '<tempo date="1440"',
        '<tempo date="720" bpm="100" transition.to="80" beatLength="0.25" xml:id="new" />' +
          '<tempo date="1440"',
      ),
    );
  });

  it('writes an instruction added first in its map right before the first one read', () => {
    const { record, layout } = read(SPELLED);
    const entries = entriesOf(record);
    const added: TempoRecord = {
      kind: 'tempo',
      ref: null,
      date: 0,
      bpm: 60,
      transitionTo: null,
      meanTempoAt: null,
      beatLength: 0.25,
      id: null,
    };
    expect(writeMpm(withEntries(record, [added, ...entries]), layout)).toBe(
      WRITTEN.replace(
        '<tempo date="0"',
        '<tempo date="0" bpm="60" beatLength="0.25" /><tempo date="0"',
      ),
    );
  });

  it('writes an instruction added last in its map last in the map element', () => {
    const { record, layout } = read(SPELLED);
    const added: TempoRecord = {
      kind: 'tempo',
      ref: null,
      date: 2880,
      bpm: 60,
      transitionTo: null,
      meanTempoAt: null,
      beatLength: 0.25,
      id: null,
    };
    expect(writeMpm(withEntries(record, [...entriesOf(record), added]), layout)).toBe(
      WRITTEN.replace('</tempoMap>', '<tempo date="2880" bpm="60" beatLength="0.25" /></tempoMap>'),
    );
  });

  it('removes a removed instruction and only its element', () => {
    const { record, layout } = read(SPELLED);
    const [first] = entriesOf(record);
    expect(writeMpm(withEntries(record, [first!]), layout)).toBe(
      WRITTEN.replace('<tempo date="1440" bpm="90" beatLength="0.25" />', ''),
    );
  });

  it('moves a laid-out instruction the record reorders', () => {
    const { record, layout } = read(SPELLED);
    const [first, second] = entriesOf(record);
    const written = writeMpm(withEntries(record, [second!, first!]), layout);
    const firstElement = '<tempo date="0" bpm="120" beatLength="0.25" xml:id="t1" />';
    const secondElement = '<tempo date="1440" bpm="90" beatLength="0.25" />';
    expect(written).toBe(
      WRITTEN.replace(secondElement, '').replace(firstElement, secondElement + firstElement),
    );
    const reread = read(written).record;
    expect(entriesOf(reread).map((entry) => entry.date)).toEqual([1440, 0]);
  });

  /** A map of tempos with `ids`, one per line, as read and as written unedited. */
  const FOUR = (ids: readonly string[]): string => {
    const tempos = ids.map((id) => `\n  <tempo date="0" bpm="60" xml:id="${id}" />`).join('');
    return (
      `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><dated>` +
      `<tempoMap>${tempos}\n</tempoMap></dated></global></performance></mpm>`
    );
  };

  it.each([
    { way: 'later', order: ['t1', 't2', 't0', 't3'], moved: 't0', successor: 't3' },
    { way: 'earlier', order: ['t0', 't3', 't1', 't2'], moved: 't3', successor: 't1' },
  ])('moves an instruction the record moves $way past two others, and only it', (row) => {
    const read4 = read(FOUR(['t0', 't1', 't2', 't3']));
    const byId = new Map(entriesOf(read4.record).map((entry) => [entry.id, entry] as const));
    const reordered = row.order.map((id) => byId.get(id)!);
    const written = writeMpm(withEntries(read4.record, reordered), read4.layout);
    expect(entriesOf(read(written).record).map((entry) => entry.id)).toEqual(row.order);
    // Every other element keeps its line; the moved one goes right before its successor.
    const element = (id: string): string => `<tempo date="0" bpm="60" xml:id="${id}" />`;
    expect(written).toBe(
      FOUR(['t0', 't1', 't2', 't3'])
        .replace(element(row.moved), '')
        .replace(element(row.successor), element(row.moved) + element(row.successor)),
    );
  });

  it('writes a new node with no successor in its slot last in its container', () => {
    const text =
      `<mpm xmlns="${NS}">\n  <metadata/>\n  <performance name="p" pulsesPerQuarter="720">\n` +
      '    <global>\n      <header/>\n    </global>\n  </performance>\n</mpm>';
    const { record, layout } = read(text);
    const performance = record.performances[0]!;
    const part: PartRecord = {
      kind: 'part',
      ref: null,
      name: 'v',
      number: 1,
      midiChannel: 0,
      midiPort: 0,
      id: null,
      header: null,
      dated: null,
    };
    const added: PerformanceRecord = { ...AUTHORED, name: 'q', global: null };
    const edited: MpmRecord = {
      ...record,
      performances: [
        added,
        {
          ...performance,
          global: { ...performance.global!, dated: { kind: 'dated', ref: null, maps: [] } },
          parts: [part],
        },
      ],
    };
    // The new performance goes before the one read, after `<metadata>`; the part after
    // `<global>`; the `<dated>` after `<header>`: each where meico appends one.
    expect(writeMpm(edited, layout)).toBe(
      `<mpm xmlns="${NS}">\n  <metadata />\n  ` +
        '<performance name="q" pulsesPerQuarter="720" />' +
        '<performance name="p" pulsesPerQuarter="720">\n' +
        '    <global>\n      <header />\n    <dated /></global>\n  ' +
        '<part name="v" number="1" midi.channel="0" midi.port="0" /></performance>\n</mpm>',
    );
  });

  it('writes a malformed value as it was read', () => {
    const text =
      `<mpm xmlns="${NS}"><performance><global><dated><tempoMap>` +
      '<tempo date="0" bpm="60" beatLength="quarter"/></tempoMap></dated></global></performance></mpm>';
    const { record, layout } = read(text);
    const [tempo] = entriesOf(record) as [TempoRecord];
    expect(writeMpm(withEntries(record, [{ ...tempo, bpm: 72 }]), layout)).toContain(
      '<tempo date="0" bpm="72" beatLength="quarter" />',
    );
  });

  it('reads back what it wrote', () => {
    const { record, layout } = read(SPELLED);
    const [first, second] = entriesOf(record) as [TempoRecord, TempoRecord];
    const written = writeMpm(withEntries(record, [{ ...first, bpm: 96 }, second]), layout);
    const [rereadFirst] = entriesOf(read(written).record) as [TempoRecord];
    expect(rereadFirst).toMatchObject({ bpm: 96, date: 0, beatLength: 0.25, id: 't1' });
  });

  it('writes a text once, first in its element, escaped', () => {
    const text =
      `<mpm xmlns="${NS}"><metadata><author>A &amp; B<b/>tail</author><comment>c</comment>` +
      '</metadata></mpm>';
    const { record, layout } = read(text);
    expect(writeMpm(record, layout)).toBe(
      `<mpm xmlns="${NS}"><metadata><author>A &amp; B<b />tail</author><comment>c</comment>` +
        '</metadata></mpm>',
    );
    const [author, comment] = record.metadata!.children as [AuthorRecord, CommentRecord];
    const changed: MpmRecord = {
      ...record,
      metadata: {
        ...record.metadata!,
        children: [
          { ...author, name: '<x> & "y"' },
          { ...comment, text: '' },
        ],
      },
    };
    const written = writeMpm(changed, layout);
    expect(written).toBe(
      `<mpm xmlns="${NS}"><metadata><author>&lt;x&gt; &amp; "y"<b />tail</author><comment />` +
        '</metadata></mpm>',
    );
    expect(read(written).record.metadata!.children[0]).toMatchObject({ name: '<x> & "y"' });
  });

  it.each([
    ['in a document read without one', [0]],
    ['in a document whose performances the record reorders', [1, 0]],
  ])('writes a new metadata right before the first performance %s', (_, order) => {
    const text = `<mpm xmlns="${NS}">\n  <performance name="a"/>\n  <performance name="b"/>\n</mpm>`;
    const { record, layout } = read(text);
    const performances = order.map((index) => record.performances[index]!);
    const edited: MpmRecord = { ...record, metadata: METADATA, performances };
    const written = writeMpm(edited, layout);
    const first = order[0] === 0 ? 'a' : 'b';
    expect(written).toContain(
      `<mpm xmlns="${NS}">\n  <metadata><author>N</author></metadata><performance name="${first}" />`,
    );
    expect(read(written).record.metadata).toEqual({
      ...METADATA,
      ref: 1,
      children: [{ ...METADATA.children[0]!, ref: 2 }],
    });
  });

  it('writes a new metadata last in a root that holds no performance', () => {
    const { record, layout } = read(`<mpm xmlns="${NS}"><foo/></mpm>`);
    expect(writeMpm({ ...record, metadata: METADATA }, layout)).toBe(
      `<mpm xmlns="${NS}"><foo /><metadata><author>N</author></metadata></mpm>`,
    );
  });

  it('keeps a metadata read in its place, after the performances too', () => {
    const text = `<mpm xmlns="${NS}"><performance name="a"/><metadata/></mpm>`;
    const { record, layout } = read(text);
    const edited: MpmRecord = {
      ...record,
      metadata: { ...record.metadata!, children: METADATA.children },
      performances: [...record.performances, { ...record.performances[0]!, ref: null }],
    };
    // The new performance goes last in the root, as one with no successor in its slot goes.
    expect(writeMpm(edited, layout)).toBe(
      `<mpm xmlns="${NS}"><performance name="a" /><metadata><author>N</author></metadata>` +
        '<performance name="a" /></mpm>',
    );
  });
});

/** A metadata holding one author, every node new. */
const METADATA: MetadataRecord = {
  kind: 'metadata',
  ref: null,
  children: [{ kind: 'author', ref: null, name: 'N', number: null, id: null }],
};

/**
 * `value` as a new document's record reads back: every null field of a node whose row has a
 * `writeDefault` holding that default, at any depth.
 */
function withWriteDefaults(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withWriteDefaults);
  if (typeof value !== 'object' || value === null) return value;
  const node = value as Readonly<Record<string, unknown>>;
  const schema = typeof node['kind'] === 'string' ? SCHEMA_OF_KIND.get(node['kind']) : undefined;
  const localName = typeof node['localName'] === 'string' ? node['localName'] : node['kind'];
  const rows = schema?.writeFields?.(String(localName)) ?? schema?.fields ?? {};
  return Object.fromEntries(
    Object.entries(node).map(([key, field]) => {
      const row = rows[key];
      if (field === null && row?.writeDefault !== undefined) return [key, row.writeDefault];
      return [key, withWriteDefaults(field)];
    }),
  );
}

/** A performance built from literals: a global tempo map and a part with an ornament style. */
const AUTHORED: PerformanceRecord = {
  kind: 'performance',
  ref: null,
  name: 'authored',
  pulsesPerQuarter: 720,
  id: null,
  global: {
    kind: 'global',
    ref: null,
    header: null,
    dated: {
      kind: 'dated',
      ref: null,
      maps: [
        {
          kind: 'map',
          ref: null,
          localName: 'tempoMap',
          maps: [],
          entries: [
            {
              kind: 'tempo',
              ref: null,
              date: 0,
              bpm: 120,
              transitionTo: null,
              meanTempoAt: null,
              beatLength: 0.25,
              id: 't0',
            },
          ],
        },
      ],
    },
  },
  parts: [],
};

describe('writeMpm with no layout', () => {
  it.each(mpmFilesUnder('tests'))(
    'writes %s, read with its refs, as a new document of the same record',
    (path) => {
      const { record } = read(readFileSync(path, 'utf8'));
      const back = readMpmRecord(writeMpm(record));
      if (!back.ok) throw new Error(back.error.message);
      expect(refsCleared(back.value)).toEqual(withWriteDefaults(refsCleared(record)));
    },
  );

  it('writes a record built from literals as a new document, each element as meico writes it', () => {
    const record: MpmRecord = {
      kind: 'mpm',
      ref: null,
      localName: 'mpm',
      metadata: null,
      performances: [AUTHORED],
    };
    expect(writeMpm(record)).toBe(
      `<mpm xmlns="${NS}"><performance name="authored" pulsesPerQuarter="720"><global><dated>` +
        '<tempoMap><tempo date="0" bpm="120" beatLength="0.25" xml:id="t0" /></tempoMap>' +
        '</dated></global></performance></mpm>',
    );
  });

  it('writes a null field with a write default as that default', () => {
    const ornament = entriesOf(
      read(
        `<mpm xmlns="${NS}"><performance name="p"><global><dated><ornamentationMap>` +
          '<ornament date="0" name.ref="trill"/></ornamentationMap></dated></global></performance></mpm>',
      ).record,
    )[0] as OrnamentRecord;
    const record = readMpmRecord(
      writeMpm({
        kind: 'mpm',
        ref: null,
        localName: 'mpm',
        metadata: null,
        performances: [
          {
            ...AUTHORED,
            global: {
              kind: 'global',
              ref: null,
              header: null,
              dated: {
                kind: 'dated',
                ref: null,
                maps: [
                  {
                    kind: 'map',
                    ref: null,
                    localName: 'ornamentationMap',
                    maps: [],
                    entries: [{ ...ornament, ref: null }],
                  },
                ],
              },
            },
          },
        ],
      }),
    );
    if (!record.ok) throw new Error(record.error.message);
    expect(ornament.scale).toBeNull();
    expect((entriesOf(record.value)[0] as OrnamentRecord).scale).toBe(
      SCHEMA_OF_KIND.get('ornament')?.fields['scale']?.writeDefault,
    );
  });

  it.each(mpmFilesUnder('tests'))(
    'writes the record of %s, read without its layout, as a text that reads back alike',
    (path) => {
      const alone = readMpmRecord(readFileSync(path, 'utf8'));
      if (!alone.ok) throw new Error(alone.error.message);
      const written = writeMpm(alone.value);
      const again = readMpmRecord(written);
      if (!again.ok) throw new Error(again.error.message);
      expect(again.value).toEqual(withWriteDefaults(alone.value));
      expect(writeMpm(again.value)).toBe(written);
    },
  );
});

describe('a temporal value of an exponent magnitude', () => {
  it('is written as the grammar reads it, and reads back to the same value', () => {
    const { record, layout } = read(
      `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><header>` +
        '<ornamentationStyles><styleDef name="s"><ornamentDef name="o">' +
        '<temporalSpread frame.offset="-1ticks" frameLength="100ticks"/>' +
        '</ornamentDef></styleDef></ornamentationStyles></header></global></performance></mpm>',
    );
    const offset = { value: -8.000000000000001e-7, suffix: 'ticks' } as const;
    const spread = (node: MpmRecord) =>
      node.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!.defs[0]! as {
        temporalSpreads: readonly { frameOffset: unknown }[];
      };
    const def = spread(record);
    const edited = {
      ...record,
      performances: [
        {
          ...record.performances[0]!,
          global: {
            ...record.performances[0]!.global!,
            header: {
              ...record.performances[0]!.global!.header!,
              styleCollections: [
                {
                  ...record.performances[0]!.global!.header!.styleCollections[0]!,
                  styleDefs: [
                    {
                      ...record.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!,
                      defs: [
                        {
                          ...def,
                          temporalSpreads: [{ ...def.temporalSpreads[0]!, frameOffset: offset }],
                        } as never,
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
    } as MpmRecord;
    const text = writeMpm(edited, layout);
    expect(text).toContain('frame.offset="-0.0000008000000000000001ticks"');
    expect(spread(read(text).record).temporalSpreads[0]!.frameOffset).toEqual(offset);
  });
});
