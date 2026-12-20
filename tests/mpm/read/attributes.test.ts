import { describe, it, expect } from 'vitest';
import { readAttributeValue, readNumericAttributeValue } from '../../../src/mpm/read/attributes.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import { rootOf } from '../../support/xom.js';

const TEMPO = `<tempo xmlns="${MPM_NAMESPACE}" date="0.0" bpm="120" beatLength="0.25" />`;

describe('readAttributeValue', () => {
  it('returns null for an absent attribute and the raw text otherwise', () => {
    const tempo = rootOf(TEMPO);
    expect(readAttributeValue(tempo, 'bpm')).toBe('120');
    expect(readAttributeValue(tempo, 'date')).toBe('0.0');
    expect(readAttributeValue(tempo, 'transition.to')).toBeNull();
  });

  it('reaches an attribute in the XML namespace under its bare name', () => {
    const element = rootOf(`<tempo xmlns="${MPM_NAMESPACE}" xml:id="t1" bpm="120" />`);
    expect(readAttributeValue(element, 'id')).toBe('t1');
  });
});

describe('readNumericAttributeValue', () => {
  it('reads numbers with parseFloat leniency, and NaN for absent', () => {
    const element = rootOf(`<tempo xmlns="${MPM_NAMESPACE}" bpm="120bpm" />`);
    expect(readNumericAttributeValue(element, 'bpm')).toBe(120);
    expect(readNumericAttributeValue(element, 'beatLength')).toBeNaN();
  });
});
