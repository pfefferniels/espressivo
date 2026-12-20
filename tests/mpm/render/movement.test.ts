/**
 * The movement pass: how it reads a `<movementMap>` (`readMovementInstructions`), the position a
 * `<movement>` without one inherits (PARITY.md, "Fixed bugs", P2), and the `<positionMap>` it
 * samples (`renderPositionMap`), end to end through `perform` where the curve's shape matters.
 */
import { describe, it, expect } from 'vitest';
import {
  readMovementInstructions,
  renderPositionMap,
  type MovementInstructions,
} from '../../../src/mpm/render/movement.js';
import { renderContext, type RenderOptions } from '../../../src/mpm/RenderOptions.js';
import { parsedNumber } from '../../../src/fields/read.js';
import type { Movement } from '../../../src/mpm/data/movement.js';
import { at } from '../../support/at.js';
import { mapRecordOf } from '../../support/documents.js';
import { performedText } from '../../support/perform.js';

/** The `<movementMap>` holding `movements`, as the movement pass reads it. */
function instructionsOf(movements: string): MovementInstructions {
  return readMovementInstructions(mapRecordOf(`<movementMap>${movements}</movementMap>`));
}

/** The movement entry `index` of `movements` reads as; null where it reads as none. */
function movementAt(movements: string, index: number): Movement | null {
  return at(instructionsOf(movements).movements, index, 'reading').value;
}

/** The movement entry `index` of `movements` reads as, checked. */
function readMovementAt(movements: string, index = 0): Movement {
  const movement = movementAt(movements, index);
  if (movement === null) throw new Error(`entry ${String(index)} reads as no movement`);
  return movement;
}

/** The `[date, value]` of every `<position>` `instructions` sample under `options`. */
function sampled(instructions: MovementInstructions, options?: RenderOptions): number[][] {
  const ctx = options === undefined ? undefined : renderContext(options);
  return renderPositionMap(instructions, ctx).entries.map((entry) => [
    parsedNumber(entry.date) ?? NaN,
    parsedNumber(entry.value) ?? NaN,
  ]);
}

const TWO_MOVEMENTS =
  '<movement date="0" position="0" transition.to="1"/>' +
  '<movement date="1000" position="1" transition.to="0"/>';

describe('readMovementInstructions', () => {
  it('reads a movement with a transition as transitioning, its span ending at the next one', () => {
    const movement = readMovementAt(TWO_MOVEMENTS);
    expect(movement).toMatchObject({ kind: 'transitioning', startDate: 0, endDate: 1000 });
    expect(movement.position).toBe(0);
    expect(movement.kind === 'transitioning' ? movement.transitionTo : null).toBe(1);
  });

  it('gives the last movement a span that never ends', () => {
    expect(readMovementAt(TWO_MOVEMENTS, 1).endDate).toBe(Number.MAX_VALUE);
  });

  it('falls back to the reader defaults where the attributes are absent', () => {
    expect(
      readMovementAt('<movement date="0.0" position="0.2" transition.to="0.9"/>'),
    ).toMatchObject({ curvature: 0.4, protraction: 0.0, controller: 'sustain' });
  });

  it('reads curvature, protraction and controller as written', () => {
    expect(
      readMovementAt(
        '<movement date="0" position="0.2" transition.to="0.9" curvature="0.8" ' +
          'protraction="0.5" controller="soft"/>',
      ),
    ).toMatchObject({ curvature: 0.8, protraction: 0.5, controller: 'soft' });
  });

  // `@controller` is a plain attribute: an `xml:id` beside it is no controller, and the
  // controller is read wherever an `xml:id` is also present.
  it('reads the controller from the plain attribute, not from the xml:id', () => {
    expect(
      readMovementAt('<movement date="0.0" position="0" controller="soft" xml:id="mov-1"/>'),
    ).toMatchObject({ controller: 'soft' });
    expect(readMovementAt('<movement date="0.0" position="0" xml:id="mov-1"/>')).toMatchObject({
      controller: 'sustain',
    });
  });
});

describe('position inheritance (PARITY.md, "Fixed bugs", P2)', () => {
  it('inherits the preceding movement transition.to when there is one', () => {
    const movements =
      '<movement date="0.0" position="0.1" transition.to="0.4"/>' +
      '<movement date="480.0" position="0.4" transition.to="0.7"/><movement date="960.0"/>';
    expect(readMovementAt(movements, 2).position).toBe(0.7);
  });

  // Java NPEs here (MovementMap.java:200). A silent 0 would place the movement at "fully
  // released" as if that were a real reading, so the port skips it and renders the rest.
  it('skips a movement whose inherited position is unavailable, and reports it', () => {
    const movements =
      '<movement date="0.0" position="0.1" transition.to="0.4"/>' +
      '<movement date="480.0" position="0.4"/><movement date="960.0"/>';
    const instructions = instructionsOf(movements);
    const skipped = at(instructions.movements, 2, 'reading');
    expect(skipped.value).toBeNull();
    expect(skipped.reports).toEqual([expect.stringContaining('transition.to')]);
    // The neighbours are untouched: this is a skip, not an aborted parse.
    expect(readMovementAt(movements, 0).position).toBe(0.1);
    expect(readMovementAt(movements, 1).position).toBe(0.4);
  });

  it('renders the rest of the map when one movement is skipped', () => {
    const instructions = instructionsOf(
      '<movement date="0.0" position="0.1" transition.to="0.4"/>' +
        '<movement date="480.0" position="0.4"/><movement date="960.0"/>' +
        '<movement date="1440.0" position="0.9" transition.to="1.0"/>',
    );
    const dates = sampled(instructions).map(([date]) => date);
    expect(dates.length).toBeGreaterThan(0);
    expect(dates.some((date) => date !== undefined && date >= 960 && date < 1440)).toBe(false);
  });

  // Entry 0 is a predecessor like any other: a scan stopping one entry short yields 0 here
  // (GH issue #2, PARITY.md §1).
  it('examines entry 0, so a movement inheriting from it gets its transition.to', () => {
    const movements = '<movement date="0.0" position="0.1" transition.to="0.4"/>';
    expect(readMovementAt(`${movements}<movement date="480.0"/>`, 1).position).toBe(0.4);
  });

  it('skips a movement whose entry-0 predecessor has no transition.to', () => {
    expect(
      movementAt('<movement date="0.0" position="0.1"/><movement date="480.0"/>', 1),
    ).toBeNull();
  });

  it('yields 0 where no <movement> precedes the one that needs a position', () => {
    const movements = '<style date="0.0" name.ref="irrelevant"/><movement date="480.0"/>';
    expect(readMovementAt(movements, 1).position).toBe(0);
  });
});

describe('renderPositionMap', () => {
  it('samples nothing for a map of no entries', () => {
    expect(sampled(instructionsOf(''))).toEqual([]);
  });

  it('samples every movement but the map’s last, which only marks where the transition aims', () => {
    const positions = sampled(instructionsOf(TWO_MOVEMENTS));
    expect(positions.length).toBeGreaterThan(0);
    expect(at(positions, 0)).toEqual([0, 0]);
    expect(at(positions, positions.length - 1)).toEqual([1000, 127]);
    expect(positions.every(([date]) => date !== undefined && date <= 1000)).toBe(true);
  });

  it('samples nothing for a movement that starts before 0', () => {
    const movements =
      '<movement date="-100" position="0" transition.to="1"/>' +
      '<movement date="1000" position="1"/>';
    expect(sampled(instructionsOf(movements))).toEqual([]);
  });

  it('samples at movementSampleMaxStep, 0.1 by default', () => {
    const instructions = instructionsOf(TWO_MOVEMENTS);
    const atDefault = sampled(instructions).length;
    expect(sampled(instructions, {})).toHaveLength(atDefault);
    expect(sampled(instructions, { movementSampleMaxStep: 0.1 })).toHaveLength(atDefault);
    expect(sampled(instructions, { movementSampleMaxStep: 0.5 }).length).toBeLessThan(atDefault);
    expect(sampled(instructions, { movementSampleMaxStep: 0.02 }).length).toBeGreaterThan(
      atDefault,
    );
  });
});

describe('a performed movementMap', () => {
  const MSM =
    `<msm title="movement" pulsesPerQuarter="720"><global><dated/></global>` +
    `<part name="Piano" number="1" midi.channel="0" midi.port="0"><dated>` +
    `<timeSignatureMap><timeSignature date="0.0" numerator="4" denominator="4"/></timeSignatureMap>` +
    `<score>${Array.from(
      { length: 8 },
      (_, i) =>
        `<note xml:id="n${String(i)}" date="${String(i * 720)}.0" midi.pitch="60.0" duration="720.0"/>`,
    ).join('')}</score></dated></part></msm>`;

  /** A performance at 120 bpm whose movement from 0.2 to 0.9 has `shape` and `controller`. */
  function mpm(controller: string, shape = ''): string {
    const movement = (date: number, rest: string) =>
      `<movement date="${String(date)}" ${rest} controller="${controller}"/>`;
    return (
      `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">` +
      `<global><dated><tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>` +
      `<movementMap>${movement(0, `position="0.2" transition.to="0.9" ${shape}`)}${movement(
        2880,
        'position="0.9" transition.to="0.9"',
      )}${movement(5760, 'position="0.9" transition.to="0.9"')}</movementMap></dated></global>` +
      `<part name="Piano" number="1" midi.channel="0" midi.port="0"><dated/></part>` +
      `</performance></mpm>`
    );
  }

  /** Every `<position>` of the performed MSM, as written. */
  const positionsOf = (performed: string): string[] => performed.match(/<position [^>]*>/g) ?? [];

  it('samples the curve into the part, under its controller', () => {
    const positions = positionsOf(
      performedText(MSM, mpm('soft', 'curvature="0.8" protraction="0.5"')),
    );
    expect(positions.length).toBeGreaterThan(0);
    expect(positions.every((position) => position.includes('controller="soft"'))).toBe(true);
  });

  it('shapes the curve by curvature and protraction', () => {
    expect(
      positionsOf(performedText(MSM, mpm('soft', 'curvature="0.8" protraction="0.5"'))),
    ).not.toEqual(positionsOf(performedText(MSM, mpm('soft'))));
  });
});
