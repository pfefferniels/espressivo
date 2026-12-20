import { Attribute, Element } from '../xml/XomTypes.js';

/**
 * Building the `<note>` and `<timeSignature>` elements of an MSM document, and the options of a
 * `<part>`, for the `Msm` class.
 *
 * MSM has no schema, so the vocabulary here is exactly what the format already carries: the
 * element names and the attribute names. Nothing is invented, and an attribute no options type
 * names is never written.
 *
 * Each element writes its attributes in meico's order for it: `<note>` puts `xml:id` first and
 * `<timeSignature>` last. Equivalence with meico does not compare attribute order
 * (`docs/equivalence.md`); the order is kept so that a document written here reads like meico's.
 *
 * Values are written with `String(value)`, so `60` serialises as `"60"` where a Java-generated
 * MSM writes `"60.0"`: the same value, which is what equivalence compares.
 */

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/** A `<part>`'s attributes. `number` identifies the part to everything that refers to one. */
export interface AddPartOptions {
  readonly name: string;
  readonly number: number;
  readonly midiChannel: number;
  readonly midiPort: number;
}

/**
 * Everything a `<note>` can say.
 *
 * `date` and `duration` are ticks at the document's `@pulsesPerQuarter`. The three performance
 * attributes at the bottom are what a rendered document carries; `milliseconds.*` are absolute
 * times, which is why changing the timing basis rescales the ticks and leaves them alone.
 */
export interface AddNoteOptions {
  /** `@date`, in ticks. A map child without one is invisible to every date lookup. */
  readonly date: number;
  /** `@duration`, in ticks. */
  readonly duration: number;
  /** `@midi.pitch`, the number MIDI export and performance extraction both read. */
  readonly midiPitch: number;
  /** `@pitchname` — the spelling of the pitch, descriptive only. */
  readonly pitchname?: string;
  /** `@accidentals`, in semitones: -1 for a flat, 1 for a sharp. Descriptive only. */
  readonly accidentals?: number;
  /** `@octave`. Descriptive only. */
  readonly octave?: number;
  /**
   * `@velocity`, MIDI 0-127. Only meaningful on a document handed straight to expressive MIDI
   * export or performance extraction: rendering a performance overwrites it on every note.
   */
  readonly velocity?: number;
  /** `@milliseconds.date`, in milliseconds. */
  readonly millisecondsDate?: number;
  /** `@milliseconds.date.end`, in milliseconds. */
  readonly millisecondsDateEnd?: number;
  /** `@xml:id`, written FIRST on a `<note>`. */
  readonly id?: string;
}

/** A `<timeSignature>`. */
export interface AddTimeSignatureOptions {
  readonly date: number;
  readonly numerator: number;
  readonly denominator: number;
  readonly id?: string;
}

function xmlId(id: string): Attribute {
  return new Attribute('xml:id', XML_NAMESPACE, id);
}

/**
 * Attribute order: `xml:id`, `date`, `midi.pitch`, `pitchname`, `accidentals`, `octave`,
 * `duration`, `velocity`, `milliseconds.date`, `milliseconds.date.end`.
 */
export function makeNote(note: AddNoteOptions): Element {
  const e = new Element('note');

  if (note.id !== undefined) e.addAttribute(xmlId(note.id));
  e.addAttribute(new Attribute('date', String(note.date)));
  e.addAttribute(new Attribute('midi.pitch', String(note.midiPitch)));
  if (note.pitchname !== undefined) e.addAttribute(new Attribute('pitchname', note.pitchname));
  if (note.accidentals !== undefined)
    e.addAttribute(new Attribute('accidentals', String(note.accidentals)));
  if (note.octave !== undefined) e.addAttribute(new Attribute('octave', String(note.octave)));
  e.addAttribute(new Attribute('duration', String(note.duration)));
  if (note.velocity !== undefined) e.addAttribute(new Attribute('velocity', String(note.velocity)));
  if (note.millisecondsDate !== undefined)
    e.addAttribute(new Attribute('milliseconds.date', String(note.millisecondsDate)));
  if (note.millisecondsDateEnd !== undefined)
    e.addAttribute(new Attribute('milliseconds.date.end', String(note.millisecondsDateEnd)));

  return e;
}

/** Attribute order: `date`, `numerator`, `denominator`, `xml:id`. */
export function makeTimeSignature(timeSignature: AddTimeSignatureOptions): Element {
  const e = new Element('timeSignature');

  e.addAttribute(new Attribute('date', String(timeSignature.date)));
  e.addAttribute(new Attribute('numerator', String(timeSignature.numerator)));
  e.addAttribute(new Attribute('denominator', String(timeSignature.denominator)));
  if (timeSignature.id !== undefined) e.addAttribute(xmlId(timeSignature.id));

  return e;
}
