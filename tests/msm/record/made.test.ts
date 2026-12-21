import { describe, expect, it } from 'vitest';
import type { MsmRecord } from '../../../src/msm/record/document.js';
import {
  madeMsm,
  msmEntry,
  readMsm,
  readMsmRecord,
  writeMsm,
  type MadeTree,
  type MsmRead,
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

/** The record and layout `text` reads as. */
function readOf(text: string): MsmRead {
  const read = readMsm(text);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

/** An element named `localName` in `namespaceURI`, carrying `attributes`, holding `children`. */
function tree(
  localName: string,
  attributes: readonly ParsedAttribute[] = [],
  children: readonly MadeTree[] = [],
  { namespaceURI = '', text = '' } = {},
): MadeTree {
  return { localName, namespaceURI, attributes, text, children };
}

/** What meico's `Msm.createMsm` and `Msm.makePartFromString` and the converter write. */
const SKELETON =
  '<msm title="A Title" xml:id="mdiv1" pulsesPerQuarter="720"><global><header /><dated>' +
  '<timeSignatureMap /><keySignatureMap /><markerMap /><sectionMap /><phraseMap /><sequencingMap />' +
  '<pedalMap /><miscMap /></dated></global><part name="Piano" number="1" midi.channel="0" ' +
  'midi.port="0" xml:id="staff1"><header /><dated><timeSignatureMap /><keySignatureMap />' +
  '<markerMap /><sequencingMap /><pedalMap /><phraseMap /><miscMap><tupletSpanMap />' +
  '<staffDef xmlns="http://www.music-encoding.org/ns/mei" n="1" date="0" /></miscMap><score>' +
  '<note xml:id="n1" date="0" midi.pitch="61" pitchname="c" accidentals="1" octave="4" ' +
  'duration="720"><lyrics verse="1">a &amp; &lt;b&gt;</lyrics></note></score></dated></part></msm>';

/** {@link SKELETON} as a made tree. */
function skeletonTree(): MadeTree {
  const maps = (names: readonly string[]): MadeTree[] => names.map((name) => tree(name));
  const lyrics = tree('lyrics', [attribute('verse', '1')], [], { text: 'a & <b>' });
  const note = tree(
    'note',
    [
      attribute('xml:id', 'n1', XML),
      attribute('date', '0'),
      attribute('midi.pitch', '61'),
      attribute('pitchname', 'c'),
      attribute('accidentals', '1'),
      attribute('octave', '4'),
      attribute('duration', '720'),
    ],
    [lyrics],
  );
  const staffDef = tree('staffDef', [attribute('n', '1'), attribute('date', '0')], [], {
    namespaceURI: MEI,
  });
  const global = tree(
    'global',
    [],
    [
      tree('header'),
      tree(
        'dated',
        [],
        maps([
          'timeSignatureMap',
          'keySignatureMap',
          'markerMap',
          'sectionMap',
          'phraseMap',
          'sequencingMap',
          'pedalMap',
          'miscMap',
        ]),
      ),
    ],
  );
  const part = tree(
    'part',
    [
      attribute('name', 'Piano'),
      attribute('number', '1'),
      attribute('midi.channel', '0'),
      attribute('midi.port', '0'),
      attribute('xml:id', 'staff1', XML),
    ],
    [
      tree('header'),
      tree(
        'dated',
        [],
        [
          ...maps(['timeSignatureMap', 'keySignatureMap', 'markerMap', 'sequencingMap']),
          ...maps(['pedalMap', 'phraseMap']),
          tree('miscMap', [], [tree('tupletSpanMap'), staffDef]),
          tree('score', [], [note]),
        ],
      ),
    ],
  );
  return tree(
    'msm',
    [
      attribute('title', 'A Title'),
      attribute('xml:id', 'mdiv1', XML),
      attribute('pulsesPerQuarter', '720'),
    ],
    [global, part],
  );
}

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

describe('writeMsm', () => {
  it("writes the fields in table order whatever the order of the node's properties", () => {
    const note = msmEntry('note', { xmlId: 'n', date: 0, duration: 720, midiPitch: 60 });
    const reversed = Object.fromEntries(Object.entries(note).reverse()) as unknown as typeof note;
    const record: MsmRecord = {
      ...recordOf('<msm/>'),
      global: {
        kind: 'global',
        ref: null,
        dated: {
          kind: 'dated',
          ref: null,
          maps: [{ kind: 'map', ref: null, localName: 'score', entries: [reversed] }],
        },
      },
    };
    expect(writeMsm(record)).toContain(
      '<note date="0" duration="720" midi.pitch="60" xml:id="n" />',
    );
  });
});

describe('madeMsm', () => {
  it('reads a made tree as readMsm reads the text written for it, refs included', () => {
    const made = madeMsm(skeletonTree());
    expect(made.record).toEqual(readOf(SKELETON).record);
  });

  it("writes the text it was made from, as readMsm's layout writes it", () => {
    const made = madeMsm(skeletonTree());
    const read = readOf(SKELETON);
    const written = writeMsm(made.record, made.layout);
    expect(written).toBe(writeMsm(read.record, read.layout));
    expect(xmlValueDifference(written, SKELETON)).toBeNull();
  });

  it('reads the fields its table finds and leaves every other attribute to its element', () => {
    const made = madeMsm(
      tree(
        'msm',
        [],
        [
          tree(
            'part',
            [],
            [
              tree(
                'dated',
                [],
                [
                  tree(
                    'score',
                    [],
                    [
                      tree('note', [
                        attribute('xml:id', 'n1', XML),
                        attribute('date', '0.0'),
                        attribute('staff', '1'),
                        attribute('duration', 'x'),
                        attribute('layer', '1'),
                      ]),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
    const note = made.record.parts[0]!.dated!.maps[0]!.entries[0]!;
    expect(note).toMatchObject({
      kind: 'entry',
      localName: 'note',
      xmlId: 'n1',
      date: 0,
      duration: { malformed: 'x' },
      midiPitch: null,
      children: [],
    });
    expect(writeMsm(made.record, made.layout)).toContain(
      '<note staff="1" layer="1" date="0" duration="x" xml:id="n1" />',
    );
  });

  it('writes a field found under another name under that name', () => {
    const made = madeMsm(
      tree(
        'msm',
        [],
        [
          tree(
            'global',
            [],
            [
              tree(
                'dated',
                [],
                [
                  tree(
                    'miscMap',
                    [],
                    [
                      tree(
                        'tupletSpan',
                        [attribute('mei:velocity', '64', MEI), attribute('num', '3')],
                        [],
                        {
                          namespaceURI: MEI,
                        },
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
    expect(made.record.global!.dated!.maps[0]!.entries[0]!.velocity).toBe(64);
    expect(writeMsm(made.record, made.layout)).toContain(
      '<tupletSpan xmlns="http://www.music-encoding.org/ns/mei" num="3" mei:velocity="64"',
    );
  });

  it('writes an entry the record gains after it was made as a new element', () => {
    const made = madeMsm(skeletonTree());
    const part = made.record.parts[0]!;
    const maps = part.dated!.maps.map((map) =>
      map.localName === 'score'
        ? { ...map, entries: [...map.entries, msmEntry('rest', { date: 720, duration: 720 })] }
        : map,
    );
    const edited = { ...made.record, parts: [{ ...part, dated: { ...part.dated!, maps } }] };
    const written = writeMsm(edited, made.layout);
    expect(written).toContain('</lyrics></note><rest date="720" duration="720" /></score>');
    expect(readMsm(written).ok).toBe(true);
  });
});

describe('msmEntry at the package root', () => {
  it('is the record module function, and makes an entry that copies nothing', async () => {
    const root = await import('../../../src/index.js');
    expect(root.msmEntry).toBe(msmEntry);
    const note = root.msmEntry('note', { xmlId: 'n', date: 0, duration: 720, midiPitch: 60 });
    expect(note.copyOf).toBeNull();
    expect(note.velocity).toBeNull();
  });
});
