/**
 * The movement instruction's curve (`src/mpm/data/movement.ts`): the position at a date, which
 * the comparison module reads, and the segment the movement pass samples.
 */
import { describe, it, expect } from 'vitest';
import {
  movementSegment,
  positionAt,
  resolveMovement,
  type Movement,
} from '../../../src/mpm/data/movement.js';
import type { Normalized } from '../../../src/units.js';
import { pairwise } from '../../../src/prelude/seq.js';
import { at } from '../../support/at.js';

/**
 * Brand a plain literal as {@link Normalized} (ARCHITECTURE.md RULE U3). RULE U2 forbids converter
 * functions in `src/`, where one would emit JavaScript and cost the brands their zero-line
 * emitted-JS proof; a test-local one emits nothing into `dist/`.
 */
const norm = (x: number): Normalized => x as Normalized;

/**
 * A resolved {@link Movement} built by hand, for the Bézier tests that take one directly.
 *
 * It goes through the real {@link resolveMovement}, so the arm choice and the defaults under
 * test are the reader's rather than a second implementation of them. `endDate` defaults to
 * `Number.MAX_VALUE`, which is what `GenericMap.nextDateOfType` answers for a last
 * instruction.
 */
function mov(o: {
  startDate?: number;
  endDate?: number;
  position?: number;
  transitionTo?: number | null;
  curvature?: number | null;
  protraction?: number | null;
  controller?: string | null;
}): Movement {
  return resolveMovement({
    startDate: o.startDate ?? 0,
    endDate: o.endDate ?? Number.MAX_VALUE,
    position: norm(o.position ?? 0.0),
    transitionTo:
      o.transitionTo === undefined || o.transitionTo === null ? null : norm(o.transitionTo),
    curvature: o.curvature ?? null,
    protraction: o.protraction ?? null,
    controller: o.controller ?? null,
  });
}

describe('Movement', () => {
  describe('MovementData.getPositionAt', () => {
    /**
     * A deliberate divergence, licensed by `positionAt` being dead on the rendering path:
     * `MovementMap` samples whole segments and never asks for a single date, in this port and
     * in meico alike, so no rendered byte depends on it.
     *
     * Java NPEs on a constant movement outside its span (MovementData.java:166 and :170).
     * Here a constant movement holds its position at every date, which is what the reachable
     * branch of the method already returned.
     */
    it('a constant movement holds its position across and past its whole span', () => {
      const md = mov({ startDate: 0, endDate: 960, position: norm(0.5) });

      expect(positionAt(md, 0)).toBe(0.5);
      expect(positionAt(md, 480)).toBe(0.5);
      expect(positionAt(md, 960)).toBe(0.5);
      expect(positionAt(md, 2000)).toBe(0.5);
    });

    it('constant movement returns position at any date', () => {
      const md = mov({ startDate: 0, endDate: 960, position: norm(0.5), transitionTo: null });

      expect(positionAt(md, 0)).toBe(0.5);
    });

    it('transition from 0 to 1: at start returns 0', () => {
      const md = mov({
        startDate: 0,
        endDate: 960,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      expect(positionAt(md, 0)).toBe(0.0);
    });

    it('transition from 0 to 1: at end returns 1', () => {
      const md = mov({
        startDate: 0,
        endDate: 960,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      expect(positionAt(md, 960)).toBe(1.0);
    });

    it('transition from 0 to 1: before start returns start position', () => {
      const md = mov({
        startDate: 100,
        endDate: 960,
        position: norm(0.3),
        transitionTo: norm(0.8),
      });

      expect(positionAt(md, 50)).toBe(0.3);
    });

    it('transition from 0 to 1: after end returns end position', () => {
      const md = mov({ startDate: 0, endDate: 960, position: norm(0.0), transitionTo: norm(1.0) });

      expect(positionAt(md, 2000)).toBe(1.0);
    });

    it('S-curve at t=0.5 gives 0.5 for symmetric case', () => {
      // y(t) = ((3 - 2t) * t^2) * (transitionTo - position) + position. With curvature and
      // protraction both 0 the x-mapping is the same cubic, so date 480 is t=0.5 and y = 0.5.
      const md = mov({
        startDate: 0,
        endDate: 960,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const midDate = 480;
      const pos = positionAt(md, midDate);
      expect(pos).toBeCloseTo(0.5, 1);
    });

    it('transition from 0.2 to 0.8: midpoint should be ~0.5', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.2),
        transitionTo: norm(0.8),
        curvature: 0.0,
        protraction: 0.0,
      });

      const pos = positionAt(md, 500);
      // ((3-2*0.5)*0.5^2)*(0.8-0.2) + 0.2 = 0.5 * 0.6 + 0.2 = 0.5
      expect(pos).toBeCloseTo(0.5, 1);
    });

    it('position decreases for downward transition', () => {
      const md = mov({
        startDate: 0,
        endDate: 960,
        position: norm(1.0),
        transitionTo: norm(0.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      expect(positionAt(md, 0)).toBe(1.0);
      expect(positionAt(md, 960)).toBe(0.0);
      const midPos = positionAt(md, 480);
      expect(midPos).toBeCloseTo(0.5, 1);
    });
  });

  describe('Inner control point X positions (via getMovementSegment)', () => {
    it('curvature=0, protraction=0 produces S-curve through midpoint', () => {
      // x1 = curvature = 0, x2 = 1 - curvature = 1.
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      expect(positionAt(md, 500)).toBeCloseTo(0.5, 1);
    });

    it('curvature=0.4, protraction=0: x1=0.4, x2=0.6', () => {
      // protraction=0 gives x1=curvature=0.4 and x2=1-curvature=0.6, which shifts the timing
      // of the transition but leaves the start and end positions exact.
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.4,
        protraction: 0.0,
      });

      expect(positionAt(md, 0)).toBe(0.0);
      expect(positionAt(md, 1000)).toBe(1.0);

      const midPos = positionAt(md, 500);
      expect(midPos).toBeGreaterThan(0.0);
      expect(midPos).toBeLessThan(1.0);
    });

    it('high curvature changes the transition shape', () => {
      const md1 = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const md2 = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.5,
        protraction: 0.0,
      });

      const pos1 = positionAt(md1, 300);
      const pos2 = positionAt(md2, 300);
      expect(pos1).toBeGreaterThanOrEqual(0);
      expect(pos1).toBeLessThanOrEqual(1);
      expect(pos2).toBeGreaterThanOrEqual(0);
      expect(pos2).toBeLessThanOrEqual(1);
      expect(Math.abs(pos1 - pos2)).toBeGreaterThan(0.01);
    });
  });

  describe('MovementData.getMovementSegment', () => {
    it('segment should have at least 4 entries (beginning, t=0, t=1, end)', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      expect(segment.length).toBeGreaterThanOrEqual(4);
    });

    it('all position values are scaled by 127', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      for (const point of segment) {
        expect(point[1]).toBeGreaterThanOrEqual(0);
        expect(point[1]).toBeLessThanOrEqual(127);
      }
    });

    it('first point position is position * 127', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.5),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      // First entry is the beginning: [startDate, position * 127]
      expect(at(segment, 0)[0]).toBe(0);
      expect(at(segment, 0)[1]).toBeCloseTo(0.5 * 127, 5);
    });

    it('last point position is transitionTo * 127', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(0.8),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      const last = at(segment, segment.length - 1);
      expect(last[0]).toBe(1000);
      expect(last[1]).toBeCloseTo(0.8 * 127, 5);
    });

    it('segment dates are within [startDate, endDate]', () => {
      const md = mov({
        startDate: 100,
        endDate: 500,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      for (const point of segment) {
        expect(point[0]).toBeGreaterThanOrEqual(100);
        expect(point[0]).toBeLessThanOrEqual(500);
      }
    });

    it('curve subdivision creates more points for larger transitions', () => {
      const mdSmall = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(0.1),
        curvature: 0.0,
        protraction: 0.0,
      });

      const mdLarge = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segSmall = movementSegment(mdSmall, norm(0.1));
      const segLarge = movementSegment(mdLarge, norm(0.1));

      expect(segLarge.length).toBeGreaterThanOrEqual(segSmall.length);
    });

    it('dates are monotonically non-decreasing', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.3,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      pairwise(segment).forEach(([before, after]) => {
        expect(after[0]).toBeGreaterThanOrEqual(before[0]);
      });
    });

    it('position values transition smoothly from start to end', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      pairwise(segment).forEach(([before, after]) => {
        expect(after[1]).toBeGreaterThanOrEqual(before[1] - 0.001);
      });
    });

    it('full range: position 0 to 1 gives 0 to 127', () => {
      const md = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.0),
        transitionTo: norm(1.0),
        curvature: 0.0,
        protraction: 0.0,
      });

      const segment = movementSegment(md, norm(0.1));
      expect(at(segment, 0)[1]).toBeCloseTo(0, 5);
      expect(at(segment, segment.length - 1)[1]).toBeCloseTo(127, 5);
    });

    /**
     * The structural difference between the two arms, and the reason `Movement` is a sum
     * where `Dynamics` is not: a transition gets an exact `[endDate, transitionTo]` pushed
     * onto the back after subdivision, a constant gets nothing. Both still get the exact
     * start point unshifted onto the front, which is why the flat series is 3 long and not
     * 2 — the sampled t=0 point coincides with it and is deliberately duplicated.
     *
     * A control measured the hole: pushing an end point onto the constant arm as well leaves
     * `npm run gate` and this whole file green, and is caught only by
     * `tests/comparison/pedal.test.ts`, three layers away.
     */
    it('a constant movement gets NO exact end point, where a transition does', () => {
      const flat = mov({ startDate: 0, endDate: 1000, position: norm(0.5) });
      const flatSegment = movementSegment(flat, norm(0.1));
      // [startDate, position], then the sampler's own t=0 and t=1, both the same point
      expect(flatSegment.length).toBe(3);
      expect(flatSegment.map((p) => p[0])).toEqual([0, 0, 0]);
      expect(flatSegment.map((p) => p[1])).toEqual([63.5, 63.5, 63.5]);

      const moving = mov({
        startDate: 0,
        endDate: 1000,
        position: norm(0.5),
        transitionTo: norm(0.5),
        curvature: 0.0,
        protraction: 0.0,
      });
      const movingSegment = movementSegment(moving, norm(0.1));
      // Same endpoints and so the same (nil) subdivision, but one entry longer: the
      // pushed [endDate, transitionTo].
      expect(movingSegment.length).toBe(4);
      expect(movingSegment[movingSegment.length - 1]).toEqual([1000, 63.5]);
    });
  });
});
