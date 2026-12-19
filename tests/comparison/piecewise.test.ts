/**
 * The piecewise-curve engine: the grid walk and its three cell rules, against their contracts.
 */
import { describe, expect, it } from 'vitest';
import {
  cappedCell,
  constantCell,
  integrateDifference,
  integratedCell,
  type CellPrice,
} from '../../src/comparison/piecewise.js';
import { CompensatedSum } from '../../src/comparison/quadrature.js';
import type { ComparisonWindow } from '../../src/comparison/window.js';

const TPQ = 720;

function windowOf(startQuarters: number, endQuarters: number): ComparisonWindow {
  return { startQuarters, endQuarters, rule: 'explicit', metricGuarantee: 'unconditional' };
}

const flat = (mass: number, capped = false): CellPrice => ({
  mass,
  capped,
  densityAt: () => mass,
});

describe('integrateDifference', () => {
  it('prices each cell once, in grid order, and records its bounds', () => {
    const seen: (readonly [number, number])[] = [];
    const result = integrateDifference([0, 360, 1440, 2880], windowOf(0, 4), TPQ, (s, e) => {
      seen.push([s, e]);
      return flat(1);
    });
    expect(seen).toEqual([
      [0, 360],
      [360, 1440],
      [1440, 2880],
    ]);
    expect(result.cells.map((cell) => [cell.startTicks, cell.endTicks])).toEqual(seen);
    expect(result.cells.map((cell) => [cell.startQuarters, cell.endQuarters])).toEqual([
      [0, 0.5],
      [0.5, 2],
      [2, 4],
    ]);
  });

  it('sums the masses in grid order with compensation, and divides by the window length', () => {
    const masses = [1e16, 1, -1e16, 3];
    const grid = [0, 1, 2, 3, 4];
    const result = integrateDifference(grid, windowOf(0, 8), TPQ, (s) => flat(masses[s] ?? 0));
    const expected = new CompensatedSum();
    for (const mass of masses) expected.add(mass);
    expect(result.distance).toBe(expected.total);
    expect(result.distance).toBe(4);
    expect(result.mean).toBe(0.5);
  });

  it('reports capped exactly when some cell was', () => {
    const none = integrateDifference([0, 1, 2], windowOf(0, 1), TPQ, () => flat(1));
    const one = integrateDifference([0, 1, 2], windowOf(0, 1), TPQ, (s) => flat(1, s === 1));
    expect(none.capped).toBe(false);
    expect(one.capped).toBe(true);
    expect(one.cells.map((cell) => cell.capped)).toEqual([false, true]);
  });

  it('keeps the fields a price adds beyond the three it must carry', () => {
    const result = integrateDifference([0, 720], windowOf(0, 1), TPQ, () => ({
      ...flat(2),
      density: 7,
    }));
    expect(result.cells[0]?.density).toBe(7);
  });

  it('is zero with no cells, and has no mean over an empty window', () => {
    expect(integrateDifference([], windowOf(0, 4), TPQ, () => flat(1))).toEqual({
      distance: 0,
      mean: 0,
      cells: [],
      capped: false,
    });
    expect(integrateDifference([], windowOf(4, 4), TPQ, () => flat(1)).mean).toBeNull();
  });
});

describe('constantCell', () => {
  it('is the density times the cell length in quarters, constant across the cell', () => {
    const cell = constantCell({ distance: 3, capped: true }, 720, 1800, TPQ);
    expect(cell.mass).toBe(3 * 1.5);
    expect(cell.capped).toBe(true);
    expect(cell.densityAt(1)).toBe(3);
    expect(cell.densityAt(2.4)).toBe(3);
  });
});

describe('integratedCell', () => {
  it('integrates |difference| / jnd across a sign change, in quarters', () => {
    // f(t) = t − 1080 on [720, 1800]: two triangles meeting at the root, 360 and 720 ticks wide.
    const difference = (ticks: number) => ticks - 1080;
    const cell = integratedCell(difference, 2, 720, 1800, TPQ, []);
    const exact = (360 * 360) / 2 + (720 * 720) / 2;
    expect(cell.mass).toBeCloseTo(exact / TPQ / 2, 9);
    expect(cell.capped).toBe(false);
    expect(cell.densityAt(1)).toBe(Math.abs(720 - 1080) / 2);
  });

  it('is unchanged in every bit when the difference changes sign', () => {
    const difference = (ticks: number) => Math.sin(ticks / 300) - 0.2;
    const ab = integratedCell(difference, 0.1, 0, 2880, TPQ, [1440]);
    const ba = integratedCell((ticks) => -difference(ticks), 0.1, 0, 2880, TPQ, [1440]);
    expect(ba.mass).toBe(ab.mass);
  });
});

describe('cappedCell', () => {
  it('never lets the density exceed the cap', () => {
    const cell = cappedCell(() => 50, 1, 20, 0, 1440, TPQ, []);
    expect(cell.mass).toBeCloseTo(20 * 2, 12);
    expect(cell.capped).toBe(true);
    expect(cell.densityAt(1)).toBe(20);
  });

  it('equals the uncapped integral where the difference stays under the cap', () => {
    const difference = (ticks: number) => ticks / 720 - 1;
    const capped = cappedCell(difference, 0.5, 20, 0, 1440, TPQ, []);
    const plain = integratedCell(difference, 0.5, 0, 1440, TPQ, []);
    expect(capped.capped).toBe(false);
    expect(capped.mass).toBeCloseTo(plain.mass, 12);
    expect(capped.densityAt(0.5)).toBe(plain.densityAt(0.5));
  });
});
