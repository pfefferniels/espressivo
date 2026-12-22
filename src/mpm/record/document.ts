/**
 * An MPM document as a value: its metadata, its performances, their global and part
 * environments, the style definitions of each header and the instructions of each dated map,
 * every attribute decoded by its table's codec (`tables.ts`).
 *
 * A record holds numbers, names, ids and the texts of the elements whose value is their text, an
 * author's name and a comment, and no element and no attribute text. Every element and attribute
 * the record does not model belongs to the layout `readMpm` returns beside it (`xml.ts`); a
 * value's spelling and an element's attribute order belong to neither. Records are immutable: an
 * edit builds a new record, sharing what it does not change, and `writeMpm` writes it through the
 * layout.
 *
 * Each node carries the {@link NodeRef} of the element it was read from, by which an edited
 * record finds its layout; a node the caller builds carries null and is written as meico writes
 * a new element of its kind. An attribute the element does not carry is null, never its
 * default: the readers apply defaults, so the record says what the document says.
 */
import type { FieldsOf, NodeRef } from '../../fields/fields.js';
import type {
  ACCENTUATION_PATTERN_DEF_TABLE,
  ACCENTUATION_PATTERN_TABLE,
  ACCENTUATION_TABLE,
  ARTICULATION_DEF_TABLE,
  ARTICULATION_TABLE,
  ASYNCHRONY_TABLE,
  AUTHOR_TABLE,
  COMMENT_TABLE,
  DISTRIBUTION_FIELDS,
  DYNAMICS_DEF_TABLE,
  DYNAMICS_GRADIENT_TABLE,
  DYNAMICS_TABLE,
  MEASUREMENT_TABLE,
  MOVEMENT_TABLE,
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

/** A record node of kind `K` with a field per attribute of table `A`. */
export type ElementRecord<K extends string, A> = {
  readonly kind: K;
  readonly ref: NodeRef | null;
} & FieldsOf<A>;

/** A `<tempo>`. */
export type TempoRecord = ElementRecord<'tempo', typeof TEMPO_TABLE.attributes>;
/** A `<dynamics>`. */
export type DynamicsRecord = ElementRecord<'dynamics', typeof DYNAMICS_TABLE.attributes>;
/** An `<articulation>`. */
export type ArticulationRecord = ElementRecord<
  'articulation',
  typeof ARTICULATION_TABLE.attributes
>;
/** A `<rubato>`. */
export type RubatoRecord = ElementRecord<'rubato', typeof RUBATO_TABLE.attributes>;
/** An `<asynchrony>`. */
export type AsynchronyRecord = ElementRecord<'asynchrony', typeof ASYNCHRONY_TABLE.attributes>;
/** An `<accentuationPattern>`. */
export type AccentuationPatternRecord = ElementRecord<
  'accentuationPattern',
  typeof ACCENTUATION_PATTERN_TABLE.attributes
>;
/** A `<movement>`. */
export type MovementRecord = ElementRecord<'movement', typeof MOVEMENT_TABLE.attributes>;
/** One `<note>` of an ornament's pool. */
export type PoolNoteRecord = ElementRecord<'note', typeof POOL_NOTE_TABLE.attributes>;
/** An `<ornament>` and its pool, in document order. */
export type OrnamentRecord = ElementRecord<'ornament', typeof ORNAMENT_TABLE.attributes> & {
  readonly notes: readonly PoolNoteRecord[];
};
/** One `<measurement>` of a distribution. */
export type MeasurementRecord = ElementRecord<'measurement', typeof MEASUREMENT_TABLE.attributes>;
/**
 * A `distribution.*` element of any family, known or not, with every attribute any family has
 * and its measurements. `localName` names the family (`DISTRIBUTION_LOCAL_NAME`).
 */
export type DistributionRecord = ElementRecord<'distribution', typeof DISTRIBUTION_FIELDS> & {
  readonly localName: string;
  readonly measurements: readonly MeasurementRecord[];
};
/** A `<style>` switch. */
export type StyleSwitchRecord = ElementRecord<'style', typeof STYLE_SWITCH_TABLE.attributes>;
/**
 * An element the record does not model, under a map or a style: its name, its date and its id.
 * It stays in its place, and its other attributes and its content stay as they were.
 */
export type UnmodelledRecord = ElementRecord<'unmodelled', typeof UNMODELLED_FIELDS> & {
  readonly localName: string;
};

/** One element child of a map: an instruction, a style switch, or an unmodelled element. */
export type InstructionRecord =
  | TempoRecord
  | DynamicsRecord
  | ArticulationRecord
  | RubatoRecord
  | AsynchronyRecord
  | AccentuationPatternRecord
  | MovementRecord
  | OrnamentRecord
  | DistributionRecord
  | StyleSwitchRecord
  | UnmodelledRecord;

/** A `<tempoDef>`. */
export type TempoDefRecord = ElementRecord<'tempoDef', typeof TEMPO_DEF_TABLE.attributes>;
/** A `<dynamicsDef>`. */
export type DynamicsDefRecord = ElementRecord<'dynamicsDef', typeof DYNAMICS_DEF_TABLE.attributes>;
/** An `<articulationDef>`. */
export type ArticulationDefRecord = ElementRecord<
  'articulationDef',
  typeof ARTICULATION_DEF_TABLE.attributes
>;
/** A `<rubatoDef>`. */
export type RubatoDefRecord = ElementRecord<'rubatoDef', typeof RUBATO_DEF_TABLE.attributes>;
/** One `<accentuation>` of a pattern. */
export type AccentuationRecord = ElementRecord<
  'accentuation',
  typeof ACCENTUATION_TABLE.attributes
>;
/** An `<accentuationPatternDef>` and its accentuations, in document order. */
export type AccentuationPatternDefRecord = ElementRecord<
  'accentuationPatternDef',
  typeof ACCENTUATION_PATTERN_DEF_TABLE.attributes
> & { readonly accentuations: readonly AccentuationRecord[] };
/** A `<temporalSpread>`. */
export type TemporalSpreadRecord = ElementRecord<
  'temporalSpread',
  typeof TEMPORAL_SPREAD_TABLE.attributes
>;
/** A `<dynamicsGradient>`. */
export type DynamicsGradientRecord = ElementRecord<
  'dynamicsGradient',
  typeof DYNAMICS_GRADIENT_TABLE.attributes
>;
/**
 * An `<ornamentDef>` and its transformers, each kind in document order; the renderer performs
 * the last of each.
 */
export type OrnamentDefRecord = ElementRecord<
  'ornamentDef',
  typeof ORNAMENT_DEF_TABLE.attributes
> & {
  readonly temporalSpreads: readonly TemporalSpreadRecord[];
  readonly dynamicsGradients: readonly DynamicsGradientRecord[];
};

/** One element child of a `<styleDef>`: a definition, or an unmodelled element. */
export type DefRecord =
  | TempoDefRecord
  | DynamicsDefRecord
  | ArticulationDefRecord
  | RubatoDefRecord
  | AccentuationPatternDefRecord
  | OrnamentDefRecord
  | UnmodelledRecord;

/** A `<styleDef>` and its element children, in document order. */
export type StyleDefRecord = ElementRecord<'styleDef', typeof STYLE_DEF_TABLE.attributes> & {
  readonly defs: readonly DefRecord[];
};

/** A style collection, such as `<tempoStyles>`, named by `localName`. */
export interface StyleCollectionRecord {
  readonly kind: 'styleCollection';
  readonly ref: NodeRef | null;
  readonly localName: string;
  readonly styleDefs: readonly StyleDefRecord[];
  /** The style collections found among its descendants, not inside one another. */
  readonly styleCollections: readonly StyleCollectionRecord[];
}

/** A map, such as `<tempoMap>`, named by `localName`, and its element children. */
export interface MapRecord {
  readonly kind: 'map';
  readonly ref: NodeRef | null;
  readonly localName: string;
  /** Its element children but the maps among them. */
  readonly entries: readonly InstructionRecord[];
  /** The maps found among its descendants, not inside one another. */
  readonly maps: readonly MapRecord[];
}

/**
 * A `<header>`: the style collections found among its descendants, not inside one another, in
 * document order.
 */
export interface HeaderRecord {
  readonly kind: 'header';
  readonly ref: NodeRef | null;
  readonly styleCollections: readonly StyleCollectionRecord[];
}

/** A `<dated>`: the maps found among its descendants, not inside one another, in document order. */
export interface DatedRecord {
  readonly kind: 'dated';
  readonly ref: NodeRef | null;
  readonly maps: readonly MapRecord[];
}

/** What a global or a part environment holds: its first `<header>` and its first `<dated>`. */
export interface EnvironmentRecord {
  readonly header: HeaderRecord | null;
  readonly dated: DatedRecord | null;
}

/** A `<global>`. */
export interface GlobalRecord extends EnvironmentRecord {
  readonly kind: 'global';
  readonly ref: NodeRef | null;
}

/** A `<part>`. */
export type PartRecord = ElementRecord<'part', typeof PART_TABLE.attributes> & EnvironmentRecord;

/** A `<performance>`: its first `<global>` and its parts. */
export type PerformanceRecord = ElementRecord<
  'performance',
  typeof PERFORMANCE_TABLE.attributes
> & {
  readonly global: GlobalRecord | null;
  readonly parts: readonly PartRecord[];
};

/**
 * An `<author>` of the metadata. Its `name` is the element's text before its first element child,
 * the empty string where there is none, as meico's `Author` reads it.
 */
export type AuthorRecord = ElementRecord<'author', typeof AUTHOR_TABLE.attributes> & {
  readonly name: string;
};

/**
 * A `<comment>` of the metadata. Its `text` is the element's text before its first element child,
 * the empty string where there is none, as meico's `Comment` reads it.
 */
export type CommentRecord = ElementRecord<'comment', typeof COMMENT_TABLE.attributes> & {
  readonly text: string;
};

/** A `<resource>`: a document the performance relates to, such as the MEI it was made from. */
export type ResourceRecord = ElementRecord<'resource', typeof RESOURCE_TABLE.attributes>;

/** A `<relatedResources>` and its resources, in document order. */
export interface RelatedResourcesRecord {
  readonly kind: 'relatedResources';
  readonly ref: NodeRef | null;
  readonly resources: readonly ResourceRecord[];
}

/** One element child of `<metadata>` the record models. */
export type MetadataChildRecord = AuthorRecord | CommentRecord | RelatedResourcesRecord;

/**
 * A `<metadata>`: its authors, comments and lists of related resources, in document order. Every
 * other element child stays in the layout, in its place.
 */
export interface MetadataRecord {
  readonly kind: 'metadata';
  readonly ref: NodeRef | null;
  readonly children: readonly MetadataChildRecord[];
}

/**
 * A document: its root element's name, its first `<metadata>` child, and its performances in
 * document order.
 */
export interface MpmRecord {
  readonly kind: 'mpm';
  readonly ref: NodeRef | null;
  /** The root element's local name, `mpm` in an MPM document. */
  readonly localName: string;
  readonly metadata: MetadataRecord | null;
  readonly performances: readonly PerformanceRecord[];
}

/** Every kind of record node, the document's own included. */
export type RecordNode =
  | MpmRecord
  | MetadataRecord
  | MetadataChildRecord
  | ResourceRecord
  | PerformanceRecord
  | GlobalRecord
  | PartRecord
  | HeaderRecord
  | DatedRecord
  | StyleCollectionRecord
  | StyleDefRecord
  | DefRecord
  | AccentuationRecord
  | TemporalSpreadRecord
  | DynamicsGradientRecord
  | MapRecord
  | InstructionRecord
  | PoolNoteRecord
  | MeasurementRecord;
