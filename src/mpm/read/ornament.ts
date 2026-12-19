/**
 * What an `<ornament>` and its `<ornamentDef>` say, read as the renderer reads them.
 *
 * Which children of an `<ornamentDef>` are performed: `OrnamentDef.parseData` walks every child
 * and builds a transformer for each `<temporalSpread>` and each `<dynamicsGradient>` it meets,
 * overwriting the one it built before. Of several children of one name the LAST is therefore
 * performed and every earlier one is dead: it is parsed, and its malformed values reported, but
 * nothing reads the result. The expression transform and the comparison read the performed child
 * through {@link performedTransformer}.
 *
 * The numbers are the renderer's `parseFloat` readings, NaN and infinities included: which of
 * them poison a performed note depends on the pool the ornament reaches, which is for the
 * consumer to decide. `OrnamentationMap`, `DynamicsGradient` and `TemporalSpread` are built on
 * these readers.
 */
import type { Element } from '../../xml/XomTypes.js';
import { isNonEmpty, last } from '../../prelude/index.js';
import type { AttributeReader } from './attributes.js';

/** The two transformer children an `<ornamentDef>` can carry, by local name. */
export type OrnamentTransformerName = 'temporalSpread' | 'dynamicsGradient';

/**
 * The `<name>` child of `ornamentDef` the renderer performs, or null when it has none.
 *
 * Children are matched by local name in any namespace, as the renderer matches them. Of several,
 * the last in document order. O(children of `ornamentDef`).
 */
export function performedTransformer(
  ornamentDef: Element,
  name: OrnamentTransformerName,
): Element | null {
  const children = ornamentDef.getChildElements(name).toArray();
  return isNonEmpty(children) ? last(children) : null;
}

/**
 * `<ornament>@scale` where it is absent: 0.0, the spec default (`ornament.xml:36-44`), under which
 * the def's `<dynamicsGradient>` performs nothing while its `<temporalSpread>` applies in full.
 */
export const ABSENT_ORNAMENT_SCALE = 0.0;

/** `<ornament>@scale` as the renderer reads it: `parseFloat` of the text, or 0.0 where absent. */
export function readOrnamentScale(read: AttributeReader, ornament: Element): number {
  const text = read(ornament, 'scale');
  return text === null ? ABSENT_ORNAMENT_SCALE : parseFloat(text);
}

/** A `<dynamicsGradient>`'s two endpoints, before `@scale` multiplies them. */
export interface GradientEndpoints {
  readonly from: number;
  readonly to: number;
}

/**
 * A `<dynamicsGradient>`'s endpoints as `DynamicsGradient` reads them: each `parseFloat` of its
 * text; `@transition.from` absent is 0.0 and `@transition.to` absent is `@transition.from`, so a
 * gradient carrying only `transition.from="-20"` is flat at −20.
 */
export function readGradientEndpoints(read: AttributeReader, gradient: Element): GradientEndpoints {
  const fromText = read(gradient, 'transition.from');
  const toText = read(gradient, 'transition.to');
  const from = fromText === null ? 0.0 : parseFloat(fromText);
  return { from, to: toText === null ? from : parseFloat(toText) };
}

/**
 * A `<temporalSpread>`'s `@intensity` as `TemporalSpread` reads it: `parseFloat` of the text, or
 * 1.0, even spacing, where absent.
 */
export function readSpreadIntensity(read: AttributeReader, spread: Element): number {
  const text = read(spread, 'intensity');
  return text === null ? 1.0 : parseFloat(text);
}

/**
 * `<ornament>@note.order`'s text as the renderer looks it up, untrimmed, or null where absent.
 *
 * [knowledge] The renderer reads this one attribute through the one-argument
 * `Element.getAttribute`, which matches a local or a qualified name in any namespace, where
 * every other attribute goes through `attribute`'s no-namespace → own → XML priority: a
 * foreign-namespace `x:note.order` orders the pool. Reading it any other way disagrees with what
 * is performed. O(attributes).
 */
export function readNoteOrderText(ornament: Element): string | null {
  return ornament.getAttribute('note.order')?.getValue() ?? null;
}

/** The two `@note.order` values that order the date's notes by pitch rather than name them. */
export const PITCH_NOTE_ORDERS = ['ascending pitch', 'descending pitch'] as const;

/**
 * `@note.order` as the v2 renderer reads it: a pitch order kept whole in a one-element list,
 * anything else stripped of every `#` and split on whitespace after trimming.
 *
 * Not every entry is an id a note can carry: `""` and `"#"` read as `[""]`, `"# n1"` as
 * `["", "n1"]`. An id written twice is listed twice; the renderer strikes its note once
 * (`listedUnisonChords`). O(text).
 */
export function noteOrderList(text: string): readonly string[] {
  const trimmed = text.trim();
  if ((PITCH_NOTE_ORDERS as readonly string[]).includes(trimmed)) return [trimmed];
  return trimmed.replace(/#/g, '').split(/\s+/);
}

/**
 * Whether `@note.order` is written in the v3 grammar — a `[ … ]` chord or a `|: … :|` repeat —
 * one of the three things that take an `<ornament>` onto the note-generating engine
 * (`generatesNotes`). O(text).
 */
export function hasV3NoteOrderGrammar(text: string): boolean {
  return /[[\]|]/.test(text);
}
