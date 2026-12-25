import { Element, Attribute } from '../xml/XomTypes.js';
import { accidString2decimal, pname2midi } from '../music/pitch.js';
import { extractAllIntegersFromString } from '../music/text.js';
import { numberIn } from '../supplementary/number.js';
import {
  allChildElements,
  attribute,
  descendantElements,
  firstChildElement,
  firstChildElementOf,
  requireAttributeValue,
  requireParentElement,
  getAttributeValue,
  getNextSiblingElement,
  parentElement,
} from '../xml/tree.js';
import { MissingNodeError } from '../xml/errors.js';
import { InstrumentsDictionary } from '../midi/InstrumentsDictionary.js';
import { Mei } from './Mei.js';
import type { MsmRead } from '../msm/record/xml.js';
import { deleteEmptyMaps } from '../msm/record/prune.js';
import {
  attributeNamed,
  childNamed,
  childrenNamed,
  copyIdInto,
  deepCopy,
  descendantsWhere,
  draftOf,
  foundAttribute,
  frozenMsm,
  insertByDate,
  lastFirstWhere,
  newDraft,
  newMsmDraft,
  newPartDraft,
  removeAttribute,
  removeChild,
  requireAttribute,
  requireChild,
  requireValue,
  setAttribute,
  setXmlId,
  shallowCopy,
  valueNamed,
  xmlIdOf,
  XML_NAMESPACE,
  type Draft,
  type MsmDraft,
} from './msmDraft.js';
import { v4 as uuidv4 } from 'uuid';
import {
  discard,
  firstPresent,
  foldl,
  head,
  isNonEmpty,
  last,
  mapPresent,
  normalize,
  orDefault,
  type Report,
} from '../prelude/index.js';
import { elementAt, filterMap, find, findLast, lowerBoundBy } from '../prelude/seq.js';
import {
  adoptAccidentals,
  graceSlots,
  noteIdsOf,
  resolveGraceGroups,
  type GraceGroup,
  type PendingGraceGroup,
  type PendingGraceNote,
  type Spelling,
} from './graceNotes.js';

/**
 * The circle of fifths as `[midi.pitch, pitchname]` pairs, sharpwards and flatwards — the
 * accidentals a key signature carries, in the order it accumulates them.
 *
 * `makeKeySignature` takes the first `|accidCount|` entries of one of these, so the order is
 * the whole content: F♯ C♯ G♯ D♯ A♯ E♯ B♯ going sharpwards, B♭ E♭ A♭ D♭ G♭ C♭ F♭ going
 * flatwards. The flatward list is the sharpward one reversed, written out rather than derived
 * so that reading either one against a key-signature table needs no mental step.
 */
const CIRCLE_OF_FIFTHS_SHARPWARD = [
  [5, 'F'],
  [0, 'C'],
  [7, 'G'],
  [2, 'D'],
  [9, 'A'],
  [4, 'E'],
  [11, 'B'],
] as const;

const CIRCLE_OF_FIFTHS_FLATWARD = [
  [11, 'B'],
  [4, 'E'],
  [9, 'A'],
  [2, 'D'],
  [7, 'G'],
  [0, 'C'],
  [5, 'F'],
] as const;

/**
 * What the walker does with an element once its handler has run. `'done'` means the element is
 * finished — either it was ignored, or its handler took over the descent itself; `'descend'`
 * means the walker recurses into its children.
 *
 * The set of `'descend'` elements is exactly the set whose children reach the converter through
 * the generic path, so moving an element between the two silently changes what gets converted.
 */
type Traversal = 'done' | 'descend';

/**
 * Where a control event's span ends, as far as the walk can tell when it meets the event:
 * - `date`: at this tick;
 * - `laterMeasure`: at `beat` of the measure `measures` measures on, from a `tstamp2` of the
 *   form `<measures>m+<beat>` with `measures` other than `0`;
 * - `element`: after the element `endid` names, written `#<id>`;
 * - `open`: the event states no end.
 */
type SpanEnd =
  | { readonly kind: 'date'; readonly date: number }
  | { readonly kind: 'laterMeasure'; readonly measures: number; readonly beat: string }
  | { readonly kind: 'element'; readonly endid: string }
  | { readonly kind: 'open' };

/** When a control event starts, in ticks, and where its span ends. */
interface ControlEventTiming {
  readonly date: number;
  readonly end: SpanEnd;
}

/** An MSM span entry whose end lies `measures` measures on, at `beat`. */
interface PendingMeasureEnd {
  readonly entry: Draft;
  readonly measures: number;
  readonly beat: string;
}

/** The clock of a part opened outside any measure, and of the walk before any movement. */
const OPENING_TICK = 0;

/** the greatest tick among `clocks`, or `floor` if none is greater. O(n). */
function latestTick(floor: number, clocks: Iterable<number>): number {
  return foldl(clocks, floor, (latest, tick) => (latest < tick ? tick : latest));
}

/**
 * The movement being converted: the MSM being filled, the `meiHead` `work` this `mdiv` claims,
 * the clocks of the walk through it, and the work it defers. Ambient context for everything below
 * the `mdiv`, and nothing in it outlives the `mdiv`.
 *
 * The deferred work exists because MEI lets an element refer forward: an `accid` applies to notes
 * that come later in the measure, a `tstamp2` or `endid` closes a span whose end has not been
 * walked yet, a `syl` belongs to the MSM note made after it, and a grace group's principal is
 * known only once the movement is walked. Each list is drained at a defined point, named on it.
 *
 * `work` is set only when the `mdiv` claims one by `@decls` or matches one by `@n`, and it
 * supplies the movement's fallback `<meter>`. It has to be per-movement for that reason: a value
 * carried over from the previous `mdiv` would serve that movement's defaults to this one.
 *
 * Invariant: `clocks` has an entry for every part of `msm`; {@link Mei2MsmConverter.makePart}
 * creates both together.
 */
interface MovementContext {
  /** the MSM being filled */
  readonly msm: MsmDraft;
  /** the `meiHead` `work` this movement claims, or null if it claims none */
  readonly work: Element | null;
  /**
   * every `note`, `chord` and `rest` of the `mdiv` that has an `xml:id`, by that id: what
   * `startid` and `plist`, and the `endid` of a tie, resolve against; see {@link eventsById}
   */
  readonly events: ReadonlyMap<string, Element>;
  /** each MSM part's running clock, in ticks */
  readonly clocks: Map<Draft, number>;
  /**
   * the tick each bar met so far starts at. A `measure` that stands for several bars, as one with
   * a `multiRest`, `mRpt2` or `multiRpt` does, has the start of each
   */
  readonly barStarts: Set<number>;
  /** the tick each walked MEI `layer` ended at; see {@link Mei2MsmConverter.processLayer} */
  readonly layerEnds: Map<Element, number>;
  /**
   * MSM span entries waiting for the element their `endid` names, by that `endid`, in the order
   * they were met; see {@link Mei2MsmConverter.checkEndid}
   */
  readonly pendingElementEnds: Map<string, Draft[]>;
  /** MSM span entries waiting for the measure their `tstamp2` names; counted down per measure */
  readonly pendingMeasureEnds: PendingMeasureEnd[];
  /**
   * the accidentals met since the last staff or measure boundary, which apply to later notes on
   * the same line or space; emptied at each of those boundaries
   */
  readonly accidentals: BarAccidental[];
  /**
   * the MSM and the grace notes met since then that state no accidental of their own, which one of
   * another layer may still reach; settled and emptied when the walk leaves the staff
   * ({@link Mei2MsmConverter.shareAccidentals})
   */
  readonly unstated: Map<Draft | PendingGraceNote, UnstatedNote>;
  /**
   * the `midi.pitch` an MSM note had before an accidental of another layer changed it: what a note
   * tied to it over the barline, which states no accidental either, has too
   */
  readonly pitchBefore: Map<Draft, string>;
  /** the `lyrics` made from the `syl`s met since the last MSM note, which the next one takes */
  readonly lyrics: Draft[];
  /** the grace groups met so far, resolved once the walk of the `mdiv` is over */
  readonly pendingGraces: PendingGraceGroup[];
  /** how many `ending`s have been met so far; it numbers the markers of the next one */
  endingsMet: number;
}

/** An accidental written in a bar. */
interface BarAccidental {
  /** the `accid`, or the note with an `@accid`; its `@pname` and `@oct` are its line or space */
  readonly element: Element;
  readonly date: number;
  /** the layer it stands in, null outside any */
  readonly layer: Element | null;
}

/** A note's sounding pitch, and what {@link Mei2MsmConverter.computePitch} took it from. */
interface PitchReading {
  readonly spelling: Spelling;
  readonly pname: string;
  readonly oct: number;
  /** the semitones it is transposed by */
  readonly trans: number;
  /** whether the note states its accidental itself */
  readonly stated: boolean;
  /** the accidental earlier in its layer it takes its alteration from, or null */
  readonly carried: BarAccidental | null;
}

/** A note that states no accidental of its own. */
interface UnstatedNote {
  readonly element: Element;
  readonly reading: PitchReading;
  readonly date: number;
  readonly layer: Element | null;
}

/**
 * Every `note`, `chord` and `rest` below `mdiv` that has an `xml:id`, by that id.
 *
 * [knowledge] The index is built before the walk because MEI references point forward as readily
 * as backward: {@link Mei2MsmConverter.computeControlEventTiming} has to find notes the walk has
 * not reached yet. It is last-one-wins in document order, so two elements sharing an id resolve to
 * the later one, as in meico, whose index holds no rests: a tuplet span starts on one as readily
 * as on a note.
 *
 * O(n) in the size of `mdiv`'s subtree.
 */
function eventsById(mdiv: Element): Map<string, Element> {
  const nodes = descendantElements(mdiv, (element) => {
    const name = element.getLocalName();
    return (
      (name === 'note' || name === 'chord' || name === 'rest') &&
      element.getAttribute('id', 'http://www.w3.org/XML/1998/namespace') !== null
    );
  });
  return new Map(nodes.map((node) => [getAttributeValue('id', node), node]));
}

/**
 * The note, chord or rest the control event `event` starts at: the one its `@startid` names, else
 * the first its `@plist` does; null where it states neither or none of them has that id.
 * O(references).
 */
function startOf(event: Element, ctx: WalkContext): Element | null {
  const stated = firstPresent(event.getAttributeValue('startid'), event.getAttributeValue('plist'));
  if (stated === null) return null;
  // A `split` always yields at least one part, so index 0 is in range for any string.
  const references = stated.trim().replace(/#/g, '').split(/\s+/);
  const id = elementAt(references, 0, 'a startid/plist reference list');
  return requireMovement(ctx).events.get(id) ?? null;
}

/**
 * The first `<instrDef>` in `staffDef`, else the one of the nearest `<staffGrp>` around it that has
 * one as a child; null where neither has. O(descendants of `staffDef` + depth).
 */
function instrDefOf(staffDef: Element): Element | null {
  const [own] = descendantElements(staffDef, (e) => e.getLocalName() === 'instrDef');
  if (own !== undefined) return own;
  for (let e = parentElement(staffDef); e?.getLocalName() === 'staffGrp'; e = parentElement(e)) {
    const shared = firstChildElement('instrDef', e);
    if (shared !== null) return shared;
  }
  return null;
}

/**
 * The MIDI value `text` states in MEI's `data.MIDIVALUE`, zero-based: `"0"` to `"127"`, or, with
 * a trailing `o`, one-based, `"1o"` to `"128o"`; null where it is neither.
 */
function midiValueOf(text: string): number | null {
  if (!/^\d+o?$/.test(text)) return null;
  const value = text.endsWith('o') ? parseInt(text) - 1 : parseInt(text);
  return value >= 0 && value <= 127 ? value : null;
}

/** What a `staff` names its part by: `@def`, else `@n`; the empty string where it states neither. */
function staffReferenceOf(staff: Element): string {
  return firstPresent(staff.getAttributeValue('def'), staff.getAttributeValue('n')) ?? '';
}

/**
 * Where in the MEI the walk currently is: the movement being filled, plus the part, layer,
 * measure and chord enclosing the element being converted. Threaded down
 * {@link Mei2MsmConverter.convertElement}, so a method that takes `ctx` reads its enclosing
 * context and a method that does not, does not.
 *
 * Every field is `readonly` and the record is never mutated: a descent builds a new one
 * (`{ ...ctx, part: … }`) and passes it no further than the subtree it belongs to, which is why
 * nothing has to be put back on the way out. One record is allocated per staff, layer, measure
 * and chord, none per note.
 */
interface WalkContext {
  /**
   * the movement being filled, or null before any `mdiv` has been entered
   *
   * {@link Mei2MsmConverter.getMidiTime} and {@link Mei2MsmConverter.processReh} branch
   * on the null: a `body` is walked before any movement exists, and an element outside every
   * `mdiv` still reaches the dispatch table.
   */
  readonly movement: MovementContext | null;
  /** the MSM `part` being filled, or null outside any staff */
  readonly part: Draft | null;
  /** the MEI `layer` being walked, or null outside any voice */
  readonly layer: Element | null;
  /** the tick the MEI `measure` being walked starts at, or null between measures */
  readonly measureStart: number | null;
  /** the MEI `chord` being walked, or null for a note that stands alone */
  readonly chord: Element | null;
}

/**
 * The context of an element that no movement, part, layer, measure or chord encloses.
 * {@link Mei2MsmConverter.convertMovements} starts from it, walking a `body` whose children are
 * `mdiv`s; {@link Mei2MsmConverter.makeMovement} starts each movement from
 * `{ ...NOTHING_OPEN, movement }`.
 */
const NOTHING_OPEN: WalkContext = {
  movement: null,
  part: null,
  layer: null,
  measureStart: null,
  chord: null,
};

/**
 * The movement the walk is inside. Null here is a broken invariant rather than an outcome:
 * every caller of this is below a handler `makeMovement` dispatched. The two places where an
 * absent movement is a real outcome — {@link Mei2MsmConverter.getMidiTime} and
 * {@link Mei2MsmConverter.processReh} — branch on `ctx.movement === null` themselves.
 */
function requireMovement(ctx: WalkContext): MovementContext {
  if (ctx.movement === null)
    throw new MissingNodeError('no MSM movement is currently being converted');
  return ctx.movement;
}

/**
 * The global map `name` of the MSM movement being filled, or null if it holds no such map.
 * Several callers hand the result straight to {@link addToMap}, which treats a null map as
 * "nowhere to add".
 */
function globalDatedMap(ctx: WalkContext, name: string): Draft | null {
  return datedMap(requireMovement(ctx).msm.global, name);
}

/** {@link globalDatedMap} for the callers that read or write the map; see {@link requireDatedMap} */
function requireGlobalDatedMap(ctx: WalkContext, name: string): Draft {
  return requireDatedMap(requireMovement(ctx).msm.global, name);
}

/**
 * The MSM part the walk is inside. `part` is null until a `staff` or `staffDef` opens one, but
 * every handler that comes here was dispatched from below the element that set it, so an empty
 * cursor is a broken invariant and not an outcome. Where it is an outcome the caller branches
 * on `ctx.part === null` directly instead.
 */
function requirePart(ctx: WalkContext): Draft {
  if (ctx.part === null) throw new MissingNodeError('the walk is not inside a part');
  return ctx.part;
}

/** the `dated/<name>` map of the MSM part the walk is inside; see {@link datedMap} */
function partDatedMap(ctx: WalkContext, name: string): Draft | null {
  return datedMap(requirePart(ctx), name);
}

/** {@link partDatedMap} for the callers that read or write the map; see {@link requireDatedMap} */
function requirePartDatedMap(ctx: WalkContext, name: string): Draft {
  return requireDatedMap(requirePart(ctx), name);
}

/**
 * One entry of {@link Mei2MsmConverter.ELEMENT_HANDLERS}.
 *
 * Handlers are free functions rather than methods so the table can be a single static value;
 * they receive the converter explicitly because the conversion's output state — the movement
 * being filled, the deferred work lists — lives there. Where the walk *is* is the third
 * parameter: see {@link WalkContext}.
 */
type ElementHandler = (c: Mei2MsmConverter, e: Element, ctx: WalkContext) => Traversal;

/**
 * The map `name` of an MSM global or part environment, or null if it holds no such map. Most
 * callers pass the result straight to {@link addToMap}, whose contract already includes "null
 * map, nothing to do".
 */
function datedMap(environment: Draft, name: string): Draft | null {
  return childNamed(environment, name);
}

/**
 * {@link datedMap} for the callers that go on to read or write the map, where its absence is a
 * broken skeleton rather than an outcome.
 *
 * `newMsmDraft` gives the global environment a `timeSignatureMap`, `keySignatureMap`,
 * `markerMap`, `sectionMap`, `phraseMap`, `sequencingMap`, `pedalMap` and `miscMap`, and
 * `newPartDraft` gives every part the same set minus `sectionMap` plus `score`. Those are the
 * only names asked for here, and the empty ones are not pruned until `msmCleanup` runs at the
 * very end of the conversion, after every read below.
 */
function requireDatedMap(environment: Draft, name: string): Draft {
  return requireChild(environment, name);
}

/** Insert `entry` into `map` by its date ({@link insertByDate}); nothing where `map` is null. */
function addToMap(entry: Draft, map: Draft | null): void {
  if (map !== null) insertByDate(entry, map);
}

/**
 * MEI's `@label`, else its `@n`, else null — the readable name of a structural element, the
 * preference `phrase` and `section` both take.
 *
 * `ending` is deliberately not routed through here: {@link processEnding} prefers `@n` over
 * `@label`, the other way round, and that order decides which ending a `goto` names.
 */
function labelOrN(ofThis: Element): string | null {
  return firstPresent(ofThis.getAttributeValue('label'), ofThis.getAttributeValue('n'));
}

/**
 * The `marker`s of an MSM `sequencingMap` whose `@message` satisfies `accepts`, in document
 * order. A marker without a message is not one of them. O(n) in the map's size.
 */
function markers(sequencingMap: Draft, accepts: (message: string) => boolean): Draft[] {
  return descendantsWhere(sequencingMap, (e) => {
    if (e.localName !== 'marker') return false;
    const message = valueNamed(e, 'message');
    return message !== null && accepts(message);
  });
}

/** the tick `part`, a part of the movement `ctx` is in, has reached ({@link MovementContext}) */
function partClock(ctx: WalkContext, part: Draft): number {
  const clock = requireMovement(ctx).clocks.get(part);
  if (clock === undefined) throw new MissingNodeError('an MSM part without a clock');
  return clock;
}

/** set the clock of `part`, a part of the movement `ctx` is in */
function setPartClock(ctx: WalkContext, part: Draft, ticks: number): void {
  requireMovement(ctx).clocks.set(part, ticks);
}

/** move the clock of `part` forward by `ticks` */
function advancePartClock(ctx: WalkContext, part: Draft, ticks: number): void {
  setPartClock(ctx, part, partClock(ctx, part) + ticks);
}

/**
 * Whether a map entry applies to the layer `layerId`: it names no layer, or exactly this one.
 * Stricter than {@link Mei2MsmConverter.isSameLayer}, which reads `@layer` as a list.
 */
function namesNoOtherLayer(entry: Draft, layerId: string): boolean {
  const layer = valueNamed(entry, 'layer');
  return layer === null || layer === layerId;
}

/**
 * The `dur.default` or `oct.default` in force for the layer `layerId`: the last such entry of
 * the part's `miscMap` that names no other layer, where the part's map holds any entry of that
 * kind; otherwise the same search over the global `miscMap`. Null when the walk is in no part,
 * or no entry applies. O(entries of that kind).
 *
 * [knowledge] A part with defaults for other layers only hides the global ones from this layer;
 * that is the reference's lookup.
 */
function defaultInForce(
  ctx: WalkContext,
  kind: 'dur.default' | 'oct.default',
  layerId: string,
): Draft | null {
  if (ctx.part === null) return null;
  let entries = childrenNamed(requirePartDatedMap(ctx, 'miscMap'), kind);
  if (entries.length === 0) entries = childrenNamed(requireGlobalDatedMap(ctx, 'miscMap'), kind);
  return findLast(entries, (entry) => namesNoOtherLayer(entry, layerId));
}

/** the last `keySignature` of `map` that names no other layer than `layerId`, or null */
function keySignatureInForce(map: Draft | null, layerId: string): Draft | null {
  if (map === null) return null;
  return findLast(childrenNamed(map, 'keySignature'), (k) => namesNoOtherLayer(k, layerId));
}

/** whether a dated MSM entry starts after `now`; one without a `date` never does */
function startsAfter(entry: Draft, now: number): boolean {
  const date = valueNamed(entry, 'date');
  return date !== null && parseFloat(date) > now;
}

/** whether a dated MSM entry has ended by `now`; one without a `date.end` never does */
function hasEnded(entry: Draft, now: number): boolean {
  const end = valueNamed(entry, 'date.end');
  return end !== null && parseFloat(end) <= now;
}

/**
 * `total` plus the `transposition` of `miscMap` in force at `now` for `layerId`: the last one
 * that has started and applies to the layer. `transposition`s replace one another and carry no
 * end; {@link Mei2MsmConverter.processScoreDef} and
 * {@link Mei2MsmConverter.processStaffDef} write them. O(entries).
 */
function addTranspositionInForce(
  total: number,
  miscMap: Draft,
  now: number,
  layerId: string,
): number {
  const inForce = findLast(
    childrenNamed(miscMap, 'transposition'),
    (t) => !startsAfter(t, now) && Mei2MsmConverter.isSameLayer(t, layerId),
  );
  return inForce === null ? total : total + parseFloat(requireValue(inForce, 'semi'));
}

/**
 * `total` plus every `addTransposition` of `miscMap` in force at `now` for `layerId`: started,
 * not ended, and applying to the layer. They stack, which is what lets an octave line sound on
 * top of an instrument's transposition. O(entries).
 *
 * [knowledge] Added last entry first: floating-point addition is not associative, and the
 * reference sums in that order.
 */
function addStackedTranspositions(
  total: number,
  miscMap: Draft,
  now: number,
  layerId: string,
): number {
  return foldl(childrenNamed(miscMap, 'addTransposition').reverse(), total, (sum, t) =>
    !startsAfter(t, now) && !hasEnded(t, now) && Mei2MsmConverter.isSameLayer(t, layerId)
      ? sum + parseFloat(requireValue(t, 'semi'))
      : sum,
  );
}

/**
 * The pitch written on `pname` in octave `oct`, altered by `alteration` and transposed by `trans`
 * semitones, and its spelling, which a transposition respells: with sharps upwards, with flats
 * downwards. Null where `pname` is no pitch name.
 */
function spellingOf(
  pname: string,
  oct: number,
  alteration: number,
  trans: number,
): Spelling | null {
  const initialPitch = pname2midi(pname);
  if (initialPitch === -1.0) return null;
  const pitch = initialPitch + 12 * (oct + 1) + alteration + trans;

  const p1 = Math.floor(initialPitch + 12 * oct + trans);
  const p2 = ((p1 % 12) + 12) % 12;
  const outputOct = (p1 - p2) / 12 - 1;
  let outputAcc = alteration;
  let pitchname = pname;
  if (trans !== 0) {
    switch (p2) {
      case 0:
        pitchname = 'c';
        break;
      case 1:
        if (trans > 0) {
          pitchname = 'c';
          outputAcc += 1;
        } else {
          pitchname = 'd';
          outputAcc -= 1;
        }
        break;
      case 2:
        pitchname = 'd';
        break;
      case 3:
        if (trans > 0) {
          pitchname = 'd';
          outputAcc += 1;
        } else {
          pitchname = 'e';
          outputAcc -= 1;
        }
        break;
      case 4:
        pitchname = 'e';
        break;
      case 5:
        pitchname = 'f';
        break;
      case 6:
        if (trans > 0) {
          pitchname = 'f';
          outputAcc += 1;
        } else {
          pitchname = 'g';
          outputAcc -= 1;
        }
        break;
      case 7:
        pitchname = 'g';
        break;
      case 8:
        if (trans > 0) {
          pitchname = 'g';
          outputAcc += 1;
        } else {
          pitchname = 'a';
          outputAcc -= 1;
        }
        break;
      case 9:
        pitchname = 'a';
        break;
      case 10:
        if (trans > 0) {
          pitchname = 'a';
          outputAcc += 1;
        } else {
          pitchname = 'b';
          outputAcc -= 1;
        }
        break;
      case 11:
        pitchname = 'b';
        break;
    }
  }
  return { pitch, pitchname, accidentals: outputAcc, octave: outputOct };
}

/** Write `spelling` onto the MSM note `note`, over any it has. */
function writeSpelling(note: Draft, spelling: Spelling): void {
  setAttribute(note, 'midi.pitch', String(spelling.pitch));
  setAttribute(note, 'pitchname', spelling.pitchname);
  setAttribute(note, 'accidentals', String(spelling.accidentals));
  setAttribute(note, 'octave', String(spelling.octave));
}

/** Whether the note or `accid` `element` is written on `pname` in octave `oct`. */
function isAt(element: Element, pname: string, oct: number): boolean {
  const octave = element.getAttributeValue('oct');
  return (
    element.getAttributeValue('pname') === pname && octave !== null && parseFloat(octave) === oct
  );
}

/** What the note or `accid` `element` alters by: its `@accid.ges`, else its `@accid`, else ''. */
function accidentalOf(element: Element): string {
  return (
    firstPresent(element.getAttributeValue('accid.ges'), element.getAttributeValue('accid')) ?? ''
  );
}

/**
 * The spelling the accidentals of the other layers give `note`: that of the last one on its line
 * or space at or before its date, where that is later than the one of its own layer in force. Null
 * where there is none. O(accidentals).
 */
function spellingFromOtherLayers(
  note: UnstatedNote,
  accidentals: readonly BarAccidental[],
): Spelling | null {
  const { pname, oct, trans, carried } = note.reading;
  // The line or space is the written octave's, not that of an `@oct.ges`.
  const written = mapPresent(note.element.getAttributeValue('oct'), parseFloat) ?? oct;
  const since = carried === null ? Number.NEGATIVE_INFINITY : carried.date;
  const reaching = accidentals.filter(
    ({ element, date, layer }) =>
      layer !== note.layer && date > since && date <= note.date && isAt(element, pname, written),
  );
  if (!isNonEmpty(reaching)) return null;
  const latest = foldl(reaching, head(reaching), (a, b) => (b.date >= a.date ? b : a));
  const text = accidentalOf(latest.element);
  return text === '' ? null : spellingOf(pname, oct, accidString2decimal(text), trans);
}

/**
 * Remove the entries of an MSM map dated at or after `date`.
 *
 * Precondition: the map's entries are in non-decreasing `date` order, as {@link addToMap}
 * keeps them. O(n).
 */
function eraseFrom(map: Draft, date: number): void {
  const from = lowerBoundBy(map.children, (e) => parseFloat(requireValue(e, 'date')), date);
  map.children.splice(from);
}

/** A `<timeSignature>` at `date`, as meico's `Msm.makeTimeSignature` writes one with no id. */
function timeSignatureEntry(date: number, numerator: number, denominator: number): Draft {
  const entry = newDraft('timeSignature');
  setAttribute(entry, 'date', String(date));
  setAttribute(entry, 'numerator', String(numerator));
  setAttribute(entry, 'denominator', String(denominator));
  return entry;
}

/** the last `timeSignature` of an MSM `timeSignatureMap`, or null if it holds none */
function lastTimeSignature(map: Draft): Draft | null {
  const timeSignatures = childrenNamed(map, 'timeSignature');
  return isNonEmpty(timeSignatures) ? last(timeSignatures) : null;
}

/** element without effect on the sounding result: skipped whole, not descended into */
const IGNORE: ElementHandler = () => 'done';

/** structural wrapper with no meaning of its own: nothing to do but walk its children */
const DESCEND: ElementHandler = () => 'descend';

/** The settings of one MEI → MSM conversion; see {@link convertMei}. */
export interface MeiConversionSettings {
  /**
   * Pulses per quarter note: a floor, raised to {@link Mei.computeMinimalPPQ} when this grid
   * could not give the shortest note of the source a whole number of ticks.
   */
  readonly ppq: number;
  /** keep MIDI channel 10, the percussion channel, free when assigning channels to parts */
  readonly dontUseChannel10: boolean;
  /** convert the encoding as written, without performing the repeats its `expansion`s prescribe */
  readonly ignoreExpansions: boolean;
  /** strip the conversion's working attributes and helper elements from the MSM */
  readonly cleanup: boolean;
}

/** The settings meico converts with by default. */
export const DEFAULT_MEI_CONVERSION: MeiConversionSettings = {
  ppq: 720,
  dontUseChannel10: true,
  ignoreExpansions: false,
  cleanup: true,
};

/** One movement — one `mdiv` — of a converted MEI. */
export interface ConvertedMovement {
  /**
   * what the movement plays, in symbolic time: the MSM's record, and the layout `writeMsm` writes
   * it through, with what the record does not model
   */
  readonly msm: MsmRead;
  /** the MSM's `@title` */
  readonly title: string;
  /**
   * The grace notes `msm` leaves out, one per `graceGrp` or grace `chord`, in document order.
   *
   * MSM has no place for a note that takes no time, so the conversion skips them as meico does;
   * this is the record of what it skipped, for a caller that performs them as an MPM ornament,
   * whose note pool and `@noteid` this answers. See `src/mei/graceNotes.ts`.
   */
  readonly graces: readonly GraceGroup[];
}

/**
 * The movements of `mei`, one per `mdiv`, in the order the `mdiv`s are entered; [] if `mei` has
 * no `music/body`. `mei` is not modified. Settings left out are {@link DEFAULT_MEI_CONVERSION}'s.
 * Every element the conversion skips or repairs, and a raised `ppq`, goes to `report`.
 *
 * Visits every element of the preprocessed MEI once; what each visit costs is bounded by the
 * MSM maps it consults.
 */
export function convertMei(
  mei: Mei,
  settings: Partial<MeiConversionSettings> = {},
  report: Report = discard,
): ConvertedMovement[] {
  return new Mei2MsmConverter({ ...DEFAULT_MEI_CONVERSION, ...settings }, report).convertMovements(
    mei,
  );
}

/**
 * Converts MEI into MSM — the score, as written. Essentially all the musical knowledge in the
 * port lives here; {@link Mei} only owns the tree, and `src/mei/msmDraft.ts` the MSM it fills.
 *
 * It converts what is played, not how. The score's performance markings — `tempo`, `dynam`,
 * `artic`, `slur`, `arpeg`, the ornament signs — are skipped: espressivo applies an MPM that
 * comes from outside, and a transcription of the score's own markings is not one
 * (PARITY.md §9).
 *
 * One converter, one conversion: the object *is* the conversion's working state, so
 * {@link convertMovements} runs once per instance. {@link convertMei} is the entry point; it
 * makes the instance.
 *
 * ### The shape of the conversion
 *
 * {@link convertMovements} runs a fixed sequence:
 * 1. bail out unless there is a `music/body` to convert;
 * 2. copy the MEI document; everything after this works on the copy, so the caller's `Mei`
 *    is never modified;
 * 3. raise {@link ppq} if {@link Mei.computeMinimalPPQ} says this score needs a finer grid
 *    — and remember the original, because the field is restored at the end;
 * 4. preprocess the copy: resolve `copyof`/`sameas`, drop `rend`, resolve `expansion`s (unless
 *    `ignoreExpansions`) — see {@link Mei} for what each does;
 * 5. walk each `body` with {@link convertElement}, which is where the movements get built and
 *    pushed onto {@link movements};
 * 6. restore `ppq`, and freeze each movement's MSM into its record ({@link frozen}), cleaned
 *    of the conversion's scaffolding if `cleanup` is set.
 *
 * Step 5 is the recursive heart: {@link convertElement} looks every MEI element name up in
 * {@link ELEMENT_HANDLERS} and either handles it, descends into it, or skips it. Everything
 * else in this class is a handler for one of those elements (`processNote`,
 * `processMeasure`, …), a builder (`makeMovement`, `makePart`, …), or a shared computation
 * (`getMidiTime`, `computeDuration`, `computePitch`, …).
 *
 * ### Working state: what is a parameter and what is a field
 *
 * - Where the walk is — the part, layer, measure and chord — is {@link WalkContext}, a
 *   parameter threaded down {@link convertElement}, so a method that depends on the enclosing
 *   part says so in its signature.
 * - Which movement is being filled is {@link MovementContext}, reached through
 *   {@link WalkContext.movement}: built once per `mdiv` and read by everything below it. It holds
 *   all the state of the walk through that `mdiv` — the parts' clocks and the work deferred
 *   because MEI refers forward — so nothing of one movement can reach the next.
 * - Each part's running clock is a tick in {@link MovementContext.clocks}, advanced
 *   by `processNote`/`processChord`/`processRest` and reconciled per measure and per layer.
 *   {@link getMidiTime} is the one reader.
 * - What stays a field belongs to the whole conversion: the settings, the preprocessed copy of
 *   the MEI, the tick grid, and the movements made so far.
 *
 * ### Parity constraints
 *
 * All timing, duration and pitch arithmetic is compared byte-for-byte against Java-generated
 * MSM/MPM/MIDI references. Expression order, `parseFloat`/`parseInt` choices and rounding are
 * therefore frozen, as is the order in which {@link addUUID} is called. The element dispatch is
 * equally frozen: the {@link Traversal} each {@link ELEMENT_HANDLERS} entry returns encodes
 * which elements are descended into, and moving an element between the traversal groups changes
 * what gets visited.
 *
 * Port of `meico.mei.Mei2MsmConverter`.
 * @author Axel Berndt
 */
export class Mei2MsmConverter {
  private mei: Mei | null = null;
  private readonly ignoreExpansions: boolean;
  private readonly cleanup: boolean;
  private readonly report: Report;

  /** the tick grid; raised during {@link convertMovements} if the source needs finer resolution */
  protected ppq: number;
  protected readonly dontUseChannel10: boolean;

  /**
   * the movements entered so far, in the order their `mdiv`s were entered: each one's MSM as the
   * walk fills it, and its grace groups, resolved once its `mdiv` is walked
   */
  private readonly movements: { readonly msm: MsmDraft; readonly graces: GraceGroup[] }[] = [];

  /** the MEI being converted, set by {@link convertMovements} before anything below it runs */
  private requireMei(): Mei {
    if (this.mei === null) throw new MissingNodeError('no MEI is currently being converted');
    return this.mei;
  }

  /** a converter with the given settings, reporting what it skips or repairs to `report` */
  constructor(settings: MeiConversionSettings, report: Report) {
    this.ppq = settings.ppq;
    this.dontUseChannel10 = settings.dontUseChannel10;
    this.ignoreExpansions = settings.ignoreExpansions;
    this.cleanup = settings.cleanup;
    this.report = report;
  }

  /**
   * The conversion of `source`, one {@link ConvertedMovement} per `mdiv`, in the order the
   * `mdiv`s were entered; [] if `source` has no `music/body`. `source` is not modified.
   *
   * Precondition: this converter has not converted before (see the class comment). Prefer
   * {@link convertMei}, which makes a converter per call.
   */
  convertMovements(source: Mei): ConvertedMovement[] {
    const music = source.getMusic();
    if (music === null || music.getFirstChildElement('body', music.getNamespaceURI()) === null)
      return [];

    // [knowledge] Everything below works on a private copy: preprocessing rewrites the tree and
    // the walk writes its working attributes (`date`, `pnum`, `tie`, …) onto MEI elements, and
    // `source` belongs to the caller.
    this.mei = new Mei(source.getDocument().copy());
    const file = source.getFile();
    if (file !== null) this.mei.setFile(file);

    const minPPQ = this.mei.computeMinimalPPQ();
    const originalPPQ = this.ppq;
    if (minPPQ > this.ppq) {
      this.ppq = minPPQ;
      this.report(
        `The specified pulses per quarter note resolution (ppq) is too coarse to capture the shortest duration values in the mei source with integer values. Using the minimal required resolution of ${this.ppq} instead`,
      );
    }

    this.mei.resolveCopyofs(this.report);
    this.mei.removeRendElements();
    if (!this.ignoreExpansions) this.mei.resolveExpansions();

    // Re-read rather than reusing `music`: that is the caller's element, and `resolveExpansions`
    // replaces the copy's `music` with a regularized one.
    const preprocessedMusic = this.mei.getMusic();
    if (preprocessedMusic === null)
      throw new MissingNodeError('preprocessing left the MEI without a music element');
    const bodies = preprocessedMusic.getChildElements('body', preprocessedMusic.getNamespaceURI());
    // A `body` holds `mdiv`s and each of those opens its own movement, so the walk starts
    // outside every cursor — see {@link NOTHING_OPEN}.
    for (let b = 0; b < bodies.size(); ++b) this.convertElement(bodies.get(b), NOTHING_OPEN);

    this.ppq = originalPPQ;

    return this.movements.map(({ msm, graces }) => ({
      msm: this.frozen(msm),
      title: requireValue(msm.root, 'title'),
      graces,
    }));
  }

  /**
   * The document `msm` drafts, made ({@link frozenMsm}): where {@link cleanup} is set, first
   * stripped of the conversion's scaffolding ({@link msmCleanup}) and then of the maps that
   * leaves empty, as meico's `Msm.deleteEmptyMaps` removes them. O(drafts + attributes).
   */
  private frozen(msm: MsmDraft): MsmRead {
    if (!this.cleanup) return frozenMsm(msm);
    Mei2MsmConverter.msmCleanup(msm);
    const { record, layout } = frozenMsm(msm);
    // [knowledge] After the freeze: the empty maps go from the record, and the layout keeps an
    // element for each, which no node of the record names and `writeMsm` leaves out.
    return { record: deleteEmptyMaps(record), layout };
  }

  /**
   * The element dispatch: MEI element name → what {@link convertElement} does with it.
   *
   * The {@link Traversal} each handler returns splits the 119 known elements four ways:
   * - {@link IGNORE} (53) — no effect on the sounding result: `clef`, `barline`, `annot`, …;
   * - {@link DESCEND} (17) — structural wrappers with no meaning of their own, whose children
   *   are the music: `score`, `staffGrp`, `beam`, `parts`, …;
   * - handler then `'done'` (37) — the handler took over the descent itself, so nothing below
   *   the element is visited by *this* loop: `processMeasure`, `processLayer`, `processNote`, …;
   * - handler then `'descend'` (10) — the handler annotates the element but still wants its
   *   children walked: `processKeySig`, `processScoreDef`, `processOctave`, …. `staffDef` is
   *   not among them: it is `'done'`, because it drives its own descent.
   *
   * Absence from this table is meaningful: an unknown element is skipped whole, not descended
   * into. The set of `'descend'` elements is exactly the set whose children reach the converter
   * through the generic path, so moving an element between the groups silently changes what
   * gets converted; in that sense the table is frozen against the Java reference.
   *
   * Two entries carry a condition rather than a fixed traversal: `chord` converts nothing of a
   * grace chord (`grace` attribute present), and `tuplet` descends only when
   * {@link processTuplet} reports it could not handle the tuplet itself. `bTrem`/`fTrem` are
   * routed to {@link processChord} because MEI models them as chord-like containers.
   *
   * The editorial-markup elements split along the same line: `add`, `corr`, `expan`, `orig`,
   * `reg`, `sic`, `subst`, `supplied` and `unclear` are descended into (their content is
   * music), while `abbr`, `damage` and `gap` are skipped.
   *
   * The performance signs — `tempo`, `dynam`, `hairpin`, `artic`, `slur`, `breath`, `arpeg`,
   * `trill`, `mordent`, `turn` — are all `IGNORE`. They say how the score is played, and the
   * performance comes from outside (PARITY.md §9).
   *
   * The null prototype is load-bearing. On a plain object literal the lookup below inherits
   * from `Object.prototype`, so an element named `valueOf`, `hasOwnProperty`, `isPrototypeOf`,
   * `propertyIsEnumerable`, `toLocaleString` or `__proto__` would resolve to a defined member,
   * fail the `undefined` test and be invoked — throwing, where an unknown element must be
   * skipped. `getLocalName()` strips namespaces, so that is reachable from foreign-namespace or
   * malformed content. `Object.create(null)` makes the lookup miss for every name that is not
   * one of the 119 own keys. The `satisfies` is load-bearing too: without it `Object.assign`
   * drops the contextual typing and all 96 arrow parameters become implicit `any`.
   */
  private static readonly ELEMENT_HANDLERS: Readonly<Record<string, ElementHandler | undefined>> =
    Object.assign(Object.create(null) as Record<string, ElementHandler | undefined>, {
      abbr: IGNORE,
      accid: (c, e, ctx) => {
        c.processAccid(e, ctx);
        return 'done';
      },
      add: DESCEND,
      anchorText: IGNORE,
      annot: IGNORE,
      app: (c, e, ctx) => {
        c.processApp(e, ctx);
        return 'done';
      },
      arpeg: IGNORE,
      artic: IGNORE,
      barline: IGNORE,
      beam: DESCEND,
      beamSpan: IGNORE,
      beatRpt: (c, e, ctx) => {
        c.processBeatRpt(e, ctx);
        return 'done';
      },
      bend: IGNORE,
      breath: IGNORE,
      bTrem: (c, e, ctx) => {
        c.processChord(e, ctx);
        return 'done';
      },
      caesura: IGNORE,
      choice: (c, e, ctx) => {
        c.processChoice(e, ctx);
        return 'done';
      },
      chord: (c, e, ctx) => {
        if (e.getAttribute('grace') !== null) {
          c.recordGraces(e, ctx);
          return 'done';
        }
        c.processChord(e, ctx);
        return 'done';
      },
      chordTable: IGNORE,
      clef: IGNORE,
      clefGrp: IGNORE,
      corr: DESCEND,
      curve: IGNORE,
      custos: IGNORE,
      damage: IGNORE,
      del: (c, e, ctx) => {
        c.processDel(e, ctx);
        return 'done';
      },
      dir: IGNORE,
      div: IGNORE,
      dot: (c, e) => {
        c.processDot(e);
        return 'done';
      },
      dynam: IGNORE,
      ending: (c, e, ctx) => {
        c.processEnding(e, ctx);
        return 'done';
      },
      expan: DESCEND,
      expansion: IGNORE,
      fermata: IGNORE,
      fTrem: (c, e, ctx) => {
        c.processChord(e, ctx);
        return 'done';
      },
      gap: IGNORE,
      gliss: IGNORE,
      // Converts nothing, as the reference converts nothing of it: the grace notes are only
      // recorded, for `ConvertedMovement.graces`. A grace chord outside a `graceGrp` is recorded by `chord`.
      graceGrp: (c, e, ctx) => {
        c.recordGraces(e, ctx);
        return 'done';
      },
      grpSym: IGNORE,
      hairpin: IGNORE,
      halfmRpt: (c, e, ctx) => {
        c.processHalfmRpt(e, ctx);
        return 'descend';
      },
      handShift: IGNORE,
      harm: IGNORE,
      harpPedal: IGNORE,
      incip: IGNORE,
      ineume: IGNORE,
      instrDef: IGNORE,
      instrGrp: IGNORE,
      keyAccid: IGNORE,
      keySig: (c, e, ctx) => {
        c.processKeySig(e, ctx);
        return 'descend';
      },
      label: IGNORE,
      layer: (c, e, ctx) => {
        c.processLayer(e, ctx);
        return 'done';
      },
      layerDef: (c, e, ctx) => {
        c.processLayerDef(e, ctx);
        return 'descend';
      },
      lb: IGNORE,
      lem: IGNORE,
      line: IGNORE,
      lyrics: DESCEND,
      // the one handler that takes no context: a movement starts from `NOTHING_OPEN`, so
      // whatever enclosed the `mdiv` is deliberately not carried into it
      mdiv: (c, e) => {
        c.makeMovement(e);
        return 'done';
      },
      measure: (c, e, ctx) => {
        c.processMeasure(e, ctx);
        return 'done';
      },
      mensur: IGNORE,
      meterSig: (c, e, ctx) => {
        c.processMeterSig(e, ctx);
        return 'descend';
      },
      meterSigGrp: DESCEND,
      midi: IGNORE,
      mordent: IGNORE,
      mRest: (c, e, ctx) => {
        c.processMeasureRest(e, ctx);
        return 'done';
      },
      mRpt: (c, e, ctx) => {
        c.processMRpt(e, ctx);
        return 'descend';
      },
      mRpt2: (c, e, ctx) => {
        c.processMRpt2(e, ctx);
        return 'descend';
      },
      mSpace: (c, e, ctx) => {
        c.processMeasureRest(e, ctx);
        return 'done';
      },
      multiRest: (c, e, ctx) => {
        c.processMultiRest(e, ctx);
        return 'done';
      },
      multiRpt: (c, e, ctx) => {
        c.processMultiRpt(e, ctx);
        return 'descend';
      },
      note: (c, e, ctx) => {
        c.processNote(e, ctx);
        return 'done';
      },
      octave: (c, e, ctx) => {
        c.processOctave(e, ctx);
        return 'descend';
      },
      oLayer: (c, e, ctx) => {
        c.processLayer(e, ctx);
        return 'done';
      },
      orig: DESCEND,
      ossia: IGNORE,
      oStaff: (c, e, ctx) => {
        c.processStaff(e, ctx);
        return 'done';
      },
      parts: DESCEND,
      part: DESCEND,
      pb: IGNORE,
      pedal: (c, e, ctx) => {
        c.processPedal(e, ctx);
        return 'done';
      },
      pgFoot: IGNORE,
      pgFoot2: IGNORE,
      pgHead: IGNORE,
      pgHead2: IGNORE,
      phrase: (c, e, ctx) => {
        c.processPhrase(e, ctx);
        return 'done';
      },
      proport: IGNORE,
      rdg: IGNORE,
      reg: DESCEND,
      reh: (c, e, ctx) => {
        c.processReh(e, ctx);
        return 'done';
      },
      rend: IGNORE,
      rest: (c, e, ctx) => {
        c.processRest(e, ctx);
        return 'done';
      },
      restore: (c, e) => {
        c.processRestore(e);
        return 'descend';
      },
      sb: IGNORE,
      scoreDef: (c, e, ctx) => {
        c.processScoreDef(e, ctx);
        return 'descend';
      },
      score: DESCEND,
      section: (c, e, ctx) => {
        c.processSection(e, ctx);
        return 'done';
      },
      sic: DESCEND,
      space: (c, e, ctx) => {
        c.processSpace(e, ctx);
        return 'done';
      },
      slur: IGNORE,
      stack: IGNORE,
      staff: (c, e, ctx) => {
        c.processStaff(e, ctx);
        return 'done';
      },
      staffDef: (c, e, ctx) => {
        c.processStaffDef(e, ctx);
        return 'done';
      },
      staffGrp: DESCEND,
      subst: DESCEND,
      supplied: DESCEND,
      syl: (c, e, ctx) => {
        c.processSyl(e, ctx);
        return 'done';
      },
      syllable: IGNORE,
      symbol: IGNORE,
      symbolTable: IGNORE,
      tempo: IGNORE,
      tie: (c, e, ctx) => {
        c.processTie(e, ctx);
        return 'done';
      },
      timeline: IGNORE,
      trill: IGNORE,
      tuplet: (c, e, ctx) => {
        if (c.processTuplet(e, ctx)) return 'done';
        return 'descend';
      },
      tupletSpan: (c, e, ctx) => {
        c.processTupletSpan(e, ctx);
        return 'done';
      },
      turn: IGNORE,
      unclear: DESCEND,
      uneume: IGNORE,
      verse: DESCEND,
    } satisfies Record<string, ElementHandler>);

  /**
   * The recursive heart: walks `root`'s children and hands each to its handler from
   * {@link ELEMENT_HANDLERS}, recursing only where the handler asks to descend.
   *
   * {@link checkEndid} runs *before* the dispatch and for *every* element, including the
   * ones with no handler at all, because any element may be the one a previously parked
   * `endid` was waiting for.
   */
  private convertElement(root: Element, ctx: WalkContext): void {
    const es = root.getChildElements();

    for (let i = 0; i < es.size(); ++i) {
      const e = es.get(i);

      this.checkEndid(e, ctx);

      const handler = Mei2MsmConverter.ELEMENT_HANDLERS[e.getLocalName()];
      if (handler === undefined) continue;
      if (handler(this, e, ctx) === 'descend') this.convertElement(e, ctx);
    }

    return;
  }

  /**
   * Start a new movement: build the MSM for one `mdiv`, install it as the current output, and
   * convert the mdiv's content.
   *
   * The title is the work title plus the mdiv's `n` and `label`, appended in that order. The
   * movement id is the mdiv's own id, or a fresh `meico_<uuid>`.
   *
   * Then it locates this mdiv's `work` element in `meiHead`: by `decls` reference if the mdiv
   * has one, else by matching `n`, and trivially if there is exactly one `work`. The movement
   * carries it so that {@link getCurrentTimeSignature} can fall back to the `work`'s `<meter>`.
   */
  private makeMovement(mdiv: Element): void {
    let titleString = this.requireMei().getTitle();
    const mdivN = mdiv.getAttribute('n');
    if (mdivN !== null) titleString += ` - ${mdivN.getValue()}`;
    const mdivLabel = mdiv.getAttribute('label');
    if (mdivLabel !== null) titleString += ` - ${mdivLabel.getValue()}`;

    const movementId = attribute('id', mdiv)?.getValue() ?? `meico_${uuidv4()}`;

    const msm = newMsmDraft(titleString, movementId, this.ppq);
    // Listed now, filled in after the walk: an `mdiv` nested in this one is a movement of its own
    // and comes after this one.
    const graces: GraceGroup[] = [];
    this.movements.push({ msm, graces });

    // find the corresponding work element in meiHead; all three branches below have a
    // "no match" path, so `work` stays null unless one of them matches
    let work: Element | null = null;
    const n = mdiv.getAttributeValue('n');
    const declsValue = mdiv.getAttributeValue('decls');
    const decls = declsValue === null ? null : declsValue.split(/\s+/);
    // `getMeiHead()` is null only for an empty MEI, which `convertMovements` has already ruled out;
    // the null arms below exist because `firstChildElement`'s typed overload does not take one.
    const meiHead = this.requireMei().getMeiHead();
    let workList = mapPresent(meiHead, (head) => firstChildElement('workList', head));
    if (workList === null && meiHead !== null) workList = firstChildElement('workDesc', meiHead);
    if (workList !== null) {
      const works = allChildElements(workList, 'work');
      switch (works.length) {
        case 0:
          break;
        case 1:
          work = elementAt(works, 0, 'the work list of this MEI');
          break;
        default: {
          if (decls !== null) {
            for (const candidate of works) {
              const workId = getAttributeValue('id', candidate);
              let found = false;
              for (const decl of decls) {
                if (decl.substring(1) === workId) {
                  work = candidate;
                  found = true;
                  break;
                }
              }
              if (found) break;
            }
          }
          if (work === null && n !== null) {
            for (const candidate of works) {
              if (n === getAttributeValue('n', candidate)) {
                work = candidate;
                break;
              }
            }
          }
        }
      }
    }

    const movement: MovementContext = {
      msm,
      work,
      events: eventsById(mdiv),
      clocks: new Map(),
      barStarts: new Set(),
      layerEnds: new Map(),
      pendingElementEnds: new Map(),
      pendingMeasureEnds: [],
      accidentals: [],
      unstated: new Map(),
      pitchBefore: new Map(),
      lyrics: [],
      pendingGraces: [],
      endingsMet: 0,
    };

    // a movement begins with nothing else open
    const inMovement: WalkContext = { ...NOTHING_OPEN, movement };
    this.convertElement(mdiv, inMovement);

    // Only now: which note a group leads to is decided from the `date` and `pnum` the walk writes
    // onto the MEI notes, and from the `@tie` it writes when it meets a `<tie>` — after the staves
    // of its measure, so after the group.
    graces.push(...resolveGraceGroups(movement.pendingGraces, mdiv, noteIdsOf(msm)));
  }

  /**
   * Fill the movement's global maps from a `scoreDef`. Inside a part — a `scoreDef` nested
   * under an open staff — it is a `staffDef` instead and is handed to
   * {@link processStaffDef}.
   */
  private processScoreDef(scoreDef: Element, ctx: WalkContext): void {
    if (ctx.part !== null) {
      this.processStaffDef(scoreDef, ctx);
      return;
    }

    scoreDef.addAttribute(new Attribute('date', this.getMidiTimeAsString(ctx)));

    let s: Draft | null;

    s = this.makeTimeSignature(scoreDef, ctx);
    if (s !== null) {
      addToMap(s, globalDatedMap(ctx, 'timeSignatureMap'));
    }

    s = this.makeKeySignature(scoreDef, ctx);
    if (s !== null) {
      addToMap(s, globalDatedMap(ctx, 'keySignatureMap'));
    }

    // store default values in miscMap
    const durDefault = scoreDef.getAttributeValue('dur.default');
    if (durDefault !== null) {
      const d = newDraft('dur.default');
      setAttribute(d, 'date', this.getMidiTimeAsString(ctx));
      setAttribute(d, 'dur', durDefault);
      copyIdInto(scoreDef, d);
      addToMap(d, globalDatedMap(ctx, 'miscMap'));
    }

    const octaveDefault = scoreDef.getAttributeValue('octave.default');
    if (octaveDefault !== null) {
      const d = newDraft('oct.default');
      setAttribute(d, 'date', this.getMidiTimeAsString(ctx));
      setAttribute(d, 'oct', octaveDefault);
      copyIdInto(scoreDef, d);
      addToMap(d, globalDatedMap(ctx, 'miscMap'));
    }

    const transposition = this.makeTransposition(scoreDef, ctx);
    if (transposition !== null) addToMap(transposition, globalDatedMap(ctx, 'miscMap'));

    addToMap(draftOf(scoreDef), globalDatedMap(ctx, 'miscMap'));
  }

  /**
   * The `transposition` a `scoreDef` or `staffDef` puts in force from now on, by its
   * `@trans.semi`; null where it states none, or one that is no number, which is reported: the
   * one in force before stays so.
   */
  // [knowledge] `clef.dis` adds nothing: meico's `processClefDis` returns 0 with its body
  // commented out, so the reference converts a displaced clef as an undisplaced one.
  private makeTransposition(definition: Element, ctx: WalkContext): Draft | null {
    const stated = definition.getAttributeValue('trans.semi');
    if (stated === null) return null;
    const semi = numberIn(stated);
    if (semi === null) {
      this.report(
        `The trans.semi="${stated}" of a ${definition.getLocalName()} is no number; it transposes nothing.`,
      );
      return null;
    }
    const d = newDraft('transposition');
    setAttribute(d, 'date', this.getMidiTimeAsString(ctx));
    setAttribute(d, 'semi', String(semi));
    copyIdInto(definition, d);
    return d;
  }

  /**
   * Open the MSM part a `staffDef` describes, fill its defaults, and walk the `staffDef`'s own
   * children inside it. The part is in force for this subtree and no further.
   *
   * `makePart` is called with the outer `ctx`: it does not read the part it is about to
   * create, and passing `inPart` would be circular.
   */
  private processStaffDef(staffDef: Element, ctx: WalkContext): void {
    const inPart: WalkContext = { ...ctx, part: this.makePart(staffDef, ctx) };

    staffDef.addAttribute(new Attribute('date', this.getMidiTimeAsString(inPart)));

    let t = this.makeTimeSignature(staffDef, inPart);
    if (t !== null) {
      addToMap(t, partDatedMap(inPart, 'timeSignatureMap'));
    }

    t = this.makeKeySignature(staffDef, inPart);
    if (t !== null) {
      addToMap(t, partDatedMap(inPart, 'keySignatureMap'));
    }

    // the same three defaults as {@link processScoreDef}, per part rather than global
    const durDefault = staffDef.getAttributeValue('dur.default');
    if (durDefault !== null) {
      const d = newDraft('dur.default');
      setAttribute(d, 'date', this.getMidiTimeAsString(inPart));
      setAttribute(d, 'dur', durDefault);
      copyIdInto(staffDef, d);
      addToMap(d, partDatedMap(inPart, 'miscMap'));
    }

    const octaveDefault = staffDef.getAttributeValue('octave.default');
    if (octaveDefault !== null) {
      const d = newDraft('oct.default');
      setAttribute(d, 'date', this.getMidiTimeAsString(inPart));
      setAttribute(d, 'oct', octaveDefault);
      copyIdInto(staffDef, d);
      addToMap(d, partDatedMap(inPart, 'miscMap'));
    }

    const transposition = this.makeTransposition(staffDef, inPart);
    if (transposition !== null) addToMap(transposition, partDatedMap(inPart, 'miscMap'));

    addToMap(draftOf(staffDef), partDatedMap(inPart, 'miscMap'));

    this.convertElement(staffDef, inPart);
    requireMovement(ctx).accidentals.length = 0;
  }

  /**
   * Enter the MSM part a `staff` refers to — by `@def`, else by `@n` — and walk it there.
   *
   * A `staff` with no matching `staffDef` gets a part invented for it, which is the `else`
   * below; either way the part is this subtree's, exactly as in {@link processStaffDef}.
   * {@link MovementContext.accidentals} is emptied on the way out — see {@link processLayer}.
   */
  private processStaff(staff: Element, ctx: WalkContext): void {
    const s = this.getPart(staffReferenceOf(staff), ctx);

    let part: Draft;
    if (s !== null) {
      setPartClock(ctx, s, this.getMidiTime(ctx));
      part = s;
    } else {
      this.report(
        `There is an undefined staff element in the score with no corresponding staffDef.\n${staff.toXML()}\nGenerating a new part for it.`,
      );
      part = this.makePart(staff, ctx);
    }

    this.convertElement(staff, { ...ctx, part });
    this.shareAccidentals(ctx);
    requireMovement(ctx).accidentals.length = 0;
  }

  /**
   * Give the notes of the staff just walked the accidentals of its other layers: a note that
   * states none takes the last one written on its line or space at or before its date, in whichever
   * layer. The one of its own layer it has already, and keeps where both stand at one date.
   * O(notes that state none × accidentals of the bar).
   */
  // [knowledge] After the staff rather than during the walk: the layers are walked one after the
  // other, and an accidental late in the first must not reach an early note of the second.
  private shareAccidentals(ctx: WalkContext): void {
    const { accidentals, unstated, pitchBefore } = requireMovement(ctx);
    for (const [target, note] of unstated) {
      const spelling = spellingFromOtherLayers(note, accidentals);
      if (spelling === null) continue;
      if ('spelling' in target) {
        target.spelling = spelling;
        continue;
      }
      pitchBefore.set(target, requireValue(target, 'midi.pitch'));
      writeSpelling(target, spelling);
      note.element.addAttribute(new Attribute('pnum', String(spelling.pitch)));
    }
    unstated.clear();
  }

  private processLayerDef(layerDef: Element, ctx: WalkContext): void {
    layerDef.addAttribute(new Attribute('date', this.getMidiTimeAsString(ctx)));

    const durDefault = layerDef.getAttributeValue('dur.default');
    if (durDefault !== null) {
      const d = newDraft('dur.default');
      requirePartDatedMap(ctx, 'miscMap').children.push(d);
      setAttribute(d, 'dur', durDefault);
      copyIdInto(layerDef, d);
      this.addLayerAttribute(d, ctx);
    }

    const octaveDefault = layerDef.getAttributeValue('octave.default');
    if (octaveDefault !== null) {
      const d = newDraft('oct.default');
      requirePartDatedMap(ctx, 'miscMap').children.push(d);
      setAttribute(d, 'oct', octaveDefault);
      copyIdInto(layerDef, d);
      this.addLayerAttribute(d, ctx);
    }

    if (ctx.part === null) {
      addToMap(draftOf(layerDef), globalDatedMap(ctx, 'miscMap'));
      return;
    }

    addToMap(draftOf(layerDef), partDatedMap(ctx, 'miscMap'));
  }

  /**
   * Convert one voice. The interesting part is the clock discipline around it, because
   * layers are *parallel*: each must start where the previous one started, not where it
   * ended.
   *
   * So the part's clock is saved, the layer is walked, and then either restored — if another
   * `layer` sibling follows — or set to the latest clock reached by any sibling layer walked so
   * far, which is where the next music begins. Each layer's end is recorded in
   * {@link MovementContext.layerEnds} for exactly that comparison.
   *
   * The layer reaches only its own subtree: the clock bookkeeping after the descent runs under
   * the enclosing context, so the `layer` attribute it writes is not stamped on it.
   * O(sibling layers) after the descent.
   */
  private processLayer(layer: Element, ctx: WalkContext): void {
    const part = requirePart(ctx);
    const opening = partClock(ctx, part);

    this.convertElement(layer, { ...ctx, layer });

    const end = partClock(ctx, part);
    const { layerEnds } = requireMovement(ctx);
    layerEnds.set(layer, end);
    if (getNextSiblingElement('layer', layer) !== null) setPartClock(ctx, part, opening);
    else {
      const siblingEnds = filterMap(allChildElements(requireParentElement(layer), 'layer'), (l) =>
        normalize(layerEnds.get(l)),
      );
      setPartClock(ctx, part, latestTick(end, siblingEnds));
    }
  }

  private processApp(app: Element, ctx: WalkContext): void {
    let takeThisReading = firstChildElementOf(app, 'lem');
    if (takeThisReading === null) {
      takeThisReading = firstChildElementOf(app, 'rdg');
      if (takeThisReading === null) {
        return;
      }
    }
    this.convertElement(takeThisReading, ctx);
  }

  private processChoice(choice: Element, ctx: WalkContext): void {
    const prefOrder = ['corr', 'reg', 'expan', 'subst', 'choice', 'orig', 'unclear', 'sic', 'abbr'];

    let c: Element | null = null;
    for (const preferred of prefOrder) {
      c = firstChildElementOf(choice, preferred);
      if (c !== null) break;
    }

    if (c !== null) {
      if (c.getLocalName() === 'choice') this.processChoice(c, ctx);
      else this.convertElement(c, ctx);
      return;
    }

    // no preferred child: fall back to the first child of any name
    const children = choice.getChildElements();
    if (children.size() > 0) this.convertElement(children.get(0), ctx);
  }

  private processRestore(restore: Element): void {
    for (const del of descendantElements(restore, (e) => e.getLocalName() === 'del'))
      del.addAttribute(new Attribute('restored-meico', 'true'));
  }

  private processDel(del: Element, ctx: WalkContext): void {
    const restored = del.getAttribute('restored-meico');
    if (restored !== null && restored.getValue() === 'true') this.convertElement(del, ctx);
  }

  /**
   * Turn an MEI `ending` (a volta bracket) into MSM sequencing: a `marker` at its start and
   * a `goto` that decides, on each pass, whether this ending is the one to play.
   *
   * The ending's number comes from `@n`, else from `@label`, and is reduced to an integer by
   * {@link extractAllIntegersFromString} — so `"1."`, `"1, 2"` and `"1-2"` all yield 1, the
   * first integer found. An ending whose text contains "fine" is given `MAX_SAFE_INTEGER` so it
   * sorts last, and one with no recognisable number gets `MIN_SAFE_INTEGER` and is simply
   * appended in encounter order. Those two sentinels decide the ordering of gotos at one date
   * further down.
   *
   * The marker id is `endingMarker_<the ending's xml:id, or a fresh uuid>` — never
   * `#`-prefixed, so the `<goto>` names it as meico's `Goto` does, with one `#` before it.
   */
  private processEnding(ending: Element, ctx: WalkContext): void {
    const startDate = this.getMidiTime(ctx);
    const endingCount = requireMovement(ctx).endingsMet++;
    const sequencingMap = requireGlobalDatedMap(ctx, 'sequencingMap');

    const activity = '1';
    let n = Number.MIN_SAFE_INTEGER;
    // `@n` before `@label`, both optional; `''` when neither is set
    const endingText = orDefault(
      firstPresent(ending.getAttributeValue('n'), ending.getAttributeValue('label')),
      '',
    );
    if (endingText.toLowerCase().includes('fine')) n = Number.MAX_SAFE_INTEGER;
    else {
      const endingNumbers = extractAllIntegersFromString(endingText);
      if (isNonEmpty(endingNumbers)) n = head(endingNumbers);
    }

    const endingLabel = ending.getAttribute('id', 'http://www.w3.org/XML/1998/namespace');
    const markerId = `endingMarker_${endingLabel === null ? uuidv4() : endingLabel.getValue()}`;

    const marker = newDraft('marker');
    setAttribute(marker, 'date', String(startDate));
    setAttribute(
      marker,
      'message',
      `ending${ending.getAttribute('n') === null ? (ending.getAttribute('label') === null ? `: ${ending.getAttributeValue('label')}` : String(endingCount)) : ` ${ending.getAttributeValue('n')}`}`,
    );
    setXmlId(marker, markerId);
    addToMap(marker, sequencingMap);

    // the last repetition start marker before or at the date of this
    const repetitionStartMarker = findLast(
      markers(sequencingMap, (message) => message === 'repetition start'),
      (e) => {
        const date = valueNamed(e, 'date');
        return date !== null && parseFloat(date) <= startDate;
      },
    );

    let noPreviousEndings = false;
    const find1stEndingMarkerAfterThisDate =
      repetitionStartMarker === null
        ? 0.0
        : parseFloat(requireValue(repetitionStartMarker, 'date'));
    const ends = markers(sequencingMap, (message) => message.includes('ending'));
    // Every marker is an entry of the map itself, so its place among the map's entries is its
    // place in its parent's children.
    const placeOf = (entry: Draft): number => sequencingMap.children.indexOf(entry);
    let dateOfGoto = Number.MAX_VALUE;
    for (const end of ends) {
      if (
        (repetitionStartMarker !== null && placeOf(end) < placeOf(repetitionStartMarker)) ||
        attributeNamed(end, 'date') === null
      ) {
        continue;
      }
      if (end === marker) {
        noPreviousEndings = true;
        dateOfGoto = startDate;
        break;
      }
      const firstEndingMarkerDate = parseFloat(requireValue(end, 'date'));
      if (firstEndingMarkerDate >= find1stEndingMarkerAfterThisDate) {
        dateOfGoto = firstEndingMarkerDate;
        break;
      }
    }

    // The `<goto>` meico's `Goto` writes for these values; `markerId` carries no `#` to strip.
    const gt = newDraft('goto');
    setAttribute(gt, 'date', String(dateOfGoto));
    setAttribute(gt, 'activity', `0${activity}`);
    setAttribute(gt, 'target.date', String(startDate));
    setAttribute(gt, 'target.id', `#${markerId}`);
    setAttribute(gt, 'n', String(n));

    if (n === Number.MIN_SAFE_INTEGER) addToMap(gt, sequencingMap);
    else {
      const gotoDate = String(dateOfGoto);
      const gotosAtSameDate = descendantsWhere(
        sequencingMap,
        (e) => e.localName === 'goto' && valueNamed(e, 'date') === gotoDate,
      );
      if (!isNonEmpty(gotosAtSameDate)) {
        setAttribute(gt, 'first', 'true');
        requireAttribute(gt, 'target.id').value = '';
        addToMap(gt, sequencingMap);
      } else {
        // the first goto at this date numbered above `n`; `gt` goes before it
        const before = find(gotosAtSameDate, (other) => {
          const otherN = valueNamed(other, 'n');
          return otherN !== null && parseInt(otherN) > n;
        });
        if (before === head(gotosAtSameDate)) requireAttribute(gt, 'activity').value = activity;
        if (before === null) addToMap(gt, sequencingMap);
        else sequencingMap.children.splice(placeOf(before), 0, gt);
        const firstGoto = head(gotosAtSameDate);
        if (attributeNamed(firstGoto, 'first') !== null) removeChild(sequencingMap, firstGoto);
      }
    }

    this.convertElement(ending, ctx);

    if (noPreviousEndings)
      requireAttribute(gt, 'target.date').value = this.getMidiTimeAsString(ctx);
  }

  private processPhrase(phrase: Element, ctx: WalkContext): void {
    const timing = this.computeControlEventTiming(phrase, ctx.part, ctx);
    if (timing === null) return;
    const date = timing.date;

    let att = phrase.getAttribute('part');
    if (att === null) att = phrase.getAttribute('staff');
    if (att === null || att.getValue() === '' || att.getValue() === '%all') {
      const phraseMapEntry = newDraft('phrase');
      setAttribute(phraseMapEntry, 'date', String(date));
      const phraseLabel = labelOrN(phrase);
      if (phraseLabel !== null) setAttribute(phraseMapEntry, 'label', phraseLabel);
      copyIdInto(phrase, phraseMapEntry);

      this.closeSpan(phraseMapEntry, timing.end, ctx);

      const phraseMap = requireGlobalDatedMap(ctx, 'phraseMap');
      addToMap(phraseMapEntry, phraseMap);
    } else {
      const staffString = att.getValue();
      const staffs = staffString.split(/\s+/);
      const parts = requireMovement(ctx).msm.parts;
      for (const staff of staffs) {
        for (const part of parts) {
          if (valueNamed(part, 'number') !== staff) continue;
          const phraseMapEntry = newDraft('phrase');
          setAttribute(phraseMapEntry, 'date', String(date));
          const phraseLabel = labelOrN(phrase);
          if (phraseLabel !== null) setAttribute(phraseMapEntry, 'label', phraseLabel);
          copyIdInto(phrase, phraseMapEntry);
          const phId = xmlIdOf(phraseMapEntry);
          if (phId !== null) phId.value = `meico_copyId_${staff}_${phId.value}`;

          this.closeSpan(phraseMapEntry, timing.end, ctx);

          const phraseMap = requireDatedMap(part, 'phraseMap');
          addToMap(phraseMapEntry, phraseMap);
          this.addLayerAttribute(phraseMapEntry, ctx);
        }
      }
    }
  }

  private processSection(section: Element, ctx: WalkContext): void {
    const sectionMapEntry = newDraft('section');
    setAttribute(sectionMapEntry, 'date', this.getMidiTimeAsString(ctx));
    const sectionLabel = labelOrN(section);
    if (sectionLabel !== null) setAttribute(sectionMapEntry, 'label', sectionLabel);
    copyIdInto(section, sectionMapEntry);
    const sectionMap = requireGlobalDatedMap(ctx, 'sectionMap');
    sectionMap.children.push(sectionMapEntry);
    this.convertElement(section, ctx);
    setAttribute(sectionMapEntry, 'date.end', this.getMidiTimeAsString(ctx));
  }

  /**
   * Convert one measure, and then reconcile the parts' clocks.
   *
   * Three things happen around the recursive descent:
   * - before: {@link MovementContext.pendingMeasureEnds} are counted down one measure, and one that
   *   reaches zero resolves to a `date.end` at its beat of this measure;
   * - before: {@link reorderMeasureContent} hoists control events ahead of the staves;
   * - after: {@link MovementContext.accidentals} is emptied, because MEI accidentals last
   *   exactly one measure.
   *
   * The tail then decides how long the measure actually was. `metcon="false"` marks a
   * measure that deliberately does not fill its time signature (a pickup, a cadenza), and
   * the parts are advanced by what they really contain; otherwise every part is advanced to
   * the same measure end, so a part that under- or over-fills does not desynchronise the
   * score.
   */
  private processMeasure(measure: Element, ctx: WalkContext): void {
    const startDate = this.getMidiTime(ctx);
    // The measure is open from here to the end of the descent — including the `tstamp2`
    // countdown below, which resolves a parked span against this measure's start. The tail
    // after the descent runs under `ctx` again.
    const inMeasure: WalkContext = { ...ctx, measureStart: startDate };

    const movement = requireMovement(ctx);
    movement.barStarts.add(startDate);
    const stillPending = filterMap(movement.pendingMeasureEnds, (pending) => {
      const measures = pending.measures - 1;
      if (measures > 0) return { ...pending, measures };
      const endDate = this.tstampToTicks(pending.beat, null, inMeasure);
      setAttribute(pending.entry, 'date.end', String(endDate));
      return null;
    });
    movement.pendingMeasureEnds.splice(0, Infinity, ...stillPending);

    Mei2MsmConverter.reorderMeasureContent(measure);

    this.convertElement(measure, inMeasure);
    movement.accidentals.length = 0;

    const metconAtt = measure.getAttribute('metcon');
    const metcon = metconAtt === null || metconAtt.getValue() !== 'false';

    const globalTsMap = requireGlobalDatedMap(ctx, 'timeSignatureMap');
    const globalTimeSignature = lastTimeSignature(globalTsMap);
    const defaultGlobalMeasureDuration =
      globalTimeSignature === null ? 0.0 : this.measureLengthOf(globalTimeSignature);

    // Each part's clock moves to the end of the measure as the part filled it, or as its time
    // signature fills it where the part fell short of that in a `metcon` measure.
    const parts = requireMovement(ctx).msm.parts;
    const filled = parts.map((part) => {
      const tsMap = requireDatedMap(part, 'timeSignatureMap');
      const ts = lastTimeSignature(tsMap);
      const defaultDuration = ts === null ? defaultGlobalMeasureDuration : this.measureLengthOf(ts);
      const actual = partClock(ctx, part) - startDate;
      const duration =
        actual === defaultDuration || (actual < defaultDuration && metcon)
          ? defaultDuration
          : actual;
      setPartClock(ctx, part, duration + startDate);
      return { tsMap, ts, defaultDuration, duration };
    });
    const longestDuration = foldl(filled, 0.0, (longest, { duration }) =>
      duration > longest ? duration : longest,
    );
    const endDate = startDate + longestDuration;

    // A measure longer or shorter than its time signature gets a time signature of its own.
    if (globalTimeSignature !== null && longestDuration !== defaultGlobalMeasureDuration)
      this.restateMeasure(globalTsMap, globalTimeSignature, startDate, longestDuration);
    for (const { tsMap, ts, defaultDuration } of filled)
      if (ts !== null && defaultDuration !== longestDuration)
        this.restateMeasure(tsMap, ts, startDate, longestDuration);

    // Barlines, left before right: `barline2SequencingCommand` draws UUIDs, so the order the
    // two guards run in is part of the compared output.
    const leftBarline = measure.getAttributeValue('left');
    if (leftBarline !== null)
      Mei2MsmConverter.barline2SequencingCommand(
        leftBarline,
        startDate,
        requireGlobalDatedMap(ctx, 'sequencingMap'),
      );
    const rightBarline = measure.getAttributeValue('right');
    if (rightBarline !== null)
      Mei2MsmConverter.barline2SequencingCommand(
        rightBarline,
        endDate,
        requireGlobalDatedMap(ctx, 'sequencingMap'),
      );
  }

  /** one measure in ticks under the MSM `timeSignature` `ts` */
  private measureLengthOf(ts: Draft): number {
    return this.computeMeasureLength(
      parseFloat(requireValue(ts, 'numerator')),
      parseFloat(requireValue(ts, 'denominator')),
    );
  }

  /**
   * Make a time signature map state that the measure starting at `start` lasts `duration`
   * ticks: its entries from `start` on are dropped, `ts`'s meter is stated at `start` with the
   * numerator that fills `duration`, and `ts` itself again where the measure ends.
   *
   * Precondition: `map` is date-ordered. O(n) in its size.
   */
  private restateMeasure(map: Draft, ts: Draft, start: number, duration: number): void {
    const numerator = parseFloat(requireValue(ts, 'numerator'));
    const denominator = parseFloat(requireValue(ts, 'denominator'));
    eraseFrom(map, start);
    const stretched = (duration * denominator) / (this.ppq * 4.0);
    map.children.push(
      timeSignatureEntry(start, stretched, denominator),
      timeSignatureEntry(start + duration, numerator, denominator),
    );
  }

  private processMeterSig(meterSig: Element, ctx: WalkContext): void {
    const s = this.makeTimeSignature(meterSig, ctx);
    if (s === null) return;
    if (ctx.part !== null) {
      addToMap(s, partDatedMap(ctx, 'timeSignatureMap'));
    } else {
      addToMap(s, globalDatedMap(ctx, 'timeSignatureMap'));
    }
  }

  private processKeySig(keySig: Element, ctx: WalkContext): void {
    const s = this.makeKeySignature(keySig, ctx);
    if (s === null) return;
    if (ctx.part !== null) {
      addToMap(s, partDatedMap(ctx, 'keySignatureMap'));
    } else {
      addToMap(s, globalDatedMap(ctx, 'keySignatureMap'));
    }
  }

  /**
   * Handle a standalone or note-attached `accid`.
   *
   * First it looks for an enclosing `note`, stopping the search at a `layer` boundary — an
   * `accid` that is not inside a note is a free-standing editorial accidental and belongs
   * to no note in particular. When a parent note is found, the accidental is copied onto it
   * (without overwriting one already there), so {@link computePitch} finds it in the usual
   * place.
   *
   * Either way the element is also pushed onto {@link MovementContext.accidentals}, the list that
   * {@link computePitch} consults for later notes of the same pitch and octave.
   */
  private processAccid(accid: Element, ctx: WalkContext): void {
    let parentNote: Element | null = accid.getParent();
    for (; parentNote !== null; parentNote = parentNote.getParent()) {
      if (parentNote.getLocalName() === 'note') break;
      if (parentNote.getLocalName() === 'layer') {
        parentNote = null;
        break;
      }
    }

    const accidGesAtt = accid.getAttribute('accid.ges');
    if (
      accidGesAtt !== null &&
      parentNote !== null &&
      parentNote.getAttribute('accid.ges') === null
    )
      parentNote.addAttribute(new Attribute('accid.ges', accidGesAtt.getValue()));

    const accidAtt = accid.getAttribute('accid');
    if (accidAtt === null) return;
    if (parentNote !== null && parentNote.getAttribute('accid') === null)
      parentNote.addAttribute(new Attribute('accid', accidAtt.getValue()));

    // `@ploc`, else the parent note's `@pname`, else its `@pname.ges` unless that says "none";
    // anything else and the accidental has no pitch to attach to and is dropped.
    const ploc = accid.getAttribute('ploc');
    let pname: string;
    if (ploc !== null) {
      pname = ploc.getValue();
    } else {
      if (parentNote === null) return;
      const notePname = parentNote.getAttributeValue('pname');
      if (notePname !== null) {
        pname = notePname;
      } else {
        const notePnameGes = parentNote.getAttributeValue('pname.ges');
        if (notePnameGes === null || notePnameGes === 'none') return;
        pname = notePnameGes;
      }
    }
    accid.addAttribute(new Attribute('pname', pname));

    // The same cascade for the octave, one step longer: `@oloc`, the parent note's `@oct`,
    // its `@oct.ges`, and finally the innermost `oct.default` in scope for this layer.
    const oloc = accid.getAttribute('oloc');
    let oct: string | null = null;
    if (oloc !== null) {
      oct = oloc.getValue();
    } else {
      if (parentNote === null) return;
      const noteOct = firstPresent(
        parentNote.getAttributeValue('oct'),
        parentNote.getAttributeValue('oct.ges'),
      );
      if (noteOct !== null) {
        oct = noteOct;
      } else {
        const octDefault = defaultInForce(ctx, 'oct.default', Mei.getLayerId(Mei.getLayer(accid)));
        oct = octDefault === null ? null : valueNamed(octDefault, 'oct');
        if (oct === null) return;
      }
    }
    accid.addAttribute(new Attribute('oct', oct));

    const layerId = Mei2MsmConverter.layerOf(ctx);
    if (layerId !== null) accid.addAttribute(new Attribute('layer', layerId));
    this.enterAccidental(accid, ctx);
  }

  /** Enter the accidental `element` writes now, with the layer the walk is in, into the bar's. */
  private enterAccidental(element: Element, ctx: WalkContext): void {
    const accidental = { element, date: this.getMidiTime(ctx), layer: ctx.layer };
    requireMovement(ctx).accidentals.push(accidental);
  }

  private processDot(dot: Element): void {
    let parentNote: Element | null = null;
    for (
      let e: Element | null = dot.getParent();
      e !== null && !(e.getLocalName() === 'layer');
      e = e.getParent()
    ) {
      if (e.getLocalName() === 'note' || e.getLocalName() === 'rest') {
        parentNote = e;
        break;
      }
    }
    if (parentNote === null) return;

    const d = parentNote.getAttribute('childDots');
    if (d !== null) {
      d.setValue(String(1 + parseInt(d.getValue())));
    } else parentNote.addAttribute(new Attribute('childDots', '1'));
  }

  private processSyl(syl: Element, ctx: WalkContext): void {
    const lyricsElem = newDraft('lyrics');

    for (
      let parent: Element | null = syl.getParent();
      parent !== null;
      parent = parent.getParent()
    ) {
      if (parent.getLocalName() === 'verse') {
        const n = parent.getAttribute('n');
        if (n !== null) setAttribute(lyricsElem, 'verse', n.getValue());
        continue;
      }
      if (parent.getLocalName() === 'note') {
        let text = syl.getValue();
        const con = syl.getAttribute('con');
        if (con !== null) {
          switch (con.getValue()) {
            case 's':
              text += ' ';
              break;
            case 'd':
              text += '-';
              break;
            case 'u':
              text += '_';
              break;
            case 't':
              text += '~';
              break;
            case 'c':
              text += '\u02C6';
              break;
            case 'v':
              text += '\u02C7';
              break;
            case 'i':
              text += '\u0351';
              break;
            case 'b':
              text += '\u02D8';
              break;
            default:
              break;
          }
        }
        lyricsElem.text += text;
        requireMovement(ctx).lyrics.push(lyricsElem);
        return;
      }
      if (
        parent.getLocalName() === 'measure' ||
        parent.getLocalName() === 'section' ||
        parent.getLocalName() === 'score' ||
        parent.getLocalName() === 'mdiv' ||
        parent.getLocalName() === 'body'
      )
        return;
    }
  }

  /**
   * Find or create the MSM `part` for a `staffDef`. Idempotent by `n`, so repeated
   * `staffDef`s for the same staff — MEI restates them at every `scoreDef` — update rather
   * than duplicate.
   *
   * The part's name is the enclosing `staffGrp`'s label followed by the staff's own label
   * (attribute, else `label` child), space-joined. The MIDI export (`src/msm/midi.ts`) matches
   * that name against the instruments dictionary to pick a program, so its exact spelling
   * reaches the MIDI output.
   *
   * A `staffDef` without `n` gets a negative number derived from the current part count, and
   * it is written back onto the MEI, so synthetic numbers can never collide with real staff
   * numbers.
   *
   * MIDI channel and port are derived from the *last* part added, not from a counter: the
   * channel is its channel + 1 modulo 16, skipping 9 — zero-based for MIDI channel 10 — when
   * {@link dontUseChannel10} is set, and the port advances only when the channel wraps back
   * to 0, modulo 256. Both are decided here rather than at MIDI export so that the MSM and
   * the eventual MIDI file agree.
   *
   * The MPM gets a matching part with the same label, number, channel and port; the two
   * stay index-aligned because both are appended here in the same call.
   */
  private makePart(staffDef: Element, ctx: WalkContext): Draft {
    const existingPart = this.getPart(staffDef.getAttributeValue('n') ?? '', ctx);
    if (existingPart !== null) return existingPart;

    let label = '';
    const parentElem = staffDef.getParent();
    if (parentElem !== null && parentElem.getLocalName() === 'staffGrp') {
      const groupLabel = parentElem.getAttributeValue('label');
      if (groupLabel !== null) label = groupLabel;
    }
    const staffLabel = staffDef.getAttributeValue('label');
    if (staffLabel !== null) label += label === '' ? staffLabel : ` ${staffLabel}`;
    else {
      const labelElement = firstChildElement('label', staffDef);
      if (labelElement !== null) {
        label += label === '' ? labelElement.getValue() : ` ${labelElement.getValue()}`;
      }
    }

    let number: string;
    const staffNumber = staffDef.getAttributeValue('n');
    if (staffNumber !== null) {
      number = staffNumber;
    } else {
      number = String(-1 * requireMovement(ctx).msm.parts.length);
      staffDef.addAttribute(new Attribute('n', number));
    }

    let midiChannel = 0;
    let midiPort = 0;
    const ps = requireMovement(ctx).msm.parts;
    if (isNonEmpty(ps)) {
      // The previous part's channel and port. `newPartDraft` writes both on every part this
      // converter creates, so a part without them is a broken MSM rather than an encoding to
      // tolerate.
      const p = last(ps);
      midiChannel = (parseInt(requireValue(p, 'midi.channel')) + 1) % 16;
      if (midiChannel === 9 && this.dontUseChannel10) ++midiChannel;
      const previousPort = parseInt(requireValue(p, 'midi.port'));
      midiPort = midiChannel === 0 ? (previousPort + 1) % 256 : previousPort;
    }

    const part = newPartDraft(label, number, midiChannel, midiPort);

    const xmlId = staffDef.getAttribute('id', XML_NAMESPACE);
    if (xmlId !== null) setXmlId(part, xmlId.getValue());

    const program = this.programOf(staffDef);
    if (program !== null) {
      const programChange = newDraft('programChange');
      setAttribute(programChange, 'date', String(OPENING_TICK));
      setAttribute(programChange, 'value', String(program));
      const programChangeMap = newDraft('programChangeMap');
      programChangeMap.children.push(programChange);
      part.children.push(programChangeMap);
    }

    setPartClock(ctx, part, ctx.measureStart ?? OPENING_TICK);
    requireMovement(ctx).msm.parts.push(part);

    return part;
  }

  /**
   * The MIDI program, 0 to 127, the `<instrDef>` of `staffDef` states: its `@midi.instrnum`, else
   * the program whose name is nearest its `@midi.instrname` (`InstrumentsDictionary`). The
   * `<instrDef>` is the first in `staffDef`, else the one of the nearest `<staffGrp>` around it
   * that has one. Null where there is none, or it states neither; an `@midi.instrnum` that is no
   * such number is reported and counts as not stated.
   */
  private programOf(staffDef: Element): number | null {
    const instrDef = instrDefOf(staffDef);
    if (instrDef === null) return null;
    const number = instrDef.getAttributeValue('midi.instrnum');
    if (number !== null) {
      const program = midiValueOf(number);
      if (program !== null) return program;
      this.report(
        `The midi.instrnum="${number}" of an instrDef is no number from 0 to 127, nor from 1o to 128o; it is ignored.`,
      );
    }
    return mapPresent(instrDef.getAttributeValue('midi.instrname'), (name) =>
      new InstrumentsDictionary().getProgramChange(name),
    );
  }

  /**
   * Build an MSM `timeSignature` from a `scoreDef`/`staffDef`/`meterSig`, reading `count`
   * and `unit` or their `meter.`-prefixed forms.
   *
   * MEI allows additive meters such as `"3+2+2"`, so the character loop over `count` sums
   * every numeric run it finds: `3+2+2` becomes 7. Any non-numeric separator works, and a
   * `count` with no digits at all sums to 0.
   */
  protected makeTimeSignature(meiSource: Element, ctx: WalkContext): Draft | null {
    const s = newDraft('timeSignature');
    copyIdInto(meiSource, s);
    setAttribute(s, 'date', this.getMidiTimeAsString(ctx));

    let count = meiSource.getAttribute('count');
    if (count === null) count = meiSource.getAttribute('meter.count');
    let unit = meiSource.getAttribute('unit');
    if (unit === null) unit = meiSource.getAttribute('meter.unit');
    if (count !== null && unit !== null) {
      const str = count.getValue();
      let result = 0.0;
      let num = '';
      for (let i = 0; i < str.length; ++i) {
        if ((str.charAt(i) >= '0' && str.charAt(i) <= '9') || str.charAt(i) === '.') {
          num += str.charAt(i);
          continue;
        }
        result += num === '' ? 0.0 : parseFloat(num);
        num = '';
      }
      result += num === '' ? 0.0 : parseFloat(num);
      setAttribute(s, 'numerator', String(result));
      setAttribute(s, 'denominator', unit.getValue());
      this.addLayerAttribute(s, ctx);
      return s;
    }

    let sym = meiSource.getAttribute('sym');
    if (sym === null) sym = meiSource.getAttribute('meter.sym');
    if (sym !== null) {
      // `str` is nullable on purpose: the test above accepts either spelling, so a `meterSig`
      // carrying only `@meter.sym` reaches this line and `getAttributeValue('sym')` returns
      // null. Both comparisons below then fail and the method returns null.
      const str =
        meiSource.getLocalName() === 'meterSig'
          ? meiSource.getAttributeValue('sym')
          : meiSource.getAttributeValue('meter.sym');
      if (str === 'common') {
        setAttribute(s, 'numerator', '4');
        setAttribute(s, 'denominator', '4');
        this.addLayerAttribute(s, ctx);
        return s;
      } else if (str === 'cut') {
        setAttribute(s, 'numerator', '2');
        setAttribute(s, 'denominator', '2');
        this.addLayerAttribute(s, ctx);
        return s;
      }
    }

    return null;
  }

  private makeKeySignature(meiSource: Element, ctx: WalkContext): Draft | null {
    const s = newDraft('keySignature');
    copyIdInto(meiSource, s);
    setAttribute(s, 'date', this.getMidiTimeAsString(ctx));

    const accidentals: Draft[] = [];
    let sig = '';
    let mixed = '';

    if (meiSource.getLocalName() === 'scoreDef' || meiSource.getLocalName() === 'staffDef') {
      // `@keysig` since MEI 5, `@key.sig` before; it decides whether there is a key signature at
      // all
      const keySig = firstPresent(
        meiSource.getAttributeValue('keysig'),
        meiSource.getAttributeValue('key.sig'),
      );
      if (keySig === null) return null;
      sig = keySig;
      mixed = orDefault(meiSource.getAttributeValue('key.sig.mixed'), '');
    } else if (meiSource.getLocalName() === 'keySig') {
      sig = orDefault(meiSource.getAttributeValue('sig'), '');
      mixed = orDefault(meiSource.getAttributeValue('sig.mixed'), '');

      const accids = meiSource.getChildElements('keyAccid');
      for (let i = 0; i < accids.size(); ++i) {
        const keyAccid = accids.get(i);
        const pname = keyAccid.getAttributeValue('pname');
        const accid = keyAccid.getAttributeValue('accid');
        if (pname === null || accid === null) {
          this.report(
            `The following keyAccid element requires a pname and accid attribute for processing in meico: ${keyAccid.toXML()}`,
          );
          continue;
        }
        const pitch = pname2midi(pname);
        if (pitch < 0.0) {
          this.report(`No valid value in attribute pname: ${keyAccid.toXML()}`);
          continue;
        }
        const accidental = newDraft('accidental');
        setAttribute(accidental, 'midi.pitch', String(pitch));
        setAttribute(accidental, 'pitchname', pname);
        setAttribute(accidental, 'value', String(accidString2decimal(accid)));
        accidentals.push(accidental);
      }
    }

    if (accidentals.length === 0 && sig !== '') {
      if (sig === 'mixed') {
        if (mixed !== '') {
          const acs = mixed.split(' ');
          for (const ac of acs) {
            const pitch = pname2midi(ac.substring(0, 1));
            if (pitch < 0.0) continue;
            if (ac.charAt(ac.length - 1) >= '0' && ac.charAt(ac.length - 1) <= '9') continue;
            const secondLastIsDigit =
              ac.charAt(ac.length - 2) >= '0' && ac.charAt(ac.length - 2) <= '9';
            const accidVal = accidString2decimal(
              ac.substring(ac.length - (secondLastIsDigit ? 1 : 2)),
            );
            const accidental = newDraft('accidental');
            setAttribute(accidental, 'midi.pitch', String(pitch));
            setAttribute(accidental, 'pitchname', ac.substring(0, 1));
            setAttribute(accidental, 'value', String(accidVal));
            accidentals.push(accidental);
          }
        }
      } else {
        let accidCount: number;
        switch (sig.charAt(sig.length - 1)) {
          case 'f':
            accidCount = parseInt(sig.substring(0, sig.length - 1));
            accidCount *= -1;
            break;
          case 's':
            accidCount = parseInt(sig.substring(0, sig.length - 1));
            break;
          case '0':
            accidCount = 0;
            break;
          default:
            accidCount = 0;
            this.report(
              `Unknown sig, keysig or key.sig attribute value in ${meiSource.toXML()}. Assume 0 in the further processing.`,
            );
        }
        // The first `|accidCount|` entries of the circle in the matching direction are exactly
        // the key's accidentals; see {@link CIRCLE_OF_FIFTHS_SHARPWARD}.
        const circleOfFifths =
          accidCount > 0 ? CIRCLE_OF_FIFTHS_SHARPWARD : CIRCLE_OF_FIFTHS_FLATWARD;
        for (const [midiPitch, pitchName] of circleOfFifths.slice(0, Math.abs(accidCount))) {
          const accidental = newDraft('accidental');
          setAttribute(accidental, 'midi.pitch', String(midiPitch));
          setAttribute(accidental, 'pitchname', pitchName);
          setAttribute(accidental, 'value', String(Math.sign(accidCount)));
          accidentals.push(accidental);
        }
      }
    }

    s.children.push(...accidentals);

    this.addLayerAttribute(s, ctx);
    return s;
  }

  /**
   * Convert one chord: give it a duration, mark it if it carries articulations, and walk its
   * notes with the chord in force.
   *
   * Chords nest — MEI's `bTrem`/`fTrem` route here too, and both may wrap a chord — which is
   * why `ctx.chord` is consulted twice: an inner chord inherits the outer's `dur`/`dots` when
   * it states neither, and only the *outermost* chord advances the part's clock.
   */
  private processChord(chord: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;

    if (ctx.chord !== null) {
      // an inner chord inherits the enclosing chord's duration for whichever of the two
      // attributes it does not carry itself
      const outerDur = ctx.chord.getAttributeValue('dur');
      if (chord.getAttribute('dur') === null && outerDur !== null) {
        chord.addAttribute(new Attribute('dur', outerDur));
      }
      const outerDots = ctx.chord.getAttributeValue('dots');
      if (chord.getAttribute('dots') === null && outerDots !== null) {
        chord.addAttribute(new Attribute('dots', outerDots));
      }
    }

    // its own duration, else the longest of its members'
    const dur =
      chord.getAttribute('dur') !== null
        ? this.computeDuration(chord, ctx)
        : foldl(
            descendantElements(chord, (e) => e.getAttribute('dur') !== null),
            0.0,
            (longest, member) => {
              const d = this.computeDuration(member, ctx);
              return d > longest ? d : longest;
            },
          );

    // Everything from here down is *inside* the chord — the duration above deliberately is
    // not, since it reads the enclosing chord's `dur` when this one has none.
    const inChord: WalkContext = { ...ctx, chord };

    // marks the chord so `processNote` mints ids for its members: an anonymous note in an
    // articulated chord reaches the MSM with an `xml:id` and the reference expects it there.
    if (descendantElements(chord, (e) => e.getLocalName() === 'artic').length > 0)
      chord.addAttribute(new Attribute('hasArticulations', 'true'));

    this.convertElement(chord, inChord);
    // The clock advances once, for the outermost chord only: an inner chord's notes sound
    // within their parent's span, so they must not move it a second time.
    if (ctx.chord === null) {
      advancePartClock(ctx, ctx.part, dur);
    }
  }

  /**
   * Record the grace notes of a `graceGrp`, or of a grace `chord` outside one, for
   * {@link ConvertedMovement.graces} — and convert nothing: the MSM is what it is without them.
   *
   * Each note's pitch is {@link computePitch}'s, read-only. Its own `accid` children are copied
   * onto it, as {@link processAccid} copies them for every note it walks, but without entering
   * the bar's accidentals: the notes after it are played as the reference plays them, which is
   * as if the grace note had not been there.
   */
  private recordGraces(container: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;

    const notes: PendingGraceNote[] = [];
    let slot = 0;
    for (const events of graceSlots(container)) {
      let pitched = false;
      for (const note of events) {
        adoptAccidentals(note);
        const reading = this.computePitch(note, ctx, true);
        if (reading === null) continue;
        pitched = true;
        const { spelling } = reading;
        const id = attribute('id', note)?.getValue() ?? null;
        const grace: PendingGraceNote = { element: note, id, spelling, slot };
        notes.push(grace);
        this.awaitAccidental(grace, note, reading, ctx);
      }
      if (pitched) ++slot;
    }
    if (notes.length === 0) return;

    requireMovement(ctx).pendingGraces.push({
      element: container,
      part: parseInt(requireValue(ctx.part, 'number'), 10),
      clock: this.getMidiTime(ctx),
      notes,
    });
  }

  /** Note that `target`, read from `element` now, may take an accidental of another layer. */
  private awaitAccidental(
    target: Draft | PendingGraceNote,
    element: Element,
    reading: PitchReading,
    ctx: WalkContext,
  ): void {
    if (reading.stated) return;
    const note = { element, reading, date: this.getMidiTime(ctx), layer: ctx.layer };
    requireMovement(ctx).unstated.set(target, note);
  }

  /**
   * Handle a `tuplet` that carries its own `dur`, i.e. one that states its total length
   * rather than leaving it to be derived from its contents.
   *
   * @return true if it was handled here, in which case the caller must not descend again —
   *   this method already walked the children; false to let {@link convertElement}'s generic
   *   descent take over, which is the normal case. The tuplet ratio itself is applied per note
   *   inside {@link computeDuration}, not here.
   */
  private processTuplet(tuplet: Element, ctx: WalkContext): boolean {
    if (tuplet.getAttribute('dur') !== null) {
      // The clock is read *before* the descent and written after, so this is deliberately
      // not `advancePartClock`: the tuplet's own duration replaces whatever its contents
      // advanced the clock to, rather than adding to it.
      const part = requirePart(ctx);
      const opening = partClock(ctx, part);
      this.convertElement(tuplet, ctx);
      const dur = this.computeDuration(tuplet, ctx);
      setPartClock(ctx, part, opening + dur);
      return true;
    }
    return false;
  }

  private processTupletSpan(tupletSpan: Element, ctx: WalkContext): void {
    if (tupletSpan.getAttribute('num') === null || tupletSpan.getAttribute('numbase') === null) {
      this.report(
        `Cannot process MEI element ${tupletSpan.toXML()}. Attributes 'num' and 'numbase' both need to be specified.`,
      );
      return;
    }

    const timing = this.computeControlEventTiming(tupletSpan, ctx.part, ctx);
    if (timing === null) return;
    const date = timing.date;

    const parts = this.partsOf(tupletSpan, ctx);
    if (parts === null) {
      this.report(
        `Cannot tell which staff ${tupletSpan.toXML()} is for: it states no 'staff', and no note, chord or rest it starts at.`,
      );
      return;
    }
    for (const part of parts === 'all' ? requireMovement(ctx).msm.parts : parts) {
      const clone = draftOf(tupletSpan);
      setAttribute(clone, 'date', String(date));
      const cloneId = xmlIdOf(clone);
      if (cloneId !== null)
        cloneId.value = `meico_copyId_${requireValue(part, 'number')}_${cloneId.value}`;
      this.closeSpan(clone, timing.end, ctx);

      addToMap(clone, requireChild(requireDatedMap(part, 'miscMap'), 'tupletSpanMap'));
      this.addLayerAttribute(clone, ctx);
    }
  }

  private processTie(tie: Element, ctx: WalkContext): void {
    const startid = tie.getAttributeValue('startid');
    if (ctx.measureStart === null || startid === null || tie.getAttribute('endid') === null) return;

    const { events } = requireMovement(ctx);
    let note = events.get(startid.trim().replace(/#/g, ''));
    if (note !== undefined) {
      const a = note.getAttribute('tie');
      if (a !== null) {
        if (a.getValue() === 't') a.setValue('m');
        else if (a.getValue() === 'n') a.setValue('i');
      } else {
        note.addAttribute(new Attribute('tie', 'i'));
      }
    }

    note = events.get(requireAttributeValue('endid', tie).trim().replace(/#/g, ''));
    if (note !== undefined) {
      const a = note.getAttribute('tie');
      if (a !== null) {
        if (a.getValue() === 'i') a.setValue('m');
        else if (a.getValue() === 'n') a.setValue('t');
      } else {
        note.addAttribute(new Attribute('tie', 't'));
      }
    }
  }

  private processReh(reh: Element, ctx: WalkContext): void {
    let markerMap = ctx.part === null ? null : childNamed(ctx.part, 'markerMap');
    if (markerMap === null)
      markerMap = ctx.movement === null ? null : childNamed(ctx.movement.msm.global, 'markerMap');
    if (markerMap === null) return;

    const marker = newDraft('marker');
    copyIdInto(reh, marker);
    setAttribute(marker, 'date', this.getMidiTimeAsString(ctx));
    setAttribute(marker, 'message', reh.getValue());
    this.addLayerAttribute(marker, ctx);
    addToMap(marker, markerMap);
  }

  private processBeatRpt(_beatRpt: Element, ctx: WalkContext): void {
    let es = childrenNamed(requirePartDatedMap(ctx, 'timeSignatureMap'), 'timeSignature');
    if (es.length === 0) {
      es = childrenNamed(requireGlobalDatedMap(ctx, 'timeSignatureMap'), 'timeSignature');
    }
    let beatLength = isNonEmpty(es) ? parseFloat(requireValue(last(es), 'denominator')) : 4;
    beatLength = (4.0 * this.ppq) / beatLength;
    this.processRepeat(beatLength, ctx);
  }

  private processMRpt(_mRpt: Element, ctx: WalkContext): void {
    this.processRepeat(this.getOneMeasureLength(ctx.part, ctx), ctx);
  }

  /** `mRpt2`: the two bars before now again, in the one `measure` that stands for both. */
  private processMRpt2(mRpt2: Element, ctx: WalkContext): void {
    this.repeatBars(2, mRpt2, ctx);
  }

  /** `multiRpt`: the `@num` bars before now again, one where it states none. */
  private processMultiRpt(multiRpt: Element, ctx: WalkContext): void {
    const num = multiRpt.getAttributeValue('num');
    this.repeatBars(num === null ? 1 : numberIn(num), multiRpt, ctx);
  }

  /**
   * Replay the `count` bars before now, each as long as it is, whatever meter it is in. A `count`
   * that is no whole number of bars, or of more than there are, is reported and repeats nothing.
   * O(bars met + entries repeated).
   */
  private repeatBars(count: number | null, sign: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;
    const { barStarts } = requireMovement(ctx);
    const now = partClock(ctx, ctx.part);
    const before = [...barStarts].filter((start) => start < now).sort((a, b) => a - b);
    const from = count === null || count < 1 ? undefined : before[before.length - count];
    if (from === undefined) {
      this.report(`There are no such bars to repeat before ${sign.toXML()}; it repeats nothing.`);
      return;
    }
    const timeframe = now - from;
    for (const start of before) if (start >= from) barStarts.add(start + timeframe);
    this.processRepeat(timeframe, ctx);
  }

  private processHalfmRpt(_halfmRpt: Element, ctx: WalkContext): void {
    this.processRepeat(0.5 * this.getOneMeasureLength(ctx.part, ctx), ctx);
  }

  /**
   * Replay the last `timeframe` ticks of the current part by copying its score entries
   * forward. This is what `mRpt`, `mRpt2`, `multiRpt`, `beatRpt` and `halfmRpt` all reduce
   * to — MEI's "repeat what just happened" shorthands, expanded eagerly rather than
   * expressed as sequencing.
   *
   * The backwards scan stops at the first entry older than `startDate`, which relies on the
   * score map being date-ordered ({@link addToMap}'s invariant). Copies are built
   * with `unshift`, so `els` ends up in forward order and the re-insertion preserves the
   * original sequence. Each copy's id is rewritten to `meico_repeats_<old>_<uuid>` — one
   * UUID per copied element, on the order-sensitive path.
   *
   * Layer filtering here is inverted relative to {@link isSameLayer}: an empty current layer
   * copies everything, otherwise only entries whose `layer` matches exactly.
   */
  private processRepeat(timeframe: number, ctx: WalkContext): void {
    if (ctx.part === null || requirePartDatedMap(ctx, 'score').children.length === 0) {
      return;
    }

    const currentDate = partClock(ctx, ctx.part);
    const startDate = currentDate - timeframe;
    const layer = Mei.getLayerId(ctx.layer);
    const { unstated } = requireMovement(ctx);
    const els: Draft[] = [];

    const scoreChildren = requirePartDatedMap(ctx, 'score').children;
    for (let idx = scoreChildren.length - 1; idx >= 0; --idx) {
      const e = elementAt(scoreChildren, idx, 'an entry of the score');
      const date = parseFloat(requireValue(e, 'date'));
      if (date < startDate) break;
      if (layer === '' || valueNamed(e, 'layer') === layer) {
        const copy = shallowCopy(e);
        requireAttribute(copy, 'date').value = String(date + timeframe);
        const idCopy = foundAttribute(copy, 'id');
        if (idCopy !== null) idCopy.value = `meico_repeats_${idCopy.value}_${uuidv4()}`;
        // A repeated note sounds as the one it repeats, whatever accidental that one still takes.
        const awaiting = unstated.get(e);
        if (awaiting !== undefined) unstated.set(copy, awaiting);
        els.unshift(copy);
      }
    }

    for (const el of els) {
      addToMap(el, partDatedMap(ctx, 'score'));
    }

    setPartClock(ctx, ctx.part, currentDate + timeframe);
  }

  private processMeasureRest(mRest: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;
    const rest = this.makeMeasureRest(mRest, ctx);
    if (rest === null) return;
    addToMap(rest, partDatedMap(ctx, 'score'));
    advancePartClock(ctx, ctx.part, parseFloat(requireValue(rest, 'duration')));
  }

  private makeMeasureRest(meiMRest: Element, ctx: WalkContext): Draft | null {
    const rest = newDraft('rest');
    copyIdInto(meiMRest, rest);
    let dur = 0.0;

    // the last `timeSignature` of the part's map, else of the global one
    const partSignatures =
      ctx.part === null
        ? []
        : childrenNamed(requirePartDatedMap(ctx, 'timeSignatureMap'), 'timeSignature');
    const signatures = isNonEmpty(partSignatures)
      ? partSignatures
      : childrenNamed(requireGlobalDatedMap(ctx, 'timeSignatureMap'), 'timeSignature');
    if (isNonEmpty(signatures)) {
      const ts = last(signatures);
      dur =
        (4.0 * this.ppq * parseFloat(requireValue(ts, 'numerator'))) /
        parseFloat(requireValue(ts, 'denominator'));
    }
    if (dur === 0.0) return null;

    setAttribute(rest, 'date', this.getMidiTimeAsString(ctx));
    setAttribute(rest, 'duration', String(dur));
    this.addLayerAttribute(rest, ctx);
    return rest;
  }

  private processMultiRest(multiRest: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;
    const rest = this.makeMeasureRest(multiRest, ctx);
    if (rest === null) return;
    setAttribute(rest, 'date', this.getMidiTimeAsString(ctx));
    addToMap(rest, partDatedMap(ctx, 'score'));
    const numValue = multiRest.getAttributeValue('num');
    const num = numValue === null ? 1 : parseInt(numValue);
    // The rest's own `duration`, read through one handle: `makeMeasureRest` always writes it,
    // and it is both multiplied in place here and added to the part's clock below.
    const duration = requireAttribute(rest, 'duration');
    const barLength = parseFloat(duration.value);
    const now = partClock(ctx, ctx.part);
    for (let bar = 1; bar < num; ++bar) requireMovement(ctx).barStarts.add(now + bar * barLength);
    if (num > 1) duration.value = String(barLength * num);
    advancePartClock(ctx, ctx.part, parseFloat(duration.value));
  }

  private processRest(rest: Element, ctx: WalkContext): void {
    const s = newDraft('rest');
    copyIdInto(rest, s);
    setAttribute(s, 'date', this.getMidiTimeAsString(ctx));
    const dur = this.computeDuration(rest, ctx);
    if (dur === 0.0) return;
    setAttribute(s, 'duration', String(dur));
    this.addLayerAttribute(s, ctx);
    advancePartClock(ctx, requirePart(ctx), dur);
    addToMap(s, partDatedMap(ctx, 'score'));
  }

  private processSpace(space: Element, ctx: WalkContext): void {
    for (
      let parent: Element | null = space.getParent();
      parent !== null;
      parent = parent.getParent()
    ) {
      switch (parent.getLocalName()) {
        case 'refrain':
        case 'syllable':
        case 'verse':
        case 'volta':
          return;
      }
      if (
        parent.getLocalName() === 'layer' ||
        parent.getLocalName() === 'measure' ||
        parent.getLocalName() === 'section' ||
        parent.getLocalName() === 'score' ||
        parent.getLocalName() === 'mdiv' ||
        parent.getLocalName() === 'body'
      )
        break;
    }
    this.processRest(space, ctx);
  }

  /**
   * The parts the control event `event` is for: those its `@part`, else its `@staff`, lists, in
   * that order, or `'all'` for `%all`. One that lists none is for the part the walk is in, which
   * is that of its start note where {@link computeControlEventTiming} moved it there, else for the
   * part of the staff its `@startid`, else its first `@plist` entry, stands in. Null where that
   * finds no part either. O(parts named × parts).
   */
  private partsOf(event: Element, ctx: WalkContext): readonly Draft[] | 'all' | null {
    const listed = firstPresent(
      event.getAttributeValue('part'),
      event.getAttributeValue('staff'),
    )?.trim();
    if (listed === '%all') return 'all';
    if (listed !== undefined && listed !== '') {
      const { parts } = requireMovement(ctx).msm;
      return listed
        .split(/\s+/)
        .flatMap((number) => parts.filter((part) => valueNamed(part, 'number') === number));
    }
    return mapPresent(ctx.part ?? this.partOfStart(event, ctx), (part) => [part]);
  }

  /** The part of the staff the element `event` starts at stands in; null where neither is found. */
  private partOfStart(event: Element, ctx: WalkContext): Draft | null {
    const start = startOf(event, ctx);
    if (start === null) return null;
    for (let e = parentElement(start); e !== null; e = parentElement(e))
      if (e.getLocalName() === 'staff') return this.getPart(staffReferenceOf(e), ctx);
    return null;
  }

  private processOctave(octave: Element, ctx: WalkContext): void {
    if (octave.getAttribute('dis') === null || octave.getAttribute('dis.place') === null) {
      this.report(
        `Cannot process MEI element ${octave.toXML()}. Missing attribute 'dis' or 'dis.place'.`,
      );
      return;
    }

    let result: number;
    switch (octave.getAttributeValue('dis')) {
      case '8':
        result = 12.0;
        break;
      case '15':
        result = 24.0;
        break;
      case '22':
        result = 36.0;
        break;
      // Unreachable: the guard at the top of the method has already returned for a missing
      // `@dis`. Named alongside the default because that is where a reader asks.
      case null:
      default:
        this.report(
          `An invalid octave transposition occured (dis=${octave.getAttributeValue('dis')}).`,
        );
        return;
    }

    if (octave.getAttributeValue('dis.place') === 'below') {
      result = -result;
    } else if (octave.getAttributeValue('dis.place') !== 'above') {
      this.report(
        `An invalid octave transposition occured (dis.place=${octave.getAttributeValue('dis.place')}).`,
      );
      return;
    }

    const timing = this.computeControlEventTiming(octave, ctx.part, ctx);
    if (timing === null) return;
    const date = timing.date;

    const parts = this.partsOf(octave, ctx);
    if (parts === null || parts === 'all') {
      const trans = newDraft('addTransposition');
      setAttribute(trans, 'date', String(date));
      setAttribute(trans, 'semi', String(result));
      copyIdInto(octave, trans);
      this.closeSpan(trans, timing.end, ctx);
      const miscMap = requireGlobalDatedMap(ctx, 'miscMap');
      addToMap(trans, miscMap);
    } else {
      let multiIDs = false;
      for (const part of parts) {
        const trans = newDraft('addTransposition');
        setAttribute(trans, 'date', String(date));
        setAttribute(trans, 'semi', String(result));
        copyIdInto(octave, trans);
        const transId = xmlIdOf(trans);
        if (transId !== null)
          transId.value = transId.value + (multiIDs ? `_meico_${uuidv4()}` : '');
        this.closeSpan(trans, timing.end, ctx);
        addToMap(trans, requireDatedMap(part, 'miscMap'));
        this.addLayerAttribute(trans, ctx);
        multiIDs = true;
      }
    }
  }

  private processPedal(pedal: Element, ctx: WalkContext): void {
    if (pedal.getAttribute('dir') === null) {
      this.report(`Cannot process MEI element ${pedal.toXML()}. Missing attribute 'dir'.`);
      return;
    }
    const timing = this.computeControlEventTiming(pedal, ctx.part, ctx);
    if (timing === null) return;
    const date = timing.date;

    let att = pedal.getAttribute('part');
    if (att === null) att = pedal.getAttribute('staff');
    if (att === null || att.getValue() === '' || att.getValue() === '%all') {
      const pedalMapEntry = newDraft('pedal');
      setAttribute(pedalMapEntry, 'date', String(date));
      setAttribute(pedalMapEntry, 'state', requireAttributeValue('dir', pedal));
      copyIdInto(pedal, pedalMapEntry);
      this.closeSpan(pedalMapEntry, timing.end, ctx);
      const pedalMap = requireGlobalDatedMap(ctx, 'pedalMap');
      addToMap(pedalMapEntry, pedalMap);
    } else {
      const staffString = att.getValue();
      const staffs = staffString.split(/\s+/);
      let multiIDs = false;
      const parts = requireMovement(ctx).msm.parts;
      for (const staff of staffs) {
        for (const part of parts) {
          if (valueNamed(part, 'number') !== staff) continue;
          const pedalMapEntry = newDraft('pedal');
          setAttribute(pedalMapEntry, 'date', String(date));
          setAttribute(pedalMapEntry, 'state', requireAttributeValue('dir', pedal));
          copyIdInto(pedal, pedalMapEntry);
          const pId = xmlIdOf(pedalMapEntry);
          if (pId !== null) pId.value = pId.value + (multiIDs ? `_meico_${uuidv4()}` : '');
          this.closeSpan(pedalMapEntry, timing.end, ctx);
          const pedalMap = requireDatedMap(part, 'pedalMap');
          addToMap(pedalMapEntry, pedalMap);
          this.addLayerAttribute(pedalMapEntry, ctx);
          multiIDs = true;
        }
      }
    }
  }

  /**
   * Convert one MEI `note` into an MSM `note`, the innermost step of the whole conversion.
   *
   * Order of operations, all of which matter:
   * 1. give the note an id if its chord has articulations, since those reference notes by
   *    id and an anonymous note could not be addressed;
   * 2. descend into the note first ({@link convertElement}) — an `accid` or `artic` child
   *    must be seen *before* the pitch and articulation are computed;
   * 3. {@link checkSlurs} then {@link processArtic}, in that order, so articulation can see
   *    the slur state;
   * 4. compute pitch, bail out at -1 (unpitched: the MSM note is discarded), then duration;
   * 5. advance the part clock only when not inside a chord — chord members all start together,
   *    and the chord itself moves the clock once;
   * 6. write `pnum`, `date` and `midi.dur` back onto the *MEI* element as well, because later
   *    references (arpeggio ordering, `startid` lookups) read them from there.
   *
   * Ties are resolved by first character of `tie` (`i`nitial / `m`edial / `t`erminal),
   * inherited from the chord when the note has none: an initial tie marks the MSM note,
   * while medial and terminal ties reach back into the part's score map to extend the note
   * that was tied from, rather than emitting a second note.
   */
  private processNote(note: Element, ctx: WalkContext): void {
    if (ctx.part === null) return;

    if (
      ctx.chord !== null &&
      ctx.chord.getAttribute('hasArticulations') !== null &&
      attribute('id', note) === null
    ) {
      note.addAttribute(
        new Attribute('xml:id', 'http://www.w3.org/XML/1998/namespace', `meico_${uuidv4()}`),
      );
    }

    this.convertElement(note, ctx);

    const date = this.getMidiTime(ctx);
    const s = newDraft('note');
    copyIdInto(note, s);
    setAttribute(s, 'date', String(date));

    const reading = this.computePitch(note, ctx);
    if (reading === null) return;
    writeSpelling(s, reading.spelling);
    this.awaitAccidental(s, note, reading, ctx);

    if (note.getAttribute('accid') !== null) this.enterAccidental(note, ctx);

    const dur = this.computeDuration(note, ctx);
    setAttribute(s, 'duration', String(dur));

    if (ctx.chord === null) setPartClock(ctx, ctx.part, date + dur);

    // read back by `resolveGraceGroups`
    note.addAttribute(new Attribute('pnum', String(reading.spelling.pitch)));
    note.addAttribute(new Attribute('date', String(date)));

    // handle ties
    let tie = 'n';
    // the note's own `@tie`, else the enclosing chord's
    const tieValue = firstPresent(
      note.getAttributeValue('tie'),
      mapPresent(ctx.chord, (chord) => chord.getAttributeValue('tie')),
    );
    if (tieValue !== null) tie = tieValue.charAt(0);
    switch (tie) {
      case 'n':
        break;
      case 'i':
        setAttribute(s, 'tie', 'true');
        break;
      case 'm':
      case 't': {
        // The note this tie continues, looked for from the end of the part's score backwards:
        // the first one at the same pitch that ends exactly where this one starts.
        // {@link lastFirstWhere} is lazy and `.find` stops pulling at the first hit, so a tie
        // whose partner is the note just before it costs one step. Materialising the walk
        // instead makes this quadratic in the notes converted so far.
        const { pitchBefore } = requireMovement(ctx);
        const partner = lastFirstWhere(
          requirePartDatedMap(ctx, 'score'),
          (entry) => entry.localName === 'note' && attributeNamed(entry, 'tie') !== null,
        ).find(
          (p) =>
            (pitchBefore.get(p) ?? valueNamed(p, 'midi.pitch')) === valueNamed(s, 'midi.pitch') &&
            parseFloat(requireValue(p, 'date')) + parseFloat(requireValue(p, 'duration')) === date,
        );
        if (partner !== undefined) {
          setAttribute(
            partner,
            'duration',
            String(parseFloat(requireValue(partner, 'duration')) + dur),
          );
          if (tie === 't') removeAttribute(partner, requireAttribute(partner, 'tie'));
          return;
        }
      }
    }

    // handle lyrics
    const lyrics = requireMovement(ctx).lyrics;
    s.children.push(...lyrics);
    lyrics.length = 0;

    this.addLayerAttribute(s, ctx);
    addToMap(s, partDatedMap(ctx, 'score'));
  }

  /**
   * "What tick are we at?" — the clock the whole conversion writes dates from.
   *
   * There is no single counter. The answer is taken from the innermost context that has
   * one, in this order: the MSM part being filled, else the current measure's start, else the
   * latest clock across all parts of the movement, else {@link OPENING_TICK}. The fallback
   * chain is what lets global events (a `scoreDef`, a `section`) get a date without a part.
   *
   * O(parts) outside any part and measure, O(1) otherwise.
   */
  protected getMidiTime(ctx: WalkContext): number {
    if (ctx.part !== null) return partClock(ctx, ctx.part);
    if (ctx.measureStart !== null) return ctx.measureStart;
    if (ctx.movement === null) return OPENING_TICK;
    return latestTick(OPENING_TICK, ctx.movement.clocks.values());
  }

  /** {@link getMidiTime} as an MSM date writes it. */
  protected getMidiTimeAsString(ctx: WalkContext): string {
    return String(this.getMidiTime(ctx));
  }

  /** one measure in ticks under the time signature in force; `4 * ppq` is a whole note */
  protected getOneMeasureLength(msmPartContext: Draft | null, ctx: WalkContext): number {
    const [numerator, denominator] = this.getCurrentTimeSignature(msmPartContext, ctx);
    return (4.0 * this.ppq * numerator) / denominator;
  }

  /**
   * The time signature in force, as `[numerator, denominator]`, resolved in this order:
   * the part's own `timeSignatureMap`, else the global one, else a `meter` element on the
   * `work` in `meiHead`, else 4/4.
   *
   * "In force" means the last entry of the map, not the last one at or before the current
   * date — the maps are built in document order as the walk proceeds, so their final entry is
   * the most recent one seen. That holds only while the conversion is running forward through
   * the score, which is why this is not a general lookup.
   */
  protected getCurrentTimeSignature(
    msmPartContext: Draft | null,
    ctx: WalkContext,
  ): readonly [number, number] {
    let es: Draft[] | null = null;
    if (msmPartContext !== null) es = requireDatedMap(msmPartContext, 'timeSignatureMap').children;
    if (es === null || es.length === 0)
      es = requireGlobalDatedMap(ctx, 'timeSignatureMap').children;
    const work = ctx.movement === null ? null : ctx.movement.work;
    if (es.length === 0 && work !== null) {
      const meter = work.getFirstChildElement('meter');
      if (meter !== null) {
        const count = meter.getAttribute('count');
        const unit = meter.getAttribute('unit');
        return [
          count === null ? 4.0 : parseFloat(count.getValue()),
          unit === null ? 4.0 : parseFloat(unit.getValue()),
        ];
      }
    }

    const lastEntry = isNonEmpty(es) ? last(es) : null;
    const denom = lastEntry === null ? 4.0 : parseFloat(requireValue(lastEntry, 'denominator'));
    const num = lastEntry === null ? 4.0 : parseFloat(requireValue(lastEntry, 'numerator'));

    return [num, denom];
  }

  protected computeMeasureLength(numerator: number, denominator: number): number {
    return (4.0 * this.ppq * numerator) / denominator;
  }

  protected getPart(id: string, ctx: WalkContext): Draft | null {
    // The empty string is the miss this screens for: `getAttributeValue` hands back `''` for an
    // absent attribute, and every caller reads the id that way.
    if (id === '') return null;
    return findLast(
      requireMovement(ctx).msm.parts,
      (part) => valueNamed(part, 'number') === id || foundAttribute(part, 'id')?.value === id,
    );
  }

  /** the layer the walk is in, `@def` before `@n` as {@link Mei.getLayerId}; null for none */
  private static layerOf(ctx: WalkContext): string | null {
    const layer = ctx.layer;
    if (layer === null) return null;
    return firstPresent(layer.getAttributeValue('def'), layer.getAttributeValue('n'));
  }

  /** mark the MSM entry `toThis` with the layer the walk is in, if any */
  protected addLayerAttribute(toThis: Draft, ctx: WalkContext): void {
    const layerId = Mei2MsmConverter.layerOf(ctx);
    if (layerId !== null) setAttribute(toThis, 'layer', layerId);
  }

  /**
   * Give an MSM span entry its end: `date.end` when `end` is a date; otherwise park it until
   * the walk reaches the measure or element the end lies in. An open span gets no end.
   */
  private closeSpan(entry: Draft, end: SpanEnd, ctx: WalkContext): void {
    switch (end.kind) {
      case 'date':
        setAttribute(entry, 'date.end', String(end.date));
        return;
      case 'laterMeasure':
        requireMovement(ctx).pendingMeasureEnds.push({
          entry,
          measures: end.measures,
          beat: end.beat,
        });
        return;
      case 'element': {
        const pending = requireMovement(ctx).pendingElementEnds;
        const waiting = pending.get(end.endid);
        if (waiting === undefined) pending.set(end.endid, [entry]);
        else waiting.push(entry);
        return;
      }
      case 'open':
        return;
    }
  }

  /**
   * Close every parked span whose `endid` names `e`, in the order they were parked: each ends
   * when `e` has sounded. Called for every element the walk meets.
   *
   * O(1) when nothing waits for `e`, O(spans waiting for `e`) otherwise.
   */
  protected checkEndid(e: Element, ctx: WalkContext): void {
    if (ctx.movement === null) return;
    const id = `#${getAttributeValue('id', e)}`;
    const waiting = ctx.movement.pendingElementEnds.get(id);
    if (waiting === undefined) return;
    ctx.movement.pendingElementEnds.delete(id);
    for (const parked of waiting)
      setAttribute(
        parked,
        'date.end',
        String(this.getMidiTime(ctx) + this.computeDuration(e, ctx)),
      );
  }

  /**
   * Convert an MEI `tstamp` — a 1-based beat number within the current measure, where the beat
   * unit is the time signature's denominator — into an absolute MSM tick.
   *
   * Hence the `- 1.0`, and hence the clamp: a `tstamp` below 1 is out of range and is
   * treated as the downbeat rather than as a negative offset. With no `tstamp` or no
   * current measure there is nothing to convert and the current clock is returned instead.
   */
  protected tstampToTicks(
    tstamp: string | null,
    msmPartContext: Draft | null,
    ctx: WalkContext,
  ): number {
    if (tstamp === null || tstamp === '' || ctx.measureStart === null) return this.getMidiTime(ctx);

    let date = parseFloat(tstamp);
    date = date < 1.0 ? 0.0 : date - 1.0;

    const denom = this.getCurrentTimeSignature(msmPartContext, ctx)[1];
    const tstampToTicksConversionFactor = (4.0 * this.ppq) / denom;

    return date * tstampToTicksConversionFactor + ctx.measureStart;
  }

  /**
   * Works out when a control event (phrase, tuplet span, octave line, pedal) starts and
   * ends, in MSM ticks. The one routine every control-event handler funnels through.
   *
   * The start date comes from `tstamp.ges` if present, else `tstamp`. If neither exists the
   * event has no timing of its own and must borrow it from the note, chord or rest it starts at
   * ({@link startOf}): the event is moved in the MEI tree to sit immediately before that one,
   * marked `dontRepositionMeAgain`, and null is returned so the caller gives up for now — the
   * walk will reach the event again in its new position, where `getMidiTime()` yields the right
   * date. That marker attribute stops the move from repeating forever; both the move and the
   * marker are on the conversion's private copy of the MEI.
   *
   * The end is whichever of these exists, in this order: `dur`, `tstamp2.ges`, `tstamp2`,
   * `endid`; see {@link SpanEnd}. A `tstamp2` of the form `<measures>m+<beat>` resolves to a
   * date here only when `<measures>` is `0` or absent, i.e. the span ends in the same measure.
   *
   * @return the timing, or null if the event was repositioned and is to be processed on the next
   *   encounter
   */
  protected computeControlEventTiming(
    event: Element,
    msmPartContext: Draft | null,
    ctx: WalkContext,
  ): ControlEventTiming | null {
    let att = event.getAttribute('tstamp.ges');
    if (att === null) {
      att = event.getAttribute('tstamp');
      if (att === null && event.getAttribute('dontRepositionMeAgain') === null) {
        const node = startOf(event, ctx);
        if (node !== null) {
          const parent = requireParentElement(node);
          event.detach();
          parent.insertChild(event, parent.indexOf(node));
          event.addAttribute(new Attribute('dontRepositionMeAgain', 'true'));
          return null;
        }
      }
    }
    const tstamp = att === null ? null : att.getValue();
    const date: number = this.tstampToTicks(tstamp, msmPartContext, ctx);

    if (event.getAttribute('dur') !== null)
      return { date, end: { kind: 'date', date: date + this.computeDuration(event, ctx) } };

    const tstamp2 = firstPresent(
      event.getAttributeValue('tstamp2.ges'),
      event.getAttributeValue('tstamp2'),
    );
    if (tstamp2 !== null) {
      // `<measures>m+<beat>`, or a bare `<beat>`
      const parts = tstamp2.split('m+');
      const first = elementAt(parts, 0, "a tstamp2 split on 'm+'");
      const beat = parts[1];
      if (beat === undefined)
        return {
          date,
          end: { kind: 'date', date: this.tstampToTicks(first, msmPartContext, ctx) },
        };
      if (first === '0')
        return { date, end: { kind: 'date', date: this.tstampToTicks(beat, msmPartContext, ctx) } };
      return { date, end: { kind: 'laterMeasure', measures: parseInt(first), beat } };
    }

    const endid = event.getAttributeValue('endid');
    return { date, end: endid === null ? { kind: 'open' } : { kind: 'element', endid } };
  }

  /**
   * The duration of `ofThis` in MSM ticks — the single most parity-critical computation in
   * the file. Four stages, in this order, and the order is the arithmetic:
   *
   * 1. Base value. From `dur` on the element; failing that, from the enclosing `chord`'s
   *    `dur`; failing that, from the nearest applicable `dur.default` recorded in the part's
   *    `miscMap` (falling back to the global one), matched by layer. `breve` and `long` are
   *    special-cased to 8 and 16 quarters because they are words, not divisors; everything else
   *    is `4 * ppq / parseInt(dur)`. `focus` is set alongside the base value and the later
   *    stages read dots from `focus`, not from `ofThis`, so a note inheriting its `dur` from
   *    its chord inherits the chord's dots too.
   * 2. Dots. Each dot adds half of what the previous step added, accumulated in a running `d`,
   *    not recomputed as `dur * (2 - 2^-n)`. `childDots` is honoured as well; it is how a chord
   *    records dots that live on its children.
   * 3. Tuplets by nesting. Walk the MEI ancestors up to the `mdiv` and, for every `tuplet` on
   *    the way, scale by `numbase / num`. Nested tuplets therefore multiply. A `tuplet` missing
   *    either attribute makes the whole duration 0 rather than being skipped — Java does the
   *    same.
   * 4. Tuplets by span. `tupletSpan` elements apply to elements that are not inside a `tuplet`,
   *    so they are kept in a `tupletSpanMap` and matched by date and layer here. Expired spans
   *    (`date.end` already passed) are deleted from the map as a side effect of this walk,
   *    which is why it runs backwards and why this method is not free of effects.
   *
   * Elements whose name is not in the regex at the top have no duration by definition and
   * return 0, as do grace notes: they sound, but they take no time from the measure.
   *
   * Every literal, every division and the `parseFloat`/`parseInt` split above are compared
   * against the Java reference through the MSM tick values. Do not simplify the expressions.
   */
  protected computeDuration(ofThis: Element, ctx: WalkContext): number {
    if (
      !ofThis
        .getLocalName()
        .match(/^(bTrem|chord|dynam|fTrem|halfmRpt|mRest|mSpace|note|octave|rest|tuplet|space)$/)
    ) {
      return 0.0;
    }

    if (ofThis.getAttribute('grace') !== null) return 0.0;

    let dur: number;
    const chord = ctx.chord;
    let focus = ofThis;

    {
      let sdur = '';
      const ownDur = ofThis.getAttributeValue('dur');
      const chordDur = chord === null ? null : chord.getAttributeValue('dur');
      if (ownDur !== null) {
        sdur = ownDur;
      } else {
        if (chord !== null && chordDur !== null) {
          focus = chord;
          sdur = chordDur;
        } else {
          const durDefault = defaultInForce(
            ctx,
            'dur.default',
            Mei.getLayerId(Mei.getLayer(ofThis)),
          );
          if (durDefault === null) return 0.0;
          sdur = requireValue(durDefault, 'dur');
          if (sdur === '') return 0.0;
        }
      }

      switch (sdur) {
        case 'breve':
          dur = 8.0 * this.ppq;
          break;
        case 'long':
          dur = 16.0 * this.ppq;
          break;
        default:
          dur = (4.0 * this.ppq) / parseInt(sdur);
      }
    }

    {
      let dots = 0;
      const ownDots = focus.getAttributeValue('dots');
      if (ownDots !== null) {
        dots = parseInt(ownDots);
      } else {
        const childDots = focus.getAttributeValue('childDots');
        if (childDots !== null) dots = parseInt(childDots);
        if (dots === 0 && chord !== null) {
          const chordDots = chord.getAttributeValue('dots');
          if (chordDots !== null) dots = parseInt(chordDots);
        }
      }
      for (let d = dur; dots > 0; --dots) {
        d /= 2;
        dur += d;
      }
    }

    // tuplets
    for (
      let e = parentElement(focus);
      e !== null && e.getLocalName() !== 'mdiv';
      e = parentElement(e)
    ) {
      if (e.getLocalName() === 'tuplet') {
        const numbase = e.getAttributeValue('numbase');
        const num = e.getAttributeValue('num');
        if (numbase === null || num === null) return 0.0;
        dur *= parseFloat(numbase) / parseInt(num);
      }
    }

    // tupletSpans: each is a part's, so an octave line between the staves is in none
    if (ctx.part === null) return dur;
    const tps = childrenNamed(
      requireChild(requirePartDatedMap(ctx, 'miscMap'), 'tupletSpanMap'),
      'tupletSpan',
    );

    // Backwards, and the direction is arithmetic: `dur` accumulates by multiplication and
    // floating-point multiplication is not associative, so visiting the spans in the other
    // order would change the last bits of every tuplet duration. An index walk rather than
    // `for..of` over a reversed copy, which measured 4% slower on a 2000-note score
    // (`scripts/bench.mjs`); this runs once per note.
    for (let i = tps.length - 1; i >= 0; --i) {
      const ts = elementAt(tps, i, 'the tuplet spans in scope');
      const dateEnd = valueNamed(ts, 'date.end');
      if (dateEnd !== null && parseFloat(dateEnd) <= this.getMidiTime(ctx)) {
        removeChild(requireChild(requirePartDatedMap(ctx, 'miscMap'), 'tupletSpanMap'), ts);
        continue;
      }
      if (!Mei2MsmConverter.isSameLayer(ts, Mei.getLayerId(ctx.layer))) continue;
      // `date`, `numbase` and `num` are written together by `processTupletSpan`, so a span
      // missing any of them is a defect in this converter rather than in the score.
      if (parseFloat(requireValue(ts, 'date')) <= this.getMidiTime(ctx))
        dur *= parseFloat(requireValue(ts, 'numbase')) / parseInt(requireValue(ts, 'num'));
    }

    return dur;
  }

  /**
   * The MIDI pitch of a note and the spelling that produced it. The other half of the
   * parity-critical arithmetic, alongside {@link computeDuration}.
   *
   * ### `.ges` beats written, everywhere
   *
   * MEI's `pname.ges`, `oct.ges` and `accid.ges` are the gestural (sounding) values; the
   * unsuffixed ones are what is written on the page. Wherever both exist the gestural one wins,
   * and a gestural value also suppresses the work that would have derived it: `accid.ges`
   * clears `checkKeySign`, having both `pname.ges` and `oct.ges` skips the entire
   * transposition section, because a gestural pitch is already transposed by definition, and
   * `oct.ges` alone skips the octave lines: the octave it states has them in it.
   *
   * ### Where each component comes from
   *
   * - pitch name: `pname.ges` (unless `'none'`), else `pname`; no pname at all means this is
   *   not a pitched note and null is returned;
   * - octave: `oct.ges`, else `oct`, else the nearest layer-matching `oct.default` from the
   *   part's `miscMap` (global as fallback). When it has to fall back this far it writes the
   *   resolved `oct` back onto the MEI element, so later passes see it;
   * - accidental, in four escalating steps: `accid.ges`; else `accid`; else the most recent
   *   {@link MovementContext.accidentals} entry of the note's layer for the same pname *and*
   *   octave — MEI accidentals are octave-specific here; else the key signature. One of another
   *   layer comes in once the staff is walked ({@link shareAccidentals}).
   *
   * ### Key signature resolution
   *
   * Part-local before global, but only if the local one is not older: a global key signature
   * dated later than the local one wins, and is then copied into the local map so subsequent
   * notes in this part find it directly. An accidental in the key signature matches by pitch
   * class (`pname2midi(pname) % 12`) against the entry's `midi.pitch` or `pitchname`.
   *
   * ### Transposition
   *
   * Four sources add up: global and part-local `transposition` and `addTransposition`
   * entries in the `miscMap`s. A `transposition` replaces the one before it
   * ({@link addTranspositionInForce}), while every `addTransposition` in force stacks
   * ({@link addStackedTranspositions}).
   *
   * @param readOnly compute the pitch and nothing else: the `oct` fallback is not written back
   *   onto the MEI element, and a newer global key signature is not copied into the part's map.
   *   For a note the MSM does not get — a grace note — whose reading must not change the MSM.
   * @return the pitch and what it was read from, or null if `ofThis` carries no pitch name
   */
  protected computePitch(ofThis: Element, ctx: WalkContext, readOnly = false): PitchReading | null {
    let pname: string;
    let accid = '';
    let carried: BarAccidental | null = null;
    const layerId = Mei.getLayerId(Mei.getLayer(ofThis));
    let oct = 0.0;
    let trans = 0;
    let checkKeySign = false;

    // `.ges` ("gestural", i.e. as performed) wins over the written spelling for all three of
    // pitch name, octave and accidental.
    const pnameGes = ofThis.getAttributeValue('pname.ges');
    if (pnameGes !== null && pnameGes !== 'none') {
      pname = pnameGes;
    } else {
      const pnameWritten = ofThis.getAttributeValue('pname');
      if (pnameWritten !== null) {
        pname = pnameWritten;
        checkKeySign = true;
      } else {
        return null;
      }
    }

    const octGes = ofThis.getAttributeValue('oct.ges');
    const octWritten = ofThis.getAttributeValue('oct');
    if (octGes !== null) {
      oct = parseFloat(octGes);
    } else {
      if (octWritten !== null) {
        oct = parseFloat(octWritten);
      } else {
        const octDefault = defaultInForce(ctx, 'oct.default', layerId);
        if (octDefault !== null) oct = parseFloat(requireValue(octDefault, 'oct'));
        if (!readOnly) ofThis.addAttribute(new Attribute('oct', String(oct)));
      }
    }

    const accidGes = ofThis.getAttributeValue('accid.ges');
    const accidWritten = ofThis.getAttributeValue('accid');
    if (accidGes !== null) {
      accid = accidGes;
      checkKeySign = false;
    } else {
      if (accidWritten !== null) {
        accid = accidWritten;
        if (accid !== '') checkKeySign = false;
      } else {
        // The most recent accidental of this layer in this measure on the same pitch and octave.
        carried = findLast(
          requireMovement(ctx).accidentals,
          ({ element, layer }) => layer === ctx.layer && isAt(element, pname, oct),
        );
        if (carried !== null) {
          accid = accidentalOf(carried.element);
          checkKeySign = accid === '';
        }
        if (checkKeySign) {
          const keySigMapLocal = ctx.part === null ? null : partDatedMap(ctx, 'keySignatureMap');
          const keySigMapGlobal = globalDatedMap(ctx, 'keySignatureMap');

          const keySigLocal = keySignatureInForce(keySigMapLocal, layerId);
          const keySigGlobal = keySignatureInForce(keySigMapGlobal, layerId);

          let keySig = keySigLocal;
          if (
            keySig === null ||
            (keySigGlobal !== null &&
              parseFloat(requireValue(keySig, 'date')) <
                parseFloat(requireValue(keySigGlobal, 'date')))
          ) {
            keySig = keySigGlobal;
            if (
              !readOnly &&
              keySigMapLocal !== null &&
              keySigGlobal !== null &&
              keySigMapLocal.children.length > 0
            ) {
              addToMap(deepCopy(keySigGlobal), keySigMapLocal);
            }
          }

          if (keySig !== null) {
            for (const a of childrenNamed(keySig, 'accidental')) {
              const midiPitch = valueNamed(a, 'midi.pitch');
              const pitchname = valueNamed(a, 'pitchname');
              let aPitch: number;
              if (midiPitch !== null) aPitch = parseFloat(midiPitch);
              else if (pitchname !== null) aPitch = pname2midi(pitchname);
              else continue;
              const pitchOfThis = pname2midi(pname) % 12;
              if (aPitch === pitchOfThis) {
                // `makeKeySignature` writes `value` on every `accidental` it emits — and
                // these come from an MSM keySignatureMap this converter filled itself.
                accid = requireValue(a, 'value');
                break;
              }
            }
          }
        }
      }
    }

    // A gestural pitch is already transposed, and a gestural octave already has the octave lines
    // in it. Global before part-local, `transposition` before `addTransposition`: the order the
    // reference accumulates them in.
    if (ofThis.getAttribute('pname.ges') === null || octGes === null) {
      const now = this.getMidiTime(ctx);
      const maps = [requireGlobalDatedMap(ctx, 'miscMap')];
      if (ctx.part !== null) maps.push(requirePartDatedMap(ctx, 'miscMap'));
      trans = foldl(maps, trans, (sum, miscMap) => {
        const transposed = addTranspositionInForce(sum, miscMap, now, layerId);
        return octGes === null
          ? addStackedTranspositions(transposed, miscMap, now, layerId)
          : transposed;
      });
    }

    const alteration = checkKeySign
      ? accid === ''
        ? 0.0
        : parseFloat(accid)
      : accidString2decimal(accid);
    const spelling = spellingOf(pname, oct, alteration, trans);
    if (spelling === null) return null;
    const stated = accidGes !== null || (accidWritten !== null && accidWritten !== '');
    return { spelling, pname, oct, trans, stated, carried };
  }

  /** the working attributes {@link msmCleanup} strips, wherever they occur */
  private static readonly MSM_SCAFFOLDING_ATTRIBUTES = ['tie', 'layer'] as const;

  /**
   * Remove from `msm` everything the conversion needed but the MSM format does not define: each
   * environment's `miscMap` (the converter's scratch space for defaults, tuplet spans and the
   * like), and the working attributes of {@link MSM_SCAFFOLDING_ATTRIBUTES} and a `goto`'s `n`
   * wherever they occur. The maps this leaves empty go once the document is frozen
   * (`deleteEmptyMaps`).
   *
   * This is what {@link MeiConversionSettings.cleanup} switches on. Attributes are matched on
   * local name: MSM carries no namespaced attribute but `xml:id`. O(drafts + attributes).
   */
  private static msmCleanup(msm: MsmDraft): void {
    const strip = (draft: Draft, name: string): void => {
      const attribute = attributeNamed(draft, name);
      if (attribute !== null) removeAttribute(draft, attribute);
    };
    const stripTree = (draft: Draft): void => {
      for (const name of Mei2MsmConverter.MSM_SCAFFOLDING_ATTRIBUTES) strip(draft, name);
      if (draft.localName === 'goto') strip(draft, 'n');
      draft.children.forEach(stripTree);
    };
    for (const environment of [msm.global, ...msm.parts]) {
      for (const miscMap of childrenNamed(environment, 'miscMap'))
        removeChild(environment, miscMap);
      stripTree(environment);
    }
  }

  /**
   * Move everything in a measure that is not staff content to the front.
   *
   * Control events (`dynam`, `tempo`, `dir`, `slur`, …) are commonly encoded after the staves
   * they apply to, but the converter is a single forward pass: a dynamic must be seen before
   * the notes it colours, or it would be dated after them. Hoisting every subtree with no
   * `staff`/`oStaff` inside it to position 0 gives the walk that order.
   *
   * The backwards loop combined with `insertChild(subtree, 0)` preserves the relative order of
   * the hoisted elements; walking forwards would reverse them.
   */
  protected static reorderMeasureContent(measure: Element): void {
    const isStaffLike = (element: Element): boolean => {
      const name = element.getLocalName();
      return name === 'staff' || name === 'oStaff';
    };
    const subtrees = measure.getChildElements();
    for (let i = subtrees.size() - 1; i >= 0; --i) {
      const subtree = subtrees.get(i);
      if (!isStaffLike(subtree) && descendantElements(subtree, isStaffLike).length === 0) {
        subtree.detach();
        measure.insertChild(subtree, 0);
      }
    }
  }

  /**
   * Translate a barline into MSM sequencing commands — the `marker`/`goto` pairs that
   * `resolveSequencingMaps` later expands into actual repeats.
   *
   * `rptstart` drops a "repetition start" marker; `rptend` emits a `goto` that jumps back
   * to it; `rptboth` does both, in that order — the goto is written *before* the marker so
   * that a `rptboth` barline jumps back to the *previous* repeat start rather than to
   * itself. `end` marks "fine". Anything else is not a sequencing instruction and returns.
   *
   * The goto's target is found by scanning the map backwards for the newest marker strictly
   * *before* this date; failing that the target stays `date 0` with an empty id, i.e. jump
   * to the beginning.
   */
  protected static barline2SequencingCommand(
    barline: string,
    date: number,
    sequencingMap: Draft,
  ): void {
    let markerMessage: string | null = null;
    let makeGoto = false;

    switch (barline) {
      case 'end':
        markerMessage = 'fine';
        break;
      case 'rptstart':
        markerMessage = 'repetition start';
        break;
      case 'rptboth':
        markerMessage = 'repetition start';
        makeGoto = true;
        break;
      case 'rptend':
        makeGoto = true;
        break;
      default:
        return;
    }

    if (makeGoto) {
      const gt = newDraft('goto');
      setAttribute(gt, 'date', String(date));
      setAttribute(gt, 'activity', '1');
      setAttribute(gt, 'target.date', '0');
      setAttribute(gt, 'target.id', '');
      addToMap(gt, sequencingMap);
      const target = findLast(
        markers(sequencingMap, (message) => message === 'repetition start' || message === 'fine'),
        (marker) => parseFloat(requireValue(marker, 'date')) < date,
      );
      if (target !== null) {
        requireAttribute(gt, 'target.date').value = requireValue(target, 'date');
        requireAttribute(gt, 'target.id').value = `#${requireValue(target, 'id')}`;
      }
    }

    if (markerMessage !== null) {
      const marker = newDraft('marker');
      setAttribute(marker, 'date', String(date));
      setAttribute(marker, 'message', markerMessage);
      setXmlId(marker, `meico_${uuidv4()}`);
      addToMap(marker, sequencingMap);
    }
  }

  /**
   * Does `e` apply to the layer `layerId`? The voice filter used throughout the converter.
   *
   * `e`'s `layer` attribute may name several layers, space separated. An element with no
   * `layer` attribute applies everywhere, and an empty `layerId` — what {@link Mei.getLayerId}
   * returns for unlayered music — matches everything, so the filter is inert on scores that do
   * not use layers at all.
   */
  public static isSameLayer(e: Draft, layerId: string): boolean {
    const layerAttribute = valueNamed(e, 'layer');
    if (layerAttribute !== null) {
      const layers = layerAttribute.trim().split(/\s+/);
      for (const layer of layers) {
        if (layer === layerId) return true;
      }
      return false;
    }
    return true;
  }
}
