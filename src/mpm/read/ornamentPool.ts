/**
 * An MPM v3 `<ornament>`'s note pool and repeat count, read the way the renderer reads them:
 * `OrnamentNote`, `OrnamentationMap` and the comparison all read through here.
 *
 * A pool note is usable when it carries an `xml:id` (`note.order` addresses pool notes by it, so
 * an anonymous one is unreachable) and at most one readable pitch attribute. An unusable note is
 * reported and dropped, never thrown on (RULE E1), and the renderer's `generatesNotesOf` asks
 * whether the pool it is left with is empty — so a pool of only unusable notes does not take an
 * ornament onto the v3 engine.
 *
 * Both readers parse with `parseJavaDouble`, the rule for v3 attributes that have no grammar to
 * lean on (PARITY.md §6.8): `""` and `"0x10"` are rejected, where `Number` reads them as `0` and
 * `16`; Java's `1d`/`1f` type suffixes are accepted; `NaN` and `Infinity` spelled out are
 * accepted by the parser and then refused by a finiteness check.
 */
import type { Attribute, Element } from '../../xml/XomTypes.js';
import { attribute } from '../../xml/tree.js';
import { parseJavaDouble } from '../../supplementary/parseJavaDouble.js';
import { discard, elementAt, filterMap, type Report } from '../../prelude/index.js';

/**
 * How a pool note states its pitch — the three mutually exclusive attributes of
 * `note.xml`, as a discriminated union.
 *
 * `midi` is absolute (an MSM `midi.pitch`); `chromatic` and `diatonic` are intervals
 * *relative to the principal note*, in halftone steps and in scale steps respectively.
 * Both intervals are read as doubles although the spec types `interval.diatonic` (and
 * `midi.pitch`) as integers: MSM carries fractional `midi.pitch` for microtonality, and
 * `interval.chromatic` is explicitly a double so that quarter tones are expressible
 * (`note.xml:38-45`). Resolving any of them against a principal note — including what
 * "diatonic" means against a key signature, which the spec leaves at "context-sensitive" —
 * belongs to the renderer.
 */
export type OrnamentPitchSpec =
  | { readonly kind: 'midi'; readonly value: number }
  | { readonly kind: 'chromatic'; readonly value: number }
  | { readonly kind: 'diatonic'; readonly value: number };

/**
 * What a `<note>` with no pitch attribute at all means. The schematron is
 * `count(@midi.pitch | @interval.chromatic | @interval.diatonic) le 1`, so zero is legal, and
 * the attribute defaults (`interval.chromatic` = `0.0`) then leave the note at the principal
 * note's pitch.
 */
const DEFAULT_PITCH_SPEC: OrnamentPitchSpec = { kind: 'chromatic', value: 0.0 };

/**
 * `parseJavaDouble` as a log-free `number | null`, since RULE E1 leaves the reporting to the
 * caller — the pitch reader and the repeat-count reader each say something different about what
 * they could not read, and one adapter keeps them from drifting into different ideas of what a
 * number is.
 */
function readJavaDouble(text: string): number | null {
  try {
    // The label goes into a message this discards; the callers each write their own, naming
    // the attribute and what they did about it, so it is kept neutral.
    return parseJavaDouble(text, 'an MPM v3 numeric attribute');
  } catch {
    return null;
  }
}

/**
 * Read one pitch attribute, or null after reporting when it is not a usable number: the note is
 * then skipped rather than silently sounding at the principal's pitch, which would invent a note
 * the document did not ask for.
 */
function readPitchValue(
  kind: OrnamentPitchSpec['kind'],
  att: Attribute,
  report: Report,
): OrnamentPitchSpec | null {
  const value = readJavaDouble(att.getValue());
  if (value === null || !Number.isFinite(value)) {
    report(`attribute ${att.toXML()} of an ornament pool note is no number; the note is skipped.`);
    return null;
  }
  return { kind, value };
}

/**
 * Apply the schematron's mutual exclusion leniently: more than one pitch
 * attribute is a document error, so it is reported, and the most explicit one wins —
 * `midi.pitch` > `interval.chromatic` > `interval.diatonic`, which is the order
 * `note.xml`'s own remarks rank them in ("most explicit", "more general", "context-sensitive").
 */
function readPitchSpec(xml: Element, report: Report): OrnamentPitchSpec | null {
  const midi = attribute('midi.pitch', xml);
  const chromatic = attribute('interval.chromatic', xml);
  const diatonic = attribute('interval.diatonic', xml);

  const present = [midi, chromatic, diatonic].filter((att) => att !== null);
  if (present.length > 1)
    report(
      `ornament pool note ${xml.toXML()} sets more than one of midi.pitch, interval.chromatic and interval.diatonic; only ${elementAt(present, 0, 'pitch attribute').getQualifiedName()} is used.`,
    );

  if (midi !== null) return readPitchValue('midi', midi, report);
  if (chromatic !== null) return readPitchValue('chromatic', chromatic, report);
  if (diatonic !== null) return readPitchValue('diatonic', diatonic, report);
  return DEFAULT_PITCH_SPEC;
}

/** One usable pool note: its `xml:id` without a `#`, its pitch, and the element it was read from. */
export interface PoolNote {
  readonly id: string;
  readonly pitchSpec: OrnamentPitchSpec;
  readonly element: Element;
}

/**
 * Read one pool `<note>`, or null after reporting when it cannot be used: it has no `xml:id`,
 * or its pitch attribute is no usable number.
 */
export function readPoolNote(note: Element, report: Report = discard): PoolNote | null {
  const idAtt = attribute('id', note);
  if (idAtt === null) {
    report(
      `ornament pool note ${note.toXML()} has no xml:id and cannot be referenced from note.order; the note is skipped.`,
    );
    return null;
  }
  const pitchSpec = readPitchSpec(note, report);
  if (pitchSpec === null) return null;
  return { id: idAtt.getValue(), pitchSpec, element: note };
}

/**
 * The usable notes of an `<ornament>`'s pool: its `<note>` children, matched by local name in
 * any namespace, in document order, each unusable one reported and dropped. Children that are
 * not `<note>` are ignored. O(children of `ornament`).
 *
 * `Element.getChildElements` and not `xml/tree.ts`'s `allChildElements`: the reader runs once per
 * `<ornament>` on the render path, v2 ornaments with no children included, and must stay a scan
 * of one child list.
 */
export function readOrnamentNotePool(
  ornament: Element,
  report: Report = discard,
): readonly PoolNote[] {
  return filterMap(ornament.getChildElements('note').toArray(), (note) =>
    readPoolNote(note, report),
  );
}

/**
 * Read an `<ornament>`'s `repetitions` (`ornament.xml:39-50`): how many times the `|: … :|`
 * group of `note.order` is repeated *in addition* to being played once, so the number of
 * plays is `repetitions + 1` (the spec's own exemplum spells "repeating … three times … So, it
 * is played four times").
 *
 * Lenient in one direction only: `-1` is accepted, an undocumented meico extension meaning
 * "fill the frame", while any other unusable value is reported and falls back to the
 * schema default `0` rather than propagating a `NaN` into a loop bound. Non-integers are
 * passed through untouched — rounding them would invent a rule no source states, and the
 * expansion engine owns what a fractional repeat count means.
 */
export function parseOrnamentRepetitions(raw: string, report: Report = discard): number {
  const repetitions = readJavaDouble(raw);
  if (repetitions === null || !Number.isFinite(repetitions) || repetitions < -1) {
    report(
      `repetitions="${raw}" of an ornament element is no usable repeat count; 0 is used instead.`,
    );
    return 0;
  }
  return repetitions;
}
