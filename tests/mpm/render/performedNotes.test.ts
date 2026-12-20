import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import {
  doneAll,
  performedXml,
  revise,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import {
  performedLayout,
  tableOf,
  timeSignaturesOf,
  writtenMap,
} from '../../../src/mpm/render/msmTables.js';
import { writeMsm } from '../../../src/msm/record/xml.js';
import { firstXmlDifference } from '../../support/xmlByValue.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import { attributeList, msmMapOf, rowsOf } from '../../support/msmMaps.js';
import { msmReadOf, performedText } from '../../support/perform.js';

/** An entry named `name` carrying `attributes` in the order given, as text. */
function element(name: string, attributes: Record<string, string>, content = ''): string {
  return `<${name}${attributeList(attributes)}>${content}</${name}>`;
}

/** The seeded table of a score holding `entries`, as a part render reads it. */
function seededRows(entries: readonly string[]): readonly PerformedNote[] {
  return tableOf(msmMapOf(entries.join('')), null, true).notes;
}

/** The slots no entry below carries. */
const UNCARRIED = {
  articulationAbsoluteDelayMs: null,
  articulationAbsoluteDurationMs: null,
  articulationAbsoluteDurationChangeMs: null,
  detuneCents: null,
  detuneHz: null,
  millisecondsDate: null,
  millisecondsDateEnd: null,
  tuningOffset: null,
} as const;

/** The ornament markers of a note that carries none. */
const NO_MARKERS = {
  dynamics: null,
  dateOffset: null,
  duration: null,
  noteoffShift: false,
  millisecondsDateOffset: null,
  millisecondsFromEndOffset: null,
  millisecondsDuration: null,
} as const;

describe('tableOf', () => {
  it('reads the empty table from a map with no entry', () => {
    expect(rowsOf('')).toEqual([]);
  });

  it('reads @duration and @date.end in no namespace only, and @id as Helper.getAttribute does', () => {
    const [row] = seededRows([
      element('note', {
        date: '0',
        'midi.pitch': '60',
        'xml:duration': '360',
        'xml:date.end': '360',
        'xml:id': 'n1',
      }),
    ]);
    expect(row).toMatchObject({ id: 'n1', duration: null, dateEnd: null, pitch: 60 });
    expect(row).toMatchObject({ durationPerf: null, dateEndPerf: null });
  });

  it("quotes a row as its entry with the row's slots, fields in table order", () => {
    const [row] = seededRows([
      element('note', { foo: '1', velocity: '5', date: '0' }, '<lyrics/>'),
    ]);
    expect(performedXml(row!)).toBe('<note date="0" date.perf="0" modified="" velocity="5" />');
  });

  it("reads a note's ornament markers by value and the shift by presence", () => {
    const note = element('note', {
      date: '0',
      'ornament.dynamics': '-4',
      'ornament.date.offset': '-22',
      'ornament.duration': '44.0',
      'ornament.noteoff.shift': 'false',
      'ornament.milliseconds.date.offset': '40',
      'ornament.milliseconds.fromend.offset': '-100',
      'ornament.milliseconds.duration': '80',
    });
    const rest = element('rest', { date: '0', 'ornament.dynamics': '-4' });
    const [noteRow, restRow] = rowsOf(note + rest);
    expect(noteRow?.ornament).toEqual({
      dynamics: -4,
      dateOffset: -22,
      duration: 44,
      noteoffShift: true,
      millisecondsDateOffset: 40,
      millisecondsFromEndOffset: -100,
      millisecondsDuration: 80,
    });
    expect(restRow?.ornament).toBe(null);
  });

  it('reads one row per entry in date order, each number by parseFloat', () => {
    const late = element('note', {
      date: '720',
      duration: '360.0',
      velocity: '77.50',
      'xml:id': 'n1',
    });
    const rest = element('rest', {
      date: '360.0',
      duration: '360',
      'ornament.anchor.date': '0',
      'date.perf': '5',
      modified: 'x y',
    });
    const early = element('note', {
      date: '0.0',
      duration: '360.0',
      'date.end': '360.0',
      'ornament.anchor.date': '720.0',
      'duration.perf': '1e2',
      'date.end.perf': '-3',
    });
    const map = msmMapOf(late + rest + early);
    const notes = tableOf(map, null, false).notes;
    expect(notes).toEqual([
      {
        entry: at(map.entries, 2),
        id: null,
        isNote: true,
        date: 0,
        duration: 360,
        dateEnd: 360,
        pitch: null,
        anchorDate: 720,
        ornament: NO_MARKERS,
        datePerf: null,
        durationPerf: 100,
        dateEndPerf: -3,
        modified: null,
        velocity: null,
        ...UNCARRIED,
      },
      {
        entry: at(map.entries, 1),
        id: null,
        isNote: false,
        date: 360,
        duration: 360,
        dateEnd: null,
        pitch: null,
        anchorDate: null,
        ornament: null,
        datePerf: 5,
        durationPerf: null,
        dateEndPerf: null,
        modified: 'x y',
        velocity: null,
        ...UNCARRIED,
      },
      {
        entry: at(map.entries, 0),
        id: 'n1',
        isNote: true,
        date: 720,
        duration: 360,
        dateEnd: null,
        pitch: null,
        anchorDate: null,
        ornament: NO_MARKERS,
        datePerf: null,
        durationPerf: null,
        dateEndPerf: null,
        modified: null,
        velocity: 77.5,
        ...UNCARRIED,
      },
    ]);
  });

  it('reads each entry seeded as seedPerformance seeds the row it reads unseeded', () => {
    const map = msmMapOf(
      element('note', { date: '0.0', duration: '360', 'date.end': '360.0', velocity: '9' }) +
        element('rest', { date: '7', 'date.perf': '5', modified: 'x' }) +
        element('note', { date: '720', 'duration.perf': '1e2', 'xml:id': 'n' }),
    );
    expect(tableOf(map, null, true).notes).toEqual(
      seedPerformance(tableOf(map, null, false).notes),
    );
  });
});

describe('seedPerformance', () => {
  it('maps the empty table to the empty table', () => {
    expect(seedPerformance([])).toEqual([]);
  });

  it('seeds the performance attributes from the symbolic ones', () => {
    const e = element('note', { date: '0.0', duration: '360', 'date.end': '360.0', velocity: '9' });
    const [seeded] = seedPerformance(rowsOf(e));
    expect(seeded).toMatchObject({
      datePerf: 0,
      durationPerf: 360,
      dateEndPerf: 360,
      modified: '',
      velocity: 9,
    });
  });

  it('seeds no duration or end where the entry has none', () => {
    const [seeded] = seedPerformance(rowsOf(element('rest', { date: '7' })));
    expect(seeded).toMatchObject({ datePerf: 7, durationPerf: null, dateEndPerf: null });
  });
});

describe('revise', () => {
  const seeded = seededRows([
    element('note', { date: '0', duration: '1' }),
    element('note', { date: '1', duration: '1' }),
    element('rest', { date: '2' }),
  ]);
  const first = at(seeded, 0);

  it('hands back a row nothing edited as it is', () => {
    expect(revise(first).done()).toBe(first);
    doneAll(seeded.map(revise)).forEach((row, i) => expect(row).toBe(at(seeded, i)));
  });

  it('applies every edit to one copy, and writes no row it has handed out', () => {
    const revision = revise(first);
    const once = revision.set('durationPerf', 2).set('velocity', 3).done();
    expect(once).toMatchObject({ durationPerf: 2, velocity: 3 });
    const twice = revision.set('velocity', 4).remove('durationPerf').done();
    expect(once).toMatchObject({ durationPerf: 2, velocity: 3 });
    expect(twice).toMatchObject({ durationPerf: null, velocity: 4 });
    expect(first).toMatchObject({ durationPerf: 1, velocity: null });
  });

  it('writes nothing to the row it was given', () => {
    const frozen = Object.freeze({ ...first });
    revise(frozen).remove('modified').set('datePerf', 1).set('velocity', 1).done();
    expect(frozen).toEqual(first);
  });
});

describe('writtenMap', () => {
  /** The attributes of the entry text `entry` by name, in no particular order. */
  function attributesOf(entry: string): Record<string, string> {
    return Object.fromEntries(
      Array.from(entry.matchAll(/([\w.:-]+)="([^"]*)"/g), ([, name, value]) => [name, value]),
    );
  }

  /**
   * A score holding `entries`, read, seeded or not, its rows edited, written back as a render
   * writes a part's score (`writtenMap`, `writeMsm` through `performedLayout`): its entries, as
   * text.
   */
  function writtenBack(
    entries: string,
    edit: (note: PerformedNote) => PerformedNote = (note) => note,
    seed = true,
  ): string[] {
    const { record, layout } = msmReadOf(
      '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
        `<part name="P" number="1"><dated><score>${entries}</score></dated></part></msm>`,
    );
    const part = at(record.parts, 0, 'part');
    const dated = part.dated;
    if (dated === null) throw new Error('the part has no <dated>');
    const table = tableOf(at(dated.maps, 0, 'score'), 0, seed);
    const performed = {
      ...record,
      parts: [
        {
          ...part,
          dated: { ...dated, maps: [writtenMap({ ...table, notes: table.notes.map(edit) })] },
        },
      ],
    };
    return performedEntries(writeMsm(performed, performedLayout(layout, performed)));
  }

  /** A one-entry score holding `attributes`, read, seeded, edited, written back. */
  function written(
    attributes: Record<string, string>,
    edit: (note: PerformedNote) => PerformedNote = (note) => note,
  ): Record<string, string> {
    return attributesOf(at(writtenBack(element('note', attributes), edit), 0, 'entry'));
  }

  it('writes the seeded attributes, and every number of the entry, as String writes it', () => {
    expect(written({ date: '0.0', duration: '360', 'date.end': '360.0' })).toEqual({
      date: '0',
      duration: '360',
      'date.end': '360',
      'date.perf': '0',
      'duration.perf': '360',
      'date.end.perf': '360',
      modified: '',
    });
  });

  it('writes a value a pass gave, where the score carried the attribute or not', () => {
    expect(
      written({ date: '0.0' }, (note) => revise(note).set('velocity', 63.5).done()),
    ).toMatchObject({ velocity: '63.5' });
    expect(
      written({ date: '0', velocity: '64' }, (note) => revise(note).set('velocity', 1e-7).done()),
    ).toMatchObject({ velocity: '1e-7' });
  });

  it('writes the seeded values over the attributes the score carried', () => {
    expect(written({ date: '0', modified: 'x', 'date.perf': '5', 'midi.pitch': '60' })).toEqual({
      date: '0',
      'midi.pitch': '60',
      'date.perf': '0',
      modified: '',
    });
  });

  it('removes a slot the row no longer holds, seeded or read', () => {
    expect(
      written({ date: '0', duration: '1' }, (note) => revise(note).remove('durationPerf').done()),
    ).not.toHaveProperty('duration.perf');
    const [entry] = writtenBack(
      element('note', { date: '0', velocity: '5', 'midi.pitch': '60' }),
      (note) => revise(note).remove('velocity').done(),
      false,
    );
    expect(attributesOf(entry!)).toEqual({ date: '0', 'midi.pitch': '60' });
  });

  it('writes a row as it was read back to the same values', () => {
    const entry = element('note', { 'date.perf': '1.0', date: '0', modified: 'a', velocity: '7' });
    const [back] = writtenBack(entry, (note) => note, false);
    expect(firstXmlDifference(back!, entry)).toBeNull();
  });

  it('writes what every other attribute of the entry says unchanged', () => {
    expect(written({ 'xml:id': 'n', date: '0.0', 'midi.pitch': '60.0', foo: 'bar' })).toMatchObject(
      { 'xml:id': 'n', 'midi.pitch': '60', foo: 'bar' },
    );
  });

  it('writes the entries the map does not index after the rows, as they were', () => {
    const entries = writtenBack(
      element('note', { date: '720' }) + element('rest', {}) + element('note', { date: '0' }),
    );
    expect(entries.map((entry) => /^<(\w+)(?: date="(\d+)")?/.exec(entry)?.slice(1))).toEqual([
      ['note', '0'],
      ['note', '720'],
      ['rest', undefined],
    ]);
  });
});

describe('timeSignaturesOf', () => {
  it('reads none from no map, and each entry by its key, numerator and denominator', () => {
    expect(timeSignaturesOf(null)).toEqual([]);
    const map = msmMapOf(
      element('timeSignature', { date: '2160', numerator: '6.0', denominator: '8' }) +
        element('timeSignature', { date: '0.0', numerator: '3', denominator: '4.0' }),
      'timeSignatureMap',
    );
    expect(timeSignaturesOf(map)).toEqual([
      { date: 0, numerator: 3, denominator: 4 },
      { date: 2160, numerator: 6, denominator: 8 },
    ]);
  });
});

/**
 * The performed notes of whole renders, each compared by value with what the tree passes write:
 * every note given the default velocity or a computed one, a rest keeping its own, and score
 * velocities accented where they stand.
 */
describe('the part render writes its table back', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated><timeSignatureMap>' +
    '<timeSignature date="0.0" numerator="3" denominator="4"/></timeSignatureMap></dated></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" velocity="77.5"/>' +
    '<rest xml:id="r" date="720.0" duration="360.0" velocity="50"/>' +
    '<note xml:id="c" date="720" duration="720" date.end="1440" midi.pitch="64"/>' +
    '<note xml:id="f" date="1440.0" duration="720.0" midi.pitch="69.0" date.perf="1" modified="x"/>' +
    '</score></dated></part></msm>';

  function mpm(dated: string, header = ''): string {
    return (
      '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
      `<global><header>${header}</header><dated>${dated}</dated></global></performance></mpm>`
    );
  }

  function performedNotes(mpmText: string): string[] {
    return performedEntries(performedText(MSM, mpmText));
  }

  const TIMING = (end: number): string =>
    `date.end.perf="${String(end)}" milliseconds.date.end="${String(end)}"`;

  it('with no dynamics: every note at 100, a rest keeping its own velocity', () => {
    expect(
      firstEntryDifference(performedNotes(mpm('')), [
        '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="0.0" ' +
          `${TIMING(360)} />`,
        '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" date.perf="360.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="360.0" ' +
          `${TIMING(720)} />`,
        '<rest xml:id="r" date="720.0" duration="360.0" velocity="50" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720.0" ' +
          `${TIMING(1080)} />`,
        '<note xml:id="c" date="720" duration="720" date.end="1440" midi.pitch="64" date.perf="720" duration.perf="720" date.end.perf="1440" modified="" velocity="100.0" milliseconds.date="720" milliseconds.date.end="1440" />',
        '<note xml:id="f" date="1440.0" duration="720.0" midi.pitch="69.0" date.perf="1440.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="1440.0" ' +
          `${TIMING(2160)} />`,
      ]),
    ).toBeNull();
  });

  it('with dynamics: computed velocities, the default before the first', () => {
    const dynamics =
      '<dynamicsMap><dynamics date="360.0" volume="60" transition.to="90"/>' +
      '<dynamics date="1440.0" volume="40"/></dynamicsMap>';
    expect(performedNotes(mpm(dynamics)).map((n) => /velocity="([^"]*)"/.exec(n)?.[1])).toEqual([
      '100',
      '60',
      '50',
      '69.98956561088562',
      '40',
    ]);
  });

  it('with a sub-note span first and accentuation: score velocities accented in place', () => {
    const dated =
      '<dynamicsMap><dynamics date="720.0" volume="60" subNoteDynamics="true"/>' +
      '<dynamics date="1440.0" volume="40"/></dynamicsMap>' +
      '<metricalAccentuationMap><style date="0.0" name.ref="s"/>' +
      '<accentuationPattern date="0.0" name.ref="p" scale="3" loop="true"/></metricalAccentuationMap>';
    const header =
      '<styles><metricalAccentuationStyles><styleDef name="s">' +
      '<accentuationPatternDef name="p" length="3">' +
      '<accentuation beat="1" value="1" transition.from="1" transition.to="0"/>' +
      '<accentuation beat="2" value="-0.5" transition.from="-0.5" transition.to="0.25"/>' +
      '</accentuationPatternDef></styleDef></metricalAccentuationStyles></styles>';
    expect(
      firstEntryDifference(performedNotes(mpm(dated, header)), [
        '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="360.0" modified="" milliseconds.date="0.0" ' +
          `${TIMING(360)} />`,
        '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" velocity="79" date.perf="360.0" duration.perf="360.0" modified="" milliseconds.date="360.0" ' +
          `${TIMING(720)} />`,
        '<rest xml:id="r" date="720.0" duration="360.0" velocity="48.5" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720.0" ' +
          `${TIMING(1080)} />`,
        '<note xml:id="c" date="720" duration="720" date.end="1440" midi.pitch="64" date.perf="720" duration.perf="720" date.end.perf="1440" modified="" velocity="98.5" milliseconds.date="720" milliseconds.date.end="1440" />',
        '<note xml:id="f" date="1440.0" duration="720.0" midi.pitch="69.0" date.perf="1440.0" duration.perf="720.0" modified="" velocity="39.625" milliseconds.date="1440.0" ' +
          `${TIMING(2160)} />`,
      ]),
    ).toBeNull();
  });
});
