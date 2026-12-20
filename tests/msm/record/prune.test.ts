import { describe, expect, it } from 'vitest';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmRecord,
} from '../../../src/msm/record/document.js';
import { deleteEmptyMaps, removeRests } from '../../../src/msm/record/prune.js';
import { readMsmRecord } from '../../../src/msm/record/xml.js';

/** The record `text` reads as. */
function recordOf(text: string): MsmRecord {
  const read = readMsmRecord(text);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

/** A document whose global `<dated>` holds `global` and whose one part's holds `part`. */
function document(global: string, part: string): MsmRecord {
  return recordOf(
    `<msm title="T" pulsesPerQuarter="720"><global><header/><dated>${global}</dated></global>` +
      `<part name="P" number="1" midi.channel="0" midi.port="0"><header/><dated>${part}</dated>` +
      '</part></msm>',
  );
}

/** The names of `dated`'s maps, each with the names of its entries and theirs. */
function shape(dated: MsmDatedRecord | null | undefined): unknown {
  const named = (node: MsmEntryRecord): unknown =>
    node.children.length === 0 ? node.localName : { [node.localName]: node.children.map(named) };
  return dated?.maps.map((map) => ({ [map.localName]: map.entries.map(named) }));
}

describe('deleteEmptyMaps', () => {
  it('removes each map that holds no entry, in the global environment and in parts', () => {
    const msm = deleteEmptyMaps(
      document(
        '<timeSignatureMap><timeSignature date="0"/></timeSignatureMap><markerMap/>',
        '<keySignatureMap/><sequencingMap/>',
      ),
    );
    expect(shape(msm.global?.dated)).toEqual([{ timeSignatureMap: ['timeSignature'] }]);
    expect(shape(msm.parts[0]?.dated)).toEqual([]);
  });

  it('keeps every map whose name does not contain Map, empty or not', () => {
    const msm = deleteEmptyMaps(document('', '<score/><markerMap/><pedalMap><pedal/></pedalMap>'));
    expect(shape(msm.parts[0]?.dated)).toEqual([{ score: [] }, { pedalMap: ['pedal'] }]);
  });

  it('removes an empty entry named as a map, and keeps the map it emptied', () => {
    const msm = deleteEmptyMaps(
      document(
        '',
        '<miscMap><tupletSpanMap/><tupletSpanMap><tupletSpan/></tupletSpanMap></miscMap>',
      ),
    );
    expect(shape(msm.parts[0]?.dated)).toEqual([{ miscMap: [{ tupletSpanMap: ['tupletSpan'] }] }]);
    const emptied = deleteEmptyMaps(document('', '<miscMap><tupletSpanMap/></miscMap>'));
    expect(shape(emptied.parts[0]?.dated)).toEqual([{ miscMap: [] }]);
  });

  it('removes a map holding text alone, which the record does not hold', () => {
    const msm = deleteEmptyMaps(document('<markerMap>\n  </markerMap>', ''));
    expect(shape(msm.global?.dated)).toEqual([]);
  });

  it('changes nothing of the record it is given', () => {
    const msm = document('<markerMap/>', '<keySignatureMap/>');
    const before = JSON.stringify(msm);
    deleteEmptyMaps(msm);
    expect(JSON.stringify(msm)).toBe(before);
  });

  it('shares each entry it keeps that holds no children, and copies one that holds some', () => {
    const msm = document('', '<score><note date="0"/><chord><note/></chord></score>');
    const [note, chord] = msm.parts[0]!.dated!.maps[0]!.entries;
    const [keptNote, keptChord] = deleteEmptyMaps(msm).parts[0]!.dated!.maps[0]!.entries;
    expect(keptNote).toBe(note);
    expect(keptChord).not.toBe(chord);
    expect(keptChord).toEqual(chord);
  });
});

describe('removeRests', () => {
  it('removes every rest, at any depth, with what it holds, and keeps the rest', () => {
    const msm = removeRests(
      document(
        '<miscMap><rest date="0"/></miscMap>',
        '<score><note date="0"/><rest date="720"><note/></rest><chord><rest/></chord>' +
          '<note date="1440"/></score><rest/>',
      ),
    );
    expect(shape(msm.global?.dated)).toEqual([{ miscMap: [] }]);
    expect(shape(msm.parts[0]?.dated)).toEqual([{ score: ['note', 'chord', 'note'] }]);
  });

  it('keeps a document without rests as it is, sharing each entry that holds no children', () => {
    const msm = document('', '<score><note date="0"/></score>');
    const kept = removeRests(msm);
    expect(kept).toEqual(msm);
    expect(kept.parts[0]!.dated!.maps[0]!.entries[0]).toBe(
      msm.parts[0]!.dated!.maps[0]!.entries[0],
    );
  });
});
