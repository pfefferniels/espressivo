/**
 * Pass one of ornamentation: the `<ornament>`s of an ornamentation map read from its record, and
 * run over the scores of the parts they reach. An ornament over score notes writes `ornament.*`
 * markers onto them, which passes two and three (`ornamentation.ts`) fold in; an ornament that
 * generates notes is prepared during the walk and instantiated after it
 * (`ornamentInstantiation.ts`). The pass writes only into the score maps it is given, which are
 * the render's own clone (RULE I1).
 */
import type { Element } from '../../xml/XomTypes.js';
import { attribute, getAttributeValue } from '../../xml/tree.js';
import {
  elementAt,
  filterMap,
  optionAt,
  replay,
  reporting,
  scanl,
  type Report,
  type Reported,
} from '../../prelude/index.js';
import type { MapRecord, OrnamentRecord } from '../record/document.js';
import {
  generatesNotesOf,
  noteOrderTextOf,
  ornamentScaleOf,
  poolOf,
  repetitionsOf,
  type OrnamentDefinition,
} from '../record/ornament.js';
import type { OrderedEntry } from '../record/view.js';
import { noteOrderList } from '../read/ornament.js';
import type { GenericMap } from '../elements/maps/GenericMap.js';
import { applyOrnament } from '../elements/maps/data/ornament.js';
import { type Ornament } from '../data/ornament.js';
import {
  chordPrincipal,
  chordSpacing,
  instantiateOrnaments,
  noteOwners,
  prepareOrnament,
  type PreparedOrnament,
} from '../elements/maps/ornamentInstantiation.js';
import { listedUnisonChords, unisonChords } from '../elements/maps/unisons.js';
import { mapReadingOf } from './mapReading.js';
import { styleDefinitions, type Definitions, type RenderScope } from './scope.js';

/** One `<ornament>` pass one performs. */
export interface OrnamentEntry {
  /** The ornament, and what reading its repeat count and pool reported. */
  readonly ornament: Reported<Ornament>;
  /** Whether it generates notes rather than spreading the score's own (`generatesNotesOf`). */
  readonly generatesNotes: boolean;
}

/**
 * `ornament`, dated `date`, as the renderer reads it under `definition`, the def its
 * `@name.ref` names: its repeat count and pool report their repairs to `report`, in that order.
 * O(pool + text).
 */
export function ornamentOf(
  ornament: OrnamentRecord,
  date: number,
  definition: OrnamentDefinition,
  report: Report,
): Ornament {
  const noteOrderText = noteOrderTextOf(ornament);
  return {
    xmlId: ornament.id,
    date,
    scale: ornamentScaleOf(ornament),
    ornamentDefName: ornament.nameRef,
    ornamentDef: definition,
    noteOrder: noteOrderText === null ? null : noteOrderList(noteOrderText),
    noteOrderText,
    noteid: ornament.noteid,
    repetitions: repetitionsOf(ornament, report),
    notes: poolOf(ornament, report),
  };
}

/**
 * The ornaments of `map` that pass one performs, in the order it walks them: each `<ornament>`
 * whose `@name.ref` names a def of the ornamentation style in scope. The style in scope is
 * meico's: in a part's map each `<style>` switch looks its name up in the part's header, then
 * the global one; in the global map a switch is looked up only until one is found, and that style
 * stays in scope for the rest of the map. The definitions a style holds are reported to `report`
 * the first time the render looks it up. O(entries + pools + styles).
 */
export function readOrnamentationInstructions(
  map: MapRecord,
  scope: RenderScope,
  report: Report,
): readonly OrnamentEntry[] {
  const { entries } = mapReadingOf(map);
  const partMap = scope.environment !== scope.global;
  const styles = scanl<OrderedEntry, Definitions<'ornamentation'> | null>(
    entries,
    null,
    (style, { instruction }) =>
      instruction.kind !== 'style' || (!partMap && style !== null)
        ? style
        : styleDefinitions(scope, 'ornamentation', instruction.nameRef, report),
  );
  return filterMap(entries, ({ instruction, date }, index) => {
    if (instruction.kind !== 'ornament' || instruction.nameRef === null) return null;
    const style = optionAt(styles, index + 1, 'ornamentation style in scope');
    const definition = style === null ? undefined : style.get(instruction.nameRef);
    if (definition === undefined) return null;
    return {
      ornament: reporting((sink) => ornamentOf(instruction, date, definition, sink)),
      generatesNotes: generatesNotesOf(instruction),
    };
  });
}

/**
 * Run `ornaments` over the scores `maps`, in order: write each ornament's markers onto the score
 * notes it spreads, and add the notes the ornaments that generate notes create, unless
 * `expandOrnaments` is false, which skips those whole. Each ornament's reading reports are
 * replayed to `report` where the walk reaches it.
 *
 * The notes of all `maps` are indexed by id up front, because an ornament may name notes in a
 * part other than its own: that is what the global ornamentation map is for. A note-generating
 * ornament is only prepared during the walk and instantiated after it, so that a later
 * ornament's "every note at this date" collects the score's notes and none of the generated
 * ones. O(ornaments × notes at their dates + notes of `maps`).
 */
export function applyOrnaments(
  ornaments: readonly OrnamentEntry[],
  maps: readonly GenericMap[],
  expandOrnaments: boolean,
  report: Report,
): void {
  if (maps.length === 0) return;
  const notes = notesById(maps);
  const prepared: PreparedOrnament[] = [];
  // Built on first use, so that a document with no v3 ornament never walks the notes twice.
  let owners: ReadonlyMap<Element, GenericMap> | null = null;
  for (const entry of ornaments) {
    const od = replay(entry.ornament, report);
    if (entry.generatesNotes) {
      if (!expandOrnaments) continue;
      owners ??= noteOwners(maps);
      const one = prepareOrnament(od, notes, owners, report);
      if (one !== null) prepared.push(one);
    } else spreadOverScore(od, notes, maps, report);
  }
  // Every note-generating ornament, laid out now that the walk has seen all of them: the layout
  // needs a principal's ornaments together.
  if (owners !== null) instantiateOrnaments(prepared, owners, maps, report);
}

/** Every `<note>` of `maps` that has an id, by id; a later note of an id wins. O(notes). */
function notesById(maps: readonly GenericMap[]): ReadonlyMap<string, Element> {
  const notes = new Map<string, Element>();
  for (const map of maps)
    for (const { value: note } of map.getAllElementsOfType('note')) {
      const id = attribute('id', note);
      if (id !== null) notes.set(id.getValue(), note);
    }
  return notes;
}

/**
 * Run `od` over the score notes it targets. An id list in `@note.order` names them and fixes
 * their order; otherwise every note at the ornament's date is collected and sorted by pitch,
 * ascending or as `"descending pitch"` says. Either way the slots of the sequence are keys, not
 * notes: notes of one pitch at one date are struck once and share a slot (`unisons.ts`,
 * PARITY.md §1), and a named note brings the unison partners the list does not name into its
 * slot. An ornament over score notes takes this path whatever generation its def is written in:
 * `chordSpacing` resolves a v3 frame against the principal, its `@noteid`, else the first note
 * of the sequence. O(notes at the date + named notes).
 */
function spreadOverScore(
  od: Ornament,
  notes: ReadonlyMap<string, Element>,
  maps: readonly GenericMap[],
  report: Report,
): void {
  const chordSequence = chordsOf(od, notes, maps);
  if (chordSequence === null) return;
  const spacing = chordSpacing(od, chordPrincipal(od, notes, chordSequence, report), report);
  // Generated notes would go into the first map, whatever part the principals came from — the
  // reference's choice; an ornament over score notes generates none.
  const primary = elementAt(maps, 0, 'ornamentation target');
  for (const note of applyOrnament(od, chordSequence, spacing).flat()) primary.addElement(note);
}

/** The chords `od` spreads, in order, or null where it spreads none. */
function chordsOf(
  od: Ornament,
  notes: ReadonlyMap<string, Element>,
  maps: readonly GenericMap[],
): Element[][] | null {
  let direction = 1; // 1 ascending pitch, -1 descending
  if (od.noteOrderText !== null)
    switch (od.noteOrderText.trim()) {
      case 'ascending pitch':
        break;
      case 'descending pitch':
        direction = -1;
        break;
      default:
        if (od.noteOrder === null || od.noteOrder.length === 0) return null;
        return listedUnisonChords(
          filterMap(od.noteOrder, (ref) => notes.get(ref) ?? null),
          maps,
        );
    }
  const notesAtDate = maps.flatMap((map) =>
    filterMap(map.getAllElementsAt(od.date), ({ value }) =>
      value.getLocalName() === 'note' ? value : null,
    ),
  );
  if (notesAtDate.length === 0) return null;
  const chords = unisonChords(notesAtDate);
  const pitchOf = (chord: readonly Element[]) =>
    parseFloat(getAttributeValue('midi.pitch', elementAt(chord, 0, 'chord')));
  return chords.sort((a, b) => Math.sign(pitchOf(a) - pitchOf(b)) * direction);
}

/**
 * The ornament at entry `index` of `map` as {@link ornamentOf} reads it, under the style the
 * nearest `<style>` switch at or before it names, looked up in `scope`'s environment and then
 * the global one; null where the entry is no `<ornament>` with a `@name.ref` that style defines.
 *
 * Precondition: `index` is an entry index of `map`'s ordered entries. O(entries + styles).
 */
export function ornamentAt(
  map: MapRecord,
  scope: RenderScope,
  index: number,
  report: Report,
): Ornament | null {
  const { entries, styleNames } = mapReadingOf(map);
  const { instruction, date } = elementAt(entries, index, 'ornamentation entry');
  if (instruction.kind !== 'ornament' || instruction.nameRef === null) return null;
  const style = styleDefinitions(
    scope,
    'ornamentation',
    optionAt(styleNames, index, 'style in scope'),
    report,
  );
  const definition = style === null ? undefined : style.get(instruction.nameRef);
  return definition === undefined ? null : ornamentOf(instruction, date, definition, report);
}
