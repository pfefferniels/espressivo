/**
 * The attribute tables of every MPM element the record models (RULE C3): each attribute named
 * once, with its codec and its write order.
 *
 * The instruction tables are the ones the map classes write and patch with: a map class types
 * its kind's table against its `Add<X>Options` (`InstructionCodec`), so a row without a field or
 * a field without a row does not compile there. The tables of the elements no map writes
 * (definitions, style switches, structure) are read and patched by the record adapter only, and
 * name their attributes in the order meico's own writers emit them.
 *
 * Every table is a `const` object: its `localName` is a literal, which the record uses as the
 * kind of the element it reads, and each row's `required` is a literal, which an
 * `AttributeTable` needs.
 */
import {
  BOOLEAN_CODEC,
  NUMBER_CODEC,
  NUMBER_OR_STRING_CODEC,
  STRING_CODEC,
  TRUE_OR_ABSENT_CODEC,
  absentAt,
  type AttributeCodec,
} from '../../xml/attributeTable.js';
import { discard, identity, type Report } from '../../prelude/index.js';
import type { Normalized } from '../../units.js';
import { parseTemporalText, type TemporalText } from '../read/temporalValue.js';

/** A `date` row: the tick an instruction is keyed by, always written. */
const DATE = { name: 'date', codec: NUMBER_CODEC, required: true } as const;

/** An `xml:id` row, written in the XML namespace where present. */
const ID = { name: 'xml:id', codec: STRING_CODEC, required: false } as const;

/** A `name` row: the name a definition, a style or a performance is found by. */
const NAME = { name: 'name', codec: STRING_CODEC, required: false } as const;

/** The `<tempo>` element, in the order `TempoMap.addTempo` writes it. */
export const TEMPO_TABLE = {
  localName: 'tempo',
  attributes: {
    date: DATE,
    bpm: { name: 'bpm', codec: NUMBER_OR_STRING_CODEC, required: true },
    transitionTo: { name: 'transition.to', codec: NUMBER_OR_STRING_CODEC, required: false },
    meanTempoAt: { name: 'meanTempoAt', codec: NUMBER_CODEC, required: false },
    beatLength: { name: 'beatLength', codec: NUMBER_CODEC, required: true },
    id: ID,
  },
} as const;

/**
 * Curvature is a fraction of the segment's own extent, so only `[0, 1]` denotes anything; a
 * value outside it is corrected and reported rather than let through into the Bézier's control
 * points. Both clamps run wherever a curve parameter enters or leaves a dynamics map —
 * `DynamicsMap.getDynamicsDataOf` on the way in, {@link DYNAMICS_TABLE}'s codecs on the way out
 * — so an out-of-range value can neither be written to a document nor read back out of one.
 */
export function clampCurvature(curvature: number, report: Report): number {
  if (curvature < 0.0) {
    report(`Invalid curvature value: ${String(curvature)} < 0.0. Setting it to 0.0.`);
    return 0.0;
  }
  if (curvature > 1.0) {
    report(`Invalid curvature value: ${String(curvature)} > 1.0. Setting it to 1.0.`);
    return 1.0;
  }
  return curvature;
}

/** Protraction skews the curve towards one end; `[-1, 1]`. See {@link clampCurvature}. */
export function clampProtraction(protraction: number, report: Report): number {
  if (protraction < -1.0) {
    report(`Invalid protraction value: ${String(protraction)} < -1.0. Setting it to -1.0.`);
    return -1.0;
  }
  if (protraction > 1.0) {
    report(`Invalid protraction value: ${String(protraction)} > 1.0. Setting it to 1.0.`);
    return 1.0;
  }
  return protraction;
}

/**
 * The `<dynamics>` element, in the order `DynamicsMap.addDynamics` writes it. The curve
 * parameters are clamped when written and read back as written, so a document saying
 * `curvature="2"` reads as 2 until a reader clamps it.
 */
export const DYNAMICS_TABLE = {
  localName: 'dynamics',
  attributes: {
    date: DATE,
    volume: { name: 'volume', codec: NUMBER_OR_STRING_CODEC, required: true },
    transitionTo: { name: 'transition.to', codec: NUMBER_OR_STRING_CODEC, required: false },
    curvature: {
      name: 'curvature',
      codec: { ...NUMBER_CODEC, encode: (value: number) => String(clampCurvature(value, discard)) },
      required: false,
    },
    protraction: {
      name: 'protraction',
      codec: {
        ...NUMBER_CODEC,
        encode: (value: number) => String(clampProtraction(value, discard)),
      },
      required: false,
    },
    subNoteDynamics: { name: 'subNoteDynamics', codec: TRUE_OR_ABSENT_CODEC, required: false },
    id: ID,
  },
} as const;

/**
 * The modifiers an `<articulation>` and an `<articulationDef>` share, in the order
 * `ArticulationMap.addArticulation` writes them.
 */
const ARTICULATION_MODIFIERS = {
  absoluteDuration: { name: 'absoluteDuration', codec: NUMBER_CODEC, required: false },
  absoluteDurationChange: { name: 'absoluteDurationChange', codec: NUMBER_CODEC, required: false },
  relativeDuration: { name: 'relativeDuration', codec: NUMBER_CODEC, required: false },
  absoluteDurationMs: { name: 'absoluteDurationMs', codec: NUMBER_CODEC, required: false },
  absoluteDurationChangeMs: {
    name: 'absoluteDurationChangeMs',
    codec: NUMBER_CODEC,
    required: false,
  },
  absoluteDelay: { name: 'absoluteDelay', codec: NUMBER_CODEC, required: false },
  absoluteDelayMs: { name: 'absoluteDelayMs', codec: NUMBER_CODEC, required: false },
  absoluteVelocity: { name: 'absoluteVelocity', codec: NUMBER_CODEC, required: false },
  absoluteVelocityChange: { name: 'absoluteVelocityChange', codec: NUMBER_CODEC, required: false },
  relativeVelocity: { name: 'relativeVelocity', codec: NUMBER_CODEC, required: false },
  detuneCents: { name: 'detuneCents', codec: NUMBER_CODEC, required: false },
  detuneHz: { name: 'detuneHz', codec: NUMBER_CODEC, required: false },
} as const;

/** The `<articulation>` element, in the order `ArticulationMap.addArticulation` writes it. */
export const ARTICULATION_TABLE = {
  localName: 'articulation',
  attributes: {
    date: DATE,
    nameRef: { name: 'name.ref', codec: STRING_CODEC, required: true },
    noteid: { name: 'noteid', codec: STRING_CODEC, required: false },
    ...ARTICULATION_MODIFIERS,
    id: ID,
  },
} as const;

/** The `<rubato>` element, in the order `RubatoMap.addRubato` writes it. */
export const RUBATO_TABLE = {
  localName: 'rubato',
  attributes: {
    date: DATE,
    nameRef: { name: 'name.ref', codec: STRING_CODEC, required: false },
    frameLength: { name: 'frameLength', codec: NUMBER_CODEC, required: false },
    intensity: { name: 'intensity', codec: NUMBER_CODEC, required: false },
    lateStart: { name: 'lateStart', codec: NUMBER_CODEC, required: false },
    earlyEnd: { name: 'earlyEnd', codec: NUMBER_CODEC, required: false },
    loop: { name: 'loop', codec: BOOLEAN_CODEC, required: false, writeDefault: false },
    id: ID,
  },
} as const;

/** The `<asynchrony>` element, in the order `AsynchronyMap.addAsynchrony` writes it. */
export const ASYNCHRONY_TABLE = {
  localName: 'asynchrony',
  attributes: {
    date: DATE,
    millisecondsOffset: { name: 'milliseconds.offset', codec: NUMBER_CODEC, required: true },
    id: ID,
  },
} as const;

/**
 * The `<accentuationPattern>` element, in the order
 * `MetricalAccentuationMap.addAccentuationPattern` writes it.
 */
export const ACCENTUATION_PATTERN_TABLE = {
  localName: 'accentuationPattern',
  attributes: {
    date: DATE,
    accentuationPatternDefName: { name: 'name.ref', codec: STRING_CODEC, required: true },
    scale: { name: 'scale', codec: NUMBER_CODEC, required: true },
    loop: { name: 'loop', codec: BOOLEAN_CODEC, required: false },
    stickToMeasures: { name: 'stickToMeasures', codec: BOOLEAN_CODEC, required: false },
    id: ID,
  },
} as const;

/** `@controller`'s default: the MIDI controller a movement drives when it names none. */
export const DEFAULT_CONTROLLER = 'sustain';

/**
 * A {@link Normalized} number, for the two attributes RULE U3(b) brands.
 *
 * The codec is where the cast belongs: a raw number becomes a branded one by an `as` at a parse
 * boundary, RULE U2 having ruled out an `asNormalized(n)` converter.
 */
const NORMALIZED_CODEC: AttributeCodec<Normalized> = {
  ...NUMBER_CODEC,
  decode: (text) => parseFloat(text) as Normalized,
};

/**
 * The `<movement>` element, in the order `MovementMap.addMovement` writes it; `controller` goes
 * after `protraction` and before `xml:id` (MovementMap.java:120-121).
 */
export const MOVEMENT_TABLE = {
  localName: 'movement',
  attributes: {
    date: DATE,
    position: { name: 'position', codec: NORMALIZED_CODEC, required: false },
    transitionTo: { name: 'transition.to', codec: NORMALIZED_CODEC, required: false },
    curvature: { name: 'curvature', codec: NUMBER_CODEC, required: false },
    protraction: { name: 'protraction', codec: NUMBER_CODEC, required: false },
    controller: {
      name: 'controller',
      codec: STRING_CODEC,
      required: false,
      writeDefault: DEFAULT_CONTROLLER,
    },
    id: ID,
  },
} as const;

/**
 * The `scale` default (`ornament.xml:36-44`). It is `0.0`, not `1.0`: an `<ornament>` without
 * a `scale` is specified to produce no dynamics effect at all, which reads as a bug and is
 * not one — the MEI importer writes `scale="0.0"` explicitly for exactly this reason.
 */
export const DEFAULT_ORNAMENT_SCALE = 0.0;

/**
 * Build a `note.order` attribute value from a list of ids — the v2 spelling, `#`-prefixed and
 * space-separated, or one of the two pitch keywords, which win outright and end the list.
 *
 * FROZEN, and shared by the v2 and v3 writers so they cannot drift apart. The
 * `.replace('#', '')` strips only the FIRST `#`, a deviation from Java's
 * `String.replace(char,char)`; the `.trim()` on each id and on the result are both
 * load-bearing for the leading space the loop produces. O(ids).
 */
function noteOrderAttributeValue(noteOrder: readonly string[]): string {
  let noteIdsString = '';
  for (const nid of noteOrder) {
    if (nid === 'ascending pitch' || nid === 'descending pitch') {
      noteIdsString = nid;
      break;
    } else noteIdsString += ` #${nid.trim().replace('#', '')}`;
  }
  return noteIdsString.trim();
}

/**
 * `note.order` in either spelling `AddOrnamentOptions` accepts: a string verbatim, an array as
 * {@link noteOrderAttributeValue} spells it, and an empty one of either as no attribute.
 *
 * It reads back as the text, never as the v2 list: the flat list cannot carry the v3 grammar
 * (see `Ornament.noteOrderText`), and the text an array is written as is its own fixed point
 * under verbatim writing, so both spellings round-trip through it.
 */
const NOTE_ORDER_CODEC: AttributeCodec<string | readonly string[]> = {
  encode: (order) => {
    const text = typeof order === 'string' ? order : noteOrderAttributeValue(order);
    return text === '' ? undefined : text;
  },
  decode: identity,
};

/** A reference or an id, where an empty one is written as no attribute. */
const NON_EMPTY_STRING_CODEC = absentAt('', STRING_CODEC);

/**
 * The `<ornament>` element as `OrnamentationMap.addOrnamentV3` writes it. `scale` is always
 * written and an absent one reads as the spec default; `noteid`, `note.order`, `repetitions` and
 * `xml:id` are omitted at their empty values.
 */
export const ORNAMENT_TABLE = {
  localName: 'ornament',
  attributes: {
    date: DATE,
    nameRef: { name: 'name.ref', codec: STRING_CODEC, required: true },
    noteid: { name: 'noteid', codec: NON_EMPTY_STRING_CODEC, required: false },
    scale: {
      name: 'scale',
      codec: NUMBER_CODEC,
      required: false,
      writeDefault: DEFAULT_ORNAMENT_SCALE,
      readDefault: DEFAULT_ORNAMENT_SCALE,
    },
    noteOrder: { name: 'note.order', codec: NOTE_ORDER_CODEC, required: false },
    repetitions: { name: 'repetitions', codec: absentAt(0, NUMBER_CODEC), required: false },
    id: { name: 'xml:id', codec: NON_EMPTY_STRING_CODEC, required: false },
  },
} as const;

/**
 * One `<note>` of an ornament's pool, in the order `OrnamentationMap` writes it: the id first,
 * then the one pitch attribute the note states.
 */
export const POOL_NOTE_TABLE = {
  localName: 'note',
  attributes: {
    id: ID,
    midiPitch: { name: 'midi.pitch', codec: NUMBER_CODEC, required: false },
    intervalChromatic: { name: 'interval.chromatic', codec: NUMBER_CODEC, required: false },
    intervalDiatonic: { name: 'interval.diatonic', codec: NUMBER_CODEC, required: false },
  },
} as const;

/** The six `distribution.*` element local names, which are also the family discriminants. */
export const DISTRIBUTION_UNIFORM = 'distribution.uniform';
export const DISTRIBUTION_GAUSSIAN = 'distribution.gaussian';
export const DISTRIBUTION_TRIANGULAR = 'distribution.triangular';
export const DISTRIBUTION_BROWNIAN = 'distribution.correlated.brownianNoise';
export const DISTRIBUTION_COMPENSATING_TRIANGLE = 'distribution.correlated.compensatingTriangle';
export const DISTRIBUTION_LIST = 'distribution.list';

/**
 * The six families, as short names.
 *
 * These are the `kind` discriminants rather than the local names themselves so that a
 * `matchKind` table reads as prose (`brownian:` rather than
 * `'distribution.correlated.brownianNoise':`). {@link DISTRIBUTION_LOCAL_NAME} is the
 * bijection back to the wire spelling, and it is the only place the two vocabularies meet.
 */
export type DistributionKind =
  'uniform' | 'gaussian' | 'triangular' | 'brownian' | 'compensatingTriangle' | 'list';

/**
 * The element local name each family is spelled with.
 *
 * Typed as a total `Record` over {@link DistributionKind}, so a seventh family cannot be
 * added to the union without being given a name here.
 */
export const DISTRIBUTION_LOCAL_NAME: Readonly<Record<DistributionKind, string>> = {
  uniform: DISTRIBUTION_UNIFORM,
  gaussian: DISTRIBUTION_GAUSSIAN,
  triangular: DISTRIBUTION_TRIANGULAR,
  brownian: DISTRIBUTION_BROWNIAN,
  compensatingTriangle: DISTRIBUTION_COMPENSATING_TRIANGLE,
  list: DISTRIBUTION_LIST,
};

const LOWER_LIMIT = { name: 'limit.lower', codec: NUMBER_CODEC, required: true } as const;
const UPPER_LIMIT = { name: 'limit.upper', codec: NUMBER_CODEC, required: true } as const;
const LOWER_CLIP = { name: 'clip.lower', codec: NUMBER_CODEC, required: true } as const;
const UPPER_CLIP = { name: 'clip.upper', codec: NUMBER_CODEC, required: true } as const;
const TIMING_BASIS = {
  name: 'milliseconds.timingBasis',
  codec: NUMBER_CODEC,
  required: true,
} as const;
const SEED = { name: 'seed', codec: NUMBER_CODEC, required: false } as const;
const STANDARD_DEVIATION = {
  name: 'deviation.standard',
  codec: NUMBER_CODEC,
  required: true,
} as const;
const MODE = { name: 'mode', codec: NUMBER_CODEC, required: true } as const;
const MAX_STEP_WIDTH = { name: 'stepWidth.max', codec: NUMBER_CODEC, required: true } as const;

/**
 * A degree of correlation, written clamped at 0 as meico's
 * `addDistributionCompensatingTriangle` writes it, and read back as written.
 */
const CORRELATION_CODEC: AttributeCodec<number> = {
  ...NUMBER_CODEC,
  encode: (value) => NUMBER_CODEC.encode(Math.max(value, 0.0)),
};
const DEGREE_OF_CORRELATION = {
  name: 'degreeOfCorrelation',
  codec: CORRELATION_CODEC,
  required: true,
} as const;

/**
 * Each family's element: its attributes named once, shared rows by one constant, in the order
 * written, which is byte-visible and meico's (date, the family's own parameter, the limits, the
 * mode and clips, the timing basis, the seed). Total over {@link DistributionKind}.
 */
export const DISTRIBUTION_TABLES = {
  uniform: {
    localName: DISTRIBUTION_UNIFORM,
    attributes: { date: DATE, lowerLimit: LOWER_LIMIT, upperLimit: UPPER_LIMIT, seed: SEED },
  },
  gaussian: {
    localName: DISTRIBUTION_GAUSSIAN,
    attributes: {
      date: DATE,
      standardDeviation: STANDARD_DEVIATION,
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      seed: SEED,
    },
  },
  triangular: {
    localName: DISTRIBUTION_TRIANGULAR,
    attributes: {
      date: DATE,
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      mode: MODE,
      lowerClip: LOWER_CLIP,
      upperClip: UPPER_CLIP,
      seed: SEED,
    },
  },
  brownian: {
    localName: DISTRIBUTION_BROWNIAN,
    attributes: {
      date: DATE,
      maxStepWidth: MAX_STEP_WIDTH,
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      millisecondsTimingBasis: TIMING_BASIS,
      seed: SEED,
    },
  },
  compensatingTriangle: {
    localName: DISTRIBUTION_COMPENSATING_TRIANGLE,
    attributes: {
      date: DATE,
      degreeOfCorrelation: DEGREE_OF_CORRELATION,
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      lowerClip: LOWER_CLIP,
      upperClip: UPPER_CLIP,
      millisecondsTimingBasis: TIMING_BASIS,
      seed: SEED,
    },
  },
  list: {
    localName: DISTRIBUTION_LIST,
    attributes: { date: DATE, millisecondsTimingBasis: TIMING_BASIS },
  },
} as const;

/**
 * Every attribute any family has, each once, the `@milliseconds.date` a correlated family hands
 * its sequence over at, and the `xml:id` any element may carry: what the record reads from a
 * `distribution.*` element whatever its family, a family this port does not know included. A
 * reader that knows the family takes only that family's fields; the adapter writes a new element
 * with {@link DISTRIBUTION_TABLES}' table for its family, in that family's order, and its id
 * last.
 */
export const DISTRIBUTION_FIELDS = {
  date: DATE,
  standardDeviation: STANDARD_DEVIATION,
  maxStepWidth: MAX_STEP_WIDTH,
  degreeOfCorrelation: DEGREE_OF_CORRELATION,
  lowerLimit: LOWER_LIMIT,
  upperLimit: UPPER_LIMIT,
  mode: MODE,
  lowerClip: LOWER_CLIP,
  upperClip: UPPER_CLIP,
  millisecondsTimingBasis: TIMING_BASIS,
  seed: SEED,
  millisecondsDate: { name: 'milliseconds.date', codec: NUMBER_CODEC, required: false },
  id: ID,
} as const;

/** One `<measurement>` of a distribution list, as `appendMeasurements` writes it. */
export const MEASUREMENT_TABLE = {
  localName: 'measurement',
  attributes: { value: { name: 'value', codec: NUMBER_CODEC, required: true } },
} as const;

/**
 * A `<style>` switch, in the order `GenericMap.addStyleSwitch` and
 * `ArticulationMap.addArticulationStyleSwitch` write it; only the latter writes
 * `defaultArticulation`.
 */
export const STYLE_SWITCH_TABLE = {
  localName: 'style',
  attributes: {
    date: DATE,
    nameRef: { name: 'name.ref', codec: STRING_CODEC, required: false },
    defaultArticulation: { name: 'defaultArticulation', codec: STRING_CODEC, required: false },
    id: ID,
  },
} as const;

/** A `<tempoDef>`: a tempo name and the bpm it stands for. */
export const TEMPO_DEF_TABLE = {
  localName: 'tempoDef',
  attributes: { name: NAME, value: { name: 'value', codec: NUMBER_CODEC, required: false } },
} as const;

/** A `<dynamicsDef>`: a dynamics name and the volume it stands for. */
export const DYNAMICS_DEF_TABLE = {
  localName: 'dynamicsDef',
  attributes: { name: NAME, value: { name: 'value', codec: NUMBER_CODEC, required: false } },
} as const;

/** An `<articulationDef>`: an articulation name and the modifiers it stands for. */
export const ARTICULATION_DEF_TABLE = {
  localName: 'articulationDef',
  attributes: { name: NAME, ...ARTICULATION_MODIFIERS, id: ID },
} as const;

/** A `<rubatoDef>`: a rubato name and the warp it stands for. */
export const RUBATO_DEF_TABLE = {
  localName: 'rubatoDef',
  attributes: {
    name: NAME,
    frameLength: RUBATO_TABLE.attributes.frameLength,
    intensity: RUBATO_TABLE.attributes.intensity,
    lateStart: RUBATO_TABLE.attributes.lateStart,
    earlyEnd: RUBATO_TABLE.attributes.earlyEnd,
  },
} as const;

/** An `<accentuationPatternDef>`: a pattern name and its length in beats. */
export const ACCENTUATION_PATTERN_DEF_TABLE = {
  localName: 'accentuationPatternDef',
  attributes: { name: NAME, length: { name: 'length', codec: NUMBER_CODEC, required: false } },
} as const;

/** One `<accentuation>` of a pattern: the beat it falls on and its value or transition. */
export const ACCENTUATION_TABLE = {
  localName: 'accentuation',
  attributes: {
    beat: { name: 'beat', codec: NUMBER_CODEC, required: false },
    value: { name: 'value', codec: NUMBER_CODEC, required: false },
    transitionFrom: { name: 'transition.from', codec: NUMBER_CODEC, required: false },
    transitionTo: { name: 'transition.to', codec: NUMBER_CODEC, required: false },
    id: ID,
  },
} as const;

/** An `@alignment`: where an ornament's frame is anchored, `at start` or `at end` (MPM v3). */
const ALIGNMENT = { name: 'alignment', codec: STRING_CODEC, required: false } as const;

/**
 * An `<ornamentDef>`: an ornament name and the alignment it states; its transformers are its
 * children.
 */
export const ORNAMENT_DEF_TABLE = {
  localName: 'ornamentDef',
  attributes: { name: NAME, alignment: ALIGNMENT, id: ID },
} as const;

/**
 * A frame bound as written: a number and the unit bytes after it, under the MPM v3 temporal
 * grammar (`parseTemporalText`). A v2 bound is the same with no suffix. Well formed where the
 * grammar reads the text, which is `decode`'s precondition: a v2 and a v3 frame read a malformed
 * bound by different rules (`performedFrameOf`), so the codec has no reading of its own for one.
 */
const TEMPORAL_CODEC: AttributeCodec<TemporalText> = {
  encode: (temporal) => `${String(temporal.value)}${temporal.suffix}`,
  decode: (text) => {
    const temporal = parseTemporalText(text);
    if (temporal === null) throw new Error(`decode of a malformed temporal value: ${text}`);
    return temporal;
  },
  wellFormed: (text) => parseTemporalText(text) !== null,
};

/** A `<temporalSpread>`: the frame an ornament spreads its notes over, in v2 or v3 spelling. */
export const TEMPORAL_SPREAD_TABLE = {
  localName: 'temporalSpread',
  attributes: {
    frameStart: { name: 'frame.start', codec: TEMPORAL_CODEC, required: false },
    frameOffset: { name: 'frame.offset', codec: TEMPORAL_CODEC, required: false },
    frameLength: { name: 'frameLength', codec: TEMPORAL_CODEC, required: false },
    timeUnit: { name: 'time.unit', codec: STRING_CODEC, required: false },
    intensity: { name: 'intensity', codec: NUMBER_CODEC, required: false },
    noteoffShift: { name: 'noteoff.shift', codec: STRING_CODEC, required: false },
    alignment: ALIGNMENT,
    id: ID,
  },
} as const;

/** A `<dynamicsGradient>`: the dynamics an ornament's notes move from and to. */
export const DYNAMICS_GRADIENT_TABLE = {
  localName: 'dynamicsGradient',
  attributes: {
    transitionFrom: { name: 'transition.from', codec: NUMBER_CODEC, required: false },
    transitionTo: { name: 'transition.to', codec: NUMBER_CODEC, required: false },
    id: ID,
  },
} as const;

/** A `<styleDef>`: a named style, holding the definitions of one style collection. */
export const STYLE_DEF_TABLE = { localName: 'styleDef', attributes: { name: NAME } } as const;

/**
 * An integer, written as `String` spells it and read with `parseInt`, the reading meico gives
 * the structural numbers it parses with `Integer.parseInt`. Well formed where the text is an
 * optionally signed run of digits.
 */
const INTEGER_CODEC: AttributeCodec<number> = {
  encode: String,
  decode: (text) => parseInt(text, 10),
  wellFormed: (text) => /^[+-]?\d+$/.test(text),
};

/** A `<performance>`, in the order `Performance.createPerformance` writes it. */
export const PERFORMANCE_TABLE = {
  localName: 'performance',
  attributes: {
    name: NAME,
    pulsesPerQuarter: { name: 'pulsesPerQuarter', codec: INTEGER_CODEC, required: false },
    id: ID,
  },
} as const;

/** A `<part>`, in the order `Part.createPart` writes it. */
export const PART_TABLE = {
  localName: 'part',
  attributes: {
    name: NAME,
    number: { name: 'number', codec: INTEGER_CODEC, required: false },
    midiChannel: { name: 'midi.channel', codec: INTEGER_CODEC, required: false },
    midiPort: { name: 'midi.port', codec: INTEGER_CODEC, required: false },
    id: ID,
  },
} as const;

/**
 * What the record reads of an element it does not model: its date, which places it in a map's
 * order, and its id. Everything else about it stays in the layout.
 */
export const UNMODELLED_FIELDS = { date: DATE, id: ID } as const;

/** A table with no attributes, for the containers that carry none the record reads. */
export const NO_FIELDS = {} as const;
