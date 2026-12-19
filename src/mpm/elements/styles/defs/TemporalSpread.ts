import { Attribute, Element } from '../../../../xml/XomTypes.js';
import { attribute } from '../../../../xml/tree.js';
import { MPM_NAMESPACE } from '../../../names.js';
import { discard, isNonEmpty, last, type Report } from '../../../../prelude/index.js';
import { formatTemporalValue, type TemporalValue } from '../../../read/temporalValue.js';
import {
  DEFAULT_V3_FRAME_LENGTH,
  DEFAULT_V3_FRAME_OFFSET,
  clampV3FrameLength,
  readPerformedFrame,
  type FrameFormat,
} from '../../../read/frame.js';
import { readParsed } from '../../../read/attributes.js';
import { readSpreadIntensity } from '../../../read/ornament.js';

/**
 * Unit the frame of a {@link TemporalSpread} is measured in (MPM's `time.unit`).
 *
 * PARITY NOTE — v2 only, and deliberately left a TS `enum`. MPM v3 removed `time.unit` and
 * moved the unit onto each value (see `TemporalDomain` in `src/mpm/read/temporalValue.ts`,
 * which has a third member `relative` this type cannot express). Converting it to an `as const`
 * union would change the emitted JS and break the tests that import it, so it stays and is
 * simply not used by the v3 reading of the element.
 */
export enum FrameDomain {
  Ticks = 'ticks',
  Milliseconds = 'milliseconds',
}
/**
 * Whether a spread also moves note-offs (MPM's `noteoff.shift`). `Monophonic` additionally
 * shortens each note to end where the next one begins, so the ornament never overlaps.
 *
 * Unchanged in v3 — `temporalSpread.xml:39-41` only restates the `false` default.
 */
export enum NoteOffShift {
  False = 'false',
  True = 'true',
  Monophonic = 'monophonic',
}

/**
 * MPM v3's `alignment`: whether the ornament sits at the beginning or at the end of its
 * principal note (`ornamentDef.xml:25-33`, closed value list, default `at start`).
 *
 * Declared here rather than in `OrnamentDef`, where the attribute belongs, purely for module
 * layering: this module must not import `OrnamentDef`, yet its parser has to read the attribute
 * too. The value is accepted on *both* elements, with `ornamentDef` winning, so both
 * readers share this vocabulary and {@link parseOrnamentAlignment} is the single place that
 * decides what a legal value is.
 */
export type OrnamentAlignment = 'at start' | 'at end';

/** The `alignment` default (`ornamentDef.xml:28`). */
export const DEFAULT_ORNAMENT_ALIGNMENT: OrnamentAlignment = 'at start';

/**
 * Read an `alignment` attribute value. The value list is closed, so anything else is a
 * document error; the caller logs it and falls back (RULE E1 — the interior logs and
 * carries on, it does not throw).
 */
export function parseOrnamentAlignment(raw: string): OrnamentAlignment | null {
  if (raw === 'at start' || raw === 'at end') return raw;
  return null;
}

/**
 * Which generation of MPM an object was read from — or, for objects built in code, which
 * API built it.
 *
 * Serialization is generation-preserving. MPM documents carry no version marker at all — same
 * namespace, no `@version` — so the generation can only be inferred from which attributes are
 * present. Objects remember what they were and write back
 * what they were: a v2-sourced spread must re-serialize byte-identically, or the `all-maps`
 * fixture comparison goes red.
 */
export type MpmSourceFormat = FrameFormat;

/**
 * The `temporalSpread` transformer of an `OrnamentDef`: it distributes the notes of a
 * chord over a time frame, which is what turns a chord into an arpeggio.
 *
 * The class does not touch dates itself; {@link apply} writes `ornament.*` offset attributes
 * onto the notes, and the rendering pass in `OrnamentationMap` consumes them.
 *
 * **Two readings of one element, chosen by {@link getSourceFormat}.** MPM v3 renamed
 * `frame.start` to `frame.offset`, moved the time unit from the element (`time.unit`) onto each
 * value as a suffix, and changed the `frameLength` default from `0.0` to `100%`. Those are
 * incompatible readings of the same attribute names, resolved by generation-preservation
 * rather than conversion:
 *
 * - **v2-sourced** (no v3 marker, or built through the v2 fields) — `frameStart`,
 *   {@link getFrameLength} and `frameDomain` are the state, parsed and written exactly as
 *   before. This path is BYTE-FROZEN: `tests/integration/all-maps-equivalence.test.ts`
 *   compares its output against the Java fixtures.
 * - **v3-sourced** — {@link getFrameOffset} and {@link getFrameLengthValue} are the state,
 *   each a {@link TemporalValue} carrying its own domain, and serialization is canonical v3.
 *
 * INVARIANT, pinned by test: the two readings never both hold state. On a v2-sourced spread the
 * v3 accessors return null; on a v3-sourced spread `frameStart`/`getFrameLength()`/`frameDomain`
 * keep their field initialisers (`0.0`, `0.0`, `Ticks`) and **must not be read** — a `relative`
 * domain has no `FrameDomain` counterpart, and `frame.offset="22ms" frameLength="90%"` has no
 * single one either, so any mirror would have to invent a value. Resolving a v3 frame to numbers
 * (`%` against the principal note) is the renderer's job, and {@link apply} — the
 * v2 spacing engine — is what it feeds afterwards.
 *
 * `alignment` is read here for compatibility with the reference implementation, which puts it on
 * this element, but is neither owned nor serialized here: the spec's home for it is
 * `ornamentDef`. See {@link getParsedAlignment}.
 *
 * **Deliberately not an `AbstractXmlSubtree`** (RULE C1a): {@link getXml} lazily generates and
 * caches its element instead of reading a field, so a programmatically built spread serializes
 * on first access. Under that hierarchy it would be a plain field read, and such a spread would
 * silently serialize as nothing. It has its own module so that importing a transformer does not
 * drag `OrnamentDef` in with it.
 */
export class TemporalSpread {
  frameStart = 0.0;
  private frameLength = 0.0;
  frameDomain: FrameDomain = FrameDomain.Ticks;
  intensity = 1.0;
  noteOffShift: NoteOffShift = NoteOffShift.False;
  private id: string | null = null;
  private xml: Element | null = null;

  private sourceFormat: MpmSourceFormat = 'v2';
  private frameOffset: TemporalValue | null = null;
  private frameLengthValue: TemporalValue | null = null;
  private readonly parsedAlignment: OrnamentAlignment | null = null;

  /**
   * Without an element the spread starts neutral; with one it parses MPM attributes —
   * v2 or v3 syntax, whichever `detectFrameFormat` (`src/mpm/read/frame.ts`) finds. Values it
   * cannot use are ignored or clamped, and `report` hears which.
   */
  constructor(xml?: Element, report: Report = discard) {
    if (xml === undefined) return;
    this.xml = xml;

    // PARITY NOTE — the v2 frame reading is byte-frozen: `readPerformedFrame` reads it the way
    // the Java reference does (`OrnamentDef.java:235-257`) and every committed fixture exercises.
    // Note `parseFloat` rather than `parseJavaDouble`: that is the documented `P1` residual
    // (PARITY.md §1), and swapping it would change behaviour on malformed input. Both readings
    // end up holding state, defaults included, so that `sourceFormat === 'v3'` and "the v3
    // accessors carry the state" mean the same thing.
    const frame = readPerformedFrame(xml, report);
    this.sourceFormat = frame.format;
    if (frame.format === 'v2') {
      if (frame.domain === 'milliseconds') this.frameDomain = FrameDomain.Milliseconds;
      this.frameStart = frame.start;
      this.setFrameLength(frame.length);
    } else {
      this.frameOffset = frame.offset;
      this.frameLengthValue = frame.length;
    }

    this.intensity = readSpreadIntensity(readParsed, xml);
    const noteoffAtt = attribute('noteoff.shift', xml);
    if (noteoffAtt !== null) {
      switch (noteoffAtt.getValue()) {
        case 'true':
          this.noteOffShift = NoteOffShift.True;
          break;
        case 'monophonic':
          this.noteOffShift = NoteOffShift.Monophonic;
          break;
      }
    }
    const idAtt = attribute('id', xml);
    if (idAtt !== null) this.id = idAtt.getValue();

    const alignmentAtt = attribute('alignment', xml);
    if (alignmentAtt !== null) {
      const alignment = parseOrnamentAlignment(alignmentAtt.getValue());
      if (alignment === null)
        report(
          `attribute ${alignmentAtt.toXML()} of a temporalSpread element is no legal alignment ("at start" or "at end"); the attribute is ignored.`,
        );
      else this.parsedAlignment = alignment;
    }
  }

  /** Negative frame lengths are clamped to 0, which is why this is not a plain field. */
  setFrameLength(length: number): void {
    this.frameLength = Math.max(0.0, length);
  }
  getFrameLength(): number {
    return this.frameLength;
  }

  /** Which MPM generation this spread was read from, or the API it was built with. */
  getSourceFormat(): MpmSourceFormat {
    return this.sourceFormat;
  }

  /**
   * The v3 `frame.offset`, or null on a v2-sourced spread (where `frameStart` holds it).
   * The frame runs from the principal note's date + this offset for `frameLength`
   * (`mpm.odd:684-686`).
   */
  getFrameOffset(): TemporalValue | null {
    return this.frameOffset;
  }

  /**
   * The v3 `frameLength`, or null on a v2-sourced spread (where {@link getFrameLength} holds
   * it). Not named `getFrameLength` because that name is the v2 reading's, and the two are
   * different numbers in different domains.
   */
  getFrameLengthValue(): TemporalValue | null {
    return this.frameLengthValue;
  }

  /**
   * The frame as two values with their units, whichever generation the spread was read in or
   * built with. A v2 spread's `time.unit` becomes the unit of both.
   */
  getFrame(): { readonly offset: TemporalValue; readonly length: TemporalValue } {
    if (this.frameOffset !== null && this.frameLengthValue !== null)
      return { offset: this.frameOffset, length: this.frameLengthValue };
    const domain = this.frameDomain === FrameDomain.Milliseconds ? 'milliseconds' : 'ticks';
    return {
      offset: { value: this.frameStart, domain },
      length: { value: this.frameLength, domain },
    };
  }

  /** Set the v3 `frame.offset`; this makes the spread v3-sourced and so v3-serializing. */
  setFrameOffset(offset: TemporalValue): void {
    this.frameOffset = offset;
    this.frameLengthValue ??= DEFAULT_V3_FRAME_LENGTH;
    this.sourceFormat = 'v3';
  }

  /**
   * Set the v3 `frameLength` (clamped at 0 like its v2 twin); this makes the spread
   * v3-sourced and so v3-serializing.
   */
  setFrameLengthValue(length: TemporalValue): void {
    this.frameLengthValue = clampV3FrameLength(length, discard);
    this.frameOffset ??= DEFAULT_V3_FRAME_OFFSET;
    this.sourceFormat = 'v3';
  }

  /**
   * The `alignment` this element carried, or null if it carried none. Compatibility only, and
   * deliberately without a setter: the spec declares `alignment` on `ornamentDef`
   * (`ornamentDef.xml:25-33`) while the changelog, the guidelines prose and the reference
   * implementation all put it on `temporalSpread`, so both are read and only the first is
   * written. {@link OrnamentDef} collects this value;
   * {@link generateXML} never emits it.
   */
  getParsedAlignment(): OrnamentAlignment | null {
    return this.parsedAlignment;
  }

  /**
   * Spread a sequence of chords (each an array of simultaneous notes) over the frame.
   *
   * The first chord lands at `frameStart` and the last at `frameStart + frameLength`; the
   * ones between are placed at `(i / (n - 1)) ** intensity` of the frame, so `intensity`
   * bends the spacing — 1 is even, >1 crowds the start, <1 crowds the end. Offsets are
   * ADDED to any offset a note already carries, so several transformers can stack.
   *
   * The last chord is deliberately placed outside the loop rather than at index `n - 1` inside
   * it, which is also what carries `previous` into the final monophonic note-off adjustment.
   * Floating-point operation order here feeds rendered timing: do not reassociate it.
   *
   * v3 NOTE: this reads the **v2** fields, so it does nothing useful on a v3-sourced spread
   * until a renderer has resolved that spread's frame to plain numbers (`%`
   * against the principal note's tick duration, `ms` through the millisecond marker mechanism).
   * That resolution belongs to the renderer, not to this class.
   */
  apply(chordSequence: Element[][]): void {
    if (!isNonEmpty(chordSequence)) return;
    let previous: Element[] | null = null;
    // Every chord but the last, which is written afterwards at the frame's far end. With one
    // chord `lastIndex` is 0, the first step breaks, and the division by zero never happens.
    const lastIndex = chordSequence.length - 1;
    for (const [i, chord] of chordSequence.entries()) {
      if (i === lastIndex) break;
      const dateOffset =
        Math.pow(i / lastIndex, this.intensity) * this.frameLength + this.frameStart;
      previous = this.setOrnamentDateAtts(dateOffset, chord, previous);
    }
    this.setOrnamentDateAtts(this.frameStart + this.frameLength, last(chordSequence), previous);
  }

  /**
   * Write one chord's date offset, in the attribute names of the current frame domain.
   * @returns the chord itself when it has to be remembered as `previous` for the next
   *   call (monophonic note-off shifting), otherwise null
   */
  private setOrnamentDateAtts(
    dateOffset: number,
    chord: Element[],
    previous: Element[] | null,
  ): Element[] | null {
    let dateAttName: string, durAttName: string;
    switch (this.frameDomain) {
      case FrameDomain.Ticks:
        dateAttName = 'ornament.date.offset';
        durAttName = 'ornament.duration';
        break;
      case FrameDomain.Milliseconds:
        dateAttName = 'ornament.milliseconds.date.offset';
        durAttName = 'ornament.milliseconds.duration';
        break;
      default:
        return null;
    }
    for (const note of chord) {
      const ornamentDateAtt = attribute(dateAttName, note);
      if (ornamentDateAtt !== null)
        ornamentDateAtt.setValue(String(dateOffset + parseFloat(ornamentDateAtt.getValue())));
      else note.addAttribute(new Attribute(dateAttName, String(dateOffset)));
    }
    switch (this.noteOffShift) {
      case NoteOffShift.False:
        return null;
      case NoteOffShift.True:
        for (const note of chord)
          note.addAttribute(new Attribute('ornament.noteoff.shift', 'true'));
        return null;
      case NoteOffShift.Monophonic:
        if (previous !== null) {
          for (const prev of previous) {
            const prevDateOffsetAtt = attribute(dateAttName, prev);
            if (prevDateOffsetAtt === null) continue;
            const ornamentDurationAtt = attribute(durAttName, prev);
            if (ornamentDurationAtt !== null)
              ornamentDurationAtt.setValue(
                String(dateOffset - parseFloat(prevDateOffsetAtt.getValue())),
              );
            else
              prev.addAttribute(
                new Attribute(
                  durAttName,
                  String(dateOffset - parseFloat(prevDateOffsetAtt.getValue())),
                ),
              );
          }
        }
        return chord;
      default:
        return null;
    }
  }

  setXml(xml: Element): void {
    this.xml = xml;
  }
  /**
   * NOT a pure read: for a transformer built programmatically this GENERATES the element and
   * caches it, so the first call has a side effect. {@link toXml} deliberately does not —
   * it returns '' while there is no element.
   */
  getXml(): Element {
    if (this.xml === null) return this.generateXML();
    return this.xml;
  }

  /**
   * Build (and cache) the element for this spread, in the generation it was sourced from.
   *
   * **v2** — unchanged: only non-default values are written, so a neutral spread serializes
   * as a bare `<temporalSpread/>`. BYTE-FROZEN against the Java fixtures.
   *
   * **v3** — canonical: `frame.offset` and `frameLength` with their unit suffixes, and no
   * `time.unit` anywhere (v3 deleted the attribute). Both frame attributes are written
   * *unconditionally*, unlike their v2 twins, because in v3 the value carries the domain:
   * omitting `frameLength="0%"` as a default would make it indistinguishable from an absent
   * one, whose default is `100%` — the exact round-trip bug the reference implementation has.
   * `intensity`, `noteoff.shift` and `xml:id` are unchanged in v3. `alignment` is never written
   * here; its home is `ornamentDef`.
   *
   * Attribute order is byte-visible, and follows the spec's own `temporalSpread` exemplum
   * (`temporalSpread.xml:45-48`: `frame.offset`, `frameLength`, `intensity`, `noteoff.shift`),
   * which is also the v2 order with `frame.offset` in `frame.start`'s slot.
   */
  generateXML(): Element {
    const ts = new Element('temporalSpread', MPM_NAMESPACE);
    if (this.sourceFormat === 'v3') {
      ts.addAttribute(
        new Attribute(
          'frame.offset',
          formatTemporalValue(this.frameOffset ?? DEFAULT_V3_FRAME_OFFSET),
        ),
      );
      ts.addAttribute(
        new Attribute(
          'frameLength',
          formatTemporalValue(this.frameLengthValue ?? DEFAULT_V3_FRAME_LENGTH),
        ),
      );
    } else {
      if (this.frameStart !== 0.0)
        ts.addAttribute(new Attribute('frame.start', String(this.frameStart)));
      if (this.frameLength !== 0.0)
        ts.addAttribute(new Attribute('frameLength', String(this.frameLength)));
      if (this.frameDomain === FrameDomain.Milliseconds)
        ts.addAttribute(new Attribute('time.unit', 'milliseconds'));
    }
    if (this.intensity !== 1.0) ts.addAttribute(new Attribute('intensity', String(this.intensity)));
    if (this.noteOffShift === NoteOffShift.True)
      ts.addAttribute(new Attribute('noteoff.shift', 'true'));
    else if (this.noteOffShift === NoteOffShift.Monophonic)
      ts.addAttribute(new Attribute('noteoff.shift', 'monophonic'));
    if (this.id !== null && this.id !== '')
      ts.addAttribute(new Attribute('xml:id', 'http://www.w3.org/XML/1998/namespace', this.id));
    this.setXml(ts);
    return ts;
  }

  toXml(): string {
    if (this.xml === null) return '';
    return this.xml.toXML();
  }

  /**
   * Set, replace or (with null) remove the `xml:id`. Note it reaches the element through
   * {@link getXml}, so calling it on a programmatically built transformer materialises that
   * element as a side effect.
   */
  setId(id: string | null): void {
    let idAtt = attribute('id', this.getXml());
    if (id === null) {
      if (idAtt !== null) {
        idAtt.detach();
        this.id = null;
      }
      return;
    }
    if (idAtt === null) {
      this.id = id;
      idAtt = new Attribute('xml:id', 'http://www.w3.org/XML/1998/namespace', id);
      this.getXml().addAttribute(idAtt);
      return;
    }
    this.id = id;
    idAtt.setValue(id);
  }

  getId(): string | null {
    return this.id;
  }
}
