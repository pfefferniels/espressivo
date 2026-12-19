import { Attribute, Element } from '../../../xml/XomTypes.js';
import { getAttributeValue } from '../../../xml/tree.js';
import { GenericMap, type InstructionCodec } from './GenericMap.js';
import { type Result } from '../../../prelude/index.js';
import { type MpmParseError } from '../parseError.js';
import { resolveDynamics, subNoteDynamicsSegment, type Dynamics } from './data/dynamics.js';
import { numericDynamicsValue } from '../styles/style.js';
import { discard, filterMap, mapPresent, unwrapOr, type Report } from '../../../prelude/index.js';
import { attributeTextOf } from '../../../xml/attributes.js';
import {
  NUMBER_CODEC,
  NUMBER_OR_STRING_CODEC,
  STRING_CODEC,
  TRUE_OR_ABSENT_CODEC,
} from '../../../xml/attributeTable.js';
import {
  readPerformedNotes,
  writePerformedNotes,
  type PerformedNotes,
} from '../../render/performedNotes.js';
import { defaultVelocities, dynamicsVelocities, type DynamicsSpan } from '../../render/velocity.js';

/**
 * Everything a `<dynamics>` element can say, for {@link DynamicsMap.addDynamics} (RULE F5's
 * named-parameter shape, applied inside the library).
 *
 * Optional properties are `?:` and never `null` (RULE N1): an attribute nobody supplied is an
 * attribute that is not written.
 */
export interface AddDynamicsOptions {
  /** `@date`, in ticks. Always written. */
  readonly date: number;
  /**
   * `@volume`. A number, a style-relative name, or one of the MEI exporter's placeholders — a
   * string is written verbatim, so the wording a document used round-trips.
   */
  readonly volume: number | string;
  /** `@transition.to`, spelled as {@link volume} is; absent means a constant instruction. */
  readonly transitionTo?: number | string;
  /** `@curvature`, clamped into `[0, 1]` on the way out. */
  readonly curvature?: number;
  /** `@protraction`, clamped into `[-1, 1]` on the way out. */
  readonly protraction?: number;
  /**
   * `@subNoteDynamics`; written only when true, which is the only value the schema uses. False
   * is spelled by the attribute's absence, on add and on patch alike.
   */
  readonly subNoteDynamics?: boolean;
  /** `xml:id` of the dynamics element. */
  readonly id?: string;
}

/**
 * Curvature is a fraction of the segment's own extent, so only `[0, 1]` denotes anything; a
 * value outside it is corrected and reported rather than let through into the Bézier's control
 * points. Both clamps run wherever a curve parameter enters or leaves the map —
 * {@link DynamicsMap.getDynamicsDataOf} on the way in, the `DYNAMICS` table's codecs on the way
 * out — so an out-of-range value can neither be written to a document nor read back out of one.
 */
function clampCurvature(curvature: number, report: Report): number {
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
function clampProtraction(protraction: number, report: Report): number {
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
 * The `<dynamics>` element: each attribute named once, in the order
 * {@link DynamicsMap.addDynamics} writes them. That order is byte-visible.
 *
 * The curve parameters are clamped when written and read back as written, so a document saying
 * `curvature="5"` reports so through {@link DynamicsMap.getDynamicsOptionsOf}.
 */
const DYNAMICS: InstructionCodec<AddDynamicsOptions> = {
  localName: 'dynamics',
  attributes: {
    date: { name: 'date', codec: NUMBER_CODEC, required: true },
    volume: { name: 'volume', codec: NUMBER_OR_STRING_CODEC, required: true },
    transitionTo: { name: 'transition.to', codec: NUMBER_OR_STRING_CODEC, required: false },
    curvature: {
      name: 'curvature',
      codec: { encode: (value) => String(clampCurvature(value, discard)), decode: parseFloat },
      required: false,
    },
    protraction: {
      name: 'protraction',
      codec: { encode: (value) => String(clampProtraction(value, discard)), decode: parseFloat },
      required: false,
    },
    subNoteDynamics: { name: 'subNoteDynamics', codec: TRUE_OR_ABSENT_CODEC, required: false },
    id: { name: 'xml:id', codec: STRING_CODEC, required: false },
  },
};

/**
 * An MPM `dynamicsMap`: loudness over the timeline, as constant levels and as
 * crescendo/diminuendo transitions.
 *
 * Rendering has two modes and they use different MIDI mechanisms. Ordinarily each note
 * simply gets the `velocity` its date calls for. But a `<dynamics>` marked
 * `subNoteDynamics` needs loudness to change *while a note sounds*, which velocity
 * cannot express — so those spans instead pin every note to velocity 100 and emit the
 * shape as a channel-volume curve. That is why {@link DynamicsMap.renderDynamics} returns a
 * second map beside the notes: the `channelVolumeMap` the MIDI export turns into CC 7 events.
 *
 * Port of meico.mpm.elements.maps.DynamicsMap
 */
export class DynamicsMap extends GenericMap {
  private constructor(xml: Element) {
    super(xml);
  }

  /**
   * A fresh, empty `<dynamicsMap>`, or one read from an existing element. The empty form is
   * total, the parsing one is not; see {@link GenericMap.emptyMapElement}.
   */
  static createDynamicsMap(): DynamicsMap;
  static createDynamicsMap(xml: Element): Result<DynamicsMap, MpmParseError>;
  static createDynamicsMap(xml?: Element): DynamicsMap | Result<DynamicsMap, MpmParseError> {
    return xml === undefined
      ? new DynamicsMap(GenericMap.emptyMapElement('dynamicsMap'))
      : GenericMap.makeMap(xml, 'DynamicsMap', (elt) => new DynamicsMap(elt));
  }

  /**
   * Add a `<dynamics>`, after every entry already at its date.
   *
   * Attributes are written in the order of the `DYNAMICS` table: `date`, `volume`,
   * `transition.to`, `curvature`, `protraction`, `subNoteDynamics`, `xml:id`, each omitted where
   * the caller supplied nothing, and `subNoteDynamics` where it is false. The curve parameters
   * are clamped in the element, not in the caller's object.
   *
   * @returns the new entry's index. O(entries).
   */
  addDynamics(dynamics: AddDynamicsOptions): number {
    return this.addInstruction(DYNAMICS, dynamics);
  }

  getDynamicsDataAt(date: number): Dynamics | null {
    for (let i = this.getElementIndexBeforeAt(date); i >= 0; --i) {
      const dd = this.getDynamicsDataOf(i);
      if (dd !== null) return dd;
    }
    return null;
  }

  /**
   * Read the dynamics instruction at `index` into a {@link Dynamics}, resolving
   * style-relative names such as `"forte"` through the style in scope (found by scanning
   * backwards for the nearest preceding `<style>`). Returns null if the entry is not a
   * usable `<dynamics>`.
   *
   * The two curve parameters are read only in the transition branch: a constant
   * instruction has no curve for them to shape. Each is clamped to its valid range on the
   * way in (see {@link clampCurvature}).
   *
   * What the declared shape leaves out, {@link resolveDynamics} fills in — an absent
   * `transition.to` becomes a target equal to `volume`, and absent curve parameters become
   * 0.0.
   */
  getDynamicsDataOf(index: number, report: Report = discard): Dynamics | null {
    const i = this.resolveEntryIndex(index, DYNAMICS.localName);
    if (i < 0) return null;
    const entry = this.entryAt(i);
    const e = entry.value;
    const a = DYNAMICS.attributes;

    const volumeString = attributeTextOf(e, a.volume.name);
    if (volumeString === null) return null;
    const style = this.getStyle('dynamics', this.findStyleNameAt(i));

    const transitionToString = attributeTextOf(e, a.transitionTo.name);
    const subNoteDynamics = attributeTextOf(e, a.subNoteDynamics.name);

    return resolveDynamics({
      startDate: entry.key,
      endDate: this.nextDateOfType(i, DYNAMICS.localName),
      volumeString,
      volume: numericDynamicsValue(volumeString, style, report),
      transitionToString,
      transitionTo:
        transitionToString === null
          ? null
          : numericDynamicsValue(transitionToString, style, report),
      curvature:
        transitionToString === null
          ? null
          : mapPresent(attributeTextOf(e, a.curvature.name), (text) =>
              clampCurvature(parseFloat(text), report),
            ),
      protraction:
        transitionToString === null
          ? null
          : mapPresent(attributeTextOf(e, a.protraction.name), (text) =>
              clampProtraction(parseFloat(text), report),
            ),
      subNoteDynamics: subNoteDynamics !== null && a.subNoteDynamics.codec.decode(subNoteDynamics),
    });
  }

  /**
   * The dynamics instruction at `index` as the options that would write it — the document as it
   * stands, with nothing resolved and nothing defaulted. Null if the entry is not a
   * `<dynamics>`, or lacks `@date` or `@volume`, which {@link addDynamics} requires.
   *
   * The complement of {@link getDynamicsDataOf}, not a variant of it: that one answers what the
   * renderer will do, this one what the document says. An absent `@curvature` and
   * `curvature="0"` render identically and are not the same instruction to rewrite.
   *
   * The curve parameters are reported as written, out-of-range values included, where
   * {@link getDynamicsDataOf} clamps them — a document saying `curvature="5"` is a document
   * that has to be told so. {@link addDynamics} and {@link updateDynamicsAt} still refuse to
   * write one, so the clamp holds on every path out.
   */
  getDynamicsOptionsOf(index: number): AddDynamicsOptions | null {
    return this.instructionOptionsOf(index, DYNAMICS);
  }

  /**
   * Patch the `<dynamics>` at `index` in place: a field the patch omits is left alone, one it
   * carries as `undefined` has its attribute removed, anything else is written as
   * {@link addDynamics} writes it — `curvature` and `protraction` clamped, `subNoteDynamics:
   * false` as no attribute. Patching `date` re-sorts the map
   * ({@link GenericMap.updateInstructionAt}).
   *
   * @returns false if the entry is not a `<dynamics>`, in which case nothing was written.
   */
  updateDynamicsAt(index: number, patch: Partial<AddDynamicsOptions>): boolean {
    return this.updateInstructionAt(index, DYNAMICS, patch);
  }

  /**
   * This map's readable `<dynamics>` instructions, in its order, as the velocity and
   * channel-volume passes walk them. A span is sub-note where its instruction says so and is not
   * the map's last entry. Reports what resolving a style-relative volume reports, once per call.
   * O(entries).
   */
  getDynamicsSpans(report: Report = discard): readonly DynamicsSpan[] {
    return filterMap(this.getAllElements(), (_entry, index) => {
      const dynamics = this.getDynamicsDataOf(index, report);
      if (dynamics === null) return null;
      return { dynamics, subNote: dynamics.subNoteDynamics && index < this.size() - 1 };
    });
  }

  /**
   * Render this map over a score's table: the notes with their velocities
   * ({@link dynamicsVelocities}), and the `channelVolumeMap` the sub-note spans need (see the
   * class doc). A map with no entries renders nothing: the notes come back as they were, with no
   * `channelVolumeMap`.
   *
   * O(rows + entries), plus the sampling of each sub-note curve.
   */
  renderDynamics(
    notes: PerformedNotes,
    report: Report = discard,
  ): { readonly notes: PerformedNotes; readonly channelVolumeMap: GenericMap | null } {
    if (this.size() === 0) return { notes, channelVolumeMap: null };
    const spans = this.getDynamicsSpans(report);
    return {
      notes: dynamicsVelocities(notes, spans),
      channelVolumeMap: DynamicsMap.renderChannelVolumeMap(spans),
    };
  }

  /**
   * Write a `velocity` onto every note of `map` that {@link renderDynamics} gives one, and return
   * the `channelVolumeMap`, or null if there is nothing to do: the tree form of the pass, for a
   * map that is not a part render's table.
   */
  renderDynamicsToMap(map: GenericMap | null, report: Report = discard): GenericMap | null {
    if (map === null) return null;
    const rendered = this.renderDynamics(readPerformedNotes(map), report);
    writePerformedNotes(rendered.notes);
    return rendered.channelVolumeMap;
  }

  /**
   * The CC 7 curve of the sub-note spans, as `<volume>` entries.
   *
   * The channel volume is pinned back to 100.0 at the start of every ordinary span, but only when
   * it is not already there, so that a run of ordinary instructions does not emit a redundant
   * CC 7 event apiece. Those entries carry `mandatory="true"`, which stops the MIDI export from
   * optimising them away; without it, the reset after a sub-note curve could be dropped and the
   * curve's final volume would leak into the following notes.
   *
   * Postcondition: a new map, empty where no span needs a curve or a reset. O(spans), plus the
   * sampling of each sub-note curve.
   */
  private static renderChannelVolumeMap(spans: readonly DynamicsSpan[]): GenericMap | null {
    // `'channelVolumeMap'` contains "Map", so this cannot fail.
    const chanVolMap = unwrapOr(GenericMap.createGenericMap('channelVolumeMap'), null);
    if (chanVolMap === null) return null;
    for (const { dynamics: dd, subNote } of spans) {
      if (subNote) {
        DynamicsMap.generateSubNoteDynamics(dd, chanVolMap);
        continue;
      }
      if (
        chanVolMap.isEmpty() ||
        getAttributeValue('value', chanVolMap.getLastElement()) !== '100.0'
      ) {
        const volE = new Element('volume', chanVolMap.getXml().getNamespaceURI());
        volE.addAttribute(new Attribute('date', String(dd.startDate)));
        volE.addAttribute(new Attribute('value', '100.0'));
        volE.addAttribute(new Attribute('mandatory', 'true'));
        chanVolMap.addElement(volE);
      }
    }
    return chanVolMap;
  }

  private static generateSubNoteDynamics(
    dynamicsData: Dynamics,
    channelVolumeMap: GenericMap,
  ): void {
    const segment = subNoteDynamicsSegment(dynamicsData, 2.0);
    // Only the first event of the curve is marked mandatory.
    let first: Element | null = null;
    for (const event of segment) {
      const e = new Element('volume', channelVolumeMap.getXml().getNamespaceURI());
      e.addAttribute(new Attribute('date', String(event[0])));
      e.addAttribute(new Attribute('value', String(event[1])));
      channelVolumeMap.addElement(e);
      first ??= e;
    }
    first?.addAttribute(new Attribute('mandatory', 'true'));
  }

  /**
   * The tree form of a part's loudness with or without a `dynamicsMap`: {@link renderDynamicsToMap}
   * where there is one, and otherwise every `<note>` of `map` at the default velocity, with no
   * `channelVolumeMap`.
   */
  static renderDynamicsToMap(
    map: GenericMap | null,
    dynamicsMap: DynamicsMap | null,
  ): GenericMap | null {
    if (dynamicsMap !== null) return dynamicsMap.renderDynamicsToMap(map);
    writePerformedNotes(defaultVelocities(readPerformedNotes(map)));
    return null;
  }
}
