/**
 * Ornament atoms and their RESOLVED PERFORMED EFFECT.
 *
 * Price the resolved performed effect, never the attribute tuple.
 * `<ornament>@scale` multiplies both endpoints of the `<dynamicsGradient>` before anything is
 * performed, so the compared object is the pair `(from·scale, to·scale)` — two encodings of one
 * performed ramp (`from="-20" scale="1"` against `from="-10" scale="2"`) must compare equal.
 *
 * Every fact below was measured through `Performance.perform` rather than read off the map
 * classes, and is pinned by a differential test that performs two documents and compares the
 * notes (after a map-level probe produced a false no-op claim).
 *
 * ## `@scale` defaults to 0 and gates HALF the ornament
 *
 * `getOrnamentDataOf` reads an absent `@scale` as `0.0`, and `DynamicsGradient.apply` multiplies both
 * endpoints by it — so an `<ornament>` with no `@scale` performs no dynamics at all while its
 * `<temporalSpread>` applies in full. Contrast accentuation, where `accentuationPattern@scale` is
 * MANDATORY: absent, the whole instruction is skipped. Same attribute name, two dispositions.
 *
 * ## `@transition.to` defaults to `@transition.from`, NOT to 0
 *
 * The `DynamicsGradient` constructor reads
 * `if (att2 === null) this.transitionTo = this.transitionFrom`. A def carrying only
 * `transition.from="-20"` performs a FLAT ramp — measured 80/80/80 on three notes at velocity
 * 100, where a `-20 → 0` reading predicts 80/90/100. The common encoding rather than a corner:
 * `DynamicsGradient.generateXML` omits `transition.to` whenever it equals `transition.from`.
 *
 * ## The ramp distributes over the POOL, not over score time
 *
 * The pool is the notes at the ornament's own date, or the notes an explicit `@note.order` id
 * list names — measured, an id list reaches notes at OTHER dates and orders the ramp by the
 * list, while the note sharing the ornament's date is left alone unless the list names it (or
 * a note in unison with it: notes of one pitch at one date share one slot of the pool,
 * PARITY.md §1, "A doubled note is struck once"). A single-slot pool performs `transition.to`
 * (the single-chord branch of `DynamicsGradient.apply`), measured at 120 from a −20 → +20
 * gradient on velocity 100.
 *
 * {@link OrnamentAtom.poolBound} is therefore an UPPER BOUND and not a size: an id naming no
 * note contributes nothing (measured), so a list of length L gives a performed pool of size ≤ L.
 * At L = 1 the conclusion survives both worlds — pool 1 performs `transition.to` alone, pool 0
 * performs nothing — so `@transition.from` is not priced either way. At L > 1 and for every
 * date-pooled ornament the size needs an MSM, and both endpoints are priced, which is the
 * conservative direction.
 *
 * ## An `<ornament>` is v2- or v3-SHAPED, and the shape decides which engine runs
 *
 * `generatesNotes` fires on a pool with a usable `<note>` (one the renderer's pool reader keeps),
 * on the mere PRESENCE of `@repetitions` (any value, the schema default `0` included), or on the
 * v3 `note.order` grammar `[ … ]` / `|: … :|`. `@noteid` alone does not fire it. A v3-shaped
 * ornament leaves the v2 transformer path entirely for `ornamentInstantiation`, and one with no
 * `@note.order` at all is SKIPPED — measured, adding
 * `repetitions="0"` takes an ornament from 80/100/120 to 100/100/100. So the shape is carried on
 * the atom, and a skipped ornament yields no atom at all.
 *
 * ## The frame is read in the generation the spread is written in, whatever the shape
 *
 * A v3 spread on a v2-shaped ornament is resolved against its principal and run through the v2
 * engine, so it performs what its v2 twin performs. The shape decides which engine runs; the
 * spread's own source decides how its frame is read.
 *
 * ## An unresolvable value is `⊥`, not a skip, where the renderer POISONS
 *
 * the design requires a finite guard on every numeric read and routes unusable values to
 * skip-and-report. Measured, the renderer does not skip for the numbers it reads with
 * `parseFloat`: `scale="abc"` makes `ornament.dynamics` NaN and the fold writes velocity NaN onto
 * every note in the pool, and a v2 `frameLength="abc"` writes date.perf NaN — the condition,
 * priced at `⊥` because the note vanishes from the MIDI export. Such a value takes `⊥`
 * (`renderer-error`) exactly where the renderer's own arithmetic turns it into a non-finite
 * velocity or onset, which for the gradient endpoints and `@intensity` depends on whether the
 * pool holds one chord. The rest take the renderer's own fallback: `parseOrnamentRepetitions`
 * reports and returns 0, `readPerformedFrame` reports and applies the v3 default. A departure from
 * the wording where its route would price a note-destroying document at zero.
 *
 * ## The style is carried, and a failed switch behaves differently per SCOPE
 *
 * `OrnamentationMap.apply` assigns `style = localHeader.getStyleDef(…)` UNCONDITIONALLY when a
 * local header exists, so a failed lookup overwrites the carried style with null; with no local
 * header that assignment never runs and the guarded global lookup fires only while `style` is
 * still null. `Part.readFrom` creates a header for every part and `Dated.addMap`
 * binds the local slot to it, so part-local maps always take the first branch and maps in
 * `<global>` always take the second — the hazard class in a fifth shape. Two measured
 * consequences, both reproduced here:
 *
 * - a `<style>` naming a style that does not exist SKIPS every later ornament in a part-local
 *   map and changes nothing in a global one;
 * - in a global map every `<style>` after the first successful one is IGNORED OUTRIGHT, valid or
 *   not — switching S → T leaves T's ornaments performing S.
 *
 * ## An ornament before the map's first `<style>` is skipped entirely
 *
 * The style is tracked *while walking*, so an ornament with no style in scope cannot resolve
 * its def and performs nothing — the disposition, and the opposite of articulation's, where an
 * atom's inline modifiers survive an unresolvable name. An ornament naming an unknown def
 * likewise performs nothing.
 */
import type { Element } from '../xml/XomTypes.js';
import { attribute } from '../xml/tree.js';
import { ORNAMENTATION_MAP, ORNAMENTATION_STYLE } from '../mpm/names.js';
import { readAttributeValue, readParsed } from '../mpm/read/attributes.js';
import { readPerformedFrame, v3OffsetOnFrameClock } from '../mpm/read/frame.js';
import {
  ABSENT_ORNAMENT_SCALE,
  hasV3NoteOrderGrammar,
  noteOrderList,
  performedTransformer,
  readGradientEndpoints,
  readNoteOrderText,
  readOrnamentScale,
  readSpreadIntensity,
} from '../mpm/read/ornament.js';
import { parseOrnamentRepetitions, readOrnamentNotePool } from '../mpm/read/ornamentPool.js';
import type { TemporalDomain } from '../mpm/read/temporalValue.js';
import { findStyleDef } from '../mpm/read/styleScope.js';
import type { MpmEnvironment } from '../mpm/read/mpmTree.js';
import { assertSpanEndRule } from './spanEnds.js';
import { bottom, valued, type Valued } from './values.js';
import { resolutionAt, type OrderedMapView } from './mapView.js';

/** `@scale`'s default of 0.0 — and the reason half an unscaled ornament is inert. */
export const DEFAULT_ORNAMENT_SCALE = ABSENT_ORNAMENT_SCALE;

/** Which engine the renderer runs this ornament through (`generatesNotes`). */
export type OrnamentShape = 'v2' | 'v3';

/** The three v3 time domains, and the two a v2 frame can be in. */
export type FrameDomain = TemporalDomain;

/** The performed dynamics ramp: both endpoints already multiplied by `@scale`. */
export interface PerformedGradient {
  readonly from: number;
  readonly to: number;
}

/**
 * The performed temporal frame: its start in `startDomain`, its length in `domain`.
 *
 * The two domains differ only on a v3 frame whose offset the renderer uses on the clock of a
 * length in another domain: `frame.offset="360ticks" frameLength="50%"` starts 360 ticks in and
 * spans half the principal. An offset the renderer drops ({@link v3OffsetOnFrameClock}) reads
 * as a start of 0 in the length's domain.
 */
export interface PerformedSpread {
  /** `@frame.start`, or the v3 `@frame.offset` that supersedes it, as performed. */
  readonly frameStart: number;
  readonly frameLength: number;
  readonly intensity: number;
  /** The length's domain, and the frame's own: the span the notes are spread over. */
  readonly domain: FrameDomain;
  readonly startDomain: FrameDomain;
  /** Which reading produced these numbers — a structural difference as well as a numeric one. */
  readonly source: OrnamentShape;
}

/** The neutral frame: measured to perform identically to an absent `<temporalSpread>`. */
export const NEUTRAL_SPREAD: PerformedSpread = {
  frameStart: 0,
  frameLength: 0,
  intensity: 1,
  domain: 'ticks',
  startDomain: 'ticks',
  source: 'v2',
};

/** What `@note.order` says, once classified. */
export type NoteOrderKind = 'ascending' | 'descending' | 'id-list' | 'v3-grammar';

export interface OrnamentAtom {
  readonly dateTicks: number;
  /** `xml:id`, the aligner's identity pin. */
  readonly id: string | null;
  readonly nameRef: string | null;
  readonly shape: OrnamentShape;
  /** `@scale`, defaulting to 0 — carried for the report, never priced on its own. */
  readonly scale: number;
  /** `@note.order` exactly as written, or null. */
  readonly noteOrder: string | null;
  readonly noteOrderKind: NoteOrderKind | null;
  /**
   * An id list's entries as the renderer reads them (`noteOrderList`), each once, in the order
   * of first mention: the order the pool is struck in. Null for every other kind.
   */
  readonly noteOrderIds: readonly string[] | null;
  /** An UPPER BOUND on the performed pool, from an explicit id list; null where it needs an MSM. */
  readonly poolBound: number | null;
  /** `@repetitions`; the group plays `repetitions + 1` times (D9). `-1` fills the frame. */
  readonly repetitions: number;
  /** Whether the attribute is PRESENT, which is what gates the v3 engine — not its value. */
  readonly repetitionsPresent: boolean;
  /** Null where the def carries no `<dynamicsGradient>` — a genuine neutral. */
  readonly gradient: Valued<PerformedGradient> | null;
  /** Null where the def carries no `<temporalSpread>` — likewise a genuine neutral. */
  readonly spread: Valued<PerformedSpread> | null;
}

export interface OrnamentAtomNote {
  readonly kind:
    | 'no-style-in-scope'
    | 'unresolved-def'
    | 'style-switch-ignored'
    | 'style-switch-cancels'
    | 'scale-zero'
    | 'scale-unusable'
    | 'frame-unusable'
    | 'repetitions-unusable'
    | 'v3-shape-skipped'
    | 'v3-shape'
    | 'pool-size-unknown';
  readonly dateTicks: number;
  readonly detail: string;
}

export interface OrnamentAtoms {
  readonly atoms: readonly OrnamentAtom[];
  readonly notes: readonly OrnamentAtomNote[];
}

/** What `@note.order` says, as the renderer reads it. */
interface NoteOrder {
  readonly kind: NoteOrderKind;
  readonly ids: readonly string[] | null;
  readonly poolBound: number | null;
}

/**
 * The kind, the ids and the pool bound, from `@note.order`'s text.
 *
 * An id list is the renderer's (`noteOrderList`), so `"#n1 #n3"` and `"n1 n3"` name one pool, and
 * `""` names the notes whose id is empty — none, in any score this port writes — rather than the
 * date's. An id the list repeats is struck once, so the bound counts distinct entries.
 */
function classifyNoteOrder(text: string | null): NoteOrder | null {
  if (text === null) return null;
  // The v3 grammar's brackets are not ids, and their presence is itself the shape gate.
  if (hasV3NoteOrderGrammar(text)) return { kind: 'v3-grammar', ids: null, poolBound: null };
  switch (text.trim()) {
    case 'ascending pitch':
      return { kind: 'ascending', ids: null, poolBound: null };
    case 'descending pitch':
      return { kind: 'descending', ids: null, poolBound: null };
    default: {
      const ids = [...new Set(noteOrderList(text))];
      return { kind: 'id-list', ids, poolBound: ids.length };
    }
  }
}

/**
 * `generatesNotes`'s gate. The pool clause asks the renderer's own question of the renderer's own
 * reading (`readOrnamentNotePool`): whether any USABLE note is left, so a pool of only unusable
 * notes, which the renderer drops, leaves the ornament v2-shaped.
 */
function shapeOf(element: Element, noteOrderKind: NoteOrderKind | null): OrnamentShape {
  if (readOrnamentNotePool(element).length > 0) return 'v3';
  if (readAttributeValue(element, 'repetitions') !== null) return 'v3';
  return noteOrderKind === 'v3-grammar' ? 'v3' : 'v2';
}

/**
 * Read the `<dynamicsGradient>` a def performs into the pair the renderer performs, `⊥` where
 * `DynamicsGradient.apply` writes a non-finite velocity.
 *
 * A lone chord gets `to·scale` and nothing else, so only that product must be finite; over
 * several chords slot `k` gets `scale·(to−from)/(n−1)·k + from·scale`, so both of those must be.
 * A one-note pool's ramp is flat at `to·scale`.
 */
function gradientOf(
  def: Element,
  scale: number,
  single: boolean,
): Valued<PerformedGradient> | null {
  const element = performedTransformer(def, 'dynamicsGradient');
  if (element === null) return null;
  const { from, to } = readGradientEndpoints(readParsed, element);
  if (single) {
    const end = to * scale;
    return Number.isFinite(end) ? valued({ from: end, to: end }) : bottom('renderer-error');
  }
  return Number.isFinite(from * scale) && Number.isFinite(scale * (to - from))
    ? valued({ from: from * scale, to: to * scale })
    : bottom('renderer-error');
}

/**
 * Read the `<temporalSpread>` a def performs into the frame the renderer performs, through the
 * renderer's own frame reader: generation detection, v3 defaults, clamps and domain fallback.
 */
function spreadOf(def: Element, single: boolean): Valued<PerformedSpread> | null {
  const element = performedTransformer(def, 'temporalSpread');
  if (element === null) return null;

  // Every chord but the last sits at `(i/(n−1))^intensity` of the frame, so over several chords
  // a NaN or negative exponent writes a NaN or infinite onset at `i = 0`; `+Infinity` and `-0`
  // do not. A lone chord never reads it.
  const intensity = readSpreadIntensity(readParsed, element);
  if (!single && !(intensity >= 0)) return bottom('renderer-error');

  const frame = readPerformedFrame(element);
  if (frame.format === 'v2') {
    // Non-finite after the reader's clamp is a NaN or infinite date offset, which erases the
    // note (the condition). A negative length, `-Infinity` included, is clamped to 0 first: a
    // rigid shift and not a spread.
    if (!Number.isFinite(frame.start) || !Number.isFinite(frame.length))
      return bottom('renderer-error');
    return valued({
      frameStart: frame.start,
      frameLength: frame.length,
      intensity,
      domain: frame.domain,
      startDomain: frame.domain,
      source: 'v2',
    });
  }
  // A malformed or non-finite v3 value is reported and DEFAULTED by the reader, never
  // propagated as NaN, so a v3 frame is always usable. The frame's own domain is its LENGTH's,
  // which is what the layout spreads over; an offset off that clock is dropped, as performed.
  const kept = v3OffsetOnFrameClock(frame.offset, frame.length);
  return valued({
    frameStart: kept ? frame.offset.value : 0,
    frameLength: frame.length.value,
    intensity,
    domain: frame.length.domain,
    startDomain: kept ? frame.offset.domain : frame.length.domain,
    source: 'v3',
  });
}

/**
 * A one-note pool sits at `frameStart + frameLength`, so the performed frame is that shift. A
 * start and a length in two domains do not add without the principal, so they stay apart; only
 * `@intensity`, which a lone chord never reads, is neutralised.
 */
function collapseSpread(
  spread: Valued<PerformedSpread> | null,
  single: boolean,
): Valued<PerformedSpread> | null {
  if (!single || spread === null || spread.kind === 'bottom') return spread;
  const { frameStart, frameLength, domain, startDomain } = spread.value;
  if (startDomain !== domain && frameStart !== 0) return valued({ ...spread.value, intensity: 1 });
  return valued({
    ...spread.value,
    frameStart: frameStart + frameLength,
    frameLength: 0,
    intensity: 1,
    startDomain: domain,
  });
}

/**
 * Read one scope's ornaments, resolved to what they perform.
 *
 * @param scope which slot the map lives in — the style-carrying rule differs between the two,
 *   and a global map ignores every `<style>` after its first successful one.
 */
export function readOrnamentAtoms(
  view: OrderedMapView | null,
  scaleFactor: number,
  environment: MpmEnvironment,
  globalEnvironment: MpmEnvironment,
  scope: 'global' | 'part' = 'part',
): OrnamentAtoms {
  assertSpanEndRule(ORNAMENTATION_MAP, 'event');
  if (view === null) return { atoms: [], notes: [] };

  const atoms: OrnamentAtom[] = [];
  const notes: OrnamentAtomNote[] = [];

  // The style is CARRIED across entries, exactly as `OrnamentationMap.apply` carries it —
  // a per-entry lookup gets both scope branches wrong.
  let carried: Element | null = null;

  for (const [index, entry] of view.entries.entries()) {
    const element = entry.element;
    const resolution = resolutionAt(view, index, scaleFactor, environment, globalEnvironment);
    const dateTicks = entry.date * resolution.scaleFactor;

    if (element.getLocalName() === 'style') {
      const found =
        findStyleDef(
          ORNAMENTATION_STYLE,
          readAttributeValue(element, 'name.ref') ?? '',
          resolution.environment,
          resolution.globalEnvironment,
        )?.styleDef ?? null;

      if (scope === 'part') {
        if (found === null && carried !== null)
          notes.push({
            kind: 'style-switch-cancels',
            dateTicks,
            detail:
              'a <style> naming no ornamentationStyle CLEARS the carried style in a part-local ' +
              'map, because the local-header lookup assigns its null result over it — every ' +
              'later ornament is skipped. Measured; a global map keeps the old style instead.',
          });
        carried = found;
      } else if (carried === null) {
        carried = found;
      } else {
        notes.push({
          kind: 'style-switch-ignored',
          dateTicks,
          detail:
            'in a map under <global> every <style> after the first successful one is IGNORED — ' +
            'the only lookup a global map can reach is guarded by `style === null`. Measured: ' +
            'switching S -> T leaves T’s ornaments performing S’s gradient.',
        });
      }
      continue;
    }

    if (element.getLocalName() !== 'ornament') continue;

    if (carried === null) {
      notes.push({
        kind: 'no-style-in-scope',
        dateTicks,
        detail:
          'no ornamentationStyle in scope — an ornament before the map’s first <style> switch: ' +
          'the style is tracked while walking, so the def cannot resolve and NOTHING is ' +
          'performed. Contrast articulation, where an atom’s inline modifiers survive.',
      });
      continue;
    }

    const nameRef = readAttributeValue(element, 'name.ref');
    let def: Element | null = null;
    if (nameRef !== null)
      for (const candidate of carried.getChildElements('ornamentDef'))
        if (attribute('name', candidate)?.getValue() === nameRef) def = candidate;

    if (def === null) {
      notes.push({
        kind: 'unresolved-def',
        dateTicks,
        detail:
          nameRef === null
            ? 'an <ornament> with no @name.ref: the renderer skips it, nothing is performed'
            : `no <ornamentDef name="${nameRef}"> in the style in scope: nothing is performed`,
      });
      continue;
    }

    const noteOrder = readNoteOrderText(element);
    const order = classifyNoteOrder(noteOrder);
    const shape = shapeOf(element, order?.kind ?? null);

    // A v3-shaped ornament with no @note.order has no sequence to play and is skipped whole
    // (`prepareOrnament`), so it contributes no atom — it performs nothing at all.
    if (shape === 'v3' && noteOrder === null) {
      notes.push({
        kind: 'v3-shape-skipped',
        dateTicks,
        detail:
          'a <note> pool or a PRESENT @repetitions takes the ornament onto the v3 ' +
          'engine, which skips it outright when it has no @note.order. Measured: adding ' +
          'repetitions="0" — the schema default — takes this ornament from 80/100/120 to ' +
          '100/100/100. Nothing is performed, so no atom is emitted.',
      });
      continue;
    }
    if (shape === 'v3')
      notes.push({
        kind: 'v3-shape',
        dateTicks,
        detail:
          'v3-shaped: the ornament GENERATES notes through ornamentInstantiation rather than ' +
          'modifying the pool in place. Its rows are compared; the generated notes are ' +
          'not — they carry per-render random ids. A % frame is resolved against the ' +
          'principal note here, which needs the MSM.',
      });

    const scale = readOrnamentScale(readParsed, element);
    if (!Number.isFinite(scale))
      notes.push({
        kind: 'scale-unusable',
        dateTicks,
        detail:
          'an unusable @scale makes ornament.dynamics NaN and the fold writes velocity NaN onto ' +
          'every note in the pool — measured. The notes vanish from the MIDI export, which is ' +
          'the condition, so the gradient reads ⊥ rather than being skipped.',
      });

    // A pool of exactly one collapses BOTH families, which is what makes the comparison
    // encoding-invariant. `DynamicsGradient.apply` hands a lone chord
    // `transitionTo·scale` and never looks at `transitionFrom`, so the performed ramp is flat at
    // `to`; `TemporalSpread.apply` places a lone chord at `frameStart + frameLength` outside its
    // loop, so the performed frame is a rigid shift by the far edge and `@intensity` is inert.
    // Both are pinned against the renderer.
    const single = order?.poolBound === 1;
    const gradient = gradientOf(def, scale, single);
    const spread = collapseSpread(spreadOf(def, single), single);

    if (gradient !== null && scale === 0)
      notes.push({
        kind: 'scale-zero',
        dateTicks,
        detail:
          'the def carries a <dynamicsGradient> and the ornament has no @scale (it defaults to ' +
          '0.0), so the gradient performs NOTHING while the temporal spread applies in full — ' +
          'measured by execution.',
      });
    if (spread !== null && spread.kind === 'bottom')
      notes.push({
        kind: 'frame-unusable',
        dateTicks,
        detail:
          'an unusable v2 frame value makes ornament.date.offset NaN and the fold writes ' +
          'date.perf NaN — measured. The condition again, so the frame reads ⊥. A v3 frame ' +
          'value cannot reach this: its reader reports and applies the v3 default.',
      });
    // The renderer's own reading, whose report becomes this reader's note: anything unusable or
    // below -1 is reported and read as 0.
    const repetitionsText = readAttributeValue(element, 'repetitions');
    const repetitions =
      repetitionsText === null
        ? 0
        : parseOrnamentRepetitions(repetitionsText, () =>
            notes.push({
              kind: 'repetitions-unusable',
              dateTicks,
              detail: `repetitions="${repetitionsText}" is no usable repeat count; the renderer reports it and uses 0`,
            }),
          );

    if (order === null || order.poolBound === null)
      notes.push({
        kind: 'pool-size-unknown',
        dateTicks,
        detail:
          'the pool is "every note at this date", which needs an MSM to size: @transition.from ' +
          'is live only for a pool of MORE THAN ONE chord, and a single-note pool performs ' +
          '@transition.to alone. Both endpoints are priced here, which is the ' +
          'conservative direction.',
      });

    atoms.push({
      dateTicks,
      id: attribute('id', element)?.getValue() ?? null,
      nameRef,
      shape,
      scale: Number.isFinite(scale) ? scale : DEFAULT_ORNAMENT_SCALE,
      noteOrder,
      noteOrderKind: order?.kind ?? null,
      noteOrderIds: order?.ids ?? null,
      poolBound: order?.poolBound ?? null,
      repetitions,
      repetitionsPresent: repetitionsText !== null,
      gradient,
      spread,
    });
  }

  return { atoms, notes };
}
