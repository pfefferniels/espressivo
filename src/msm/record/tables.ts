/**
 * The attribute tables of the MSM record: per element kind, every attribute a reader of MSM
 * reads, the field it is held in, and the codec of its domain, in the order `writeMsm` writes
 * them.
 */
import {
  INTEGER_CODEC,
  NUMBER_CODEC,
  STRING_CODEC,
  type AttributeCodec,
} from '../../xml/attributeTable.js';
import type { AttributeLookup } from '../../xml/attributeLookup.js';

/**
 * A row read with `codec` from the attribute `name`, which no MSM element is required to carry,
 * found by `lookup`.
 */
function row<V>(name: string, codec: AttributeCodec<V>, lookup: AttributeLookup) {
  return { name, codec, required: false, lookup } as const;
}

// [knowledge] Each row finds its attribute as meico's readers of it do (`attributeLookup.ts`):
// by `Helper.getAttribute`'s three lookups (`priority`), or in no namespace alone (`exact`) where
// any of them reads it with XOM's one-argument `getAttribute`, or an XPath `@name`. Where meico's
// readers of one attribute disagree, a record holds what all of them find; PARITY.md §13 lists the
// readings that leaves out.
const NUMBER = (name: string, lookup: AttributeLookup = 'priority') =>
  row(name, NUMBER_CODEC, lookup);
const INTEGER = (name: string, lookup: AttributeLookup = 'priority') =>
  row(name, INTEGER_CODEC, lookup);
const STRING = (name: string, lookup: AttributeLookup = 'priority') =>
  row(name, STRING_CODEC, lookup);

// [knowledge] A number some reader parses with `parseInt` is held as an integer: an integer
// field keeps every text `parseInt` reads differently from `parseFloat` (`1e3`, `4.5`, `.5`) as
// a malformed text, so both readings stay exact (`parsedNumber`, `parsedInteger`). A number
// every reader parses with `parseFloat` is held as a number.

/** The root `<msm>`. */
export const MSM_TABLE = {
  title: STRING('title'),
  pulsesPerQuarter: INTEGER('pulsesPerQuarter'),
} as const;

/** A `<part>`. */
export const PART_TABLE = {
  name: STRING('name', 'exact'),
  number: INTEGER('number'),
  midiChannel: INTEGER('midi.channel', 'exact'),
  midiPort: INTEGER('midi.port', 'exact'),
} as const;

/**
 * Any element in a map, or in an element in a map: a note, a rest, a time or key signature and
 * its accidentals, a marker, a goto, a section, a pedal, a program change, a volume, a position.
 * MSM does not tie an attribute to an element kind, and the renderer writes the same performance
 * attributes on every kind, so one table serves them all; an element carries the fields of the
 * attributes it has, and null for the rest.
 */
export const ENTRY_TABLE = {
  date: NUMBER('date', 'exact'),
  dateEnd: NUMBER('date.end', 'exact'),
  duration: NUMBER('duration', 'exact'),
  midiPitch: NUMBER('midi.pitch'),
  // [knowledge] A note's spelling is modelled although no reader computes with it: a note an
  // ornament generates copies its principal's element (`copyOf`) less the fields it clears, and
  // a note a third above its principal is not spelled as it. Held as text, as written.
  pitchname: STRING('pitchname'),
  accidentals: STRING('accidentals'),
  octave: STRING('octave'),
  numerator: NUMBER('numerator', 'exact'),
  denominator: INTEGER('denominator', 'exact'),
  value: NUMBER('value'),
  controller: STRING('controller'),
  mandatory: STRING('mandatory'),
  message: STRING('message', 'exact'),
  activity: STRING('activity', 'exact'),
  targetDate: NUMBER('target.date', 'exact'),
  targetId: STRING('target.id', 'exact'),
  repetitionCounter: INTEGER('repetitionCounter', 'exact'),
  datePerf: NUMBER('date.perf'),
  durationPerf: NUMBER('duration.perf'),
  dateEndPerf: NUMBER('date.end.perf'),
  modified: STRING('modified'),
  velocity: NUMBER('velocity'),
  articulationAbsoluteDelayMs: NUMBER('articulation.absoluteDelayMs'),
  articulationAbsoluteDurationMs: NUMBER('articulation.absoluteDurationMs'),
  articulationAbsoluteDurationChangeMs: NUMBER('articulation.absoluteDurationChangeMs'),
  detuneCents: NUMBER('detuneCents'),
  detuneHz: NUMBER('detuneHz'),
  millisecondsDate: NUMBER('milliseconds.date'),
  millisecondsDateEnd: NUMBER('milliseconds.date.end'),
  tuningOffset: NUMBER('tuning.offset'),
  ornamentDynamics: NUMBER('ornament.dynamics'),
  ornamentDateOffset: NUMBER('ornament.date.offset'),
  ornamentDuration: NUMBER('ornament.duration'),
  ornamentNoteoffShift: STRING('ornament.noteoff.shift'),
  ornamentMillisecondsDateOffset: NUMBER('ornament.milliseconds.date.offset'),
  ornamentMillisecondsDuration: NUMBER('ornament.milliseconds.duration'),
  ornamentMillisecondsFromendOffset: NUMBER('ornament.milliseconds.fromend.offset'),
  ornamentCarved: STRING('ornament.carved'),
  ornamentGenerated: STRING('ornament.generated'),
  ornamentRef: STRING('ornament.ref'),
  ornamentSource: STRING('ornament.source'),
  ornamentSlot: NUMBER('ornament.slot'),
  ornamentPass: NUMBER('ornament.pass'),
  ornamentAnchor: STRING('ornament.anchor'),
  ornamentAnchorDate: NUMBER('ornament.anchor.date'),
  nameRef: STRING('name.ref'),
  id: STRING('id'),
  xmlId: STRING('xml:id', 'exact'),
} as const;

/**
 * The fields of {@link ENTRY_TABLE} that count symbolic time, in ticks: what a change of
 * `@pulsesPerQuarter` rescales (`convertPulsesPerQuarter`). Each is found in no namespace alone,
 * as meico's `convertPPQ` finds it.
 */
export const ENTRY_TIME_FIELDS = ['date', 'dateEnd', 'duration'] as const;

/**
 * {@link ENTRY_TABLE} with `@value` as an integer: a `<programChange>`'s program, which the MIDI
 * export parses with `parseInt`.
 */
export const PROGRAM_CHANGE_TABLE = { ...ENTRY_TABLE, value: INTEGER('value') } as const;

/**
 * {@link ENTRY_TABLE} with `@value` in no namespace alone: an `<accidental>`'s, which the MIDI
 * export reads with XOM's one-argument `getAttribute`.
 */
export const ACCIDENTAL_TABLE = { ...ENTRY_TABLE, value: NUMBER('value', 'exact') } as const;

/** The table an entry named `localName` is read and written with. O(1). */
export function entryTable(localName: string): typeof ENTRY_TABLE {
  if (localName === 'programChange') return PROGRAM_CHANGE_TABLE;
  return localName === 'accidental' ? ACCIDENTAL_TABLE : ENTRY_TABLE;
}
