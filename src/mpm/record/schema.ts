/**
 * Which elements the MPM record models, and under which key: one schema per element kind, naming
 * its attribute table and the slots its record children are found in. The XML adapter reads and
 * writes by it, and a reader that addresses attributes by name, as the comparison registry does,
 * finds a node's field by it.
 */
import { isMapName, isStyleCollectionName } from '../names.js';
import { writtenText, type Field, type NodeRef } from '../../fields/fields.js';
import type { AttributeLookup } from '../../xml/attributeLookup.js';
import type { RecordNode } from './document.js';
import {
  ACCENTUATION_PATTERN_DEF_TABLE,
  ACCENTUATION_PATTERN_TABLE,
  ACCENTUATION_TABLE,
  ARTICULATION_DEF_TABLE,
  ARTICULATION_TABLE,
  ASYNCHRONY_TABLE,
  AUTHOR_TABLE,
  COMMENT_TABLE,
  DISTRIBUTION_FIELDS,
  DISTRIBUTION_TABLES,
  DYNAMICS_DEF_TABLE,
  DYNAMICS_GRADIENT_TABLE,
  DYNAMICS_TABLE,
  MEASUREMENT_TABLE,
  MOVEMENT_TABLE,
  NO_FIELDS,
  ORNAMENT_DEF_TABLE,
  ORNAMENT_TABLE,
  PART_TABLE,
  PERFORMANCE_TABLE,
  POOL_NOTE_TABLE,
  RESOURCE_TABLE,
  RUBATO_DEF_TABLE,
  RUBATO_TABLE,
  STYLE_DEF_TABLE,
  STYLE_SWITCH_TABLE,
  TEMPO_DEF_TABLE,
  TEMPO_TABLE,
  TEMPORAL_SPREAD_TABLE,
  UNMODELLED_FIELDS,
} from './tables.js';

/** A table row with its value type erased, so that one walk reads every table. */
export interface ErasedRow {
  readonly name: string;
  readonly codec: {
    encode(value: unknown): string | undefined;
    decode(text: string): unknown;
    wellFormed?(text: string): boolean;
  };
  readonly writeDefault?: unknown;
  readonly lookup?: AttributeLookup;
}

/** An attribute table with its value types erased. */
export type Rows = Readonly<Record<string, ErasedRow>>;

/** Where a node's record children of one kind are found, and under which key it holds them. */
export interface Slot {
  readonly key: string;
  /** True where the node holds at most one, the first the document has. */
  readonly single: boolean;
  /**
   * True where they are found among all descendants, not descending into one found; false
   * where among the element children only.
   */
  readonly descendants: boolean;
  /** The schema of an element of `localName` this slot holds, or null for one it does not. */
  readonly select: (localName: string) => Schema | null;
  /**
   * True where the slot's nodes go before those of the slots after it: a new node with no
   * successor in the slot is written right before the first element of the later slots' nodes,
   * rather than last in its container. Only a schema's first slots lead.
   */
  readonly leads?: true;
}

/** An element kind the record models. */
export interface Schema {
  readonly kind: string;
  readonly fields: Rows;
  /** The local name of every element of the kind, or null where the node carries its own. */
  readonly localName: string | null;
  /** The table a new element of `localName` is written with; {@link fields} where absent. */
  readonly writeFields?: (localName: string) => Rows;
  readonly slots: readonly Slot[];
  /**
   * The key of the field that holds the element's text before its first element child, a string,
   * for a kind whose value is its text; absent for every other kind. A kind with a text has no
   * slots: a child removed would join the texts either side of it.
   */
  readonly text?: string;
}

/** A schema for the elements named `localName` with attribute table `fields`. */
function leaf(kind: string, fields: Rows, slots: readonly Slot[] = []): Schema {
  return { kind, fields, localName: kind, slots };
}

/** A slot holding the element children named `localName`, each read with `schema`. */
function childrenNamed(key: string, localName: string, schema: Schema): Slot {
  return {
    key,
    single: false,
    descendants: false,
    select: (n) => (n === localName ? schema : null),
  };
}

/** A slot holding the first element child named `localName`, read with `schema`. */
function firstNamed(key: string, localName: string, schema: Schema): Slot {
  return {
    key,
    single: true,
    descendants: false,
    select: (n) => (n === localName ? schema : null),
  };
}

/**
 * A slot holding every element child but those `bySchema` answers null for, each read with the
 * schema it picks.
 */
function allChildren(key: string, bySchema: (localName: string) => Schema | null): Slot {
  return { key, single: false, descendants: false, select: bySchema };
}

/**
 * A slot holding the elements named as `isNamed` says found among the descendants, not
 * descending into one found, each read with the schema `schema` answers.
 */
function namedAmongDescendants(
  key: string,
  isNamed: (localName: string) => boolean,
  schema: () => Schema,
): Slot {
  return {
    key,
    single: false,
    descendants: true,
    select: (localName) => (isNamed(localName) ? schema() : null),
  };
}

const UNMODELLED: Schema = {
  kind: 'unmodelled',
  fields: UNMODELLED_FIELDS,
  localName: null,
  slots: [],
};

const POOL_NOTE = leaf('note', POOL_NOTE_TABLE.attributes);
const MEASUREMENT = leaf('measurement', MEASUREMENT_TABLE.attributes);
const ACCENTUATION = leaf('accentuation', ACCENTUATION_TABLE.attributes);
const TEMPORAL_SPREAD = leaf('temporalSpread', TEMPORAL_SPREAD_TABLE.attributes);
const DYNAMICS_GRADIENT = leaf('dynamicsGradient', DYNAMICS_GRADIENT_TABLE.attributes);

/** The table each known family's element is written with, by local name: its own, then the id. */
const DISTRIBUTION_TABLE_OF: ReadonlyMap<string, Rows> = new Map(
  Object.values(DISTRIBUTION_TABLES).map(
    (table) => [table.localName, { ...table.attributes, id: DISTRIBUTION_FIELDS.id }] as const,
  ),
);

const DISTRIBUTION: Schema = {
  kind: 'distribution',
  fields: DISTRIBUTION_FIELDS,
  localName: null,
  writeFields: (localName) => DISTRIBUTION_TABLE_OF.get(localName) ?? DISTRIBUTION_FIELDS,
  slots: [childrenNamed('measurements', 'measurement', MEASUREMENT)],
};

/** The instruction kinds a map holds, by local name; `distribution.*` is matched by prefix. */
const INSTRUCTIONS: ReadonlyMap<string, Schema> = new Map(
  [
    leaf('tempo', TEMPO_TABLE.attributes),
    leaf('dynamics', DYNAMICS_TABLE.attributes),
    leaf('articulation', ARTICULATION_TABLE.attributes),
    leaf('rubato', RUBATO_TABLE.attributes),
    leaf('asynchrony', ASYNCHRONY_TABLE.attributes),
    leaf('accentuationPattern', ACCENTUATION_PATTERN_TABLE.attributes),
    leaf('movement', MOVEMENT_TABLE.attributes),
    leaf('ornament', ORNAMENT_TABLE.attributes, [childrenNamed('notes', 'note', POOL_NOTE)]),
    leaf('style', STYLE_SWITCH_TABLE.attributes),
  ].map((schema) => [schema.kind, schema] as const),
);

/** The schema of a map's element child named `localName`; null for a map nested in it. */
function instructionSchema(localName: string): Schema | null {
  if (isMapName(localName)) return null;
  if (localName.startsWith('distribution.')) return DISTRIBUTION;
  return INSTRUCTIONS.get(localName) ?? UNMODELLED;
}

/**
 * The kind of the record node an element child of a map named `localName` reads as: an
 * instruction's kind, `'style'`, `'distribution'` or `'unmodelled'`; null for a map, which is a
 * map of its own. O(1).
 */
export function entryKindOf(localName: string): string | null {
  return instructionSchema(localName)?.kind ?? null;
}

/** The definition kinds a style holds, by local name. */
const DEFS: ReadonlyMap<string, Schema> = new Map(
  [
    leaf('tempoDef', TEMPO_DEF_TABLE.attributes),
    leaf('dynamicsDef', DYNAMICS_DEF_TABLE.attributes),
    leaf('articulationDef', ARTICULATION_DEF_TABLE.attributes),
    leaf('rubatoDef', RUBATO_DEF_TABLE.attributes),
    leaf('accentuationPatternDef', ACCENTUATION_PATTERN_DEF_TABLE.attributes, [
      childrenNamed('accentuations', 'accentuation', ACCENTUATION),
    ]),
    // [knowledge] A new ornamentDef writes its gradient before its spread: every ornamentDef
    // this repository holds with both, meico's reference output included, has that order, and a
    // consumer that validates or compares bytes expects it. The renderer reads either order.
    leaf('ornamentDef', ORNAMENT_DEF_TABLE.attributes, [
      childrenNamed('dynamicsGradients', 'dynamicsGradient', DYNAMICS_GRADIENT),
      childrenNamed('temporalSpreads', 'temporalSpread', TEMPORAL_SPREAD),
    ]),
  ].map((schema) => [schema.kind, schema] as const),
);

// [knowledge] Maps and style collections are found among all descendants of their `<dated>` and
// `<header>`, inside one another too, because the renderer's `Dated` and `Header` index every
// element whose name makes it one wherever it sits: a map nested in another map is a map of its
// own and no entry of the outer one, and a style collection nested in another is a collection of
// its own. Each element still belongs to one record node: the outer node holds the nested one in
// a slot of its own, and its entries or definitions leave it out.
const MAPS: Slot = namedAmongDescendants('maps', isMapName, () => MAP);

const STYLE_COLLECTIONS: Slot = namedAmongDescendants(
  'styleCollections',
  isStyleCollectionName,
  () => STYLE_COLLECTION,
);

const MAP: Schema = {
  kind: 'map',
  fields: NO_FIELDS,
  localName: null,
  slots: [allChildren('entries', instructionSchema), MAPS],
};

const STYLE_DEF = leaf('styleDef', STYLE_DEF_TABLE.attributes, [
  allChildren('defs', (localName) =>
    isStyleCollectionName(localName) ? null : (DEFS.get(localName) ?? UNMODELLED),
  ),
]);

const STYLE_COLLECTION: Schema = {
  kind: 'styleCollection',
  fields: NO_FIELDS,
  localName: null,
  slots: [childrenNamed('styleDefs', 'styleDef', STYLE_DEF), STYLE_COLLECTIONS],
};

const HEADER = leaf('header', NO_FIELDS, [STYLE_COLLECTIONS]);

const DATED = leaf('dated', NO_FIELDS, [MAPS]);

/** The slots of a global or a part environment. */
const ENVIRONMENT_SLOTS: readonly Slot[] = [
  firstNamed('header', 'header', HEADER),
  firstNamed('dated', 'dated', DATED),
];

const GLOBAL = leaf('global', NO_FIELDS, ENVIRONMENT_SLOTS);
const PART = leaf('part', PART_TABLE.attributes, ENVIRONMENT_SLOTS);

const PERFORMANCE = leaf('performance', PERFORMANCE_TABLE.attributes, [
  firstNamed('global', 'global', GLOBAL),
  childrenNamed('parts', 'part', PART),
]);

const RESOURCE = leaf('resource', RESOURCE_TABLE.attributes);

const RELATED_RESOURCES = leaf('relatedResources', NO_FIELDS, [
  childrenNamed('resources', 'resource', RESOURCE),
]);

/** The element children of `<metadata>` the record models, by local name. */
const METADATA_CHILDREN: ReadonlyMap<string, Schema> = new Map(
  [
    { ...leaf('author', AUTHOR_TABLE.attributes), text: 'name' },
    { ...leaf('comment', COMMENT_TABLE.attributes), text: 'text' },
    RELATED_RESOURCES,
  ].map((schema) => [schema.kind, schema] as const),
);

const METADATA = leaf('metadata', NO_FIELDS, [
  allChildren('children', (localName) => METADATA_CHILDREN.get(localName) ?? null),
]);

/**
 * The schema of the document root, whatever its name: its first `<metadata>` child, which a new
 * one is written before the performances as the content model `metadata? performance+` puts it,
 * and its `<performance>` children.
 */
export const ROOT: Schema = {
  kind: 'mpm',
  fields: NO_FIELDS,
  localName: null,
  slots: [
    { ...firstNamed('metadata', 'metadata', METADATA), leads: true },
    childrenNamed('performances', 'performance', PERFORMANCE),
  ],
};

/** Every schema by the kind of the node it reads, for writing a node by its kind. */
export const SCHEMA_OF_KIND: ReadonlyMap<string, Schema> = new Map(
  [
    ROOT,
    METADATA,
    ...METADATA_CHILDREN.values(),
    RESOURCE,
    PERFORMANCE,
    GLOBAL,
    PART,
    HEADER,
    DATED,
    STYLE_COLLECTION,
    STYLE_DEF,
    MAP,
    DISTRIBUTION,
    UNMODELLED,
    POOL_NOTE,
    MEASUREMENT,
    ACCENTUATION,
    TEMPORAL_SPREAD,
    DYNAMICS_GRADIENT,
    ...INSTRUCTIONS.values(),
    ...DEFS.values(),
  ].map((schema) => [schema.kind, schema] as const),
);

/** A record node's properties, keyed as its type declares them. */
export interface NodeProperties {
  readonly kind: string;
  readonly ref: NodeRef | null;
  /** The element's local name, for a kind whose elements are not all named alike. */
  readonly localName?: string;
  readonly [key: string]: unknown;
}

/** The child nodes `node` holds in `slot`, in order. */
export function slotNodes(node: NodeProperties, slot: Slot): readonly NodeProperties[] {
  const held = node[slot.key];
  // Sound: a slot's key holds a node or null where single, an array of nodes otherwise, as
  // `readNode` builds it and the record types declare it.
  if (slot.single) return held === null || held === undefined ? [] : [held as NodeProperties];
  return held as readonly NodeProperties[];
}

/**
 * `node` with the ref `refOf` answers on every node under it, `node`'s own as it is. O(subtree).
 */
export function withChildRefs(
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
export function fresh(node: NodeProperties): NodeProperties {
  return { ...withChildRefs(node, () => null), ref: null };
}

/** The schema a node of the record is written with. */
export function schemaOf(node: NodeProperties): Schema {
  const schema = SCHEMA_OF_KIND.get(node.kind);
  if (schema === undefined) throw new Error(`no record node has kind ${node.kind}`);
  return schema;
}

/** A table's key and row, as found by the attribute name the row writes. */
type KeyedRow = readonly [key: string, row: ErasedRow];

/** Every kind's rows by the attribute name each writes; a table names each attribute once. */
const ROWS_BY_NAME: ReadonlyMap<string, ReadonlyMap<string, KeyedRow>> = new Map(
  [...SCHEMA_OF_KIND].map(([kind, schema]) => [
    kind,
    new Map(Object.entries(schema.fields).map(([key, row]) => [row.name, [key, row] as const])),
  ]),
);

/** The key and row of `node`'s table that write `attribute`, or undefined. */
function rowOf(node: NodeProperties, attribute: string): KeyedRow | undefined {
  const rows = ROWS_BY_NAME.get(node.kind);
  if (rows === undefined) throw new Error(`no record node has kind ${node.kind}`);
  return rows.get(attribute);
}

/**
 * The field `node` holds for the attribute named `attribute` (its qualified name, `xml:id` for
 * the id), or undefined where the node's kind has no row for it.
 */
export function attributeField(node: RecordNode, attribute: string): Field<unknown> | undefined {
  // Sound: every record node is a tree of `NodeProperties`, its fields under its schema's keys.
  const properties = node as unknown as NodeProperties;
  const found = rowOf(properties, attribute);
  return found === undefined ? undefined : properties[found[0]];
}

/**
 * The text of the attribute named `attribute` that `node` holds a field for, as `writeMpm` writes
 * it (`writtenText`): a malformed text as read, and a value in its codec's spelling. Null where
 * the field is absent and where the node's kind has no row for the attribute.
 */
export function attributeText(node: RecordNode, attribute: string): string | null {
  // Sound: as in `attributeField`.
  const properties = node as unknown as NodeProperties;
  const found = rowOf(properties, attribute);
  if (found === undefined) return null;
  const [key, row] = found;
  return writtenText(row.codec, properties[key] as never) ?? null;
}

/** Whether `node` or a node under it has no ref: one a record added since it was read. O(nodes). */
export function holdsNewNode(node: RecordNode): boolean {
  const visit = (properties: NodeProperties): boolean =>
    properties.ref === null ||
    schemaOf(properties).slots.some((slot) => slotNodes(properties, slot).some(visit));
  // Sound: as in `attributeField`.
  return visit(node as unknown as NodeProperties);
}

/** Every node under `node` that carries a ref, `node` included, by its ref. O(nodes). */
export function nodesByRef(node: RecordNode): ReadonlyMap<NodeRef, RecordNode> {
  const found = new Map<NodeRef, RecordNode>();
  const visit = (properties: NodeProperties): void => {
    // Sound: every node of a record is a record node.
    if (properties.ref !== null) found.set(properties.ref, properties as unknown as RecordNode);
    for (const slot of schemaOf(properties).slots) slotNodes(properties, slot).forEach(visit);
  };
  // Sound: as in `attributeField`.
  visit(node as unknown as NodeProperties);
  return found;
}

/** One field to put in place: the node's ref, the attribute's name, and the field. */
interface FieldChange {
  readonly ref: NodeRef;
  /** The attribute's qualified name, as {@link attributeField} takes it. */
  readonly attribute: string;
  readonly field: Field<unknown>;
}

/**
 * `node` with each change's field in place of the one the node with its ref holds, sharing every
 * node no change reaches.
 *
 * Preconditions: each change names a ref `node`'s tree holds, on a node whose kind has a row for
 * the attribute, holding a field of that row's domain; no two changes name the same attribute of
 * the same node. Postcondition: {@link attributeField} of each changed node answers the change's
 * field, and every other field, node and slot is as in `node`. O(nodes + changes).
 */
export function withFields<T extends RecordNode>(node: T, changes: readonly FieldChange[]): T {
  if (changes.length === 0) return node;
  const byRef = new Map<NodeRef, FieldChange[]>();
  for (const change of changes) byRef.set(change.ref, [...(byRef.get(change.ref) ?? []), change]);
  const reached = new Set<NodeRef>();
  const rebuild = (properties: NodeProperties): NodeProperties => {
    const own = properties.ref === null ? undefined : byRef.get(properties.ref);
    if (own !== undefined && properties.ref !== null) reached.add(properties.ref);
    const changed: Record<string, unknown> = {};
    for (const { attribute, field } of own ?? []) {
      const found = rowOf(properties, attribute);
      if (found === undefined)
        throw new Error(`a ${properties.kind} has no attribute ${attribute}`);
      changed[found[0]] = field;
    }
    for (const slot of schemaOf(properties).slots) {
      const children = slotNodes(properties, slot);
      const rebuilt = children.map(rebuild);
      if (rebuilt.some((child, index) => child !== children[index]))
        changed[slot.key] = slot.single ? (rebuilt[0] ?? null) : rebuilt;
    }
    return Object.keys(changed).length === 0 ? properties : { ...properties, ...changed };
  };
  // Sound: as in `attributeField`; a rebuilt node keeps its kind, and each key its type.
  const rebuilt = rebuild(node as unknown as NodeProperties) as unknown as T;
  const missing = [...byRef.keys()].find((ref) => !reached.has(ref));
  if (missing !== undefined) throw new Error(`no node of the record has ref ${String(missing)}`);
  return rebuilt;
}
