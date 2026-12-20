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

/** A row read with `codec` from the attribute `name`, which no MSM element is required to carry. */
function row<V>(name: string, codec: AttributeCodec<V>) {
  return { name, codec, required: false } as const;
}

const NUMBER = (name: string) => row(name, NUMBER_CODEC);
const INTEGER = (name: string) => row(name, INTEGER_CODEC);
const STRING = (name: string) => row(name, STRING_CODEC);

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
  name: STRING('name'),
  number: INTEGER('number'),
  midiChannel: INTEGER('midi.channel'),
  midiPort: INTEGER('midi.port'),
} as const;

/**
 * Any element in a map, or in an element in a map: a note, a rest, a time or key signature and
 * its accidentals, a marker, a goto, a section, a pedal, a program change, a volume, a position.
 * MSM does not tie an attribute to an element kind, and the renderer writes the same performance
 * attributes on every kind, so one table serves them all; an element carries the fields of the
 * attributes it has, and null for the rest.
 */
export const ENTRY_TABLE = {
  date: NUMBER('date'),
  dateEnd: NUMBER('date.end'),
  duration: NUMBER('duration'),
  midiPitch: NUMBER('midi.pitch'),
  numerator: NUMBER('numerator'),
  denominator: INTEGER('denominator'),
  value: NUMBER('value'),
  controller: STRING('controller'),
  mandatory: STRING('mandatory'),
  message: STRING('message'),
  activity: STRING('activity'),
  targetDate: NUMBER('target.date'),
  targetId: STRING('target.id'),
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
  id: STRING('id'),
  xmlId: STRING('xml:id'),
} as const;

/**
 * {@link ENTRY_TABLE} with `@value` as an integer: a `<programChange>`'s program, which the MIDI
 * export parses with `parseInt`.
 */
export const PROGRAM_CHANGE_TABLE = { ...ENTRY_TABLE, value: INTEGER('value') } as const;

/** The table an entry named `localName` is read and written with. O(1). */
export function entryTable(localName: string): typeof ENTRY_TABLE {
  return localName === 'programChange' ? PROGRAM_CHANGE_TABLE : ENTRY_TABLE;
}
