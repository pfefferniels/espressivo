/**
 * The MIDI export of an MSM record: {@link exportMidi} renders the score as written, in symbolic
 * ticks with one tempo event and a velocity of 100; {@link exportExpressiveMidi} renders a
 * performed score, every date a millisecond, each note at its velocity.
 *
 * Track 0 is the global track and carries the tempo, then the global marker, time signature and
 * key signature maps. Each part with a `@midi.channel` then gets its own track, in document
 * order, so part order is part of the MIDI bytes. Within a part the events are created in this
 * order, and several depend on it: the port and channel-prefix meta events at date 0, before
 * anything channel-bound; the program change map, whose entry at date 0 suppresses the program
 * change guessed from the part's name; the part's key signature, time signature and marker maps;
 * the volume and position maps, so their opening control changes precede the first note-on at
 * the same date; the score.
 *
 * Each attribute is read as meico reads it, by `parseFloat` or `parseInt` of its text and with
 * meico's defaults, from the field the record holds for it.
 */
import { Midi } from '../midi/Midi.js';
import { Sequence, type Track } from '../midi/MidiTypes.js';
import * as EventMaker from '../midi/EventMaker.js';
import { MissingNodeError } from '../xml/errors.js';
import { discard, type Report } from '../prelude/index.js';
import type { Field } from '../fields/fields.js';
import { javaInteger, parsedInteger, parsedNumber } from '../fields/read.js';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmMapRecord,
  MsmPartRecord,
  MsmRecord,
} from './record/document.js';
import { entryText } from './record/xml.js';

/** The options both exports take. */
export interface MidiExportOptions {
  /** The name of the MIDI file made; none where absent. */
  readonly name?: string;
  /**
   * Whether a part's name gives it a program change, where its program change map has none at
   * date 0. True where absent.
   */
  readonly generateProgramChanges?: boolean;
}

/**
 * Of a cluster of channel volume entries closer than this many milliseconds, only the last is
 * exported, unless an earlier one is `@mandatory`.
 */
const CONTROL_CHANGE_DENSITY = 10;

/** `field` under `parseFloat`, NaN where absent, as meico reads an attribute it requires. */
function numberOf(field: Field<number>): number {
  return parsedNumber(field) ?? NaN;
}

/** `field` under `parseInt`, NaN where absent. */
function integerOf(field: Field<number>): number {
  return parsedInteger(field) ?? NaN;
}

/** The first map of `dated` named `localName`; null where `dated` is null or has none. */
function mapOf(dated: MsmDatedRecord | null, localName: string): MsmMapRecord | null {
  return dated?.maps.find((map) => map.localName === localName) ?? null;
}

/** The entries of `map` named `localName`, in document order; none where `map` is null. */
function entriesOf(map: MsmMapRecord | null, localName: string): readonly MsmEntryRecord[] {
  return map === null ? [] : map.entries.filter((entry) => entry.localName === localName);
}

/** How an export reads an entry's date. */
interface Clock {
  readonly expressive: boolean;
  readonly report: Report;
}

/**
 * The date an entry is exported at: its `@milliseconds.date` rounded where `clock` is
 * expressive, else its `@date` rounded. An expressive export falls back to `@date`, and reports
 * that it does, for an entry without `@milliseconds.date`.
 *
 * @throws {MissingNodeError} where an expressive export finds neither attribute
 */
function dateOf(entry: MsmEntryRecord, clock: Clock): number {
  if (!clock.expressive || entry.millisecondsDate !== null)
    return Math.round(numberOf(clock.expressive ? entry.millisecondsDate : entry.date));
  clock.report(
    `Missing attribute "milliseconds.date" in element ${entryText(entry)}. Using attribute "date" instead.`,
  );
  if (entry.date === null)
    throw new MissingNodeError(
      `element ${entryText(entry)} has neither a "milliseconds.date" nor a "date" attribute`,
    );
  return Math.round(numberOf(entry.date));
}

/**
 * Adds the single tempo event of a plain export, at date 0. A beat is one unit of the first
 * global time signature's denominator, and a quarter where there is no such time signature or
 * its denominator is no Java `int`, as in meico.
 */
function initialTempo(msm: MsmRecord, bpm: number, track: Track): void {
  const timeSignature = entriesOf(
    mapOf(msm.global?.dated ?? null, 'timeSignatureMap'),
    'timeSignature',
  )[0];
  const denominator = timeSignature === undefined ? null : javaInteger(timeSignature.denominator);
  const beatLength = denominator === null ? 0.25 : 1.0 / denominator;
  track.add(EventMaker.createTempo(0, bpm, beatLength));
}

/** The program change map's events; whether one is at date 0. */
function programChanges(
  dated: MsmDatedRecord | null,
  track: Track,
  channel: number,
  clock: Clock,
): boolean {
  let initial = false;
  for (const entry of entriesOf(mapOf(dated, 'programChangeMap'), 'programChange')) {
    const date = dateOf(entry, clock);
    if (date === 0) initial = true;
    // A `<programChange>` with no `@value` gives NaN, which `channelMessage` masks to 0,
    // Acoustic Grand Piano, as in meico.
    track.add(EventMaker.createProgramChange(channel, date, integerOf(entry.value)));
  }
  return initial;
}

/**
 * The part's name as a track name event, and as a program change where `generate` holds; a part
 * with no name, or an empty one, gets Acoustic Grand Piano and no track name.
 */
function partName(part: MsmPartRecord, track: Track, channel: number, generate: boolean): void {
  const { name } = part;
  if (name === null || name === '') {
    if (generate)
      track.add(EventMaker.createProgramChange(channel, 0, EventMaker.PC_Acoustic_Grand_Piano));
    return;
  }
  if (generate) track.add(EventMaker.createProgramChangeByName(channel, 0, name));
  track.add(EventMaker.createTrackName(0, name));
}

/** The key signatures of `dated`: per entry, its accidentals' count, sharps minus flats. */
function keySignatures(dated: MsmDatedRecord | null, track: Track, clock: Clock): void {
  for (const entry of entriesOf(mapOf(dated, 'keySignatureMap'), 'keySignature')) {
    const date = dateOf(entry, clock);
    const accidentals = entry.children
      .filter((child) => child.localName === 'accidental')
      .map((accidental) => parsedNumber(accidental.value))
      .reduce<number>((count, value) => {
        if (value === null) return count;
        if (value > 0) return count + 1;
        return value < 0 ? count - 1 : count;
      }, 0);
    track.add(EventMaker.createKeySignature(date, accidentals));
  }
}

/** The time signatures of `dated`; an absent numerator or denominator is 4. */
function timeSignatures(dated: MsmDatedRecord | null, track: Track, clock: Clock): void {
  for (const entry of entriesOf(mapOf(dated, 'timeSignatureMap'), 'timeSignature')) {
    const date = dateOf(entry, clock);
    const numerator = entry.numerator === null ? 4 : Math.round(numberOf(entry.numerator));
    const denominator = entry.denominator === null ? 4 : Math.round(numberOf(entry.denominator));
    track.add(EventMaker.createTimeSignature(date, numerator, denominator));
  }
}

/** The markers of `dated`, each with its message, `marker` where it has none. */
function markers(dated: MsmDatedRecord | null, track: Track, clock: Clock): void {
  for (const entry of entriesOf(mapOf(dated, 'markerMap'), 'marker')) {
    const message = entry.message ?? 'marker';
    track.add(EventMaker.createMarker(dateOf(entry, clock), message));
  }
}

/**
 * The channel volume map's control changes, walked from the last entry back: an entry within
 * {@link CONTROL_CHANGE_DENSITY} of the one exported after it is dropped unless `@mandatory`,
 * and a volume of 100 at date 0 opens the stream where nothing else does, or where there is no
 * map.
 */
function channelVolumes(dated: MsmDatedRecord, track: Track, channel: number, clock: Clock): void {
  const map = mapOf(dated, 'channelVolumeMap');
  if (map === null) {
    track.add(EventMaker.createControlChange(channel, 0, EventMaker.CC_Channel_Volume, 100));
    return;
  }
  let previous = Number.MAX_SAFE_INTEGER;
  for (const entry of [...map.entries].reverse()) {
    const date = dateOf(entry, clock);
    if (entry.mandatory === null && date >= previous - CONTROL_CHANGE_DENSITY) continue;
    previous = date;
    const value = Math.round(numberOf(entry.value));
    track.add(EventMaker.createControlChange(channel, date, EventMaker.CC_Channel_Volume, value));
  }
  if (previous > 0)
    track.add(EventMaker.createControlChange(channel, 0, EventMaker.CC_Channel_Volume, 100));
}

/** The position map's control changes, last entry first: sustain 64, soft 67, any other 0. */
function positions(dated: MsmDatedRecord, track: Track, channel: number, clock: Clock): void {
  const map = mapOf(dated, 'positionMap');
  if (map === null) return;
  for (const entry of [...map.entries].reverse()) {
    const date = dateOf(entry, clock);
    const value = Math.round(numberOf(entry.value));
    const controller =
      entry.controller === 'sustain'
        ? EventMaker.CC_Damper_Pedal
        : entry.controller === 'soft'
          ? EventMaker.CC_Soft_Pedal
          : 0;
    track.add(EventMaker.createControlChange(channel, date, controller, value));
  }
}

/**
 * The notes of the part's score: per note a text event with its id, a note-on and a note-off. A
 * plain export takes `@date` and `@duration` at velocity 100 and the id by `@id`, else `@xml:id`,
 * else empty; an expressive one takes the millisecond dates and `@velocity` (100 where absent)
 * and `@xml:id`, `unknown` where absent, and ends a note without `@milliseconds.date.end` at its
 * onset plus `@duration`, which it reports.
 */
function notes(dated: MsmDatedRecord, track: Track, channel: number, clock: Clock): void {
  for (const note of entriesOf(mapOf(dated, 'score'), 'note')) {
    const pitch = Math.round(numberOf(note.midiPitch));
    if (!clock.expressive) {
      const date = Math.round(numberOf(note.date));
      track.add(EventMaker.createTextEvent(date, note.id ?? note.xmlId ?? ''));
      track.add(EventMaker.createNoteOn(channel, date, pitch, 100));
      const duration = Math.round(numberOf(note.duration));
      track.add(EventMaker.createNoteOff(channel, date + duration, pitch, 0));
      continue;
    }
    const date = dateOf(note, clock);
    const velocity = note.velocity === null ? 100 : Math.round(numberOf(note.velocity));
    track.add(EventMaker.createTextEvent(date, note.xmlId ?? 'unknown'));
    track.add(EventMaker.createNoteOn(channel, date, pitch, velocity));
    let end: number;
    if (note.millisecondsDateEnd === null) {
      clock.report(
        `Missing attribute "milliseconds.date.end" in element ${entryText(note)}. Using attribute "duration" instead.`,
      );
      end = date + Math.round(numberOf(note.duration));
    } else end = Math.round(numberOf(note.millisecondsDateEnd));
    track.add(EventMaker.createNoteOff(channel, end, pitch, 0));
  }
}

/** The track of `part`, in the order the module head gives; nothing for a part with no channel. */
function partTrack(part: MsmPartRecord, sequence: Sequence, generate: boolean, clock: Clock): void {
  if (part.midiChannel === null) return;
  const track = sequence.createTrack();
  track.add(
    EventMaker.createMidiPortEvent(0, part.midiPort === null ? 0 : integerOf(part.midiPort)),
  );
  const channel = integerOf(part.midiChannel);
  track.add(EventMaker.createChannelPrefix(0, channel));
  const { dated } = part;
  const named = generate && !programChanges(dated, track, channel, clock);
  partName(part, track, channel, named);
  keySignatures(dated, track, clock);
  timeSignatures(dated, track, clock);
  markers(dated, track, clock);
  if (dated === null) return;
  if (clock.expressive) {
    channelVolumes(dated, track, channel, clock);
    positions(dated, track, channel, clock);
  }
  notes(dated, track, channel, clock);
}

/**
 * The MIDI of `msm`: its global track, opened by `tempo`, then a track per part with a channel.
 *
 * @throws {MissingNodeError} where `msm` has no `<global>`
 */
function render(
  msm: MsmRecord,
  options: MidiExportOptions,
  clock: Clock,
  tempo: (track: Track) => void,
): Midi {
  const sequence = new Sequence(
    Sequence.PPQ,
    msm.pulsesPerQuarter === null ? 0 : integerOf(msm.pulsesPerQuarter),
  );
  const track = sequence.createTrack();
  tempo(track);
  if (msm.global === null) throw new MissingNodeError("no child element 'global' found");
  const { dated } = msm.global;
  markers(dated, track, clock);
  timeSignatures(dated, track, clock);
  keySignatures(dated, track, clock);
  for (const part of msm.parts)
    partTrack(part, sequence, options.generateProgramChanges ?? true, clock);
  return options.name === undefined ? new Midi(sequence) : new Midi(sequence, options.name);
}

/**
 * `msm` as plain MIDI: symbolic dates as ticks at its `@pulsesPerQuarter`, one tempo event at
 * `bpm` (120 where absent) beats a minute, a beat being a unit of the first global time
 * signature's denominator, and every note at velocity 100.
 *
 * Precondition: `bpm` is positive and finite. Postcondition: a new `Midi`; `msm` is a value and
 * is as it was. O(entries).
 *
 * @throws {MissingNodeError} where `msm` has no `<global>`
 */
export function exportMidi(
  msm: MsmRecord,
  options: MidiExportOptions & { readonly bpm?: number } = {},
): Midi {
  const bpm = options.bpm ?? 120;
  return render(msm, options, { expressive: false, report: discard }, (track) => {
    initialTempo(msm, bpm, track);
  });
}

/**
 * `msm` as expressive MIDI: its velocities fitted to the MIDI range ({@link fitVelocities}), a
 * tempo at which a tick lasts one millisecond, every date its `@milliseconds.date`, and the
 * volume and position maps as control changes. An entry without the millisecond attributes falls
 * back to its symbolic ones, reported to `options.onDiagnostic`.
 *
 * Postcondition: a new `Midi`; `msm` is a value and is as it was. O(entries).
 *
 * @throws {MissingNodeError} where `msm` has no `<global>`, or an entry the export dates has
 *   neither `@milliseconds.date` nor `@date`
 */
export function exportExpressiveMidi(
  msm: MsmRecord,
  options: MidiExportOptions & { readonly onDiagnostic?: Report } = {},
): Midi {
  const fitted = fitVelocities(msm, 0, 127);
  const clock = { expressive: true, report: options.onDiagnostic ?? discard };
  const ppq = msm.pulsesPerQuarter === null ? 0 : integerOf(msm.pulsesPerQuarter);
  return render(fitted, options, clock, (track) => {
    track.add(EventMaker.createTempo(0, 60000.0 / ppq, 0.25));
  });
}

/**
 * The compression meico applies to fit `velocities` into [`min`, `max`]: null where none needs
 * it, else per velocity its compressed value, or null for a velocity the compression leaves as
 * it is. Values below `min` and above `max` are pulled in along a rolloff that also compresses,
 * less, the values near each limit.
 *
 * meico's scan is `if (value < lowest) … else if (value > highest) …`, so it takes the lowest of
 * the velocities and the highest of those not lower than every one before: a run of descending
 * velocities never sets the highest, and a lone velocity above `max` is left as it is.
 * O(velocities).
 */
export function velocityCompression(
  velocities: readonly number[],
  min: number,
  max: number,
): ((velocity: number) => number | null) | null {
  const lowerLimit = min > max ? max : min;
  const upperLimit = min > max ? min : max;
  // [knowledge] `highest` starts at `-Number.MAX_VALUE` where Java writes `Double.MIN_VALUE`
  // (`Msm.java:803`), the smallest positive double: what Java meant, and no different here, as
  // both are far below `max` and the compression reads `highest` only where it exceeds `max`.
  let lowest = Number.MAX_VALUE;
  let highest = -Number.MAX_VALUE;
  for (const value of velocities) {
    if (value < lowest) lowest = value;
    else if (value > highest) highest = value;
  }
  if (!(lowest < lowerLimit || highest > upperLimit)) return null;
  return partwiseCompression(lowest, highest, lowerLimit, upperLimit);
}

/** meico's `computePartwiseCompression`, as a function of one velocity. */
function partwiseCompression(
  lowest: number,
  highest: number,
  min: number,
  max: number,
): (velocity: number) => number | null {
  let lowerCompMax = min;
  let upperCompMin = max;
  if (lowest < min) lowerCompMax = max - ((max - min) * (max - min)) / (max - lowest);
  if (highest > max) upperCompMin = min + ((max - min) * (max - min)) / (highest - min);
  if (lowerCompMax > upperCompMin) {
    lowerCompMax = (lowerCompMax + upperCompMin) / 2.0;
    upperCompMin = lowerCompMax;
  }
  // the rolloff factor lowers the degree of compression for values within [min, max]
  const rolloffFactor = 0.66;
  let upperRolloff1 = 0.0;
  let upperRolloff2 = 0.0;
  let lowerRolloff1 = 0.0;
  let lowerRolloff2 = 0.0;
  let upperRaise = upperCompMin;
  let lowerRaise = min;
  if (highest > max) {
    upperRolloff1 = ((max - upperCompMin) * rolloffFactor) / (max - upperCompMin);
    upperRolloff2 = ((1.0 - rolloffFactor) * (max - upperCompMin)) / (highest - max);
    upperRaise = upperCompMin + rolloffFactor * (max - upperCompMin);
  }
  if (lowest < min) {
    lowerRolloff1 = ((lowerCompMax - min) * (1.0 - rolloffFactor)) / (min - lowest);
    lowerRolloff2 = ((lowerCompMax - min) * rolloffFactor) / (lowerCompMax - lowest);
    lowerRaise = min + (lowerCompMax - min) * (1.0 - rolloffFactor);
  }
  return (x) => {
    if (x < lowerCompMax)
      return x >= min ? lowerRolloff2 * (x - min) + lowerRaise : lowerRolloff1 * (x - lowest) + min;
    if (x > upperCompMin)
      return x <= max
        ? upperRolloff1 * (x - upperCompMin) + upperCompMin
        : upperRolloff2 * (x - max) + upperRaise;
    return null;
  };
}

/** The notes of the first score of `part`'s `<dated>`, in document order. */
function scoreNotesOf(part: MsmPartRecord): readonly MsmEntryRecord[] {
  return entriesOf(mapOf(part.dated, 'score'), 'note');
}

/**
 * `msm` with the velocities of its parts' score notes fitted into [`min`, `max`] by
 * {@link velocityCompression}, as meico fits them before an expressive export; `msm` where none
 * needs fitting. A note without `@velocity` is left out. O(notes).
 */
export function fitVelocities(msm: MsmRecord, min: number, max: number): MsmRecord {
  const velocities = msm.parts.flatMap((part) =>
    scoreNotesOf(part).flatMap((note) => (note.velocity === null ? [] : [numberOf(note.velocity)])),
  );
  const compress = velocityCompression(velocities, min, max);
  if (compress === null) return msm;
  const fitNote = (note: MsmEntryRecord): MsmEntryRecord => {
    if (note.localName !== 'note' || note.velocity === null) return note;
    const fitted = compress(numberOf(note.velocity));
    return fitted === null ? note : { ...note, velocity: fitted };
  };
  return {
    ...msm,
    parts: msm.parts.map((part) => {
      const { dated } = part;
      const score = mapOf(dated, 'score');
      if (dated === null || score === null) return part;
      const fittedScore = { ...score, entries: score.entries.map(fitNote) };
      return {
        ...part,
        dated: { ...dated, maps: dated.maps.map((map) => (map === score ? fittedScore : map)) },
      };
    }),
  };
}
