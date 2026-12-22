import { Builder, type Element } from '../../src/xml/XomTypes.js';

/**
 * The root element of `text`, as the element readers and the renderer's classes take it.
 * Precondition: `text` is well-formed XML. O(text).
 */
export function rootOf(text: string): Element {
  return new Builder().build(text).getRootElement();
}
