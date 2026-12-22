import { describe, expect, it } from 'vitest';
import {
  XML_NAMESPACE,
  foundAttribute,
  frozenMsm,
  insertByDate,
  lastFirstWhere,
  newDraft,
  newMsmDraft,
  newPartDraft,
  requireChild,
  setAttribute,
  type Draft,
  type DraftAttribute,
} from '../../src/mei/msmDraft.js';
import { readMsm, writeMsm } from '../../src/msm/record/xml.js';
import { xmlValueDifference } from '../support/xmlValues.js';

const MEI = 'http://www.music-encoding.org/ns/mei';

/** A draft named `localName`, dated `date` where given, holding `children`. */
function dated(localName: string, date: number | null, children: Draft[] = []): Draft {
  const draft = newDraft(localName);
  if (date !== null) setAttribute(draft, 'date', String(date));
  draft.children.push(...children);
  return draft;
}

/** The attribute `localName` in `namespaceURI`, under `prefix` where given. */
function attribute(
  localName: string,
  namespaceURI: string,
  value: string,
  prefix = '',
): DraftAttribute {
  return {
    qualifiedName: prefix === '' ? localName : `${prefix}:${localName}`,
    localName,
    namespaceURI,
    value,
  };
}

describe('insertByDate', () => {
  it('puts an entry with no date last', () => {
    const map = dated('score', null, [dated('note', 720)]);
    const entry = dated('note', null);
    insertByDate(entry, map);
    expect(map.children.at(-1)).toBe(entry);
  });

  it('puts an entry last where nothing below the map is dated', () => {
    const map = dated('score', null, [dated('note', null), dated('note', null)]);
    const entry = dated('note', 0);
    insertByDate(entry, map);
    expect(map.children.indexOf(entry)).toBe(2);
  });

  it('puts an entry right after the last child that is not later', () => {
    const map = dated('score', null, [
      dated('note', 0),
      dated('note', 720),
      dated('note', 720),
      dated('note', 1440),
    ]);
    const entry = dated('note', 720);
    insertByDate(entry, map);
    expect(map.children.indexOf(entry)).toBe(3);
  });

  it('puts an entry first where every dated draft below the map is later', () => {
    const map = dated('score', null, [dated('note', 720), dated('note', 1440)]);
    const entry = dated('note', 0);
    insertByDate(entry, map);
    expect(map.children[0]).toBe(entry);
  });

  it('puts an entry first where the draft found is below a child of the map', () => {
    // meico's `indexOf` answers -1 for a grandchild, so the entry goes to index 0.
    const map = dated('score', null, [
      dated('note', 0, [dated('lyrics', 500)]),
      dated('note', 1000),
    ]);
    const entry = dated('note', 600);
    insertByDate(entry, map);
    expect(map.children[0]).toBe(entry);
    expect(map.children).toHaveLength(3);
  });
});

describe('insertByDate, filling a map in date order', () => {
  /**
   * The work counted is every read of a draft's attributes: the lookups `insertByDate` makes.
   * In date order each insertion stops at the last entry, so the reads grow with the entries and
   * not with their square.
   */
  it('reads a bounded number of attribute lists per entry', () => {
    let reads = 0;
    const counted = (draft: Draft): Draft => ({
      ...draft,
      attributes: new Proxy(draft.attributes, {
        get(target, key, receiver) {
          if (key === 'find' || key === 'filter') reads += 1;
          return Reflect.get(target, key, receiver) as unknown;
        },
      }),
    });
    const fill = (entries: number): number => {
      reads = 0;
      const map = newDraft('score');
      for (let at = 0; at < entries; at += 1) insertByDate(counted(dated('note', at * 360)), map);
      expect(map.children).toHaveLength(entries);
      return reads;
    };
    expect(fill(4000)).toBeLessThanOrEqual(4 * 4000);
    expect(fill(4000) / fill(400)).toBeLessThanOrEqual(11);
  });
});

describe('lastFirstWhere', () => {
  it('yields the drafts below in reverse document order, a subtree before its root', () => {
    const map = dated('score', null, [
      dated('a', null, [dated('a1', null), dated('a2', null)]),
      dated('b', null, [dated('b1', null)]),
    ]);
    const names = [...lastFirstWhere(map, () => true)].map((draft) => draft.localName);
    expect(names).toEqual(['b1', 'b', 'a2', 'a1', 'a']);
  });
});

describe('foundAttribute', () => {
  it('finds the attribute in no namespace first, then in its own, then in XML', () => {
    const draft: Draft = { ...newDraft('staffDef'), namespaceURI: MEI };
    const xml = attribute('n', XML_NAMESPACE, 'x', 'xml');
    const own = attribute('n', MEI, 'own', 'mei');
    const plain = attribute('n', '', 'plain');
    draft.attributes.push(xml, own);
    expect(foundAttribute(draft, 'n')).toBe(own);
    draft.attributes.push(plain);
    expect(foundAttribute(draft, 'n')).toBe(plain);
    expect(foundAttribute({ ...draft, attributes: [xml] }, 'n')).toBe(xml);
    expect(foundAttribute({ ...draft, attributes: [attribute('n', 'urn:x', 'y', 'x')] }, 'n')).toBe(
      null,
    );
  });
});

describe('setAttribute', () => {
  it('puts the attribute last, removing the one it replaces', () => {
    const draft = newDraft('note');
    setAttribute(draft, 'date', '0');
    setAttribute(draft, 'duration', '720');
    setAttribute(draft, 'date', '720');
    expect(draft.attributes.map((a) => [a.qualifiedName, a.value])).toEqual([
      ['duration', '720'],
      ['date', '720'],
    ]);
  });
});

describe('frozenMsm', () => {
  /** A document of one part, holding a note with lyrics and an MEI element in its `miscMap`. */
  function drafted(): ReturnType<typeof newMsmDraft> {
    const msm = newMsmDraft('A Title', 'mdiv1', 720);
    const part = newPartDraft('Piano', '1', 0, 0);
    const note = dated('note', 0);
    setAttribute(note, 'midi.pitch', '61');
    setAttribute(note, 'pitchname', 'c');
    const lyrics = newDraft('lyrics');
    lyrics.text = 'a & <b>';
    note.children.push(lyrics);
    insertByDate(note, requireChild(part, 'score'));
    const staffDef: Draft = { ...dated('staffDef', 0), namespaceURI: MEI };
    requireChild(part, 'miscMap').children.push(staffDef);
    msm.parts.push(part);
    return msm;
  }

  it('writes each environment as an empty header and then its maps in a dated', () => {
    const { record, layout } = frozenMsm(drafted());
    expect(
      xmlValueDifference(
        writeMsm(record, layout),
        '<msm title="A Title" xml:id="mdiv1" pulsesPerQuarter="720"><global><header/><dated>' +
          '<timeSignatureMap/><keySignatureMap/><markerMap/><sectionMap/><phraseMap/>' +
          '<sequencingMap/><pedalMap/><miscMap/></dated></global><part name="Piano" number="1" ' +
          'midi.channel="0" midi.port="0"><header/><dated><timeSignatureMap/><keySignatureMap/>' +
          '<markerMap/><sequencingMap/><pedalMap/><phraseMap/><miscMap><tupletSpanMap/>' +
          '<staffDef xmlns="http://www.music-encoding.org/ns/mei" date="0"/></miscMap><score>' +
          '<note date="0" midi.pitch="61" pitchname="c"><lyrics>a &amp; &lt;b&gt;</lyrics></note>' +
          '</score></dated></part></msm>',
      ),
    ).toBeNull();
  });

  it('makes the record and layout readMsm reads from the text it writes', () => {
    const made = frozenMsm(drafted());
    const read = readMsm(writeMsm(made.record, made.layout));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(made.record).toEqual(read.value.record);
    expect(writeMsm(made.record, made.layout)).toBe(writeMsm(read.value.record, read.value.layout));
  });

  it('leaves the drafts as they were', () => {
    const msm = drafted();
    const before = structuredClone(msm);
    frozenMsm(msm);
    expect(msm).toEqual(before);
  });
});
