/**
 * Edits: the write rules, as properties of `editTo` and `applyEdits`.
 *
 * Each rule is a one-liner with document-level consequences, asserted here directly rather than
 * only through the planner, because each is the kind of rule a later refactor can relax without
 * any per-dimension test noticing.
 */
import { describe, expect, it } from 'vitest';
import { amend, applyEdits, editTo, type Edit } from '../../src/expression/edits.js';
import { readParsed } from '../../src/mpm/read/attributes.js';
import { parseMpmRoot } from '../../src/mpm/read/mpmDocument.js';
import { MPM_NAMESPACE } from '../../src/mpm/names.js';
import { attribute } from '../../src/xml/tree.js';
import type { Element } from '../../src/xml/XomTypes.js';

function element(markup: string): Element {
  return parseMpmRoot(`<mpm xmlns="${MPM_NAMESPACE}">${markup}</mpm>`).getChildElements().get(0);
}

function valueOf(target: Element, name: string): string | null {
  return attribute(name, target)?.getValue() ?? null;
}

describe('editTo — when an edit is due', () => {
  it('plans the new spelling of an existing attribute', () => {
    const dynamics = element('<dynamics volume="60"/>');
    expect(editTo(readParsed, dynamics, 'volume', 72.5)).toEqual({
      element: dynamics,
      attribute: 'volume',
      text: '72.5',
    });
  });

  it('never plans an absent attribute — materializing one would invent a gesture', () => {
    const dynamics = element('<dynamics volume="60"/>');
    expect(editTo(readParsed, dynamics, 'transition.to', 90)).toBeNull();
  });

  it('plans nothing when the spelling is unchanged, so the no-op contract stays exact', () => {
    const dynamics = element('<dynamics volume="60"/>');
    expect(editTo(readParsed, dynamics, 'volume', 60)).toBeNull();
  });

  it('does plan when only the SPELLING differs — which is why P1 needs the short-circuit', () => {
    const dynamics = element('<dynamics volume="60.0"/>');
    expect(editTo(readParsed, dynamics, 'volume', 60)?.text).toBe('60');
  });

  it('never plans a non-finite value', () => {
    const dynamics = element('<dynamics volume="60"/>');
    for (const value of [NaN, Infinity, -Infinity])
      expect(editTo(readParsed, dynamics, 'volume', value)).toBeNull();
  });

  it('carries a unit suffix verbatim, and compares the whole text', () => {
    const spread = element('<temporalSpread frameLength="80%"/>');
    expect(editTo(readParsed, spread, 'frameLength', 120, '%')?.text).toBe('120%');
    expect(editTo(readParsed, spread, 'frameLength', 80, '%')).toBeNull();
  });

  it('compares against the document as amended, not as parsed', () => {
    const dynamics = element('<dynamics volume="60"/>');
    const amended = amend(readParsed, [{ element: dynamics, attribute: 'volume', text: '70' }]);
    expect(editTo(amended, dynamics, 'volume', 70)).toBeNull();
    expect(editTo(amended, dynamics, 'volume', 60)?.text).toBe('60');
  });
});

describe('amend — the document as a run sees it', () => {
  it('reads an edited attribute as its planned text and every other one as parsed', () => {
    const dynamics = element('<dynamics volume="60" transition.to="80"/>');
    const read = amend(readParsed, [{ element: dynamics, attribute: 'volume', text: '70' }]);
    expect(read(dynamics, 'volume')).toBe('70');
    expect(read(dynamics, 'transition.to')).toBe('80');
    expect(read(dynamics, 'curvature')).toBeNull();
    expect(valueOf(dynamics, 'volume')).toBe('60');
  });
});

describe('applyEdits — the one writer', () => {
  it('writes every edit in place, preserving the attribute order', () => {
    const tempo = element('<tempo date="0" bpm="120" beatLength="0.25"/>');
    const written = applyEdits([{ element: tempo, attribute: 'bpm', text: '150' }]);
    expect(written).toEqual({ ok: true, value: 1 });
    expect(tempo.toXML()).toContain('date="0" bpm="150" beatLength="0.25"');
  });

  it('refuses an edit addressing @date, writing nothing', () => {
    const tempo = element('<tempo date="0" bpm="120"/>');
    const edits: readonly Edit[] = [
      { element: tempo, attribute: 'bpm', text: '150' },
      { element: tempo, attribute: 'date', text: '10' },
    ];
    expect(applyEdits(edits).ok).toBe(false);
    expect(valueOf(tempo, 'bpm')).toBe('120');
    expect(valueOf(tempo, 'date')).toBe('0');
  });

  it('refuses an edit addressing an absent attribute, writing nothing', () => {
    const dynamics = element('<dynamics volume="60"/>');
    const edits: readonly Edit[] = [
      { element: dynamics, attribute: 'volume', text: '70' },
      { element: dynamics, attribute: 'transition.to', text: '90' },
    ];
    expect(applyEdits(edits).ok).toBe(false);
    expect(valueOf(dynamics, 'volume')).toBe('60');
    expect(valueOf(dynamics, 'transition.to')).toBeNull();
  });

  it('refuses two edits addressing one attribute, writing nothing', () => {
    const dynamics = element('<dynamics volume="60"/>');
    const edits: readonly Edit[] = [
      { element: dynamics, attribute: 'volume', text: '70' },
      { element: dynamics, attribute: 'volume', text: '80' },
    ];
    expect(applyEdits(edits).ok).toBe(false);
    expect(valueOf(dynamics, 'volume')).toBe('60');
  });
});
