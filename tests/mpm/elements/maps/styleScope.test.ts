import { afterEach, describe, expect, it, vi } from 'vitest';
import { GenericMap } from '../../../../src/mpm/elements/maps/GenericMap.js';
import { TempoMap } from '../../../../src/mpm/elements/maps/TempoMap.js';
import { Attribute, Element } from '../../../../src/xml/XomTypes.js';

/** A map that exposes the positional style lookup the render passes use. */
class Probe extends GenericMap {
  constructor() {
    super(new Element('tempoMap'));
  }
  styleNameAt(index: number): string | null {
    return this.findStyleNameAt(index);
  }
  add(date: number): void {
    const e = new Element('tempo');
    e.addAttribute(new Attribute('date', String(date)));
    this.addElement(e);
  }
}

/** A tempo map with one style switch at date 0 and `n` instructions after it. */
function tempoMap(n: number): TempoMap {
  const map = TempoMap.createTempoMap();
  map.addStyleSwitch(0, 'basic');
  for (let i = 0; i < n; ++i) map.addTempo({ date: i * 720, bpm: '100', beatLength: 0.25 });
  return map;
}

/** How often resolving every instruction of `map` asks an element for its local name. */
function localNameReads(map: TempoMap): number {
  const spy = vi.spyOn(Element.prototype, 'getLocalName');
  for (let i = 0; i < map.size(); ++i) map.getTempoDataOf(i);
  const calls = spy.mock.calls.length;
  spy.mockRestore();
  return calls;
}

describe('GenericMap — the style in scope', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is found in linear total work over a map, not by a scan per instruction', () => {
    const small = localNameReads(tempoMap(200));
    const large = localNameReads(tempoMap(400));
    // Linear work doubles; a backward scan per instruction would quadruple it.
    expect(large / small).toBeLessThan(2.5);
  });

  it('follows insertions and removals made after a lookup', () => {
    const map = new Probe();
    map.add(0);
    map.add(720);
    expect([0, 1].map((i) => map.styleNameAt(i))).toEqual([null, null]);

    // A style switch goes before the instructions sharing its date.
    map.addStyleSwitch(720, 'basic');
    expect([0, 1, 2].map((i) => map.styleNameAt(i))).toEqual([null, 'basic', 'basic']);

    map.removeElementAt(1);
    expect([0, 1].map((i) => map.styleNameAt(i))).toEqual([null, null]);
  });
});
