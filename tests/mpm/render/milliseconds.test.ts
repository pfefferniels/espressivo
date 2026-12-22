import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { firstEntryDifference, performedEntries } from '../../support/performedEntries.js';
import { type PerformedNote } from '../../../src/mpm/render/performedNotes.js';
import { entryRow } from '../../support/msmMaps.js';
import { performedText } from '../../support/perform.js';
import { articulatedInMilliseconds } from '../../../src/mpm/render/articulation.js';
import { ornamentMilliseconds } from '../../../src/mpm/render/ornamentation.js';

/** A row of one entry named `name`, dated 0 and carrying `attributes` as read. */
function row(attributes: Record<string, string>, name = 'note'): PerformedNote {
  return entryRow(attributes, name);
}

describe('articulatedInMilliseconds', () => {
  it('leaves a row without a millisecond onset as it was, modifiers included', () => {
    const note = row({ 'articulation.absoluteDelayMs': '30' });
    expect(articulatedInMilliseconds(note)).toEqual(note);
  });

  it('delays the onset, sets the end from it, shifts the end, and removes each modifier', () => {
    const out = articulatedInMilliseconds(
      row({
        'milliseconds.date': '100.0',
        'milliseconds.date.end': '400.0',
        'articulation.absoluteDelayMs': '30',
        'articulation.absoluteDurationMs': '200',
        'articulation.absoluteDurationChangeMs': '-20',
      }),
    );
    expect(out.millisecondsDate).toEqual(130);
    expect(out.millisecondsDateEnd).toEqual(310);
    expect(out.articulationAbsoluteDelayMs).toBe(null);
    expect(out.articulationAbsoluteDurationMs).toBe(null);
    expect(out.articulationAbsoluteDurationChangeMs).toBe(null);
  });

  it('drops a change that would not leave the end after the onset, removing its modifiers', () => {
    const out = articulatedInMilliseconds(
      row({
        'milliseconds.date': '100.0',
        'milliseconds.date.end': '400.0',
        'articulation.absoluteDurationMs': '0',
      }),
    );
    expect(out.millisecondsDate).toEqual(100);
    expect(out.millisecondsDateEnd).toEqual(400);
    expect(out.articulationAbsoluteDurationMs).toBe(null);
  });

  it('spells the dates it keeps as String does, changed or not', () => {
    const out = articulatedInMilliseconds(row({ 'milliseconds.date': '100.0' }));
    expect(out.millisecondsDate).toEqual(100);
    expect(out.millisecondsDateEnd).toBe(null);
  });
});

describe('ornamentMilliseconds', () => {
  const ornamented = (attributes: Record<string, string>): PerformedNote =>
    at(ornamentMilliseconds([row(attributes)]), 0);

  it('leaves an entry that is not a note, and a note without a millisecond onset, as they were', () => {
    const rows = [
      row({ 'milliseconds.date': '100', 'ornament.milliseconds.date.offset': '5' }, 'rest'),
      row({ 'ornament.milliseconds.date.offset': '5' }),
    ];
    expect(ornamentMilliseconds(rows)).toEqual(rows);
  });

  it('sets the end from the original onset, the offset and the duration', () => {
    const out = ornamented({
      'milliseconds.date': '100',
      'ornament.milliseconds.date.offset': '40',
      'ornament.milliseconds.duration': '80',
    });
    expect(out.millisecondsDate).toEqual(140);
    expect(out.millisecondsDateEnd).toEqual(220);
  });

  it('shifts the end with an onset the offset would carry to or past it, else keeps it', () => {
    const shiftedBy = (offset: string): PerformedNote =>
      ornamented({
        'milliseconds.date': '100',
        'milliseconds.date.end': '150',
        'ornament.milliseconds.date.offset': offset,
      });
    expect(shiftedBy('49').millisecondsDateEnd).toEqual(150);
    expect(shiftedBy('50').millisecondsDateEnd).toEqual(200);
    expect(shiftedBy('80').millisecondsDate).toEqual(180);
    expect(shiftedBy('80').millisecondsDateEnd).toEqual(230);
  });

  it('places the onset from the end, and shifts the end by what that moved under a note-off shift', () => {
    const out = ornamented({
      'milliseconds.date': '1000',
      'milliseconds.date.end': '2000',
      'ornament.milliseconds.fromend.offset': '-90',
      'ornament.noteoff.shift': 'true',
    });
    expect(out.millisecondsDate).toEqual(1910);
    expect(out.millisecondsDateEnd).toEqual(2910);
  });

  // The v3 "at end" frame (D5 amendment): an offset from the note's millisecond end.
  it.each([
    // 2000 - 90 = 1910; with no duration and no note-off shift the end stays put
    [{}, [1910, 2000]],
    // the effective shift 1910 - 1000 = 910 moves the end 2000 to 2910
    [{ 'ornament.noteoff.shift': 'true' }, [1910, 2910]],
    // 1910 + 40 = 1950
    [{ 'ornament.milliseconds.duration': '40' }, [1910, 1950]],
  ])('places the onset from the end, with %o', (attributes, [date, end]) => {
    const out = ornamented({
      'milliseconds.date': '1000',
      'milliseconds.date.end': '2000',
      'ornament.milliseconds.fromend.offset': '-90',
      ...attributes,
    });
    expect([out.millisecondsDate, out.millisecondsDateEnd]).toEqual([date, end]);
  });

  it('leaves a note with an offset from its end but no end as it was', () => {
    const out = ornamented({
      'milliseconds.date': '1000',
      'ornament.milliseconds.fromend.offset': '-90',
    });
    expect(out.millisecondsDate).toEqual(1000);
  });

  it('leaves the end to absorb the shift without a note-off shift', () => {
    const out = ornamented({
      'milliseconds.date': '100',
      'milliseconds.date.end': '400.0',
      'ornament.milliseconds.date.offset': '40',
    });
    expect(out.millisecondsDate).toEqual(140);
    expect(out.millisecondsDateEnd).toEqual(400);
  });
});

/**
 * The deferred millisecond halves of a whole render, by value: articulation shifts an onset and
 * an end, drops a change that would leave a note no duration, and an ornament's millisecond
 * duration gives an end to a note that had none.
 */
describe('the part render folds in the deferred halves', () => {
  const MSM =
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>' +
    '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0"/>' +
    '<note xml:id="b" date="720.0" duration="720.0" midi.pitch="62.0"/>' +
    '<note xml:id="c" date="1440.0" duration="720.0" midi.pitch="64.0" ' +
    'ornament.milliseconds.date.offset="40" ornament.milliseconds.duration="80"/>' +
    '<note xml:id="d" date="2160.0" midi.pitch="65.0" ornament.milliseconds.duration="80"/>' +
    '</score></dated></part></msm>';
  const MPM =
    '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
    '<global><header><styles><articulationStyles><styleDef name="as">' +
    '<articulationDef name="late" absoluteDelayMs="30" absoluteDurationChangeMs="-20"/>' +
    '<articulationDef name="inverted" absoluteDurationMs="-10"/>' +
    '</styleDef></articulationStyles></styles></header><dated><articulationMap>' +
    '<style date="0.0" name.ref="as"/>' +
    '<articulation date="0.0" name.ref="late" noteid="#a"/>' +
    '<articulation date="720.0" name.ref="inverted" noteid="#b"/>' +
    '</articulationMap><ornamentationMap/></dated></global></performance></mpm>';

  it('keeps what it applies, drops what it cannot, and makes a missing end', () => {
    const xml = performedText(MSM, MPM);
    expect(
      firstEntryDifference(performedEntries(xml), [
        '<note xml:id="a" date="0.0" duration="720.0" midi.pitch="60.0" date.perf="0.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="30" date.end.perf="720" milliseconds.date.end="700" />',
        '<note xml:id="b" date="720.0" duration="720.0" midi.pitch="62.0" date.perf="720.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="720.0" date.end.perf="1440" milliseconds.date.end="1440" />',
        '<note xml:id="c" date="1440.0" duration="720.0" midi.pitch="64.0" ornament.milliseconds.date.offset="40" ornament.milliseconds.duration="80" date.perf="1440.0" duration.perf="720.0" modified="" velocity="100.0" milliseconds.date="1480" date.end.perf="2160" milliseconds.date.end="1560" />',
        '<note xml:id="d" date="2160.0" midi.pitch="65.0" ornament.milliseconds.duration="80" date.perf="2160.0" modified="" velocity="100.0" milliseconds.date="2160" milliseconds.date.end="2240" />',
      ]),
    ).toBeNull();
  });
});
