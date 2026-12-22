import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import { entryRow } from '../../support/msmMaps.js';
import { performedText } from '../../support/perform.js';
import {
  revise,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import { ornamentNotes } from '../../../src/mpm/render/ornamentation.js';

/** A seeded row of one entry named `name`, dated 360 and carrying `attributes`, velocity 60. */
function seeded(attributes: Record<string, string>, name = 'note'): PerformedNote {
  const row = at(seedPerformance([entryRow(attributes, name, 360)]), 0);
  return revise(row).set('velocity', 60).done();
}

function ornamented(attributes: Record<string, string>): PerformedNote {
  return at(ornamentNotes([seeded(attributes)]), 0);
}

describe('ornamentNotes', () => {
  it('leaves a note without markers, and an entry that is not a note, as they were', () => {
    const rows = [seeded({ duration: '360' }), seeded({ 'ornament.date.offset': '5' }, 'rest')];
    expect(ornamentNotes(rows)).toEqual(rows);
  });

  it('adds the ornament dynamics to the velocity', () => {
    const row = ornamented({ 'ornament.dynamics': '-7.5' });
    expect(row.velocity).toEqual(52.5);
  });

  it('sets an absolute duration, and the end from the shifted onset', () => {
    const row = ornamented({
      duration: '360.0',
      'ornament.date.offset': '-20',
      'ornament.duration': '100.0',
    });
    expect(row.datePerf).toEqual(340);
    expect(row.durationPerf).toEqual(100);
    expect(row.dateEndPerf).toEqual(440);
  });

  it('gives a note that has neither an absolute duration and the end it makes', () => {
    const row = ornamented({ 'ornament.date.offset': '10', 'ornament.duration': '100.0' });
    expect(row.datePerf).toEqual(370);
    expect(row.durationPerf).toEqual(100);
    expect(row.dateEndPerf).toEqual(470);
  });

  it('shifts the end with an onset the offset would carry to or past it', () => {
    // dated 360: a carried end at 400 and an offset of 50, and a duration of 30 and one of 40
    const carried = ornamented({ 'date.end': '400', 'ornament.date.offset': '50' });
    expect(carried.datePerf).toEqual(410);
    expect(carried.dateEndPerf).toEqual(450);
    const short = ornamented({ duration: '30', 'ornament.date.offset': '50' });
    expect(short.datePerf).toEqual(410);
    expect(short.durationPerf).toEqual(30);
    const reached = ornamented({ duration: '40', 'ornament.date.offset': '40' });
    expect(reached.durationPerf).toEqual(40);
    const kept = ornamented({ duration: '41', 'ornament.date.offset': '40' });
    expect(kept.durationPerf).toEqual(1);
  });

  it('shifts the end with the onset under a note-off shift, else shortens the duration', () => {
    const shifted = ornamented({
      'date.end': '720',
      'ornament.date.offset': '30',
      'ornament.noteoff.shift': 'true',
    });
    expect(shifted.dateEndPerf).toEqual(750);
    const absorbed = ornamented({ duration: '360', 'ornament.date.offset': '30' });
    expect(absorbed.datePerf).toEqual(390);
    expect(absorbed.durationPerf).toEqual(330);
    expect(absorbed.dateEndPerf).toBe(null);
  });

  it('leaves a note without a velocity without one', () => {
    const row = at(seedPerformance([entryRow({ 'ornament.dynamics': '5' }, 'note', 360)]), 0);
    expect(at(ornamentNotes([row]), 0).velocity).toBe(null);
  });

  it('keeps the duration under a note-off shift, and an end the note lacks absent', () => {
    const shifted = ornamented({
      duration: '360',
      'ornament.date.offset': '30',
      'ornament.noteoff.shift': 'true',
    });
    expect([shifted.datePerf, shifted.durationPerf, shifted.dateEndPerf]).toEqual([390, 360, null]);
  });

  it('writes nothing to the rows it was given', () => {
    const row = seeded({ 'ornament.dynamics': '5', 'ornament.date.offset': '10' });
    const before = { ...row };
    ornamentNotes([row]);
    expect(row).toEqual(before);
  });
});

/**
 * The ornament markers of a whole render, by value: an absolute duration on a note without one, a
 * note-off shift that moves the end with the onset, a shift the duration absorbs, and a rest left
 * as it was.
 */
describe('the part render folds the ornament markers into its table', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="x" date="0.0" midi.pitch="60.0" ornament.date.offset="10" ornament.duration="100.0"/>' +
    '<note xml:id="y" date="360.0" date.end="720.0" midi.pitch="62.0" ornament.dynamics="5" ' +
    'ornament.date.offset="-20" ornament.noteoff.shift="true"/>' +
    '<note xml:id="z" date="720.0" duration="360.0" midi.pitch="64.0" ornament.date.offset="30"/>' +
    '<rest xml:id="r" date="1080.0" duration="360.0" ornament.date.offset="30"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><dated><ornamentationMap/></dated></global></performance></mpm>';

  it('performs each marker on the note that carries it', () => {
    const xml = performedText(MSM, MPM);
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="x" date="0.0" midi.pitch="60.0" ornament.date.offset="10" ornament.duration="100.0" date.perf="10" modified="" velocity="100.0" duration.perf="100.0" date.end.perf="110" milliseconds.date="10" milliseconds.date.end="110" />',
        '<note xml:id="y" date="360.0" date.end="720.0" midi.pitch="62.0" ornament.dynamics="5" ornament.date.offset="-20" ornament.noteoff.shift="true" date.perf="340" date.end.perf="700" modified="" velocity="105" milliseconds.date="340" milliseconds.date.end="700" />',
        '<note xml:id="z" date="720.0" duration="360.0" midi.pitch="64.0" ornament.date.offset="30" date.perf="750" duration.perf="330" modified="" velocity="100.0" milliseconds.date="750" date.end.perf="1080" milliseconds.date.end="1080" />',
        '<rest xml:id="r" date="1080.0" duration="360.0" ornament.date.offset="30" date.perf="1080.0" duration.perf="360.0" modified="" milliseconds.date="1080.0" date.end.perf="1440" milliseconds.date.end="1440" />',
      ]),
    ).toBeNull();
  });
});

/**
 * A part's own ornaments: the first pass writes its markers and generated notes onto the tree
 * mid-render, and the table folds in what it wrote. The gate does not reach a part ornamentation
 * map with a header, so these values, the reference's, pin the table's re-read after that pass
 * (RULE T4).
 */
describe("the part render folds in what its own ornaments' first pass wrote", () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="0.0" duration="720.0" midi.pitch="64.0"/>' +
    '<note xml:id="g" date="1440.0" duration="720.0" midi.pitch="67.0"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><dated/></global><part name="P" number="1" midi.channel="0" midi.port="0">' +
    '<header><styles><ornamentationStyles><styleDef name="os">' +
    '<ornamentDef name="arp"><dynamicsGradient transition.from="-1.0" transition.to="1.0"/>' +
    '<temporalSpread frame.start="-22.0" frameLength="44.0" noteoff.shift="monophonic"/></ornamentDef>' +
    '<ornamentDef name="grace"><temporalSpread frame.offset="-360.0ticks" frameLength="360.0ticks" ' +
    'noteoff.shift="monophonic"/></ornamentDef>' +
    '</styleDef></ornamentationStyles></styles></header><dated><ornamentationMap>' +
    '<style date="0.0" name.ref="os"/>' +
    '<ornament date="0.0" name.ref="arp" scale="4" xml:id="o1"/>' +
    '<ornament date="1440.0" name.ref="grace" noteid="#g" note.order="#gr #g" xml:id="o2">' +
    '<note xml:id="gr" midi.pitch="74.0"/></ornament>' +
    '</ornamentationMap></dated></part></performance></mpm>';

  it('performs the markers and the generated notes', () => {
    const xml = performedText(MSM, MPM);
    const notes = performedEntries(xml).map((n) => n.replace(/meico_[0-9a-f-]+/, 'ID'));
    expect(
      firstEntryDifference(notes, [
        '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0" date.perf="-22" duration.perf="44" modified="" velocity="96" ornament.dynamics="-4" ornament.date.offset="-22" ornament.duration="44" date.end.perf="22" milliseconds.date="-22" milliseconds.date.end="22" />',
        '<note xml:id="b" date="0.0" duration="720.0" midi.pitch="64.0" date.perf="22" duration.perf="698" modified="" velocity="104" ornament.dynamics="4" ornament.date.offset="22" milliseconds.date="22" date.end.perf="720" milliseconds.date.end="720" />',
        '<note modified="" velocity="100.0" xml:id="ID" date="1080" midi.pitch="74" duration="360" date.perf="1080" duration.perf="360" date.end.perf="1440" ornament.generated="true" ornament.ref="o2" ornament.source="gr" ornament.slot="0" ornament.anchor="g" ornament.anchor.date="1440" milliseconds.date="1080" milliseconds.date.end="1440" />',
        '<note modified="" velocity="100.0" xml:id="g" date="1440" midi.pitch="67" duration="720" date.perf="1440" duration.perf="720" date.end.perf="2160" ornament.generated="true" ornament.ref="o2" ornament.source="g" ornament.slot="1" ornament.anchor="g" ornament.anchor.date="1440" milliseconds.date="1440" milliseconds.date.end="2160" />',
      ]),
    ).toBeNull();
  });
});
