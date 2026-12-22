/**
 * The MPM writing API from the package root: a document authored as a record of plain object
 * literals and written with `writeMpm`, and a read document changed with `applyEdits` — the
 * sibling of `readingSurface.test.ts`, and for the same reason.
 *
 * Every import is from `src/index.js` deliberately. A deep import would pass while the public
 * surface was broken, and a record type a consumer cannot name from the root is a document they
 * cannot author.
 */
import { describe, it, expect } from 'vitest';
import {
  applyEdits,
  editTo,
  readMpm,
  writeMpm,
  type InstructionRecord,
  type MapRecord,
  type MpmRecord,
  type Normalized,
  type TempoRecord,
} from '../../src/index.js';

const NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** A document of one performance whose global environment holds `maps`, every node new. */
function documentOf(maps: readonly MapRecord[]): MpmRecord {
  return {
    kind: 'mpm',
    ref: null,
    localName: 'mpm',
    metadata: null,
    performances: [
      {
        kind: 'performance',
        ref: null,
        name: 'authored',
        pulsesPerQuarter: 720,
        id: null,
        global: {
          kind: 'global',
          ref: null,
          header: null,
          dated: { kind: 'dated', ref: null, maps },
        },
        parts: [],
      },
    ],
  };
}

/** A new map named `localName` holding `entry` alone. */
function mapOf(localName: string, entry: InstructionRecord): MapRecord {
  return { kind: 'map', ref: null, localName, entries: [entry], maps: [] };
}

/** The record and layout of `text`, which must read. */
function read(text: string) {
  const result = readMpm(text);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** The first entry of the first global map of `record`. */
function firstEntry(record: MpmRecord): InstructionRecord {
  const entry = record.performances[0]?.global?.dated?.maps[0]?.entries[0];
  if (entry === undefined) throw new Error('the document has no global entry');
  return entry;
}

const TEMPO: TempoRecord = {
  kind: 'tempo',
  ref: null,
  date: 0,
  bpm: 120,
  transitionTo: null,
  meanTempoAt: null,
  beatLength: 0.25,
  id: 't0',
};

/** One instruction kind: an entry authored in a new map, and one value of it to change. */
interface KindRow {
  readonly map: string;
  readonly entry: InstructionRecord;
  /** The record field the value is in, and the attribute an edit addresses it by. */
  readonly field: string;
  readonly attribute: string;
  readonly written: number;
  readonly changed: number;
}

const KINDS: readonly KindRow[] = [
  {
    map: 'tempoMap',
    entry: TEMPO,
    field: 'bpm',
    attribute: 'bpm',
    written: 120,
    changed: 90,
  },
  {
    map: 'dynamicsMap',
    entry: {
      kind: 'dynamics',
      ref: null,
      date: 0,
      volume: 64,
      transitionTo: null,
      curvature: null,
      protraction: null,
      subNoteDynamics: null,
      id: null,
    },
    field: 'volume',
    attribute: 'volume',
    written: 64,
    changed: 80,
  },
  {
    map: 'movementMap',
    entry: {
      kind: 'movement',
      ref: null,
      date: 0,
      position: 0 as Normalized,
      transitionTo: 1 as Normalized,
      curvature: 0.5,
      protraction: null,
      controller: 'sustain',
      id: null,
    },
    field: 'curvature',
    attribute: 'curvature',
    written: 0.5,
    changed: 0.25,
  },
  {
    map: 'rubatoMap',
    entry: {
      kind: 'rubato',
      ref: null,
      date: 0,
      nameRef: null,
      frameLength: 720,
      intensity: 0.5,
      lateStart: null,
      earlyEnd: null,
      loop: null,
      id: null,
    },
    field: 'intensity',
    attribute: 'intensity',
    written: 0.5,
    changed: 0.7,
  },
  {
    map: 'articulationMap',
    entry: {
      kind: 'articulation',
      ref: null,
      date: 0,
      nameRef: 'legato',
      noteid: null,
      absoluteDuration: null,
      absoluteDurationChange: null,
      relativeDuration: null,
      absoluteDurationMs: null,
      absoluteDurationChangeMs: null,
      absoluteDelay: null,
      absoluteDelayMs: null,
      absoluteVelocity: null,
      absoluteVelocityChange: null,
      relativeVelocity: 1.2,
      detuneCents: null,
      detuneHz: null,
      id: null,
    },
    field: 'relativeVelocity',
    attribute: 'relativeVelocity',
    written: 1.2,
    changed: 1.4,
  },
  {
    map: 'ornamentationMap',
    entry: {
      kind: 'ornament',
      ref: null,
      date: 0,
      nameRef: 'roll',
      noteid: null,
      scale: 1,
      noteOrder: null,
      repetitions: null,
      id: null,
      notes: [],
    },
    field: 'scale',
    attribute: 'scale',
    written: 1,
    changed: 0.5,
  },
  {
    map: 'metricalAccentuationMap',
    entry: {
      kind: 'accentuationPattern',
      ref: null,
      date: 0,
      accentuationPatternDefName: 'metre',
      scale: 1,
      loop: null,
      stickToMeasures: null,
      id: null,
    },
    field: 'scale',
    attribute: 'scale',
    written: 1,
    changed: 2,
  },
  {
    map: 'asynchronyMap',
    entry: { kind: 'asynchrony', ref: null, date: 0, millisecondsOffset: -12, id: null },
    field: 'millisecondsOffset',
    attribute: 'milliseconds.offset',
    written: -12,
    changed: -20,
  },
];

describe('the writing surface', () => {
  it('writes a document authored from literals as meico writes a new one', () => {
    expect(writeMpm(documentOf([mapOf('tempoMap', TEMPO)]))).toBe(
      `<mpm xmlns="${NS}"><performance name="authored" pulsesPerQuarter="720"><global><dated>` +
        '<tempoMap><tempo date="0" bpm="120" beatLength="0.25" xml:id="t0" /></tempoMap>' +
        '</dated></global></performance></mpm>',
    );
  });

  it('changes one value of a read document and writes what the record does not model as read', () => {
    // The `<metadata>` and the whitespace are the layout's, and the record holds neither.
    const text =
      `<mpm xmlns="${NS}">\n  <metadata><author number="0">A. N. Author</author></metadata>\n` +
      '  <performance name="p" pulsesPerQuarter="720"><global><dated><tempoMap>\n' +
      '    <tempo date="0" bpm="120" beatLength="0.25" />\n' +
      '  </tempoMap></dated></global></performance>\n</mpm>';
    const { record, layout } = read(text);
    const edit = editTo(firstEntry(record), 'bpm', 90);
    if (edit === null) throw new Error('an edit to a new value is planned');
    const edited = applyEdits(record, [edit]);
    if (!edited.ok) throw new Error(edited.error);

    expect(writeMpm(edited.value, layout)).toBe(text.replace('bpm="120"', 'bpm="90"'));
  });

  /**
   * Every instruction kind a map holds answers the same three questions from the root import:
   * author one, write it and read it back, then change one value of what was read. A table
   * rather than eight blocks, because the point is that the surface is uniform: a kind whose
   * record field and attribute name disagree fails here even though both compile.
   */
  it.each(KINDS)(
    '$map: authored, written, read back and changed through the root import',
    ({ map, entry, field, attribute, written, changed }) => {
      const { record, layout } = read(writeMpm(documentOf([mapOf(map, entry)])));
      const back = firstEntry(record);
      expect(back.kind).toBe(entry.kind);
      expect((back as unknown as Readonly<Record<string, unknown>>)[field]).toBe(written);

      const edit = editTo(back, attribute, changed);
      if (edit === null) throw new Error('an edit to a new value is planned');
      const edited = applyEdits(record, [edit]);
      if (!edited.ok) throw new Error(edited.error);
      const reread = firstEntry(read(writeMpm(edited.value, layout)).record);
      expect((reread as unknown as Readonly<Record<string, unknown>>)[field]).toBe(changed);
    },
  );
});
