/**
 * The events the MIDI export of an MSM record emits, map by map: the notes, the program changes
 * and the part name, the global time signatures, key signatures and markers, the one tempo of a
 * plain export, and the millisecond clock, velocities, channel volumes and pedal positions of an
 * expressive one. The payloads are pinned against literals, not against a re-read, so a defect
 * shared by the writer and the reader of `src/midi/` turns these red where
 * `tests/integration/midi-byte-equivalence.test.ts` stays green.
 *
 * Most of these branches no fixture reaches: no reference document holds a marker without a
 * `message`, a `<timeSignature>` without a `numerator` or `denominator`, a part without a
 * `midi.channel`, or a note without `milliseconds.date` in a performed score.
 */
import { describe, expect, it } from 'vitest';
import { exportExpressiveMidi, exportMidi } from '../../src/msm/midi.js';
import type { MsmRecord } from '../../src/msm/record/document.js';
import { readMsm } from '../../src/msm/record/xml.js';
import { EventMaker } from '../../src/midi/EventMaker.js';
import {
  metaPayload,
  shortCommand,
  shortData1,
  shortData2,
  type MidiEvent,
  type Sequence,
} from '../../src/midi/MidiTypes.js';
import { collectInto } from '../../src/prelude/index.js';
import { okValue } from '../support/result.js';

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const PROGRAM_CHANGE = 0xc0;
const CONTROL_CHANGE = 0xb0;

/** The global maps of a new MSM, in meico's order, each empty unless `maps` fills it. */
const GLOBAL_MAPS = [
  'timeSignatureMap',
  'keySignatureMap',
  'markerMap',
  'sectionMap',
  'phraseMap',
  'sequencingMap',
  'pedalMap',
  'miscMap',
];

/** A `<note>` at `date` lasting `duration`, sounding `pitch`, with `attributes`. */
function note(date: number, duration: number, pitch: number, attributes = ''): string {
  return (
    `<note date="${String(date)}" duration="${String(duration)}" ` +
    `midi.pitch="${String(pitch)}" ${attributes}/>`
  );
}

/**
 * A part as meico's `Msm.makePart` makes it, its score holding `notes` and `maps` after the
 * score; `attributes` are the part's own, Piano on channel 0 where absent.
 */
function part(
  notes: readonly string[],
  maps = '',
  attributes = 'name="Piano" number="1" midi.channel="0" midi.port="0"',
): string {
  return (
    `<part ${attributes}><header/><dated><timeSignatureMap/><keySignatureMap/><markerMap/>` +
    '<sequencingMap/><pedalMap/><phraseMap/><miscMap><tupletSpanMap/></miscMap>' +
    `<score>${notes.join('')}</score>${maps}</dated></part>`
  );
}

/**
 * The record of an MSM as meico's `Msm.createMsm` makes it at `ppq`, with `parts`, each global
 * map named in `global` holding the entries given for it.
 */
function msm(
  parts: readonly string[],
  global: Readonly<Record<string, string>> = {},
  ppq = 720,
): MsmRecord {
  const maps = GLOBAL_MAPS.map((name) => `<${name}>${global[name] ?? ''}</${name}>`).join('');
  return okValue(
    readMsm(
      `<msm title="Test" xml:id="id" pulsesPerQuarter="${String(ppq)}">` +
        `<global><header/><dated>${maps}</dated></global>${parts.join('')}</msm>`,
    ),
  ).record;
}

/** One part playing a quarter-note middle C, with `global` and the part's `maps`. */
function oneNote(global: Readonly<Record<string, string>> = {}, maps = ''): MsmRecord {
  return msm([part([note(0, 720, 60)], maps)], global);
}

/** Every event of every track of `sequence`, in track order. */
function allEvents(sequence: Sequence): MidiEvent[] {
  return sequence
    .getTracks()
    .flatMap((track) => Array.from({ length: track.size() }, (_, i) => track.get(i)));
}

/** The channel events of `sequence` with `command`, as [tick, data1, data2]. */
function shortEvents(sequence: Sequence, command: number): [number, number, number][] {
  return allEvents(sequence).flatMap((event) => {
    const m = event.getMessage();
    return m.kind === 'short' && shortCommand(m) === command
      ? [[event.getTick(), shortData1(m), shortData2(m)] as [number, number, number]]
      : [];
  });
}

/** The meta events of `sequence` of `type`, as [tick, payload]. */
function metaEvents(sequence: Sequence, type: number): [number, number[]][] {
  return allEvents(sequence).flatMap((event) => {
    const m = event.getMessage();
    return m.kind === 'meta' && m.type === type
      ? [[event.getTick(), [...metaPayload(m)]] as [number, number[]]]
      : [];
  });
}

/** `payload` as the text a text meta event carries. */
const text = (payload: readonly number[]): string =>
  new TextDecoder().decode(Uint8Array.from(payload));

describe('exportMidi', () => {
  it('keeps the resolution of the MSM', () => {
    const sequence = exportMidi(msm([part([note(0, 480, 60)])], {}, 480)).getSequence();
    expect(sequence.getResolution()).toBe(480);
  });

  it('gives a track to each part with a channel, and none to a part without one', () => {
    const violin = part([], '', 'name="Violin" number="2" midi.channel="1" midi.port="0"');
    const ghost = part([], '', 'name="Ghost" number="3" midi.port="0"');
    const tracks = (parts: string[]) => exportMidi(msm(parts)).getSequence().getTracks().length;
    expect(tracks([part([note(0, 720, 60)]), violin])).toBe(3);
    expect(tracks([part([note(0, 720, 60)]), ghost])).toBe(2);
  });

  it('plays each note from its date for its duration, at velocity 100', () => {
    const sequence = exportMidi(msm([part([note(0, 720, 60), note(720, 360, 64)])])).getSequence();
    expect(shortEvents(sequence, NOTE_ON)).toEqual([
      [0, 60, 100],
      [720, 64, 100],
    ]);
    expect(shortEvents(sequence, NOTE_OFF).map(([tick, pitch]) => [tick, pitch])).toEqual([
      [720, 60],
      [1080, 64],
    ]);
  });

  it('changes the program by the part name unless told not to, and names the track', () => {
    const named = exportMidi(oneNote()).getSequence();
    expect(shortEvents(named, PROGRAM_CHANGE)).toEqual([
      [0, EventMaker.PC_Acoustic_Grand_Piano, 0],
    ]);
    expect(
      metaEvents(named, EventMaker.META_Track_Name).map(([, payload]) => text(payload)),
    ).toEqual(['Piano']);
    const silent = exportMidi(oneNote(), { generateProgramChanges: false }).getSequence();
    expect(shortEvents(silent, PROGRAM_CHANGE)).toEqual([]);
    expect(metaEvents(silent, EventMaker.META_Track_Name)).toHaveLength(1);
  });

  it('gives an unnamed part a piano and no track name', () => {
    const unnamed = msm([
      part([note(0, 720, 60)], '', 'number="1" midi.channel="3" midi.port="0"'),
    ]);
    const sequence = exportMidi(unnamed).getSequence();
    expect(shortEvents(sequence, PROGRAM_CHANGE)).toEqual([
      [0, EventMaker.PC_Acoustic_Grand_Piano, 0],
    ]);
    expect(metaEvents(sequence, EventMaker.META_Track_Name)).toEqual([]);
  });

  it('plays a programChangeMap, and the part name only where the map has none at date 0', () => {
    const changes = (date: number) =>
      shortEvents(
        exportMidi(
          oneNote(
            {},
            `<programChangeMap><programChange date="${String(date)}" value="42"/></programChangeMap>`,
          ),
        ).getSequence(),
        PROGRAM_CHANGE,
      ).map(([tick, program]) => [tick, program]);
    expect(changes(0)).toEqual([[0, 42]]);
    expect(changes(720)).toEqual([
      [0, EventMaker.PC_Acoustic_Grand_Piano],
      [720, 42],
    ]);
  });

  it('plays the global markers, time signatures and key signatures', () => {
    const sequence = exportMidi(
      oneNote({
        markerMap: '<marker date="720" message="Rehearsal A"/>',
        timeSignatureMap: '<timeSignature date="0" numerator="3" denominator="4"/>',
        keySignatureMap:
          '<keySignature date="0"><accidental value="1.5"/><accidental value="1.5"/></keySignature>',
      }),
    ).getSequence();
    expect(
      metaEvents(sequence, EventMaker.META_Marker).map(([tick, payload]) => [tick, text(payload)]),
    ).toEqual([[720, 'Rehearsal A']]);
    expect(
      metaEvents(sequence, EventMaker.META_Time_Signature).map(([, payload]) =>
        payload.slice(0, 2),
      ),
    ).toEqual([[3, 2]]);
    expect(metaEvents(sequence, EventMaker.META_Key_Signature).map(([, [count]]) => count)).toEqual(
      [2],
    );
  });
});

describe('the map readers’ defaults for an incomplete entry', () => {
  /** The text of the one marker `entry` exports as. */
  const markerText = (entry: string): string => {
    const markers = metaEvents(
      exportMidi(oneNote({ markerMap: entry })).getSequence(),
      EventMaker.META_Marker,
    );
    expect(markers).toHaveLength(1);
    return text(markers[0]![1]);
  };

  it('a marker with no message carries the literal "marker"', () => {
    expect(markerText('<marker date="720"/>')).toBe('marker');
  });

  it('a marker with an empty message keeps the empty string', () => {
    expect(markerText('<marker date="720" message=""/>')).toBe('');
  });

  it('a timeSignature with neither numerator nor denominator is 4/4', () => {
    const signatures = metaEvents(
      exportMidi(oneNote({ timeSignatureMap: '<timeSignature date="0"/>' })).getSequence(),
      EventMaker.META_Time_Signature,
    );
    // numerator 4, and the denominator as the exponent of two: 4 is 2
    expect(signatures.map(([, payload]) => payload.slice(0, 2))).toEqual([[4, 2]]);
  });

  /**
   * The converter writes a sharp as exactly `1.0`, so counting with `value > 1.0` / `< 1.0`
   * rather than by sign misses every sharp while still counting flats. The fork counts by sign
   * (`meico@db83c7c5`), and the reference MIDI is generated from it.
   */
  it('counts sharps and flats by sign', () => {
    const count = (values: readonly string[]): number => {
      const accidentals = values.map((value) => `<accidental value="${value}"/>`).join('');
      const keys = metaEvents(
        exportMidi(
          oneNote({ keySignatureMap: `<keySignature date="0">${accidentals}</keySignature>` }),
        ).getSequence(),
        EventMaker.META_Key_Signature,
      );
      expect(keys).toHaveLength(1);
      // one signed byte, masked to 0..255 by `createKeySignature`
      const byte = keys[0]![1][0]!;
      return byte > 127 ? byte - 256 : byte;
    };
    expect(count(['1.0', '1.0', '1.0'])).toBe(3);
    expect(count(['-1.0', '-1.0'])).toBe(-2);
    expect(count(['1.5', '1.5'])).toBe(2);
    expect(count(['0.0', '0.0'])).toBe(0);
    expect(count(['1.0', '-1.0'])).toBe(0);
  });
});

/**
 * The one tempo of a plain export (`Msm.java:928-937`). The corpus reaches only the parsed arm:
 * no fixture holds a `<timeSignature>` without an integer `denominator`, or an empty or absent
 * global `timeSignatureMap`.
 */
describe('the tempo of a plain export', () => {
  /** The payload of the one Set Tempo event `record` exports as at `bpm`. */
  const tempo = (record: MsmRecord, bpm = 120): number[] => {
    const events = metaEvents(exportMidi(record, { bpm }).getSequence(), EventMaker.META_Set_Tempo);
    expect(events).toHaveLength(1);
    return events[0]![1];
  };
  /** `microseconds per quarter` as the three bytes MIDI writes it in. */
  const mpq = (microseconds: number): number[] => [
    (microseconds >>> 16) & 0xff,
    (microseconds >>> 8) & 0xff,
    microseconds & 0xff,
  ];
  const signatures = (...entries: string[]) => oneNote({ timeSignatureMap: entries.join('') });

  it('takes its beat from the denominator of the first global timeSignature', () => {
    // a beat of 1/2, so 120 bpm counts half notes: 60000000 / (120 * 0.5 * 4)
    expect(tempo(signatures('<timeSignature date="0" numerator="3" denominator="2"/>'))).toEqual(
      mpq(250000),
    );
    expect(
      tempo(
        signatures(
          '<timeSignature date="0" numerator="6" denominator="8"/>',
          '<timeSignature date="720" numerator="4" denominator="4"/>',
        ),
      ),
    ).toEqual(mpq(1000000));
    expect(tempo(signatures(), 90)).toEqual(mpq(666667));
  });

  it('beats in quarters without a global timeSignature, or without a global <dated>', () => {
    expect(tempo(oneNote())).toEqual(mpq(500000));
    const undated = okValue(
      readMsm(
        '<msm title="Test" pulsesPerQuarter="720"><global><header/></global>' +
          `${part([note(0, 720, 60)])}</msm>`,
      ),
    ).record;
    expect(tempo(undated)).toEqual(mpq(500000));
  });

  it('beats in quarters for a timeSignature whose denominator is absent, no integer or below 1', () => {
    expect(tempo(signatures('<timeSignature date="0" numerator="4"/>'))).toEqual(mpq(500000));
    for (const denominator of ['crotchet', '', '8.5', '8abc', '0', '-8'])
      expect(
        tempo(signatures(`<timeSignature date="0" numerator="4" denominator="${denominator}"/>`)),
      ).toEqual(mpq(500000));
  });
});

describe('exportExpressiveMidi', () => {
  /** A part whose notes carry `velocities` and the millisecond dates a performance writes. */
  function performed(velocities: readonly number[], maps = ''): MsmRecord {
    const notes = velocities.map((velocity, i) =>
      note(
        i * 720,
        720,
        60 + i,
        `velocity="${String(velocity)}" milliseconds.date="${String(i * 500)}" ` +
          `milliseconds.date.end="${String(i * 500 + 500)}"`,
      ),
    );
    return msm([part(notes, maps)]);
  }
  /** The note-on velocities `record` exports as. */
  const velocities = (record: MsmRecord): number[] =>
    shortEvents(exportExpressiveMidi(record).getSequence(), NOTE_ON).map(([, , v]) => v);
  /** The controller `controller`'s changes `record` exports as, [tick, value]. */
  const controls = (record: MsmRecord, controller: number): [number, number][] =>
    shortEvents(exportExpressiveMidi(record).getSequence(), CONTROL_CHANGE)
      .filter(([, number]) => number === controller)
      .map(([tick, , value]) => [tick, value]);

  it('plays each note from its milliseconds.date to its milliseconds.date.end, at one tick a ms', () => {
    const sequence = exportExpressiveMidi(performed([100, 100])).getSequence();
    expect(shortEvents(sequence, NOTE_ON).map(([tick]) => tick)).toEqual([0, 500]);
    expect(shortEvents(sequence, NOTE_OFF).map(([tick]) => tick)).toEqual([500, 1000]);
    expect(metaEvents(sequence, EventMaker.META_Set_Tempo)).toHaveLength(1);
  });

  it('falls back to the date, and reports it, for a note without milliseconds.date', () => {
    const reports: string[] = [];
    const record = msm([part([note(480, 720, 60, 'milliseconds.date.end="1000"')])]);
    const sequence = exportExpressiveMidi(record, {
      onDiagnostic: collectInto(reports),
    }).getSequence();
    expect(shortEvents(sequence, NOTE_ON).map(([tick]) => tick)).toEqual([480]);
    expect(reports.some((r) => r.includes('Missing attribute "milliseconds.date"'))).toBe(true);
  });

  it.each([
    ['date', '<note duration="720" midi.pitch="60"/>'],
    ['date', '<note date="x" duration="720" midi.pitch="60"/>'],
    ['midi.pitch', '<note date="0" duration="720"/>'],
    ['duration', '<note date="0" midi.pitch="60" duration="x"/>'],
  ])('leaves out a note without a usable %s, reported: %s', (name, broken) => {
    for (const render of [exportMidi, exportExpressiveMidi]) {
      const reports: string[] = [];
      const record = msm([part([broken, note(480, 720, 62)])]);
      const sequence = render(record, { onDiagnostic: collectInto(reports) }).getSequence();
      expect(shortEvents(sequence, NOTE_ON).map(([tick]) => tick)).toEqual([480]);
      expect(reports.some((r) => r.startsWith(`No number in attribute "${name}"`))).toBe(true);
    }
  });

  it('ends a note without milliseconds.date.end at its onset plus its duration', () => {
    const record = msm([part([note(0, 300, 60, 'milliseconds.date="100"')])]);
    const offs = shortEvents(exportExpressiveMidi(record).getSequence(), NOTE_OFF);
    expect(offs.map(([tick]) => tick)).toEqual([400]);
  });

  it('plays the velocities of the score, 100 where a note has none', () => {
    expect(velocities(performed([64, 96]))).toEqual([64, 96]);
    const plain = msm([
      part([note(0, 720, 60, 'milliseconds.date="0" milliseconds.date.end="500"')]),
    ]);
    expect(velocities(plain)).toEqual([100]);
  });

  it('fits velocities outside the MIDI range into it, and leaves one inside it alone', () => {
    const [low, high] = velocities(performed([50, 200])).slice(0, 2);
    expect(low).toBe(50);
    expect(high).toBeLessThanOrEqual(127);
    const below = velocities(performed([50, -20, 200]));
    expect(below[1]).toBeGreaterThanOrEqual(0);
    // outliers on both sides push the two thresholds past each other, and they are averaged
    // into one (`Msm.java:882-885`)
    for (const velocity of velocities(performed([50, -10000, 10000]))) {
      expect(velocity).toBeGreaterThanOrEqual(0);
      expect(velocity).toBeLessThanOrEqual(127);
    }
    expect(velocities(performed([50, 120]))).toEqual([50, 120]);
  });

  it('opens with a channel volume of 100 without a channelVolumeMap, and plays one', () => {
    expect(controls(performed([100]), EventMaker.CC_Channel_Volume)).toEqual([[0, 100]]);
    const volume = (ms: number, value: number) =>
      `<volume date="${String(ms)}" milliseconds.date="${String(ms)}" value="${String(value)}"/>`;
    const map = `<channelVolumeMap>${volume(0, 80)}${volume(500, 110)}</channelVolumeMap>`;
    expect(controls(performed([100, 100], map), EventMaker.CC_Channel_Volume)).toEqual([
      [0, 80],
      [500, 110],
    ]);
  });

  it('plays a positionMap as damper and soft pedal', () => {
    const position = (controller: string, value: number) =>
      `<position date="0" milliseconds.date="0" value="${String(value)}" controller="${controller}"/>`;
    const record = performed(
      [100],
      `<positionMap>${position('sustain', 127)}${position('soft', 64)}${position('other', 5)}</positionMap>`,
    );
    expect(controls(record, EventMaker.CC_Damper_Pedal)).toEqual([[0, 127]]);
    expect(controls(record, EventMaker.CC_Soft_Pedal)).toEqual([[0, 64]]);
    expect(controls(record, 0)).toEqual([[0, 5]]);
  });
});
