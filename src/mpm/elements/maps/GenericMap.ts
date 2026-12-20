import { Attribute, Element } from '../../../xml/XomTypes.js';
import { AbstractXmlSubtree } from '../../../xml/AbstractXmlSubtree.js';
import { attribute, getAttributeValue } from '../../../xml/tree.js';
import { isMapName } from '../../names.js';
import { Header } from '../Header.js';
import type { KeyValue } from '../../../supplementary/KeyValue.js';
import {
  collectionNameOfKind,
  styleOfKind,
  type StyleKind,
  type StyleOfKind,
} from '../styles/style.js';
import { elementAt, lowerBoundBy, optionAt, scanl, upperBoundBy } from '../../../prelude/seq.js';
import {
  err,
  flatMapPresent,
  isErr,
  mapPresent,
  ok,
  orCompute,
  type Result,
} from '../../../prelude/index.js';
import { attemptParse, type MpmParseError } from '../parseError.js';
import type { MapRecord } from '../../record/document.js';
import { headerEnvironmentOf } from '../../record/view.js';
import { readElement } from '../../record/xml.js';
import { StyleDefinitions, type RenderScope } from '../../render/scope.js';
import {
  patchAttributes,
  readAttributes,
  writeAttributes,
  type AttributeTable,
} from '../../../xml/attributeTable.js';

const MPM_NAMESPACE = 'http://www.cemfi.de/mpm/ns/1.0';

/** The date an entry of {@link GenericMap.elements} is sorted by. */
function entryDate(entry: KeyValue<number, Element>): number {
  return entry.key;
}

/** Map/element names that belong to the MPM namespace */
const MPM_NAMES = new Set([
  'articulationMap',
  'articulation',
  'asynchronyMap',
  'asynchrony',
  'dynamicsMap',
  'dynamics',
  'imprecisionMap',
  'imprecisionMap.timing',
  'imprecisionMap.dynamics',
  'imprecisionMap.toneduration',
  'imprecisionMap.tuning',
  'distribution.uniform',
  'distribution.gaussian',
  'distribution.triangular',
  'distribution.correlated.brownianNoise',
  'distribution.correlated.compensatingTriangle',
  'distribution.list',
  'measurement',
  'metricalAccentuationMap',
  'accentuationPattern',
  'ornamentationMap',
  'ornament',
  'rubatoMap',
  'rubato',
  'tempoMap',
  'tempo',
  'movementMap',
  'movement',
  'style',
]);

/**
 * One kind of dated instruction: the element's local name, in the MPM namespace, and the table
 * of the attributes its options are written to. The table's `date` row is the date the map
 * keys the instruction by.
 *
 * Child content is not in the table: a kind whose options also say what its children are (an
 * ornament's note pool, a distribution list's measurements) writes them into the element
 * {@link GenericMap.addInstruction} inserted, and reads them off the one
 * {@link GenericMap.instructionAt} finds. A patch does not reach them.
 */
export interface InstructionCodec<O extends { readonly date: number }> {
  readonly localName: string;
  readonly attributes: AttributeTable<O>;
}

/**
 * Base class for every MPM map: a date-ordered sequence of instruction elements living
 * under a `<dated>`, plus the lookup and rendering machinery its subclasses share.
 *
 * The index behind every lookup is a date-sorted array of `(date, element)` pairs. It is not
 * a second copy of the map: each pair holds the same `Element` object that is the child of
 * `getXml()`. What it does duplicate is the **order** — index order is date order, document
 * order is whatever the source had until `sortXml` rewrites it — and the **date**, parsed
 * once into the pair's key.
 *
 * Both duplicates can go stale, and they go stale differently:
 *
 * - order, whenever an entry is added or removed. The four mutators — {@link addElement},
 *   {@link insertElement}, {@link removeElement}, {@link sort} — update index and document
 *   together, and the index is private so that they are the only way in.
 * - the key, whenever someone edits `@date` on an element already in the map. Nothing here
 *   can intercept that; {@link sort} re-reads every `@date` and is how such a caller puts
 *   the index back in step. `ArticulationMap` is the one that does it.
 *
 * Which class a given `<dated>` child is read into is decided by the exhaustive table in
 * `maps/map.ts`, which this class does not — and must not — know about: the nine subclasses
 * import *it*, so a table here would be a nine-way cycle.
 *
 * Port of meico.mpm.elements.maps.GenericMap
 */
export class GenericMap extends AbstractXmlSubtree {
  private elements: KeyValue<number, Element>[] = [];

  /**
   * Entry `i + 1` is the `<style>` switch in scope at entry `i`, or null; built by
   * {@link styleSwitchAt} on first use and reset by every method that inserts, removes or
   * reorders {@link elements}.
   */
  private styleScope: readonly (Element | null)[] | null = null;
  private globalHeader: Header | null = null;
  private localHeader: Header | null = null;

  /**
   * Build a map from an element that {@link sourceElement} has already accepted. Cannot fail:
   * the name checks are that function's, and it answers with a `Result`.
   *
   * No virtual call — {@link indexElements} is `private`, so a subclass cannot be reached
   * before its own field initialisers have run. `ImprecisionMap`'s extra name check therefore
   * runs in its factory, after construction; see there for why the order matters.
   */
  protected constructor(xml: Element) {
    super();
    this.indexElements(xml);
  }

  /**
   * The element a map will be built from, or why the name it was given is not a map's. A map
   * name contains `"Map"` or is exactly `"score"`; the question is asked once, here, before
   * anything is built.
   *
   * Only names MPM itself defines get the MPM namespace: an unrecognised `<xyzMap>` is
   * namespace-less, which is what makes a foreign map round-trip as it arrived.
   */
  protected static sourceElement(
    typeOrXml: string | Element | null,
    what: string,
  ): Result<Element, MpmParseError> {
    if (typeOrXml === null) return err({ kind: 'noElement', what });
    const localName = typeof typeOrXml === 'string' ? typeOrXml : typeOrXml.getLocalName();
    if (!isMapName(localName))
      return err({
        kind: 'wrongLocalName',
        what,
        localName,
        requirement: 'must contain "Map" or equal "score"',
      });
    if (typeof typeOrXml !== 'string') return ok(typeOrXml);
    return ok(
      MPM_NAMES.has(typeOrXml) ? new Element(typeOrXml, MPM_NAMESPACE) : new Element(typeOrXml),
    );
  }

  /**
   * The parsing half of every map factory: {@link sourceElement}'s checks, then the
   * subclass's constructor.
   *
   * `build` is a closure rather than a `new (…) => M` field because every map constructor is
   * `private`, which is what such a field may not hold — the same reason `maps/map.ts` spells
   * its `is` predicates out per row.
   *
   * `what` is the subclass's name and reaches only the {@link attemptParse} residue; the two
   * name checks report as `GenericMap`, because it is `GenericMap`'s rule they enforce.
   */
  protected static makeMap<M extends GenericMap>(
    typeOrXml: string | Element | null,
    what: string,
    build: (xml: Element) => M,
  ): Result<M, MpmParseError> {
    const source = GenericMap.sourceElement(typeOrXml, 'GenericMap');
    if (isErr(source)) return source;
    return attemptParse(what, () => build(source.value));
  }

  /**
   * The empty element a map of this class starts life as — and the reason the no-argument
   * factories are total where the parsing ones are not.
   *
   * {@link sourceElement} can refuse exactly two things: a null element, and a name that is
   * not a map name. The no-argument form supplies neither — the class passes its own
   * `names.ts` constant, which `maps/map.ts`'s table establishes is a map name — so there is
   * nothing left to refuse and nothing for the caller to check. `indexElements` on a childless
   * element cannot fail either: it reads no children and reorders none.
   */
  protected static emptyMapElement(type: string): Element {
    return MPM_NAMES.has(type) ? new Element(type, MPM_NAMESPACE) : new Element(type);
  }

  /**
   * Required by {@link AbstractXmlSubtree} as a shape constraint, not a dispatch point: this
   * class meets the "constructed by parsing an element" invariant in its constructor.
   *
   * Re-parsing a *different* element into a live map is not a supported operation — `Dated`
   * indexes maps by the type of the element they were built from — so this throws rather than
   * silently doing nothing. `styles/style.ts` states the same thing the same way.
   */
  protected parseData(): never {
    throw new Error('GenericMap is constructed by its factories; parseData is not an entry point.');
  }

  /**
   * Create a map either from a local name (a fresh, empty map) or from an existing element
   * (parsed); `null` is accepted and reported on.
   *
   * Reports the reason instead of printing it: the MPM parse is best-effort and a malformed
   * map must not abort the surrounding document, but "which map, and why" stays available to
   * that document's reader.
   */
  static createGenericMap(nameOrXml: string | Element | null): Result<GenericMap, MpmParseError> {
    return GenericMap.makeMap(nameOrXml, 'GenericMap', (xml) => new GenericMap(xml));
  }

  /**
   * Build the {@link elements} index from the XML children, then bring the XML back
   * into that order.
   *
   * Two kinds of child are skipped: anything without a `date` (there is nowhere to put
   * it on the timeline) and `<style>` elements without a `name.ref` (they reference
   * nothing). Skipped children stay in the document but are invisible to every lookup —
   * and, because {@link sortXml} only reorders the elements it knows about, they drift
   * to the end of the serialized map.
   *
   * The insertion is a backwards linear scan ({@link insertionIndexFor}) rather than an
   * append, so children already out of order in the source document are indexed in date
   * order. It finds the *last* position whose date is `<=` the new one, which makes the pass
   * stable: same-dated children keep their document order.
   *
   * Private, and that is load-bearing: it is called from the constructor, where a virtual
   * call would reach a subclass before that subclass's own initialisation had run.
   */
  private indexElements(xml: Element): void {
    this.elements = [];
    this.styleScope = null;
    this.setXml(xml);

    // The child list is a fixed snapshot, so the splice below — which rewrites `elements`,
    // not the XML — cannot disturb the walk.
    for (const e of this.getXml().getChildElements()) {
      const d = attribute('date', e);
      if (d === null) continue;
      if (e.getLocalName() === 'style' && attribute('name.ref', e) === null) continue;
      const date = parseFloat(d.getValue());
      this.elements.splice(this.insertionIndexFor(date), 0, { key: date, value: e });
    }
    this.sortXml();
    this.id = attribute('id', this.getXml());
  }

  /**
   * Rewrite the XML children into the order {@link elements} is already in. Children this map
   * does not know about keep their relative order and so drift to the end, as
   * {@link indexElements} describes.
   */
  private sortXml(): void {
    this.getXml().reorderChildren(this.elements.map((e) => e.value));
  }

  /**
   * Refresh the cached keys from the XML, re-order the array, and bring the XML children
   * back in line. A stable insertion sort.
   *
   * The keys are the SYMBOLIC `@date`, as {@link indexElements} builds them and as every
   * lookup reads them ({@link getElementIndexBeforeAt}, {@link getAllElementsAt}); keying the
   * index on `date.perf` would break every symbolic lookup in the renderer.
   *
   * PARITY — Java swaps the two positions instead of shifting the elements between them
   * (`GenericMap.java`'s `Collections.swap(this.elements, i, moveToIndex)`), which strands
   * everything in between and leaves the array unsorted for any arrangement with more than
   * one displaced element. Repaired in the fork first (`meico@a1bdf254`) and here to match;
   * recorded in PARITY.md §3.
   *
   * No output moved, and nothing reachable today could move: the one caller is
   * `ArticulationMap`'s `if (mapTimingChanged) map.sort()` (`ArticulationMap.java:479` is
   * likewise the only `sort()` call in Java's whole `mpm` package), and articulation writes
   * `@date.perf`, `@duration.perf` and `@velocity` but never `@date` — so the keys are
   * unchanged and the pass finds nothing to move. The defect is reachable only by a caller
   * that edits `@date` on elements already in the map and then sorts.
   */
  sort(): void {
    for (const e of this.elements) {
      const date = parseFloat(getAttributeValue('date', e.value));
      if (e.key !== date) e.key = date;
    }
    for (let i = 1; i < this.size(); ++i) {
      const e = elementAt(this.elements, i, 'GenericMap.sort');
      let moveToIndex = i;
      for (let j = i - 1; j >= 0 && e.key < elementAt(this.elements, j, 'sort').key; --j)
        moveToIndex = j;
      // Shift, do not swap. `moveToIndex < i`, so removing at `i` leaves every earlier
      // index alone and the re-insert lands where the scan said it belongs.
      if (moveToIndex !== i) {
        this.elements.splice(i, 1);
        this.elements.splice(moveToIndex, 0, e);
        this.styleScope = null;
      }
    }
    this.sortXml();
  }

  getType(): string {
    return this.getXml().getLocalName();
  }
  setHeaders(globalHeader: Header | null, localHeader: Header | null): void {
    this.globalHeader = globalHeader;
    this.localHeader = localHeader;
  }
  /**
   * This map as the record renderer reads it, and the scope its style names resolve in: the
   * local header's styles, then the global header's. The headers are read as they stand now,
   * and a style's definitions are read afresh for each call. O(subtree + headers).
   */
  protected renderReading(): { readonly map: MapRecord; readonly scope: RenderScope } {
    const headerOf = (header: Header | null) =>
      header === null ? null : readElement(header.getXml(), 'header');
    const global = headerEnvironmentOf('global', headerOf(this.globalHeader));
    const environment =
      this.localHeader === null ? global : headerEnvironmentOf('part', headerOf(this.localHeader));
    return {
      map: readElement(this.getXml(), 'map'),
      scope: { environment, global, definitions: new StyleDefinitions() },
    };
  }
  getGlobalHeader(): Header | null {
    return this.globalHeader;
  }
  getLocalHeader(): Header | null {
    return this.localHeader;
  }

  /** The live index, exposed read-only — the map keeps it in step with the XML itself. */
  getAllElements(): readonly KeyValue<number, Element>[] {
    return this.elements;
  }
  getAllElementsOfType(type: string): readonly KeyValue<number, Element>[] {
    return this.elements.filter((e) => e.value.getLocalName() === type);
  }
  /**
   * The entries dated exactly `date` — plus, when there is none, the first entry after it.
   * A lookup at a date the map does not carry answers with the next entry rather than with
   * nothing, as Java does (`GenericMap.getAllElementsAt`).
   *
   * The run of matching entries on a date-sorted index ends at the upper bound for `date`.
   * When the first entry is dated after `date` that bound sits at or before `start`, and the
   * `max` is what yields the single following entry.
   */
  getAllElementsAt(date: number): readonly KeyValue<number, Element>[] {
    const start = this.getElementIndexAtAfter(date);
    if (start < 0) return [];
    const end = upperBoundBy(this.elements, entryDate, date);
    return this.elements.slice(start, Math.max(end, start + 1));
  }

  getFirstElement(): Element | null {
    return this.elements.at(0)?.value ?? null;
  }
  getLastElement(): Element | null {
    return this.elements.at(-1)?.value ?? null;
  }
  /**
   * The entry at `index`, or null when there is none — including for a negative index, which
   * is why the explicit test stays: `Array.prototype.at` reads a negative index from the END,
   * so `getElement(-1)` would start answering with the last entry rather than with null.
   */
  getElement(index: number): Element | null {
    return index < 0 ? null : (this.elements.at(index)?.value ?? null);
  }

  /**
   * Each `xml:id` in the map, mapped to the first entry that carries it, as
   * {@link getElementIndexByID} would find it. A fresh map: later changes to this one do not
   * reach it. O(n).
   */
  firstEntriesById(): ReadonlyMap<string, KeyValue<number, Element>> {
    const byId = new Map<string, KeyValue<number, Element>>();
    for (const entry of this.elements) {
      const id = attribute('id', entry.value)?.getValue();
      if (id !== undefined && !byId.has(id)) byId.set(id, entry);
    }
    return byId;
  }

  getElementByID(id: string): Element | null {
    return this.getElement(this.getElementIndexByID(id));
  }
  getElementIndexByID(id: string): number {
    return this.elements.findIndex((e) => attribute('id', e.value)?.getValue() === id);
  }

  getElementBeforeAt(date: number): Element | null {
    return this.getElement(this.getElementIndexBeforeAt(date));
  }
  getElementAfter(date: number): Element | null {
    return this.getElement(this.getElementIndexAfter(date));
  }

  /**
   * The four `getElementIndex{BeforeAt,Before,After,AtAfter}` searches.
   *
   * They are not interchangeable: picking "the last element at or before this date" versus
   * "strictly before it" decides whether an instruction dated exactly on a note applies to
   * that note, and different callers need different answers. Each returns -1 for "no such
   * element".
   *
   * All four are the same two questions asked of a sorted sequence, which
   * `src/prelude/seq.ts` names after their standard meanings:
   *
   *   lowerBoundBy  first index whose date is >= the target   (std::lower_bound)
   *   upperBoundBy  first index whose date is >  the target   (std::upper_bound)
   *
   * from which: *last at-or-before* is `upperBound - 1`, *last strictly before* is
   * `lowerBound - 1`, *first after* is `upperBound`, and *first at-or-after* is
   * `lowerBound` — with `length` meaning "none", which is what the `-1` conversion below
   * expresses. `tests/prelude/seq.test.ts` checks that derivation against a brute-force
   * linear scan over 2000 pseudo-random cases with a deliberately small date range, so
   * ties and misses dominate.
   */
  getElementIndexBeforeAt(date: number): number {
    return upperBoundBy(this.elements, entryDate, date) - 1;
  }

  getElementIndexBefore(date: number): number {
    return lowerBoundBy(this.elements, entryDate, date) - 1;
  }

  getElementIndexAfter(date: number): number {
    return this.orNone(upperBoundBy(this.elements, entryDate, date));
  }

  getElementIndexAtAfter(date: number): number {
    return this.orNone(lowerBoundBy(this.elements, entryDate, date));
  }

  /** A bound of `length` means the sequence has no such element; these searches spell that -1. */
  private orNone(index: number): number {
    return index === this.elements.length ? -1 : index;
  }

  getElementIndexOf(element: Element | null): number {
    if (element === null) return -1;
    return this.elements.findIndex((e) => e.value === element);
  }

  /**
   * Insert `xml` at its `@date`.
   *
   * @returns the new index, or -1 (nothing inserted) for an element without `date`, or a
   *   `<style>` without `name.ref`
   */
  addElement(xml: Element): number {
    const dateAtt = xml.getAttribute('date');
    if (dateAtt === null) return -1;
    if (xml.getLocalName() === 'style' && xml.getAttribute('name.ref') === null) return -1;
    const date = parseFloat(dateAtt.getValue());
    return this.insertElement({ key: date, value: xml }, false);
  }

  /**
   * Insert into both the array and the XML at the same index, keeping them in step.
   *
   * `firstAtDate` picks which side of an existing group of same-dated elements the new
   * one lands on: false (the default) scans backwards and appends *after* the last
   * element at that date, true scans forwards and inserts *before* the first. Style
   * switches use true so that a style takes effect for instructions sharing its date;
   * ordinary instructions use false so they queue up in insertion order.
   */
  protected insertElement(element: KeyValue<number, Element>, firstAtDate = false): number {
    const index = firstAtDate
      ? this.elements.findIndex((e) => e.key >= element.key)
      : this.insertionIndexFor(element.key);
    // `findIndex` says -1 for "every existing entry is earlier", which the insert-at-0 below
    // turns into a quirk kept from Java: a `firstAtDate` insert whose date is past every entry
    // lands at the FRONT of the map, not at the back. That is why a style switch added after
    // the last instruction — `addStyleSwitch` is the one caller — takes effect from the top of
    // the map.
    const at = index < 0 ? 0 : index;
    this.elements.splice(at, 0, element);
    this.styleScope = null;
    this.getXml().insertChild(element.value, at);
    return at;
  }

  /**
   * The position a new entry dated `date` takes: one past the last entry at or before it, or
   * 0 when there is none. Shared by {@link indexElements} and {@link insertElement}.
   *
   * Linear from the end and not {@link upperBoundBy}, although this class binary-searches the
   * same array in four other places. Those four only READ an index that is already ordered;
   * this one decides what the order will be, and its date comes straight out of `parseFloat`,
   * which answers NaN for a malformed `@date`. Every comparison against NaN is false, so the
   * scan puts such an entry at 0 and walks past it afterwards, where a binary search would
   * probe it as a partition point and split on an answer false on both sides. The ordering is
   * serialized (`sortXml`), so the difference is byte-visible.
   */
  private insertionIndexFor(date: number): number {
    // `findLastIndex` is that backwards scan. Its `-1` for "no entry qualifies" becomes 0
    // under the `+ 1`: insert at the front.
    return this.elements.findLastIndex((entry) => entry.key <= date) + 1;
  }

  /**
   * Remove the entry at `index`.
   *
   * An index past the end is a no-op; a NEGATIVE one throws, naming the index and the bound.
   * There is no `< 0` guard because adding one would turn that throw into a silent no-op,
   * which is a different contract.
   */
  removeElementAt(index: number): void {
    if (index >= this.elements.length) return;
    this.getXml().removeChild(elementAt(this.elements, index, 'removeElement').value);
    this.elements.splice(index, 1);
    this.styleScope = null;
  }

  /** Remove this very element, if it is in the map; an element it does not hold is a no-op. */
  removeElement(xml: Element): void {
    const at = this.getElementIndexOf(xml);
    if (at < 0) return;
    this.getXml().removeChild(xml);
    this.elements.splice(at, 1);
    this.styleScope = null;
  }

  addStyleSwitch(date: number, styleName: string, id?: string): number {
    const e = new Element('style', MPM_NAMESPACE);
    e.addAttribute(new Attribute('date', String(date)));
    e.addAttribute(new Attribute('name.ref', styleName));
    if (id !== undefined)
      e.addAttribute(new Attribute('xml:id', 'http://www.w3.org/XML/1998/namespace', id));
    return this.insertElement({ key: date, value: e }, true);
  }

  /**
   * Add an instruction of `kind`, its attributes written in table order (`writeAttributes`),
   * after every entry already at its date.
   *
   * @returns the new entry's index. O(entries + fields).
   */
  protected addInstruction<O extends { readonly date: number }>(
    kind: InstructionCodec<O>,
    options: O,
  ): number {
    const e = new Element(kind.localName, MPM_NAMESPACE);
    writeAttributes(e, kind.attributes, options);
    return this.insertElement({ key: options.date, value: e }, false);
  }

  /**
   * The `kind` element an options reader finds for `index`: the entry {@link resolveEntryIndex}
   * lands on, or null where that entry is not a `kind`. For a kind with child content, whose
   * reader reads the children of the same element. O(1).
   */
  protected instructionAt<O extends { readonly date: number }>(
    index: number,
    kind: InstructionCodec<O>,
  ): Element | null {
    const i = this.resolveEntryIndex(index, kind.localName);
    return i < 0 ? null : this.entryAt(i).value;
  }

  /**
   * The instruction at `index` as the options that would write it, the document as it stands
   * (`readAttributes`). Null if the entry {@link resolveEntryIndex} lands on is not a `kind`, or
   * lacks an attribute the options require. O(fields × attributes).
   */
  protected instructionOptionsOf<O extends { readonly date: number }>(
    index: number,
    kind: InstructionCodec<O>,
  ): O | null {
    return flatMapPresent(this.instructionAt(index, kind), (e) =>
      readAttributes(e, kind.attributes),
    );
  }

  /**
   * Patch the instruction at `index` in place (`patchAttributes`): a field the patch omits is
   * left alone, one it carries as `undefined` has its attribute removed, anything else is
   * written.
   *
   * Patching `date` re-keys and re-sorts the map, which writing the attribute alone would not
   * do: {@link elements} keys on the date read when the element was added, and a stale key
   * makes every later lookup answer from the wrong position.
   *
   * @returns false, writing nothing, if the entry {@link resolveEntryIndex} lands on is not a
   *   `kind`. O(fields), or O(entries²) when `date` is patched.
   */
  protected updateInstructionAt<O extends { readonly date: number }>(
    index: number,
    kind: InstructionCodec<O>,
    patch: Partial<O>,
  ): boolean {
    const i = this.resolveEntryIndex(index, kind.localName);
    if (i < 0) return false;
    patchAttributes(this.entryAt(i).value, kind.attributes, patch);
    if ('date' in patch) this.sort();
    return true;
  }

  /**
   * The entry a `get*DataOf` accessor should read for `index`, or -1 when there is none.
   *
   * Deliberately asymmetric: an index past the end reads the LAST entry, while a negative
   * index (or an empty map) means "nothing".
   *
   * An index rather than the entry itself, so the per-instruction render path allocates
   * nothing (RULE I6), and -1 rather than null to match the four `getElementIndex*`
   * searches this class already answers that way.
   */
  protected clampEntryIndex(index: number): number {
    if (this.elements.length === 0 || index < 0) return -1;
    return index >= this.elements.length ? this.elements.length - 1 : index;
  }

  /**
   * {@link clampEntryIndex} plus the kind test the accessor applies to the entry it lands
   * on: -1 when that entry is not the instruction the caller can parse — a `<style>`
   * switch above all. `ImprecisionMap` matches on a name *prefix* instead and so uses the
   * clamp directly.
   */
  protected resolveEntryIndex(index: number, localName: string): number {
    const i = this.clampEntryIndex(index);
    if (i < 0) return -1;
    return this.getElement(i)?.getLocalName() === localName ? i : -1;
  }

  /**
   * The entry an already-resolved index names — both halves of it, the element to read
   * attributes off and the key that is the instruction's start date. The bound is proved
   * here, once, for all eight `get*DataOf` accessors.
   *
   * The resolvers return an index rather than the entry because the accessors need it for
   * {@link nextDateOfType} and {@link findStyleNameAt} as well, and returning a pair would
   * allocate per instruction.
   */
  protected entryAt(index: number): KeyValue<number, Element> {
    return elementAt(this.elements, index, 'map entry');
  }

  /**
   * Where the instruction at `index` stops being in force: the date of the next entry named
   * `localName`, or `Number.MAX_VALUE` when there is none. This is Java's five per-class
   * `getEndDate(index)` methods, which differ only in the name they scan for — `tempo`,
   * `dynamics`, `rubato`, `accentuationPattern`, `movement`.
   *
   * `MAX_VALUE` and not null because `endDate` is the open end of a span the callers compare
   * dates against, and "there is no next one" means the span runs to the end of time.
   *
   * `ImprecisionMap` deliberately does not use this. Its spans end at the next entry of
   * *any* name, style switches included, which is a different rule and stays written out
   * where it is (see `DistributionSpan.endDate`).
   */
  protected nextDateOfType(index: number, localName: string): number {
    for (let j = index + 1; j < this.elements.length; ++j) {
      const entry = elementAt(this.elements, j, 'nextDateOfType');
      if (entry.value.getLocalName() === localName) return entry.key;
    }
    return Number.MAX_VALUE;
  }

  /**
   * The `<style>` switch in scope at entry `index`: the nearest one at or before it, or null
   * when no style has been switched on yet. A switch is in scope at its own position.
   *
   * O(1) amortized: the first call after a change to the entries costs O(n).
   */
  protected findStyleSwitchAt(index: number): Element | null {
    this.styleScope ??= scanl(this.elements, null as Element | null, (inScope, entry) =>
      entry.value.getLocalName() === 'style' ? entry.value : inScope,
    );
    return optionAt(this.styleScope, index + 1, 'the style scope');
  }

  /**
   * The name the {@link findStyleSwitchAt} switch refers to, or null when there is no
   * switch in scope. A switch without a `name.ref` yields '' — the same empty string the
   * `*Data` classes default `styleName` to, which {@link getStyle} then resolves to null.
   */
  protected findStyleNameAt(index: number): string | null {
    const s = this.findStyleSwitchAt(index);
    return s === null ? null : getAttributeValue('name.ref', s);
  }

  /**
   * The style name in force at `date` by DATE — the date-based sibling of the positional
   * {@link findStyleNameAt}, and not the same lookup: an instruction dated with a `<style>` but
   * before it in the map is in that style's scope by date and outside it by position, and the
   * renderer resolves levels by position (`mpm/record/view.ts`'s `styleSwitchAt`). Answers with
   * the highest-positioned switch dated at or before `date`.
   */
  getStyleNameAt(date: number): string | null {
    let inForce: KeyValue<number, Element> | null = null;
    for (const entry of this.getAllElementsOfType('style')) {
      if (entry.key <= date) inForce = entry;
    }
    return inForce === null ? null : getAttributeValue('name.ref', inForce.value);
  }

  /**
   * The style of a given kind named `styleName` — the part's own header first, then the
   * global one.
   *
   * Takes the {@link StyleKind} rather than the `…Styles` collection name, although the two
   * are the same fact ({@link collectionNameOfKind} is the bijection): that is what lets the
   * return type be one arm of the style union instead of the whole of it, so the caller needs
   * no `as TempoStyle | null` cast. `generic` resolves nothing, because it names no
   * collection to look in.
   */
  getStyle<K extends StyleKind>(kind: K, styleName: string | null): StyleOfKind<K> | null {
    if (styleName === null || styleName === '') return null;
    const styleType = collectionNameOfKind(kind);
    if (styleType === null) return null;

    // The global lookup stays lazy: it is a pure map read, so evaluating it eagerly would be
    // observationally identical, but this runs once per styled instruction and `980ae7e`
    // bought that path its linearity.
    const found = orCompute(
      mapPresent(this.getLocalHeader(), (h) => h.getStyleDef(styleType, styleName)),
      () => mapPresent(this.getGlobalHeader(), (h) => h.getStyleDef(styleType, styleName)),
    );
    return styleOfKind(found, kind);
  }

  getStyleAt<K extends StyleKind>(date: number, kind: K): StyleOfKind<K> | null {
    return this.getStyle(kind, this.getStyleNameAt(date));
  }

  size(): number {
    return this.elements.length;
  }
  isEmpty(): boolean {
    return this.elements.length === 0;
  }
  contains(element: Element): boolean {
    return element.getParent() === this.getXml();
  }

  updateAttributeValues(attributeName: string, valueMappings: Map<string, string>): void {
    for (const e of this.elements) {
      const a = attribute(attributeName, e.value);
      if (a === null) continue;
      const newValue = valueMappings.get(a.getValue());
      if (newValue !== undefined) a.setValue(newValue);
    }
  }
}
