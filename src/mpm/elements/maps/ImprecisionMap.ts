import { Attribute, Element } from '../../../xml/XomTypes.js';
import {
  andThen,
  elementAt,
  err,
  mapPresent,
  matchKind,
  ok,
  optional,
  type Result,
} from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { DISTRIBUTION_TABLES } from '../../record/tables.js';
import { appendMeasurements, measurementValues } from './data/distribution.js';
import { distributionKindOf, type DistributionKind } from '../../data/distribution.js';
import { writeAttributes } from '../../../xml/attributeTable.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import {
  readImprecisionInstructions,
  renderImprecision,
  skipImprecision,
  type DistributionEntryProblem,
  type DistributionSpan,
  type ImprecisionInstructions,
} from '../../render/imprecision.js';
import type { RenderContext } from '../../RenderOptions.js';

export {
  providerFor,
  resolveTimingBasis,
  type DistributionEntryProblem,
  type DistributionSpan,
  type Predecessor,
} from '../../render/imprecision.js';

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

/**
 * Each family's element (`DISTRIBUTION_TABLES`): its attributes named once, in the order
 * written, which is meico's. Total over {@link DistributionKind}.
 */
const DISTRIBUTION: {
  readonly [K in DistributionKind]: InstructionCodec<DistributionAttributes<K>>;
} = DISTRIBUTION_TABLES;

/**
 * An MPM `imprecisionMap`: deliberate human inaccuracy — notes that land slightly early
 * or late, louder or softer, longer or shorter, or slightly out of tune.
 *
 * There is one map per **domain**, and the domain is encoded in the element's own local
 * name (`imprecisionMap.timing`, `.dynamics`, `.toneduration`, `.tuning`), not in an
 * attribute. This class edits the element; the pass that perturbs the notes reads it as a
 * record (`render/imprecision.ts`, whose randomness contract binds every change to it).
 *
 * Port of meico.mpm.elements.maps.ImprecisionMap
 */
export class ImprecisionMap extends GenericMap {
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
   * {@link renderImprecision} treats them differently, which is why they are named arms
   * of {@link DistributionEntryProblem} rather than one `null`. The predecessor a correlated
   * distribution hands over from is carried past a `notADistribution` entry unchanged, but is
   * *replaced* by an `unknownFamily` one.
   */
  distributionAt(index: number): Result<DistributionSpan, DistributionEntryProblem> {
    const i = this.clampEntryIndex(index);
    if (i < 0) return err({ kind: 'noEntry', index });
    return elementAt(this.instructions().entries, i, 'imprecision entry');
  }

  /**
   * Perturb the rows of `notes` by this map's distributions (`renderImprecision`); every call
   * takes the next stream ordinal from `ctx` (RULE F7), whether or not it draws.
   * O(entries + rows), plus the providers' draws.
   */
  renderImprecision(
    notes: PerformedNotes,
    shakePolyphonicPart: boolean,
    ctx?: RenderContext,
  ): PerformedNotes {
    return renderImprecision(notes, this.instructions(), shakePolyphonicPart, ctx);
  }

  /** This map read as the imprecision pass reads it. O(entries). */
  private instructions(): ImprecisionInstructions {
    return readImprecisionInstructions(this.renderReading().map);
  }

  /**
   * What the pass does for a map the scope does not have: take the call's random stream ordinal
   * (RULE F7), so every later call draws the streams it would have, and render nothing.
   *
   * Postcondition: `ctx.streamOrdinal`, when `ctx` is given, is one higher.
   */
  skipImprecision(ctx?: RenderContext): void {
    skipImprecision(ctx);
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
    writePerformedNotes(
      map,
      this.renderImprecision(readPerformedNotes(map), shakePolyphonicPart, ctx),
    );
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
