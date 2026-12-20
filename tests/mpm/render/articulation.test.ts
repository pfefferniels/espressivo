import { describe, it, expect } from 'vitest';
import { okValue } from '../../support/result.js';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import { GenericMap } from '../../../src/mpm/elements/maps/GenericMap.js';
import { ArticulationDef } from '../../../src/mpm/elements/styles/defs/ArticulationDef.js';
import { type Articulation } from '../../../src/mpm/elements/maps/data/articulation.js';
import {
  NEUTRAL_ARTICULATION_MODIFIERS,
  type ArticulationModifiers,
} from '../../../src/mpm/record/definitions.js';
import { Mpm } from '../../../src/mpm/Mpm.js';
import { Msm } from '../../../src/msm/Msm.js';
import { firstXmlDifference } from '../../support/xmlByValue.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import {
  readPerformedNotes,
  revise,
  seedPerformance,
  writePerformedNotes,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import {
  articulate,
  articulatedBy,
  articulatedByDef,
} from '../../../src/mpm/render/articulation.js';

/** A seeded row of one `<note>` carrying `attributes`, with a velocity a pass gave. */
function seeded(attributes: Record<string, string>): PerformedNote {
  const e = new Element('note');
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  const map = okValue(GenericMap.createGenericMap('score'));
  map.addElement(e);
  return revise(at(seedPerformance(readPerformedNotes(map)), 0))
    .set('velocity', 60)
    .done();
}

function def(attributes: Record<string, string>): ArticulationModifiers {
  const e = new Element('articulationDef');
  e.addAttribute(new Attribute('name', 'd'));
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  return okValue(ArticulationDef.createArticulationDef(e)).modifiers();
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

/** The XML `note` writes back as. */
function written(note: PerformedNote): string {
  writePerformedNotes([note]);
  return note.element.toXML();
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

  it('shortens no duration that is not positive, and records no modification for it', () => {
    const zero = seeded({ date: '0', duration: '0' });
    const out = articulatedBy(articulation({ absoluteDurationChange: -5 }), zero);
    expect(out.note).toBe(zero);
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
      [at(rows, 1).element, [articulation({ absoluteDelay: 1 }), articulation({ xmlId: 'b' })]],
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
    const performance = at(new Mpm(MPM).getAllPerformances(), 0, 'performance');
    const xml = performance.perform(new Msm(MSM)).getRootElement().toXML();
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="a" date="0.0" duration="360.0" midi.pitch="60.0" date.perf="0.0" duration.perf="180" modified="" velocity="100.0" detuneCents="-5" milliseconds.date="4" date.end.perf="180" milliseconds.date.end="180" />',
        '<note xml:id="b" date="360.0" duration="360.0" midi.pitch="62.0" date.perf="372" duration.perf="180" modified="ar2 ar3" velocity="90" detuneHz="1.5" detuneCents="-5" milliseconds.date="376" date.end.perf="552" milliseconds.date.end="526" />',
        '<rest xml:id="r" date="720.0" duration="360.0" date.perf="720.0" duration.perf="360.0" modified="" milliseconds.date="720" date.end.perf="1080" milliseconds.date.end="1080" />',
      ]),
    ).toBeNull();
  });
});
