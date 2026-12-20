/**
 * The imprecision pass: an `imprecisionMap.*` read from its record, and the performed notes
 * perturbed by the distributions it holds.
 *
 * There is one map per domain, and the domain is the map's own local name
 * (`imprecisionMap.timing`, `.dynamics`, `.toneduration`, `.tuning`). Each domain perturbs a
 * different slot, which is why {@link renderImprecision} switches on it in two places: once to
 * pick the source slot and once to decide whether the result needs clamping.
 *
 * RANDOMNESS CONTRACT — read before changing anything in this file.
 * {@link RandomNumberProvider} is a deterministic sequence, not a stream of independent
 * samples: correlated distributions (brownian noise, compensating triangle) derive each value
 * from the previous one, and `getValue(index)` is what advances that state. Consequently the
 * number and order of `getValue` calls is part of the output. One extra draw, one skipped draw,
 * or two draws swapped desynchronises the whole sequence and every subsequent value changes. So
 * the `continue`s that skip an entry must keep skipping its draw, the deferred
 * `pendingDurations` pass must stay after the main loop rather than being folded into it, and
 * the handover between successive correlated distributions ({@link handoverValue} /
 * {@link applyHandover}, which draw exactly once) must keep its position. Output is
 * nondeterministic by design where no `seed` is given, which is why this map is exempt from
 * byte comparison — so the test suite will *not* catch a desync here. Reason it through instead.
 *
 * Port of meico.mpm.elements.maps.ImprecisionMap's reading and rendering.
 */
import { RandomNumberProvider } from '../../supplementary/RandomNumberProvider.js';
import {
  elementAt,
  err,
  mapOk,
  mapPresent,
  matchKind,
  withNext,
  type Result,
} from '../../prelude/index.js';
import type { MapRecord } from '../record/document.js';
import { localNameOf, orderedEntriesOf } from '../record/view.js';
import {
  distributionOf,
  minAndMaxOfDistributionList,
  type Distribution,
  type UnknownDistributionFamily,
} from '../elements/maps/data/distribution.js';
import { deriveSeed, type RenderContext } from '../RenderOptions.js';
import { doneAll, revise, type PerformedNotes, type Revision } from './performedNotes.js';

const TIMING = 1;
const DYNAMICS = 2;
const TONEDURATION = 3;
const TUNING = 4;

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

/** One distribution together with the stretch of the timeline it governs. */
export interface DistributionSpan {
  readonly distribution: Distribution;
  /**
   * The date of the immediately following entry, whatever kind of entry that is, or
   * `Number.MAX_VALUE` for the last one. See {@link readImprecisionInstructions}.
   */
  readonly endDate: number;
}

/** Why an entry of an imprecision map yields no {@link DistributionSpan}. */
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
 * {@link ImprecisionMap.renderImprecision}. A list is left unseeded: it indexes its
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

  const ddMsDateEnd = next.millisecondsDate;
  if (ddMsDateEnd === null) return null;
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

/** An `imprecisionMap.*` as the imprecision pass reads it. */
export interface ImprecisionInstructions {
  /** The domain the map's local name names after its first dot; null where it names none. */
  readonly domain: string | null;
  /** Per indexed entry, in order, its distribution and span, or why it has none. */
  readonly entries: readonly Result<DistributionSpan, DistributionEntryProblem>[];
}

/**
 * `map` read as the imprecision pass reads it: each indexed entry's distribution, in force until
 * the next entry of any kind, the last until the end of time. O(entries).
 */
export function readImprecisionInstructions(map: MapRecord): ImprecisionInstructions {
  return {
    domain: map.localName.split('.').at(1) ?? null,
    entries: withNext(orderedEntriesOf(map)).map(
      ([{ instruction }, next]): Result<DistributionSpan, DistributionEntryProblem> =>
        instruction.kind === 'distribution'
          ? mapOk(distributionOf(instruction), (distribution) => ({
              distribution,
              endDate: next === null ? Number.MAX_VALUE : next.date,
            }))
          : err({ kind: 'notADistribution', localName: localNameOf(instruction) }),
    ),
  };
}

/**
 * The ordinal of this call's random streams, read once per call, before anything can return
 * early, so it counts calls rather than distributions: `impIndex` distinguishes the
 * distributions within one map, this distinguishes the maps within one render, and the pair is
 * unique per RandomNumberProvider. Order-dependent by design — for identical input and options
 * the call order is fixed, so the derived seeds reproduce.
 */
function streamOrdinal(ctx: RenderContext | undefined): number {
  return ctx !== undefined ? ctx.streamOrdinal++ : 0;
}

/**
 * What the pass does for a map the scope does not have: take the call's random stream ordinal
 * (RULE F7), so every later call draws the streams it would have, and render nothing.
 *
 * Postcondition: `ctx.streamOrdinal`, when `ctx` is given, is one higher.
 */
export function skipImprecision(ctx?: RenderContext): void {
  streamOrdinal(ctx);
}

/**
 * Perturb the rows of `notes` according to the map's domain and distributions: the timing
 * domain moves `milliseconds.date` and `milliseconds.date.end`, tone duration the end alone,
 * dynamics `velocity`, and tuning `tuning.offset`, drawn from 0 for a row without one.
 *
 * Offsets are **collected first and applied last**, and that two-phase structure is
 * required rather than stylistic: `shakeOffsets`/`shakeTimingOffsets` need to see all the
 * offsets sharing a millisecond date together, which is why `offsets` is keyed by that date
 * and why it can only run once collection has finished.
 *
 * An entry that is not a distribution leaves {@link Predecessor} standing, so the *next*
 * correlated distribution still gets a valid handover partner and the sequence does not
 * restart. An unknown `distribution.*` family is the one entry that does replace the predecessor.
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
 * Postcondition: the rows of `notes`, in order, with only the domain's slots changed.
 * O(entries + rows), plus the providers' draws.
 */
export function renderImprecision(
  notes: PerformedNotes,
  instructions: ImprecisionInstructions,
  shakePolyphonicPart: boolean,
  ctx?: RenderContext,
): PerformedNotes {
  const ordinal = streamOrdinal(ctx);
  if (instructions.entries.length === 0) return notes;

  let domain: number;
  switch (instructions.domain) {
    case 'timing':
      domain = TIMING;
      break;
    case 'dynamics':
      domain = DYNAMICS;
      break;
    case 'toneduration':
      domain = TONEDURATION;
      break;
    case 'tuning':
      domain = TUNING;
      break;
    case null:
    default:
      return notes;
  }

  // One revision a row, which the drawn offsets are written through.
  const out = notes.map(revise);
  const pendingDurations: { endDate: number; msDateEnd: number; row: number }[] = [];
  const offsets: Offsets = new Map();
  let row = 0;
  let predecessor: Predecessor | null = null;
  let random: RandomNumberProvider | null = null;

  for (let impIndex = 0; impIndex < instructions.entries.length; ++impIndex) {
    const entry = elementAt(instructions.entries, impIndex, 'imprecision entry');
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

    const timingBasisMs = resolveTimingBasis(distribution, domain === TIMING);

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
        case TIMING: {
          msDate = msDateAtt;
          offset = {
            key: random.getValue(msDate / timingBasisMs),
            row,
            slot: 'millisecondsDate',
            base: msDate,
          };

          const msEndAtt = note.millisecondsDateEnd;
          if (msEndAtt !== null)
            pendingDurations.push({ endDate: msEndAtt, msDateEnd: msEndAtt, row });
          break;
        }
        case TONEDURATION: {
          const msEndAtt = note.millisecondsDateEnd;
          if (msEndAtt === null) continue;
          msDate = msEndAtt;
          offset = {
            key: random.getValue(msDate / timingBasisMs),
            row,
            slot: 'millisecondsDateEnd',
            base: msDate,
          };
          break;
        }
        case DYNAMICS: {
          if (note.velocity === null) continue;
          msDate = msDateAtt;
          offset = {
            key: random.getValue(msDate / timingBasisMs),
            row,
            slot: 'velocity',
            base: note.velocity,
          };
          break;
        }
        case TUNING: {
          msDate = msDateAtt;
          const index = msDate / timingBasisMs;
          // An entry without a tuning offset is in tune, and its offset is drawn from 0.
          const tuning = note.tuningOffset === null ? 0 : note.tuningOffset;
          offset = { key: random.getValue(index), row, slot: 'tuningOffset', base: tuning };
          break;
        }
        default:
          continue;
      }

      addToOffsetsMap(offsets, msDate, offset);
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
      addToOffsetsMap(offsets, msDate, offset);

      ++drained;
    }
    if (drained > 0) pendingDurations.splice(0, drained);
  }

  if (shakePolyphonicPart) {
    const draws = shakeDraws(ctx, ordinal);
    // Pitch is a fact of the score, which no edit here changes.
    if (domain === TIMING) shakeTimingOffsets(offsets, draws, notes);
    else shakeOffsets(offsets, draws);
  }

  addOffsetsToRows(offsets, domain, out);
  return doneAll(out);
}

function addToOffsetsMap(offsetsMap: Offsets, millisecondsDate: number, offset: Offset): void {
  let list = offsetsMap.get(millisecondsDate);
  if (list === undefined) {
    list = [];
    list.push(offset);
    offsetsMap.set(millisecondsDate, list);
  } else {
    list.push(offset);
  }
}

function shakeOffsets(offsets: Offsets, draws: ShakeDraws): void {
  for (const [, entries] of offsets) {
    if (entries.length < 2) continue;

    const keepOffset = Math.floor(draws.unit() * entries.length);

    for (const [i, entry] of entries.entries()) {
      if (i === keepOffset) continue;

      entry.key = shake(entry.key, draws.seed());
    }
  }
}

function shakeTimingOffsets(offsets: Offsets, draws: ShakeDraws, rows: PerformedNotes): void {
  const pitchOf = (entry: Offset): number | null => elementAt(rows, entry.row, 'shaken row').pitch;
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

      entry.key = shake(entry.key, draws.seed());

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
function shake(offset: number, seed: number | null): number {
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
 * Apply the collected offsets to the slots they were paired with. In the timing
 * domain the result is floored at 0 — a negative offset on an early note must not produce a
 * negative timestamp — while the other domains are left unclamped, so velocity and tuning may
 * legitimately leave their nominal ranges here and be clamped later by the MIDI export.
 */
function addOffsetsToRows(offsets: Offsets, domain: number, rows: readonly Revision[]): void {
  for (const [, entries] of offsets) {
    for (const entry of entries) {
      const value =
        domain === TIMING ? Math.max(0.0, entry.base + entry.key) : entry.base + entry.key;
      elementAt(rows, entry.row, 'offset row').set(entry.slot, value);
    }
  }
}
