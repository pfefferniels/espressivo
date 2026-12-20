/**
 * The movement pass: a `<movementMap>` read from its record, and the MSM `<positionMap>` its
 * movements sample.
 *
 * Port of meico.mpm.elements.maps.MovementMap's reading and rendering.
 */
import { Attribute, Element } from '../../xml/XomTypes.js';
import {
  elementAt,
  optionAt,
  replay,
  reporting,
  scanl,
  unwrapOr,
  type Report,
  type Reported,
} from '../../prelude/index.js';
import type { Normalized } from '../../units.js';
import type { MapRecord, MovementRecord } from '../record/document.js';
import { lenientValue, parsedNumber } from '../../fields/read.js';
import { MOVEMENT_TABLE } from '../record/tables.js';
import { orderedEntriesOf } from '../record/view.js';
import { movementSegment, resolveMovement, type Movement } from '../elements/maps/data/movement.js';
import { GenericMap } from '../elements/maps/GenericMap.js';
import { DEFAULT_MOVEMENT_SAMPLE_MAX_STEP, type RenderContext } from '../RenderOptions.js';
import { nextDatesOf } from './mapReading.js';

/** A `<movementMap>` as the movement pass reads it. */
export interface MovementInstructions {
  /** How many entries the map indexes, of any kind. */
  readonly size: number;
  /**
   * Per indexed entry, in order, its movement and what reading it reported: null for an entry
   * that is no `<movement>`, or one with no position to read or inherit. The pass reports the
   * readings each time it runs.
   */
  readonly movements: readonly Reported<Movement | null>[];
}

const NO_MOVEMENT: Reported<Movement | null> = { value: null, reports: [] };

/**
 * The position a `<movement>` without `@position` inherits, per entry: the `@transition.to` of
 * the nearest `<movement>` before it, null where that one has none, and 0 where there is none.
 * O(entries).
 */
function inheritedPositionsOf(
  movements: readonly (MovementRecord | null)[],
): readonly (number | null)[] {
  return scanl<MovementRecord | null, number | null>(movements, 0, (inherited, movement) =>
    movement === null ? inherited : parsedNumber(movement.transitionTo),
  );
}

/** `map` read as the movement pass reads it. O(entries). */
export function readMovementInstructions(map: MapRecord): MovementInstructions {
  const entries = orderedEntriesOf(map);
  const ends = nextDatesOf(entries, 'movement');
  const inherited = inheritedPositionsOf(
    entries.map(({ instruction }) => (instruction.kind === 'movement' ? instruction : null)),
  );
  return {
    size: entries.length,
    movements: entries.map(({ instruction, date }, index) => {
      if (instruction.kind !== 'movement') return NO_MOVEMENT;
      return reporting((report) => {
        const position =
          parsedNumber(instruction.position) ?? optionAt(inherited, index, 'inherited position');
        if (position === null) {
          report(
            `Cannot read movement at index ${String(index)}: it has no position attribute and the preceding movement has no transition.to to inherit one from. Skipping it.`,
          );
          return null;
        }
        return resolveMovement({
          startDate: date,
          endDate: elementAt(ends, index, 'movement span end'),
          position: position as Normalized,
          transitionTo: lenientValue(
            MOVEMENT_TABLE.attributes.transitionTo.codec,
            instruction.transitionTo,
          ),
          curvature: parsedNumber(instruction.curvature),
          protraction: parsedNumber(instruction.protraction),
          controller: instruction.controller,
        });
      });
    }),
  };
}

/** The position curve of one movement, sampled at most `maxStepSize` apart. O(curve events). */
function writeMovement(movement: Movement, positionMap: GenericMap, maxStepSize: Normalized): void {
  for (const [date, value] of movementSegment(movement, maxStepSize)) {
    const e = new Element('position', positionMap.getXml().getNamespaceURI());
    e.addAttribute(new Attribute('date', String(date)));
    e.addAttribute(new Attribute('value', String(value)));
    e.addAttribute(new Attribute('controller', movement.controller));
    positionMap.addElement(e);
  }
}

/**
 * The MSM `<positionMap>` `instructions` sample, their readings reported to `ctx`: the curve of
 * each movement that is not the map's last entry and does not start before 0, sampled at the
 * options' `movementSampleMaxStep`. O(entries + curve events).
 */
export function renderPositionMap(
  instructions: MovementInstructions,
  ctx?: RenderContext,
): GenericMap | null {
  const report: Report | null = ctx?.report ?? null;
  const positionMap = unwrapOr(GenericMap.createGenericMap('positionMap'), null);
  const maxStepSize = (ctx?.options.movementSampleMaxStep ??
    DEFAULT_MOVEMENT_SAMPLE_MAX_STEP) as Normalized;
  instructions.movements.forEach((reading, index) => {
    const movement = report === null ? reading.value : replay(reading, report);
    if (movement === null) return;
    if (positionMap !== null && index < instructions.size - 1 && movement.startDate >= 0)
      writeMovement(movement, positionMap, maxStepSize);
  });
  return positionMap;
}
