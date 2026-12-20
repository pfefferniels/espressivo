/**
 * The MIDI export over the MSM record: `exportMidi`, `exportExpressiveMidi` and
 * `fitVelocities`, from their contracts, and the readings PARITY.md §13 records.
 */
import { describe, expect, it } from 'vitest';
import {
  exportExpressiveMidi,
  exportMidi,
  fitVelocities,
  velocityCompression,
} from '../../src/msm/midi.js';
import type { MsmEntryRecord, MsmRecord } from '../../src/msm/record/document.js';
import { entryText, readMsm } from '../../src/msm/record/xml.js';
import { shortCommand, shortData1, shortData2, type Sequence } from '../../src/midi/MidiTypes.js';
import { collectInto, elementAt } from '../../src/prelude/index.js';
import { okValue } from '../support/result.js';

const NOTE_ON = 0x90;

/** The record of `text`. */
function record(text: string): MsmRecord {
  return okValue(readMsm(text)).record;
}

/** An MSM with one part on channel 0 whose score holds `notes`, after the part's `maps`. */
function msmWith(
  notes: string,
  part = 'name="p" number="1" midi.channel="0" midi.port="0"',
  maps = '',
): string {
  return (
    '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
    `<part ${part}><dated>${maps}<score>${notes}</score></dated></part></msm>`
  );
}

/** A performed note at `ms` milliseconds with `attributes`. */
function performedNote(ms: number, attributes = ''): string {
  return (
    `<note date="${String(ms)}" duration="720" midi.pitch="60" milliseconds.date="${String(ms)}" ` +
    `milliseconds.date.end="${String(ms + 500)}" ${attributes}/>`
  );
}

/** The velocities of the note-ons of `sequence`, in track order. */
function noteOnVelocities(sequence: Sequence): number[] {
  return sequence
    .getTracks()
    .flatMap((track) =>
      Array.from({ length: track.size() }, (_, i) => track.get(i).getMessage()).flatMap((m) =>
        m.kind === 'short' && shortCommand(m) === NOTE_ON ? [shortData2(m)] : [],
      ),
    );
}

const CONTROL_CHANGE = 0xb0;
const PROGRAM_CHANGE = 0xc0;
const CHANNEL_VOLUME = 7;

/** The ticks of the note-ons of `sequence`, in track order. */
function noteOnTicks(sequence: Sequence): number[] {
  return sequence.getTracks().flatMap((track) =>
    Array.from({ length: track.size() }, (_, i) => track.get(i)).flatMap((event) => {
      const m = event.getMessage();
      return m.kind === 'short' && shortCommand(m) === NOTE_ON ? [event.getTick()] : [];
    }),
  );
}

/** The programs `sequence` changes to, in track order. */
function programs(sequence: Sequence): number[] {
  return sequence
    .getTracks()
    .flatMap((track) =>
      Array.from({ length: track.size() }, (_, i) => track.get(i).getMessage()).flatMap((m) =>
        m.kind === 'short' && shortCommand(m) === PROGRAM_CHANGE ? [shortData1(m)] : [],
      ),
    );
}

/** The channel volume changes of `sequence` as [tick, value], in track order. */
function channelVolumes(sequence: Sequence): [number, number][] {
  return sequence.getTracks().flatMap((track) =>
    Array.from({ length: track.size() }, (_, i) => track.get(i)).flatMap((event) => {
      const m = event.getMessage();
      return m.kind === 'short' &&
        shortCommand(m) === CONTROL_CHANGE &&
        shortData1(m) === CHANNEL_VOLUME
        ? [[event.getTick(), shortData2(m)] as [number, number]]
        : [];
    }),
  );
}

/** The score notes of the first part of `msm`. */
function notesOf(msm: MsmRecord): readonly MsmEntryRecord[] {
  return elementAt(msm.parts, 0, 'the part').dated!.maps[0]!.entries;
}

describe('exportMidi and exportExpressiveMidi', () => {
  it('leave the record they export as it was', () => {
    const msm = record(msmWith(performedNote(0, 'velocity="300"') + performedNote(500)));
    const before = structuredClone(msm);
    exportMidi(msm);
    exportExpressiveMidi(msm);
    expect(msm).toEqual(before);
  });

  it('give a global track and one track per part with a channel', () => {
    const msm = record(msmWith(performedNote(0)));
    expect(exportMidi(msm).getSequence().getTracks()).toHaveLength(2);
    expect(exportExpressiveMidi(msm).getSequence().getTracks()).toHaveLength(2);
  });

  it('refuse a document with no global environment', () => {
    const msm = record('<msm pulsesPerQuarter="720"><part midi.channel="0"/></msm>');
    expect(() => exportMidi(msm)).toThrow(/no child element 'global' found/);
  });

  it('drop a channel volume within 10 ms of the next one played, unless it is mandatory', () => {
    const volume = (ms: number, value: number, more = ''): string =>
      `<volume date="${String(ms)}" milliseconds.date="${String(ms)}" value="${String(value)}" ${more}/>`;
    const volumes = [
      volume(0, 40),
      volume(8, 50, 'mandatory="true"'),
      volume(18, 60),
      volume(19, 65),
      volume(29, 70),
    ];
    const map = `<channelVolumeMap>${volumes.join('')}</channelVolumeMap>`;
    const msm = record(
      '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
        `<part name="p" number="1" midi.channel="0" midi.port="0"><dated>${map}` +
        `<score>${performedNote(0)}</score></dated></part></msm>`,
    );
    // 19 is 10 ms before 29 and dropped, 18 is 11 ms before and played; 8 is within 10 ms of 18
    // and mandatory; 0 is within 10 ms of 8, so the stream opens with the default 100
    expect(channelVolumes(exportExpressiveMidi(msm).getSequence())).toEqual([
      [0, 100],
      [8, 50],
      [18, 60],
      [29, 70],
    ]);
  });

  it('name the MIDI as the options say', () => {
    const msm = record(msmWith(performedNote(0)));
    expect(exportMidi(msm, { name: 'x.mid' }).getFile()).toBe('x.mid');
    expect(exportMidi(msm).getFile()).toBeNull();
  });
});

describe('fitVelocities', () => {
  it('is the record itself where every velocity is in range', () => {
    const msm = record(
      msmWith(performedNote(0, 'velocity="10"') + performedNote(500, 'velocity="120"')),
    );
    expect(fitVelocities(msm, 0, 127)).toBe(msm);
  });

  it('pulls a velocity above the range into it, and leaves the record it read', () => {
    const msm = record(
      msmWith(performedNote(0, 'velocity="50"') + performedNote(500, 'velocity="300"')),
    );
    const fitted = fitVelocities(msm, 0, 127);
    const velocity = notesOf(fitted)[1]!.velocity as number;
    expect(velocity).toBeGreaterThan(50);
    expect(velocity).toBeLessThanOrEqual(127);
    expect(notesOf(msm)[1]!.velocity).toBe(300);
  });

  it('leaves a lone velocity above the range, as meico scans for the highest', () => {
    const msm = record(msmWith(performedNote(0, 'velocity="300"')));
    expect(fitVelocities(msm, 0, 127)).toBe(msm);
    expect(velocityCompression([300], 0, 127)).toBeNull();
  });

  it('is what the expressive export plays', () => {
    const msm = record(
      msmWith(performedNote(0, 'velocity="50"') + performedNote(500, 'velocity="300"')),
    );
    const fitted = notesOf(fitVelocities(msm, 0, 127)).map((note) =>
      Math.round(note.velocity as number),
    );
    expect(noteOnVelocities(exportExpressiveMidi(msm).getSequence())).toEqual(fitted);
  });
});

describe('the readings PARITY.md §13 records', () => {
  it('reads an attribute meico reads with the one-argument getAttribute in no namespace only', () => {
    const foreign = record(
      msmWith(performedNote(0), 'xmlns:x="urn:x" name="p" number="1" x:midi.channel="0"'),
    );
    expect(exportMidi(foreign).getSequence().getTracks()).toHaveLength(1);
    const xmlName = record(
      msmWith(performedNote(0), 'xml:name="Violin" number="1" midi.channel="0"'),
    );
    expect(programs(exportMidi(xmlName).getSequence())).toEqual([0]);
  });

  it("reads @velocity and a volume's @value by meico's three lookups, in XML's namespace too", () => {
    const msm = record(
      msmWith(
        performedNote(0, 'xml:velocity="50"'),
        undefined,
        '<channelVolumeMap><volume date="0" milliseconds.date="0" xml:value="50"/></channelVolumeMap>',
      ),
    );
    expect(noteOnVelocities(exportExpressiveMidi(msm).getSequence())).toEqual([50]);
    expect(channelVolumes(exportExpressiveMidi(msm).getSequence())).toEqual([[0, 50]]);
  });

  it("reads @date in no namespace only, as meico's other readers of it do", () => {
    const msm = record(msmWith('<note xml:date="5" duration="720" midi.pitch="60"/>'));
    expect(noteOnTicks(exportMidi(msm).getSequence())).toEqual([NaN]);
  });

  it('quotes an entry in a diagnostic as the record holds it', () => {
    const msm = record(
      msmWith('<note pitchname="c" date="480" duration="720" midi.pitch="60"><lyrics/></note>'),
    );
    const reports: string[] = [];
    exportExpressiveMidi(msm, { onDiagnostic: collectInto(reports) });
    const quoted = entryText(notesOf(msm)[0]!);
    expect(quoted).toBe('<note date="480" duration="720" midi.pitch="60" />');
    expect(reports).toContain(
      `Missing attribute "milliseconds.date" in element ${quoted}. Using attribute "date" instead.`,
    );
  });
});
