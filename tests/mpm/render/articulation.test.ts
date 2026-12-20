import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { type Articulation } from '../../../src/mpm/data/articulation.js';
import {
  NEUTRAL_ARTICULATION_MODIFIERS,
  articulationDefinitionOf,
  type ArticulationModifiers,
} from '../../../src/mpm/record/definitions.js';
import { defRecordOf, mapReadingOf } from '../../support/documents.js';
import { reporting } from '../../../src/prelude/index.js';
import { attributeList, rowsOf } from '../../support/msmMaps.js';
import { performedText } from '../../support/perform.js';
import { firstXmlDifference } from '../../support/xmlByValue.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import {
  revise,
  performedXml,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import {
  articulate,
  articulatedBy,
  articulatedByDef,
  readArticulationInstructions,
  type ArticulationInstructions,
} from '../../../src/mpm/render/articulation.js';

/** A seeded row of one `<note>` carrying `attributes`, with a velocity a pass gave. */
function seeded(attributes: Record<string, string>): PerformedNote {
  return revise(at(seedPerformance(rowsOf(`<note${attributeList(attributes)}/>`)), 0))
    .set('velocity', 60)
    .done();
}

function def(attributes: Record<string, string>): ArticulationModifiers {
  const record = defRecordOf(
    'articulationStyles',
    `<articulationDef name="d"${attributeList(attributes)}/>`,
  );
  if (record.kind !== 'articulationDef') throw new Error(`read a ${record.kind}`);
  const read = articulationDefinitionOf(record);
  if (read === null) throw new Error('the definition is refused');
  return read.definition;
}

function articulation(overrides: Partial<Articulation> = {}): Articulation {
  return {
    xmlId: 'ar',
    date: 0,
    noteid: null,
    articulationDefName: null,
    articulationDef: null,
    ...NEUTRAL_ARTICULATION_MODIFIERS,
    ...overrides,
  };
}

/** The text of `note`'s entry as the row holds it. */
function written(note: PerformedNote): string {
  return performedXml(note);
}

describe('articulatedByDef', () => {
  const note = seeded({ date: '0', duration: '400' });

  it('sets, scales and shifts the duration, each step on what the previous one wrote', () => {
    const out = articulatedByDef(
      def({ absoluteDuration: '300', relativeDuration: '0.5', absoluteDurationChange: '-200' }),
      note,
    );
    // 300 * 0.5 = 150, and 150 - 200 halved until positive: 150 - 100 = 50
    expect(out.note.durationPerf).toEqual(50);
    expect(out.dateChanged).toBe(false);
    expect(out.note.modified).toBe('');
  });

  it('parks the millisecond modifiers and writes the detuning instead of a duration', () => {
    const out = articulatedByDef(
      def({
        absoluteDurationMs: '150',
        absoluteDuration: '1',
        absoluteDurationChangeMs: '10',
        absoluteDelayMs: '4',
        detuneHz: '1.5',
        detuneCents: '-5',
      }),
      note,
    );
    expect(out.note.durationPerf).toEqual(note.durationPerf);
    expect(
      firstXmlDifference(
        written(out.note),
        '<note date="0" duration="400" date.perf="0" duration.perf="400" modified="" ' +
          'velocity="60" articulation.absoluteDurationMs="150" ' +
          'articulation.absoluteDurationChangeMs="10" articulation.absoluteDelayMs="4" ' +
          'detuneCents="-5" detuneHz="1.5" />',
      ),
    ).toBeNull();
  });

  it('moves the onset and the velocity in place, and says the onset moved', () => {
    const out = articulatedByDef(
      def({ absoluteDelay: '12', absoluteVelocity: '70', relativeVelocity: '1.2' }),
      note,
    );
    expect(out.dateChanged).toBe(true);
    expect(out.note.datePerf).toEqual(12);
    expect(out.note.velocity).toEqual(84);
  });
});

describe('articulatedBy', () => {
  const note = seeded({ date: '0', duration: '400' });

  it('runs the def first and its own modifiers on top, recording its id once', () => {
    const out = articulatedBy(
      articulation({
        articulationDef: def({ relativeDuration: '0.5' }),
        relativeDuration: 3,
        absoluteVelocityChange: -3,
        xmlId: 'x1',
      }),
      note,
    );
    // the inline factor scales what the def left: 400 * 0.5 * 3
    expect(out.note.durationPerf).toEqual(600);
    expect(out.note.velocity).toEqual(57);
    expect(out.note.modified).toBe('x1');
  });

  it('computes every inline duration from one reading, so the last to fire wins', () => {
    const out = articulatedBy(
      articulation({ absoluteDuration: 100, relativeDuration: 2, absoluteDurationChange: -500 }),
      note,
    );
    // 400 - 500 halved until positive: 400 - 250 = 150, from 400 and not from 800
    expect(out.note.durationPerf).toEqual(150);
  });

  it('parks its millisecond modifiers and writes its detuning, recording its id', () => {
    const out = articulatedBy(
      articulation({
        absoluteDurationChangeMs: -5,
        absoluteDelayMs: 3,
        detuneHz: 4,
        detuneCents: 7,
        xmlId: 'ar2',
      }),
      note,
    );
    expect(
      firstXmlDifference(
        written(out.note),
        '<note date="0" duration="400" date.perf="0" duration.perf="400" modified="ar2" ' +
          'velocity="60" articulation.absoluteDelayMs="3" ' +
          'articulation.absoluteDurationChangeMs="-5" detuneCents="7" detuneHz="4" />',
      ),
    ).toBeNull();
  });

  it('writes nothing to the row it was given', () => {
    const frozen = Object.freeze({ ...note });
    articulatedBy(articulation({ absoluteDelay: 5, detuneCents: 1 }), frozen);
    expect(frozen).toEqual(note);
  });
});

describe('articulate', () => {
  const rows = [
    seeded({ date: '0', duration: '100' }),
    seeded({ date: '720', duration: '100' }),
    seeded({ date: '1440', duration: '100' }),
  ].map((note, i) => ({ ...note, date: i * 720 }));

  it('leaves every row as it was with nothing to apply', () => {
    const out = articulate(rows, new Map(), []);
    out.notes.forEach((note, i) => expect(note).toBe(at(rows, i)));
    expect(out.timingChanged).toBe(false);
  });

  it('gives a named note its instructions only, every other the default in force', () => {
    const halve = def({ relativeDuration: '0.5' });
    const explicit = new Map([
      [at(rows, 1).entry, [articulation({ absoluteDelay: 1 }), articulation({ xmlId: 'b' })]],
    ]);
    const out = articulate(rows, explicit, [
      { key: 0, value: null },
      { key: 1440, value: halve },
    ]);
    expect(out.notes.map((n) => n.durationPerf)).toEqual([100, 100, 50]);
    expect(out.notes.map((n) => n.datePerf)).toEqual([0, 721, 1440]);
    expect(at(out.notes, 0)).toBe(at(rows, 0));
    expect(out.timingChanged).toBe(true);
  });
});

/**
 * The articulated notes of a whole render, by value: a default articulation, two named ones on one
 * note with an inline modifier, and a rest the default passes over.
 */
describe('the part render articulates its table', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" velocity="77.5"/>' +
    '<rest xml:id="r" date="720.0" duration="360.0"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><header><styles><articulationStyles><styleDef name="as">' +
    '<articulationDef name="stacc" relativeDuration="0.5" absoluteDelayMs="4" detuneCents="-5"/>' +
    '<articulationDef name="ten" absoluteDurationMs="150" absoluteDelay="12" detuneHz="1.5"/>' +
    '</styleDef></articulationStyles></styles></header><dated><articulationMap>' +
    '<style date="0.0" name.ref="as" defaultArticulation="stacc"/>' +
    '<articulation date="360.0" name.ref="ten" noteid="#b" detuneCents="7" xml:id="ar2"/>' +
    '<articulation date="360.0" name.ref="stacc" noteid="#b" relativeVelocity="0.9" xml:id="ar3"/>' +
    '</articulationMap></dated></global></performance></mpm>';

  it('articulates each note by its instructions or the default in force', () => {
    const xml = performedText(MSM, MPM);
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="180" modified="" velocity="100.0" detuneCents="-5" milliseconds.date="4" date.end.perf="180" milliseconds.date.end="180" />',
        '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" date.perf="372" duration.perf="180" modified="ar2 ar3" velocity="90" detuneHz="1.5" detuneCents="-5" milliseconds.date="376" date.end.perf="552" milliseconds.date.end="526" />',
        '<rest xml:id="r" date="720.0" duration="360.0" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720" date.end.perf="1080" milliseconds.date.end="1080" />',
      ]),
    ).toBeNull();
  });
});

const STACCATO_STYLE =
  '<articulationStyles><styleDef name="s">' +
  '<articulationDef name="stacc" relativeDuration="0.5" absoluteVelocityChange="-5.0" />' +
  '</styleDef></articulationStyles>';

/** The `<articulationMap>` holding `entries`, under `header`, read with what reading it reported. */
function instructionsOf(entries: string, header = '') {
  const { map, scope } = mapReadingOf(`<articulationMap>${entries}</articulationMap>`, header);
  return reporting((report) => readArticulationInstructions(map, scope, report));
}

/** The articulation entry `index` of `instructions` reads as, checked. */
function articulationAt(instructions: ArticulationInstructions, index = 0): Articulation {
  const entry = at(instructions.articulations, index, 'entry');
  if (entry === null) throw new Error(`entry ${String(index)} reads as no articulation`);
  return entry.articulation;
}

// These read literal attributes off an <articulation>, which no fixture does: every fixture
// articulation carries name.ref and noteid only, so the gate stays green with this read missing
// and every inline modifier rendering as the identity.
describe('readArticulationInstructions', () => {
  it('reads all twelve inline modifiers', () => {
    const read = articulationAt(
      instructionsOf(
        '<articulation date="0.0" absoluteVelocity="88.5" relativeVelocity="0.75"' +
          ' absoluteVelocityChange="20.5" absoluteDuration="600.0"' +
          ' absoluteDurationChange="-30.0" relativeDuration="0.66" absoluteDelay="-12.0"' +
          ' absoluteDurationMs="160.0" absoluteDurationChangeMs="-40.0"' +
          ' absoluteDelayMs="25.0" detuneCents="14.0" detuneHz="3.5" />',
      ).value,
    );
    expect(read).toMatchObject({
      absoluteVelocity: 88.5,
      relativeVelocity: 0.75,
      absoluteVelocityChange: 20.5,
      absoluteDuration: 600,
      absoluteDurationChange: -30,
      relativeDuration: 0.66,
      absoluteDelay: -12,
      absoluteDurationMs: 160,
      absoluteDurationChangeMs: -40,
      absoluteDelayMs: 25,
      detuneCents: 14,
      detuneHz: 3.5,
    });
  });

  it('leaves an absent modifier at its neutral', () => {
    const read = articulationAt(
      instructionsOf('<articulation date="0.0" relativeDuration="0.5" />').value,
    );
    expect(read).toEqual(articulation({ xmlId: null, relativeDuration: 0.5 }));
  });

  it('reads a zero modifier as 0, not as absent', () => {
    // relativeVelocity="0" is a silenced note and must not fall back to 1.0.
    const read = articulationAt(
      instructionsOf('<articulation date="0.0" relativeVelocity="0.0" relativeDuration="0.0" />')
        .value,
    );
    expect([read.relativeVelocity, read.relativeDuration]).toEqual([0, 0]);
  });

  it('reads the xml:id, and the noteid without its #', () => {
    const { articulations } = instructionsOf(
      '<articulation date="0.0" name.ref="stacc" noteid="#n1" xml:id="a1" />' +
        '<articulation date="0.0" name.ref="stacc" />',
    ).value;
    expect(articulations.map((e) => [e?.articulation.xmlId, e?.articulation.noteid])).toEqual([
      ['a1', 'n1'],
      [null, null],
    ]);
  });

  it('resolves name.ref in the style in force, and the inline modifiers apply on top', () => {
    const { value } = instructionsOf(
      '<style date="0.0" name.ref="s" />' +
        '<articulation date="0.0" name.ref="stacc" relativeDuration="0.9" absoluteVelocity="100.0" />',
      STACCATO_STYLE,
    );
    expect(at(value.articulations, 0)).toBeNull();
    const read = articulationAt(value, 1);
    expect(read.articulationDefName).toBe('stacc');
    expect(read.articulationDef).toEqual(
      def({ relativeDuration: '0.5', absoluteVelocityChange: '-5.0' }),
    );
    // 720 * 0.5 (def) * 0.9 (inline): the inline factor multiplies the def's result. The def's
    // -5 lands the velocity on 59 and the inline absolute replaces it outright.
    const { note } = articulatedBy(
      read,
      revise(at(seedPerformance(rowsOf('<note date="0" duration="720"/>')), 0))
        .set('velocity', 64)
        .done(),
    );
    expect([note.durationPerf, note.velocity]).toEqual([324, 100]);
  });

  it('reads no def for a name.ref outside any style', () => {
    const read = articulationAt(
      instructionsOf('<articulation date="0.0" name.ref="stacc" />', STACCATO_STYLE).value,
    );
    expect([read.articulationDefName, read.articulationDef]).toEqual(['stacc', null]);
  });

  it('puts in force the default each switch names, none, or an unknown one it reports', () => {
    const { value, reports } = instructionsOf(
      '<style date="0.0" name.ref="s" defaultArticulation="stacc" />' +
        '<style date="720.0" name.ref="s" />' +
        '<style date="1440.0" name.ref="s" defaultArticulation="tenuto" />',
      STACCATO_STYLE,
    );
    expect(value.defaults.value).toEqual([
      { key: 0, value: def({ relativeDuration: '0.5', absoluteVelocityChange: '-5.0' }) },
      { key: 720, value: null },
      { key: 1440, value: null },
    ]);
    expect(value.defaults.reports).toEqual([
      'attribute defaultArticulation="tenuto" in style element refers to an unknown articulationDef.',
    ]);
    expect(reports).toEqual([]);
  });

  it('puts no default in force, silently, for a switch to a style the header does not define', () => {
    const { value, reports } = instructionsOf(
      '<style date="0.0" name.ref="nowhere" defaultArticulation="stacc" />',
      STACCATO_STYLE,
    );
    expect(value.defaults.value).toEqual([]);
    expect([reports, value.defaults.reports]).toEqual([[], []]);
  });
});

describe('articulatedByDef, a row without a velocity', () => {
  it('gives no velocity to a row that has none', () => {
    const rest = at(seedPerformance(rowsOf('<rest date="0" duration="400"/>')), 0);
    const out = articulatedByDef(def({ absoluteVelocity: '70', relativeVelocity: '2' }), rest);
    expect(out.note.velocity).toBeNull();
  });
});

/**
 * `change` as a number that counts its reads and throws past `maxReads` (RULE T2). The halving
 * loop reads its change once an iteration, so a loop that spins trips this rather than hanging
 * the run, which a per-test timeout cannot interrupt: a synchronous loop never yields to the
 * timer.
 */
function watched(change: number, maxReads = 100_000): number {
  let reads = 0;
  const counting = {
    valueOf(): number {
      if (++reads > maxReads)
        throw new Error(
          `the halving did not terminate: its change was read ${String(reads)} times`,
        );
      return change;
    },
  };
  return counting as unknown as number;
}

// DELIBERATE DIVERGENCE #1 — PARITY.md, TD1. Java's halving loop never terminates; the port
// guards it on a positive duration and loops while the result is not positive. Each case runs
// under the watchdog, so undoing either half fails here rather than hangs.
describe('absoluteDurationChange, the halving TD1 guards', () => {
  const art1 = (fields: Partial<Articulation>): Articulation =>
    articulation({ xmlId: 'art1', ...fields });
  const lasting = (duration: string): PerformedNote => seeded({ date: '0', duration });

  it('shortens a positive duration and records the articulation', () => {
    const out = articulatedBy(art1({ absoluteDurationChange: watched(-70) }), lasting('200'));
    expect([out.note.durationPerf, out.note.modified]).toEqual([130, 'art1']);
  }, 5000);

  it('halves the change until the duration stays positive', () => {
    // -400 -> -200 -> -100 (duration 0, still not positive) -> -50 => 50.
    const out = articulatedBy(art1({ absoluteDurationChange: watched(-400) }), lasting('100'));
    expect([out.note.durationPerf, out.note.modified]).toEqual([50, 'art1']);
  }, 5000);

  it.each(['0', '-10'])(
    'leaves a duration of %s as it was, and records no modification',
    (duration) => {
      // A zero duration.perf is real: a reference output carries one. With the comparison
      // flipped but no guard this case spins, as the result converges to 0 and stays <= 0.
      const note = lasting(duration);
      expect(articulatedBy(art1({ absoluteDurationChange: watched(-70) }), note).note).toBe(note);
    },
    5000,
  );

  it('lengthens without halving for a positive change', () => {
    const out = articulatedBy(art1({ absoluteDurationChange: watched(50) }), lasting('200'));
    expect(out.note.durationPerf).toEqual(250);
  }, 5000);

  it('computes from the duration read before relativeDuration wrote its own', () => {
    // Computed from the original 200, not from the 100 relativeDuration wrote.
    const out = articulatedBy(
      art1({ relativeDuration: 0.5, absoluteDurationChange: watched(-70) }),
      lasting('200'),
    );
    expect(out.note.durationPerf).toEqual(130);
  }, 5000);

  it.each(['0', '-10'])(
    'leaves a duration of %s as it was under a def',
    (duration) => {
      const halving: ArticulationModifiers = {
        ...def({}),
        absoluteDurationChange: watched(-70),
      };
      expect(articulatedByDef(halving, lasting(duration)).note.durationPerf).toEqual(
        Number(duration),
      );
    },
    5000,
  );
});
