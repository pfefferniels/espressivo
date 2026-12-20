import { describe, expect, it } from 'vitest';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmGlobalRecord,
  MsmMapRecord,
  MsmNode,
  MsmRecord,
} from '../../../src/msm/record/document.js';
import {
  PLAIN_ELEMENT,
  madeEntry,
  madeMsm,
  madePart,
  madeRoot,
  msmEntry,
  readMsm,
  readMsmRecord,
  writeMsm,
  type MadeElement,
} from '../../../src/msm/record/xml.js';
import type { ParsedAttribute } from '../../../src/xml/layout.js';
import { xmlValueDifference } from '../../support/xmlValues.js';

const XML = 'http://www.w3.org/XML/1998/namespace';
const MEI = 'http://www.music-encoding.org/ns/mei';

/** The attribute `qualifiedName="value"`, in `namespaceURI`. */
function attribute(qualifiedName: string, value: string, namespaceURI = ''): ParsedAttribute {
  return {
    qualifiedName,
    localName: qualifiedName.slice(qualifiedName.indexOf(':') + 1),
    namespaceURI,
    value,
  };
}

/** The record `text` reads as, every ref null. */
function recordOf(text: string): MsmRecord {
  const read = readMsmRecord(text);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

/** `value` with every ref null, as a record read without its layout holds it. */
function refless(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'ref' ? null : v)));
}

/** What `Msm.createMsm`, `Msm.makePartFromString` and the converter's elements wrote. */
const SKELETON =
  '<msm title="A Title" xml:id="mdiv1" pulsesPerQuarter="720"><global><header /><dated>' +
  '<timeSignatureMap /><keySignatureMap /><markerMap /><sectionMap /><phraseMap /><sequencingMap />' +
  '<pedalMap /><miscMap /></dated></global><part name="Piano" number="1" midi.channel="0" ' +
  'midi.port="0" xml:id="staff1"><header /><dated><timeSignatureMap /><keySignatureMap />' +
  '<markerMap /><sequencingMap /><pedalMap /><phraseMap /><miscMap><tupletSpanMap />' +
  '<staffDef xmlns="http://www.music-encoding.org/ns/mei" n="1" date="0" /></miscMap><score>' +
  '<note xml:id="n1" date="0" midi.pitch="61" pitchname="c" accidentals="1" octave="4" ' +
  'duration="720"><lyrics verse="1">a &amp; &lt;b&gt;</lyrics></note></score></dated></part></msm>';

/** {@link SKELETON} made from records and the elements they are written as. */
function madeSkeleton(): {
  readonly record: MsmRecord;
  readonly elementOf: Map<MsmNode, MadeElement>;
} {
  const elementOf = new Map<MsmNode, MadeElement>();
  // The node `made` gives, changed by `change`, written as `made` says with `element` added.
  const kept = <N extends MsmNode>(
    made: { readonly node: N; readonly element: MadeElement },
    change: Partial<N>,
    element: Partial<MadeElement> = {},
  ): N => {
    const node = { ...made.node, ...change };
    elementOf.set(node, { ...made.element, ...element });
    return node;
  };
  const plain = { node: null, element: PLAIN_ELEMENT };
  const map = (localName: string, entries: readonly MsmEntryRecord[] = []): MsmMapRecord => ({
    kind: 'map',
    ref: null,
    localName,
    entries,
  });
  const dated = (maps: readonly MsmMapRecord[]): MsmDatedRecord => ({
    kind: 'dated',
    ref: null,
    maps,
  });
  const lyrics = kept(madeEntry('lyrics', '', [attribute('verse', '1')]), {}, { text: 'a & <b>' });
  const note = kept(
    madeEntry('note', '', [
      attribute('xml:id', 'n1', XML),
      attribute('date', '0'),
      attribute('midi.pitch', '61'),
      attribute('pitchname', 'c'),
      attribute('accidentals', '1'),
      attribute('octave', '4'),
      attribute('duration', '720'),
    ]),
    { children: [lyrics] },
  );
  const clone = kept(madeEntry('staffDef', MEI, [attribute('n', '1'), attribute('date', '0')]), {});
  const part = kept(
    madePart([
      attribute('name', 'Piano'),
      attribute('number', '1'),
      attribute('midi.channel', '0'),
      attribute('midi.port', '0'),
      attribute('xml:id', 'staff1', XML),
    ]),
    {
      dated: dated([
        map('timeSignatureMap'),
        map('keySignatureMap'),
        map('markerMap'),
        map('sequencingMap'),
        map('pedalMap'),
        map('phraseMap'),
        map('miscMap', [msmEntry('tupletSpanMap', {}), clone]),
        map('score', [note]),
      ]),
    },
    { leading: ['header'] },
  );
  const global = kept<MsmGlobalRecord>(
    { ...plain, node: { kind: 'global', ref: null, dated: null } },
    {
      dated: dated(
        [
          'timeSignatureMap',
          'keySignatureMap',
          'markerMap',
          'sectionMap',
          'phraseMap',
          'sequencingMap',
          'pedalMap',
          'miscMap',
        ].map((name) => map(name)),
      ),
    },
    { leading: ['header'] },
  );
  const record = kept(
    madeRoot('msm', [
      attribute('title', 'A Title'),
      attribute('xml:id', 'mdiv1', XML),
      attribute('pulsesPerQuarter', '720'),
    ]),
    { global, parts: [part] },
  );
  return { record, elementOf };
}

/** The element `elementOf` gives `node`, or the plain one. */
const elementIn =
  (elementOf: ReadonlyMap<MsmNode, MadeElement>) =>
  (node: MsmNode): MadeElement =>
    elementOf.get(node) ?? PLAIN_ELEMENT;

describe('writeMsm without a layout', () => {
  it('writes every node as a new element in no namespace, holding its fields in table order', () => {
    const record: MsmRecord = {
      ...recordOf('<msm title="t" pulsesPerQuarter="720"/>'),
      parts: [
        {
          ...recordOf('<msm><part name="p" number="1" midi.channel="0" midi.port="0"/></msm>')
            .parts[0]!,
          dated: {
            kind: 'dated',
            ref: null,
            maps: [
              {
                kind: 'map',
                ref: null,
                localName: 'score',
                entries: [msmEntry('note', { duration: 720, date: 0, midiPitch: 60, xmlId: 'n' })],
              },
            ],
          },
        },
      ],
    };
    expect(writeMsm(record)).toBe(
      '<msm title="t" pulsesPerQuarter="720"><part name="p" number="1" midi.channel="0" ' +
        'midi.port="0"><dated><score><note date="0" duration="720" midi.pitch="60" xml:id="n" />' +
        '</score></dated></part></msm>',
    );
  });
});

describe('madeEntry', () => {
  it('reads the fields its table finds and leaves every other attribute to its element', () => {
    const { node, element } = madeEntry('note', '', [
      attribute('xml:id', 'n1', XML),
      attribute('date', '0.0'),
      attribute('pitchname', 'c'),
      attribute('duration', 'x'),
      attribute('layer', '1'),
    ]);
    expect(node).toMatchObject({
      kind: 'entry',
      ref: null,
      localName: 'note',
      xmlId: 'n1',
      date: 0,
      duration: { malformed: 'x' },
      midiPitch: null,
      children: [],
    });
    expect(element.attributes.map((a) => a.qualifiedName)).toEqual(['pitchname', 'layer']);
    expect(element.names).toBeNull();
  });

  it('keeps the name of a field found under another, as readMsm keeps it', () => {
    const { node, element } = madeEntry('tupletSpan', MEI, [
      attribute('mei:velocity', '64', MEI),
      attribute('num', '3'),
    ]);
    expect(node.velocity).toBe(64);
    expect(element).toMatchObject({ namespaceURI: MEI, attributes: [{ qualifiedName: 'num' }] });
    expect(element.names?.get('velocity')).toEqual({
      qualifiedName: 'mei:velocity',
      namespaceURI: MEI,
    });
  });
});

describe('madeMsm', () => {
  it('writes the document the converter writes, value for value', () => {
    const { record, elementOf } = madeSkeleton();
    const { record: made, layout } = madeMsm(record, elementIn(elementOf));
    expect(xmlValueDifference(writeMsm(made, layout), SKELETON)).toBeNull();
  });

  it('makes a record that reads back from what it writes, refs aside', () => {
    const { record, elementOf } = madeSkeleton();
    const made = madeMsm(record, elementIn(elementOf));
    expect(refless(made.record)).toEqual(refless(record));
    expect(refless(recordOf(writeMsm(made.record, made.layout)))).toEqual(refless(made.record));
  });

  it('gives every node a distinct ref, in document order', () => {
    const { record, elementOf } = madeSkeleton();
    const { record: made } = madeMsm(record, elementIn(elementOf));
    const refs: number[] = [];
    JSON.stringify(made, (key, value: unknown) => {
      if (key === 'ref') refs.push(value as number);
      return value;
    });
    expect(refs.every((ref) => typeof ref === 'number')).toBe(true);
    expect(refs).toEqual([...refs].sort((a, b) => a - b));
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('asks for the element of every node once, in document order', () => {
    const { record, elementOf } = madeSkeleton();
    const asked: MsmNode[] = [];
    madeMsm(record, (node) => {
      asked.push(node);
      return elementIn(elementOf)(node);
    });
    const names = asked.map((node) =>
      node.kind === 'entry' || node.kind === 'map' ? node.localName : node.kind,
    );
    expect(names.slice(0, 4)).toEqual(['msm', 'global', 'dated', 'timeSignatureMap']);
    expect(names.slice(-6)).toEqual([
      'miscMap',
      'tupletSpanMap',
      'staffDef',
      'score',
      'note',
      'lyrics',
    ]);
    expect(new Set(asked).size).toBe(25);
    expect(asked).toHaveLength(25);
  });

  it('writes an entry the record gains after it was made as a new element', () => {
    const { record, elementOf } = madeSkeleton();
    const made = madeMsm(record, elementIn(elementOf));
    const part = made.record.parts[0]!;
    const maps = part.dated!.maps.map((map) =>
      map.localName === 'score'
        ? { ...map, entries: [...map.entries, msmEntry('rest', { date: 720, duration: 720 })] }
        : map,
    );
    const edited = { ...made.record, parts: [{ ...part, dated: { ...part.dated!, maps } }] };
    const written = writeMsm(edited, made.layout);
    expect(written).toContain('</lyrics></note><rest date="720" duration="720" /></score>');
    const reread = readMsm(written);
    expect(reread.ok).toBe(true);
  });
});
