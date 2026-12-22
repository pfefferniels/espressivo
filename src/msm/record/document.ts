/**
 * An MSM document as a value: its global and part environments, each environment's dated maps,
 * and every element in a map, every attribute a reader of MSM reads decoded by its table's codec
 * (`tables.ts`).
 *
 * A record holds numbers, names and ids, and no element and no attribute text. Every element and
 * attribute the record does not model belongs to the layout `readMsm` returns beside it
 * (`xml.ts`): the headers, the text between elements, attributes such as `@pitchname`; a value's
 * spelling and an element's attribute order belong to neither. Records are immutable: an edit
 * builds a new record, sharing what it does not change, and `writeMsm` writes it through the
 * layout.
 *
 * Each node carries the {@link NodeRef} of the element it was read from, by which an edited
 * record finds its layout; a node the caller builds carries null and is written as a new element
 * holding its fields. An attribute the element does not carry is null, never its default: the
 * readers apply defaults, so the record says what the document says.
 */
import type { FieldsOf, NodeRef } from '../../fields/fields.js';
import type { ENTRY_TABLE, MSM_TABLE, PART_TABLE } from './tables.js';

/** An element in a map, or in an element in a map: a note, a rest, an accidental, a marker. */
export type MsmEntryRecord = {
  readonly kind: 'entry';
  readonly ref: NodeRef | null;
  readonly localName: string;
  /** Its element children, each read as an entry: a key signature's accidentals. */
  readonly children: readonly MsmEntryRecord[];
  /**
   * For an entry made as a copy of one read, with no ref of its own, the ref of the entry it
   * copies: `writeMsm` writes it as that entry's element, with what the record does not model,
   * holding this entry's fields. Null for every other entry.
   */
  readonly copyOf: NodeRef | null;
} & FieldsOf<typeof ENTRY_TABLE>;

/** The fields of an entry a caller gives `msmEntry`: any of the entry table's, each a field value. */
export type MsmEntryFields = Partial<FieldsOf<typeof ENTRY_TABLE>>;

/** A map of a `<dated>`, of any name: `score`, `timeSignatureMap`, `channelVolumeMap`. */
export interface MsmMapRecord {
  readonly kind: 'map';
  readonly ref: NodeRef | null;
  readonly localName: string;
  /** Every element child, in document order. */
  readonly entries: readonly MsmEntryRecord[];
}

/** A `<dated>`: the maps of one environment. */
export interface MsmDatedRecord {
  readonly kind: 'dated';
  readonly ref: NodeRef | null;
  /** Every element child, in document order. */
  readonly maps: readonly MsmMapRecord[];
}

/** The `<global>` environment. */
export interface MsmGlobalRecord {
  readonly kind: 'global';
  readonly ref: NodeRef | null;
  /** The first `<dated>` child; null where there is none. */
  readonly dated: MsmDatedRecord | null;
}

/** A `<part>`. */
export type MsmPartRecord = {
  readonly kind: 'part';
  readonly ref: NodeRef | null;
  /** The first `<dated>` child; null where there is none. */
  readonly dated: MsmDatedRecord | null;
} & FieldsOf<typeof PART_TABLE>;

/** A document: its root, of any name, and the root's environments. */
export type MsmRecord = {
  readonly kind: 'msm';
  readonly ref: NodeRef | null;
  /** The root element's local name; an MSM document's is `msm`. */
  readonly localName: string;
  /** The first `<global>` child; null where there is none. */
  readonly global: MsmGlobalRecord | null;
  /** Every `<part>` child, in document order. */
  readonly parts: readonly MsmPartRecord[];
} & FieldsOf<typeof MSM_TABLE>;

/** A node of a record: the document, an environment, a `<dated>`, a map or an entry. */
export type MsmNode =
  MsmRecord | MsmGlobalRecord | MsmPartRecord | MsmDatedRecord | MsmMapRecord | MsmEntryRecord;
