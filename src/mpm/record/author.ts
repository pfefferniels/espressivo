/**
 * Authoring an MPM record: performances, parts, instructions and style definitions added,
 * replaced and removed, and the metadata replaced, by pure functions, each from a record to a new
 * record or the {@link AuthoringFault} that refuses the change.
 *
 * No function writes its input. A record a function returns shares with the one it was given
 * every node the change does not reach, by reference, so a caller finds what changed with `===`:
 * a node added, replaced or removed and every node on its path from the root are new objects,
 * and nothing else is. A node a function adds carries `ref: null` at every depth, so `writeMpm`
 * writes it as meico writes a new element of its kind; through a layout, right before its record
 * successor or last in its container.
 *
 * A node added or replaced holds what the element it is written as reads back as: each field as
 * its codec writes it and reads it again, so a value meico's writer clamps is clamped (a new
 * `<dynamics>`' `@curvature`), a value its codec spells by absence is null, and a null field of a
 * new element whose row writes a default (`@controller`, `@scale`, `@loop`) holds that default.
 * `readMpm` of the text `writeMpm` writes therefore reads every such node back as it is.
 *
 * The rules are those of meico's authoring classes (`Performance`, `Part`, `Global`, `Dated`,
 * `GenericMap`, `Header` and the styles): what a new environment holds, which map an instruction
 * goes into, where among the entries of its date. PARITY.md §16 lists where they differ.
 */
import {
  andThen,
  elementAt,
  elementAtOrNull,
  err,
  filterMap,
  mapOk,
  ok,
  traverse,
  type Result,
} from '../../prelude/index.js';
import {
  decodeField,
  encodeField,
  isMalformed,
  writtenText,
  type Field,
  type NodeRef,
} from '../../fields/fields.js';
import { parsedNumber } from '../../fields/read.js';
import { INTEGER_CODEC, NUMBER_OR_STRING_CODEC } from '../../xml/attributeTable.js';
import { parsedTextValue } from '../../xml/XomTypes.js';
import { javaDoubleOrNull } from '../../supplementary/parseJavaDouble.js';
import { isMapName, isStyleCollectionName } from '../names.js';
import type {
  AccentuationPatternDefRecord,
  AccentuationPatternRecord,
  AccentuationRecord,
  ArticulationDefRecord,
  ArticulationRecord,
  AsynchronyRecord,
  DatedRecord,
  DefRecord,
  DynamicsDefRecord,
  DynamicsGradientRecord,
  DynamicsRecord,
  EnvironmentRecord,
  GlobalRecord,
  HeaderRecord,
  InstructionRecord,
  MapRecord,
  MetadataRecord,
  MovementRecord,
  MpmRecord,
  OrnamentDefRecord,
  OrnamentRecord,
  PartRecord,
  PerformanceRecord,
  PoolNoteRecord,
  RubatoDefRecord,
  RubatoRecord,
  StyleCollectionRecord,
  StyleDefRecord,
  StyleSwitchRecord,
  TempoDefRecord,
  TempoRecord,
  TemporalSpreadRecord,
  UnmodelledRecord,
} from './document.js';
import { entryKindOf, schemaOf, slotNodes, type ErasedRow, type NodeProperties } from './schema.js';
import { localNameOf, partIdentityOf } from './view.js';

/** The values meico's `Part.fromValues` creates a part with, its number aside. */
export interface PartValues {
  readonly name: string;
  readonly midiChannel: number;
  readonly midiPort: number;
  /** The part's `xml:id`; it carries none where omitted. */
  readonly id?: string;
}

/**
 * A part of a performance, by `@number`: the first part whose number reads as `part`, as meico's
 * `Performance.getPart` finds one.
 */
export interface PartPlace {
  readonly part: number;
  /**
   * The part an insertion creates, last among the performance's parts, where none has the
   * number. Without it, an insertion into a part that does not exist is refused; a replacement
   * or a removal never creates one.
   */
  readonly create?: PartValues;
}

/** Where an instruction or a definition is: a performance, and one of its environments. */
export interface Place {
  /** The performance's position among the document's performances. */
  readonly performance: number;
  readonly environment: 'global' | PartPlace;
}

/**
 * Why an authoring function refuses a change. `element` is the local name of the element a field
 * belongs to, and `attribute` the qualified name of its attribute (`xml:id`, `date`, `bpm`).
 */
export type AuthoringFault =
  /** The document has no performance at the position. */
  | { readonly kind: 'noPerformance'; readonly performance: number }
  /** The performance has no part of the number, and the place says none to create. */
  | { readonly kind: 'noPart'; readonly performance: number; readonly part: number }
  /** Another part of the performance has the number already. */
  | { readonly kind: 'partNumberTaken'; readonly performance: number; readonly part: number }
  /** No instruction of the document carries the id. */
  | { readonly kind: 'idNotFound'; readonly id: string }
  /** No instruction of the document carries the ref. */
  | { readonly kind: 'refNotFound'; readonly ref: NodeRef }
  /** More than one instruction carries the id, so it names none. */
  | { readonly kind: 'idAmbiguous'; readonly id: string; readonly count: number }
  /** A node of the document, or another node of the one added, carries the id already. */
  | { readonly kind: 'idTaken'; readonly id: string }
  /**
   * An attribute the node must carry is null or malformed: an instruction's `date` and `xml:id`,
   * a style switch's `name.ref`, a definition's `name`, a performance's `name`. An empty `xml:id`
   * or performance name counts as missing.
   */
  | { readonly kind: 'missingAttribute'; readonly element: string; readonly attribute: string }
  /** A number is NaN or infinite. */
  | { readonly kind: 'nonFiniteNumber'; readonly element: string; readonly attribute: string }
  /** A part's number, MIDI channel or port, or a performance's resolution, is not an integer. */
  | { readonly kind: 'notAnInteger'; readonly element: string; readonly attribute: string }
  /** A performance's `@pulsesPerQuarter` is not above 0. */
  | { readonly kind: 'notPositive'; readonly element: string; readonly attribute: string }
  /**
   * A name in a number-or-name attribute (`@bpm`, `@volume`, `@transition.to`) reads as a
   * number, which it would be read back as.
   */
  | { readonly kind: 'nameReadsAsNumber'; readonly element: string; readonly attribute: string }
  /** A value is written as `text`, which its codec reads back as malformed. */
  | {
      readonly kind: 'unreadableValue';
      readonly element: string;
      readonly attribute: string;
      readonly text: string;
    }
  /**
   * A new element of the name is written without the attribute the node holds a value for: a
   * field of another distribution family than the element's own.
   */
  | { readonly kind: 'unwrittenAttribute'; readonly element: string; readonly attribute: string }
  /**
   * An element named `localName` would read back as something other than `expected`: a map name
   * that is not one (`'map'`), a style collection name that is not one (`'styleCollection'`), or
   * a `distribution` or `unmodelled` node whose name reads as another kind.
   */
  | { readonly kind: 'misnamed'; readonly localName: string; readonly expected: string }
  /** A replacement is an element of another name than the node it replaces. */
  | { readonly kind: 'otherKind'; readonly was: string; readonly is: string }
  /** The environment has no definition of the name in that styleDef of that collection. */
  | {
      readonly kind: 'noDef';
      readonly collection: string;
      readonly styleDef: string;
      readonly def: string;
    }
  /** The styleDef holds a definition of the name already, of any kind. */
  | {
      readonly kind: 'defNameTaken';
      readonly collection: string;
      readonly styleDef: string;
      readonly def: string;
    };

/**
 * What names one instruction: its `xml:id`, or the ref of an instruction read from a document. A
 * node read has a ref and a node added has an id, so every instruction is named by one or the
 * other; a ref names the node `readMpm` read it from and is kept through a replacement.
 */
export type InstructionKey = string | NodeRef;

/** A definition a styleDef holds by name: every {@link DefRecord} but an unmodelled element. */
export type NamedDefRecord = Exclude<DefRecord, UnmodelledRecord>;

/**
 * The record type of each kind {@link mpmNode} makes: the instructions, an ornament's pool note,
 * the definitions and the children of a definition.
 */
export interface MpmNodeRecords {
  readonly tempo: TempoRecord;
  readonly dynamics: DynamicsRecord;
  readonly articulation: ArticulationRecord;
  readonly rubato: RubatoRecord;
  readonly asynchrony: AsynchronyRecord;
  readonly accentuationPattern: AccentuationPatternRecord;
  readonly movement: MovementRecord;
  readonly ornament: OrnamentRecord;
  readonly style: StyleSwitchRecord;
  readonly note: PoolNoteRecord;
  readonly tempoDef: TempoDefRecord;
  readonly dynamicsDef: DynamicsDefRecord;
  readonly articulationDef: ArticulationDefRecord;
  readonly rubatoDef: RubatoDefRecord;
  readonly accentuationPatternDef: AccentuationPatternDefRecord;
  readonly ornamentDef: OrnamentDefRecord;
  readonly accentuation: AccentuationRecord;
  readonly temporalSpread: TemporalSpreadRecord;
  readonly dynamicsGradient: DynamicsGradientRecord;
}

/** A kind {@link mpmNode} makes. */
export type MpmNodeKind = keyof MpmNodeRecords;

/** What a caller gives {@link mpmNode} for a node of kind `K`: any of its fields and child lists. */
export type MpmNodeFields<K extends MpmNodeKind> = Partial<Omit<MpmNodeRecords[K], 'kind' | 'ref'>>;

/**
 * A new node of `kind`: no ref, each field and child list `fields` gives as given, every other
 * field null and every other child list empty. The node is what `readMpm` reads from an element
 * of its kind with those attributes and children, refs aside, and what `insertInstruction`,
 * `insertDef` and the replacements take. O(fields + child lists).
 */
export function mpmNode<K extends MpmNodeKind>(
  kind: K,
  fields: MpmNodeFields<K>,
): MpmNodeRecords[K] {
  const schema = schemaOf({ kind, ref: null });
  const blank = Object.fromEntries([
    ...Object.keys(schema.fields).map((key) => [key, null] as const),
    ...schema.slots.map((slot) => [slot.key, slot.single ? null : []] as const),
  ]);
  // Sound: `schemaOf` gives the schema each record type of `MpmNodeRecords` is read with, whose
  // fields and slots are the type's keys but kind and ref.
  return { ...blank, ...fields, kind, ref: null } as unknown as MpmNodeRecords[K];
}

/** An instruction found by its id, and where it is. */
export interface FoundInstruction {
  readonly instruction: InstructionRecord;
  /**
   * The place that addresses its environment; null for an instruction in a part no
   * {@link PartPlace} reaches: one whose `@number` is absent or does not read as a number, or
   * which an earlier part of the same number shadows.
   */
  readonly place: Place | null;
  /** The local name of the map that holds it. */
  readonly mapLocalName: string;
}

/** What {@link updatePart} sets on a part; an omitted field is left as it is. */
export interface PartChanges {
  readonly name?: string;
  readonly number?: number;
  readonly midiChannel?: number;
  readonly midiPort?: number;
  /** The part's `xml:id`; null removes it. */
  readonly id?: string | null;
}

/** Which environment of a performance: `'global'`, or a part by its position among the parts. */
type EnvironmentAt = 'global' | number;

/** A map of a document: its performance, its environment, and its path through nested maps. */
interface MapPath {
  readonly performance: number;
  readonly environment: EnvironmentAt;
  /** The map's position in its `<dated>`'s maps, then in each enclosing map's nested maps. */
  readonly maps: readonly number[];
}

/** One entry of a map of a document, by its {@link MapPath} and its position among the entries. */
interface EntryPath extends MapPath {
  readonly entry: number;
}

/** Where a definition is addressed: its collection's local name, its styleDef's and its own name. */
interface DefAddress {
  readonly collection: string;
  readonly styleDef: string;
  readonly def: string;
}

// --- Nodes as their schemas read them -----------------------------------------------------

/**
 * `node` as the properties its schema reads. Sound: a record is a tree of nodes, each with the
 * kind and ref `NodeProperties` names, its fields under its schema's keys and its slots under the
 * keys its schema gives them (`schema.ts`), as `writeMpm` reads it.
 */
function propertiesOf(node: object): NodeProperties {
  return node as unknown as NodeProperties;
}

/**
 * `properties`, made from `_like`, as a node of its type. Sound: as {@link propertiesOf}, and
 * every change this module makes to a node's properties keeps its kind, its keys and the types
 * its schema gives them.
 */
function asTypeOf<T extends object>(_like: T, properties: NodeProperties): T {
  return properties as unknown as T;
}

/** The local name of the element `node` is written as. O(1). */
function elementNameOf(node: NodeProperties): string {
  return schemaOf(node).localName ?? String(node.localName);
}

/** `node` and every node under it, in document order, `skip`'s subtree left out. O(subtree). */
function subtreeOf(node: NodeProperties, skip: object | null = null): readonly NodeProperties[] {
  if (node === skip) return [];
  return [
    node,
    ...schemaOf(node).slots.flatMap((slot) =>
      slotNodes(node, slot).flatMap((child) => subtreeOf(child, skip)),
    ),
  ];
}

/** The `xml:id` `node` holds; null where it holds none, or its kind has no id. O(1). */
function idOf(node: NodeProperties): string | null {
  const id = node['id'];
  return schemaOf(node).fields['id']?.name === 'xml:id' && typeof id === 'string' ? id : null;
}

/** The `xml:id`s of the nodes under `root`, `skip`'s subtree left out. O(nodes). */
function idsOf(root: object, skip: object | null = null): ReadonlySet<string> {
  return new Set(filterMap(subtreeOf(propertiesOf(root), skip), idOf));
}

/**
 * The fault of the first value of `node`'s fields a document cannot hold as given, or null: a
 * number that is not finite, an integer row's number that is not an integer, a name in a
 * number-or-name row that reads as a number. O(fields).
 */
function valueFault(node: NodeProperties): AuthoringFault | null {
  const element = elementNameOf(node);
  const faults = filterMap(Object.entries(schemaOf(node).fields), ([key, row]) => {
    const field = node[key];
    const attribute = row.name;
    if (typeof field === 'number') {
      if (!Number.isFinite(field)) return { kind: 'nonFiniteNumber', element, attribute } as const;
      if (row.codec === INTEGER_CODEC && !Number.isInteger(field))
        return { kind: 'notAnInteger', element, attribute } as const;
    } else if (typeof field === 'string') {
      if (row.codec === NUMBER_OR_STRING_CODEC && javaDoubleOrNull(field) !== null)
        return { kind: 'nameReadsAsNumber', element, attribute } as const;
    } else if (isTemporal(field) && !Number.isFinite(field.value))
      return { kind: 'nonFiniteNumber', element, attribute } as const;
    return null;
  });
  return faults.at(0) ?? null;
}

/** True where `field` is a value with a numeric `value`: a temporal value. O(1). */
function isTemporal(field: unknown): field is { readonly value: number } {
  return (
    typeof field === 'object' &&
    field !== null &&
    !isMalformed(field) &&
    'value' in field &&
    typeof field.value === 'number'
  );
}

/**
 * `node` and its subtree checked as nodes a document can hold beside the ids `taken`: every value
 * as {@link valueFault} reads it, and every `xml:id` non-empty and carried by no id of `taken` and
 * no other node of the subtree; where `idRequired`, `node` carries one. O(subtree × fields).
 */
function checkedSubtree(
  node: NodeProperties,
  taken: ReadonlySet<string>,
  idRequired: boolean,
): Result<NodeProperties, AuthoringFault> {
  if (idRequired && idOf(node) === null)
    return err({ kind: 'missingAttribute', element: elementNameOf(node), attribute: 'xml:id' });
  const seen = new Set<string>();
  const checked = traverse(subtreeOf(node), (child): Result<null, AuthoringFault> => {
    const fault = valueFault(child);
    if (fault !== null) return err(fault);
    const id = idOf(child);
    if (id === null) return ok(null);
    if (id === '')
      return err({ kind: 'missingAttribute', element: elementNameOf(child), attribute: 'xml:id' });
    if (taken.has(id) || seen.has(id)) return err({ kind: 'idTaken', id });
    seen.add(id);
    return ok(null);
  });
  return mapOk(checked, () => node);
}

/**
 * The field `row` reads back from the text the field `given` is written as on `element`: as a new
 * element writes it where `isNew`, `writeDefault` for null included, as a laid-out element writes
 * it otherwise. O(text).
 */
function fieldAsWritten(
  element: string,
  row: ErasedRow,
  given: Field<unknown>,
  isNew: boolean,
): Result<Field<unknown>, AuthoringFault> {
  // Sound: a field of a row holds a value of the row's codec's domain, which `encodeField` and
  // `writtenText` take, and `writeDefault` is a value of that domain.
  const text = isNew
    ? encodeField(row.codec, (given ?? row.writeDefault ?? null) as never)
    : writtenText(row.codec, given as never);
  if (text === undefined) return ok(null);
  const read = decodeField(row.codec, text);
  if (isMalformed(read) && !isMalformed(given))
    return err({ kind: 'unreadableValue', element, attribute: row.name, text });
  return ok(read);
}

/**
 * `node`'s own fields as its element is written and read back ({@link fieldAsWritten}): a new
 * element by the table its name is written with, which refuses a value of a row that table has
 * not; and its text, where its kind has one, as the parser reads it back ({@link parsedTextValue}).
 * O(fields × text).
 */
function fieldsAsWritten(node: NodeProperties): Result<NodeProperties, AuthoringFault> {
  const schema = schemaOf(node);
  const element = elementNameOf(node);
  const isNew = node.ref === null;
  const written = isNew ? (schema.writeFields?.(element) ?? schema.fields) : schema.fields;
  const fields = traverse(
    Object.entries(schema.fields),
    ([key, row]): Result<readonly [string, Field<unknown>], AuthoringFault> => {
      const given = node[key];
      if (written[key] !== undefined)
        return mapOk(fieldAsWritten(element, row, given, isNew), (read) => [key, read] as const);
      return given === null
        ? ok([key, null] as const)
        : err({ kind: 'unwrittenAttribute', element, attribute: row.name });
    },
  );
  // Sound: a schema's text key holds a string (`document.ts`).
  const text =
    schema.text === undefined
      ? {}
      : { [schema.text]: parsedTextValue(node[schema.text] as string) };
  return mapOk(fields, (read) => ({ ...node, ...Object.fromEntries(read), ...text }));
}

/** `node` and every node under it as {@link fieldsAsWritten} reads them back. O(subtree). */
function subtreeAsWritten(node: NodeProperties): Result<NodeProperties, AuthoringFault> {
  return andThen(fieldsAsWritten(node), (fields) => {
    const slots = traverse(schemaOf(node).slots, (slot) =>
      mapOk(traverse(slotNodes(node, slot), subtreeAsWritten), (children) =>
        slot.single
          ? ([slot.key, children.at(0) ?? null] as const)
          : ([slot.key, children] as const),
      ),
    );
    return mapOk(slots, (read) => ({ ...fields, ...Object.fromEntries(read) }));
  });
}

/**
 * `node` with the ref `refOf` answers on every node under it, `node`'s own as it is. O(subtree).
 */
function withChildRefs(
  node: NodeProperties,
  refOf: (child: NodeProperties) => NodeRef | null,
): NodeProperties {
  const slots = schemaOf(node).slots.map((slot) => {
    const children = slotNodes(node, slot).map((child) => ({
      ...withChildRefs(child, refOf),
      ref: refOf(child),
    }));
    return [slot.key, slot.single ? (children.at(0) ?? null) : children] as const;
  });
  return { ...node, ...Object.fromEntries(slots) };
}

/** `node` as a new node: its ref and every ref under it null. O(subtree). */
function fresh(node: NodeProperties): NodeProperties {
  return { ...withChildRefs(node, () => null), ref: null };
}

/**
 * `next` as the node that replaces `replaced`: `replaced`'s ref on `next` itself, and under it,
 * each ref of a node under `replaced` on the first node of `next` that carries it and is of the
 * same kind and element name, every other ref null. O(subtree).
 */
function replacing(next: NodeProperties, replaced: NodeProperties): NodeProperties {
  // [knowledge] `writeMpm` writes a node with a ref through the element read with that ref, so a
  // ref kept on a node of another kind or name, a gradient carrying a spread's, would write its
  // fields onto an element that reads back as the other kind.
  const own = new Map(
    filterMap(subtreeOf(replaced).slice(1), (node) =>
      node.ref === null ? null : ([node.ref, elementKeyOf(node)] as const),
    ),
  );
  const rebuilt = withChildRefs(next, (child) => {
    if (child.ref === null || own.get(child.ref) !== elementKeyOf(child)) return null;
    own.delete(child.ref);
    return child.ref;
  });
  return { ...rebuilt, ref: replaced.ref };
}

/** `node`'s kind and the local name of its element, as one key. O(1). */
function elementKeyOf(node: NodeProperties): string {
  return `${node.kind} ${elementNameOf(node)}`;
}

/**
 * `node`, checked beside the ids `taken`, given its refs by `refs` and read back as written: what
 * an added or a replacing node is. O(subtree × fields).
 */
function prepared<T extends object>(
  node: T,
  taken: ReadonlySet<string>,
  idRequired: boolean,
  refs: (node: NodeProperties) => NodeProperties,
): Result<T, AuthoringFault> {
  return andThen(checkedSubtree(propertiesOf(node), taken, idRequired), (checked) =>
    mapOk(subtreeAsWritten(refs(checked)), (written) => asTypeOf(node, written)),
  );
}

// --- Sequences --------------------------------------------------------------------------------

/** `xs` with `x` at `index`, the elements from there on one later. O(n). */
function insertedAt<T>(xs: readonly T[], index: number, x: T): readonly T[] {
  return [...xs.slice(0, index), x, ...xs.slice(index)];
}

/** `xs` without the element at `index`. O(n). */
function removedAt<T>(xs: readonly T[], index: number): readonly T[] {
  return [...xs.slice(0, index), ...xs.slice(index + 1)];
}

/**
 * `xs` with `f` of the element at `index` in its place; `xs` itself where `f` answers the element
 * it was given. Precondition: `index` is a position of `xs`. O(n).
 */
function changedAt<T extends NonNullable<unknown>>(
  xs: readonly T[],
  index: number,
  f: (x: T) => T,
): readonly T[] {
  const before = elementAt(xs, index, 'a node on the path');
  const after = f(before);
  return after === before ? xs : xs.with(index, after);
}

// --- Performances, parts and environments ---------------------------------------------------

/** An empty `<header>`. */
function newHeader(): HeaderRecord {
  return { kind: 'header', ref: null, styleCollections: [] };
}

/** An empty `<dated>`. */
function newDated(): DatedRecord {
  return { kind: 'dated', ref: null, maps: [] };
}

/** A `<global>` as meico's `Global` makes one: an empty header and an empty dated. */
function newGlobal(): GlobalRecord {
  return { kind: 'global', ref: null, header: newHeader(), dated: newDated() };
}

/**
 * A new document: no metadata, and one performance named `name`, of `pulsesPerQuarter` ticks a
 * quarter, whose `<global>` holds an empty `<header>` and an empty `<dated>`, as meico's
 * `Performance.fromName` makes one, with `id` as its `xml:id` where given.
 *
 * Refuses an empty `name` (`missingAttribute`), a `pulsesPerQuarter` that is not finite, not an
 * integer or not above 0, and an empty `id`. Postcondition: `readMpm` reads the text `writeMpm`
 * writes with no layout back as this record. O(1).
 */
export function emptyMpm(
  name: string,
  pulsesPerQuarter: number,
  id?: string,
): Result<MpmRecord, AuthoringFault> {
  return addPerformance(
    { kind: 'mpm', ref: null, localName: 'mpm', metadata: null, performances: [] },
    name,
    pulsesPerQuarter,
    id,
  );
}

/**
 * `record` with a new performance after its others, as meico's `Mpm.addPerformance` appends one,
 * made as {@link emptyMpm} makes one; its position is the record's performance count before the
 * call. Every other performance is the one it was.
 *
 * Refuses what {@link emptyMpm} refuses, and an `id` a node of `record` carries (`idTaken`).
 * O(nodes) for the id check.
 */
export function addPerformance(
  record: MpmRecord,
  name: string,
  pulsesPerQuarter: number,
  id?: string,
): Result<MpmRecord, AuthoringFault> {
  const element = 'performance';
  if (name === '') return err({ kind: 'missingAttribute', element, attribute: 'name' });
  const performance: PerformanceRecord = {
    kind: 'performance',
    ref: null,
    name,
    pulsesPerQuarter,
    id: id ?? null,
    global: newGlobal(),
    parts: [],
  };
  const added = prepared(performance, idsOf(record), false, (node) => node);
  return andThen(added, (valid) => {
    if (pulsesPerQuarter <= 0)
      return err({ kind: 'notPositive', element, attribute: 'pulsesPerQuarter' });
    return ok({ ...record, performances: [...record.performances, valid] });
  });
}

/** The performance at `index` of `record`, or the fault that it has none. O(1). */
function performanceAt(
  record: MpmRecord,
  index: number,
): Result<PerformanceRecord, AuthoringFault> {
  const performance = elementAtOrNull(record.performances, index);
  return performance === null
    ? err({ kind: 'noPerformance', performance: index })
    : ok(performance);
}

/**
 * The position of the first part of `performance` whose `@number` reads as `number` under
 * `parseInt`, as meico's `Performance.getPart` finds it; null where none does. O(parts).
 */
function partPosition(performance: PerformanceRecord, number: number): number | null {
  const position = performance.parts.findIndex((part) => partIdentityOf(part).number === number);
  return position < 0 ? null : position;
}

/** `record` with `f` of its performance at `index` in its place. Precondition: it is there. */
function withPerformance(
  record: MpmRecord,
  index: number,
  f: (performance: PerformanceRecord) => PerformanceRecord,
): MpmRecord {
  const performances = changedAt(record.performances, index, f);
  return performances === record.performances ? record : { ...record, performances };
}

/**
 * `record` with a new part last in its performance at position `performance`, as meico's
 * `Performance.addPart` appends one: `@number` `number` and the values of `values`, holding an
 * empty `<header>` and `<dated>`, as meico's `Part.fromValues` makes one.
 *
 * Refuses a performance the record does not have (`noPerformance`), a number a part of it has
 * already (`partNumberTaken`), a number, channel or port that is not a finite integer, and an
 * empty `id` or one a node of the record carries. O(nodes) for the id check.
 */
export function addPart(
  record: MpmRecord,
  performance: number,
  number: number,
  values: PartValues,
): Result<MpmRecord, AuthoringFault> {
  return andThen(performanceAt(record, performance), (found) => {
    if (partPosition(found, number) !== null)
      return err({ kind: 'partNumberTaken', performance, part: number });
    const part: PartRecord = {
      kind: 'part',
      ref: null,
      name: values.name,
      number,
      midiChannel: values.midiChannel,
      midiPort: values.midiPort,
      id: values.id ?? null,
      header: newHeader(),
      dated: newDated(),
    };
    return mapOk(
      prepared(part, idsOf(record), false, (node) => node),
      (valid) =>
        withPerformance(record, performance, () => ({ ...found, parts: [...found.parts, valid] })),
    );
  });
}

/**
 * `record` with the attributes `changes` names set on the part of number `part` in the
 * performance at `performance`, each other attribute, its header and its dated as they were. The
 * part keeps its ref, so `writeMpm` writes it through its element, what the record does not model
 * kept.
 *
 * Refuses a performance or a part the record does not have, a number another part of the
 * performance has, a number, channel or port that is not a finite integer, and an empty `id` or a
 * new one another node carries. O(nodes) for the id check.
 */
export function updatePart(
  record: MpmRecord,
  performance: number,
  part: number,
  changes: PartChanges,
): Result<MpmRecord, AuthoringFault> {
  return andThen(performanceAt(record, performance), (found) => {
    const position = partPosition(found, part);
    if (position === null) return err({ kind: 'noPart', performance, part });
    const current = elementAt(found.parts, position, 'the part found');
    if (changes.number !== undefined) {
      const other = partPosition(found, changes.number);
      if (other !== null && other !== position)
        return err({ kind: 'partNumberTaken', performance, part: changes.number });
    }
    const changed: PartRecord = {
      ...current,
      name: changes.name ?? current.name,
      number: changes.number ?? current.number,
      midiChannel: changes.midiChannel ?? current.midiChannel,
      midiPort: changes.midiPort ?? current.midiPort,
      id: changes.id === undefined ? current.id : changes.id,
    };
    // The part's header and dated are not new, so only its own fields are checked and read back.
    const ownFields = propertiesOf({ ...changed, header: null, dated: null });
    const taken = changed.id === current.id ? new Set<string>() : idsOf(record);
    const valid = andThen(checkedSubtree(ownFields, taken, false), fieldsAsWritten);
    return mapOk(valid, (fields) =>
      withPerformance(record, performance, () => ({
        ...found,
        parts: found.parts.with(position, {
          ...asTypeOf(current, fields),
          header: current.header,
          dated: current.dated,
        }),
      })),
    );
  });
}

/** The environment `at` of `performance`; null for a global environment it does not have. */
function environmentAt(
  performance: PerformanceRecord,
  at: EnvironmentAt,
): EnvironmentRecord | null {
  return at === 'global'
    ? performance.global
    : elementAt(performance.parts, at, 'the part of a path');
}

/** Whether two environments hold the same header and the same dated. O(1). */
function sameEnvironment(a: EnvironmentRecord, b: EnvironmentRecord): boolean {
  return a.header === b.header && a.dated === b.dated;
}

/**
 * `record` with `f` of the environment `at` of its performance at `performance` in place of that
 * environment's header and dated. Precondition: the environment is there. O(path).
 */
function withEnvironment(
  record: MpmRecord,
  performance: number,
  at: EnvironmentAt,
  f: (environment: EnvironmentRecord) => EnvironmentRecord,
): MpmRecord {
  return withPerformance(record, performance, (found) => {
    if (at !== 'global') {
      const parts = changedAt(found.parts, at, (part) => {
        const changed = f(part);
        return sameEnvironment(changed, part)
          ? part
          : { ...part, header: changed.header, dated: changed.dated };
      });
      return parts === found.parts ? found : { ...found, parts };
    }
    const global = found.global;
    if (global === null)
      throw new Error('a path names the global environment of a performance without one');
    const changed = f(global);
    return sameEnvironment(changed, global)
      ? found
      : { ...found, global: { ...global, header: changed.header, dated: changed.dated } };
  });
}

/** A record and the position of an environment of a performance of it. */
interface Placed {
  readonly record: MpmRecord;
  readonly at: EnvironmentAt;
}

/**
 * The environment `place` addresses, as a position in its performance, in a record that holds it:
 * created where `create` and it is missing, a `<global>` where the performance has none and a part
 * from the place's `create` values, each as {@link addPart} adds one. O(nodes) where a part is
 * created.
 */
function placed(record: MpmRecord, place: Place, create: boolean): Result<Placed, AuthoringFault> {
  const index = place.performance;
  return andThen(performanceAt(record, index), (performance): Result<Placed, AuthoringFault> => {
    const { environment } = place;
    if (environment === 'global') {
      const holding =
        performance.global === null && create
          ? withPerformance(record, index, () => ({ ...performance, global: newGlobal() }))
          : record;
      return ok({ record: holding, at: 'global' });
    }
    const position = partPosition(performance, environment.part);
    if (position !== null) return ok({ record, at: position });
    const values = environment.create;
    if (!create || values === undefined)
      return err({ kind: 'noPart', performance: index, part: environment.part });
    return mapOk(addPart(record, index, environment.part, values), (added) => ({
      record: added,
      at: performance.parts.length,
    }));
  });
}

// --- Maps and instructions ----------------------------------------------------------------

/** Every map of `maps` and of the maps nested in them, with its path, in document order. */
function mapsWithPaths(
  maps: readonly MapRecord[],
  prefix: readonly number[] = [],
): readonly (readonly [MapRecord, readonly number[]])[] {
  return maps.flatMap((map, index) => {
    const path = [...prefix, index];
    return [[map, path] as const, ...mapsWithPaths(map.maps, path)];
  });
}

/** `maps` with `f` of the map `path` names in its place, every other map as it is. O(path). */
function withMapAt(
  maps: readonly MapRecord[],
  path: readonly number[],
  f: (map: MapRecord) => MapRecord,
): readonly MapRecord[] {
  const [index, ...rest] = path;
  if (index === undefined) throw new Error('a map path names no map');
  return changedAt(maps, index, (map) => {
    if (rest.length === 0) return f(map);
    const nested = withMapAt(map.maps, rest, f);
    return nested === map.maps ? map : { ...map, maps: nested };
  });
}

/** The map `path` names in `maps`. Precondition: it is there. O(path). */
function mapAt(maps: readonly MapRecord[], path: readonly number[]): MapRecord {
  const [index, ...rest] = path;
  if (index === undefined) throw new Error('a map path names no map');
  const map = elementAt(maps, index, 'a map of a path');
  return rest.length === 0 ? map : mapAt(map.maps, rest);
}

/** The dated of the environment of `path`. Precondition: it is there. */
function datedOf(record: MpmRecord, path: MapPath): DatedRecord {
  const performance = elementAt(record.performances, path.performance, 'a performance of a path');
  const dated = environmentAt(performance, path.environment)?.dated ?? null;
  if (dated === null) throw new Error('a map path names an environment with no dated');
  return dated;
}

/** `record` with `f` of the map at `path` in its place. Precondition: the map is there. */
function withMap(record: MpmRecord, path: MapPath, f: (map: MapRecord) => MapRecord): MpmRecord {
  const dated = datedOf(record, path);
  const maps = withMapAt(dated.maps, path.maps, f);
  return withEnvironment(record, path.performance, path.environment, (environment) => ({
    ...environment,
    dated: { ...dated, maps },
  }));
}

/** Every environment of `record` that has a `<dated>`, with its performance and position. */
function datedEnvironments(
  record: MpmRecord,
): readonly (readonly [number, EnvironmentAt, DatedRecord])[] {
  return record.performances.flatMap((performance, index) => {
    const environments: readonly (readonly [EnvironmentAt, EnvironmentRecord | null])[] = [
      ['global', performance.global],
      ...performance.parts.map((part, position) => [position, part] as const),
    ];
    return filterMap(environments, ([at, environment]) =>
      environment?.dated == null ? null : ([index, at, environment.dated] as const),
    );
  });
}

/** Whether `entry` is the instruction `key` names: by its `xml:id`, or by its ref. O(1). */
function isNamedBy(entry: InstructionRecord, key: InstructionKey): boolean {
  return typeof key === 'string' ? entry.id === key : entry.ref === key;
}

/** The path of every instruction of `record` that `key` names, in document order. O(nodes). */
function entryPathsOf(record: MpmRecord, key: InstructionKey): readonly EntryPath[] {
  return datedEnvironments(record).flatMap(([performance, environment, dated]) =>
    mapsWithPaths(dated.maps).flatMap(([map, maps]) =>
      filterMap(map.entries, (entry, position) =>
        isNamedBy(entry, key) ? { performance, environment, maps, entry: position } : null,
      ),
    ),
  );
}

/**
 * The one instruction `key` names, with its path; the fault where none or, for an id, several
 * carry it. A ref names one node at most: `readMpm` gives each its own, and every function here
 * gives an added node none and a replacement the ref of the node it replaces.
 */
function entryOf(
  record: MpmRecord,
  key: InstructionKey,
): Result<{ readonly path: EntryPath; readonly instruction: InstructionRecord }, AuthoringFault> {
  const paths = entryPathsOf(record, key);
  const [path] = paths;
  if (path === undefined)
    return err(
      typeof key === 'string' ? { kind: 'idNotFound', id: key } : { kind: 'refNotFound', ref: key },
    );
  if (typeof key === 'string' && paths.length > 1)
    return err({ kind: 'idAmbiguous', id: key, count: paths.length });
  const map = mapAt(datedOf(record, path).maps, path.maps);
  return ok({ path, instruction: elementAt(map.entries, path.entry, 'the entry found') });
}

/**
 * The date a map's index keys `entry` by, as `orderedEntriesOf` reads it: its `@date` under
 * `parseFloat`, NaN where that reads none, which no comparison holds for; null for an entry the
 * index leaves out, one with no date and a `<style>` with no `@name.ref`. O(1).
 */
function indexedDate(entry: InstructionRecord): number | null {
  if (entry.kind === 'style' && entry.nameRef === null) return null;
  return parsedNumber(entry.date);
}

/**
 * Where an entry dated `date` goes among `entries` after every entry dated at or before it: one
 * past the last such, or first where none is, as `GenericMap.insertElement` places an
 * instruction. O(entries).
 */
function lastAtDate(entries: readonly InstructionRecord[], date: number): number {
  return (
    entries.findLastIndex((entry) => {
      const at = indexedDate(entry);
      return at !== null && at <= date;
    }) + 1
  );
}

/**
 * Where an entry dated `date` goes among `entries` before every entry dated at or after it: at
 * the first such, or last where none is. O(entries).
 */
function firstAtDate(entries: readonly InstructionRecord[], date: number): number {
  const index = entries.findIndex((entry) => {
    const at = indexedDate(entry);
    return at !== null && at >= date;
  });
  return index < 0 ? entries.length : index;
}

/** The date of an instruction checked to have one. Precondition: `date` is a number. */
function dateOf(instruction: InstructionRecord): number {
  const date = instruction.date;
  if (typeof date !== 'number') throw new Error('an instruction checked for a date has none');
  return date;
}

/**
 * The checks of an instruction added or replaced before its fields are: its name reads back as
 * its kind, its date is a number, and a style switch names its style. O(1).
 */
function instructionFault(instruction: InstructionRecord): AuthoringFault | null {
  const localName = localNameOf(instruction);
  if (entryKindOf(localName) !== instruction.kind)
    return { kind: 'misnamed', localName, expected: instruction.kind };
  if (instruction.date === null || isMalformed(instruction.date))
    return { kind: 'missingAttribute', element: localName, attribute: 'date' };
  if (instruction.kind === 'style' && instruction.nameRef === null)
    return { kind: 'missingAttribute', element: localName, attribute: 'name.ref' };
  return null;
}

/**
 * `record` with `instruction` inserted into the map named `mapLocalName` of the environment
 * `place` addresses: the last map of that name in its `<dated>`, a map nested in another
 * included, which is the one the renderer reads. A part from the place's `create` values, a
 * `<global>`, a `<dated>` and the map are created where missing, each last in its container, as
 * meico's `Performance.addPart` and `Dated.addMapByType` append them; a new part and a new global
 * hold an empty `<header>` and `<dated>`, as meico's make them.
 *
 * Among the map's entries an instruction goes after every entry dated at or before it, as
 * meico's `GenericMap` adds one; a `<style>` switch goes before every entry dated at or after it,
 * as `GenericMap.addStyleSwitch` adds one, and last where none is (PARITY.md §16). The entries it
 * is placed among are those the map's index keys by date (`orderedEntriesOf`).
 *
 * The instruction is inserted as a new node, read back as written: its ref and every ref under it
 * null, whatever they were, so a copy of a read node is written as a new element, without what
 * the layout keeps of the one it copies.
 *
 * Refuses a place the record does not have (`noPerformance`, `noPart`), a `mapLocalName` that is
 * not a map's name (`misnamed`), an instruction whose name reads as another kind (`misnamed`), one
 * with no or a malformed `date` or no or an empty `xml:id`, a switch with no `name.ref`
 * (`missingAttribute`), a number that is not finite, a name that reads as a number, a field of
 * another distribution family, and an id a node of the record or another node of the instruction
 * carries (`idTaken`).
 *
 * Postcondition: `findInstruction` of the instruction's id finds it, at `place`, in a map named
 * `mapLocalName`. O(nodes) for the id check, plus O(entries) of the map.
 */
export function insertInstruction(
  record: MpmRecord,
  place: Place,
  mapLocalName: string,
  instruction: InstructionRecord,
): Result<MpmRecord, AuthoringFault> {
  if (!isMapName(mapLocalName))
    return err({ kind: 'misnamed', localName: mapLocalName, expected: 'map' });
  const fault = instructionFault(instruction);
  if (fault !== null) return err(fault);
  return andThen(placed(record, place, true), ({ record: holding, at }) =>
    mapOk(prepared(instruction, idsOf(holding), true, fresh), (added) =>
      withEnvironment(holding, place.performance, at, (environment) => {
        const dated = environment.dated ?? newDated();
        const path = mapsWithPaths(dated.maps).findLast(([map]) => map.localName === mapLocalName);
        const maps =
          path === undefined
            ? [...dated.maps, newMap(mapLocalName, added)]
            : withMapAt(dated.maps, path[1], (map) => ({
                ...map,
                entries: insertedAt(map.entries, insertionIndex(map.entries, added), added),
              }));
        return { ...environment, dated: { ...dated, maps } };
      }),
    ),
  );
}

/**
 * Where a new `instruction` goes among `entries`: a `<style>` switch before every entry at or
 * after its date, an instruction after every entry at or before it. Precondition: its date is a
 * number. O(entries).
 */
function insertionIndex(
  entries: readonly InstructionRecord[],
  instruction: InstructionRecord,
): number {
  const date = dateOf(instruction);
  // [knowledge] meico puts a switch dated after every entry first in its map: its
  // `insertElement` scans for an entry at or after the date and falls through to the front where
  // none is, as for an empty map. A switch takes effect from its date, by which the renderer
  // orders a map (`orderedEntriesOf`), so the record puts it last, in date order (PARITY.md §16).
  return instruction.kind === 'style' ? firstAtDate(entries, date) : lastAtDate(entries, date);
}

/** A new map named `localName` holding `entry` alone. */
function newMap(localName: string, entry: InstructionRecord): MapRecord {
  return { kind: 'map', ref: null, localName, entries: [entry], maps: [] };
}

/**
 * `record` without the instruction `key` names, wherever it is; its map stays, empty where it
 * held nothing else, as meico's `GenericMap.removeElement` leaves it.
 *
 * Refuses an id no instruction carries (`idNotFound`), one more than one carries (`idAmbiguous`)
 * and a ref no instruction carries (`refNotFound`): a key names one instruction or none, and an
 * absent one is not a removal done.
 * Precondition, as `writeMpm`'s: no map the record keeps was read inside the instruction's
 * element. O(nodes).
 */
export function removeInstruction(
  record: MpmRecord,
  key: InstructionKey,
): Result<MpmRecord, AuthoringFault> {
  return mapOk(entryOf(record, key), ({ path }) =>
    withMap(record, path, (map) => ({ ...map, entries: removedAt(map.entries, path.entry) })),
  );
}

/**
 * `record` with `next` in place of the instruction `key` names, the whole node: every
 * field and child of `next`, attributes added and dropped and the date included.
 *
 * The replacement keeps the replaced node's ref, whatever `next.ref` holds, so `writeMpm` writes
 * it through the element read: every attribute the record models from `next`, a null field as no
 * attribute, and the attributes and child elements the record does not model as read. A node
 * under `next` that carries the ref of a node of its kind and element name under the replaced one
 * keeps it, the first such, and is written through that element; every other node under `next` is
 * new. No attribute the record does not model is dropped but with an element `next` leaves out.
 *
 * With the same date, the replacement keeps its place. With another, it moves where meico's
 * re-sort puts an entry whose date changed (`GenericMap.updateInstructionAt`, then `sort`) in a
 * map in date order: after every entry dated before the new date and before every entry dated
 * after it; among the entries at the new date, first where the date grew or was no number, last
 * where it shrank. No other entry moves.
 *
 * Refuses a key that names no instruction or, as an id, several; a `next` of another element name
 * than the one replaced (`otherKind`: a removal and an insertion say that); and what
 * {@link insertInstruction} refuses of an instruction, but that `next` needs no `xml:id` where
 * the replaced node has a ref, which it keeps and stays named by. `next` may keep an id the
 * replaced node or a node under it carries.
 * O(nodes).
 */
export function replaceInstruction(
  record: MpmRecord,
  key: InstructionKey,
  next: InstructionRecord,
): Result<MpmRecord, AuthoringFault> {
  return andThen(entryOf(record, key), ({ path, instruction }) => {
    const was = localNameOf(instruction);
    const is = localNameOf(next);
    if (was !== is) return err({ kind: 'otherKind', was, is });
    const fault = instructionFault(next);
    if (fault !== null) return err(fault);
    const replaced = propertiesOf(instruction);
    const taken = idsOf(record, replaced);
    const replacement = prepared(next, taken, instruction.ref === null, (node) =>
      replacing(node, replaced),
    );
    return mapOk(replacement, (valid) =>
      withMap(record, path, (map) => {
        const before = parsedNumber(instruction.date);
        const date = dateOf(valid);
        if (before === date) return { ...map, entries: map.entries.with(path.entry, valid) };
        const rest = removedAt(map.entries, path.entry);
        // [knowledge] meico's `sort` is stable: an entry whose date grew passes no entry of its new
        // date, and one whose date shrank passes every one, in a map in date order.
        const grew = before === null || Number.isNaN(before) || date > before;
        const index = grew ? firstAtDate(rest, date) : lastAtDate(rest, date);
        return { ...map, entries: insertedAt(rest, index, valid) };
      }),
    );
  });
}

/**
 * The instruction `key` names, the place of its environment and the name of its map. Refuses an
 * id no instruction carries (`idNotFound`), one more than one carries (`idAmbiguous`) and a ref
 * no instruction carries (`refNotFound`). O(nodes).
 */
export function findInstruction(
  record: MpmRecord,
  key: InstructionKey,
): Result<FoundInstruction, AuthoringFault> {
  return mapOk(entryOf(record, key), ({ path, instruction }) => ({
    instruction,
    place: placeOf(elementAt(record.performances, path.performance, 'the performance found'), path),
    mapLocalName: mapAt(datedOf(record, path).maps, path.maps).localName,
  }));
}

/** The place that addresses the environment of `path`, or null where none does. O(parts). */
function placeOf(performance: PerformanceRecord, path: MapPath): Place | null {
  if (path.environment === 'global')
    return { performance: path.performance, environment: 'global' };
  const part = elementAt(performance.parts, path.environment, 'the part found');
  const number = partIdentityOf(part).number;
  if (Number.isNaN(number) || partPosition(performance, number) !== path.environment) return null;
  return { performance: path.performance, environment: { part: number } };
}

/** `maps` without the maps named in `names`, at any depth; `maps` itself where none is. */
function mapsWithout(maps: readonly MapRecord[], names: ReadonlySet<string>): readonly MapRecord[] {
  const kept = filterMap(maps, (map) => {
    if (names.has(map.localName)) return null;
    const nested = mapsWithout(map.maps, names);
    return nested === map.maps ? map : { ...map, maps: nested };
  });
  return kept.length === maps.length && kept.every((map, index) => map === maps[index])
    ? maps
    : kept;
}

/**
 * `record` without every map whose local name `mapLocalNames` holds, in every environment of every
 * performance, a map nested in another included; a map removed takes the maps nested in it with
 * it. A name no map has removes nothing, and an environment that loses no map is the one it was.
 * Total, so it answers the record rather than a `Result`. O(nodes).
 */
export function withoutMaps(record: MpmRecord, mapLocalNames: readonly string[]): MpmRecord {
  const names = new Set(mapLocalNames);
  return datedEnvironments(record).reduce((current, [performance, at, dated]) => {
    const maps = mapsWithout(dated.maps, names);
    return maps === dated.maps
      ? current
      : withEnvironment(current, performance, at, (environment) => ({
          ...environment,
          dated: { ...dated, maps },
        }));
  }, record);
}

// --- Definitions ----------------------------------------------------------------------------

/** Every collection of `collections` and of those nested in them, with its path, in order. */
function collectionsWithPaths(
  collections: readonly StyleCollectionRecord[],
  prefix: readonly number[] = [],
): readonly (readonly [StyleCollectionRecord, readonly number[]])[] {
  return collections.flatMap((collection, index) => {
    const path = [...prefix, index];
    return [
      [collection, path] as const,
      ...collectionsWithPaths(collection.styleCollections, path),
    ];
  });
}

/** `collections` with `f` of the collection `path` names in its place. O(path). */
function withCollectionAt(
  collections: readonly StyleCollectionRecord[],
  path: readonly number[],
  f: (collection: StyleCollectionRecord) => StyleCollectionRecord,
): readonly StyleCollectionRecord[] {
  const [index, ...rest] = path;
  if (index === undefined) throw new Error('a collection path names no collection');
  return changedAt(collections, index, (collection) => {
    if (rest.length === 0) return f(collection);
    const nested = withCollectionAt(collection.styleCollections, rest, f);
    return nested === collection.styleCollections
      ? collection
      : { ...collection, styleCollections: nested };
  });
}

/** The position of the last element of `xs` `holds` answers true for, or null. O(n). */
function lastPosition<T>(xs: readonly T[], holds: (x: T) => boolean): number | null {
  const position = xs.findLastIndex(holds);
  return position < 0 ? null : position;
}

/**
 * The position of the last named definition called `name` in `styleDef`, of any kind: a style
 * holds one definition of a name, as meico's styles key theirs. O(definitions).
 */
function defPosition(styleDef: StyleDefRecord, name: string): number | null {
  return lastPosition(styleDef.defs, (def) => def.kind !== 'unmodelled' && def.name === name);
}

/**
 * `collection` with `f` of its last styleDef named `name` in its place, that styleDef created
 * last where missing and `create`; `missing` where it is missing otherwise. O(styleDefs).
 */
function inCollection(
  collection: StyleCollectionRecord,
  name: string,
  create: boolean,
  missing: AuthoringFault,
  f: (styleDef: StyleDefRecord) => Result<StyleDefRecord, AuthoringFault>,
): Result<StyleCollectionRecord, AuthoringFault> {
  const position = lastPosition(collection.styleDefs, (styleDef) => styleDef.name === name);
  if (position !== null)
    return mapOk(f(elementAt(collection.styleDefs, position, 'the styleDef found')), (changed) => ({
      ...collection,
      styleDefs: collection.styleDefs.with(position, changed),
    }));
  if (!create) return err(missing);
  return mapOk(f({ kind: 'styleDef', ref: null, name, defs: [] }), (changed) => ({
    ...collection,
    styleDefs: [...collection.styleDefs, changed],
  }));
}

/**
 * `header`'s style collections with `f` of the styleDef `address` names in its place: the last
 * styleDef of the name in the last collection of the name, a collection nested in another
 * included, as the renderer resolves one (`findStyleDef`). Where `create`, the collection and the
 * styleDef are created last where missing; otherwise a missing one is the `noDef` fault.
 * O(collections + styleDefs).
 */
function withStyleDefIn(
  header: HeaderRecord,
  address: DefAddress,
  create: boolean,
  f: (styleDef: StyleDefRecord) => Result<StyleDefRecord, AuthoringFault>,
): Result<readonly StyleCollectionRecord[], AuthoringFault> {
  const missing: AuthoringFault = { kind: 'noDef', ...address };
  const found = collectionsWithPaths(header.styleCollections).findLast(
    ([collection]) => collection.localName === address.collection,
  );
  if (found !== undefined) {
    const [collection, path] = found;
    return mapOk(inCollection(collection, address.styleDef, create, missing, f), (changed) =>
      withCollectionAt(header.styleCollections, path, () => changed),
    );
  }
  if (!create) return err(missing);
  const collection: StyleCollectionRecord = {
    kind: 'styleCollection',
    ref: null,
    localName: address.collection,
    styleDefs: [],
    styleCollections: [],
  };
  return mapOk(inCollection(collection, address.styleDef, create, missing, f), (changed) => [
    ...header.styleCollections,
    changed,
  ]);
}

/**
 * `record` with `f` of the styleDef `address` names in the environment `at` of its performance
 * at `performance`, as {@link withStyleDefIn} finds it, the `<header>` created where missing and
 * `create`. O(path).
 */
function withStyleDef(
  record: MpmRecord,
  performance: number,
  at: EnvironmentAt,
  address: DefAddress,
  create: boolean,
  f: (styleDef: StyleDefRecord) => Result<StyleDefRecord, AuthoringFault>,
): Result<MpmRecord, AuthoringFault> {
  const environment = environmentAt(
    elementAt(record.performances, performance, 'the performance placed'),
    at,
  );
  const header = environment?.header ?? (create ? newHeader() : null);
  if (header === null) return err({ kind: 'noDef', ...address });
  return mapOk(withStyleDefIn(header, address, create, f), (styleCollections) =>
    withEnvironment(record, performance, at, (current) => ({
      ...current,
      header: { ...header, styleCollections },
    })),
  );
}

/**
 * `record` with `def` last in the styleDef named `styleName` of the collection named
 * `collection` (such as `'articulationStyles'`) in the environment `place` addresses, as meico's
 * `Header.addStyleDef` and the styles' `addDef` append one. The styleDef is the last of the name
 * in the last collection of the name, a collection nested in another included: the one the
 * renderer resolves. A part from the place's `create` values, a `<global>`, the `<header>`, the
 * collection and the styleDef are created where missing, each last in its container. The
 * definition's children, an ornament's `temporalSpread`s and `dynamicsGradient`s and a pattern's
 * `accentuation`s, come with it. It is inserted as a new node, read back as written, every ref
 * under it null.
 *
 * Refuses a place the record does not have, a `collection` that is not a style collection's name
 * (`misnamed`), a definition with no `name`, a name a definition of the styleDef has, of any kind
 * (`defNameTaken`: {@link replaceDef} replaces one, where meico's `addDef` removes it and appends
 * the new one), a number that is not finite, and an empty `xml:id` or one a node of the record
 * carries. O(nodes).
 */
export function insertDef(
  record: MpmRecord,
  place: Place,
  collection: string,
  styleName: string,
  def: NamedDefRecord,
): Result<MpmRecord, AuthoringFault> {
  if (!isStyleCollectionName(collection))
    return err({ kind: 'misnamed', localName: collection, expected: 'styleCollection' });
  const name = def.name;
  if (name === null) return err({ kind: 'missingAttribute', element: def.kind, attribute: 'name' });
  const address = { collection, styleDef: styleName, def: name };
  return andThen(placed(record, place, true), ({ record: holding, at }) =>
    andThen(prepared(def, idsOf(holding), false, fresh), (added) =>
      withStyleDef(holding, place.performance, at, address, true, (styleDef) =>
        defPosition(styleDef, name) === null
          ? ok({ ...styleDef, defs: [...styleDef.defs, added] })
          : err({ kind: 'defNameTaken', ...address }),
      ),
    ),
  );
}

/**
 * `record` with `next` in place of the definition named `defName` in the styleDef named
 * `styleName` of the collection named `collection` in the environment `place` addresses: the last
 * named definition called `defName` in the styleDef the renderer resolves. It keeps its place and
 * the replaced node's ref, so `writeMpm` writes it through the element read, what the record does
 * not model kept; a node under `next` keeps the ref of a node of its kind and element name under
 * the replaced one, the first that carries it, and every other node under it is new, as
 * {@link replaceInstruction} keeps them. `next` may rename the definition.
 *
 * Refuses an environment, header, collection, styleDef or definition the record does not have
 * (`noPerformance`, `noPart`, `noDef`: nothing is created), a `next` of another kind
 * (`otherKind`), a name another definition of the styleDef has (`defNameTaken`), and
 * what {@link insertDef} refuses of a definition. O(nodes).
 */
export function replaceDef(
  record: MpmRecord,
  place: Place,
  collection: string,
  styleName: string,
  defName: string,
  next: NamedDefRecord,
): Result<MpmRecord, AuthoringFault> {
  const address = { collection, styleDef: styleName, def: defName };
  const name = next.name;
  if (name === null)
    return err({ kind: 'missingAttribute', element: next.kind, attribute: 'name' });
  return andThen(placed(record, place, false), ({ at }) =>
    withStyleDef(record, place.performance, at, address, false, (styleDef) => {
      const position = defPosition(styleDef, defName);
      if (position === null) return err({ kind: 'noDef', ...address });
      const replaced = elementAt(styleDef.defs, position, 'the definition found');
      if (replaced.kind !== next.kind)
        return err({ kind: 'otherKind', was: replaced.kind, is: next.kind });
      const other = defPosition(styleDef, name);
      if (other !== null && other !== position)
        return err({ kind: 'defNameTaken', ...address, def: name });
      const taken = idsOf(record, replaced);
      const replacement = prepared(next, taken, false, (node) =>
        replacing(node, propertiesOf(replaced)),
      );
      return mapOk(replacement, (valid) => ({
        ...styleDef,
        defs: styleDef.defs.with(position, valid),
      }));
    }),
  );
}

/**
 * `record` without the definition named `defName` in the styleDef named `styleName` of the
 * collection named `collection` in the environment `place` addresses: the last named definition
 * called `defName` there, as meico's `removeDef` removes the one its index holds. The styleDef,
 * the collection and the header stay, empty where they held nothing else.
 *
 * Refuses an environment, header, collection, styleDef or definition the record does not have.
 * O(path + definitions).
 */
export function removeDef(
  record: MpmRecord,
  place: Place,
  collection: string,
  styleName: string,
  defName: string,
): Result<MpmRecord, AuthoringFault> {
  const address = { collection, styleDef: styleName, def: defName };
  return andThen(placed(record, place, false), ({ at }) =>
    withStyleDef(record, place.performance, at, address, false, (styleDef) => {
      const position = defPosition(styleDef, defName);
      return position === null
        ? err({ kind: 'noDef', ...address })
        : ok({ ...styleDef, defs: removedAt(styleDef.defs, position) });
    }),
  );
}

// --- Metadata -------------------------------------------------------------------------------

/**
 * `record` with `metadata` as its `<metadata>`, the whole element: its authors, comments and lists
 * of related resources in the order `metadata.children` gives them; with null, `record` without
 * one. Every performance is the one it was.
 *
 * Where the record has a `<metadata>`, the new one keeps its ref, whatever `metadata.ref` holds,
 * so `writeMpm` writes it through the element read, in its place, with the children and attributes
 * the record does not model as read; a child that carries the ref of a child of the one replaced,
 * of its kind and element name, keeps it, the first such, as {@link replaceInstruction} keeps them,
 * and every other node is new. Where it has none, every node is new, and `writeMpm` writes the
 * element right before the first performance, as the content model `metadata? performance+` puts
 * it.
 *
 * Each node holds what its element reads back as: an author's name and a comment's text with their
 * line ends as the parser reads them (`\r\n` as `\n`), a new resource's null `uri` or `type` as
 * the empty one meico writes, and a new resource's `type` without whitespace, as meico's
 * `RelatedResource.setType` writes it.
 *
 * Refuses a number that is not finite (`nonFiniteNumber`), an author's number that is not an
 * integer (`notAnInteger`), and an empty `xml:id` (`missingAttribute`) or one that a node of the
 * record outside its `<metadata>`, or another node of `metadata`, carries (`idTaken`).
 * O(nodes) for the id check.
 */
export function setMetadata(
  record: MpmRecord,
  metadata: MetadataRecord | null,
): Result<MpmRecord, AuthoringFault> {
  if (metadata === null) return ok({ ...record, metadata: null });
  const replaced = record.metadata;
  const refs =
    replaced === null ? fresh : (node: NodeProperties) => replacing(node, propertiesOf(replaced));
  return mapOk(prepared(metadata, idsOf(record, replaced), false, refs), (valid) => ({
    ...record,
    metadata: valid,
  }));
}
