import { describe, it, expect } from 'vitest';
import {
  DISTRIBUTION_BROWNIAN,
  DISTRIBUTION_COMPENSATING_TRIANGLE,
  DISTRIBUTION_GAUSSIAN,
  DISTRIBUTION_LIST,
  DISTRIBUTION_LOCAL_NAME,
  DISTRIBUTION_TRIANGULAR,
  DISTRIBUTION_UNIFORM,
  distributionOf,
  minAndMaxOfDistributionList,
  type Distribution,
  type UnknownDistributionFamily,
} from '../../../src/mpm/data/distribution.js';
import type { Result } from '../../../src/prelude/index.js';
import { mapRecordOf } from '../../support/documents.js';
import { only } from '../../support/at.js';
import { errOf, okValue } from '../../support/result.js';

/** A runtime check that also narrows, where `expect(...)` cannot. */
function assume(condition: boolean, message = 'assumption failed'): asserts condition {
  if (!condition) throw new Error(message);
}

/** The one `distribution.*` element `xml`, read where a timing map holds it, by `distributionOf`. */
function read(xml: string): Result<Distribution, UnknownDistributionFamily> {
  const instruction = only(
    mapRecordOf(`<imprecisionMap.timing>${xml}</imprecisionMap.timing>`).entries,
    'entry',
  );
  assume(instruction.kind === 'distribution', `${xml} read as a ${instruction.kind}`);
  return distributionOf(instruction);
}

/** {@link read} of a distribution of a known family. */
function distribution(xml: string): Distribution {
  return okValue(read(xml));
}

describe('distributionOf', () => {
  it('reads a uniform distribution', () => {
    const d = distribution(
      '<distribution.uniform date="200" limit.lower="-25" limit.upper="30" seed="55"/>',
    );
    assume(d.kind === 'uniform');
    expect(d.startDate).toBe(200);
    expect(d.lowerLimit).toBe(-25);
    expect(d.upperLimit).toBe(30);
    expect(d.seed).toBe(55);
  });

  it('reads a gaussian distribution', () => {
    const d = distribution(
      '<distribution.gaussian date="50" deviation.standard="3.5" limit.lower="-15" limit.upper="15" seed="99"/>',
    );
    assume(d.kind === 'gaussian');
    expect(d.standardDeviation).toBe(3.5);
    expect(d.lowerLimit).toBe(-15);
    expect(d.upperLimit).toBe(15);
    expect(d.seed).toBe(99);
  });

  it('reads a triangular distribution', () => {
    const d = distribution(
      '<distribution.triangular date="0" limit.lower="-20" limit.upper="20" mode="5" clip.lower="-15" clip.upper="15"/>',
    );
    assume(d.kind === 'triangular');
    expect(d.mode).toBe(5);
    expect(d.lowerClip).toBe(-15);
    expect(d.upperClip).toBe(15);
  });

  it('reads a brownian noise distribution', () => {
    const d = distribution(
      '<distribution.correlated.brownianNoise date="0" stepWidth.max="2.5" limit.lower="-10" limit.upper="10" milliseconds.timingBasis="500" seed="77"/>',
    );
    assume(d.kind === 'brownian');
    expect(d.maxStepWidth).toBe(2.5);
    expect(d.millisecondsTimingBasis).toBe(500);
    expect(d.seed).toBe(77);
  });

  it('reads a compensating triangle distribution', () => {
    const d = distribution(
      '<distribution.correlated.compensatingTriangle date="0" degreeOfCorrelation="0.8" limit.lower="-10" limit.upper="10" clip.lower="-5" clip.upper="5"/>',
    );
    assume(d.kind === 'compensatingTriangle');
    expect(d.degreeOfCorrelation).toBe(0.8);
  });

  it('reads a distribution list from its measurements, skipping one with no @value', () => {
    const d = distribution(
      '<distribution.list date="0" milliseconds.timingBasis="400"><measurement value="-3.5"/>' +
        '<measurement value="0.0"/><measurement value="7.25"/><measurement/></distribution.list>',
    );
    assume(d.kind === 'list');
    expect(d.distributionList).toEqual([-3.5, 0, 7.25]);
    expect(d.millisecondsTimingBasis).toBe(400);
  });

  it('leaves every absent parameter null, and startDate at 0', () => {
    const d = distribution(`<${DISTRIBUTION_TRIANGULAR}/>`);
    assume(d.kind === 'triangular');
    expect(d.startDate).toBe(0.0);
    expect(d.seed).toBeNull();
    expect(d.millisecondsTimingBasis).toBeNull();
    expect(d.millisecondsDate).toBeNull();
    expect(d.lowerLimit).toBeNull();
    expect(d.upperLimit).toBeNull();
    expect(d.mode).toBeNull();
    expect(d.lowerClip).toBeNull();
    expect(d.upperClip).toBeNull();
  });

  it('leaves an empty distribution list empty rather than null', () => {
    const d = distribution(`<${DISTRIBUTION_LIST}/>`);
    assume(d.kind === 'list');
    expect(d.distributionList).toEqual([]);
    expect(d.millisecondsTimingBasis).toBeNull();
  });

  it('reads a malformed numeric attribute as NaN rather than rejecting it', () => {
    const d = distribution(`<${DISTRIBUTION_UNIFORM} limit.lower="abc"/>`);
    assume(d.kind === 'uniform');
    expect(d.lowerLimit).toBeNaN();
  });

  it('reads the @milliseconds.date the correlated handover reads its date off', () => {
    expect(
      distribution(`<${DISTRIBUTION_BROWNIAN} milliseconds.date="2000"/>`).millisecondsDate,
    ).toBe(2000);
  });

  it('refuses a distribution.* of no family, with the timing basis a handover reads', () => {
    // The payload is load-bearing, not diagnostic: it is what a following correlated
    // distribution hands over from (`renderImprecision`).
    expect(
      errOf(read('<distribution.wibble date="0.0" milliseconds.timingBasis="250.0"/>')),
    ).toEqual({
      kind: 'unknownFamily',
      localName: 'distribution.wibble',
      millisecondsTimingBasis: 250,
    });
  });

  it('names the six families by their local names', () => {
    expect(DISTRIBUTION_UNIFORM).toBe('distribution.uniform');
    expect(DISTRIBUTION_GAUSSIAN).toBe('distribution.gaussian');
    expect(DISTRIBUTION_TRIANGULAR).toBe('distribution.triangular');
    expect(DISTRIBUTION_BROWNIAN).toBe('distribution.correlated.brownianNoise');
    expect(DISTRIBUTION_COMPENSATING_TRIANGLE).toBe('distribution.correlated.compensatingTriangle');
    expect(DISTRIBUTION_LIST).toBe('distribution.list');
  });

  it('reads every local name as its own kind', () => {
    expect(DISTRIBUTION_LOCAL_NAME).toEqual({
      uniform: DISTRIBUTION_UNIFORM,
      gaussian: DISTRIBUTION_GAUSSIAN,
      triangular: DISTRIBUTION_TRIANGULAR,
      brownian: DISTRIBUTION_BROWNIAN,
      compensatingTriangle: DISTRIBUTION_COMPENSATING_TRIANGLE,
      list: DISTRIBUTION_LIST,
    });
    for (const [kind, localName] of Object.entries(DISTRIBUTION_LOCAL_NAME))
      expect(distribution(`<${localName}/>`).kind).toBe(kind);
  });
});

describe('minAndMaxOfDistributionList', () => {
  it('with an empty list returns null', () => {
    expect(minAndMaxOfDistributionList([])).toBeNull();
  });

  it('with a single value', () => {
    expect(minAndMaxOfDistributionList([5.0])).toEqual({ min: 5.0, max: 5.0 });
  });

  it('with multiple values', () => {
    expect(minAndMaxOfDistributionList([3, -7, 12, 0, -3, 8])).toEqual({ min: -7, max: 12 });
  });

  it('with all same values', () => {
    expect(minAndMaxOfDistributionList([5, 5, 5])).toEqual({ min: 5, max: 5 });
  });

  it('with negative values only', () => {
    expect(minAndMaxOfDistributionList([-1, -5, -2, -10, -3])).toEqual({ min: -10, max: -1 });
  });

  it('with fractional values', () => {
    const result = minAndMaxOfDistributionList([0.1, -0.5, 0.9, 0.3]);
    expect(result?.min).toBeCloseTo(-0.5, 5);
    expect(result?.max).toBeCloseTo(0.9, 5);
  });
});
