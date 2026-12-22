/**
 * The attribute lookup both record adapters share, from its contract: each lookup's namespace
 * priority, the first among equals, and an attribute one row names exactly belonging to that row.
 */
import { describe, expect, it } from 'vitest';
import {
  findAttribute,
  rowLookups,
  scanAttributes,
  type LookupRow,
} from '../../src/xml/attributeLookup.js';
import {
  attributesOf,
  namespaceOf,
  parseLaidOut,
  type DomElement,
  type ParsedAttribute,
} from '../../src/xml/layout.js';

/** The root of `<e …attributes/>`, with `x` bound to a foreign namespace and `o` to its own. */
function element(attributes: string, namespace = ''): DomElement {
  const own = namespace === '' ? '' : ` xmlns="${namespace}" xmlns:o="${namespace}"`;
  const parsed = parseLaidOut(`<e xmlns:x="urn:x"${own} ${attributes}/>`);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

/** The qualified name and value of what `row` finds on `e`, or null. */
function found(e: DomElement, row: LookupRow): string | null {
  const attribute = findAttribute(attributesOf(e), namespaceOf(e), row);
  return attribute === null ? null : `${attribute.qualifiedName}=${attribute.value}`;
}

/** Per row of `rows`, what a scan of `e` reports for it, `-` where nothing. */
function scanned(e: DomElement, rows: readonly LookupRow[]): string[] {
  const hits: (ParsedAttribute | undefined)[] = [];
  let reports = 0;
  scanAttributes(attributesOf(e), namespaceOf(e), rowLookups(rows), (row, attribute) => {
    reports += 1;
    expect(hits[row]).toBeUndefined();
    hits[row] = attribute;
  });
  expect(reports).toBe(hits.filter((hit) => hit !== undefined).length);
  return rows.map((_, index) => {
    const hit = hits[index];
    return hit === undefined ? '-' : `${hit.qualifiedName}=${hit.value}`;
  });
}

describe('priority, meico’s Helper.getAttribute', () => {
  const row = { name: 'velocity' };

  it('reads no namespace before the element’s own, and that before XML’s', () => {
    const own = 'urn:own';
    expect(found(element('xml:velocity="3" o:velocity="2" velocity="1"', own), row)).toBe(
      'velocity=1',
    );
    expect(found(element('xml:velocity="3" o:velocity="2"', own), row)).toBe('o:velocity=2');
    expect(found(element('xml:velocity="3"', own), row)).toBe('xml:velocity=3');
  });

  it('does not read a foreign namespace', () => {
    expect(found(element('x:velocity="1"'), row)).toBeNull();
  });

  it('finds nothing on an element without the attribute', () => {
    expect(found(element('date="1"'), row)).toBeNull();
  });
});

describe('exact, XOM’s getAttribute with a namespace or none', () => {
  it('reads a plain name in no namespace alone', () => {
    const row = { name: 'date', lookup: 'exact' } as const;
    expect(found(element('date="1"'), row)).toBe('date=1');
    expect(found(element('xml:date="1"'), row)).toBeNull();
    expect(found(element('o:date="1"', 'urn:own'), row)).toBeNull();
  });

  it('reads xml:id in the XML namespace alone', () => {
    const row = { name: 'xml:id', lookup: 'exact' } as const;
    expect(found(element('id="a" xml:id="b"'), row)).toBe('xml:id=b');
    expect(found(element('id="a"'), row)).toBeNull();
  });
});

describe('anyNamespace, this port’s one-argument Element.getAttribute', () => {
  it('reads the first the element carries, in any namespace', () => {
    const row = { name: 'note.order', lookup: 'anyNamespace' } as const;
    expect(found(element('x:note.order="a" note.order="b"'), row)).toBe('x:note.order=a');
    expect(found(element('note.order="b" x:note.order="a"'), row)).toBe('note.order=b');
  });
});

describe('several rows of one local name', () => {
  it('gives an attribute one row names exactly to that row alone', () => {
    const rows = [{ name: 'id' }, { name: 'xml:id', lookup: 'exact' }] as const;
    expect(scanned(element('xml:id="b"'), rows)).toEqual(['-', 'xml:id=b']);
    expect(scanned(element('id="a" xml:id="b"'), rows)).toEqual(['id=a', 'xml:id=b']);
    expect(scanned(element('o:id="a" xml:id="b"', 'urn:own'), rows)).toEqual([
      'o:id=a',
      'xml:id=b',
    ]);
  });

  it('reads xml:id by priority where no other row names it, as the MPM record does', () => {
    expect(scanned(element('id="a" xml:id="b"'), [{ name: 'xml:id' }])).toEqual(['id=a']);
    expect(scanned(element('xml:id="b"'), [{ name: 'xml:id' }])).toEqual(['xml:id=b']);
  });

  it('reports every row once, rows of other names alike', () => {
    const rows = [{ name: 'date', lookup: 'exact' }, { name: 'velocity' }] as const;
    expect(scanned(element('xml:velocity="2" date="1" velocity="3"'), rows)).toEqual([
      'date=1',
      'velocity=3',
    ]);
  });
});
