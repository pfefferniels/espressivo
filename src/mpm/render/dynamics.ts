/**
 * The dynamics pass: a `<dynamicsMap>` read from its record, the velocities it gives the
 * performed notes, and the channel-volume curve its sub-note dynamics give the MSM.
 *
 * Port of meico.mpm.elements.maps.DynamicsMap's reading and rendering.
 */
import { Attribute, Element } from '../../xml/XomTypes.js';
import { getAttributeValue } from '../../xml/tree.js';
import {
  elementAt,
  filterMap,
  optionAt,
  replay,
  reporting,
  unwrapOr,
  type Report,
  type Reported,
} from '../../prelude/index.js';
import type { DynamicsRecord, MapRecord } from '../record/document.js';
import { levelText, parsedNumber } from '../../fields/read.js';
import { clampCurvature, clampProtraction } from '../record/tables.js';
import type { OrderedEntry } from '../record/view.js';
import {
  resolveDynamics,
  subNoteDynamicsSegment,
  type Dynamics,
} from '../elements/maps/data/dynamics.js';
import { GenericMap } from '../elements/maps/GenericMap.js';
import { levelValue, mapReadingOf, nextDatesOf } from './mapReading.js';
import type { RenderScope } from './scope.js';
import type { PerformedNotes } from './performedNotes.js';
import { dynamicsVelocities, type DynamicsSpan } from './velocity.js';

/** A `<dynamicsMap>` as the dynamics pass reads it. */
export interface DynamicsInstructions {
  /** How many entries the map indexes, of any kind: a map of none leaves the notes alone. */
  readonly size: number;
  /**
   * Per indexed entry, in order, its dynamics and what reading it reported: null for an entry
   * that is no `<dynamics>` or lacks `@volume`. The pass reports the readings each time it runs.
   */
  readonly dynamics: readonly Reported<Dynamics | null>[];
}

const NO_DYNAMICS: Reported<Dynamics | null> = { value: null, reports: [] };

/**
 * One `<dynamics>` as the pass reads it: its levels resolved under the style in scope, and its
 * curve read, with its clamps reported, only where it declares a transition.
 */
function dynamicsOf(
  dynamics: DynamicsRecord,
  entry: OrderedEntry,
  endDate: number,
  styleName: string | null,
  scope: RenderScope,
  report: Report,
): Dynamics | null {
  if (dynamics.volume === null) return null;
  const transitionTo = dynamics.transitionTo;
  const curve = (value: number | null, clamp: (value: number, report: Report) => number) =>
    transitionTo === null || value === null ? null : clamp(value, report);
  return resolveDynamics({
    startDate: entry.date,
    endDate,
    volumeString: levelText(dynamics.volume),
    volume: levelValue(dynamics.volume, 'dynamics', styleName, scope, report),
    transitionToString: transitionTo === null ? null : levelText(transitionTo),
    transitionTo:
      transitionTo === null ? null : levelValue(transitionTo, 'dynamics', styleName, scope, report),
    curvature: curve(parsedNumber(dynamics.curvature), clampCurvature),
    protraction: curve(parsedNumber(dynamics.protraction), clampProtraction),
    subNoteDynamics: dynamics.subNoteDynamics === true,
  });
}

/** `map` read as the dynamics pass reads it. O(entries + styles). */
export function readDynamicsInstructions(map: MapRecord, scope: RenderScope): DynamicsInstructions {
  const { entries, styleNames } = mapReadingOf(map);
  const ends = nextDatesOf(entries, 'dynamics');
  return {
    size: entries.length,
    dynamics: entries.map((entry, index) => {
      const { instruction } = entry;
      if (instruction.kind !== 'dynamics') return NO_DYNAMICS;
      return reporting((report) =>
        dynamicsOf(
          instruction,
          entry,
          elementAt(ends, index, 'dynamics span end'),
          optionAt(styleNames, index, 'style in scope'),
          scope,
          report,
        ),
      );
    }),
  };
}

/**
 * The spans the pass shapes, in order, their readings reported to `report`: a sub-note span is
 * one whose instruction asks for `@subNoteDynamics` and is not the map's last entry.
 * O(entries).
 */
export function dynamicsSpansOf(
  instructions: DynamicsInstructions,
  report: Report,
): readonly DynamicsSpan[] {
  return filterMap(instructions.dynamics, (reading, index) => {
    const dynamics = replay(reading, report);
    if (dynamics === null) return null;
    return { dynamics, subNote: dynamics.subNoteDynamics && index < instructions.size - 1 };
  });
}

/** The latest dynamics dated at or before `date`, or null where there is none. O(entries). */
export function dynamicsAtOrBefore(
  instructions: DynamicsInstructions,
  date: number,
): Dynamics | null {
  return (
    instructions.dynamics.findLast(
      (reading) => reading.value !== null && reading.value.startDate <= date,
    )?.value ?? null
  );
}

/**
 * The volume curve of one sub-note span, sampled every two ticks, its first event mandatory.
 * O(span length).
 */
function writeSubNoteDynamics(dynamics: Dynamics, channelVolumeMap: GenericMap): void {
  let first: Element | null = null;
  for (const [date, value] of subNoteDynamicsSegment(dynamics, 2.0)) {
    const e = new Element('volume', channelVolumeMap.getXml().getNamespaceURI());
    e.addAttribute(new Attribute('date', String(date)));
    e.addAttribute(new Attribute('value', String(value)));
    channelVolumeMap.addElement(e);
    first ??= e;
  }
  first?.addAttribute(new Attribute('mandatory', 'true'));
}

/**
 * The MSM `<channelVolumeMap>` `spans` shape: each sub-note span's curve, and a mandatory volume
 * of 100 at the start of every other span unless the curve already ends there.
 * O(spans + curve events).
 */
function channelVolumeMapOf(spans: readonly DynamicsSpan[]): GenericMap | null {
  const channelVolumeMap = unwrapOr(GenericMap.createGenericMap('channelVolumeMap'), null);
  if (channelVolumeMap === null) return null;
  for (const { dynamics, subNote } of spans) {
    if (subNote) {
      writeSubNoteDynamics(dynamics, channelVolumeMap);
      continue;
    }
    if (
      channelVolumeMap.isEmpty() ||
      parseFloat(getAttributeValue('value', channelVolumeMap.getLastElement())) !== 100
    ) {
      const volume = new Element('volume', channelVolumeMap.getXml().getNamespaceURI());
      volume.addAttribute(new Attribute('date', String(dynamics.startDate)));
      volume.addAttribute(new Attribute('value', '100'));
      volume.addAttribute(new Attribute('mandatory', 'true'));
      channelVolumeMap.addElement(volume);
    }
  }
  return channelVolumeMap;
}

/**
 * `notes` with the velocities `instructions` give them, and the channel-volume map their
 * sub-note dynamics shape; a map of no entries leaves the notes alone and shapes none.
 * O(notes + entries + curve events).
 */
export function renderDynamics(
  notes: PerformedNotes,
  instructions: DynamicsInstructions,
  report: Report,
): { readonly notes: PerformedNotes; readonly channelVolumeMap: GenericMap | null } {
  if (instructions.size === 0) return { notes, channelVolumeMap: null };
  const spans = dynamicsSpansOf(instructions, report);
  return { notes: dynamicsVelocities(notes, spans), channelVolumeMap: channelVolumeMapOf(spans) };
}
