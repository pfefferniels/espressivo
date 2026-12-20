import type { OrnamentDefinition, OrnamentPoolNote } from '../record/ornament.js';

/**
 * One `<ornament>` as the renderer applies it: the def it names, resolved against the style in
 * scope, plus everything the element itself carries.
 *
 * `noteOrder` decides which notes the ornament runs over and in what sequence. It holds either
 * exactly one of the two magic strings `"ascending pitch"` / `"descending pitch"` — meaning
 * "every note at this date, sorted by pitch" — or a list of note IDs naming the notes
 * explicitly. The two cases are distinguished by content, not by type, and the readers
 * preserve that: the magic strings are stored as a single-element array, ID lists are stripped
 * of their `#` prefixes and split on whitespace.
 *
 * MPM v3 adds three things an ornament can carry, all optional and all additive here:
 * {@link notes} (the pool of auxiliary notes the ornament may play), {@link repetitions} (how
 * often `note.order`'s repeat group runs) and {@link noteid} (the principal note the ornament
 * decorates). An ornament showing none of them is a v2 ornament and takes the untouched v2 code
 * path.
 *
 * It is read from an `<ornament>` record by `ornamentOf` (`src/mpm/render/ornaments.ts`), which
 * reads no ornament whose style or def does not resolve.
 *
 * Port of the read half of meico.mpm.elements.maps.data.OrnamentData.
 */
export interface Ornament {
  /** `xml:id` of the ornament element. */
  readonly xmlId: string | null;
  /** `@date`, in ticks. */
  readonly date: number;
  /** `@scale` — the weight of the def's dynamics gradient. 0.0 is the schema default. */
  readonly scale: number;
  /** `@name.ref` — the `ornamentDef` this instruction asks for. */
  readonly ornamentDefName: string | null;
  /** The def {@link ornamentDefName} resolved to. Both readers reject an ornament without one. */
  readonly ornamentDef: OrnamentDefinition | null;
  /** `@note.order` as v2 reads it: `#` stripped, whitespace split, magic strings kept whole. */
  readonly noteOrder: readonly string[] | null;
  /**
   * `@note.order` exactly as written, or null when the ornament has none.
   *
   * {@link noteOrder} stays v2's flat list, a lossy view of this: v2's reader strips every `#`
   * and splits on whitespace, which flattens the v3 grammar into indistinguishable tokens —
   * `#n1` and the repeat mark `:|` come out as `n1` and `:|`, and re-prefixing everything with
   * `#` on the way out would write the nonsense `#:|`. Keeping that field flat is what lets the
   * v2 render path stay byte-frozen. The raw text here is what the expansion engine parses with
   * `parseNoteOrder` from `noteOrder.ts`.
   */
  readonly noteOrderText: string | null;
  /** The v3 note pool, in document order — empty for every v2 ornament. */
  readonly notes: readonly OrnamentPoolNote[];
  /** The v3 `repetitions`; `0` (the schema default) means the repeat group plays once. */
  readonly repetitions: number;
  /**
   * The v3 `noteid`: an ID reference to the principal note this ornament decorates
   * (`ornament.xml:80`).
   *
   * Stored exactly as written, `#` included, because the schematron distinguishes the two
   * spellings — `ornament-principal-note-ref` asserts `@noteid[starts-with(., '#')]` — so
   * normalising on read would silently repair a document that a validator rejects, and
   * re-serializing it would change bytes the author wrote. Use {@link principalNoteId} to
   * resolve it against MSM ids; resolution accepts both spellings.
   */
  readonly noteid: string | null;
}

/** Every field of {@link Ornament} that a v2 ornament leaves at its default. */
export const NO_V3_ORNAMENT_FIELDS = {
  noteOrderText: null,
  notes: [],
  repetitions: 0,
  noteid: null,
} as const satisfies Pick<Ornament, 'noteOrderText' | 'notes' | 'repetitions' | 'noteid'>;

/**
 * {@link Ornament.noteid} with a leading `#` removed — the form that matches an MSM `xml:id`.
 * Null when the ornament names no principal note, which sends the renderer down the rest of
 * the fallback chain (a non-pool reference in `note.order`, then absolute `midi.pitch` on
 * every pool note).
 */
export function principalNoteId(ornament: Ornament): string | null {
  const { noteid } = ornament;
  if (noteid === null) return null;
  return noteid.startsWith('#') ? noteid.slice(1) : noteid;
}
