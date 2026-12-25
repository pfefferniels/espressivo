/**
 * The authoring functions, from the package root: each one's postconditions, its boundaries and
 * its refusals, the structural sharing a caller diffs by, and the two round trips the record
 * promises, a read document authored and written through its layout, and a document built by
 * these functions alone and written as a new one.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  addPart,
  addPerformance,
  emptyMpm,
  findInstruction,
  globalEnvironmentOf,
  insertDef,
  insertInstruction,
  mpmNode,
  orderedEntriesOf,
  partEnvironmentsOf,
  readMpm,
  removeDef,
  removeInstruction,
  replaceDef,
  replaceInstruction,
  setMetadata,
  updatePart,
  withoutMaps,
  writeMpm,
  type ArticulationDefRecord,
  type ArticulationRecord,
  type AuthorRecord,
  type AuthoringFault,
  type CommentRecord,
  type DistributionRecord,
  type DynamicsRecord,
  type InstructionRecord,
  type MapRecord,
  type MetadataChildRecord,
  type MetadataRecord,
  type MovementRecord,
  type MpmNodeKind,
  type MpmRecord,
  type Normalized,
  type OrnamentDefRecord,
  type OrnamentRecord,
  type Place,
  type RelatedResourcesRecord,
  type StyleDefRecord,
  type StyleSwitchRecord,
  type TempoDefRecord,
  type TempoRecord,
  type UnmodelledRecord,
} from '../../../src/index.js';
import { nodesByRef } from '../../../src/mpm/record/schema.js';
import { readMpmRecord } from '../../../src/mpm/record/xml.js';
import type { TemporalText } from '../../../src/mpm/read/temporalValue.js';
import type { Result } from '../../../src/prelude/index.js';
import { errOf, okValue } from '../../support/result.js';
import { xmlValueDifference } from '../../support/xmlValues.js';

const NS = 'http://www.cemfi.de/mpm/ns/1.0';
const GLOBAL: Place = { performance: 0, environment: 'global' };

/** The place of part `number` of the first performance, created with `create` where given. */
function partPlace(number: number, create?: { name: string; channel: number }): Place {
  return {
    performance: 0,
    environment:
      create === undefined
        ? { part: number }
        : {
            part: number,
            create: { name: create.name, midiChannel: create.channel, midiPort: 0 },
          },
  };
}

function tempo(id: string, date: number, bpm: number | string = 120): TempoRecord {
  return {
    kind: 'tempo',
    ref: null,
    date,
    bpm,
    transitionTo: null,
    meanTempoAt: null,
    beatLength: 0.25,
    id,
  };
}

function styleSwitch(
  id: string,
  date: number,
  nameRef: string | null = 'basic',
): StyleSwitchRecord {
  return { kind: 'style', ref: null, date, nameRef, defaultArticulation: null, id };
}

function articulation(id: string, date: number, nameRef: string | null): ArticulationRecord {
  return {
    kind: 'articulation',
    ref: null,
    date,
    nameRef,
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
    relativeVelocity: null,
    detuneCents: null,
    detuneHz: null,
    id,
  };
}

function dynamics(id: string, date: number, curvature: number | null): DynamicsRecord {
  return {
    kind: 'dynamics',
    ref: null,
    date,
    volume: 64,
    transitionTo: 80,
    curvature,
    protraction: null,
    subNoteDynamics: null,
    id,
  };
}

function ornament(id: string, date: number, noteIds: readonly string[]): OrnamentRecord {
  return {
    kind: 'ornament',
    ref: null,
    date,
    nameRef: 'trill',
    noteid: null,
    scale: null,
    noteOrder: null,
    repetitions: null,
    id,
    notes: noteIds.map((noteId, index) => ({
      kind: 'note',
      ref: null,
      id: noteId,
      midiPitch: 60 + index,
      intervalChromatic: null,
      intervalDiatonic: null,
    })),
  };
}

function triangular(id: string, date: number): DistributionRecord {
  return {
    kind: 'distribution',
    ref: null,
    localName: 'distribution.triangular',
    date,
    standardDeviation: null,
    maxStepWidth: null,
    degreeOfCorrelation: null,
    lowerLimit: -30,
    upperLimit: 15,
    mode: 0,
    lowerClip: -30,
    upperClip: 15,
    millisecondsTimingBasis: null,
    seed: null,
    millisecondsDate: null,
    id,
    measurements: [],
  };
}

function articulationDef(name: string, relativeDuration: number): ArticulationDefRecord {
  return {
    kind: 'articulationDef',
    ref: null,
    name,
    absoluteDuration: null,
    absoluteDurationChange: null,
    relativeDuration,
    absoluteDurationMs: null,
    absoluteDurationChangeMs: null,
    absoluteDelay: null,
    absoluteDelayMs: null,
    absoluteVelocity: null,
    absoluteVelocityChange: null,
    relativeVelocity: null,
    detuneCents: null,
    detuneHz: null,
    id: null,
  };
}

function tempoDef(name: string, value: number): TempoDefRecord {
  return { kind: 'tempoDef', ref: null, name, value };
}

function ornamentDef(name: string, frameLength: TemporalText): OrnamentDefRecord {
  return {
    kind: 'ornamentDef',
    ref: null,
    name,
    alignment: null,
    id: null,
    temporalSpreads: [
      {
        kind: 'temporalSpread',
        ref: null,
        frameStart: { value: -100, suffix: '' } as TemporalText,
        frameOffset: null,
        frameLength,
        timeUnit: 'milliseconds.real',
        intensity: 1,
        noteoffShift: null,
        alignment: null,
        id: null,
      },
    ],
    dynamicsGradients: [
      { kind: 'dynamicsGradient', ref: null, transitionFrom: -1, transitionTo: 0, id: null },
    ],
  };
}

/** A new document of one performance named `p` at 720 ticks a quarter. */
function empty(): MpmRecord {
  return okValue(emptyMpm('p', 720));
}

/** `record` with each instruction inserted at `place` into the map `map`, in order. */
function inserted(
  record: MpmRecord,
  place: Place,
  map: string,
  ...instructions: readonly InstructionRecord[]
): MpmRecord {
  return instructions.reduce(
    (current, instruction) => okValue(insertInstruction(current, place, map, instruction)),
    record,
  );
}

/** The map named `name` of the first performance's global environment, as the renderer finds it. */
function globalMap(record: MpmRecord, name: string): MapRecord {
  const map = globalEnvironmentOf(record.performances[0]!).maps.get(name);
  if (map === undefined) throw new Error(`the global environment has no ${name}`);
  return map;
}

/** The ids of `map`'s entries, in the record's order. */
function idsOf(map: MapRecord): readonly (string | null)[] {
  return map.entries.map((entry) => (typeof entry.id === 'string' ? entry.id : null));
}

/** The record and layout of `text`, which must read. */
function read(text: string) {
  return okValue(readMpm(text));
}

/** A document of one performance `p` whose content is `body`. */
function documentOf(body: string): string {
  return `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720">${body}</performance></mpm>`;
}

/**
 * A document whose `<metadata>` holds what the record does not model: attributes, an element
 * child of an author, an unknown element, and the text between the children.
 */
const METADATA_DOCUMENT =
  `<mpm xmlns="${NS}">\n<metadata lang="de">\n  <author number="1" role="editor">A<b/>tail</author>\n  ` +
  '<foo/>\n  <comment>old</comment>\n  <relatedResources>\n    <resource uri="a.mei" type="mei" extra="x"/>' +
  '</relatedResources>\n</metadata>\n<performance name="p" pulsesPerQuarter="720"/>\n</mpm>';

/** What `record`, every ref of it null, reads back as from the text `writeMpm` writes of it. */
function writtenAndRead(record: MpmRecord): MpmRecord {
  return okValue(readMpmRecord(writeMpm(record)));
}

/** `value` with every `ref` it holds, at any depth, null. */
function refsCleared(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(refsCleared);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, key === 'ref' ? null : refsCleared(field)]),
  );
}

/** The fault of a refused change. */
function fault(result: Result<unknown, AuthoringFault>): AuthoringFault {
  return errOf(result);
}

describe('emptyMpm', () => {
  it('makes one performance whose global holds an empty header and an empty dated', () => {
    const record = okValue(emptyMpm('p', 480));
    expect(record).toEqual({
      kind: 'mpm',
      ref: null,
      localName: 'mpm',
      metadata: null,
      performances: [
        {
          kind: 'performance',
          ref: null,
          name: 'p',
          pulsesPerQuarter: 480,
          id: null,
          global: {
            kind: 'global',
            ref: null,
            header: { kind: 'header', ref: null, styleCollections: [] },
            dated: { kind: 'dated', ref: null, maps: [] },
          },
          parts: [],
        },
      ],
    });
    expect(writeMpm(record)).toBe(
      `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="480"><global><header />` +
        '<dated /></global></performance></mpm>',
    );
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('gives the performance the id where one is given', () => {
    expect(okValue(emptyMpm('p', 720, 'perf')).performances[0]!.id).toBe('perf');
  });

  it.each([
    ['an empty name', '', 720, undefined, { kind: 'missingAttribute', attribute: 'name' }],
    ['a resolution of 0', 'p', 0, undefined, { kind: 'notPositive' }],
    ['a negative resolution', 'p', -720, undefined, { kind: 'notPositive' }],
    ['a fractional resolution', 'p', 720.5, undefined, { kind: 'notAnInteger' }],
    ['a NaN resolution', 'p', NaN, undefined, { kind: 'nonFiniteNumber' }],
    ['an infinite resolution', 'p', Infinity, undefined, { kind: 'nonFiniteNumber' }],
    ['an empty id', 'p', 720, '', { kind: 'missingAttribute', attribute: 'xml:id' }],
  ])('refuses %s', (_, name, pulsesPerQuarter, id, expected) => {
    expect(fault(emptyMpm(name, pulsesPerQuarter, id))).toMatchObject(expected);
  });

  it('writes a resolution of any size as a text that reads back', () => {
    const mpm = okValue(emptyMpm('p', 1e21));
    const { record } = okValue(readMpm(writeMpm(mpm)));
    expect(record.performances.map((performance) => performance.pulsesPerQuarter)).toEqual([1e21]);
  });
});

describe('addPerformance', () => {
  it('appends a performance and keeps every other one', () => {
    const record = inserted(empty(), GLOBAL, 'tempoMap', tempo('t', 0));
    const added = okValue(addPerformance(record, 'q', 960, 'q1'));
    expect(added.performances).toHaveLength(2);
    expect(added.performances[0]).toBe(record.performances[0]);
    expect(added.performances[1]).toMatchObject({ name: 'q', pulsesPerQuarter: 960, id: 'q1' });
    expect(record.performances).toHaveLength(1);
  });

  it('refuses an id a node of the record carries', () => {
    const record = inserted(empty(), GLOBAL, 'tempoMap', tempo('t', 0));
    expect(fault(addPerformance(record, 'q', 720, 't'))).toEqual({ kind: 'idTaken', id: 't' });
  });
});

describe('addPart', () => {
  it('appends a part with its values, an empty header and an empty dated', () => {
    const record = okValue(addPart(empty(), 0, 3, { name: 'Alto', midiChannel: 1, midiPort: 2 }));
    expect(record.performances[0]!.parts).toEqual([
      {
        kind: 'part',
        ref: null,
        name: 'Alto',
        number: 3,
        midiChannel: 1,
        midiPort: 2,
        id: null,
        header: { kind: 'header', ref: null, styleCollections: [] },
        dated: { kind: 'dated', ref: null, maps: [] },
      },
    ]);
    expect(writeMpm(record)).toContain(
      '</global><part name="Alto" number="3" midi.channel="1" midi.port="2"><header /><dated />' +
        '</part>',
    );
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('keeps the parts already there and the global', () => {
    const one = okValue(addPart(empty(), 0, 1, { name: 'S', midiChannel: 0, midiPort: 0 }));
    const two = okValue(addPart(one, 0, 2, { name: 'A', midiChannel: 1, midiPort: 0, id: 'a' }));
    expect(two.performances[0]!.parts[0]).toBe(one.performances[0]!.parts[0]);
    expect(two.performances[0]!.global).toBe(one.performances[0]!.global);
    expect(two.performances[0]!.parts[1]!.id).toBe('a');
  });

  it.each([
    ['a performance the record does not have', 1, 1, 0, { kind: 'noPerformance', performance: 1 }],
    ['a fractional channel', 0, 1, 0.5, { kind: 'notAnInteger', attribute: 'midi.channel' }],
    ['a NaN channel', 0, 1, NaN, { kind: 'nonFiniteNumber', attribute: 'midi.channel' }],
    ['a fractional number', 0, 1.5, 0, { kind: 'notAnInteger', attribute: 'number' }],
  ])('refuses %s', (_, performance, number, channel, expected) => {
    const values = { name: 'S', midiChannel: channel, midiPort: 0 };
    expect(fault(addPart(empty(), performance, number, values))).toMatchObject(expected);
  });

  it('refuses a number a part of the performance has', () => {
    const one = okValue(addPart(empty(), 0, 1, { name: 'S', midiChannel: 0, midiPort: 0 }));
    expect(fault(addPart(one, 0, 1, { name: 'A', midiChannel: 1, midiPort: 0 }))).toEqual({
      kind: 'partNumberTaken',
      performance: 0,
      part: 1,
    });
  });
});

describe('updatePart', () => {
  const text = documentOf(
    '<global/><part name="S" number="1" midi.channel="0" midi.port="0" color="red">' +
      '<header/><dated/></part><part name="A" number="2" midi.channel="1" midi.port="0"/>',
  );

  it('sets the attributes named and keeps the rest, its ref, its header and its dated', () => {
    const { record, layout } = read(text);
    const before = record.performances[0]!.parts[0]!;
    const updated = okValue(updatePart(record, 0, 1, { name: 'Soprano', midiPort: 3, id: 's' }));
    const after = updated.performances[0]!.parts[0]!;
    expect(after).toMatchObject({
      name: 'Soprano',
      number: 1,
      midiChannel: 0,
      midiPort: 3,
      id: 's',
    });
    expect(after.ref).toBe(before.ref);
    expect(after.header).toBe(before.header);
    expect(after.dated).toBe(before.dated);
    expect(updated.performances[0]!.parts[1]).toBe(record.performances[0]!.parts[1]);
    expect(writeMpm(updated, layout)).toContain(
      '<part color="red" name="Soprano" number="1" midi.channel="0" midi.port="3" xml:id="s">',
    );
  });

  it('removes the id where it is set to null, and renumbers', () => {
    const record = okValue(
      addPart(empty(), 0, 1, { name: 'S', midiChannel: 0, midiPort: 0, id: 's' }),
    );
    const updated = okValue(updatePart(record, 0, 1, { id: null, number: 5 }));
    expect(updated.performances[0]!.parts[0]).toMatchObject({ id: null, number: 5 });
  });

  it('leaves every attribute it is not given as it was', () => {
    const { record } = read(text);
    const updated = okValue(updatePart(record, 0, 2, {}));
    expect(updated.performances[0]!.parts[1]).toEqual(record.performances[0]!.parts[1]);
  });

  it('refuses a part the performance does not have', () => {
    const { record } = read(text);
    expect(fault(updatePart(record, 0, 7, { name: 'x' }))).toEqual({
      kind: 'noPart',
      performance: 0,
      part: 7,
    });
  });

  it('refuses a number another part has, and accepts its own', () => {
    const { record } = read(text);
    expect(fault(updatePart(record, 0, 1, { number: 2 }))).toMatchObject({
      kind: 'partNumberTaken',
      part: 2,
    });
    expect(updatePart(record, 0, 1, { number: 1 }).ok).toBe(true);
  });

  it('refuses a new id another node carries, and keeps its own', () => {
    const record = inserted(
      okValue(addPart(empty(), 0, 1, { name: 'S', midiChannel: 0, midiPort: 0, id: 's' })),
      GLOBAL,
      'tempoMap',
      tempo('t', 0),
    );
    expect(fault(updatePart(record, 0, 1, { id: 't' }))).toEqual({ kind: 'idTaken', id: 't' });
    expect(updatePart(record, 0, 1, { id: 's', name: 'Sop' }).ok).toBe(true);
  });
});

describe('insertInstruction', () => {
  it('creates the map in an empty dated, the entry new at every depth', () => {
    const given = ornament('o', 0, ['n1', 'n2']);
    const withRefs: OrnamentRecord = {
      ...given,
      ref: 99 as never,
      notes: given.notes.map((note) => ({ ...note, ref: 98 as never })),
    };
    const record = okValue(insertInstruction(empty(), GLOBAL, 'ornamentationMap', withRefs));
    const map = globalMap(record, 'ornamentationMap');
    expect(map.ref).toBeNull();
    const entry = map.entries[0] as OrnamentRecord;
    expect(entry.ref).toBeNull();
    expect(entry.notes.map((note) => note.ref)).toEqual([null, null]);
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('places an instruction after every entry at or before its date', () => {
    const record = inserted(
      empty(),
      GLOBAL,
      'tempoMap',
      tempo('a', 0),
      tempo('c', 10),
      tempo('b', 5),
      tempo('d', 10),
      tempo('first', -5),
      tempo('a2', 0),
    );
    expect(idsOf(globalMap(record, 'tempoMap'))).toEqual(['first', 'a', 'a2', 'b', 'c', 'd']);
  });

  it('places a style switch before every entry at or after its date, and last after them all', () => {
    const record = inserted(
      empty(),
      GLOBAL,
      'articulationMap',
      styleSwitch('s0', 0),
      articulation('a0', 0, 'accent'),
      articulation('a10', 10, 'accent'),
      styleSwitch('s10', 10),
      styleSwitch('s0b', 0),
      styleSwitch('s20', 20),
    );
    expect(idsOf(globalMap(record, 'articulationMap'))).toEqual([
      's0b',
      's0',
      'a0',
      's10',
      'a10',
      's20',
    ]);
  });

  it('places among the entries the index keys by date, past one it does not', () => {
    const { record } = read(
      documentOf(
        '<global><dated><tempoMap><tempo date="0" bpm="60" xml:id="a"/>' +
          '<style name.ref="x" xml:id="unnamed" date="7"/><style date="9" xml:id="nameless"/>' +
          '<tempo date="NaN" bpm="60" xml:id="nan"/><tempo date="10" bpm="60" xml:id="c"/>' +
          '</tempoMap></dated></global>',
      ),
    );
    const at8 = inserted(record, GLOBAL, 'tempoMap', tempo('b', 8));
    expect(idsOf(globalMap(at8, 'tempoMap'))).toEqual([
      'a',
      'unnamed',
      'b',
      'nameless',
      'nan',
      'c',
    ]);
    const switchAt8 = inserted(record, GLOBAL, 'tempoMap', styleSwitch('s', 8));
    expect(idsOf(globalMap(switchAt8, 'tempoMap'))).toEqual([
      'a',
      'unnamed',
      'nameless',
      'nan',
      's',
      'c',
    ]);
  });

  it('inserts into the last map of the name, one nested in another included', () => {
    const { record } = read(
      documentOf(
        '<global><dated><tempoMap xml:id="m1"><tempo date="0" bpm="60" xml:id="a"/></tempoMap>' +
          '<dynamicsMap><tempoMap xml:id="m2"/></dynamicsMap></dated></global>',
      ),
    );
    const added = inserted(record, GLOBAL, 'tempoMap', tempo('b', 0));
    expect(idsOf(globalMap(added, 'tempoMap'))).toEqual(['b']);
    expect(added.performances[0]!.global!.dated!.maps[0]).toBe(
      record.performances[0]!.global!.dated!.maps[0],
    );
    expect(globalMap(added, 'tempoMap')).toBe(
      added.performances[0]!.global!.dated!.maps[1]!.maps[0],
    );
  });

  it('creates a part from the values the place gives, and finds it by number thereafter', () => {
    const place = partPlace(4, { name: 'Basso', channel: 3 });
    const base = empty();
    const record = inserted(base, place, 'dynamicsMap', dynamics('d0', 0, 0.5));
    const second = inserted(record, place, 'dynamicsMap', dynamics('d1', 10, 0.5));
    const parts = second.performances[0]!.parts;
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ name: 'Basso', number: 4, midiChannel: 3, midiPort: 0 });
    const map = partEnvironmentsOf(second.performances[0]!)[0]!.maps.get('dynamicsMap')!;
    expect(idsOf(map)).toEqual(['d0', 'd1']);
    expect(second.performances[0]!.global).toBe(base.performances[0]!.global);
  });

  it('creates a global and a dated where the performance and the part have none', () => {
    const { record } = read(
      documentOf('<part name="S" number="1" midi.channel="0" midi.port="0"/>'),
    );
    const inGlobal = inserted(record, GLOBAL, 'tempoMap', tempo('t', 0));
    expect(inGlobal.performances[0]!.global).toMatchObject({
      kind: 'global',
      ref: null,
      header: { kind: 'header', styleCollections: [] },
    });
    const inPart = inserted(record, partPlace(1), 'tempoMap', tempo('t', 0));
    expect(inPart.performances[0]!.parts[0]!.dated).toMatchObject({ kind: 'dated', ref: null });
    expect(inPart.performances[0]!.parts[0]!.ref).toBe(record.performances[0]!.parts[0]!.ref);
  });

  it('holds each field as its new element reads back: write defaults and clamps applied', () => {
    const movement: MovementRecord = {
      kind: 'movement',
      ref: null,
      date: 0,
      position: 0 as Normalized,
      transitionTo: 1 as Normalized,
      curvature: null,
      protraction: null,
      controller: null,
      id: 'm',
    };
    const record = inserted(
      inserted(empty(), GLOBAL, 'dynamicsMap', dynamics('d', 0, 1.5)),
      GLOBAL,
      'movementMap',
      movement,
    );
    expect(globalMap(record, 'dynamicsMap').entries[0]).toMatchObject({ curvature: 1 });
    expect(globalMap(record, 'movementMap').entries[0]).toMatchObject({ controller: 'sustain' });
    const correlated = inserted(empty(), GLOBAL, 'imprecisionMap.timing', {
      ...triangular('c', 0),
      localName: 'distribution.correlated.compensatingTriangle',
      mode: null,
      degreeOfCorrelation: -2,
      millisecondsTimingBasis: 300,
    });
    expect(globalMap(correlated, 'imprecisionMap.timing').entries[0]).toMatchObject({
      degreeOfCorrelation: 0,
    });
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('takes every kind of map entry: a distribution, a switch and an unmodelled element', () => {
    const unmodelled: UnmodelledRecord = {
      kind: 'unmodelled',
      ref: null,
      localName: 'fermata',
      date: 5,
      id: 'f',
    };
    const record = inserted(
      empty(),
      GLOBAL,
      'imprecisionMap.timing',
      triangular('tri', 0),
      styleSwitch('sw', 0),
      unmodelled,
    );
    expect(idsOf(globalMap(record, 'imprecisionMap.timing'))).toEqual(['sw', 'tri', 'f']);
    expect(writtenAndRead(record)).toEqual(record);
  });

  it.each<[string, string, InstructionRecord, Partial<AuthoringFault>]>([
    ['a map name that is not one', 'tempo', tempo('t', 0), { kind: 'misnamed', expected: 'map' }],
    [
      'an unmodelled element named as an instruction',
      'tempoMap',
      { kind: 'unmodelled', ref: null, localName: 'tempo', date: 0, id: 'u' },
      { kind: 'misnamed', localName: 'tempo', expected: 'unmodelled' },
    ],
    [
      'a distribution of no distribution name',
      'tempoMap',
      { ...triangular('d', 0), localName: 'triangular' },
      { kind: 'misnamed', localName: 'triangular', expected: 'distribution' },
    ],
    [
      'no date',
      'tempoMap',
      { ...tempo('t', 0), date: null },
      { kind: 'missingAttribute', attribute: 'date' },
    ],
    [
      'a malformed date',
      'tempoMap',
      { ...tempo('t', 0), date: { malformed: 'soon' } },
      { kind: 'missingAttribute', attribute: 'date' },
    ],
    ['a NaN date', 'tempoMap', tempo('t', NaN), { kind: 'nonFiniteNumber', attribute: 'date' }],
    ['no id', 'tempoMap', { ...tempo('t', 0), id: null }, { kind: 'missingAttribute' }],
    ['an empty id', 'tempoMap', tempo('', 0), { kind: 'missingAttribute', attribute: 'xml:id' }],
    [
      'a switch with no style',
      'tempoMap',
      styleSwitch('s', 0, null),
      { kind: 'missingAttribute', attribute: 'name.ref' },
    ],
    [
      'an infinite value',
      'tempoMap',
      tempo('t', 0, Infinity),
      { kind: 'nonFiniteNumber', element: 'tempo', attribute: 'bpm' },
    ],
    [
      'a name that reads as a number',
      'tempoMap',
      tempo('t', 0, '120'),
      { kind: 'nameReadsAsNumber', attribute: 'bpm' },
    ],
    [
      'an id two nodes of the instruction carry',
      'ornamentationMap',
      ornament('o', 0, ['o']),
      { kind: 'idTaken', id: 'o' },
    ],
    [
      "a field of another distribution family than the element's",
      'imprecisionMap.timing',
      { ...triangular('d', 0), standardDeviation: 3 },
      { kind: 'unwrittenAttribute', attribute: 'deviation.standard' },
    ],
  ])('refuses %s', (_, map, instruction, expected) => {
    expect(fault(insertInstruction(empty(), GLOBAL, map, instruction))).toMatchObject(expected);
  });

  it('refuses an id a node of the record carries', () => {
    const record = inserted(empty(), GLOBAL, 'tempoMap', tempo('t', 0));
    expect(fault(insertInstruction(record, GLOBAL, 'dynamicsMap', dynamics('t', 0, 0)))).toEqual({
      kind: 'idTaken',
      id: 't',
    });
  });

  it('refuses an id the part it creates carries', () => {
    const place: Place = {
      performance: 0,
      environment: { part: 1, create: { name: 'S', midiChannel: 0, midiPort: 0, id: 'x' } },
    };
    expect(fault(insertInstruction(empty(), place, 'tempoMap', tempo('x', 0)))).toEqual({
      kind: 'idTaken',
      id: 'x',
    });
  });

  it('refuses a place the record does not have', () => {
    expect(
      fault(
        insertInstruction(
          empty(),
          { performance: 2, environment: 'global' },
          'tempoMap',
          tempo('t', 0),
        ),
      ),
    ).toEqual({ kind: 'noPerformance', performance: 2 });
    expect(fault(insertInstruction(empty(), partPlace(1), 'tempoMap', tempo('t', 0)))).toEqual({
      kind: 'noPart',
      performance: 0,
      part: 1,
    });
  });
});

describe('removeInstruction', () => {
  it('removes the instruction wherever it is, its map left in place', () => {
    const record = inserted(
      inserted(empty(), GLOBAL, 'tempoMap', tempo('a', 0)),
      partPlace(1, { name: 'S', channel: 0 }),
      'dynamicsMap',
      dynamics('d', 0, 0),
    );
    const removed = okValue(removeInstruction(record, 'd'));
    const part = partEnvironmentsOf(removed.performances[0]!)[0]!;
    expect(part.maps.get('dynamicsMap')!.entries).toEqual([]);
    expect(removed.performances[0]!.global).toBe(record.performances[0]!.global);
    expect(findInstruction(removed, 'd')).toEqual({
      ok: false,
      error: { kind: 'idNotFound', id: 'd' },
    });
  });

  it('refuses an id no instruction carries, or more than one', () => {
    expect(fault(removeInstruction(empty(), 'x'))).toEqual({ kind: 'idNotFound', id: 'x' });
    const { record } = read(
      documentOf(
        '<global><dated><tempoMap><tempo date="0" bpm="60" xml:id="twice"/></tempoMap>' +
          '<dynamicsMap><dynamics date="0" volume="60" xml:id="twice"/></dynamicsMap>' +
          '</dated></global>',
      ),
    );
    expect(fault(removeInstruction(record, 'twice'))).toEqual({
      kind: 'idAmbiguous',
      id: 'twice',
      count: 2,
    });
  });

  it('finds no performance or part id as an instruction', () => {
    const record = okValue(emptyMpm('p', 720, 'perf'));
    expect(fault(removeInstruction(record, 'perf'))).toEqual({ kind: 'idNotFound', id: 'perf' });
  });
});

describe('replaceInstruction', () => {
  const text = documentOf(
    '<global><dated><tempoMap>' +
      '<tempo date="0" bpm="60" xml:id="a"/>' +
      '<tempo date="10" bpm="60" beatLength="0.25" xml:id="b" lang="de"/>' +
      '<tempo date="10" bpm="60" xml:id="c"/>' +
      '<tempo date="20" bpm="60" xml:id="d"/>' +
      '<tempo date="20" bpm="60" xml:id="e"/>' +
      '</tempoMap></dated></global>',
  );

  it('replaces the whole node in place, keeping its ref and what the record does not model', () => {
    const { record, layout } = read(text);
    const old = globalMap(record, 'tempoMap').entries[1]!;
    const next: TempoRecord = { ...tempo('b', 10, 72), beatLength: null, transitionTo: 80 };
    const replaced = okValue(replaceInstruction(record, 'b', next));
    const entry = globalMap(replaced, 'tempoMap').entries[1]!;
    expect(entry).toEqual({ ...next, ref: old.ref });
    expect(globalMap(replaced, 'tempoMap').entries[0]).toBe(
      globalMap(record, 'tempoMap').entries[0],
    );
    expect(writeMpm(replaced, layout)).toContain(
      '<tempo lang="de" date="10" bpm="72" transition.to="80" xml:id="b" />',
    );
  });

  it.each([
    ['grows to a date it shares', 'a', 20, ['b', 'c', 'a', 'd', 'e']],
    ['shrinks to a date it shares', 'e', 10, ['a', 'b', 'c', 'e', 'd']],
    ['moves past every entry', 'a', 30, ['b', 'c', 'd', 'e', 'a']],
    ['moves before every entry', 'e', -1, ['e', 'a', 'b', 'c', 'd']],
    ['keeps its date', 'c', 10, ['a', 'b', 'c', 'd', 'e']],
  ])('moves an entry whose date %s where meico re-sorts it', (_, id, date, order) => {
    const { record } = read(text);
    const replaced = okValue(replaceInstruction(record, id, tempo(id, date)));
    expect(idsOf(globalMap(replaced, 'tempoMap'))).toEqual(order);
  });

  it('puts an entry whose date was no number first among those at its new date', () => {
    const { record } = read(
      documentOf(
        '<global><dated><tempoMap><tempo date="x" bpm="60" xml:id="a"/>' +
          '<tempo date="10" bpm="60" xml:id="b"/></tempoMap></dated></global>',
      ),
    );
    const replaced = okValue(replaceInstruction(record, 'a', tempo('a', 10)));
    expect(idsOf(globalMap(replaced, 'tempoMap'))).toEqual(['a', 'b']);
  });

  it('keeps the refs of the children it keeps, by ref, and makes the others new', () => {
    const { record } = read(
      documentOf(
        '<global><dated><ornamentationMap><ornament date="0" name.ref="t" xml:id="o">' +
          '<note xml:id="n1" midi.pitch="60"/><note xml:id="n2" midi.pitch="62"/></ornament>' +
          '</ornamentationMap></dated></global>',
      ),
    );
    const old = globalMap(record, 'ornamentationMap').entries[0] as OrnamentRecord;
    const [n1, n2] = old.notes;
    const added = { ...n1!, ref: null, id: 'n3', midiPitch: 64 };
    const next: OrnamentRecord = { ...old, ref: null, notes: [n2!, added, { ...n2!, id: 'n4' }] };
    const replaced = okValue(replaceInstruction(record, 'o', next));
    const notes = (globalMap(replaced, 'ornamentationMap').entries[0] as OrnamentRecord).notes;
    expect(notes.map((note) => note.ref)).toEqual([n2!.ref, null, null]);
    expect(notes.map((note) => note.id)).toEqual(['n2', 'n3', 'n4']);
  });

  it('may give the replacement the id of a node it replaces, but not another', () => {
    const { record } = read(text);
    expect(replaceInstruction(record, 'b', tempo('b', 10)).ok).toBe(true);
    expect(fault(replaceInstruction(record, 'b', tempo('c', 10)))).toEqual({
      kind: 'idTaken',
      id: 'c',
    });
    const renamed = okValue(replaceInstruction(record, 'b', tempo('b2', 10)));
    expect(findInstruction(renamed, 'b2').ok).toBe(true);
  });

  it('refuses an element of another name, and what an insertion refuses', () => {
    const { record } = read(text);
    expect(fault(replaceInstruction(record, 'b', dynamics('b', 10, 0)))).toEqual({
      kind: 'otherKind',
      was: 'tempo',
      is: 'dynamics',
    });
    expect(fault(replaceInstruction(record, 'b', { ...tempo('b', 10), date: null }))).toMatchObject(
      { kind: 'missingAttribute', attribute: 'date' },
    );
    expect(fault(replaceInstruction(record, 'z', tempo('z', 0)))).toEqual({
      kind: 'idNotFound',
      id: 'z',
    });
  });
});

describe('findInstruction', () => {
  it('finds an instruction, its place and its map, a nested map included', () => {
    const { record } = read(
      documentOf(
        '<global><dated><dynamicsMap><tempoMap><tempo date="0" bpm="60" xml:id="g"/></tempoMap>' +
          '</dynamicsMap></dated></global>' +
          '<part number="2"><dated><tempoMap><tempo date="0" bpm="60" xml:id="p"/></tempoMap>' +
          '</dated></part>',
      ),
    );
    const global = okValue(findInstruction(record, 'g'));
    expect(global.place).toEqual(GLOBAL);
    expect(global.mapLocalName).toBe('tempoMap');
    expect(global.instruction).toBe(globalMap(record, 'tempoMap').entries[0]);
    expect(okValue(findInstruction(record, 'p')).place).toEqual(partPlace(2));
  });

  it('gives no place for a part no number reaches', () => {
    const { record } = read(
      documentOf(
        '<part number="1"/><part number="1"><dated><tempoMap>' +
          '<tempo date="0" bpm="60" xml:id="shadowed"/></tempoMap></dated></part>' +
          '<part><dated><tempoMap><tempo date="0" bpm="60" xml:id="unnumbered"/></tempoMap>' +
          '</dated></part>',
      ),
    );
    expect(okValue(findInstruction(record, 'shadowed')).place).toBeNull();
    expect(okValue(findInstruction(record, 'unnumbered')).place).toBeNull();
  });
});

describe('withoutMaps', () => {
  const text = documentOf(
    '<global><dated><tempoMap/><dynamicsMap><articulationMap/></dynamicsMap></dated></global>' +
      '<part number="1"><dated><articulationMap/><tempoMap/></dated></part>' +
      '<part number="2"><dated><tempoMap/></dated></part>',
  );

  it('removes every map of the names in every environment, nested ones included', () => {
    const { record } = read(text);
    const pruned = withoutMaps(record, ['articulationMap', 'rubatoMap']);
    const performance = pruned.performances[0]!;
    expect(performance.global!.dated!.maps.map((map) => map.localName)).toEqual([
      'tempoMap',
      'dynamicsMap',
    ]);
    expect(performance.global!.dated!.maps[1]!.maps).toEqual([]);
    expect(performance.parts[0]!.dated!.maps.map((map) => map.localName)).toEqual(['tempoMap']);
    expect(performance.parts[1]).toBe(record.performances[0]!.parts[1]);
    expect(performance.global!.dated!.maps[0]).toBe(record.performances[0]!.global!.dated!.maps[0]);
  });

  it('is the record itself where no map has a name given, the empty list included', () => {
    const { record } = read(text);
    expect(withoutMaps(record, ['rubatoMap'])).toBe(record);
    expect(withoutMaps(record, [])).toBe(record);
  });

  it('removes a map with the maps nested in it', () => {
    const { record } = read(text);
    const pruned = withoutMaps(record, ['dynamicsMap']);
    expect(globalEnvironmentOf(pruned.performances[0]!).maps.has('articulationMap')).toBe(false);
  });
});

describe('insertDef', () => {
  it('creates the header, the collection and the styleDef where missing', () => {
    const { record } = read(documentOf('<global/>'));
    const added = okValue(
      insertDef(record, GLOBAL, 'articulationStyles', 'basic', articulationDef('legato', 1)),
    );
    const collection = added.performances[0]!.global!.header!.styleCollections[0]!;
    expect(collection).toMatchObject({ localName: 'articulationStyles', ref: null });
    expect(collection.styleDefs).toEqual([
      { kind: 'styleDef', ref: null, name: 'basic', defs: [articulationDef('legato', 1)] },
    ]);
  });

  it('appends to the last styleDef of the name in the last collection of the name', () => {
    const { record } = read(
      documentOf(
        '<global><header><tempoStyles><styleDef name="s"><tempoDef name="a" value="60"/>' +
          '</styleDef></tempoStyles><tempoStyles xml:id="second"><styleDef name="s"/>' +
          '<styleDef name="s"><tempoDef name="b" value="70"/></styleDef></tempoStyles>' +
          '</header></global>',
      ),
    );
    const added = okValue(insertDef(record, GLOBAL, 'tempoStyles', 's', tempoDef('c', 80)));
    const [first, second] = added.performances[0]!.global!.header!.styleCollections;
    expect(first).toBe(record.performances[0]!.global!.header!.styleCollections[0]);
    expect(second!.styleDefs[0]).toBe(
      record.performances[0]!.global!.header!.styleCollections[1]!.styleDefs[0],
    );
    expect(second!.styleDefs[1]!.defs.map((def) => def.kind !== 'unmodelled' && def.name)).toEqual([
      'b',
      'c',
    ]);
  });

  it('takes a definition with its children, every ref null, and writes what it reads back', () => {
    const def = ornamentDef('arpeggio', { value: 200, suffix: '' } as TemporalText);
    const record = okValue(
      insertDef(empty(), partPlace(1, { name: 'S', channel: 0 }), 'ornamentationStyles', 'o', def),
    );
    const styleDef = record.performances[0]!.parts[0]!.header!.styleCollections[0]!.styleDefs[0]!;
    expect(styleDef.defs).toEqual([def]);
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('refuses a name a definition of another kind has, a style holding one of a name', () => {
    const one = okValue(insertDef(empty(), GLOBAL, 'tempoStyles', 's', tempoDef('x', 60)));
    expect(
      fault(insertDef(one, GLOBAL, 'tempoStyles', 's', articulationDef('x', 1))),
    ).toMatchObject({ kind: 'defNameTaken', def: 'x' });
    expect(insertDef(one, GLOBAL, 'tempoStyles', 't', tempoDef('x', 70)).ok).toBe(true);
  });

  it.each<[string, string, Parameters<typeof insertDef>[4], Partial<AuthoringFault>]>([
    [
      'a collection name that is not one',
      'tempoMap',
      tempoDef('a', 60),
      { kind: 'misnamed', localName: 'tempoMap', expected: 'styleCollection' },
    ],
    [
      'a definition with no name',
      'tempoStyles',
      { ...tempoDef('a', 60), name: null },
      { kind: 'missingAttribute', element: 'tempoDef', attribute: 'name' },
    ],
    [
      'a value that is not finite',
      'tempoStyles',
      tempoDef('a', NaN),
      { kind: 'nonFiniteNumber', attribute: 'value' },
    ],
    [
      'a temporal value that does not read back',
      'ornamentationStyles',
      ornamentDef('o', { value: 1, suffix: 'parsecs' } as unknown as TemporalText),
      { kind: 'unreadableValue', element: 'temporalSpread', attribute: 'frameLength' },
    ],
  ])('refuses %s', (_, collection, def, expected) => {
    expect(fault(insertDef(empty(), GLOBAL, collection, 's', def))).toMatchObject(expected);
  });

  it('refuses a definition of a name the styleDef holds', () => {
    const one = okValue(insertDef(empty(), GLOBAL, 'tempoStyles', 's', tempoDef('x', 60)));
    expect(fault(insertDef(one, GLOBAL, 'tempoStyles', 's', tempoDef('x', 70)))).toEqual({
      kind: 'defNameTaken',
      collection: 'tempoStyles',
      styleDef: 's',
      def: 'x',
    });
  });
});

describe('replaceDef', () => {
  const text = documentOf(
    '<global><header><articulationStyles><styleDef name="s">' +
      '<articulationDef name="a" relativeDuration="0.5" lang="de"/>' +
      '<articulationDef name="b" relativeDuration="0.9"/>' +
      '</styleDef></articulationStyles></header></global>',
  );

  it('replaces the definition in place, keeping its ref and what the record does not model', () => {
    const { record, layout } = read(text);
    const styleDefOf = (r: MpmRecord): StyleDefRecord =>
      r.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!;
    const old = styleDefOf(record).defs[0]!;
    const replaced = okValue(
      replaceDef(record, GLOBAL, 'articulationStyles', 's', 'a', articulationDef('a2', 0.7)),
    );
    expect(styleDefOf(replaced).defs[0]).toEqual({ ...articulationDef('a2', 0.7), ref: old.ref });
    expect(styleDefOf(replaced).defs[1]).toBe(styleDefOf(record).defs[1]);
    expect(writeMpm(replaced, layout)).toContain(
      '<articulationDef lang="de" name="a2" relativeDuration="0.7" />',
    );
  });

  it('refuses what it cannot find, creating nothing', () => {
    const { record } = read(text);
    const missing = { kind: 'noDef', collection: 'articulationStyles', styleDef: 's', def: 'z' };
    expect(
      fault(replaceDef(record, GLOBAL, 'articulationStyles', 's', 'z', articulationDef('z', 1))),
    ).toEqual(missing);
    expect(
      fault(replaceDef(record, GLOBAL, 'articulationStyles', 't', 'a', articulationDef('a', 1))),
    ).toMatchObject({ kind: 'noDef', styleDef: 't' });
    expect(
      fault(replaceDef(record, GLOBAL, 'tempoStyles', 's', 'a', tempoDef('a', 1))),
    ).toMatchObject({ kind: 'noDef', collection: 'tempoStyles' });
    expect(
      fault(
        replaceDef(
          empty(),
          partPlace(1, { name: 'S', channel: 0 }),
          'tempoStyles',
          's',
          'a',
          tempoDef('a', 1),
        ),
      ),
    ).toEqual({ kind: 'noPart', performance: 0, part: 1 });
  });

  it('makes new a child that carries the ref of a child of another kind', () => {
    const { record, layout } = read(
      documentOf(
        '<global><header><ornamentationStyles><styleDef name="s"><ornamentDef name="o">' +
          '<temporalSpread frame.start="-10" frameLength="20" lang="de"/>' +
          '<dynamicsGradient transition.from="-1" transition.to="1"/>' +
          '</ornamentDef></styleDef></ornamentationStyles></header></global>',
      ),
    );
    const defOf = (r: MpmRecord): OrnamentDefRecord =>
      r.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!
        .defs[0] as OrnamentDefRecord;
    const old = defOf(record);
    const [spread] = old.temporalSpreads;
    const [gradient] = old.dynamicsGradients;
    // The gradient is given the spread's ref and the spread is dropped: no element of a
    // gradient was read with that ref.
    const next: OrnamentDefRecord = {
      ...old,
      temporalSpreads: [],
      dynamicsGradients: [{ ...gradient!, ref: spread!.ref, transitionTo: 0.5 }],
    };
    const replaced = okValue(replaceDef(record, GLOBAL, 'ornamentationStyles', 's', 'o', next));
    expect(defOf(replaced).dynamicsGradients.map((g) => g.ref)).toEqual([null]);
    const written = writeMpm(replaced, layout);
    expect(written).not.toContain('lang="de"');
    expect(refsCleared(read(written).record)).toEqual(refsCleared(replaced));
  });

  it('refuses another kind and a name another definition of the kind has', () => {
    const { record } = read(text);
    expect(
      fault(replaceDef(record, GLOBAL, 'articulationStyles', 's', 'a', tempoDef('a', 1))),
    ).toEqual({ kind: 'otherKind', was: 'articulationDef', is: 'tempoDef' });
    expect(
      fault(replaceDef(record, GLOBAL, 'articulationStyles', 's', 'a', articulationDef('b', 1))),
    ).toMatchObject({ kind: 'defNameTaken', def: 'b' });
  });
});

describe('removeDef', () => {
  it('removes the last definition of the name, its containers left in place', () => {
    const { record } = read(
      documentOf(
        '<global><header><tempoStyles><styleDef name="s"><tempoDef name="a" value="1"/>' +
          '<tempoDef name="a" value="2"/></styleDef></tempoStyles></header></global>',
      ),
    );
    const once = okValue(removeDef(record, GLOBAL, 'tempoStyles', 's', 'a'));
    const styleDef = once.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!;
    expect(styleDef.defs).toEqual([
      record.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!.defs[0],
    ]);
    const twice = okValue(removeDef(once, GLOBAL, 'tempoStyles', 's', 'a'));
    expect(twice.performances[0]!.global!.header!.styleCollections[0]!.styleDefs[0]!.defs).toEqual(
      [],
    );
    expect(fault(removeDef(twice, GLOBAL, 'tempoStyles', 's', 'a'))).toMatchObject({
      kind: 'noDef',
      def: 'a',
    });
  });

  it('refuses a record with no header there', () => {
    const { record } = read(documentOf('<global/>'));
    expect(fault(removeDef(record, GLOBAL, 'tempoStyles', 's', 'a'))).toMatchObject({
      kind: 'noDef',
    });
  });
});

function author(name: string, number: number | null, id: string | null = null): AuthorRecord {
  return { kind: 'author', ref: null, name, number, id };
}

function comment(text: string, id: string | null = null): CommentRecord {
  return { kind: 'comment', ref: null, text, id };
}

function resources(...uris: readonly string[]): RelatedResourcesRecord {
  return {
    kind: 'relatedResources',
    ref: null,
    resources: uris.map((uri) => ({ kind: 'resource', ref: null, uri, type: 'mei', id: null })),
  };
}

function metadataOf(...children: readonly MetadataChildRecord[]): MetadataRecord {
  return { kind: 'metadata', ref: null, children };
}

/** The metadata of the record mpm-desk's `InsertMetadata` writes, author and comment twice. */
const DESK_METADATA = metadataOf(
  author('Anna Muster', 0),
  comment('Rekonstruktion'),
  resources('score.mei'),
  author('Axel Berndt', 1, 'a1'),
  comment('zweite Fassung', 'c1'),
);

describe('setMetadata', () => {
  it('holds the children in the order given and writes the element before the performances', () => {
    const record = okValue(setMetadata(okValue(addPerformance(empty(), 'q', 480)), DESK_METADATA));
    expect(record.metadata).toEqual(DESK_METADATA);
    const written = writeMpm(record);
    expect(written).toBe(
      `<mpm xmlns="${NS}"><metadata>` +
        '<author number="0">Anna Muster</author><comment>Rekonstruktion</comment>' +
        '<relatedResources><resource uri="score.mei" type="mei" /></relatedResources>' +
        '<author number="1" xml:id="a1">Axel Berndt</author>' +
        '<comment xml:id="c1">zweite Fassung</comment></metadata>' +
        '<performance name="p" pulsesPerQuarter="720"><global><header /><dated /></global></performance>' +
        '<performance name="q" pulsesPerQuarter="480"><global><header /><dated /></global></performance>' +
        '</mpm>',
    );
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('shares every performance, and makes every node new where the record has no metadata', () => {
    const { record } = read(METADATA_DOCUMENT);
    const base = empty();
    const copied = okValue(setMetadata(base, record.metadata));
    expect(copied.performances).toBe(base.performances);
    expect(copied.metadata).toEqual(refsCleared(record.metadata));
    const replaced = okValue(setMetadata(record, DESK_METADATA));
    expect(replaced.performances).toBe(record.performances);
    expect(replaced.metadata?.ref).toBe(record.metadata?.ref);
  });

  it('removes the metadata where it is given null, and only it', () => {
    const { record, layout } = read(METADATA_DOCUMENT);
    const removed = okValue(setMetadata(record, null));
    expect(removed.metadata).toBeNull();
    expect(removed.performances).toBe(record.performances);
    expect(writeMpm(removed, layout)).toBe(
      writeMpm(record, layout).replace(/<metadata[^]*<\/metadata>/, ''),
    );
    expect(okValue(setMetadata(empty(), null)).metadata).toBeNull();
  });

  it('keeps the ref of a metadata read and of each child of its kind that carries one', () => {
    const { record, layout } = read(METADATA_DOCUMENT);
    const old = record.metadata!;
    const [oldAuthor, oldComment, oldResources] = old.children as [
      AuthorRecord,
      CommentRecord,
      RelatedResourcesRecord,
    ];
    const next = metadataOf(
      { ...oldAuthor, name: 'B & C' },
      // A comment carrying an author's ref, which no comment was read with.
      { ...comment('new'), ref: oldAuthor.ref },
      { ...oldResources, resources: [...oldResources.resources, resources('b.mei').resources[0]!] },
    );
    const replaced = okValue(setMetadata(record, next)).metadata!;
    expect(replaced.ref).toBe(old.ref);
    expect(replaced.children.map((child) => child.ref)).toEqual([
      oldAuthor.ref,
      null,
      oldResources.ref,
    ]);
    expect(oldComment.ref).not.toBeNull();
    const written = writeMpm(okValue(setMetadata(record, next)), layout);
    // What the record does not model is written as read: the attributes, the element `<foo>`,
    // the author's child element and the text after it, the text between the children. The new
    // comment goes right before its successor, the old one's element and only it removed.
    expect(written).toContain(
      '<metadata lang="de">\n  <author role="editor" number="1">B &amp; C<b />tail</author>\n  ' +
        '<foo />\n  \n  <comment>new</comment>' +
        '<relatedResources>\n    <resource extra="x" uri="a.mei" type="mei" />' +
        '<resource uri="b.mei" type="mei" /></relatedResources>\n</metadata>',
    );
    expect(refsCleared(read(written).record.metadata)).toEqual(refsCleared(replaced));
  });

  it('holds what each node reads back as: text line ends, a new resource as meico writes it', () => {
    const given = metadataOf(comment('a\r\nb\rc'), {
      kind: 'relatedResources',
      ref: null,
      resources: [{ kind: 'resource', ref: null, uri: null, type: ' m e\ti ', id: null }],
    });
    const record = okValue(setMetadata(empty(), given));
    expect(record.metadata).toEqual(
      metadataOf(comment('a\nb\nc'), {
        kind: 'relatedResources',
        ref: null,
        resources: [{ kind: 'resource', ref: null, uri: '', type: 'mei', id: null }],
      }),
    );
    expect(writtenAndRead(record)).toEqual(record);
  });

  it('writes a read type as it states it, and a read resource without a uri without one', () => {
    const { record, layout } = read(
      `<mpm xmlns="${NS}"><metadata><relatedResources><resource type=" m e i "/>` +
        '</relatedResources></metadata><performance name="p"/></mpm>',
    );
    const kept = okValue(setMetadata(record, record.metadata));
    expect(kept.metadata).toEqual(record.metadata);
    expect(writeMpm(kept, layout)).toContain('<resource type=" m e i " />');
  });

  it('refuses a number that is not a finite integer', () => {
    expect(fault(setMetadata(empty(), metadataOf(author('a', Number.NaN))))).toEqual({
      kind: 'nonFiniteNumber',
      element: 'author',
      attribute: 'number',
    });
    expect(fault(setMetadata(empty(), metadataOf(author('a', 1.5))))).toEqual({
      kind: 'notAnInteger',
      element: 'author',
      attribute: 'number',
    });
  });

  it('refuses an empty id and one another node carries, but not one of the metadata replaced', () => {
    expect(fault(setMetadata(empty(), metadataOf(comment('c', ''))))).toEqual({
      kind: 'missingAttribute',
      element: 'comment',
      attribute: 'xml:id',
    });
    expect(fault(setMetadata(empty(), metadataOf(author('a', 0, 'x'), comment('c', 'x'))))).toEqual(
      { kind: 'idTaken', id: 'x' },
    );
    const record = okValue(emptyMpm('p', 720, 'perf'));
    expect(fault(setMetadata(record, metadataOf(comment('c', 'perf'))))).toEqual({
      kind: 'idTaken',
      id: 'perf',
    });
    const withIds = okValue(setMetadata(record, metadataOf(comment('c', 'c1'))));
    expect(setMetadata(withIds, metadataOf(author('a', 0, 'c1'))).ok).toBe(true);
    expect(fault(insertInstruction(withIds, GLOBAL, 'tempoMap', tempo('c1', 0)))).toEqual({
      kind: 'idTaken',
      id: 'c1',
    });
  });
});

describe('the metadata of a document read', () => {
  const VULPIUS = readFileSync('tests/comparison/fixtures/vulpius-die-helle-sonn.mpm', 'utf8');

  it('is written through its layout as it was read, set again or not', () => {
    const { record, layout } = read(VULPIUS);
    const [first, second] = record.metadata!.children as [AuthorRecord, AuthorRecord];
    expect([first.name, first.number, second.name, second.number]).toEqual([
      'Pablo Carra',
      1,
      'Axel Berndt',
      2,
    ]);
    const again = okValue(setMetadata(record, record.metadata));
    expect(writeMpm(again, layout)).toBe(writeMpm(record, layout));
  });

  it('changes only the text it is given', () => {
    const { record, layout } = read(VULPIUS);
    const metadata = record.metadata!;
    const [first, ...rest] = metadata.children as [AuthorRecord, ...MetadataChildRecord[]];
    const renamed = okValue(
      setMetadata(record, { ...metadata, children: [{ ...first, name: 'P. Carra' }, ...rest] }),
    );
    const before = writeMpm(record, layout);
    expect(writeMpm(renamed, layout)).toBe(
      before.replace(
        '<author number="1">Pablo Carra</author>',
        '<author number="1">P. Carra</author>',
      ),
    );
  });
});

const ALLER_AUGEN = readFileSync('tests/comparison/fixtures/aller-augen.mpm', 'utf8');
const ALTO_ACCENT = 'mpmToolbox_fa229073-9372-4f55-9d4c-d52cc70d71ea';
const DYNAMICS_8640 = 'mpmToolbox_3fd6662b-424f-4f87-8a50-b11a1d1e25bd';

/** The fixture authored: one instruction inserted, replaced and removed each, and a definition. */
function authored(record: MpmRecord): MpmRecord {
  const steps: readonly ((r: MpmRecord) => Result<MpmRecord, AuthoringFault>)[] = [
    (r) => insertInstruction(r, GLOBAL, 'tempoMap', tempo('new-tempo', 7200, 66)),
    (r) =>
      insertInstruction(r, partPlace(3), 'articulationMap', articulation('new-art', 0, 'legato')),
    (r) => replaceInstruction(r, ALTO_ACCENT, { ...articulation(ALTO_ACCENT, 14400, 'legato') }),
    (r) => removeInstruction(r, DYNAMICS_8640),
    (r) =>
      insertDef(
        r,
        GLOBAL,
        'articulationStyles',
        'My Articulations',
        articulationDef('tenuto', 1.05),
      ),
  ];
  return steps.reduce((current, step) => okValue(step(current)), record);
}

describe('a read document authored and written through its layout', () => {
  it('reads back as the authored record', () => {
    const { record, layout } = read(ALLER_AUGEN);
    const edited = authored(record);
    const written = writeMpm(edited, layout);
    expect(refsCleared(read(written).record)).toEqual(refsCleared(edited));
  });

  it('writes every element it does not touch, and the text between, as it writes them unedited', () => {
    const { record, layout } = read(ALLER_AUGEN);
    const before = writeMpm(record, layout);
    const written = writeMpm(authored(record), layout);
    // Every element the authoring touches, as either text holds it: each is self-closing.
    const touched = new RegExp(
      `<[\\w.]+ [^>]*(?:new-tempo|new-art|${ALTO_ACCENT}|${DYNAMICS_8640}|name="tenuto")[^>]*/>`,
      'g',
    );
    expect(written.replace(touched, '')).toBe(before.replace(touched, ''));
    expect(written).toContain('xml:id="new-tempo" /><tempo date="10800"');
    expect(written).toContain(
      `<articulation date="14400" name.ref="legato" xml:id="${ALTO_ACCENT}" />`,
    );
    expect(written).not.toContain(DYNAMICS_8640);
  });

  it('shares every node the changes do not reach', () => {
    const { record } = read(ALLER_AUGEN);
    const edited = okValue(
      insertInstruction(record, partPlace(3), 'articulationMap', articulation('x', 0, 'legato')),
    );
    const [before, after] = [record.performances[0]!, edited.performances[0]!];
    expect(after).not.toBe(before);
    expect(after.global).toBe(before.global);
    expect(after.parts.map((part, index) => part === before.parts[index])).toEqual([
      true,
      true,
      false,
      true,
    ]);
    const [map, oldMap] = [after.parts[2]!.dated!.maps[0]!, before.parts[2]!.dated!.maps[0]!];
    expect(after.parts[2]!.header).toBe(before.parts[2]!.header);
    expect(map.entries.filter((entry) => oldMap.entries.includes(entry))).toEqual(oldMap.entries);
    expect(record.performances[0]).toBe(before);
  });
});

describe('a document built by the authoring functions alone', () => {
  it('is written as a new document and reads back equal', () => {
    const steps: readonly ((r: MpmRecord) => Result<MpmRecord, AuthoringFault>)[] = [
      (r) => addPerformance(r, 'second', 480, 'perf2'),
      (r) => addPart(r, 0, 1, { name: 'Soprano', midiChannel: 0, midiPort: 0, id: 'part1' }),
      (r) => insertDef(r, GLOBAL, 'tempoStyles', 'basic', tempoDef('Allegro', 132)),
      (r) => insertDef(r, GLOBAL, 'articulationStyles', 'basic', articulationDef('legato', 1)),
      (r) =>
        insertDef(
          r,
          partPlace(1),
          'ornamentationStyles',
          'basic',
          ornamentDef('arp', { value: 1, suffix: '' } as TemporalText),
        ),
      (r) => insertInstruction(r, GLOBAL, 'tempoMap', tempo('t0', 0, 'Allegro')),
      (r) => insertInstruction(r, GLOBAL, 'tempoMap', styleSwitch('sw', 0)),
      (r) => insertInstruction(r, GLOBAL, 'dynamicsMap', dynamics('d0', 0, 0.3)),
      (r) => insertInstruction(r, GLOBAL, 'imprecisionMap.dynamics', triangular('tri', 0)),
      (r) => insertInstruction(r, partPlace(1), 'articulationMap', articulation('a0', 0, 'legato')),
      (r) => insertInstruction(r, partPlace(1), 'ornamentationMap', ornament('o0', 0, ['n0'])),
      (r) =>
        insertInstruction(
          r,
          partPlace(2, { name: 'Alto', channel: 1 }),
          'tempoMap',
          tempo('t1', 0),
        ),
      (r) =>
        insertInstruction(r, { performance: 1, environment: 'global' }, 'tempoMap', tempo('t2', 0)),
      (r) => replaceInstruction(r, 't1', tempo('t1', 720, 90)),
      (r) => removeInstruction(r, 'd0'),
    ];
    const record = steps.reduce((current, step) => okValue(step(current)), empty());
    const written = writeMpm(record);
    expect(writtenAndRead(record)).toEqual(record);
    expect(xmlValueDifference(written, writeMpm(writtenAndRead(record)))).toBeNull();
    expect(orderedEntriesOf(globalMap(record, 'tempoMap')).map((e) => e.instruction.id)).toEqual([
      'sw',
      't0',
    ]);
  });
});

describe('the worked example of docs/authoring.md', () => {
  it('builds, inserts, replaces and removes, and reads back what it writes', () => {
    const must = (result: Result<MpmRecord, AuthoringFault>): MpmRecord => okValue(result);
    const soprano: Place = {
      performance: 0,
      environment: { part: 1, create: { name: 'Soprano', midiChannel: 0, midiPort: 0 } },
    };
    let record = must(emptyMpm('rehearsal', 720));
    record = must(
      insertDef(
        record,
        GLOBAL,
        'tempoStyles',
        'basic',
        mpmNode('tempoDef', { name: 'Allegro', value: 132 }),
      ),
    );
    record = must(insertInstruction(record, GLOBAL, 'tempoMap', tempo('t1', 0, 'Allegro')));
    record = must(insertInstruction(record, GLOBAL, 'tempoMap', tempo('t2', 2880, 96)));
    record = must(insertInstruction(record, soprano, 'tempoMap', tempo('t3', 0, 60)));
    record = must(replaceInstruction(record, 't2', tempo('t2', 1440, 100)));
    record = must(removeInstruction(record, 't3'));

    const text = writeMpm(record);
    expect(refsCleared(read(text).record)).toEqual(record);
    expect(idsOf(globalMap(record, 'tempoMap'))).toEqual(['t1', 't2']);
    expect(record.performances[0]!.parts[0]!.dated!.maps[0]!.entries).toEqual([]);

    const { record: reread, layout } = read(text);
    const changed = must(replaceInstruction(reread, 't1', tempo('t1', 0, 72)));
    expect(writeMpm(changed, layout)).toBe(text.replace('bpm="Allegro"', 'bpm="72"'));
  });

  it('sets the metadata of its metadata example, written as the comment there says', () => {
    const record = okValue(
      setMetadata(empty(), {
        kind: 'metadata',
        ref: null,
        children: [
          { kind: 'author', ref: null, name: 'Anna Muster', number: 0, id: null },
          { kind: 'comment', ref: null, text: 'Rekonstruktion', id: null },
          {
            kind: 'relatedResources',
            ref: null,
            resources: [{ kind: 'resource', ref: null, uri: 'score.mei', type: 'mei', id: null }],
          },
        ],
      }),
    );
    expect(writeMpm(record)).toContain(
      `<mpm xmlns="${NS}"><metadata><author number="0">Anna Muster</author>` +
        '<comment>Rekonstruktion</comment><relatedResources><resource uri="score.mei" type="mei" />' +
        '</relatedResources></metadata><performance ',
    );
  });
});

describe('an instruction named by its ref', () => {
  // A style switch with no `xml:id`, as files carry them, beside an articulation with one.
  const TEXT =
    `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720"><global><dated>` +
    `<articulationMap><style date="0.0" name.ref="default" extra="kept"/>` +
    `<articulation date="0.0" xml:id="a1" relativeDuration="0.5"/></articulationMap>` +
    `</dated></global></performance></mpm>`;
  const read = okValue(readMpm(TEXT));
  const map = (record: MpmRecord): MapRecord =>
    globalEnvironmentOf(record.performances[0]!).maps.get('articulationMap')!;
  const switchOf = (record: MpmRecord): StyleSwitchRecord =>
    map(record).entries[0] as StyleSwitchRecord;
  const ref = switchOf(read.record).ref!;

  it('finds a node read with no id', () => {
    const found = okValue(findInstruction(read.record, ref));
    expect(found.instruction).toBe(switchOf(read.record));
    expect(found.place).toEqual(GLOBAL);
    expect(found.mapLocalName).toBe('articulationMap');
  });

  it('replaces it with a node that carries no id, keeping its ref and what the record does not model', () => {
    const next: StyleSwitchRecord = { ...switchOf(read.record), defaultArticulation: 'stacc' };
    const replaced = okValue(replaceInstruction(read.record, ref, next));
    expect(switchOf(replaced).ref).toBe(ref);
    expect(switchOf(replaced).defaultArticulation).toBe('stacc');
    expect(map(replaced).entries[1]).toBe(map(read.record).entries[1]);
    const written = writeMpm(replaced, read.layout);
    expect(written).toContain('defaultArticulation="stacc"');
    expect(written).toContain('extra="kept"');
    expect(okValue(findInstruction(replaced, ref)).instruction).toBe(switchOf(replaced));
  });

  it('removes it', () => {
    const removed = okValue(removeInstruction(read.record, ref));
    expect(map(removed).entries.map((entry) => entry.id)).toEqual(['a1']);
  });

  it('refuses a ref no instruction carries', () => {
    const absent = (ref + 1000) as typeof ref;
    const fault: AuthoringFault = { kind: 'refNotFound', ref: absent };
    expect(errOf(findInstruction(read.record, absent))).toEqual(fault);
    expect(errOf(removeInstruction(read.record, absent))).toEqual(fault);
    expect(errOf(replaceInstruction(read.record, absent, switchOf(read.record)))).toEqual(fault);
  });

  it('still requires an id of a replacement for a node added, which has no ref', () => {
    const added = okValue(
      insertInstruction(read.record, GLOBAL, 'articulationMap', {
        ...switchOf(read.record),
        date: 720,
        id: 's2',
      }),
    );
    const next: StyleSwitchRecord = { ...switchOf(read.record), date: 720, id: null };
    expect(errOf(replaceInstruction(added, 's2', next))).toEqual({
      kind: 'missingAttribute',
      element: 'style',
      attribute: 'xml:id',
    });
  });
});

describe('a new ornamentDef', () => {
  it('writes its dynamicsGradient before its temporalSpread', () => {
    const def = ornamentDef('roll', { value: 200, suffix: 'ticks' } as TemporalText);
    const record = okValue(insertDef(empty(), GLOBAL, 'ornamentationStyles', 'style', def));
    const text = writeMpm(record);
    const gradient = text.indexOf('<dynamicsGradient');
    const spread = text.indexOf('<temporalSpread');
    expect(gradient).toBeGreaterThan(-1);
    expect(spread).toBeGreaterThan(gradient);
  });
});

describe('mpmNode', () => {
  /** A document holding an element of every kind `mpmNode` makes, each bare, some in a parent. */
  const BARE = documentOf(
    '<global><header><ornamentationStyles><styleDef name="s">' +
      '<tempoDef/><dynamicsDef/><articulationDef/><rubatoDef/>' +
      '<accentuationPatternDef/><accentuationPatternDef><accentuation/></accentuationPatternDef>' +
      '<ornamentDef/><ornamentDef><dynamicsGradient/><temporalSpread/></ornamentDef>' +
      '</styleDef></ornamentationStyles></header><dated><tempoMap>' +
      '<tempo/><dynamics/><articulation/><rubato/><asynchrony/><accentuationPattern/>' +
      '<movement/><ornament/><ornament><note/></ornament><style/>' +
      '</tempoMap></dated></global>',
  );
  const KINDS: readonly MpmNodeKind[] = [
    'tempo',
    'dynamics',
    'articulation',
    'rubato',
    'asynchrony',
    'accentuationPattern',
    'movement',
    'ornament',
    'style',
    'note',
    'tempoDef',
    'dynamicsDef',
    'articulationDef',
    'rubatoDef',
    'accentuationPatternDef',
    'ornamentDef',
    'accentuation',
    'temporalSpread',
    'dynamicsGradient',
  ];
  const nodes = [...nodesByRef(read(BARE).record).values()];

  it.each(KINDS)('makes a %s as readMpm reads a bare element of the kind, refs aside', (kind) => {
    const bare = nodes.find(
      (node) =>
        node.kind === kind &&
        Object.values(node).every((value) => !Array.isArray(value) || value.length === 0),
    );
    expect(bare).toBeDefined();
    expect(mpmNode(kind, {})).toEqual({ ...bare, ref: null });
  });

  it('takes fields and child lists, each as given, and nulls every other field', () => {
    expect(mpmNode('tempo', { date: 0, bpm: 120, beatLength: 0.25, id: 't' })).toEqual(
      tempo('t', 0),
    );
    const notes = [mpmNode('note', { id: 'n1', midiPitch: 60 })];
    expect(mpmNode('ornament', { date: 0, nameRef: 'trill', id: 'o', notes })).toEqual(
      ornament('o', 0, ['n1']),
    );
    const made = ornamentDef('d', { value: 50, suffix: '' } as TemporalText);
    expect(
      mpmNode('ornamentDef', {
        name: 'd',
        temporalSpreads: [mpmNode('temporalSpread', { ...made.temporalSpreads[0]! })],
        dynamicsGradients: [mpmNode('dynamicsGradient', { transitionFrom: -1, transitionTo: 0 })],
      }),
    ).toEqual(made);
  });

  it("types the node as its kind's record", () => {
    expectTypeOf(mpmNode('tempo', {})).toEqualTypeOf<TempoRecord>();
    expectTypeOf(mpmNode('ornamentDef', {})).toEqualTypeOf<OrnamentDefRecord>();
  });

  it('makes nodes the authoring functions take and writeMpm writes', () => {
    const record = okValue(
      insertInstruction(
        empty(),
        GLOBAL,
        'ornamentationMap',
        mpmNode('ornament', {
          date: 0,
          nameRef: 'trill',
          id: 'o',
          notes: [mpmNode('note', { id: 'n1', midiPitch: 60 })],
        }),
      ),
    );
    const back = writtenAndRead(record);
    // A new ornament's null scale is written as meico writes it, 0.
    expect(refsCleared(globalMap(back, 'ornamentationMap').entries)).toEqual([
      { ...ornament('o', 0, ['n1']), scale: 0 },
    ]);
  });
});
