import { describe, it, expect } from 'vitest';
import { okValue } from '../../support/result.js';
import { expectOptionsRoundTrip } from '../../support/optionsRoundTrip.js';
import { TempoMap, type AddTempoOptions } from '../../../src/mpm/elements/maps/TempoMap.js';
import {
  resolveTempo,
  type ConstantTempo,
  type Tempo,
  type TransitioningTempo,
} from '../../../src/mpm/elements/maps/data/tempo.js';
import { GenericMap } from '../../../src/mpm/elements/maps/GenericMap.js';
import { Element, Attribute } from '../../../src/xml/XomTypes.js';

/**
 * Narrow a read tempo to the transitioning arm, failing the test if it is not one. The
 * discriminant is the predicate, so "is a transition" and "has a `transitionTo` to read" are
 * one check rather than two.
 */
function expectTransitioning(tempo: Tempo | null): TransitioningTempo {
  if (tempo === null || tempo.kind !== 'transitioning')
    throw new Error(`expected a transitioning tempo, got ${JSON.stringify(tempo)}`);
  return tempo;
}

/** As {@link expectTransitioning}, for the constant arm. */
function expectConstant(tempo: Tempo | null): ConstantTempo {
  if (tempo === null || tempo.kind !== 'constant')
    throw new Error(`expected a constant tempo, got ${JSON.stringify(tempo)}`);
  return tempo;
}

/**
 * A constant tempo built by hand, for the millisecond computations that take one directly.
 *
 * `endDate` defaults to `Number.MAX_VALUE` — what `GenericMap.nextDateOfType` answers for a
 * last instruction, and what the constant-tempo formula ignores.
 */
function constantTempo(o: {
  startDate: number;
  endDate?: number;
  beatLength: number;
  bpm: number;
}): ConstantTempo {
  return {
    kind: 'constant',
    startDate: o.startDate,
    endDate: o.endDate ?? Number.MAX_VALUE,
    beatLength: o.beatLength,
    bpmString: String(o.bpm),
    bpm: o.bpm,
  };
}

/** A transitioning tempo built by hand, for the Simpson's-rule tests. */
function transitioningTempo(o: {
  startDate: number;
  endDate: number;
  beatLength: number;
  bpm: number;
  transitionTo: number;
  meanTempoAt: number;
  exponent: number;
}): TransitioningTempo {
  return {
    kind: 'transitioning',
    startDate: o.startDate,
    endDate: o.endDate,
    beatLength: o.beatLength,
    bpmString: String(o.bpm),
    bpm: o.bpm,
    transitionToString: String(o.transitionTo),
    transitionTo: o.transitionTo,
    meanTempoAt: o.meanTempoAt,
    exponent: o.exponent,
  };
}

describe('TempoMap', () => {
  describe('createTempoMap', () => {
    it('should create an empty tempo map', () => {
      const map = TempoMap.createTempoMap();
      expect(map).not.toBeNull();
      expect(map!.getType()).toBe('tempoMap');
    });

    it('should start with size 0', () => {
      const map = TempoMap.createTempoMap();
      expect(map.size()).toBe(0);
      expect(map.isEmpty()).toBe(true);
    });

    it('should have an XML element', () => {
      const map = TempoMap.createTempoMap();
      expect(map.getXml()).not.toBeNull();
      expect(map.getXml()!.getLocalName()).toBe('tempoMap');
    });
  });

  describe('addTempo', () => {
    it('should add a constant tempo instruction', () => {
      const map = TempoMap.createTempoMap();
      const index = map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });
      expect(index).toBeGreaterThanOrEqual(0);
      expect(map.size()).toBe(1);
    });

    it('should add tempo at the correct date', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });

      expect(map.size()).toBe(2);
      expect(map.getFirstElement()!.getAttributeValue('date')).toBe('0');
      expect(map.getFirstElement()!.getAttributeValue('bpm')).toBe('100');
      expect(map.getLastElement()!.getAttributeValue('date')).toBe('960');
      expect(map.getLastElement()!.getAttributeValue('bpm')).toBe('140');
    });

    it('should add a tempo with transition', () => {
      const map = TempoMap.createTempoMap();
      const index = map.addTempo({
        date: 0,
        bpm: '120',
        transitionTo: '140',
        meanTempoAt: 0.5,
        beatLength: 0.25,
      });
      expect(index).toBeGreaterThanOrEqual(0);

      const elem = map.getElement(index)!;
      expect(elem.getAttributeValue('bpm')).toBe('120');
      expect(elem.getAttributeValue('transition.to')).toBe('140');
      expect(elem.getAttributeValue('meanTempoAt')).toBe('0.5');
      expect(elem.getAttributeValue('beatLength')).toBe('0.25');
    });

    it('should add a tempo with transition and id', () => {
      const map = TempoMap.createTempoMap();
      const index = map.addTempo({
        date: 0,
        bpm: '120',
        transitionTo: '140',
        meanTempoAt: 0.5,
        beatLength: 0.25,
        id: 'tempo-1',
      });

      const elem = map.getElement(index)!;
      const idAttr = elem.getAttribute('id', 'http://www.w3.org/XML/1998/namespace');
      expect(idAttr).not.toBeNull();
      expect(idAttr!.getValue()).toBe('tempo-1');
    });

    it('should take a numeric bpm as readily as a spelled one', () => {
      const map = TempoMap.createTempoMap();
      const index = map.addTempo({ date: 0, bpm: 120, beatLength: 0.25 });
      expect(map.size()).toBe(1);
      expect(map.getElement(index)!.getAttributeValue('bpm')).toBe('120');
    });

    /**
     * The whole element, byte for byte: no fixture writes a `<tempo>`, so this is what pins the
     * attribute order of the `TEMPO` table and the number spelling of its codecs (RULE T4).
     */
    it('should write every attribute in serialization order', () => {
      const map = TempoMap.createTempoMap();
      const xml = map
        .getElement(
          map.addTempo({
            date: 720,
            bpm: 60,
            transitionTo: 'Presto',
            meanTempoAt: 0.5,
            beatLength: 0.25,
            id: 'tempo-full',
          }),
        )!
        .toXML();

      expect(xml).toBe(
        '<tempo xmlns="http://www.cemfi.de/mpm/ns/1.0" date="720" bpm="60" transition.to="Presto" ' +
          'meanTempoAt="0.5" beatLength="0.25" xml:id="tempo-full" />',
      );
    });

    it('should maintain sorted order when adding out of order', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 480, bpm: '120', beatLength: 0.25 });

      expect(map.size()).toBe(3);
      expect(map.getElement(0)!.getAttributeValue('date')).toBe('0');
      expect(map.getElement(1)!.getAttributeValue('date')).toBe('480');
      expect(map.getElement(2)!.getAttributeValue('date')).toBe('960');
    });
  });

  describe('getTempoDataOf', () => {
    it('should return null for an empty map', () => {
      const map = TempoMap.createTempoMap();
      expect(map.getTempoDataOf(0)).toBeNull();
    });

    it('should return null for negative index', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });
      expect(map.getTempoDataOf(-1)).toBeNull();
    });

    it('should return TempoData for a valid constant tempo', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });

      const td = map.getTempoDataOf(0)!;
      expect(td).not.toBeNull();
      expect(td.startDate).toBe(0);
      expect(td.bpm).toBe(120);
      expect(td.beatLength).toBe(0.25);
      expect(td.bpmString).toBe('120');
    });

    it('should detect a constant tempo correctly', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });

      const td = expectConstant(map.getTempoDataOf(0));
      // The constant arm has no `transitionTo` field at all, so its absence is structural
      // rather than a null value.
      expect(td.kind).toBe('constant');
      expect('transitionTo' in td).toBe(false);
    });

    it('should handle out-of-bounds index by clamping', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });

      const td = map.getTempoDataOf(100);
      expect(td).not.toBeNull();
      expect(td!.bpm).toBe(120);
    });

    it('should set endDate to MAX_VALUE for the last tempo instruction', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });

      const td = map.getTempoDataOf(0)!;
      expect(td.endDate).toBe(Number.MAX_VALUE);
    });

    it('should set endDate to the start of the next tempo instruction', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });

      const td = map.getTempoDataOf(0)!;
      expect(td.endDate).toBe(960);
    });

    it('should retrieve multiple tempo instructions', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 480, bpm: '120', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });

      const td0 = map.getTempoDataOf(0)!;
      expect(td0.bpm).toBe(100);
      expect(td0.endDate).toBe(480);

      const td1 = map.getTempoDataOf(1)!;
      expect(td1.bpm).toBe(120);
      expect(td1.endDate).toBe(960);

      const td2 = map.getTempoDataOf(2)!;
      expect(td2.bpm).toBe(140);
      expect(td2.endDate).toBe(Number.MAX_VALUE);
    });

    it('should correctly parse a transition tempo instruction', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 }); // endpoint

      const td = expectTransitioning(map.getTempoDataOf(0));
      expect(td.bpm).toBe(60);
      expect(td.transitionTo).toBe(120);
      expect(td.meanTempoAt).toBe(0.5);
      expect(td.endDate).toBe(720);
    });

    it('should set exponent to 1.0 for meanTempoAt = 0.5 (linear)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      expect(td.exponent).toBeCloseTo(1.0, 10);
    });

    it('should convert to constant tempo if transitionTo equals bpm', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({
        date: 0,
        bpm: '120',
        transitionTo: '120',
        meanTempoAt: 0.5,
        beatLength: 0.25,
      });

      const td = expectConstant(map.getTempoDataOf(0));
      expect(td.bpm).toBe(120);
    });

    it('should convert to constant bpm at transitionTo when meanTempoAt <= 0', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0, beatLength: 0.25 });

      // meanTempoAt <= 0 means: instantly jump to transitionTo, and stay there — the
      // target becomes the tempo, in both its numeric and its written form.
      const td = expectConstant(map.getTempoDataOf(0));
      expect(td.bpm).toBe(120);
      expect(td.bpmString).toBe('120');
    });

    it('should convert to constant bpm at original bpm when meanTempoAt >= 1', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 1.0, beatLength: 0.25 });

      // meanTempoAt >= 1 means: never reach transitionTo, stay at bpm
      const td = expectConstant(map.getTempoDataOf(0));
      expect(td.bpm).toBe(60);
      expect(td.bpmString).toBe('60');
    });

    it('should set default meanTempoAt to 0.5 when transition has no meanTempoAt attribute', () => {
      const map = TempoMap.createTempoMap();
      const e = new Element('tempo', 'http://www.cemfi.de/mpm/ns/1.0');
      e.addAttribute(new Attribute('date', '0'));
      e.addAttribute(new Attribute('bpm', '60'));
      e.addAttribute(new Attribute('transition.to', '120'));
      e.addAttribute(new Attribute('beatLength', '0.25'));
      map.addElement(e);
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      expect(td.meanTempoAt).toBe(0.5);
      expect(td.exponent).toBeCloseTo(1.0, 10);
    });
  });

  describe('computeExponent', () => {
    it('exponent for meanTempoAt=0.5 is exactly 1.0', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      // ln(0.5)/ln(0.5) = 1.0
      expect(td.exponent).toBeCloseTo(1.0, 10);
    });

    it('exponent for meanTempoAt=0.3 is ln(0.5)/ln(0.3)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.3, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      const expected = Math.log(0.5) / Math.log(0.3);
      expect(td.exponent).toBeCloseTo(expected, 10);
      // Verify the approximate value (ln(0.5)/ln(0.3) ≈ 0.57571...)
      expect(td.exponent).toBeGreaterThan(0.57);
      expect(td.exponent).toBeLessThan(0.58);
    });

    it('exponent for meanTempoAt=0.7 is ln(0.5)/ln(0.7)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.7, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      const expected = Math.log(0.5) / Math.log(0.7);
      expect(td.exponent).toBeCloseTo(expected, 10);
      // Verify the approximate value (ln(0.5)/ln(0.7) ≈ 1.9433...)
      expect(td.exponent).toBeGreaterThan(1.94);
      expect(td.exponent).toBeLessThan(1.95);
    });

    it('exponent for meanTempoAt=0.1', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.1, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      const expected = Math.log(0.5) / Math.log(0.1);
      expect(td.exponent).toBeCloseTo(expected, 10);
    });

    it('exponent for meanTempoAt=0.9', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.9, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      const td = expectTransitioning(map.getTempoDataOf(0));
      const expected = Math.log(0.5) / Math.log(0.9);
      expect(td.exponent).toBeCloseTo(expected, 10);
    });
  });

  describe('getTempoAt', () => {
    it('returns 100 bpm default for an empty map', () => {
      const map = TempoMap.createTempoMap();
      expect(map.getTempoAt(0)).toBe(100.0);
      expect(map.getTempoAt(500)).toBe(100.0);
    });

    it('returns constant bpm for dates strictly after the tempo instruction', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '120', beatLength: 0.25 });

      // getTempoAt uses getElementIndexBefore (strictly before), so at date=0
      // there is nothing strictly before 0, and getTempoDataAt returns null -> default 100.
      expect(map.getTempoAt(0)).toBe(100.0);
      expect(map.getTempoAt(1)).toBe(120.0);
      expect(map.getTempoAt(500)).toBe(120.0);
      expect(map.getTempoAt(10000)).toBe(120.0);
    });

    it('returns bpm at startDate for transition', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      expect(map.getTempoAt(0)).toBe(100.0); // default because nothing strictly before date 0
    });

    it('returns the transition tempo at midpoint for linear transition (meanTempoAt=0.5)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      // pow(360/720, 1.0) * (120 - 60) + 60 = 90.
      expect(map.getTempoAt(360)).toBeCloseTo(90.0, 5);
    });

    it('returns transitionTo at endDate for transition', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.5, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      // Strictly-before puts date 720 on the first instruction, not the second, and at its
      // own endDate a transition answers with `transitionTo`.
      expect(map.getTempoAt(720)).toBeCloseTo(120.0, 5);
    });

    it('returns correct tempo for accelerando (meanTempoAt=0.3)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.3, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      // meanTempoAt < 0.5 reaches the mean tempo earlier, so the midpoint sits closer to
      // transitionTo than the linear 90 would.
      const exponent = Math.log(0.5) / Math.log(0.3);
      const t = Math.pow(0.5, exponent);
      const expectedTempo = t * (120 - 60) + 60;
      expect(map.getTempoAt(360)).toBeCloseTo(expectedTempo, 3);
      // The tempo at midpoint should be > 90 (the linear midpoint)
      expect(map.getTempoAt(360)).toBeGreaterThan(90.0);
    });

    it('returns correct tempo for ritardando (meanTempoAt=0.7)', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '60', transitionTo: '120', meanTempoAt: 0.7, beatLength: 0.25 });
      map.addTempo({ date: 720, bpm: '120', beatLength: 0.25 });

      // meanTempoAt > 0.5 reaches the mean later, so the midpoint sits closer to the starting
      // 60 than the linear 90 would.
      const exponent = Math.log(0.5) / Math.log(0.7);
      const t = Math.pow(0.5, exponent);
      const expectedTempo = t * (120 - 60) + 60;
      expect(map.getTempoAt(360)).toBeCloseTo(expectedTempo, 3);
      // The tempo at midpoint should be < 90 (the linear midpoint)
      expect(map.getTempoAt(360)).toBeLessThan(90.0);
    });

    it('handles multiple tempo instructions with correct lookup', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 480, bpm: '140', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '80', beatLength: 0.25 });

      expect(map.getTempoAt(240)).toBe(100.0);
      expect(map.getTempoAt(720)).toBe(140.0);
      expect(map.getTempoAt(1200)).toBe(80.0);
    });
  });

  describe('computeMillisecondsForConstantTempo (via computeDiffTiming)', () => {
    // Formula: (15000 * (date - startDate)) / (bpm * beatLength * ppq)
    // For quarter-note basis (beatLength = 0.25):
    //   ms = (15000 * date) / (bpm * 0.25 * ppq)

    it('120 bpm, ppq=720, date=720: should be 500ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('120 bpm, ppq=720, date=1440: should be 1000ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(1440, 720, td);
      expect(ms).toBeCloseTo(1000.0, 10);
    });

    it('120 bpm, ppq=720, date=0: should be 0ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(0, 720, td);
      expect(ms).toBeCloseTo(0.0, 10);
    });

    it('60 bpm, ppq=720, date=720: one beat at 60bpm = 1000ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 60, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(1000.0, 10);
    });

    it('240 bpm, ppq=720, date=720: one beat at 240bpm = 250ms', () => {
      const td = constantTempo({ startDate: 0, bpm: 240, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(250.0, 10);
    });

    it('120 bpm, ppq=480, date=480: should be 500ms (standard MIDI ppq)', () => {
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(480, 480, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('half-note basis (beatLength=0.5), 120 bpm, ppq=720, date=1440: 500ms', () => {
      // beatLength 0.5 makes the beat a half note: 1440 ticks at ppq 720 is one of them, and
      // one half note at 120 per minute is 500 ms.
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.5 });

      const ms = TempoMap.computeDiffTiming(1440, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });

    it('non-zero startDate: offset is subtracted', () => {
      // 1080 - 360 = 720 effective ticks, the same 500 ms as above.
      const td = constantTempo({ startDate: 360, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(1080, 720, td);
      expect(ms).toBeCloseTo(500.0, 10);
    });
  });

  describe('computeDiffTiming with null tempoData (no tempo = 100 bpm default)', () => {
    // Formula for no tempo: (600 * date) / ppq
    // This is equivalent to 100 bpm with quarter-note basis:
    // ms = (15000 * date) / (100 * 0.25 * ppq) = (15000 * date) / (25 * ppq) = (600 * date) / ppq

    it('ppq=720, date=720: should be 600ms', () => {
      const ms = TempoMap.computeDiffTiming(720, 720, null);
      expect(ms).toBeCloseTo(600.0, 10);
    });

    it('ppq=720, date=0: should be 0ms', () => {
      const ms = TempoMap.computeDiffTiming(0, 720, null);
      expect(ms).toBeCloseTo(0.0, 10);
    });

    it('ppq=720, date=1440: should be 1200ms', () => {
      const ms = TempoMap.computeDiffTiming(1440, 720, null);
      expect(ms).toBeCloseTo(1200.0, 10);
    });

    it('ppq=480, date=480: should be 600ms', () => {
      const ms = TempoMap.computeDiffTiming(480, 480, null);
      expect(ms).toBeCloseTo(600.0, 10);
    });
  });

  describe('computeMillisecondsForTempoTransition (via computeDiffTiming)', () => {
    it('linear transition 60->120 bpm over 720 ticks at ppq=720, verify with analytical', () => {
      // Simpson's rule is checked against the closed form. For a linear ramp the elapsed time
      // is the integral of 1/bpm(t) scaled by 15000/(beatLength * ppq); substituting
      // u = 60 + 60t/720 turns it into 12 * ln(120/60), so ms = 1000 * ln(2) ≈ 693.147.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      const analytical = 1000.0 * Math.log(2);
      expect(ms).toBeCloseTo(analytical, 0);
      expect(Math.abs(ms - analytical)).toBeLessThan(1.0);
    });

    it('linear transition 120->60 bpm (deceleration) over 720 ticks at ppq=720', () => {
      // The integral is symmetric in the two endpoints, so a deceleration takes the same
      // 1000 * ln(2) as the acceleration above.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 120,
        transitionTo: 60,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      const analytical = 1000.0 * Math.log(2);
      expect(ms).toBeCloseTo(analytical, 0);
      expect(Math.abs(ms - analytical)).toBeLessThan(1.0);
    });

    it('partial transition: linear 60->120 bpm, compute at midpoint (date=360)', () => {
      // The same integral stopped at the midpoint, where the tempo is 90: 12 * ln(90/60), so
      // ms = 1000 * ln(1.5) ≈ 405.465.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = TempoMap.computeDiffTiming(360, 720, td);
      const analytical = 1000.0 * Math.log(1.5);
      expect(ms).toBeCloseTo(analytical, 0);
    });

    it('non-linear transition with meanTempoAt=0.3, endDate to full', () => {
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.3,
        exponent: Math.log(0.5) / Math.log(0.3),
      });

      const msNonLinear = TempoMap.computeDiffTiming(720, 720, td);
      expect(msNonLinear).toBeGreaterThan(0);

      const tdLinear = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const msLinear = TempoMap.computeDiffTiming(720, 720, tdLinear);
      // With meanTempoAt < 0.5, tempo rises faster, so total time should be less
      expect(msNonLinear).toBeLessThan(msLinear);
    });

    it('non-linear transition with meanTempoAt=0.7, total time should be more than linear', () => {
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.7,
        exponent: Math.log(0.5) / Math.log(0.7),
      });

      const msNonLinear = TempoMap.computeDiffTiming(720, 720, td);

      const tdLinear = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 60,
        transitionTo: 120,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const msLinear = TempoMap.computeDiffTiming(720, 720, tdLinear);
      // With meanTempoAt > 0.5, tempo rises slower, so total time should be more
      expect(msNonLinear).toBeGreaterThan(msLinear);
    });

    it('Simpson rule precision for constant-like transition (same bpm values)', () => {
      // If bpm == transitionTo the reader builds the constant arm, so a datum built by
      // hand with a very small difference is what exercises the integration path.
      const td = transitioningTempo({
        startDate: 0,
        endDate: 720,
        bpm: 120,
        transitionTo: 120.001,
        beatLength: 0.25,
        meanTempoAt: 0.5,
        exponent: 1.0,
      });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(500.0, 0);
    });
  });

  describe('getTempoDataOf: the resolved read half', () => {
    // Three of the fields below are resolved by the reader and cannot come from a raw parse
    // of the element: `bpmString`, which `addTempo(TempoData)` prefers on the way back out and
    // which a byte-stable round-trip therefore needs; `exponent`, without which a declared
    // transition has no curve; and `endDate`.
    it('reads the same element through getTempoDataOf, and resolves what the raw parse could not', () => {
      const map = TempoMap.createTempoMap();
      const e = new Element('tempo');
      e.addAttribute(new Attribute('date', '100'));
      e.addAttribute(new Attribute('bpm', '120'));
      e.addAttribute(new Attribute('beatLength', '0.25'));
      e.addAttribute(new Attribute('transition.to', '140'));
      e.addAttribute(new Attribute('meanTempoAt', '0.3'));
      map.addElement(e);

      const td = expectTransitioning(map.getTempoDataOf(0));
      expect(td.startDate).toBe(100);
      expect(td.bpm).toBe(120);
      expect(td.beatLength).toBe(0.25);
      expect(td.transitionTo).toBe(140);
      expect(td.meanTempoAt).toBe(0.3);

      expect(td.bpmString).toBe('120');
      expect(td.transitionToString).toBe('140');
      expect(td.exponent).toBeCloseTo(Math.log(0.5) / Math.log(0.3), 10);
      expect(td.endDate).toBe(Number.MAX_VALUE);
    });
  });

  describe('resolveTempo', () => {
    const span = { startDate: 0, endDate: 720, beatLength: 0.25 };
    const level = (text: string) => ({ text, value: parseFloat(text) });

    it('no @transition.to at all is the constant arm', () => {
      const t = resolveTempo(span, level('120'), null, null);
      expect(t).toEqual({ kind: 'constant', ...span, bpmString: '120', bpm: 120 });
    });

    it('a @transition.to equal to @bpm is the constant arm', () => {
      expect(resolveTempo(span, level('120'), level('120'), 0.5).kind).toBe('constant');
    });

    it('a differing @transition.to is the transitioning arm, with its exponent', () => {
      const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), 0.3));
      expect(t.transitionTo).toBe(120);
      expect(t.meanTempoAt).toBe(0.3);
      expect(t.exponent).toBeCloseTo(Math.log(0.5) / Math.log(0.3), 10);
    });

    it('an absent @meanTempoAt is a linear ramp', () => {
      const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), null));
      expect(t.meanTempoAt).toBe(0.5);
      expect(t.exponent).toBe(1.0);
    });

    it('@meanTempoAt <= 0 collapses onto the target, written form included', () => {
      const t = expectConstant(resolveTempo(span, level('60'), level('120'), 0));
      expect(t.bpm).toBe(120);
      expect(t.bpmString).toBe('120');
    });

    it('@meanTempoAt >= 1 collapses onto the original tempo', () => {
      const t = expectConstant(resolveTempo(span, level('60'), level('120'), 1));
      expect(t.bpm).toBe(60);
      expect(t.bpmString).toBe('60');
    });

    /**
     * `NaN <= 0` and `NaN >= 1` are both false, so a malformed `@meanTempoAt` falls
     * through both collapses into the transition arm and poisons the exponent. Pinned
     * because it is the one place a `<tempo>` can still carry a non-number, and because a
     * `?? 0.5` "tidy-up" here would silently retime every document that has one.
     */
    it('a malformed @meanTempoAt transitions along a NaN exponent', () => {
      const t = expectTransitioning(resolveTempo(span, level('60'), level('120'), NaN));
      expect(t.meanTempoAt).toBeNaN();
      expect(t.exponent).toBeNaN();
    });

    /**
     * The claim the two arms rest on: neither `bpm` nor `transitionTo` can be absent, because
     * an unresolvable name resolves to 100.0 rather than to null — and the constant path
     * divides by `bpm`.
     */
    it('an unresolvable name resolves to 100.0, never to an absence', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: 'Allegro', beatLength: 0.25 });
      const t = expectConstant(map.getTempoDataOf(0));
      expect(t.bpm).toBe(100.0);
      expect(t.bpmString).toBe('Allegro');
    });
  });

  describe('GenericMap operations', () => {
    it('should support removeElement by index', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });

      map.removeElementAt(0);
      expect(map.size()).toBe(1);
      expect(map.getElement(0)!.getAttributeValue('bpm')).toBe('140');
    });

    it('should support getElementBeforeAt', () => {
      const map = TempoMap.createTempoMap();
      map.addTempo({ date: 0, bpm: '100', beatLength: 0.25 });
      map.addTempo({ date: 480, bpm: '120', beatLength: 0.25 });
      map.addTempo({ date: 960, bpm: '140', beatLength: 0.25 });

      const elem = map.getElementBeforeAt(500);
      expect(elem).not.toBeNull();
      expect(elem!.getAttributeValue('bpm')).toBe('120');
    });

    it('should support addStyleSwitch', () => {
      const map = TempoMap.createTempoMap();
      const index = map.addStyleSwitch(0, 'myTempoStyle');
      expect(index).toBeGreaterThanOrEqual(0);
      expect(map.size()).toBe(1);

      const elem = map.getElement(index)!;
      expect(elem.getLocalName()).toBe('style');
      expect(elem.getAttributeValue('name.ref')).toBe('myTempoStyle');
    });

    it('should support setId and getId', () => {
      const map = TempoMap.createTempoMap();
      expect(map.getId()).toBeNull();

      map.setId('tempoMap-1');
      expect(map.getId()).toBe('tempoMap-1');
    });
  });

  describe('edge cases', () => {
    it('constant tempo timing: multiple beats', () => {
      // 4 beats at 120 bpm = 2 seconds = 2000ms
      const td = constantTempo({ startDate: 0, bpm: 120, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(4 * 720, 720, td);
      expect(ms).toBeCloseTo(2000.0, 10);
    });

    it('very slow tempo: 30 bpm, one beat', () => {
      // 1 beat at 30 bpm = 2 seconds = 2000ms
      const td = constantTempo({ startDate: 0, bpm: 30, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(2000.0, 10);
    });

    it('very fast tempo: 480 bpm, one beat', () => {
      // 1 beat at 480 bpm = 0.125 sec = 125ms
      const td = constantTempo({ startDate: 0, bpm: 480, beatLength: 0.25 });

      const ms = TempoMap.computeDiffTiming(720, 720, td);
      expect(ms).toBeCloseTo(125.0, 10);
    });
  });

  /**
   * The `tempoMap === null` branch of the static entry point: with no tempo instructions
   * anywhere, the millisecond attributes are the `.perf` ones copied across verbatim.
   *
   * A negative control found the branch unpinned — skipping its first map entry entirely left
   * the whole suite and `npm run gate` green. It is reachable in production, because
   * `Performance` passes `mpm.tempo`, which is null for a performance that declares no
   * `tempoMap`.
   */
  describe('renderTempoToMap with no tempoMap at all', () => {
    const noteMap = (): GenericMap => {
      const map = okValue(GenericMap.createGenericMap('score'));
      for (const [date, dur] of [
        [0, 100],
        [100, 50],
      ]) {
        const e = new Element('note');
        e.addAttribute(new Attribute('date', String(date)));
        e.addAttribute(new Attribute('date.perf', String(date)));
        e.addAttribute(new Attribute('duration.perf', String(dur)));
        map.addElement(e);
      }
      return map;
    };

    it('copies date.perf to milliseconds.date on every entry, first one included', () => {
      const map = noteMap();
      TempoMap.renderTempoToMap(map, 720, null);
      expect(
        map.getAllElements().map((e) => e.value.getAttributeValue('milliseconds.date')),
      ).toEqual(['0', '100']);
    });

    it('derives date.end.perf from duration.perf and mirrors it into milliseconds.date.end', () => {
      const map = noteMap();
      TempoMap.renderTempoToMap(map, 720, null);
      const values = map
        .getAllElements()
        .map((e) => [
          e.value.getAttributeValue('date.end.perf'),
          e.value.getAttributeValue('milliseconds.date.end'),
        ]);
      expect(values).toEqual([
        ['100', '100'],
        ['150', '150'],
      ]);
    });

    it('prefers an existing date.end.perf over recomputing it from the duration', () => {
      const map = okValue(GenericMap.createGenericMap('score'));
      const e = new Element('note');
      e.addAttribute(new Attribute('date', '0'));
      e.addAttribute(new Attribute('date.perf', '0'));
      e.addAttribute(new Attribute('date.end.perf', '77'));
      e.addAttribute(new Attribute('duration.perf', '100'));
      map.addElement(e);

      TempoMap.renderTempoToMap(map, 720, null);
      expect(e.getAttributeValue('milliseconds.date.end')).toBe('77');
      expect(e.getAttributeValue('date.end.perf')).toBe('77');
    });
  });
});

describe('getTempoOptionsOf / updateTempoAt', () => {
  const makeMap = () => TempoMap.createTempoMap();

  it('round-trips every shape addTempo can write', () => {
    expectOptionsRoundTrip<TempoMap, AddTempoOptions>({
      makeMap,
      add: (map, o) => map.addTempo(o),
      read: (map, i) => map.getTempoOptionsOf(i),
      samples: [
        { date: 0, bpm: 120, beatLength: 0.25 },
        { date: 720, bpm: 100, transitionTo: 60, meanTempoAt: 0.3, beatLength: 0.25, id: 't1' },
        { date: 1440, bpm: 'Allegro', transitionTo: 'Presto', beatLength: 0.5 },
        { date: 2160, bpm: 92.5, beatLength: 0.125, id: 'has-a-dash' },
      ],
    });
  });

  it('reads what the document says, where getTempoDataOf reads what it renders as', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, transitionTo: 60, beatLength: 0.25 });

    // No `@meanTempoAt`. The renderer substitutes the linear ramp; the document says nothing.
    expect(map.getTempoOptionsOf(0)?.meanTempoAt).toBeUndefined();
    expect(expectTransitioning(map.getTempoDataOf(0)).exponent).toBe(1.0);

    // An unresolvable name is a name here and the hardcoded 100.0 there.
    const named = makeMap();
    named.addTempo({ date: 0, bpm: 'Allegro', beatLength: 0.25 });
    expect(named.getTempoOptionsOf(0)?.bpm).toBe('Allegro');
    expect(expectConstant(named.getTempoDataOf(0)).bpm).toBe(100.0);
  });

  it('leaves an omitted field alone, removes one patched to undefined', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, transitionTo: 60, meanTempoAt: 0.4, beatLength: 0.25 });

    expect(map.updateTempoAt(0, { bpm: 90 })).toBe(true);
    expect(map.getTempoOptionsOf(0)).toMatchObject({ bpm: 90, meanTempoAt: 0.4, transitionTo: 60 });

    map.updateTempoAt(0, { meanTempoAt: undefined });
    expect(map.getTempoOptionsOf(0)?.meanTempoAt).toBeUndefined();
    expect(map.getElement(0)?.getAttribute('meanTempoAt')).toBeNull();
  });

  it('writes through an existing attribute rather than moving it to the end', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, transitionTo: 60, beatLength: 0.25, id: 't1' });
    const before = map.getElement(0)?.toXML();

    map.updateTempoAt(0, { bpm: 120 });
    expect(map.getElement(0)?.toXML()).toBe(before);
  });

  it('never touches an attribute no option names', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, beatLength: 0.25 });
    map.getElement(0)?.addAttribute(new Attribute('corresp', 'arg1'));

    map.updateTempoAt(0, { bpm: 90, id: 't1' });
    expect(map.getElement(0)?.getAttributeValue('corresp')).toBe('arg1');
  });

  // `xml:id` is the one attribute whose qualified name differs from its local one, and
  // `tree.ts`'s `attribute` matches local names. Both halves of the patch went wrong before
  // `lookupName` existed: removal silently did nothing, and re-setting took the append arm,
  // which is remove-then-append. Neither shows in a writer's output, because every writer puts
  // `xml:id` last — so the reorder needs an attribute after it to be visible at all.
  it('patches the namespaced xml:id, in both directions', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, beatLength: 0.25, id: 't1' });
    map.getElement(0)?.addAttribute(new Attribute('corresp', 'arg1'));

    map.updateTempoAt(0, { id: 't2' });
    expect(map.getElement(0)?.toXML()).toContain('xml:id="t2" corresp="arg1"');
    expect(map.getTempoOptionsOf(0)?.id).toBe('t2');

    map.updateTempoAt(0, { id: undefined });
    expect(map.getElement(0)?.getAttributeValue('xml:id')).toBeNull();
    expect(map.getTempoOptionsOf(0)?.id).toBeUndefined();
  });

  it('re-keys and re-sorts the map when @date is patched', () => {
    const map = makeMap();
    map.addTempo({ date: 0, bpm: 120, beatLength: 0.25, id: 'first' });
    map.addTempo({ date: 1000, bpm: 90, beatLength: 0.25, id: 'second' });

    map.updateTempoAt(0, { date: 2000 });

    expect(map.getAllElements().map((e) => e.key)).toEqual([1000, 2000]);
    expect(map.getElement(0)?.getAttributeValue('xml:id')).toBe('second');
    // The lookup index moved with it, which is the half that writing the attribute alone misses.
    expect(map.getElementBeforeAt(2500)?.getAttributeValue('xml:id')).toBe('first');
  });

  // `@date` is a required attribute like `@bpm`: an entry a patch has stripped of it is no
  // longer one `addTempo` could have written, and reads as nothing rather than as the map key.
  it('refuses a <tempo> a patch has stripped of @date, @bpm or @beatLength', () => {
    for (const patch of [{ date: undefined }, { bpm: undefined }, { beatLength: undefined }]) {
      const map = makeMap();
      map.addTempo({ date: 0, bpm: 120, beatLength: 0.25 });
      map.updateTempoAt(0, patch);
      expect(map.getTempoOptionsOf(0), JSON.stringify(Object.keys(patch))).toBeNull();
    }
  });

  it('refuses an entry that is not a <tempo>', () => {
    const map = makeMap();
    map.addStyleSwitch(0, 'someStyle');
    expect(map.getTempoOptionsOf(0)).toBeNull();
    expect(map.updateTempoAt(0, { bpm: 90 })).toBe(false);
  });
});
