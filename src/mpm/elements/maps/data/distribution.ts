import { Attribute, Element } from '../../../../xml/XomTypes.js';
import { MPM_NAMESPACE } from '../../../names.js';
import { filterMap, mapPresent, type Result } from '../../../../prelude/index.js';
import { readElement } from '../../../record/xml.js';
import {
  distributionOf,
  type Distribution,
  type UnknownDistributionFamily,
} from '../../../data/distribution.js';

/** A `<measurement>`'s name and its value attribute, as `appendMeasurements` writes them. */
const MEASUREMENT = 'measurement';
const MEASUREMENT_VALUE = 'value';

/**
 * The `@value` of every `<measurement>` child of a `distribution.list` element, in order, under
 * `parseFloat`; a measurement without one is skipped. O(children).
 */
export function measurementValues(xml: Element): readonly number[] {
  return filterMap(xml.getChildElements(MEASUREMENT), (m) =>
    mapPresent(m.getAttribute(MEASUREMENT_VALUE), (a) => parseFloat(a.getValue())),
  );
}

/** Append one `<measurement value="…"/>` per value to `list`, in order. O(values). */
export function appendMeasurements(list: Element, values: readonly number[]): void {
  for (const value of values) {
    const measurement = new Element(MEASUREMENT, MPM_NAMESPACE);
    measurement.addAttribute(new Attribute(MEASUREMENT_VALUE, String(value)));
    list.appendChild(measurement);
  }
}

/** {@link distributionOf} on an element, read as its record. O(subtree). */
export function parseDistribution(xml: Element): Result<Distribution, UnknownDistributionFamily> {
  return distributionOf(readElement(xml, 'distribution'));
}
