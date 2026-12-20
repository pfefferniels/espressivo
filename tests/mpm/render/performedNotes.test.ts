import { afterEach, describe, it, expect, vi } from 'vitest';
import { okValue } from '../../support/result.js';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import { GenericMap } from '../../../src/mpm/elements/maps/GenericMap.js';
import { Mpm } from '../../../src/mpm/Mpm.js';
import { Msm } from '../../../src/msm/Msm.js';
import {
  computed,
  doneAll,
  readPerformedNotes,
  readSeededPerformedNotes,
  readTimeSignatures,
  revise,
  reviseAll,
  seedPerformance,
  spelledAs,
  withAppended,
  withRemoved,
  withValue,
  writePerformedNotes,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import { DEFAULT_VELOCITY } from '../../../src/mpm/render/velocity.js';

/** An element named `name` carrying `attributes` in the order given. */
function element(name: string, attributes: Record<string, string>): Element {
  const e = new Element(name);
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  return e;
}

function mapOf(type: string, elements: Element[]): GenericMap {
  const map = okValue(GenericMap.createGenericMap(type));
  elements.forEach((e) => map.addElement(e));
  return map;
}

describe('computed and spelledAs', () => {
  it('spells a computed number as String does and reads a spelled one verbatim', () => {
    expect(computed(63.5)).toEqual({ value: 63.5, text: '63.5' });
    expect(computed(100)).toEqual({ value: 100, text: '100' });
    expect(spelledAs('720.0')).toEqual({ value: 720, text: '720.0' });
  });

  it('keeps parseFloat(text) equal to value for -0', () => {
    const zero = computed(-0);
    expect(Object.is(parseFloat(zero.text), zero.value)).toBe(true);
  });
});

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

describe('readPerformedNotes', () => {
  it('reads the empty table from no map', () => {
    expect(readPerformedNotes(null)).toEqual([]);
  });

  it("reads a note's ornament markers, the duration as spelled and the shift by presence", () => {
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
    const [noteRow, restRow] = readPerformedNotes(mapOf('score', [note, rest]));
    expect(noteRow?.ornament).toEqual({
      dynamics: -4,
      dateOffset: -22,
      duration: { value: 44, text: '44.0' },
      noteoffShift: true,
      millisecondsDateOffset: 40,
      millisecondsFromEndOffset: -100,
      millisecondsDuration: 80,
    });
    expect(restRow?.ornament).toBe(null);
  });

  it('reads one row per entry in date order, each attribute as the entry spells it', () => {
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
    const notes = readPerformedNotes(mapOf('score', [late, rest, early]));
    expect(notes).toEqual([
      {
        element: early,
        id: null,
        isNote: true,
        date: 0,
        dateText: '0.0',
        duration: { value: 360, text: '360.0' },
        dateEnd: { value: 360, text: '360.0' },
        pitch: null,
        anchorDate: 720,
        ornament: NO_MARKERS,
        datePerf: null,
        durationPerf: { value: 100, text: '1e2' },
        dateEndPerf: { value: -3, text: '-3' },
        modified: null,
        velocity: null,
        ...UNCARRIED,
        // `duration.perf` and `date.end.perf`, the second and third slots.
        carried: 0b110,
        appended: [],
      },
      {
        element: rest,
        id: null,
        isNote: false,
        date: 360,
        dateText: '360.0',
        duration: { value: 360, text: '360' },
        dateEnd: null,
        pitch: null,
        anchorDate: null,
        ornament: null,
        datePerf: { value: 5, text: '5' },
        durationPerf: null,
        dateEndPerf: null,
        modified: 'x y',
        velocity: null,
        ...UNCARRIED,
        // `date.perf` and `modified`.
        carried: 0b1001,
        appended: [],
      },
      {
        element: late,
        id: 'n1',
        isNote: true,
        date: 720,
        dateText: '720',
        duration: { value: 360, text: '360.0' },
        dateEnd: null,
        pitch: null,
        anchorDate: null,
        ornament: NO_MARKERS,
        datePerf: null,
        durationPerf: null,
        dateEndPerf: null,
        modified: null,
        velocity: { value: 77.5, text: '77.50' },
        ...UNCARRIED,
        // `velocity`.
        carried: 0b10000,
        appended: [],
      },
    ]);
  });

  it('writes nothing', () => {
    const note = element('note', { date: '0.0', duration: '360.0', velocity: '64' });
    const before = note.toXML();
    readPerformedNotes(mapOf('score', [note]));
    expect(note.toXML()).toBe(before);
  });
});

describe('seedPerformance', () => {
  it('maps the empty table to the empty table', () => {
    expect(seedPerformance([])).toEqual([]);
  });

  it('seeds the performance attributes from the symbolic ones, keeping their spelling', () => {
    const e = element('note', { date: '0.0', duration: '360', 'date.end': '360.0', velocity: '9' });
    const [seeded] = seedPerformance(readPerformedNotes(mapOf('score', [e])));
    expect(seeded).toMatchObject({
      datePerf: { value: 0, text: '0.0' },
      durationPerf: { value: 360, text: '360' },
      dateEndPerf: { value: 360, text: '360.0' },
      modified: '',
      velocity: { value: 9, text: '9' },
      appended: ['datePerf', 'durationPerf', 'dateEndPerf', 'modified'],
    });
  });

  it('seeds no duration or end where the entry has none', () => {
    const [seeded] = seedPerformance(
      readPerformedNotes(mapOf('score', [element('rest', { date: '7' })])),
    );
    expect(seeded).toMatchObject({
      datePerf: { value: 7, text: '7' },
      durationPerf: null,
      dateEndPerf: null,
      appended: ['datePerf', 'modified'],
    });
  });
});

describe('readSeededPerformedNotes', () => {
  it('reads the empty table from no map', () => {
    expect(readSeededPerformedNotes(null)).toEqual([]);
  });

  it('reads each entry as seedPerformance seeds the row readPerformedNotes reads', () => {
    const entries = () => [
      element('note', { date: '0.0', duration: '360', 'date.end': '360.0', velocity: '9' }),
      element('rest', { date: '7', 'date.perf': '5', modified: 'x' }),
      element('note', { date: '720', 'duration.perf': '1e2', 'xml:id': 'n' }),
    ];
    const fused = readSeededPerformedNotes(mapOf('score', entries()));
    const composed = seedPerformance(readPerformedNotes(mapOf('score', entries())));
    // The elements differ by construction; everything a pass or the write-back reads is equal.
    const withoutElement = (notes: readonly PerformedNote[]) =>
      notes.map((row) => ({ ...row, element: null }));
    expect(withoutElement(fused)).toEqual(withoutElement(composed));
  });
});

describe('revise and reviseAll', () => {
  const seeded = readSeededPerformedNotes(
    mapOf('score', [
      element('note', { date: '0', duration: '1' }),
      element('note', { date: '1', duration: '1' }),
      element('rest', { date: '2' }),
    ]),
  );
  const first = at(seeded, 0);

  it('hands back a row nothing edited as it is', () => {
    expect(revise(first).done()).toBe(first);
    expect(doneAll(reviseAll(seeded))).toEqual(seeded);
    doneAll(reviseAll(seeded)).forEach((row, i) => expect(row).toBe(at(seeded, i)));
  });

  it('applies every edit to one copy, and writes no row it has handed out', () => {
    const revision = revise(first);
    const once = revision.set('durationPerf', computed(2)).append('velocity', computed(3)).done();
    expect(once).toMatchObject({ durationPerf: computed(2), velocity: computed(3) });
    const twice = revision.set('velocity', computed(4)).done();
    expect(once.velocity).toEqual(computed(3));
    expect(twice).toMatchObject({ durationPerf: computed(2), velocity: computed(4) });
    expect(first).toMatchObject({ durationPerf: first.duration, velocity: null });
  });

  it('keeps the append order of a row whose edits do not change it', () => {
    expect(revise(first).set('durationPerf', computed(2)).done().appended).toBe(first.appended);
  });

  it('appends where the row has no value and writes in place where it has one', () => {
    const appended = revise(first).setOrAppend('velocity', computed(1)).done();
    expect(appended.appended).toEqual([...first.appended, 'velocity']);
    const inPlace = revise(appended).setOrAppend('velocity', computed(2)).done();
    expect(inPlace.appended).toBe(appended.appended);
  });

  // RULE T3: a pass that appends a slot to every row makes one order for each order it started
  // from, rather than one a row.
  it('makes one append order per distinct order and slot in a pass', () => {
    const rows = doneAll(reviseAll(seeded).map((out) => out.append('velocity', computed(1))));
    expect(new Set(rows.map((row) => row.appended)).size).toBe(
      new Set(seeded.map((row) => row.appended)).size,
    );
    expect(at(rows, 0).appended).toBe(at(rows, 1).appended);
    expect(at(rows, 0).appended).toEqual(['datePerf', 'durationPerf', 'modified', 'velocity']);
    expect(at(rows, 2).appended).toEqual(['datePerf', 'modified', 'velocity']);
  });

  it('makes the right order for each row however many distinct orders a pass meets', () => {
    const slots = ['velocity', 'detuneCents', 'detuneHz', 'tuningOffset'] as const;
    // Twelve rows whose orders all differ, more than a pass keeps for reuse.
    const rows = Array.from({ length: 12 }, (_, i) =>
      slots
        .filter((_, bit) => (i & (1 << bit)) !== 0)
        .reduce((row, slot) => withAppended(row, slot, computed(i)), first),
    );
    const edited = doneAll(reviseAll(rows).map((out) => out.append('detuneCents', computed(0))));
    edited.forEach((row, i) =>
      expect(row.appended).toEqual([
        ...at(rows, i).appended.filter((slot) => slot !== 'detuneCents'),
        'detuneCents',
      ]),
    );
  });
});

describe('withValue, withAppended and withRemoved', () => {
  const seeded = at(
    seedPerformance(
      readPerformedNotes(
        mapOf('score', [element('note', { date: '0', duration: '1', velocity: '64' })]),
      ),
    ),
    0,
  );

  it('writes in place: the value changes and the slot keeps its position', () => {
    const out = withValue(seeded, 'durationPerf', computed(2));
    expect(out.durationPerf).toEqual(computed(2));
    expect(out.appended).toEqual(seeded.appended);
  });

  it('appends: the slot moves behind every other, whether it was appended before or not', () => {
    const velocity = withAppended(seeded, 'velocity', computed(80));
    expect(velocity.appended).toEqual(['datePerf', 'durationPerf', 'modified', 'velocity']);
    expect(withAppended(velocity, 'datePerf', computed(3)).appended).toEqual([
      'durationPerf',
      'modified',
      'velocity',
      'datePerf',
    ]);
  });

  it('removes: the slot is null and no longer appended', () => {
    const out = withRemoved(seeded, 'durationPerf');
    expect(out.durationPerf).toBeNull();
    expect(out.appended).toEqual(['datePerf', 'modified']);
  });

  it('writes nothing to the row it was given', () => {
    const frozen = Object.freeze({ ...seeded });
    withAppended(
      withValue(withRemoved(frozen, 'modified'), 'datePerf', computed(1)),
      'velocity',
      computed(1),
    );
    expect(frozen).toEqual(seeded);
  });
});

describe('writePerformedNotes', () => {
  /** A one-entry score holding `attributes`, read, seeded, edited, written back. */
  function written(
    attributes: Record<string, string>,
    edit: (note: PerformedNote) => PerformedNote = (note) => note,
  ): string {
    const e = element('note', attributes);
    writePerformedNotes(seedPerformance(readPerformedNotes(mapOf('score', [e]))).map(edit));
    return e.toXML();
  }

  // The order and spelling below are those the tree passes leave: the seeding appends date.perf,
  // duration.perf and date.end.perf, then modified, and the dynamics pass then appends velocity.
  it('appends the seeded attributes in their order, each spelled as the score spells it', () => {
    expect(written({ date: '0.0', duration: '360', 'date.end': '360.0' })).toBe(
      '<note date="0.0" duration="360" date.end="360.0" date.perf="0.0" duration.perf="360" ' +
        'date.end.perf="360.0" modified="" />',
    );
  });

  it('appends a velocity a pass gave after modified, spelled as the row spells it', () => {
    expect(
      written({ date: '0.0' }, (note) => withAppended(note, 'velocity', DEFAULT_VELOCITY)),
    ).toBe('<note date="0.0" date.perf="0.0" modified="" velocity="100.0" />');
    expect(
      written({ date: '0', velocity: '64' }, (note) =>
        withAppended(note, 'velocity', computed(63.5)),
      ),
    ).toBe('<note date="0" date.perf="0" modified="" velocity="63.5" />');
  });

  it('writes a velocity the score brought through in place', () => {
    expect(
      written({ date: '0', velocity: '64', duration: '1' }, (note) =>
        withValue(note, 'velocity', computed(66.5)),
      ),
    ).toBe(
      '<note date="0" velocity="66.5" duration="1" date.perf="0" duration.perf="1" modified="" />',
    );
    expect(written({ date: '0', velocity: '64.0' })).toBe(
      '<note date="0" velocity="64.0" date.perf="0" modified="" />',
    );
  });

  it('moves seeded attributes the score already carried to the end', () => {
    expect(written({ date: '0', modified: 'x', 'date.perf': '5', 'midi.pitch': '60' })).toBe(
      '<note date="0" midi.pitch="60" date.perf="0" modified="" />',
    );
  });

  // The appends replay in the row's order, whatever the slots' order in the table: an append
  // moves a slot behind one appended after it. Writing the appended slots in the table's own
  // order instead would put velocity before date.perf here.
  it('replays the appends in the order of their last append', () => {
    expect(
      written({ date: '0', duration: '1' }, (note) =>
        withAppended(
          withAppended(withAppended(note, 'velocity', computed(1)), 'datePerf', computed(2)),
          'durationPerf',
          computed(3),
        ),
      ),
    ).toBe(
      '<note date="0" duration="1" modified="" velocity="1" date.perf="2" duration.perf="3" />',
    );
  });

  it('removes a slot the row no longer holds, appended or read', () => {
    expect(written({ date: '0', duration: '1' }, (note) => withRemoved(note, 'durationPerf'))).toBe(
      '<note date="0" duration="1" date.perf="0" modified="" />',
    );
    const e = element('note', { date: '0', velocity: '5', 'midi.pitch': '60' });
    writePerformedNotes(
      readPerformedNotes(mapOf('score', [e])).map((n) => withRemoved(n, 'velocity')),
    );
    expect(e.toXML()).toBe('<note date="0" midi.pitch="60" />');
  });

  it('writes nothing for a row as it was read', () => {
    const e = element('note', { 'date.perf': '1.0', date: '0', modified: 'a', velocity: '7' });
    writePerformedNotes(readPerformedNotes(mapOf('score', [e])));
    expect(e.toXML()).toBe('<note date.perf="1.0" date="0" modified="a" velocity="7" />');
  });
});

// RULE T3: the work a table costs on the tree, counted.
describe('the attribute work of reading a table and writing it back', () => {
  afterEach(() => vi.restoreAllMocks());

  function score(carried: Record<string, string>): GenericMap {
    return mapOf(
      'score',
      Array.from({ length: 5 }, (_, i) =>
        element('note', {
          date: String(i),
          duration: '1',
          'midi.pitch': '60',
          'xml:id': `n${i}`,
          ...(i === 2 ? carried : {}),
        }),
      ),
    );
  }

  it('scans each entry once to read it, and none to write back a score that carried no slot', () => {
    const map = score({});
    const scans = vi.spyOn(Element.prototype, 'findAttributesByNamespacePriority');
    const lookups = vi.spyOn(Element.prototype, 'findAttributeByNamespacePriority');
    const seeded = readSeededPerformedNotes(map);
    expect(scans).toHaveBeenCalledTimes(5);
    const adds = vi.spyOn(Element.prototype, 'addAttribute');
    writePerformedNotes(seeded);
    expect(scans).toHaveBeenCalledTimes(5);
    expect(lookups).not.toHaveBeenCalled();
    expect(adds).toHaveBeenCalledTimes(seeded.reduce((n, row) => n + row.appended.length, 0));
  });

  it('scans an entry once more to write back a slot it carried in place', () => {
    const map = score({ velocity: '64' });
    const scans = vi.spyOn(Element.prototype, 'findAttributesByNamespacePriority');
    writePerformedNotes(readSeededPerformedNotes(map));
    expect(scans).toHaveBeenCalledTimes(5 + 1);
  });
});

describe('readTimeSignatures', () => {
  it('reads none from no map, and each entry by its key, numerator and denominator', () => {
    expect(readTimeSignatures(null)).toEqual([]);
    const map = mapOf('timeSignatureMap', [
      element('timeSignature', { date: '2160', numerator: '6.0', denominator: '8' }),
      element('timeSignature', { date: '0.0', numerator: '3', denominator: '4.0' }),
    ]);
    expect(readTimeSignatures(map)).toEqual([
      { date: 0, numerator: 3, denominator: 4 },
      { date: 2160, numerator: 6, denominator: 8 },
    ]);
  });
});

/**
 * The performed notes of whole renders, byte for byte, as the tree passes wrote them before the
 * loudness passes moved onto a table. The gate's XML comparison reads numbers with a tolerance, so
 * a velocity the write-back spelled `100` rather than `100.0`, or a source velocity it moved, would
 * pass it; these would not.
 */
describe('the part render writes its table back as the tree passes would have', () => {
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
    const performance = at(new Mpm(mpmText).getAllPerformances(), 0, 'performance');
    const xml = performance.perform(new Msm(MSM)).getRootElement().toXML();
    const found = xml.match(/<(note|rest) [^>]*\/>/g);
    if (found === null) throw new Error('the performed MSM holds no note or rest');
    return found;
  }

  const TIMING = (end: number): string =>
    `date.end.perf="${String(end)}" milliseconds.date.end="${String(end)}"`;

  it('with no dynamics: every note at 100.0, a rest keeping its own velocity in place', () => {
    expect(performedNotes(mpm(''))).toEqual([
      '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="0.0" ' +
        `${TIMING(360)} />`,
      '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" date.perf="360.0" duration.perf="360.0" modified="" velocity="100.0" milliseconds.date="360.0" ' +
        `${TIMING(720)} />`,
      '<rest xml:id="r" date="720.0" duration="360.0" velocity="50" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720.0" ' +
        `${TIMING(1080)} />`,
      '<note xml:id="c" date="720" duration="720" date.end="1440" midi.pitch="64" date.perf="720" duration.perf="720" date.end.perf="1440" modified="" velocity="100.0" milliseconds.date="720" milliseconds.date.end="1440" />',
      '<note xml:id="f" date="1440.0" duration="720.0" midi.pitch="69.0" date.perf="1440.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="1440.0" ' +
        `${TIMING(2160)} />`,
    ]);
  });

  it('with dynamics: computed velocities spelled by String, the default before the first', () => {
    const dynamics =
      '<dynamicsMap><dynamics date="360.0" volume="60" transition.to="90"/>' +
      '<dynamics date="1440.0" volume="40"/></dynamicsMap>';
    expect(performedNotes(mpm(dynamics)).map((n) => /velocity="[^"]*"/.exec(n)?.[0])).toEqual([
      'velocity="100.0"',
      'velocity="60"',
      'velocity="50"',
      'velocity="69.98956561088562"',
      'velocity="40"',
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
    expect(performedNotes(mpm(dated, header))).toEqual([
      '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="360.0" modified="" milliseconds.date="0.0" ' +
        `${TIMING(360)} />`,
      '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" velocity="79" date.perf="360.0" duration.perf="360.0" modified="" milliseconds.date="360.0" ' +
        `${TIMING(720)} />`,
      '<rest xml:id="r" date="720.0" duration="360.0" velocity="48.5" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720.0" ' +
        `${TIMING(1080)} />`,
      '<note xml:id="c" date="720" duration="720" date.end="1440" midi.pitch="64" date.perf="720" duration.perf="720" date.end.perf="1440" modified="" velocity="98.5" milliseconds.date="720" milliseconds.date.end="1440" />',
      '<note xml:id="f" date="1440.0" duration="720.0" midi.pitch="69.0" date.perf="1440.0" duration.perf="720.0" modified="" velocity="39.625" milliseconds.date="1440.0" ' +
        `${TIMING(2160)} />`,
    ]);
  });
});
