/**
 * The rules over values and texts an `<ornament>` and its `<ornamentDef>` are read by: the
 * transformer kinds, the absent `@scale`, the gradient endpoints' shape and the `@note.order`
 * grammar. The readings of the elements are the record's (`src/mpm/record/ornament.ts`).
 *
 * [knowledge] Of several transformer children of one name an `<ornamentDef>` performs the last:
 * meico's `OrnamentDef.parseData` builds a transformer for each it meets, overwriting the one it
 * built before, so every earlier one is parsed, its malformed values reported, and never read.
 */
/** The two transformer children an `<ornamentDef>` can carry, by local name. */
export type OrnamentTransformerName = 'temporalSpread' | 'dynamicsGradient';

/**
 * `<ornament>@scale` where it is absent: 0.0, the spec default (`ornament.xml:36-44`), under which
 * the def's `<dynamicsGradient>` performs nothing while its `<temporalSpread>` applies in full.
 */
export const ABSENT_ORNAMENT_SCALE = 0.0;

/** A `<dynamicsGradient>`'s two endpoints, before `@scale` multiplies them. */
export interface GradientEndpoints {
  readonly from: number;
  readonly to: number;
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
 * (`generatesNotesOf`). O(text).
 */
export function hasV3NoteOrderGrammar(text: string): boolean {
  return /[[\]|]/.test(text);
}
