/**
 * `newAttribute`'s postcondition, which the MPM record's reader relies on to tell an attribute
 * read under its row's own name from one read under another without building an attribute.
 */
import { describe, expect, it } from 'vitest';
import { newAttribute, newAttributeNamespace } from '../../src/xml/attributes.js';

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

describe('newAttribute', () => {
  it.each(['date', 'note.order', 'midi.channel', 'xml:id'])(
    'writes @%s under that qualified name, in newAttributeNamespace',
    (name) => {
      const attribute = newAttribute(name, 'v');

      expect(attribute.getQualifiedName()).toBe(name);
      expect(attribute.getNamespaceURI()).toBe(newAttributeNamespace(name));
      expect(attribute.getValue()).toBe('v');
    },
  );

  it('puts xml:id in the XML namespace and every other name in none', () => {
    expect(newAttributeNamespace('xml:id')).toBe(XML_NAMESPACE);
    expect(newAttributeNamespace('id')).toBe('');
    expect(newAttributeNamespace('date')).toBe('');
  });
});
