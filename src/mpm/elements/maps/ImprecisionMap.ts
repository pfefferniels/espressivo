import { Attribute, Element } from '../../../xml/XomTypes.js';
import { attribute } from '../../../xml/tree.js';
import { RandomNumberProvider } from '../../../supplementary/RandomNumberProvider.js';
import {
  andThen,
  elementAt,
  err,
  mapOk,
  mapPresent,
  matchKind,
  ok,
  optional,
  type Result,
} from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import {
  DISTRIBUTION_LOCAL_NAME,
  appendMeasurements,
  distributionKindOf,
  measurementValues,
  minAndMaxOfDistributionList,
  parseDistribution,
  type Distribution,
  type DistributionKind,
  type UnknownDistributionFamily,
} from './data/distribution.js';
import {
  NUMBER_CODEC,
  writeAttributes,
  type AttributeCodec,
  type AttributeField,
} from '../../../xml/attributeTable.js';
import { deriveSeed } from '../../RenderOptions.js';
import {
  computed,
  readPerformedNotes,
  doneAll,
  reviseAll,
  spelledAs,
  writePerformedNotes,
  type PerformedNotes,
  type Revision,
} from '../../render/performedNotes.js';

/**
 * One drawn offset: the row and slot it perturbs, and the value it is added to.
 *
 * Invariant: `base` is the slot's value when the offset was drawn, which is its value when the
 * offset is applied: a walk draws for each slot of each row at most once, and only the
 * application writes them.
 */
interface Offset {
  /** The offset itself; the chord shake re-rolls it in place. */
  key: number;
  readonly row: number;
  readonly slot: 'millisecondsDate' | 'millisecondsDateEnd' | 'velocity' | 'tuningOffset';
  readonly base: number;
}

/** Every offset of one walk, by the millisecond date it was drawn at, each list in draw order. */
type Offsets = Map<number, Offset[]>;
import type { RenderContext } from '../../RenderOptions.js';

/**
 * Everything a `<distribution.uniform>` can say, for {@link ImprecisionMap.addDistribution}.
 * Each field but `date`, the record's `startDate`, is named as in the record the renderer
 * reads, {@link Distribution}'s arm of the same kind; so are the other families'.
 */
export interface AddUniformDistributionOptions {
  readonly kind: 'uniform';
  /** `@date`, in ticks. */
  readonly date: number;
  /** `@limit.lower`. */
  readonly lowerLimit: number;
  /** `@limit.upper`. */
  readonly upperLimit: number;
  /** `@seed`; a seed in the document beats `RenderOptions.seed` (RULE F7). */
  readonly seed?: number;
}

/** Everything a `<distribution.gaussian>` can say; see {@link AddUniformDistributionOptions}. */
export interface AddGaussianDistributionOptions {
  readonly kind: 'gaussian';
  readonly date: number;
  /** `@deviation.standard`. */
  readonly standardDeviation: number;
  readonly lowerLimit: number;
  readonly upperLimit: number;
  readonly seed?: number;
}

/** Everything a `<distribution.triangular>` can say; see {@link AddUniformDistributionOptions}. */
export interface AddTriangularDistributionOptions {
  readonly kind: 'triangular';
  readonly date: number;
  readonly lowerLimit: number;
  readonly upperLimit: number;
  /** `@mode`. */
  readonly mode: number;
  /** `@clip.lower`. */
  readonly lowerClip: number;
  /** `@clip.upper`. */
  readonly upperClip: number;
  readonly seed?: number;
}

/**
 * Everything a `<distribution.correlated.brownianNoise>` can say; see
 * {@link AddUniformDistributionOptions}.
 */
export interface AddBrownianNoiseDistributionOptions {
  readonly kind: 'brownian';
  readonly date: number;
  /** `@stepWidth.max`. */
  readonly maxStepWidth: number;
  readonly lowerLimit: number;
  readonly upperLimit: number;
  /** `@milliseconds.timingBasis`: the grid a note's millisecond date indexes the series on. */
  readonly millisecondsTimingBasis: number;
  readonly seed?: number;
}

/**
 * Everything a `<distribution.correlated.compensatingTriangle>` can say; see
 * {@link AddUniformDistributionOptions}.
 */
export interface AddCompensatingTriangleDistributionOptions {
  readonly kind: 'compensatingTriangle';
  readonly date: number;
  /** `@degreeOfCorrelation`, written clamped at 0, as meico writes it. */
  readonly degreeOfCorrelation: number;
  readonly lowerLimit: number;
  readonly upperLimit: number;
  readonly lowerClip: number;
  readonly upperClip: number;
  readonly millisecondsTimingBasis: number;
  readonly seed?: number;
}

/** Everything a `<distribution.list>` can say; see {@link AddUniformDistributionOptions}. */
export interface AddDistributionListOptions {
  readonly kind: 'list';
  readonly date: number;
  /** The series, written as `<measurement value="…">` children in this order. */
  readonly measurements: readonly number[];
  readonly millisecondsTimingBasis: number;
}

/** One distribution of any family, for {@link ImprecisionMap.addDistribution}. */
export type AddDistributionOptions =
  | AddUniformDistributionOptions
  | AddGaussianDistributionOptions
  | AddTriangularDistributionOptions
  | AddBrownianNoiseDistributionOptions
  | AddCompensatingTriangleDistributionOptions
  | AddDistributionListOptions;

/**
 * The fields of family `K`'s options written as attributes: all but `kind`, which is the
 * element's name, and a list's measurements, which are its children.
 */
type DistributionAttributes<K extends DistributionKind> = Omit<
  Extract<AddDistributionOptions, { readonly kind: K }>,
  'kind' | 'measurements'
>;

/**
 * What {@link ImprecisionMap.updateDistributionAt} accepts: the family of the distribution to
 * patch, and any of its attributes. A list's measurements are children, not attributes, and
 * are not patchable.
 */
export type DistributionPatch = {
  readonly [K in DistributionKind]: { readonly kind: K } & Partial<DistributionAttributes<K>>;
}[DistributionKind];

const DATE: AttributeField<number, true> = { name: 'date', codec: NUMBER_CODEC, required: true };
const LOWER_LIMIT: AttributeField<number, true> = {
  name: 'limit.lower',
  codec: NUMBER_CODEC,
  required: true,
};
const UPPER_LIMIT: AttributeField<number, true> = {
  name: 'limit.upper',
  codec: NUMBER_CODEC,
  required: true,
};
const LOWER_CLIP: AttributeField<number, true> = {
  name: 'clip.lower',
  codec: NUMBER_CODEC,
  required: true,
};
const UPPER_CLIP: AttributeField<number, true> = {
  name: 'clip.upper',
  codec: NUMBER_CODEC,
  required: true,
};
const TIMING_BASIS: AttributeField<number, true> = {
  name: 'milliseconds.timingBasis',
  codec: NUMBER_CODEC,
  required: true,
};
const SEED: AttributeField<number, false> = { name: 'seed', codec: NUMBER_CODEC, required: false };

/**
 * A degree of correlation, written clamped at 0 as meico's
 * `addDistributionCompensatingTriangle` writes it, and read back as written.
 */
const CORRELATION_CODEC: AttributeCodec<number> = {
  encode: (value) => NUMBER_CODEC.encode(Math.max(value, 0.0)),
  decode: NUMBER_CODEC.decode,
};

/**
 * Each family's element: its attributes named once, shared rows by one constant, in the order
 * written, which is byte-visible and meico's (date, the family's own parameter, the limits, the
 * mode and clips, the timing basis, the seed). Total over {@link DistributionKind}.
 */
const DISTRIBUTION: {
  readonly [K in DistributionKind]: InstructionCodec<DistributionAttributes<K>>;
} = {
  uniform: {
    localName: DISTRIBUTION_LOCAL_NAME.uniform,
    attributes: { date: DATE, lowerLimit: LOWER_LIMIT, upperLimit: UPPER_LIMIT, seed: SEED },
  },
  gaussian: {
    localName: DISTRIBUTION_LOCAL_NAME.gaussian,
    attributes: {
      date: DATE,
      standardDeviation: { name: 'deviation.standard', codec: NUMBER_CODEC, required: true },
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      seed: SEED,
    },
  },
  triangular: {
    localName: DISTRIBUTION_LOCAL_NAME.triangular,
    attributes: {
      date: DATE,
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      mode: { name: 'mode', codec: NUMBER_CODEC, required: true },
      lowerClip: LOWER_CLIP,
      upperClip: UPPER_CLIP,
      seed: SEED,
    },
  },
  brownian: {
    localName: DISTRIBUTION_LOCAL_NAME.brownian,
    attributes: {
      date: DATE,
      maxStepWidth: { name: 'stepWidth.max', codec: NUMBER_CODEC, required: true },
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      millisecondsTimingBasis: TIMING_BASIS,
      seed: SEED,
    },
  },
  compensatingTriangle: {
    localName: DISTRIBUTION_LOCAL_NAME.compensatingTriangle,
    attributes: {
      date: DATE,
      degreeOfCorrelation: {
        name: 'degreeOfCorrelation',
        codec: CORRELATION_CODEC,
        required: true,
      },
      lowerLimit: LOWER_LIMIT,
      upperLimit: UPPER_LIMIT,
      lowerClip: LOWER_CLIP,
      upperClip: UPPER_CLIP,
      millisecondsTimingBasis: TIMING_BASIS,
      seed: SEED,
    },
  },
  list: {
    localName: DISTRIBUTION_LOCAL_NAME.list,
    attributes: { date: DATE, millisecondsTimingBasis: TIMING_BASIS },
  },
};

/** One distribution together with the stretch of the timeline it governs. */
export interface DistributionSpan {
  readonly distribution: Distribution;
  /**
   * The date of the immediately following entry, whatever kind of entry that is, or
   * `Number.MAX_VALUE` for the last one. See {@link ImprecisionMap.distributionAt}.
   */
  readonly endDate: number;
}

/** Why {@link ImprecisionMap.distributionAt} could not produce a {@link DistributionSpan}. */
export type DistributionEntryProblem =
  | {
      /** The map has no entry at that index — it is empty, or the index was negative. */
      readonly kind: 'noEntry';
      readonly index: number;
    }
  | {
      /** The entry is something else: a `<style>` switch, most often. */
      readonly kind: 'notADistribution';
      readonly localName: string;
    }
  | UnknownDistributionFamily;

/**
 * What one distribution leaves behind for the next: the grid its draws were indexed on, which
 * is all a correlated distribution needs to continue its predecessor's sequence.
 *
 * `timingBasisMs` is `number | null` for one reason only: an unrecognised `distribution.*`
 * element becomes a predecessor before any basis has been resolved for it, and that null is
 * what the handover then divides by. See {@link UnknownDistributionFamily}.
 */
export interface Predecessor {
  readonly timingBasisMs: number | null;
}

/**
 * A distribution parameter on its way into {@link RandomNumberProvider}.
 *
 * The provider's factories are typed `number`, but MPM does not require a document to declare
 * every attribute of its family, and the behaviour for one that omits an attribute is
 * specified and depended upon: the `null` reaches the provider's arithmetic, where
 * `null - null` is 0, `d > null` is `d > 0`, and `clip()` can return the `null` itself, which
 * the write-back then adds to an attribute as a no-op (`attValue + null === attValue`). That
 * is how a clip-less triangular performs exactly δ₀ rather than `NaN` — see
 * `src/comparison/imprecisionLaws.ts` for the full nine-case table and
 * `tests/comparison/imprecisionDegenerate.test.ts` for the pin.
 *
 * Substituting `0` for the `null` is not equivalent, which is why this is a cast and not a
 * `?? 0`: `RandomNumberProvider.triangularDistribution` opens with
 * `upperLimit === lowerLimit`, a *strict* comparison that separates a declared `0` from an
 * absent limit and takes a different number of draws from the sequence depending on the
 * answer.
 */
function asProviderParameter(value: number | null): number {
  return value as number;
}

/**
 * The provider one distribution draws from, correlated handover included.
 *
 * Exhaustive by construction: a seventh family added to {@link Distribution} fails to
 * compile here. The two correlated arms draw from `randomPrev` exactly once, before their
 * own provider exists — the position of that draw is part of the output sequence (see the
 * class's randomness contract).
 *
 * `seed` is the derived `options.seed` (RULE F7), null when the caller supplied none. It is
 * applied **here**, before the series holds anything, because `setSeed` clears the series and
 * for the two correlated families and a list the series is the values themselves — see
 * {@link ImprecisionMap.renderImprecisionToMap}. A list is left unseeded: it indexes its
 * measurements and draws no random number at all.
 *
 * Exported for the tests rather than for callers: six transcriptions of six positional factory
 * signatures can be wrong in a way no end-to-end assertion notices — swapping a triangular's
 * `mode` and `clip.lower` still renders plausible numbers — so the suite reads the parameters
 * back off the provider.
 */
export function providerFor(
  distribution: Distribution,
  randomPrev: RandomNumberProvider | null,
  predecessor: Predecessor | null,
  seed: number | null = null,
): RandomNumberProvider {
  const pin = (random: RandomNumberProvider): RandomNumberProvider => {
    if (seed !== null) random.setSeed(seed);
    return random;
  };

  return matchKind(distribution, {
    uniform: (d) =>
      pin(
        RandomNumberProvider.createRandomNumberProvider_uniformDistribution(
          asProviderParameter(d.lowerLimit),
          asProviderParameter(d.upperLimit),
        ),
      ),
    gaussian: (d) =>
      pin(
        RandomNumberProvider.createRandomNumberProvider_gaussianDistribution(
          asProviderParameter(d.standardDeviation),
          asProviderParameter(d.lowerLimit),
          asProviderParameter(d.upperLimit),
        ),
      ),
    triangular: (d) =>
      pin(
        RandomNumberProvider.createRandomNumberProvider_triangularDistribution(
          asProviderParameter(d.lowerLimit),
          asProviderParameter(d.upperLimit),
          asProviderParameter(d.mode),
          asProviderParameter(d.lowerClip),
          asProviderParameter(d.upperClip),
        ),
      ),
    brownian: (d) => {
      const handover = handoverValue(randomPrev, predecessor, d);
      const random = pin(
        RandomNumberProvider.createRandomNumberProvider_brownianNoiseDistribution(
          asProviderParameter(d.maxStepWidth),
          asProviderParameter(d.lowerLimit),
          asProviderParameter(d.upperLimit),
        ),
      );
      applyHandover(handover, random, seed !== null);
      return random;
    },
    compensatingTriangle: (d) => {
      const handover = handoverValue(randomPrev, predecessor, d);
      const random = pin(
        RandomNumberProvider.createRandomNumberProvider_compensatingTriangleDistribution(
          asProviderParameter(d.degreeOfCorrelation),
          asProviderParameter(d.lowerLimit),
          asProviderParameter(d.upperLimit),
          asProviderParameter(d.lowerClip),
          asProviderParameter(d.upperClip),
        ),
      );
      applyHandover(handover, random, seed !== null);
      return random;
    },
    list: (d) =>
      RandomNumberProvider.createRandomNumberProvider_distributionList(d.distributionList),
  });
}

/**
 * The value a correlated distribution should continue from when it succeeds another
 * one — drawn from the *previous* provider at the new distribution's own start date,
 * so the two sequences meet without a discontinuity.
 *
 * Draws from `randomPrev` exactly once, and only when there is a predecessor to draw from.
 * Both the count and the position of that draw are part of the output sequence (class doc).
 * Returns null when there is no predecessor, which {@link applyHandover} then treats as "seed
 * a fresh sequence".
 *
 * The date is read off the element with the namespace-tolerant `attribute()` rather than from
 * the already-parsed `startDate`; the two are not the same lookup, which is why
 * {@link Distribution} keeps its source element.
 */
function handoverValue(
  randomPrev: RandomNumberProvider | null,
  predecessor: Predecessor | null,
  next: Distribution,
): number | null {
  if (predecessor === null || randomPrev === null) return null;

  const ddMsDateEndAtt = attribute('milliseconds.date', next.xml);
  if (ddMsDateEndAtt === null) return null;

  const ddMsDateEnd = parseFloat(ddMsDateEndAtt.getValue());
  const endIndex = ddMsDateEnd / asProviderParameter(predecessor.timingBasisMs);
  return randomPrev.getValue(endIndex);
}

/**
 * The draws the chord shake makes: which simultaneous offset keeps its value, and the seed of
 * each re-roll. `seed()` answers null when the render is unseeded, so the re-roll keeps the
 * provider's own random seed.
 */
interface ShakeDraws {
  readonly unit: () => number;
  readonly seed: () => number | null;
}

/**
 * The shake's draws for imprecision stream `ordinal`: from a stream derived from
 * `ctx.options.seed` when the render is seeded, from `Math.random` otherwise, as meico does.
 *
 * The derived stream uses the part index `-1`, which no distribution index takes, so it is
 * disjoint from every distribution's own stream.
 */
function shakeDraws(ctx: RenderContext | undefined, ordinal: number): ShakeDraws {
  const base = ctx?.options.seed;
  if (base === undefined) return { unit: Math.random, seed: () => null };
  const stream = RandomNumberProvider.createRandomNumberProvider_uniformDistribution(0, 1);
  stream.setSeed(deriveSeed(base, ordinal, -1));
  const unit = (): number => stream.nextUnitRandom();
  return { unit, seed: () => Math.floor(unit() * 0x7fffffff) || 1 };
}

/**
 * Seed a correlated distribution's starting value: continue from `value` if a
 * predecessor supplied one, otherwise start from a random point in the middle half of
 * the provider's range (the `* 0.5` scale factor plus the `+ scaleFactor * 0.5`
 * offset), so a fresh sequence does not begin pinned to a limit.
 *
 * Unseeded, the fallback uses `Math.random()`, not the provider — this is one of the places
 * the class doc's "nondeterministic by design" caveat comes from. Under `options.seed` it
 * draws from the provider instead: every later value of a correlated walk derives from this
 * one, so leaving it on `Math.random()` would make a seeded render irreproducible.
 */
function applyHandover(value: number | null, random: RandomNumberProvider, seeded: boolean): void {
  if (value !== null) {
    random.setInitialValue(value);
  } else {
    const scaleFactor = (random.getUpperLimit() - random.getLowerLimit()) * 0.5;
    const unit = seeded ? random.nextUnitRandom() : Math.random();
    const firstValue = unit * scaleFactor + random.getLowerLimit() + scaleFactor * 0.5;
    random.setInitialValue(firstValue);
  }
}

/**
 * The sampling grid this distribution's draws are indexed on.
 *
 * A declared `milliseconds.timingBasis` is used verbatim, including a zero or negative one —
 * the `<= 0` fallback below guards only the *derived* value, and a declared 0 makes the index
 * infinite and the render throw, which is the ⊥ route `src/comparison/imprecisionLaws.ts`
 * documents. That asymmetry is why the declared case returns early rather than joining one
 * combined test at the end.
 *
 * Where nothing is declared, the basis is derived from the family's own spread, and only in
 * the timing domain, where a spread measured in milliseconds means something. Every other
 * domain, and every derivation that comes out at zero or below, falls back to 100.
 *
 * Exported for the tests, for the reason {@link providerFor} gives: the comparison module has
 * its own independent copy of this derivation (`src/comparison/imprecisionLaws.ts`), so a test
 * that reads a timing basis through *that* reader cannot see a mistake in this one.
 *
 * `?? 0` is safe here where it would not be at {@link asProviderParameter}: subtraction
 * ToNumber-coerces and `Number(null)` is 0, so `null - x`, `x - null` and `null - null` are
 * already `0 - x`, `x - 0` and `0 - 0`.
 */
export function resolveTimingBasis(distribution: Distribution, isTimingDomain: boolean): number {
  if (distribution.millisecondsTimingBasis !== null) return distribution.millisecondsTimingBasis;

  const derived = isTimingDomain
    ? matchKind<Distribution, number | null>(distribution, {
        uniform: (d) => (d.upperLimit ?? 0) - (d.lowerLimit ?? 0),
        gaussian: (d) => (d.upperLimit ?? 0) - (d.lowerLimit ?? 0),
        brownian: (d) => (d.upperLimit ?? 0) - (d.lowerLimit ?? 0),
        triangular: (d) => (d.upperClip ?? 0) - (d.lowerClip ?? 0),
        compensatingTriangle: (d) => (d.upperClip ?? 0) - (d.lowerClip ?? 0),
        list: (d) =>
          mapPresent(minAndMaxOfDistributionList(d.distributionList), (mm) => mm.max - mm.min),
      })
    : null;

  // `NaN <= 0` is false, so a malformed limit derives a NaN basis and keeps it, which the
  // index guard in `RandomNumberProvider` catches.
  return derived === null || derived <= 0.0 ? 100.0 : derived;
}

/**
 * An MPM `imprecisionMap`: deliberate human inaccuracy — notes that land slightly early
 * or late, louder or softer, longer or shorter, or slightly out of tune.
 *
 * There is one map per **domain**, and the domain is encoded in the element's own local
 * name (`imprecisionMap.timing`, `.dynamics`, `.toneduration`, `.tuning`), not in an
 * attribute. Each domain perturbs a different attribute, which is why
 * {@link renderImprecisionToMap} switches on it in two places: once to pick the source
 * attribute and once to decide whether the result needs clamping.
 *
 * RANDOMNESS CONTRACT — read before changing anything in this file.
 * {@link RandomNumberProvider} is a deterministic sequence, not a stream of independent
 * samples: correlated distributions (brownian noise, compensating triangle) derive each
 * value from the previous one, and `getValue(index)` is what advances that state.
 * Consequently the number and order of `getValue` calls is part of the output. One extra
 * draw, one skipped draw, or two draws swapped desynchronises the whole sequence and every
 * subsequent value changes. So the `continue`s that skip an entry must keep skipping its
 * draw, the deferred `pendingDurations` pass must stay after the main loop rather than being
 * folded into it, and the handover between successive correlated distributions
 * ({@link handoverValue} / {@link applyHandover}, which draw exactly once) must keep its
 * position. Output is nondeterministic by design where no `seed` is given, which is why this
 * map is exempt from byte comparison — so the test suite will *not* catch a desync here.
 * Reason it through instead.
 *
 * Port of meico.mpm.elements.maps.ImprecisionMap
 */
export class ImprecisionMap extends GenericMap {
  private static readonly TIMING = 1;
  private static readonly DYNAMICS = 2;
  private static readonly TONEDURATION = 3;
  private static readonly TUNING = 4;

  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `imprecisionMap` of one domain, or one read from an existing element —
   * which must additionally be named `imprecisionMap*`, the one place in the map cluster where
   * a subclass adds a check of its own.
   *
   * The order of that check is load-bearing: it runs after construction, by which time
   * `GenericMap` has indexed and RE-SORTED the element's children. An element that passes
   * "is a map" but fails this one therefore comes back with its children reordered and no map
   * to show for it, which is visible from outside.
   */
  static createImprecisionMap(domain: string): ImprecisionMap;
  static createImprecisionMap(xml: Element): Result<ImprecisionMap, MpmParseError>;
  static createImprecisionMap(
    domainOrXml: string | Element,
  ): ImprecisionMap | Result<ImprecisionMap, MpmParseError> {
    // Total for a domain: the name is built from this class's own prefix, so it passes both
    // checks by construction — `imprecisionMap` contains "Map", and contains "imprecisionMap".
    if (typeof domainOrXml === 'string') {
      const name = `imprecisionMap${domainOrXml === '' ? '' : `.${domainOrXml}`}`;
      return new ImprecisionMap(GenericMap.emptyMapElement(name));
    }
    return andThen(
      GenericMap.makeMap(domainOrXml, 'ImprecisionMap', (elt) => new ImprecisionMap(elt)),
      (map) => {
        const localName = map.getXml().getLocalName();
        return localName.includes('imprecisionMap')
          ? ok(map)
          : err<MpmParseError>({
              kind: 'wrongLocalName',
              what: 'ImprecisionMap',
              localName,
              requirement: 'must contain "imprecisionMap"',
            });
      },
    );
  }

  /**
   * PARITY NOTE — a stub, for the same reason as {@link GenericMap.setType}: Java
   * changes the domain by calling `Element.setLocalName()`, which the XomTypes layer
   * cannot do. The domain is therefore fixed at construction. Nothing in the
   * MEI/MSM ⇒ MIDI pipeline calls this.
   */
  setDomain(domain: string): void {
    if (domain === '') {
      return;
    }
  }

  /** The domain suffix of the element's local name, or `''` for a bare `imprecisionMap`. */
  getDomain(): string {
    return this.getXml().getLocalName().split('.').at(1) ?? '';
  }

  /** `"Hertz"` is normalised to `"Hz"`; any other spelling is stored verbatim. */
  setDetuneUnit(unit: string): void {
    const value = unit === 'Hertz' ? 'Hz' : unit;
    this.getXml().addAttribute(new Attribute('detuneUnit', value));
  }

  getDetuneUnit(): string {
    return this.getXml().getAttributeValue('detuneUnit') ?? '';
  }

  /**
   * Add a distribution of any family, after every entry already at its date. Its attributes
   * are written in the order of the family's table in `DISTRIBUTION`, each always but the
   * optional `seed`; a list's measurements follow as `<measurement value="…">` children, in the
   * order given.
   *
   * @returns the new entry's index. O(entries + measurements).
   */
  addDistribution(options: AddDistributionOptions): number {
    return matchKind(options, {
      uniform: (o) => this.addInstruction(DISTRIBUTION.uniform, o),
      gaussian: (o) => this.addInstruction(DISTRIBUTION.gaussian, o),
      triangular: (o) => this.addInstruction(DISTRIBUTION.triangular, o),
      brownian: (o) => this.addInstruction(DISTRIBUTION.brownian, o),
      compensatingTriangle: (o) => this.addInstruction(DISTRIBUTION.compensatingTriangle, o),
      list: (o) => {
        const index = this.addInstruction(DISTRIBUTION.list, o);
        appendMeasurements(this.entryAt(index).value, o.measurements);
        return index;
      },
    });
  }

  /**
   * The distribution at `index` as the options that would write it, the document as it stands,
   * or null where the entry is not a distribution of a known family or lacks an attribute its
   * options require. The entry is found as {@link distributionAt} finds it: an index past the
   * end reads the last one.
   *
   * A list's measurements are read with the renderer's own reader, which skips a
   * `<measurement>` without a value; every list {@link addDistribution} wrote survives it.
   * O(attributes + measurements).
   */
  getDistributionOptionsOf(index: number): AddDistributionOptions | null {
    const i = this.clampEntryIndex(index);
    if (i < 0) return null;
    const element = this.entryAt(i).value;
    const kind = distributionKindOf(element.getLocalName());
    if (kind === null) return null;
    const tagged = <K extends DistributionKind, O extends { readonly date: number }>(
      family: K,
      codec: InstructionCodec<O>,
    ): ({ readonly kind: K } & O) | null =>
      mapPresent(this.instructionOptionsOf(i, codec), (options) => ({ kind: family, ...options }));
    switch (kind) {
      case 'uniform':
        return tagged(kind, DISTRIBUTION.uniform);
      case 'gaussian':
        return tagged(kind, DISTRIBUTION.gaussian);
      case 'triangular':
        return tagged(kind, DISTRIBUTION.triangular);
      case 'brownian':
        return tagged(kind, DISTRIBUTION.brownian);
      case 'compensatingTriangle':
        return tagged(kind, DISTRIBUTION.compensatingTriangle);
      case 'list':
        return mapPresent(tagged(kind, DISTRIBUTION.list), (options) => ({
          ...options,
          measurements: measurementValues(element),
        }));
    }
  }

  /**
   * Patch the distribution at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written as
   * {@link addDistribution} writes it. Patching `date` re-sorts the map
   * ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false, writing nothing, where the entry is not a distribution of `patch.kind`.
   *   O(attributes), or O(entries²) when `date` is patched.
   */
  updateDistributionAt(index: number, patch: DistributionPatch): boolean {
    return matchKind(patch, {
      uniform: (p) => this.updateInstructionAt(index, DISTRIBUTION.uniform, p),
      gaussian: (p) => this.updateInstructionAt(index, DISTRIBUTION.gaussian, p),
      triangular: (p) => this.updateInstructionAt(index, DISTRIBUTION.triangular, p),
      brownian: (p) => this.updateInstructionAt(index, DISTRIBUTION.brownian, p),
      compensatingTriangle: (p) =>
        this.updateInstructionAt(index, DISTRIBUTION.compensatingTriangle, p),
      list: (p) => this.updateInstructionAt(index, DISTRIBUTION.list, p),
    });
  }

  /** {@link addDistribution} for a uniform distribution; a null `seed` writes none. */
  addDistributionUniform(
    date: number,
    lowerLimit: number,
    upperLimit: number,
    seed?: number | null,
  ): number {
    return this.addDistribution({
      kind: 'uniform',
      date,
      lowerLimit,
      upperLimit,
      seed: optional(seed),
    });
  }

  /** {@link addDistribution} for a gaussian distribution; a null `seed` writes none. */
  addDistributionGaussian(
    date: number,
    standardDeviation: number,
    lowerLimit: number,
    upperLimit: number,
    seed?: number | null,
  ): number {
    return this.addDistribution({
      kind: 'gaussian',
      date,
      standardDeviation,
      lowerLimit,
      upperLimit,
      seed: optional(seed),
    });
  }

  /** {@link addDistribution} for a triangular distribution; a null `seed` writes none. */
  addDistributionTriangular(
    date: number,
    lowerLimit: number,
    upperLimit: number,
    mode: number,
    lowerClip: number,
    upperClip: number,
    seed?: number | null,
  ): number {
    return this.addDistribution({
      kind: 'triangular',
      date,
      lowerLimit,
      upperLimit,
      mode,
      lowerClip,
      upperClip,
      seed: optional(seed),
    });
  }

  /** {@link addDistribution} for brownian noise; a null `seed` writes none. */
  addDistributionBrownianNoise(
    date: number,
    maxStepWidth: number,
    lowerLimit: number,
    upperLimit: number,
    millisecondsTimingBasis: number,
    seed?: number | null,
  ): number {
    return this.addDistribution({
      kind: 'brownian',
      date,
      maxStepWidth,
      lowerLimit,
      upperLimit,
      millisecondsTimingBasis,
      seed: optional(seed),
    });
  }

  /**
   * {@link addDistribution} for a compensating triangle; a negative `degreeOfCorrelation` is
   * written as 0, and a null `seed` writes none.
   */
  addDistributionCompensatingTriangle(
    date: number,
    degreeOfCorrelation: number,
    lowerLimit: number,
    upperLimit: number,
    lowerClip: number,
    upperClip: number,
    millisecondsTimingBasis: number,
    seed?: number | null,
  ): number {
    return this.addDistribution({
      kind: 'compensatingTriangle',
      date,
      degreeOfCorrelation,
      lowerLimit,
      upperLimit,
      lowerClip,
      upperClip,
      millisecondsTimingBasis,
      seed: optional(seed),
    });
  }

  /**
   * Add `list`, a `<distribution.list>` the caller built with its `<measurement>` children,
   * after every entry already at its date: `@date` and `@milliseconds.timingBasis` are
   * appended to its attributes in the list table's order, and the element itself becomes the
   * entry, so the caller's reference is to the map's element. {@link addDistribution} builds
   * the element instead.
   *
   * Precondition: `list` carries neither attribute.
   *
   * @returns the new entry's index. O(entries).
   */
  addDistributionList(date: number, list: Element, millisecondsTimingBasis: number): number {
    writeAttributes(list, DISTRIBUTION.list.attributes, { date, millisecondsTimingBasis });
    return this.insertElement({ key: date, value: list }, false);
  }

  /**
   * Read the distribution at `index`, together with the span it governs.
   *
   * Unlike the other maps' `getXDataOf`, the end date is the date of the **immediately
   * following entry** whatever it is, rather than of the next entry of the same kind. A
   * distribution is therefore ended by any element in the map, not only by another
   * distribution.
   *
   * The three ways this can fail are three different things, and
   * {@link renderImprecisionToMap} treats them differently, which is why they are named arms
   * of {@link DistributionEntryProblem} rather than one `null`. The predecessor a correlated
   * distribution hands over from is carried past a `notADistribution` entry unchanged, but is
   * *replaced* by an `unknownFamily` one.
   */
  distributionAt(index: number): Result<DistributionSpan, DistributionEntryProblem> {
    const i = this.clampEntryIndex(index);
    if (i < 0) return err({ kind: 'noEntry', index });

    // `clampEntryIndex` has already answered -1 for an empty map and pulled everything else
    // into range, so this is never null.
    const e = this.getElement(i);
    if (e === null) return err({ kind: 'noEntry', index });
    const localName = e.getLocalName();
    if (!localName.startsWith('distribution.')) return err({ kind: 'notADistribution', localName });

    return mapOk(parseDistribution(e), (distribution) => ({
      distribution,
      // The span ends at the next entry of ANY name, or at the end of time when there is
      // none — which is what `at(i + 1)` returning undefined says.
      endDate: this.getAllElements().at(i + 1)?.key ?? Number.MAX_VALUE,
    }));
  }

  /**
   * Perturb the rows of `notes` according to this map's domain and distributions: the timing
   * domain moves `milliseconds.date` and `milliseconds.date.end`, tone duration the end alone,
   * dynamics `velocity`, and tuning `tuning.offset`, which a row without one gets, appended as
   * `0.0`, before its offset is drawn.
   *
   * Offsets are **collected first and applied last**, and that two-phase structure is
   * required rather than stylistic: `shakeOffsets`/`shakeTimingOffsets` need to see all the
   * offsets sharing a millisecond date together, which is why `offsets` is keyed by that date
   * and why it can only run once collection has finished.
   *
   * An entry that is not a distribution leaves {@link Predecessor} standing, so the *next*
   * correlated distribution still gets a valid handover partner and the sequence does not
   * restart. See {@link distributionAt} for the one kind of failure that does replace the
   * predecessor.
   *
   * The timing basis is the grid the random sequence is indexed on; {@link resolveTimingBasis}
   * derives one where the document declares none.
   *
   * `shakePolyphonicPart` addresses simultaneous notes: without it every note of a chord
   * receives the same offset and the chord stays mechanically together, so shaking re-rolls
   * all but one of them. The timing variant additionally keeps notes of the *same pitch* on
   * the same offset, since two voices sounding one pitch must not separate into a flam.
   *
   * See the class doc's randomness contract before changing any control flow here: the
   * `continue`s, the deferred `pendingDurations` pass, and the handover calls each
   * correspond to a specific number of draws from the sequence. Every call takes the next
   * stream ordinal from `ctx` (RULE F7), whether or not it draws.
   *
   * Postcondition: the rows of `notes`, in order, with only the domain's slots and `appended`
   * changed. O(entries + rows), plus the providers' draws.
   */
  renderImprecision(
    notes: PerformedNotes,
    shakePolyphonicPart: boolean,
    ctx?: RenderContext,
  ): PerformedNotes {
    const ordinal = ImprecisionMap.streamOrdinal(ctx);
    if (this.size() === 0) return notes;

    let domain: number;
    switch (this.getDomain()) {
      case 'timing':
        domain = ImprecisionMap.TIMING;
        break;
      case 'dynamics':
        domain = ImprecisionMap.DYNAMICS;
        break;
      case 'toneduration':
        domain = ImprecisionMap.TONEDURATION;
        break;
      case 'tuning':
        domain = ImprecisionMap.TUNING;
        break;
      default:
        return notes;
    }

    // One revision a row: a tuning offset is appended before its drawn value is written.
    const out = reviseAll(notes);
    const pendingDurations: { endDate: number; msDateEnd: number; row: number }[] = [];
    const offsets: Offsets = new Map();
    let row = 0;
    let predecessor: Predecessor | null = null;
    let random: RandomNumberProvider | null = null;

    for (let impIndex = 0; impIndex < this.size(); ++impIndex) {
      const entry = this.distributionAt(impIndex);
      if (!entry.ok) {
        // What each kind of unusable entry leaves the next correlated distribution to hand
        // over from: an unknown family REPLACES the predecessor, the other two do not.
        predecessor = matchKind(entry.error, {
          noEntry: () => predecessor,
          notADistribution: () => predecessor,
          unknownFamily: (e) => ({ timingBasisMs: e.millisecondsTimingBasis }),
        });
        continue;
      }
      const { distribution, endDate } = entry.value;

      // A `seed` in the MPM always wins (RULE F7); `options.seed` supplies one only where
      // the MPM supplies none. With neither, the provider keeps its constructor's
      // Math.random() seed.
      const optionSeed =
        distribution.seed === null && ctx?.options.seed !== undefined
          ? deriveSeed(ctx.options.seed, ordinal, impIndex)
          : null;

      random = providerFor(distribution, random, predecessor, optionSeed);

      // Don't move `optionSeed` down here. `setSeed` CLEARS the series, and for a correlated
      // family or a list that is the values themselves, so a seed applied this late renders
      // NaN. `@seed` keeps that behaviour deliberately — PARITY.md IMP1.
      if (distribution.seed !== null) random.setSeed(distribution.seed);

      const timingBasisMs = resolveTimingBasis(distribution, domain === ImprecisionMap.TIMING);

      // Only now, after the handover above has read the *previous* distribution's resolved
      // basis: the order of these two statements is the handover.
      predecessor = { timingBasisMs };

      for (; row < out.length; ++row) {
        // `row` is a cursor that survives the distribution loop around this one, and the
        // `break` below leaves the row that ended this span for the next distribution.
        const revision = elementAt(out, row, 'imprecision target');
        const note = revision.row;

        if (note.date < distribution.startDate) continue;

        if (note.date >= endDate) break;

        const msDateAtt = note.millisecondsDate;
        if (msDateAtt === null) continue;

        let msDate: number;
        let offset: Offset;

        switch (domain) {
          case ImprecisionMap.TIMING: {
            msDate = msDateAtt.value;
            offset = {
              key: random.getValue(msDate / timingBasisMs),
              row,
              slot: 'millisecondsDate',
              base: msDate,
            };

            const msEndAtt = note.millisecondsDateEnd;
            if (msEndAtt !== null)
              pendingDurations.push({ endDate: msEndAtt.value, msDateEnd: msEndAtt.value, row });
            break;
          }
          case ImprecisionMap.TONEDURATION: {
            const msEndAtt = note.millisecondsDateEnd;
            if (msEndAtt === null) continue;
            msDate = msEndAtt.value;
            offset = {
              key: random.getValue(msDate / timingBasisMs),
              row,
              slot: 'millisecondsDateEnd',
              base: msDate,
            };
            break;
          }
          case ImprecisionMap.DYNAMICS: {
            if (note.velocity === null) continue;
            msDate = msDateAtt.value;
            offset = {
              key: random.getValue(msDate / timingBasisMs),
              row,
              slot: 'velocity',
              base: note.velocity.value,
            };
            break;
          }
          case ImprecisionMap.TUNING: {
            msDate = msDateAtt.value;
            const index = msDate / timingBasisMs;
            let tuning = note.tuningOffset;
            if (tuning === null) {
              tuning = spelledAs('0.0');
              revision.append('tuningOffset', tuning);
            }
            offset = { key: random.getValue(index), row, slot: 'tuningOffset', base: tuning.value };
            break;
          }
          default:
            continue;
        }

        ImprecisionMap.addToOffsetsMap(offsets, msDate, offset);
      }

      // Offset the milliseconds.date.end values: drain the leading run of pending durations
      // that end inside this distribution's span, stopping at the first that does not. The
      // order entries are consumed in is part of the randomness contract — it is what the
      // RandomNumberProvider's call sequence is made of.
      let drained = 0;
      for (const pd of pendingDurations) {
        if (pd.endDate >= endDate) break;

        const msDate = pd.msDateEnd;
        const endIndex = msDate / timingBasisMs;
        const offset: Offset = {
          key: random.getValue(endIndex),
          row: pd.row,
          slot: 'millisecondsDateEnd',
          base: msDate,
        };
        ImprecisionMap.addToOffsetsMap(offsets, msDate, offset);

        ++drained;
      }
      if (drained > 0) pendingDurations.splice(0, drained);
    }

    if (shakePolyphonicPart) {
      const draws = shakeDraws(ctx, ordinal);
      // Pitch is a fact of the score, which no edit here changes.
      if (domain === ImprecisionMap.TIMING)
        ImprecisionMap.shakeTimingOffsets(offsets, draws, notes);
      else ImprecisionMap.shakeOffsets(offsets, draws);
    }

    ImprecisionMap.addOffsetsToRows(offsets, domain, out);
    return doneAll(out);
  }

  /**
   * The ordinal of this call's random streams, read once per call, before anything can return
   * early, so it counts calls rather than distributions: `impIndex` distinguishes the
   * distributions within one map, this distinguishes the maps within one render, and the pair is
   * unique per RandomNumberProvider. Order-dependent by design — for identical input and options
   * the call order is fixed, so the derived seeds reproduce.
   */
  private static streamOrdinal(ctx: RenderContext | undefined): number {
    return ctx !== undefined ? ctx.streamOrdinal++ : 0;
  }

  /**
   * What the pass does for a map the scope does not have: take the call's random stream ordinal
   * (RULE F7), so every later call draws the streams it would have, and render nothing.
   *
   * Postcondition: `ctx.streamOrdinal`, when `ctx` is given, is one higher.
   */
  skipImprecision(ctx?: RenderContext): void {
    ImprecisionMap.streamOrdinal(ctx);
  }

  private static addToOffsetsMap(
    offsetsMap: Offsets,
    millisecondsDate: number,
    offset: Offset,
  ): void {
    let list = offsetsMap.get(millisecondsDate);
    if (list === undefined) {
      list = [];
      list.push(offset);
      offsetsMap.set(millisecondsDate, list);
    } else {
      list.push(offset);
    }
  }

  private static shakeOffsets(offsets: Offsets, draws: ShakeDraws): void {
    for (const [, entries] of offsets) {
      if (entries.length < 2) continue;

      const keepOffset = Math.floor(draws.unit() * entries.length);

      for (const [i, entry] of entries.entries()) {
        if (i === keepOffset) continue;

        entry.key = ImprecisionMap.shake(entry.key, draws.seed());
      }
    }
  }

  private static shakeTimingOffsets(
    offsets: Offsets,
    draws: ShakeDraws,
    rows: PerformedNotes,
  ): void {
    const pitchOf = (entry: Offset): number | null =>
      elementAt(rows, entry.row, 'shaken row').pitch;
    for (const [, entries] of offsets) {
      if (entries.length < 2) continue;

      const keepOffset = Math.floor(draws.unit() * entries.length);
      const pitchOffsetTuplet = new Map<number, number>();

      // The kept entry defines the offset for its pitch, so it is filed before the others are
      // looked up against it.
      const keeper = elementAt(entries, keepOffset, 'shake keeper');
      const keeperPitch = pitchOf(keeper);
      if (keeperPitch !== null) pitchOffsetTuplet.set(keeperPitch, keeper.key);

      for (const [i, entry] of entries.entries()) {
        if (i === keepOffset) continue;

        const pitch = pitchOf(entry);
        if (pitch !== null) {
          const existingOffset = pitchOffsetTuplet.get(pitch);
          if (existingOffset !== undefined) {
            entry.key = existingOffset;
            continue;
          }
        }

        entry.key = ImprecisionMap.shake(entry.key, draws.seed());

        if (pitch !== null) pitchOffsetTuplet.set(pitch, entry.key);
      }
    }
  }

  /**
   * Re-roll one offset into a nearby but different value, so that simultaneous notes do
   * not all move together.
   *
   * The replacement is drawn from a triangular distribution spanning the offset and half
   * of it, with the mode at the halved end — so the shaken value stays on the same side
   * of zero and is biased towards being smaller in magnitude, never larger. The two
   * branches exist because a triangular distribution needs its limits in ascending order,
   * and which of `offset` and `offset * 0.5` is the smaller flips with the sign.
   */
  private static shake(offset: number, seed: number | null): number {
    const of_ = offset * 0.5;
    const triangle =
      offset < 0.0
        ? RandomNumberProvider.createRandomNumberProvider_triangularDistribution(
            offset,
            of_,
            of_,
            offset,
            of_,
          )
        : RandomNumberProvider.createRandomNumberProvider_triangularDistribution(
            of_,
            offset,
            offset,
            of_,
            offset,
          );
    if (seed !== null) triangle.setSeed(seed);
    return triangle.getValue(0);
  }

  /**
   * Apply the collected offsets to the slots they were paired with, each in place. In the timing
   * domain the result is floored at 0 — a negative offset on an early note must not produce a
   * negative timestamp — while the other domains are left unclamped, so velocity and tuning may
   * legitimately leave their nominal ranges here and be clamped later by the MIDI export.
   */
  private static addOffsetsToRows(
    offsets: Offsets,
    domain: number,
    rows: readonly Revision[],
  ): void {
    for (const [, entries] of offsets) {
      for (const entry of entries) {
        const value =
          domain === ImprecisionMap.TIMING
            ? Math.max(0.0, entry.base + entry.key)
            : entry.base + entry.key;
        elementAt(rows, entry.row, 'offset row').set(entry.slot, computed(value));
      }
    }
  }

  /**
   * {@link renderImprecision} on the tree: `map` read into a table, perturbed and written back,
   * for a map that is not a part render's table. A null map takes its stream ordinal and is left
   * alone.
   */
  renderImprecisionToMap(
    map: GenericMap | null,
    shakePolyphonicPart: boolean,
    ctx?: RenderContext,
  ): void {
    if (map === null) {
      this.skipImprecision(ctx);
      return;
    }
    writePerformedNotes(this.renderImprecision(readPerformedNotes(map), shakePolyphonicPart, ctx));
  }

  static renderImprecisionToMap(
    map: GenericMap | null,
    imprecisionMap: ImprecisionMap | null,
    shakePolyphonicPart: boolean,
    ctx?: RenderContext,
  ): void {
    if (imprecisionMap !== null)
      imprecisionMap.renderImprecisionToMap(map, shakePolyphonicPart, ctx);
  }
}
