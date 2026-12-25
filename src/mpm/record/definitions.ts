/**
 * The style definitions the renderer performs, read from their records: an `<articulationDef>`'s
 * modifiers, a `<rubatoDef>`'s warp and an `<accentuationPatternDef>`'s pattern (an
 * `<ornamentDef>` is read in `ornament.ts`), and the definitions of each kind a `<styleDef>`
 * holds, by name.
 *
 * A definition is read as meico's def classes parse it: its default for an absent number, and the
 * whole definition refused where one of its attributes should hold a number and does not, or where
 * it has no `@name`, which nothing could name it by. A refusal and every value a reader repairs is
 * reported to the reader's sink.
 */
import {
  discard,
  filterMap,
  findLast,
  head,
  isNonEmpty,
  last,
  elementAt,
  type Report,
} from '../../prelude/index.js';
import type {
  AccentuationPatternDefRecord,
  ArticulationDefRecord,
  DefRecord,
  RubatoDefRecord,
  StyleDefRecord,
} from './document.js';
import { isMalformed, type Field } from '../../fields/fields.js';
import { readable } from '../../fields/read.js';
import { ARTICULATION_DEF_TABLE } from './tables.js';

/**
 * The twelve modifiers an articulation applies, as an `<articulationDef>` or an
 * `<articulation>` states them. The absolute duration, its millisecond twin and the absolute
 * velocity replace a note's own and are null where not stated; every other modifier is a change
 * that is neutral at its default ({@link NEUTRAL_ARTICULATION_MODIFIERS}).
 */
export interface ArticulationModifiers {
  readonly absoluteDuration: number | null;
  readonly absoluteDurationChange: number;
  readonly absoluteDurationMs: number | null;
  readonly absoluteDurationChangeMs: number;
  readonly relativeDuration: number;
  readonly absoluteDelay: number;
  readonly absoluteDelayMs: number;
  readonly absoluteVelocity: number | null;
  readonly absoluteVelocityChange: number;
  readonly relativeVelocity: number;
  readonly detuneCents: number;
  readonly detuneHz: number;
}

/** The modifiers that change nothing: what an articulation states none of reads as. */
export const NEUTRAL_ARTICULATION_MODIFIERS = {
  absoluteDuration: null,
  absoluteDurationChange: 0.0,
  absoluteDurationMs: null,
  absoluteDurationChangeMs: 0.0,
  relativeDuration: 1.0,
  absoluteDelay: 0.0,
  absoluteDelayMs: 0.0,
  absoluteVelocity: null,
  absoluteVelocityChange: 0.0,
  relativeVelocity: 1.0,
  detuneCents: 0.0,
  detuneHz: 0.0,
} as const satisfies ArticulationModifiers;

/** Why a definition is refused: the sentence meico's def factory raises. */
class Refusal {
  constructor(readonly message: string) {}
}

/**
 * A definition's numeric attribute, `absent` where the element does not carry it. Throws a
 * {@link Refusal} naming `element/@attribute` where its text is no number.
 */
// [knowledge] A definition is refused as a whole where an instruction only loses the attribute: its
// numbers describe one shape together, a warp or a pattern, and half of it under defaults is a
// shape nobody wrote. meico refuses it too (PARITY.md P1).
function statedNumber<D>(
  field: Field<number>,
  absent: D,
  element: string,
  attribute: string,
): number | D {
  if (field === null) return absent;
  const value = readable(field);
  if (value === null) {
    const text = isMalformed(field) ? field.malformed : String(field);
    throw new Refusal(`Cannot parse ${element}/@${attribute}: "${text}" is not a number.`);
  }
  return value;
}

/** A definition's `@name`; throws a {@link Refusal} where it has none. */
function nameOf(name: string | null, what: string): string {
  if (name === null) throw new Refusal(`Cannot generate ${what} object. Missing name attribute.`);
  return name;
}

/** What `read` answers, or null where it refuses the definition, the refusal reported. */
function unlessRefused<T>(read: () => T, report: Report): T | null {
  try {
    return read();
  } catch (refusal) {
    if (!(refusal instanceof Refusal)) throw refusal;
    report(refusal.message);
    return null;
  }
}

/** A named definition: what it reads as, and the name a style finds it by. */
export interface Named<D> {
  readonly name: string;
  readonly definition: D;
}

/** The order `ArticulationDef` parses its modifiers in, which names the first one refused. */
const ARTICULATION_MODIFIER_ORDER = [
  'absoluteDuration',
  'absoluteDurationChange',
  'absoluteDurationMs',
  'absoluteDurationChangeMs',
  'relativeDuration',
  'absoluteDelay',
  'absoluteDelayMs',
  'absoluteVelocity',
  'relativeVelocity',
  'absoluteVelocityChange',
  'detuneCents',
  'detuneHz',
] as const satisfies readonly (keyof ArticulationModifiers)[];

/**
 * `def`'s modifiers, each as stated and the rest neutral, or null where
 * the definition is refused. O(attributes).
 */
export function articulationDefinitionOf(
  def: ArticulationDefRecord,
  report: Report = discard,
): Named<ArticulationModifiers> | null {
  return unlessRefused(() => {
    const name = nameOf(def.name, 'ArticulationDef');
    const modifiers: Record<keyof ArticulationModifiers, number | null> = {
      ...NEUTRAL_ARTICULATION_MODIFIERS,
    };
    for (const key of ARTICULATION_MODIFIER_ORDER)
      modifiers[key] = statedNumber(
        def[key],
        NEUTRAL_ARTICULATION_MODIFIERS[key],
        'articulationDef',
        ARTICULATION_DEF_TABLE.attributes[key].name,
      );
    // Sound: every key not nullable in `ArticulationModifiers` starts at a number and is only
    // assigned a number, its neutral default where absent.
    return { name, definition: modifiers as unknown as ArticulationModifiers };
  }, report);
}

/** The warp a `<rubatoDef>` stands for, its intensity and window repaired as meico repairs them. */
export interface RubatoDefinition {
  readonly frameLength: number;
  readonly intensity: number;
  readonly lateStart: number;
  readonly earlyEnd: number;
}

/** An intensity of 0 is 0.01 and a negative one is inverted, each reported. */
function rubatoIntensity(intensity: number, report: Report): number {
  if (intensity === 0.0) {
    report('Invalid rubato intensity = 0.0 is set to 0.01.');
    return 0.01;
  }
  if (intensity < 0.0) {
    report('Invalid rubato intensity < 0.0 is inverted.');
    return intensity * -1.0;
  }
  return intensity;
}

/**
 * The window `[lateStart, earlyEnd]` of a rubato definition: a negative start is 0, an end past
 * 1 is 1, and a start not before the end, as written, resets both to the whole frame; each
 * repair reported.
 */
function rubatoWindow(
  lateStart: number,
  earlyEnd: number,
  report: Report,
): { readonly lateStart: number; readonly earlyEnd: number } {
  let start = lateStart;
  let end = earlyEnd;
  if (lateStart < 0.0) {
    report('Invalid rubato lateStart < 0.0 is set to 0.0.');
    start = 0.0;
  }
  if (earlyEnd > 1.0) {
    report('Invalid rubato earlyEnd > 1.0 is set to 1.0.');
    end = 1.0;
  }
  if (lateStart >= earlyEnd) {
    report('Invalid rubato lateStart >= earlyEnd, setting them to 0.0 and 1.0.');
    start = 0.0;
    end = 1.0;
  }
  return { lateStart: start, earlyEnd: end };
}

/**
 * `def`'s warp, or null where the definition is refused: it has no `@frameLength`, or one of its
 * numbers is none. The intensity and the window are repaired before the frame
 * length is read, as meico's `RubatoDef` does, so their reports precede a refusal for it.
 * O(attributes).
 */
export function rubatoDefinitionOf(
  def: RubatoDefRecord,
  report: Report = discard,
): Named<RubatoDefinition> | null {
  return unlessRefused(() => {
    const name = nameOf(def.name, 'RubatoDef');
    if (def.frameLength === null)
      throw new Refusal('Cannot generate RubatoDef object. Missing attribute frameLength.');
    const intensity = rubatoIntensity(
      statedNumber(def.intensity, 1.0, 'rubatoDef', 'intensity'),
      report,
    );
    const window = rubatoWindow(
      statedNumber(def.lateStart, 0.0, 'rubatoDef', 'lateStart'),
      statedNumber(def.earlyEnd, 1.0, 'rubatoDef', 'earlyEnd'),
      report,
    );
    const frameLength = statedNumber(def.frameLength, null, 'rubatoDef', 'frameLength');
    // Sound: the field was found present above, so `statedNumber` answered a number or threw.
    return { name, definition: { frameLength: frameLength as number, intensity, ...window } };
  }, report);
}

/** One accentuation of a pattern: the beat it falls on, its value, and the transition after it. */
export type AccentuationTuple = readonly [beat: number, value: number, from: number, to: number];

/** The pattern an `<accentuationPatternDef>` stands for: its length in beats and its accents. */
export interface AccentuationPattern {
  readonly length: number;
  /** Sorted by beat; accents on one beat keep their document order. */
  readonly accentuations: readonly AccentuationTuple[];
}

/** The value of an `<accentuation>` without `@value`: no accent. */
export const ABSENT_ACCENTUATION_VALUE = 0.0;

/**
 * `def`'s pattern, or null where the definition is refused: its length is 4 where absent, an
 * `<accentuation>` without `@beat` is passed over, and one's value is
 * {@link ABSENT_ACCENTUATION_VALUE}, its `@transition.from` its value and its `@transition.to`
 * its `@transition.from` where absent. O(n log n) in the accentuations.
 */
export function accentuationPatternOf(
  def: AccentuationPatternDefRecord,
  report: Report = discard,
): Named<AccentuationPattern> | null {
  return unlessRefused(() => {
    const name = nameOf(def.name, 'AccentuationPatternDef');
    const length = statedNumber(def.length, 4.0, 'accentuationPatternDef', 'length');
    const accentuations = filterMap(def.accentuations, (accentuation): AccentuationTuple | null => {
      if (accentuation.beat === null) return null;
      const beat = statedNumber(accentuation.beat, null, 'accentuation', 'beat') as number;
      const value = statedNumber(
        accentuation.value,
        ABSENT_ACCENTUATION_VALUE,
        'accentuation',
        'value',
      );
      const from = statedNumber(
        accentuation.transitionFrom,
        value,
        'accentuation',
        'transition.from',
      );
      const to = statedNumber(accentuation.transitionTo, from, 'accentuation', 'transition.to');
      return [beat, value, from, to];
    });
    return {
      name,
      definition: { length, accentuations: accentuations.toSorted(([a], [b]) => a - b) },
    };
  }, report);
}

/**
 * The accentuation `pattern` gives `beat`: 0 before its first accent, the last accent's
 * `transition.to` from one past its length on, an accent's value on its own beat, and between
 * two accents the line from the earlier one's `transition.from` to its `transition.to`, the
 * last accent's ending one past the pattern's length.
 *
 * A pattern without an accentuation accents nothing: 0. O(accentuations).
 */
export function accentuationAt(pattern: AccentuationPattern, beat: number): number {
  const all = pattern.accentuations;
  if (!isNonEmpty(all) || beat < head(all)[0]) return 0.0;
  if (beat >= pattern.length + 1.0) return last(all)[3];
  let accentuation: AccentuationTuple = head(all);
  let segmentEnd = pattern.length + 1.0;
  for (let i = all.length - 1; i >= 0; --i) {
    accentuation = elementAt(all, i, 'accentuation');
    if (beat === accentuation[0]) return accentuation[1];
    if (beat > accentuation[0]) {
      if (i < all.length - 1) segmentEnd = elementAt(all, i + 1, 'accentuation')[0];
      break;
    }
  }
  return (
    ((beat - accentuation[0]) * (accentuation[3] - accentuation[2])) /
      (segmentEnd - accentuation[0]) +
    accentuation[2]
  );
}

/** A definition of the kinds the model names, which a style finds by its `@name`. */
type NamedDefRecord = Exclude<DefRecord, { readonly kind: 'unmodelled' }>;

/**
 * The record {@link definitionsIn} reads the definition named `name` from: the last of kind
 * `kind` and that name in `styleDef` that `read` does not refuse, or null for none.
 * O(definitions × read).
 */
export function definitionRecordIn<K extends NamedDefRecord['kind']>(
  styleDef: StyleDefRecord,
  kind: K,
  name: string,
  read: (def: Extract<NamedDefRecord, { readonly kind: K }>) => unknown,
): Extract<NamedDefRecord, { readonly kind: K }> | null {
  const named = filterMap(styleDef.defs, (def) =>
    def.kind === kind && def.name === name
      ? (def as Extract<NamedDefRecord, { readonly kind: K }>)
      : null,
  );
  return findLast(named, (def) => read(def) !== null);
}

/**
 * The definitions of kind `kind` that `styleDef` holds, by name, each as `read` reads it: the
 * last of a name wins, and one `read` refuses names nothing. `read`'s reports go to `report`, in
 * document order. O(definitions × read).
 */
export function definitionsIn<K extends DefRecord['kind'], D>(
  styleDef: StyleDefRecord,
  kind: K,
  read: (def: Extract<DefRecord, { readonly kind: K }>, report: Report) => Named<D> | null,
  report: Report = discard,
): ReadonlyMap<string, D> {
  const named = filterMap(styleDef.defs, (def) =>
    def.kind === kind ? read(def as Extract<DefRecord, { readonly kind: K }>, report) : null,
  );
  return new Map(named.map(({ name, definition }) => [name, definition] as const));
}
