/**
 * The ornament readings of record nodes: what the renderer performs for an `<ornament>`, its
 * pool and its definition's transformers, read from the fields the record holds for them. They
 * are the one statement of these rules: the renderer, the comparison and the expression
 * transform read through them, and the ornament classes read their element as a record.
 */
import {
  discard,
  elementAt,
  err,
  filterMap,
  isNonEmpty,
  last,
  mapOk,
  ok,
  traverse,
  type Report,
  type Result,
} from '../../prelude/index.js';
import {
  clampV3FrameLength,
  DEFAULT_V3_FRAME_LENGTH,
  DEFAULT_V3_FRAME_OFFSET,
  FRAME_LENGTH_ATTRIBUTE,
  FRAME_OFFSET_ATTRIBUTE,
  FRAME_START_ATTRIBUTE,
  malformedV3Bound,
  NoteOffShift,
  parseOrnamentAlignment,
  DEFAULT_ORNAMENT_ALIGNMENT,
  V2_ABSENT_BOUND,
  V3_UNIT_SUFFIX,
  type Frame,
  type FrameBound,
  type FrameFormat,
  type FrameRefusal,
  type OrnamentAlignment,
  type PerformedFrame,
} from '../read/frame.js';
import {
  ABSENT_ORNAMENT_SCALE,
  hasV3NoteOrderGrammar,
  type GradientEndpoints,
} from '../read/ornament.js';
import { parseOrnamentRepetitions, type OrnamentPitchSpec } from '../read/ornamentPool.js';
import { newAttribute } from '../../xml/attributes.js';
import { numberIn } from '../../supplementary/number.js';
import {
  domainOfSuffix,
  type TemporalDomain,
  type TemporalText,
  type TemporalValue,
} from '../read/temporalValue.js';
import type {
  DynamicsGradientRecord,
  OrnamentDefRecord,
  OrnamentRecord,
  PoolNoteRecord,
  TemporalSpreadRecord,
} from './document.js';
import { isMalformed, writtenText, type Field } from '../../fields/fields.js';
import { readable } from '../../fields/read.js';
import { ORNAMENT_TABLE, POOL_NOTE_TABLE, TEMPORAL_SPREAD_TABLE } from './tables.js';
import { elementTextOf } from './xml.js';

/**
 * The transformer of a kind an `<ornamentDef>` performs: the last of them, or null where it has
 * none, as meico's def keeps the last one it parses. O(1).
 */
export function performedSpreadOf(def: OrnamentDefRecord): TemporalSpreadRecord | null {
  return isNonEmpty(def.temporalSpreads) ? last(def.temporalSpreads) : null;
}

/** {@link performedSpreadOf}, for the `<dynamicsGradient>`. O(1). */
export function performedGradientOf(def: OrnamentDefRecord): DynamicsGradientRecord | null {
  return isNonEmpty(def.dynamicsGradients) ? last(def.dynamicsGradients) : null;
}

/** `@scale`, 0 where it holds no number. O(1). */
export function ornamentScaleOf(ornament: OrnamentRecord): number {
  return readable(ornament.scale) ?? ABSENT_ORNAMENT_SCALE;
}

/**
 * `@transition.from` and `@transition.to`; an absent `from` is 0 and an absent `to` is `from`.
 * O(1).
 */
export function gradientEndpointsOf(gradient: DynamicsGradientRecord): GradientEndpoints {
  const from = readable(gradient.transitionFrom) ?? 0.0;
  return { from, to: readable(gradient.transitionTo) ?? from };
}

/** `@intensity`, 1 where it holds no number. O(1). */
export function spreadIntensityOf(spread: TemporalSpreadRecord): number {
  return readable(spread.intensity) ?? 1.0;
}

/**
 * `@note.order` as text: the text read, or the text a list is written as; null where absent or
 * where a list writes no attribute. O(list).
 */
export function noteOrderTextOf(ornament: OrnamentRecord): string | null {
  const order = ornament.noteOrder;
  if (order === null || typeof order === 'string') return order;
  return ORNAMENT_TABLE.attributes.noteOrder.codec.encode(order) ?? null;
}

/** The repeat count of an `<ornament>` without `@repetitions`: its schema default. */
const ABSENT_REPETITIONS = 0;

/**
 * `@repetitions` as the renderer reads it: {@link ABSENT_REPETITIONS} where absent, and 0, reported
 * to `report`, for a count below -1 or a text that is no number (`parseOrnamentRepetitions`).
 * O(text).
 */
export function repetitionsOf(ornament: OrnamentRecord, report: Report = discard): number {
  const field = ornament.repetitions;
  if (field === null) return ABSENT_REPETITIONS;
  if (isMalformed(field)) return parseOrnamentRepetitions(field.malformed, report);
  // The report quotes the number's own spelling.
  return field < -1 ? parseOrnamentRepetitions(String(field), report) : field;
}

/** One note of an ornament's pool as the renderer reads it: its id and its pitch. */
export interface OrnamentPoolNote {
  readonly id: string;
  readonly pitchSpec: OrnamentPitchSpec;
}

/**
 * A pool note's pitch attributes, in the order the first one present wins: the schematron allows
 * at most one, and where a document states more, the most explicit is read, in `note.xml`'s own
 * ranking ("most explicit", "more general", "context-sensitive").
 */
const PITCH_FIELDS = [
  ['midi', 'midiPitch', 'midi.pitch'],
  ['chromatic', 'intervalChromatic', 'interval.chromatic'],
  ['diatonic', 'intervalDiatonic', 'interval.diatonic'],
] as const;

/**
 * The pitch of a pool note that states none, which the schematron allows: the attribute default
 * `interval.chromatic` = 0, its principal's pitch.
 */
const DEFAULT_PITCH_SPEC: OrnamentPitchSpec = { kind: 'chromatic', value: 0.0 };

/**
 * `note` as the renderer reads it into an ornament's pool: null, reported,
 * where it has no `xml:id` or where the first of `@midi.pitch`, `@interval.chromatic` and
 * `@interval.diatonic` it carries is no number; a note stating
 * more than one is reported and read by the first. O(text).
 */
function poolNoteOf(note: PoolNoteRecord, report: Report = discard): OrnamentPoolNote | null {
  if (note.id === null) {
    report(
      `ornament pool note ${elementTextOf(note)} has no xml:id and cannot be referenced from note.order; the note is skipped.`,
    );
    return null;
  }
  const present = PITCH_FIELDS.filter(([, key]) => note[key] !== null);
  if (present.length > 1)
    report(
      `ornament pool note ${elementTextOf(note)} sets more than one of midi.pitch, interval.chromatic and interval.diatonic; only ${elementAt(present, 0, 'pitch attribute')[2]} is used.`,
    );
  if (!isNonEmpty(present)) return { id: note.id, pitchSpec: DEFAULT_PITCH_SPEC };
  const [kind, key, name] = present[0];
  const field = note[key];
  const value = readable(field);
  if (value === null) {
    report(
      `attribute ${newAttribute(name, writtenText(POOL_NOTE_TABLE.attributes[key].codec, field) ?? '').toXML()} of an ornament pool note is no number; the note is skipped.`,
    );
    return null;
  }
  return { id: note.id, pitchSpec: { kind, value } };
}

/** The pool of `ornament`: every note of it {@link poolNoteOf} reads, in order. O(notes). */
export function poolOf(
  ornament: OrnamentRecord,
  report: Report = discard,
): readonly OrnamentPoolNote[] {
  return filterMap(ornament.notes, (note) => poolNoteOf(note, report));
}

/** True where `note` joins the pool the renderer reads ({@link poolNoteOf}). O(text). */
function isUsablePoolNote(note: PoolNoteRecord): boolean {
  return poolNoteOf(note) !== null;
}

/**
 * True where the renderer generates notes for `ornament` rather than spreading notes the score
 * has: it holds a usable pool note, or carries `@repetitions` at any value, or a `@note.order` in
 * the v3 grammar. A `@noteid` alone generates nothing: an arpeggio may name its principal.
 * O(pool + text).
 */
export function generatesNotesOf(ornament: OrnamentRecord): boolean {
  if (ornament.notes.some(isUsablePoolNote)) return true;
  if (ornament.repetitions !== null) return true;
  const text = noteOrderTextOf(ornament);
  return text !== null && hasV3NoteOrderGrammar(text);
}

/** True where a bound's text ends in a v3 unit, whether or not the rest parses. O(text). */
function hasV3Unit(field: Field<TemporalText>): boolean {
  if (field === null) return false;
  return isMalformed(field) ? V3_UNIT_SUFFIX.test(field.malformed) : field.suffix !== '';
}

/**
 * The generation a `<temporalSpread>` is written in. O(text).
 *
 * MPM documents carry no version marker at all (same namespace, no `@version`), so the
 * generation is inferred from two structural markers, both v3-only by construction: the
 * attribute `frame.offset` (v3 renamed `frame.start` to it and deleted the old name outright,
 * spec commit `71c1980`), and a unit suffix on any frame value (v2 values are bare doubles).
 *
 * - Detection is per element, not per document. A performance may hold a v2 and a v3 spread
 *   side by side, and each keeps its own reading.
 * - Any marker makes the whole element v3, including the mixed spelling
 *   `frame.start="-22.0" frameLength="44%"`. The `frame.start` value is then read through the
 *   alias.
 * - `alignment` is v3-only but not a marker: it is not a frame value, its home is `ornamentDef`,
 *   and a `<temporalSpread>` carrying nothing but a reference-implementation-style `alignment` is
 *   otherwise pure v2 and must keep reading as v2.
 */
function frameFormatOf(spread: TemporalSpreadRecord): FrameFormat {
  if (spread.frameOffset !== null) return 'v3';
  return hasV3Unit(spread.frameStart) || hasV3Unit(spread.frameLength) ? 'v3' : 'v2';
}

/**
 * The domain `@time.unit` names for an unsuffixed v3 value.
 *
 * v3 removed `time.unit` from every element, but both frame attributes' own descriptions still
 * point at it and the format's own sample corpus still writes it, so it is honoured when present,
 * and ticks is the fallback of the fallback (`att.time.unit.xml:19`). Wider than a v2 frame's
 * domain, which has no `relative`: `time.unit="relative"` on a v2 spread is ticks.
 */
function legacyDomainOf(spread: TemporalSpreadRecord): TemporalDomain {
  switch (spread.timeUnit) {
    case 'milliseconds':
      return 'milliseconds';
    case 'relative':
      return 'relative';
    // Absent, and anything unrecognised, mean ticks.
    case null:
    default:
      return 'ticks';
  }
}

/**
 * A v3 bound as performed: null, reported to `report`, where its text is no v3 temporal value
 * or overflows, which the renderer ignores, so that its default applies: one broken frame value
 * must not cost the whole `ornamentDef`. A schema-valid 309-digit integer overflows to Infinity,
 * which no frame can use, so it takes the same route as a syntax error. O(text).
 */
function performedV3Bound(
  spread: TemporalSpreadRecord,
  attribute: string,
  field: Field<TemporalText>,
  report: Report,
): TemporalValue | null {
  if (field === null) return null;
  const quoted = (): string =>
    newAttribute(
      attribute,
      writtenText(TEMPORAL_SPREAD_TABLE.attributes.frameLength.codec, field) ?? '',
    ).toXML();
  if (isMalformed(field)) {
    report(
      `attribute ${quoted()} of a temporalSpread element is no MPM v3 temporal value; the attribute is ignored.`,
    );
    return null;
  }
  if (!Number.isFinite(field.value)) {
    report(
      `attribute ${quoted()} of a temporalSpread element is out of range; the attribute is ignored.`,
    );
    return null;
  }
  return { value: field.value, domain: v3DomainOf(spread, field.suffix) };
}

/**
 * The domain of a v3 bound written with `suffix`: its own suffix, else the legacy `@time.unit` of
 * its element, else ticks (PARITY.md §6.2 D3).
 */
function v3DomainOf(spread: TemporalSpreadRecord, suffix: TemporalText['suffix']): TemporalDomain {
  return suffix === '' ? legacyDomainOf(spread) : domainOfSuffix(suffix);
}

/**
 * The number a v2 transformer states, null where it states none: of a frame's bound every text
 * that is a number, an exponent or space around it included, which the v3 temporal grammar of its
 * field does not read. O(text).
 */
function v2Number(field: Field<number | TemporalText>): number | null {
  if (field === null) return null;
  if (isMalformed(field)) return numberIn(field.malformed);
  const value = typeof field === 'number' ? field : field.value;
  return Number.isFinite(value) ? value : null;
}

/**
 * The frame the renderer performs for `spread`: the v2 reading with its absent bounds at 0 and its
 * length clamped at 0, or the v3 reading with every unusable bound at its default and a negative
 * length clamped, each such repair reported to `report`, in the order an unusable offset, an
 * unusable length, a clamped length. `@frame.offset` carries the v3 offset, and `@frame.start` is
 * the legacy alias read where it is absent. O(text).
 */
export function performedFrameOf(
  spread: TemporalSpreadRecord,
  report: Report = discard,
): PerformedFrame {
  if (frameFormatOf(spread) === 'v2') {
    const length = v2Number(spread.frameLength);
    return {
      format: 'v2',
      start: v2Number(spread.frameStart) ?? V2_ABSENT_BOUND,
      length: length === null ? V2_ABSENT_BOUND : Math.max(0.0, length),
      domain: spread.timeUnit === 'milliseconds' ? 'milliseconds' : 'ticks',
    };
  }
  const offset =
    spread.frameOffset === null
      ? performedV3Bound(spread, FRAME_START_ATTRIBUTE, spread.frameStart, report)
      : performedV3Bound(spread, FRAME_OFFSET_ATTRIBUTE, spread.frameOffset, report);
  const length = performedV3Bound(spread, FRAME_LENGTH_ATTRIBUTE, spread.frameLength, report);
  return {
    format: 'v3',
    offset: offset ?? DEFAULT_V3_FRAME_OFFSET,
    length: length === null ? DEFAULT_V3_FRAME_LENGTH : clampV3FrameLength(length, report),
  };
}

/** `@noteoff.shift`: `true` and `monophonic` as named, anything else, absence included, false. */
function noteOffShiftOf(spread: TemporalSpreadRecord): NoteOffShift {
  switch (spread.noteoffShift) {
    case 'true':
      return NoteOffShift.True;
    case 'monophonic':
      return NoteOffShift.Monophonic;
    case null:
    default:
      return NoteOffShift.False;
  }
}

/**
 * An `@alignment` of an element named `owner`: the alignment it names, or null where absent or
 * where it names none, which is reported to `report`. O(text).
 */
function alignmentOf(
  field: string | null,
  owner: string,
  report: Report,
): OrnamentAlignment | null {
  if (field === null) return null;
  const alignment = parseOrnamentAlignment(field);
  if (alignment === null)
    report(
      `attribute ${newAttribute('alignment', field).toXML()} of ${owner} element is no legal alignment ("at start" or "at end"); the attribute is ignored.`,
    );
  return alignment;
}

/**
 * `spread`'s `@alignment`, which the reference implementation reads from the spread rather than
 * from its `<ornamentDef>`: the alignment it names, or null where absent or where it names none,
 * which is reported to `report`. O(text).
 */
function spreadAlignmentOf(
  spread: TemporalSpreadRecord,
  report: Report = discard,
): OrnamentAlignment | null {
  return alignmentOf(spread.alignment, 'a temporalSpread', report);
}

/** A numeric attribute of a transformer, by its name in the document. */
interface TransformerNumber {
  readonly name: string;
  readonly field: Field<number | TemporalText>;
}

/**
 * The numbers of `def`'s transformers that meico's `OrnamentDef` parses: each v2 frame's bounds,
 * each spread's `@intensity` and each gradient's endpoints. O(transformers).
 */
// [knowledge] The bounds of a v3 frame are not among them: one that is no v3 temporal value
// takes its default ({@link performedFrameOf}) and leaves the definition standing.
function numbersOf(def: OrnamentDefRecord): readonly TransformerNumber[] {
  return [
    ...def.temporalSpreads.flatMap((spread) => [
      ...(frameFormatOf(spread) === 'v2'
        ? [
            { name: `temporalSpread/@${FRAME_START_ATTRIBUTE}`, field: spread.frameStart },
            { name: `temporalSpread/@${FRAME_LENGTH_ATTRIBUTE}`, field: spread.frameLength },
          ]
        : []),
      { name: 'temporalSpread/@intensity', field: spread.intensity },
    ]),
    ...def.dynamicsGradients.flatMap((gradient) => [
      { name: 'dynamicsGradient/@transition.from', field: gradient.transitionFrom },
      { name: 'dynamicsGradient/@transition.to', field: gradient.transitionTo },
    ]),
  ];
}

/**
 * Whether the renderer performs `def`: every number of its transformers ({@link numbersOf}) is
 * one, those of a transformer a later one replaces included. A definition refused is reported.
 * O(transformers).
 */
export function isReadableOrnamentDef(def: OrnamentDefRecord, report: Report = discard): boolean {
  const refused = filterMap(numbersOf(def), ({ name, field }) =>
    field !== null && v2Number(field) === null
      ? `Cannot parse ${name}: "${isMalformed(field) ? field.malformed : 'Infinity'}" is not a number.`
      : null,
  );
  if (!isNonEmpty(refused)) return true;
  report(refused[0]);
  return false;
}

/** The spread an ornament definition performs: its frame, how it shapes it and its note-offs. */
export interface OrnamentSpread {
  readonly frame: PerformedFrame;
  readonly intensity: number;
  readonly noteOffShift: NoteOffShift;
}

/**
 * An `<ornamentDef>` as the renderer performs it: the spread and the dynamics gradient it
 * applies, each the last of its kind or null, where its frame is anchored, and the generation
 * it is written in, v3 where a v3 frame or an `@alignment` says so.
 */
export interface OrnamentDefinition {
  readonly name: string;
  readonly spread: OrnamentSpread | null;
  readonly gradient: GradientEndpoints | null;
  readonly alignment: OrnamentAlignment;
  readonly sourceFormat: FrameFormat;
}

/**
 * `def` as the renderer performs it, or null, reported, where it has no `@name`, which nothing
 * could name it by, or a broken number ({@link isReadableOrnamentDef}). Every `<temporalSpread>` it
 * holds is read and reports its repairs, in document order, though only the last is performed; a
 * legal `@alignment` of the performed spread anchors the frame unless the def's own names one.
 * O(transformers × text).
 */
export function ornamentDefinitionOf(
  def: OrnamentDefRecord,
  report: Report = discard,
): OrnamentDefinition | null {
  if (def.name === null) {
    report('Cannot generate OrnamentDef object. Missing name attribute.');
    return null;
  }
  if (!isReadableOrnamentDef(def, report)) return null;
  const spreads = def.temporalSpreads.map((spread) => ({
    spread: {
      frame: performedFrameOf(spread, report),
      intensity: spreadIntensityOf(spread),
      noteOffShift: noteOffShiftOf(spread),
    },
    alignment: spreadAlignmentOf(spread, report),
    format: frameFormatOf(spread),
  }));
  const performed = isNonEmpty(spreads) ? last(spreads) : null;
  const gradient = performedGradientOf(def);
  const ownAlignment = alignmentOf(def.alignment, 'an ornamentDef', report);
  const v3 =
    def.alignment !== null ||
    (performed !== null && (performed.alignment !== null || performed.format === 'v3'));
  return {
    name: def.name,
    spread: performed?.spread ?? null,
    gradient: gradient === null ? null : gradientEndpointsOf(gradient),
    alignment: ownAlignment ?? performed?.alignment ?? DEFAULT_ORNAMENT_ALIGNMENT,
    sourceFormat: v3 ? 'v3' : 'v2',
  };
}

/**
 * `spread`'s frame as written ({@link Frame}): each bound it carries, offset first, a v2 bound as
 * the number it is in the element's one domain, a v3 bound with its suffix and the domain the
 * suffix, else the legacy `@time.unit`, names. Refuses a v3 value outside the v3 grammar, naming
 * the first such attribute. O(text).
 */
export function frameOf(spread: TemporalSpreadRecord): Result<Frame, FrameRefusal> {
  if (frameFormatOf(spread) === 'v2') {
    const domain = spread.timeUnit === 'milliseconds' ? 'milliseconds' : 'ticks';
    return ok({
      format: 'v2',
      bounds: filterMap(
        [
          [FRAME_START_ATTRIBUTE, v2Number(spread.frameStart)],
          [FRAME_LENGTH_ATTRIBUTE, v2Number(spread.frameLength)],
        ] as const,
        ([attribute, value]) =>
          value === null ? null : { attribute, value, suffix: '' as const, domain },
      ),
    });
  }
  const present = filterMap(
    [
      spread.frameOffset === null
        ? ([FRAME_START_ATTRIBUTE, spread.frameStart] as const)
        : ([FRAME_OFFSET_ATTRIBUTE, spread.frameOffset] as const),
      [FRAME_LENGTH_ATTRIBUTE, spread.frameLength] as const,
    ],
    ([attribute, field]) => (field === null ? null : { attribute, field }),
  );
  const bounds = traverse(present, ({ attribute, field }): Result<FrameBound, FrameRefusal> =>
    isMalformed(field)
      ? err(malformedV3Bound(attribute, field.malformed))
      : ok({
          attribute,
          value: field.value,
          suffix: field.suffix,
          domain: v3DomainOf(spread, field.suffix),
        }),
  );
  return mapOk(bounds, (values) => ({ format: 'v3' as const, bounds: values }));
}
