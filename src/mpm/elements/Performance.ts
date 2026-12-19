import { Attribute, Element } from '../../xml/XomTypes.js';
import { AbstractXmlSubtree } from '../../xml/AbstractXmlSubtree.js';
import {
  discard,
  elementAt,
  err,
  filterMap,
  find,
  isErr,
  isOk,
  ok,
  pipe,
  unwrapOr,
  type Report,
  type Result,
} from '../../prelude/index.js';
import { valueOrReport, type MpmParseError } from './parseError.js';
import {
  allChildElements,
  attribute,
  firstChildElement,
  getAttributeValue,
  requireAttribute,
} from '../../xml/tree.js';
import { MissingNodeError } from '../../xml/errors.js';
import type { Dated } from './Dated.js';
import {
  ARTICULATION_MAP,
  ASYNCHRONY_MAP,
  DYNAMICS_MAP,
  IMPRECISION_MAP_DYNAMICS,
  IMPRECISION_MAP_TIMING,
  IMPRECISION_MAP_TONEDURATION,
  IMPRECISION_MAP_TUNING,
  METRICAL_ACCENTUATION_MAP,
  MOVEMENT_MAP,
  MPM_NAMESPACE,
  ORNAMENTATION_MAP,
  RUBATO_MAP,
  TEMPO_MAP,
} from '../names.js';
import { Global } from './Global.js';
import { Part } from './Part.js';
import { correspondingPart, partIdentity } from '../read/parts.js';
import { GenericMap } from './maps/GenericMap.js';
import { renderContext, type RenderContext, type RenderOptions } from '../RenderOptions.js';
import type { Msm } from '../../msm/Msm.js';
import { TempoMap } from './maps/TempoMap.js';
import type { DynamicsMap } from './maps/DynamicsMap.js';
import type { RubatoMap } from './maps/RubatoMap.js';
import type { AsynchronyMap } from './maps/AsynchronyMap.js';
import type { ImprecisionMap } from './maps/ImprecisionMap.js';
import type { MetricalAccentuationMap } from './maps/MetricalAccentuationMap.js';
import { OrnamentationMap } from './maps/OrnamentationMap.js';
import type { ArticulationMap } from './maps/ArticulationMap.js';
import type { MovementMap } from './maps/MovementMap.js';
import {
  readPerformedNotes,
  readTimeSignatures,
  seedPerformance,
  writePerformedNotes,
  type PerformedNotes,
  type TimeSignature,
} from '../render/performedNotes.js';
import { defaultVelocities, figureVelocities } from '../render/velocity.js';
import { ornamentMilliseconds, ornamentNotes } from '../render/ornamentation.js';
import { articulateMilliseconds } from '../render/articulation.js';

/**
 * The coordinate system a scope's dates are currently expressed in. Each phase names what the
 * performance date attributes hold at that point:
 *
 * | phase | `date.perf` | `milliseconds.date` | produced by |
 * |---|---|---|---|
 * | `symbolic` | the MSM's date, rescaled to this PPQ | absent | the collection stages |
 * | `displaced` | moved by the rubato pass | absent | the rubato stages |
 * | `milliseconds` | unchanged from `displaced` | present | the tempo stages |
 *
 * A stage declares the phase it consumes and the phase it produces, so hoisting a stage across a
 * boundary is a compile error rather than a silent change of output — which the fixture byte
 * probe does not catch. Two edges are enforced
 * this way: articulation's symbolic half cannot sink below rubato, and the tempo pass cannot
 * rise above it.
 *
 * A pass that touches none of these attributes is written `<P extends Phase>`: the metrical
 * accentuation and dynamics passes read the map's *symbolic key* and write `velocity`, so they
 * commute with rubato — see {@link Performance.renderPartAccentuation}.
 *
 * `phase` is a phantom property in the sense of `src/units.ts`: it is `declare`d, so it has no
 * runtime existence and the mechanism emits nothing. The phase changes are the `as … as`
 * assertions on the return lines of the three timing stages.
 */
type Phase = 'symbolic' | 'displaced' | 'milliseconds';
declare const phase: unique symbol;
type At<S, P extends Phase> = S & { readonly [phase]: P };

/**
 * The twelve MPM instruction maps in effect for one render scope: either the {@link Global}
 * environment, or one {@link Part} with the global maps as its per-field fallback (a local
 * map shadows the global one of the same type — see {@link Performance.resolvePartMaps}).
 */
interface MpmMaps {
  readonly rubato: RubatoMap | null;
  readonly tempo: TempoMap | null;
  readonly asynchrony: AsynchronyMap | null;
  readonly imprecisionTiming: ImprecisionMap | null;
  readonly imprecisionDynamics: ImprecisionMap | null;
  readonly imprecisionToneduration: ImprecisionMap | null;
  readonly imprecisionTuning: ImprecisionMap | null;
  readonly dynamics: DynamicsMap | null;
  readonly movement: MovementMap | null;
  readonly metricalAccentuation: MetricalAccentuationMap | null;
  readonly ornamentation: OrnamentationMap | null;
  readonly articulation: ArticulationMap | null;
}

/**
 * One collected MSM map and its table of performed entries, read and seeded once
 * ({@link Performance.collectMaps}) and written back once, when its scope is rendered.
 */
interface MapTable {
  readonly map: GenericMap;
  readonly notes: PerformedNotes;
}

/** The MSM maps of one scope, each read into a seeded table for the render passes. */
interface CollectedMaps {
  /**
   * Every collected map's table, in collection order. Rubato and tempo run over each; the
   * stages that address one map on its own find it by the index below, and every stage maps the
   * list in place, so an index stays good.
   */
  readonly tables: readonly MapTable[];
  /** The index in `tables` of the pedal map's; null for a scope without one. */
  readonly pedal: number | null;
  /** The scope's `timeSignatureMap`, which metrical accentuation reads its beats from. */
  readonly timeSignatureMap: GenericMap | null;
}

/** {@link CollectedMaps} for a part, which additionally has a `score`. */
interface PartMaps extends CollectedMaps {
  readonly score: GenericMap | null;
}

/** The two maps a part's voices stage creates ({@link Performance.renderPartVoices}). */
interface PartVoices {
  readonly channelVolume: MapTable | null;
  readonly position: MapTable | null;
}

/**
 * A part between the read of its maps into tables and their write-back
 * ({@link Performance.renderPart}): the score's table is `notes`, every other collected map's is in
 * `collected.tables`, and none is written until {@link Performance.writePart}, the last stage.
 */
interface PartTable {
  readonly collected: PartMaps;
  readonly notes: PerformedNotes;
}

/** {@link PartTable} once the voices stage has run. */
interface VoicedPartTable extends PartTable, PartVoices {}

/**
 * The state {@link Performance.perform}'s fold carries, one interface per stage boundary.
 *
 * A stage's parameter type is everything it may read; the difference between its parameter and
 * its return type is everything it writes into the fold. What a stage needs that is *not* state
 * — the resolved MPM maps for one scope, the part's `<dated>`, the render context — it takes as
 * further arguments.
 *
 * Three ordering edges follow from these shapes alone, since a stage cannot be handed a field no
 * earlier stage has produced:
 *
 * - `convertPPQ` runs first: {@link Performance.cloneForRender} is the only producer of a
 *   `clone`, and every later stage requires one.
 * - {@link Performance.renderGlobal} runs before the parts: it is the only producer of a
 *   {@link GlobalRender}, which {@link Performance.renderParts} requires.
 * - the dynamics pass runs before metrical accentuation: it is what widens {@link PartTable} into
 *   {@link VoicedPartTable}, which the accentuation stage requires. Accentuation *adds* to a note's
 *   `velocity` and skips notes that have none, so with no dynamics pass before it there is
 *   nothing to accentuate.
 *
 * A fourth is enforced by an absence: `msm` is in {@link RenderInput} and in nothing after it, so
 * no stage past the clone can reach the caller's document.
 */
interface RenderInput {
  readonly ctx: RenderContext;
  readonly msm: Msm;
}

/** {@link RenderInput} after stage 1: the caller's MSM is gone, its rescaled copy is here. */
interface ClonedMsm {
  readonly ctx: RenderContext;
  readonly clone: Msm;
}

/** {@link ClonedMsm} after stage 2. */
interface WithGlobalMaps extends ClonedMsm {
  readonly globalMaps: MpmMaps;
}

/** {@link WithGlobalMaps} after stage 3. */
interface WithGlobalRender extends WithGlobalMaps {
  readonly global: GlobalRender;
}

/**
 * What the global scope hands the part scope, and the token that says it ran.
 *
 * The `timeSignatureMap` is the per-part fallback for parts that have none of their own. The
 * *other* thing the global scope leaves behind has no field here because it is not in the fold
 * at all: {@link Performance.distributeGlobalOrnamentation} writes `ornament.*` attributes onto
 * the affected parts' score notes, which the part passes consume. Requiring this record is what
 * keeps a part from being rendered before that has happened.
 */
interface GlobalRender {
  readonly timeSignatureMap: GenericMap | null;
}

/**
 * An MPM `<performance>` element: one complete interpretation of a piece.
 * Port of meico.mpm.elements.Performance
 *
 * A performance owns a {@link Global} environment (style definitions and instruction maps
 * that apply to every part) and a list of {@link Part}s (the same, per MSM part). Its
 * reason to exist is {@link perform}, which reads an MSM and returns an augmented copy
 * carrying millisecond timing, velocities and articulation — see that method's comment for
 * the stage order, which is the load-bearing part of this class.
 */
export class Performance extends AbstractXmlSubtree {
  /**
   * The `name` attribute node, held so {@link setName} writes where {@link readFrom} read.
   *
   * Unlike `Part`'s namesake there is no defaulting path here — {@link readFrom} REFUSES a
   * `<performance>` with no `name` — so the placeholder this is initialised to is never the one
   * in the document: `readFrom` always replaces it with the declared node before the object can
   * escape the factory.
   */
  private nameAttr: Attribute;
  private pulsesPerQuarter = 720;
  private global: Global | null = null;
  private readonly parts: Part[] = [];

  private constructor() {
    super();
    this.nameAttr = new Attribute('name', '');
  }

  /**
   * Create a performance from scratch: `name`, optionally `pulsesPerQuarter` and `id`.
   *
   * Split from {@link fromXml} — same return type on both arms, so the overload carried no
   * information. Note what the split makes plain: `pulsesPerQuarter` and `id` were only ever
   * meaningful for THIS form, but the shared implementation signature offered them to the
   * parse arm too, where they were silently ignored.
   */
  static fromName(
    name: string,
    pulsesPerQuarter?: number,
    id?: string,
  ): Result<Performance, MpmParseError> {
    const p = new Performance();
    const performance = new Element('performance', MPM_NAMESPACE);
    performance.addAttribute(new Attribute('name', name));
    const parsed = p.readFrom(performance, discard);
    if (isErr(parsed)) return parsed;
    if (pulsesPerQuarter !== undefined) p.setPulsesPerQuarter(pulsesPerQuarter);
    if (id !== undefined) p.setId(id);
    return parsed;
  }

  /**
   * Create a performance by parsing an existing `<performance>` element.
   *
   * A `<performance>` with no `@name` is the one thing a document can get wrong here, and the
   * `Result` (see `elements/parseError.ts`) is what distinguishes "this MPM has no performances"
   * from "it has one that could not be read".
   */
  static fromXml(
    xml: Element | null,
    report: Report = discard,
  ): Result<Performance, MpmParseError> {
    if (xml === null) return err({ kind: 'noElement', what: 'Performance' });
    return new Performance().readFrom(xml, report);
  }

  /**
   * After this has run, {@link getXml} returns the very element passed in — `setXml` stores
   * it verbatim rather than copying, so the attributes cached below ({@link nameAttr},
   * {@link id}, the `pulsesPerQuarter` attribute) stay live views onto that element and
   * the setters write through to the document.
   *
   * Parsing is not read-only: a `<performance>` without `pulsesPerQuarter` gets one added
   * (defaulting to 720) and one without a `<global>` child gets an empty one appended, so
   * that every performance is renderable afterwards. `<part>` children that fail to parse
   * are skipped, and the reason `Part.fromXml` gives goes to `report`.
   */
  private readFrom(xml: Element, report: Report): Result<Performance, MpmParseError> {
    const name = attribute('name', xml);
    if (name === null || name.getValue() === '')
      return err({ kind: 'missingAttribute', what: 'Performance', attribute: 'name' });
    this.setXml(xml);
    this.nameAttr = name;
    this.id = attribute('id', this.getXml());

    let ppqAtt = attribute('pulsesPerQuarter', this.getXml());
    if (ppqAtt === null) {
      ppqAtt = new Attribute('pulsesPerQuarter', '720');
      this.getXml().addAttribute(ppqAtt);
      this.pulsesPerQuarter = 720;
    } else {
      this.pulsesPerQuarter = parseInt(ppqAtt.getValue());
    }

    const globalElt = firstChildElement('global', this.getXml());
    if (globalElt === null) {
      const fresh = Global.createGlobal();
      if (isErr(fresh))
        return err({ kind: 'childFailed', what: 'Performance', cause: fresh.error });
      this.global = fresh.value;
      this.getXml().appendChild(this.global.getXml());
    } else {
      // A `<global>` that will not parse leaves this null and the performance usable; see
      // {@link requireGlobalDated}.
      this.global = valueOrReport(Global.createGlobal(globalElt, report), report);
    }

    const parts = allChildElements(this.getXml(), 'part');
    for (const part of filterMap(parts, (e) => valueOrReport(Part.fromXml(e, report), report))) {
      part.setGlobal(this.global);
      this.parts.push(part);
    }
    return ok(this);
  }

  /** Not an entry point — see {@link Global.parseData} for the shape and the reason. */
  protected parseData(): never {
    throw new Error('Performance is constructed by its factory; parseData is not an entry point.');
  }

  size(): number {
    return this.parts.length;
  }
  getAllParts(): readonly Part[] {
    return this.parts;
  }

  /**
   * The first part with this number. {@link getPartByName} and {@link getPartByMidi} are the
   * other two lookups; each likewise returns the first match.
   */
  getPart(number: number): Part | null {
    return find(this.parts, (p) => p.getNumber() === number);
  }

  getPartByName(name: string): Part | null {
    return find(this.parts, (p) => p.getName() === name);
  }

  getPartByMidi(midiChannel: number, midiPort: number): Part | null {
    return find(
      this.parts,
      (p) => p.getMidiChannel() === midiChannel && p.getMidiPort() === midiPort,
    );
  }

  /** Null is accepted and refused, as `Performance.java`'s `part == null` does. */
  addPart(part: Part): boolean {
    if (this.parts.includes(part)) return false;
    const parent = part.getXml().getParent();
    if (parent === null || parent !== this.getXml()) {
      part.getXml().detach();
      this.getXml().appendChild(part.getXml());
    }
    part.setGlobal(this.getGlobal());
    return this.parts.push(part) > 0;
  }

  removePartByNumber(number: number): void {
    this.removePartsWhere((part) => part.getNumber() === number);
  }

  removePartByName(name: string): void {
    this.removePartsWhere((part) => part.getName() === name);
  }

  /**
   * Remove every part the predicate accepts, from the list and from the XML. Walked backwards
   * and spliced per match, so a removal cannot make the walk skip the next one.
   */
  private removePartsWhere(matches: (part: Part) => boolean): void {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const part = elementAt(this.parts, i, 'part');
      if (!matches(part)) continue;
      this.getXml().removeChild(part.getXml());
      this.parts.splice(i, 1);
    }
  }

  removePart(part: Part): void {
    const idx = this.parts.indexOf(part);
    if (idx !== -1) {
      this.getXml().removeChild(part.getXml());
      this.parts.splice(idx, 1);
    }
  }

  getGlobal(): Global | null {
    return this.global;
  }

  /**
   * The global environment's `dated`, which every render stage reads.
   *
   * {@link readFrom} builds a `<global>` when the document has none, but a `<global>` that will
   * not PARSE leaves {@link global} null and the performance usable — so a caller really can
   * hold a `Performance` whose `global` is null and call `perform` on it. Java NPEs on the same
   * input (`Performance.java`'s `this.global.getDated()`), so this throws too, naming which half
   * was missing.
   */
  private requireGlobalDated(): Dated {
    const global = this.global;
    if (global === null)
      throw new MissingNodeError(
        `the performance '${this.getName()}' has no readable <global> environment`,
      );
    return global.requireDated();
  }
  getName(): string {
    return this.nameAttr.getValue();
  }
  setName(name: string): void {
    this.nameAttr.setValue(name);
  }
  getPulsesPerQuarter(): number {
    return this.pulsesPerQuarter;
  }
  getPPQ(): number {
    return this.getPulsesPerQuarter();
  }
  setPulsesPerQuarter(ppq: number): void {
    this.pulsesPerQuarter = ppq;
    // Re-read from the element on every call, as Java does. `readFrom` ADDS a
    // `pulsesPerQuarter` where the document omits one, so a constructed performance always
    // carries the attribute this writes to.
    requireAttribute('pulsesPerQuarter', this.getXml()).setValue(String(ppq));
  }
  setPPQ(ppq: number): void {
    this.setPulsesPerQuarter(ppq);
  }

  /**
   * The part that performs `msmPart`: by `@number`, then by `@name`, under the one matching rule
   * the expression estimates and the comparison share (`correspondingPart` in
   * `src/mpm/read/parts.ts`). Null for a null part or when nothing matches.
   */
  getCorrespondingPart(msmPart: Element | null): Part | null {
    if (msmPart === null) return null;
    return correspondingPart(partIdentity(msmPart), this.parts, (part) => ({
      number: part.getNumber(),
      name: part.getName(),
    }));
  }

  /**
   * The MSM map named `mapName` under `msmDated`, wrapped in a {@link GenericMap}; null where the
   * MSM has none, or none that wraps.
   */
  private static msmMap(mapName: string, msmDated: Element | null): GenericMap | null {
    if (msmDated === null) return null;
    const e = firstChildElement(mapName, msmDated);
    if (e === null) return null;
    const m = GenericMap.createGenericMap(e);
    return isOk(m) ? m.value : null;
  }

  /**
   * `map` read into a table and seeded ({@link seedPerformance}): `date.perf` (always), plus
   * `duration.perf` and `date.end.perf` where the symbolic counterparts exist, and an empty
   * `modified`. Every render pass edits these and leaves the symbolic `date`/`duration`/`date.end`
   * untouched, so the original musical time stays readable next to the performed time.
   * O(entries × attributes per entry).
   */
  private static seededTable(map: GenericMap): MapTable {
    return { map, notes: seedPerformance(readPerformedNotes(map)) };
  }

  /**
   * The maps named in `mapNames` that `msmDated` has, each read into a seeded table, in that
   * order — the order rubato and tempo walk them.
   */
  private static collectMaps(msmDated: Element | null, mapNames: readonly string[]): CollectedMaps {
    const tables: MapTable[] = [];
    let pedal: number | null = null;
    let timeSignatureMap: GenericMap | null = null;
    for (const name of mapNames) {
      const map = Performance.msmMap(name, msmDated);
      if (map === null) continue;
      if (name === 'pedalMap') pedal = tables.length;
      if (name === 'timeSignatureMap') timeSignatureMap = map;
      tables.push(Performance.seededTable(map));
    }
    return { tables, pedal, timeSignatureMap };
  }

  /** Every table of `collected`, written back onto its map ({@link writePerformedNotes}). */
  private static writeTables(tables: readonly (MapTable | null)[]): void {
    for (const table of tables) if (table !== null) writePerformedNotes(table.notes);
  }

  /**
   * `collected` with the pedal map's table perturbed by `imprecision`. A scope without a pedal
   * map still takes the random stream ordinal the pass would have
   * ({@link ImprecisionMap.skipImprecision}).
   */
  private static imprecisePedal<C extends CollectedMaps>(
    collected: C,
    imprecision: ImprecisionMap,
    ctx: RenderContext,
  ): C {
    const { pedal } = collected;
    if (pedal === null) {
      imprecision.skipImprecision(ctx);
      return collected;
    }
    return Performance.withTable(collected, pedal, (notes) =>
      imprecision.renderImprecision(notes, true, ctx),
    );
  }

  /** `collected` with the table at `index` mapped by `f`; every other table as it is. */
  private static withTable<C extends CollectedMaps>(
    collected: C,
    index: number,
    f: (notes: PerformedNotes) => PerformedNotes,
  ): C {
    const tables = collected.tables.map((table, i) =>
      i === index ? { ...table, notes: f(table.notes) } : table,
    );
    return { ...collected, tables };
  }

  /**
   * Render this performance into `msm`: returns an **augmented copy** carrying millisecond
   * timing, velocities, articulation and ornamentation. The input is never modified — the
   * first thing this does is clone it.
   *
   * ## The stage order is the algorithm
   *
   * Every pass mutates the `.perf` / `milliseconds.*` attributes that the *previous* pass
   * produced, so reordering any two of them silently changes the output. Java runs exactly this
   * order (Performance.java:385-548) and so must this. The four stages are folded over a state
   * that is declared one interface per boundary — {@link RenderInput} → {@link ClonedMsm} →
   * {@link WithGlobalMaps} → {@link WithGlobalRender}:
   *
   * 1. {@link cloneForRender} — clone, rename, and rescale to this performance's PPQ.
   * 2. {@link resolveGlobalMaps} — the global MPM maps, read once here and reused as the
   *    per-part fallback in stage 4.
   * 3. {@link renderGlobal} — the MSM's global maps.
   * 4. {@link renderParts} — every MSM part, one at a time, via {@link renderPart}.
   *
   * Stages 3 and 4 are themselves folds of the same shape, over {@link CollectedMaps} and
   * {@link PartMaps}: collect the MSM maps, run the symbolic passes, cross into the millisecond
   * domain with the tempo pass, then run the millisecond passes. Each scope reads its maps into
   * tables of performed entries once, every pass maps tables to new tables, and the scope writes
   * them back onto the clone once, at its end ({@link renderGlobal}, {@link writePart}). What
   * writes the clone in between is named where it happens: the voices stage appends the maps it
   * makes, the global ornaments are distributed onto the parts' scores, and a part's own
   * ornaments run their first pass on its score ({@link renderPartOrnamentation}).
   *
   * ## Which edges are mechanised, and which are only written down
   *
   * Enforced by the compiler: everything in {@link RenderInput}'s comment (PPQ first, global
   * before parts, dynamics before accentuation) and everything in {@link Phase}'s (articulation's
   * symbolic half before rubato, rubato before tempo, every millisecond pass after tempo,
   * articulation's and ornamentation's millisecond halves after their symbolic ones).
   *
   * Written down only, and pinned by `Performance.test.ts`'s "stage order" block:
   *
   * - *asynchrony before timing imprecision*, in both millisecond stages. Not a commuting pair,
   *   although two additive millisecond shifts look like one: an imprecision draw is indexed on
   *   the note's millisecond date, so shifting first changes which value is drawn.
   * - *the four imprecision maps last, in the order timing, dynamics, toneduration, tuning* —
   *   an RNG draw order, and therefore byte-visible (RULE F7's seeds are derived from the
   *   ordinal these calls advance).
   * - *`channelVolumeMap` and `positionMap` stay out of `collected.tables`*, so that neither the
   *   rubato loop nor the tempo loop reaches them; they get their own tempo+asynchrony
   *   treatment in {@link renderPartMilliseconds}, which is what keeps rubato's wobble out of
   *   the dynamics and position curves.
   * - *parts are rendered in document order* — they are independent of each other except
   *   through `ctx` (below), and that is enough to make the order byte-visible.
   * - *articulation's millisecond half before ornamentation's*, on the score. The two are
   *   additive shifts of the same two attributes and commute as things stand. They would stop
   *   commuting for an ornament that sets an absolute `ornament.milliseconds.duration`, which
   *   measures from a `milliseconds.date` that articulation would already have moved — and no
   *   fixture has one.
   * - *rubato and tempo interleave per map* in {@link renderGlobalTiming}, which is a shape
   *   preserved rather than an edge enforced; the reason is with that method.
   *
   * ## The one cross-part cell
   *
   * `ctx.streamOrdinal` is the only sequential state in the renderer that spans parts. It has
   * one consumer, `ImprecisionMap`: `renderImprecision` reads and increments it before any early
   * return, and `skipImprecision` does for a missing map, so it counts *calls* rather than
   * distributions, and feeds `deriveSeed(seed, ordinal, impIndex)`. Seeded imprecision output
   * therefore depends on the global order of imprecision calls across all parts, which is why
   * the part loop's order is an ordering edge like any other. It is passed as an explicit
   * argument to every stage that can advance it and is otherwise inert.
   *
   * @param msm the score to perform; left unmodified
   * @param options render knobs. Every default is the historic value, so omitting them
   *   or passing `{}` renders as this method did before they existed.
   * @returns a new Msm with performance data added
   */
  perform(msm: Msm, options?: RenderOptions): Msm {
    // One context per call, local to it, passed by reference down the render chain. It is
    // never stored anywhere that outlives this method (RULE I1, boundary 6).
    const ctx = renderContext(options);

    const rendered = pipe(
      { ctx, msm },
      (state) => this.cloneForRender(state),
      (state) => this.resolveGlobalMaps(state),
      (state) => this.renderGlobal(state),
      (state) => this.renderParts(state),
    );

    return rendered.clone;
  }

  /**
   * Stage 1. The copy every later stage mutates, named after the performance and rescaled:
   * `convertPPQ` rewrites every symbolic `date`, `date.end` and `duration` to this
   * performance's resolution, and everything downstream assumes that has already happened.
   *
   * The returned state is built field by field rather than spread from the input, which is what
   * drops `msm`: past this line the caller's document is unreachable from the fold.
   */
  private cloneForRender(state: RenderInput): ClonedMsm {
    const clone = state.msm.clone();
    const origFile = clone.getFile();
    if (origFile !== null) {
      const dotIdx = origFile.lastIndexOf('.');
      const base = dotIdx > 0 ? origFile.substring(0, dotIdx) : origFile;
      clone.setFile(`${base}_${this.getName()}.msm`);
    }

    clone.convertPPQ(this.getPPQ());
    return { ctx: state.ctx, clone };
  }

  /**
   * Stage 2. The global environment's instruction maps, read once per render. Every part
   * that does not bring its own map of a given type falls back to the one collected here
   * ({@link resolvePartMaps}), so this runs before any rendering.
   *
   * The one stage that reads nothing from the state — its whole input is `this` — and it is in
   * the fold because what it *writes* is what stages 3 and 4 read.
   */
  private resolveGlobalMaps(state: ClonedMsm): WithGlobalMaps {
    const dated = this.requireGlobalDated();
    return {
      ...state,
      globalMaps: {
        rubato: dated.getMapOfKind(RUBATO_MAP),
        tempo: dated.getMapOfKind(TEMPO_MAP),
        asynchrony: dated.getMapOfKind(ASYNCHRONY_MAP),
        imprecisionTiming: dated.getMapOfKind(IMPRECISION_MAP_TIMING),
        imprecisionDynamics: dated.getMapOfKind(IMPRECISION_MAP_DYNAMICS),
        imprecisionToneduration: dated.getMapOfKind(IMPRECISION_MAP_TONEDURATION),
        imprecisionTuning: dated.getMapOfKind(IMPRECISION_MAP_TUNING),
        dynamics: dated.getMapOfKind(DYNAMICS_MAP),
        movement: dated.getMapOfKind(MOVEMENT_MAP),
        metricalAccentuation: dated.getMapOfKind(METRICAL_ACCENTUATION_MAP),
        ornamentation: dated.getMapOfKind(ORNAMENTATION_MAP),
        articulation: dated.getMapOfKind(ARTICULATION_MAP),
      },
    };
  }

  /**
   * Stage 3. The MSM's *global* maps, as a fold of three stages over {@link CollectedMaps}:
   * they get their `.perf` attributes, global ornamentation is distributed to the parts it
   * affects, rubato and tempo turn symbolic dates into milliseconds, and asynchrony and timing
   * imprecision then shift them.
   *
   * The projection at the end is what stage 4 requires: see {@link GlobalRender}.
   */
  private renderGlobal(state: WithGlobalMaps): WithGlobalRender {
    const { clone, globalMaps: mpm, ctx } = state;
    // `Msm.getGlobal()` answers null for an MSM with no `<global>`, and that null flows on
    // into `collectGlobalMaps`, which takes `Element | null`.
    const globalElt = clone.getGlobal();
    const globalDated = globalElt === null ? null : firstChildElement('dated', globalElt);

    const rendered = pipe(
      Performance.collectGlobalMaps(globalDated),
      (collected) => this.distributeGlobalOrnamentation(collected, clone, mpm.ornamentation, ctx),
      (collected) => this.renderGlobalTiming(collected, mpm, ctx),
      (collected) => Performance.renderGlobalMilliseconds(collected, mpm, ctx),
    );
    // The scope's write-back, once, before any part reads the global time signatures.
    Performance.writeTables(rendered.tables);

    return { ...state, global: { timeSignatureMap: rendered.timeSignatureMap } };
  }

  /**
   * The MSM's global maps, each read into a seeded table, in collection order — the order the
   * rubato and tempo passes walk them in.
   */
  private static collectGlobalMaps(globalDated: Element | null): At<CollectedMaps, 'symbolic'> {
    // Entering the first phase: every table has just seeded `date.perf` from `date`, so the
    // performed dates are exactly the symbolic ones.
    return Performance.collectMaps(globalDated, [
      'keySignatureMap',
      'timeSignatureMap',
      'sectionMap',
      'sequencingMap',
      'markerMap',
      'pedalMap',
    ]) as At<CollectedMaps, 'symbolic'>;
  }

  /**
   * Global ornamentation, inlined from OrnamentationMap.renderGlobalOrnamentationToParts
   * because this file only type-imports the map classes (see the class comment). It adds
   * modifier attributes to the affected parts' notes; those become performance attributes
   * in the per-part processing further down.
   *
   * It reads nothing from the folded state and returns it untouched, hence generic in the state
   * rather than tied to a phase. Its effect is on the *parts*' scores, and what keeps the part
   * stages downstream of it is {@link GlobalRender}, not this return value.
   *
   * PARITY NOTE (divergence, benign, do not "fix" without a decision): the reference guard is
   * `(ornamentationMap == null) || ornamentationMap.isEmpty()` (OrnamentationMap.java:215);
   * this tests only for null, so an *empty* global ornamentationMap reaches
   * `renderGlobalOrnamentationMap` where Java returns early. The reachable behaviour is
   * identical — with no ornament entries the apply loop runs zero times — and the one
   * observable difference, an error logged when neither header is set, cannot occur for a
   * global map, since a `Global` always has a `Header`. Java also evaluates
   * `getAllMsmPartsAffectedByGlobalMap` unconditionally where this skips it for a null map;
   * that method only reads.
   */
  private distributeGlobalOrnamentation<S>(
    collected: S,
    clone: Msm,
    ornamentationMap: OrnamentationMap | null,
    ctx: RenderContext,
  ): S {
    if (ornamentationMap !== null) {
      const affectedParts = this.getAllMsmPartsAffectedByGlobalMap(clone, ORNAMENTATION_MAP);
      const mapsToOrnament = filterMap(affectedParts, (part) => {
        const score = firstChildElement('score', firstChildElement('dated', part));
        return score === null ? null : unwrapOr(GenericMap.createGenericMap(score), null);
      });
      ornamentationMap.renderGlobalOrnamentationMap(mapsToOrnament, ctx);
    }
    return collected;
  }

  /**
   * The global symbolic → millisecond crossing. Rubato and tempo are interleaved in one pass
   * over the collected maps, exactly as the reference has them: rubato shifts a map's symbolic
   * dates and tempo immediately converts that map.
   *
   * The interleave is a shape preserved, not a dependency. Each pass maps only the table it is
   * handed and keeps no state between calls, and the maps collected here are disjoint, so
   * splitting the loop in two would be equivalent but for the order of the tempo map's
   * diagnostics, which it reports once per map. It stays interleaved because this is a
   * parity-frozen path and the reference's shape is the shape.
   *
   * The interleaving is why this stage's signature skips a phase: each map passes through
   * `displaced` alone inside the loop body, so the state as a whole goes from `symbolic`
   * straight to `milliseconds`. The part scope, where the two passes run over different map
   * sets, does rest in `displaced` — {@link renderPartRubato} to {@link renderPartTiming}.
   */
  private renderGlobalTiming(
    collected: At<CollectedMaps, 'symbolic'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<CollectedMaps, 'milliseconds'> {
    const { rubato } = mpm;
    const tables = collected.tables.map(({ map, notes }) => {
      const displaced = rubato === null ? notes : rubato.renderRubato(notes);
      return { map, notes: TempoMap.renderTempo(displaced, this.getPPQ(), mpm.tempo, ctx.report) };
    });
    return { ...collected, tables } as CollectedMaps as At<CollectedMaps, 'milliseconds'>;
  }

  /** The global millisecond-domain passes: both act on the pedal map, in this order. */
  private static renderGlobalMilliseconds(
    collected: At<CollectedMaps, 'milliseconds'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<CollectedMaps, 'milliseconds'> {
    const { asynchrony, imprecisionTiming } = mpm;
    const { pedal } = collected;
    const shifted =
      asynchrony === null || pedal === null
        ? collected
        : Performance.withTable(collected, pedal, (notes) => asynchrony.renderAsynchrony(notes));
    return imprecisionTiming === null
      ? shifted
      : Performance.imprecisePedal(shifted, imprecisionTiming, ctx);
  }

  /**
   * Stage 4. Every MSM part in document order. A part with no MPM counterpart is still
   * performed — it just falls back to the global maps throughout — but a part with no
   * `<dated>` is skipped entirely, since there is nothing to render into.
   */
  private renderParts(state: WithGlobalRender): WithGlobalRender {
    for (const msmPart of state.clone.getParts()) {
      const mpmPart = this.getCorrespondingPart(msmPart);
      if (mpmPart === null)
        state.ctx.report(
          `No MPM part found that corresponds to MSM part ${getAttributeValue('number', msmPart)} "${getAttributeValue('name', msmPart)}"`,
        );

      const dated = firstChildElement('dated', msmPart);
      if (dated === null) continue;
      this.renderPart(dated, mpmPart, state);
    }
    return state;
  }

  /**
   * One part. {@link collectPartMaps} reads the score and the part's other maps into tables of
   * performed entries, once; every stage maps those tables to new tables as pure functions, each
   * map's where the reference renders it; and {@link writePart} writes them back onto the clone,
   * once. A part's own ornaments run their first pass on the score's elements, and the score's
   * table is written before it and read back after ({@link renderPartOrnamentation}). Every other
   * pass reads and writes nothing but the tables, so the elements are untouched between a read and
   * the next write-back, which is what lets the write-back reproduce the attribute order the tree
   * passes would have left ({@link writePerformedNotes}).
   *
   * The chain returns nothing. Everything it produced is in the clone's XML.
   */
  private renderPart(dated: Element, mpmPart: Part | null, state: WithGlobalRender): void {
    const mpm = Performance.resolvePartMaps(mpmPart, state.globalMaps);
    const { ctx, global } = state;
    pipe(
      this.renderPartLoudness(dated, mpm, global, ctx),
      (part) => Performance.renderPartArticulation(part, mpm, ctx),
      (part) => Performance.renderPartRubato(part, mpm),
      (part) => Performance.renderPartOrnamentation(part, mpm, ctx),
      (part) => this.renderPartTiming(part, mpm, ctx),
      (part) => this.renderPartMilliseconds(part, mpm, ctx),
      (part) => Performance.writePart(part),
    );
  }

  /**
   * Collect the part's MSM maps and read the score into a table, then give the notes their
   * loudness: dynamics, metrical accentuation, then a global map's figures.
   */
  private renderPartLoudness(
    dated: Element,
    mpm: MpmMaps,
    global: GlobalRender,
    ctx: RenderContext,
  ): At<VoicedPartTable, 'symbolic'> {
    return pipe(
      Performance.collectPartMaps(dated),
      (part) => this.renderPartVoices(part, dated, mpm, ctx),
      (part) => this.renderPartAccentuation(part, mpm, global),
      // a global map's figures last, once both passes their loudness is read from have run
      (part) => this.renderGlobalFigureLoudness(part, mpm, global, ctx),
    );
  }

  /**
   * The instruction maps in effect for one part: its own where it has them, the global one
   * of that type otherwise. A part with no MPM counterpart at all inherits the global set
   * wholesale, which is what the per-field fallback degenerates to.
   *
   * The lookups keep the reference's per-part order, which differs from
   * {@link resolveGlobalMaps}'s in putting the imprecision maps last. `Dated.getMap` is a map
   * read with no side effects, so that order is a readability matter only.
   */
  private static resolvePartMaps(mpmPart: Part | null, globalMaps: MpmMaps): MpmMaps {
    if (mpmPart === null) return globalMaps;
    const dated = mpmPart.requireDated();
    return {
      rubato: dated.getMapOfKind(RUBATO_MAP) ?? globalMaps.rubato,
      tempo: dated.getMapOfKind(TEMPO_MAP) ?? globalMaps.tempo,
      asynchrony: dated.getMapOfKind(ASYNCHRONY_MAP) ?? globalMaps.asynchrony,
      dynamics: dated.getMapOfKind(DYNAMICS_MAP) ?? globalMaps.dynamics,
      movement: dated.getMapOfKind(MOVEMENT_MAP) ?? globalMaps.movement,
      metricalAccentuation:
        dated.getMapOfKind(METRICAL_ACCENTUATION_MAP) ?? globalMaps.metricalAccentuation,
      ornamentation: dated.getMapOfKind(ORNAMENTATION_MAP) ?? globalMaps.ornamentation,
      articulation: dated.getMapOfKind(ARTICULATION_MAP) ?? globalMaps.articulation,
      imprecisionTiming: dated.getMapOfKind(IMPRECISION_MAP_TIMING) ?? globalMaps.imprecisionTiming,
      imprecisionDynamics:
        dated.getMapOfKind(IMPRECISION_MAP_DYNAMICS) ?? globalMaps.imprecisionDynamics,
      imprecisionToneduration:
        dated.getMapOfKind(IMPRECISION_MAP_TONEDURATION) ?? globalMaps.imprecisionToneduration,
      imprecisionTuning: dated.getMapOfKind(IMPRECISION_MAP_TUNING) ?? globalMaps.imprecisionTuning,
    };
  }

  /**
   * The part's score and its other MSM maps, each read into a seeded table ({@link collectMaps}).
   * The score's table is the part's `notes`; the rest are walked after it, in collection order.
   */
  private static collectPartMaps(dated: Element): At<PartTable, 'symbolic'> {
    const score = Performance.msmMap('score', dated);
    const others = Performance.collectMaps(dated, [
      'keySignatureMap',
      'timeSignatureMap',
      'sectionMap',
      'sequencingMap',
      'markerMap',
      'programChangeMap',
      'pedalMap',
    ]);
    // Entering the first phase, as in {@link collectGlobalMaps}: the tables have just seeded each
    // row's `date.perf` from its `date`, so nothing has displaced a performance date yet.
    return {
      collected: { ...others, score },
      notes: seedPerformance(readPerformedNotes(score)),
    } as PartTable as At<PartTable, 'symbolic'>;
  }

  /**
   * The part's two *voices*: the sub-note control curves, which are the only passes that make a
   * new map rather than annotating one. Dynamics yields the `channelVolumeMap`, movement the
   * `positionMap`, and each is appended to the part's `<dated>` and read into a seeded table like a
   * collected map.
   * The notes get their velocities from the dynamics, or with no dynamicsMap anywhere the default
   * velocity, in the table.
   *
   * This is the stage that widens {@link PartTable} into {@link VoicedPartTable}, and that
   * widening carries an ordering edge on its own: see {@link RenderInput}.
   *
   * Neither new map is added to `collected.tables`, deliberately, so that neither the rubato loop
   * of {@link renderPartRubato} nor the tempo loop of {@link renderPartTiming} reaches them;
   * {@link renderPartMilliseconds} gives them their own treatment.
   *
   * Generic in the phase because it is indifferent to it: both passes read the *symbolic* date —
   * a row's `date`, the score's key, which no render pass ever writes — and neither reads a
   * performance date. What places it first is that Java places it first, not anything rubato could
   * disturb.
   */
  private renderPartVoices<P extends Phase>(
    state: At<PartTable, P>,
    dated: Element,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<VoicedPartTable, P> {
    // A part without a score renders no dynamics and reports nothing about them.
    const { notes, channelVolumeMap } =
      mpm.dynamics === null
        ? { notes: defaultVelocities(state.notes), channelVolumeMap: null }
        : state.collected.score === null
          ? { notes: state.notes, channelVolumeMap: null }
          : mpm.dynamics.renderDynamics(state.notes, ctx.report);
    if (channelVolumeMap !== null) dated.appendChild(channelVolumeMap.getXml());
    const positionMap = mpm.movement !== null ? mpm.movement.renderMovementToMap(ctx) : null;
    if (positionMap !== null) dated.appendChild(positionMap.getXml());

    return {
      ...state,
      notes,
      channelVolume: channelVolumeMap === null ? null : Performance.seededTable(channelVolumeMap),
      position: positionMap === null ? null : Performance.seededTable(positionMap),
    };
  }

  /**
   * Metrical accentuation: the beat position of every note, turned into a velocity offset. The
   * part's own `timeSignatureMap` if it brought one, the global one otherwise — which is the
   * one thing this stage needs from {@link GlobalRender}.
   *
   * Generic in the phase, because this stage and rubato commute: the beat is measured from a
   * row's symbolic `date`, which rubato does not touch (rubato rewrites `date.perf` and
   * `date.end.perf`). It reads and writes `velocity`; rubato reads and writes neither. A negative
   * control that ran this stage *after* rubato left the suite green and every byte of all twenty
   * traced render scenarios unchanged. The real edge is the one above it — dynamics must have
   * run — and {@link VoicedPartTable} enforces that one.
   */
  private renderPartAccentuation<P extends Phase>(
    state: At<VoicedPartTable, P>,
    mpm: MpmMaps,
    global: GlobalRender,
  ): At<VoicedPartTable, P> {
    if (mpm.metricalAccentuation === null) return state;
    return {
      ...state,
      notes: mpm.metricalAccentuation.renderAccentuation(
        state.notes,
        Performance.timeSignaturesFor(state, global),
        this.getPPQ(),
      ),
    };
  }

  /** The time signatures accentuation counts beats against: the part's, else the global ones. */
  private static timeSignaturesFor(
    state: PartTable,
    global: GlobalRender,
  ): readonly TimeSignature[] {
    const { timeSignatureMap } = state.collected;
    return readTimeSignatures(
      timeSignatureMap !== null ? timeSignatureMap : global.timeSignatureMap,
    );
  }

  /**
   * The notes of a figure a *global* ornament generated, as loud as its principal would have
   * been.
   *
   * A part's own ornaments are instantiated after the dynamics and accentuation passes, so the
   * notes they generate inherit the principal's `velocity` (`ornamentInstantiation.ts`,
   * `NOT_INHERITED`). A global map's are instantiated before either pass has run
   * ({@link distributeGlobalOrnamentation}), and both passes then read each generated note at its
   * own laid-out date: a grace note struck a beat early took the loudness the dynamics had there,
   * the middle of a crescendo that arrives at its principal, and a figure was louder or softer
   * than the same figure in a part's map. So the two passes run once more here, over a stand-in
   * for each generated note dated where its principal is (`ornament.anchor.date`), and what they
   * give the stand-in is the generated note's velocity ({@link figureVelocities}). A part's
   * figures are not in the score yet at this point, so only a global map's are touched; a score
   * without one is left alone.
   *
   * Generic in the phase for the reason {@link renderPartAccentuation} is: both passes read the
   * symbolic date and write `velocity`, nothing a phase is about.
   */
  private renderGlobalFigureLoudness<P extends Phase>(
    state: At<VoicedPartTable, P>,
    mpm: MpmMaps,
    global: GlobalRender,
    ctx: RenderContext,
  ): At<VoicedPartTable, P> {
    // as `renderPartVoices` and `renderPartAccentuation` do it, the stand-ins in the notes' place
    const loudness = (standIns: PerformedNotes): PerformedNotes => {
      const voiced =
        mpm.dynamics === null
          ? defaultVelocities(standIns)
          : mpm.dynamics.renderDynamics(standIns, ctx.report).notes;
      return mpm.metricalAccentuation === null
        ? voiced
        : mpm.metricalAccentuation.renderAccentuation(
            voiced,
            Performance.timeSignaturesFor(state, global),
            this.getPPQ(),
          );
    };
    return { ...state, notes: figureVelocities(state.notes, loudness) };
  }

  /**
   * The part's write-back: the score's table and every other map's onto their elements
   * ({@link writePerformedNotes}), once, after every pass has run: it returns nothing, so no stage
   * can follow it.
   */
  private static writePart(state: At<VoicedPartTable, 'milliseconds'>): void {
    writePerformedNotes(state.notes);
    Performance.writeTables([...state.collected.tables, state.channelVolume, state.position]);
  }

  /**
   * Articulation, first half: everything that can be expressed in the symbolic domain. It
   * shifts `date.perf`, scales `duration.perf` and changes `velocity`, and parks the
   * millisecond-domain modifiers on the notes as `articulation.*Ms` attributes for
   * {@link renderPartMilliseconds} to consume once milliseconds exist. That split is the reason
   * `ArticulationMap` has two entry points. A part without a score is not articulated and reports
   * nothing.
   *
   * Unlike the loudness stages before it, this one is pinned to the `symbolic` phase, in both
   * directions. It must not sink below rubato: rubato's transformation of `date.perf` is
   * non-linear in the date, so articulating before and after it give different numbers. And its
   * millisecond half must not rise above the tempo pass — the same constraint one phase later.
   * Both are compile errors.
   */
  private static renderPartArticulation(
    state: At<VoicedPartTable, 'symbolic'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<VoicedPartTable, 'symbolic'> {
    if (mpm.articulation === null || state.collected.score === null) return state;
    // [knowledge] The tree pass re-sorts the score when an onset moved. The sort keys on `@date`,
    // which no pass writes, and the score was indexed in date order by `collectPartMaps`, so it
    // moves no entry and no child: the table keeps the score's order and drops the flag.
    return { ...state, notes: mpm.articulation.renderArticulation(state.notes, ctx.report).notes };
  }

  /**
   * Rubato, over every map collected for timing processing — the stage that displaces the
   * performed dates, and the reason the `symbolic` phase ends here. Rubato keeps no state from one
   * table to the next, so the maps' order does not matter.
   */
  private static renderPartRubato(
    state: At<VoicedPartTable, 'symbolic'>,
    mpm: MpmMaps,
  ): At<VoicedPartTable, 'displaced'> {
    const { rubato } = mpm;
    if (rubato === null) return state as VoicedPartTable as At<VoicedPartTable, 'displaced'>;
    const notes = rubato.renderRubato(state.notes);
    const tables = state.collected.tables.map((t) => ({
      ...t,
      notes: rubato.renderRubato(t.notes),
    }));
    return { ...state, notes, collected: { ...state.collected, tables } } as VoicedPartTable as At<
      VoicedPartTable,
      'displaced'
    >;
  }

  /**
   * Ornamentation, still in the symbolic domain: the part's own ornaments write their `ornament.*`
   * markers (`OrnamentationMap.applyToScore`), and the tick-domain markers are folded into the
   * table ({@link ornamentNotes}); {@link ornamentMilliseconds} folds the millisecond ones in
   * once the tempo pass has run — the same two-half arrangement
   * articulation has. A part without a score is not ornamented.
   *
   * Placed after rubato because Java places it there, and it is not indifferent to that: the
   * v3 ornament instantiation reads and writes `date.perf`, which rubato has just moved.
   */
  private static renderPartOrnamentation(
    state: At<VoicedPartTable, 'displaced'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<VoicedPartTable, 'displaced'> {
    const { ornamentation } = mpm;
    const { score } = state.collected;
    if (ornamentation === null || score === null) return state;
    // [knowledge] The first pass runs on the tree: it reads the notes it targets as elements, and
    // a v3 ornament clones its principal's element into the notes it generates. So the table is
    // written onto the score before it and read back after, generated notes and markers included;
    // a row read from the tree holds what a written row would have, so nothing it writes is lost.
    let { notes } = state;
    if (ornamentation.appliesToPartScore()) {
      writePerformedNotes(notes);
      ornamentation.applyToScore(score, ctx);
      notes = readPerformedNotes(score);
    }
    return { ...state, notes: ornamentNotes(notes) };
  }

  /**
   * The part's symbolic → millisecond crossing: where symbolic time finally becomes
   * `milliseconds.date` / `milliseconds.date.end`. Everything after this point works in
   * milliseconds, which is what the phase in the return type states.
   */
  private renderPartTiming(
    state: At<VoicedPartTable, 'displaced'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<VoicedPartTable, 'milliseconds'> {
    // The score first, then the other maps in collection order: each reports the tempo map's
    // diagnostics, in this order.
    const timed = (table: PerformedNotes): PerformedNotes =>
      TempoMap.renderTempo(table, this.getPPQ(), mpm.tempo, ctx.report);
    const notes = timed(state.notes);
    const tables = state.collected.tables.map((t) => ({ ...t, notes: timed(t.notes) }));
    return { ...state, notes, collected: { ...state.collected, tables } } as VoicedPartTable as At<
      VoicedPartTable,
      'milliseconds'
    >;
  }

  /**
   * The part's millisecond-domain passes. Every one of them reads `milliseconds.date`, so
   * none may run before {@link renderPartTiming} — hence the phase in the parameter type.
   *
   * - *pedal, channelVolume and position maps* get their own tempo/asynchrony treatment, on the
   *   tree. The last two deliberately skip rubato, which would put its high-frequency wobble into
   *   the dynamics and position curves.
   * - *score*, in the table: asynchrony, then articulation's millisecond modifiers, then
   *   ornamentation's ({@link ornamentMilliseconds}) — the deferred halves, in that order — and
   *   finally the four imprecision maps.
   *
   * A part with no `<score>` still gets its pedal/volume/position maps rendered; only the
   * score block is skipped, and its imprecision maps take no stream ordinal.
   */
  private renderPartMilliseconds(
    state: At<VoicedPartTable, 'milliseconds'>,
    mpm: MpmMaps,
    ctx: RenderContext,
  ): At<VoicedPartTable, 'milliseconds'> {
    const { asynchrony, imprecisionTiming } = mpm;
    const shift = (notes: PerformedNotes): PerformedNotes =>
      asynchrony === null ? notes : asynchrony.renderAsynchrony(notes);
    const { pedal } = state.collected;
    const shifted =
      pedal === null ? state.collected : Performance.withTable(state.collected, pedal, shift);
    const collected =
      imprecisionTiming === null
        ? shifted
        : Performance.imprecisePedal(shifted, imprecisionTiming, ctx);

    // the voices' own tempo and asynchrony, and no rubato
    const voice = (table: MapTable | null): MapTable | null =>
      table === null
        ? null
        : {
            ...table,
            notes: shift(TempoMap.renderTempo(table.notes, this.getPPQ(), mpm.tempo, ctx.report)),
          };
    const channelVolume = voice(state.channelVolume);
    const position = voice(state.position);

    const voiced = { ...state, collected, channelVolume, position };
    if (state.collected.score === null) return voiced;
    let { notes } = state;
    if (mpm.asynchrony !== null) notes = mpm.asynchrony.renderAsynchrony(notes);
    if (mpm.articulation !== null) notes = articulateMilliseconds(notes);
    if (mpm.ornamentation !== null) notes = ornamentMilliseconds(notes);

    if (mpm.imprecisionTiming !== null)
      notes = mpm.imprecisionTiming.renderImprecision(notes, true, ctx);
    if (mpm.imprecisionDynamics !== null)
      notes = mpm.imprecisionDynamics.renderImprecision(notes, true, ctx);
    if (mpm.imprecisionToneduration !== null)
      notes = mpm.imprecisionToneduration.renderImprecision(notes, true, ctx);
    if (mpm.imprecisionTuning !== null)
      notes = mpm.imprecisionTuning.renderImprecision(notes, true, ctx);
    return { ...voiced, notes };
  }

  /**
   * The MSM parts a *global* map of `mapType` actually reaches: all of them, minus those
   * whose MPM part declares its own map of that type (a local map shadows the global one).
   * Read-only — it builds a new list and touches neither the MSM nor this performance.
   */
  private getAllMsmPartsAffectedByGlobalMap(msm: Msm, mapType: string): Element[] {
    // A copy of the part list, which the splices below whittle down.
    const msmPartsWithoutLocalMap: Element[] = msm.getParts().toArray();

    for (const part of this.getAllParts()) {
      if (part.requireDated().getMap(mapType) !== null) {
        const msmPart = msm.getPart(
          part.getNumber(),
          part.getName(),
          part.getMidiChannel(),
          part.getMidiPort(),
        );
        if (msmPart !== null) {
          const idx = msmPartsWithoutLocalMap.indexOf(msmPart);
          if (idx !== -1) msmPartsWithoutLocalMap.splice(idx, 1);
        }
      }
    }
    return msmPartsWithoutLocalMap;
  }
}
