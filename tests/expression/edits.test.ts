/**
 * Edits: the write rules, as properties of `editTo`, `amend` and `applyEdits`.
 *
 * Each rule is a one-liner with document-level consequences, asserted here directly rather than
 * only through the planner, because each is the kind of rule a later refactor can relax without
 * any per-dimension test noticing.
 */
import { describe, expect, it } from 'vitest';
import { amend, applyEdits, editTo, type Edit } from '../../src/expression/edits.js';
import type { MpmRecord, RecordNode } from '../../src/mpm/record/document.js';
import { nodeRef } from '../../src/mpm/record/fields.js';
import { attributeField, nodesByRef } from '../../src/mpm/record/schema.js';
import { writeMpm, type MpmRead } from '../../src/mpm/record/xml.js';
import { globalDocument, readDocument } from './applierFixtures.js';

/** A one-performance document whose global dated section is `dated`, read. */
function documentWith(dated: string, header = ''): MpmRead {
  return readDocument(globalDocument(header, dated));
}

/** The first node of `kind` in `record`, in document order. */
function nodeOf(record: MpmRecord, kind: RecordNode['kind']): RecordNode {
  const found = [...nodesByRef(record).values()].find((node) => node.kind === kind);
  if (found === undefined) throw new Error(`no <${kind}> in the record`);
  return found;
}

/** The ref of a node the read gave one. */
function refOf(node: RecordNode) {
  if (node.ref === null) throw new Error(`a <${node.kind}> without a ref`);
  return node.ref;
}

describe('editTo — when an edit is due', () => {
  it('plans the new value of an existing attribute', () => {
    const dynamics = nodeOf(
      documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>').record,
      'dynamics',
    );
    expect(editTo(dynamics, 'volume', 72.5)).toEqual({
      node: refOf(dynamics),
      attribute: 'volume',
      value: 72.5,
    });
  });

  it('never plans an absent attribute — materializing one would invent a gesture', () => {
    const dynamics = nodeOf(
      documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>').record,
      'dynamics',
    );
    expect(editTo(dynamics, 'transition.to', 90)).toBeNull();
  });

  it('plans nothing when the value is unchanged, so the no-op contract stays exact', () => {
    const dynamics = nodeOf(
      documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>').record,
      'dynamics',
    );
    expect(editTo(dynamics, 'volume', 60)).toBeNull();
  });

  it('plans nothing when only the spelling would differ: an edit is a change of value', () => {
    const dynamics = nodeOf(
      documentWith('<dynamicsMap><dynamics date="0" volume="60.0" curvature="0.0"/></dynamicsMap>')
        .record,
      'dynamics',
    );
    expect(editTo(dynamics, 'volume', 60)).toBeNull();
    expect(editTo(dynamics, 'curvature', -0)).toBeNull();
  });

  it('always plans over a malformed text or a name, which hold no number', () => {
    const tempo = nodeOf(
      documentWith('<tempoMap><tempo date="0" bpm="Allegro" beatLength="quarter"/></tempoMap>')
        .record,
      'tempo',
    );
    expect(editTo(tempo, 'beatLength', 0.25)?.value).toBe(0.25);
    expect(editTo(tempo, 'bpm', 120)?.value).toBe(120);
  });

  it('never plans a non-finite value', () => {
    const dynamics = nodeOf(
      documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>').record,
      'dynamics',
    );
    for (const value of [NaN, Infinity, -Infinity])
      expect(editTo(dynamics, 'volume', value)).toBeNull();
  });

  it('carries a unit suffix, and compares the value and the suffix together', () => {
    const spread = nodeOf(
      documentWith(
        '<ornamentationMap><ornament date="0" name.ref="o"/></ornamentationMap>',
        '<ornamentationStyles><styleDef name="s"><ornamentDef name="o">' +
          '<temporalSpread frameLength="80%"/></ornamentDef></styleDef></ornamentationStyles>',
      ).record,
      'temporalSpread',
    );
    expect(editTo(spread, 'frameLength', { value: 120, suffix: '%' })?.value).toEqual({
      value: 120,
      suffix: '%',
    });
    expect(editTo(spread, 'frameLength', { value: 80, suffix: '%' })).toBeNull();
    expect(editTo(spread, 'frameLength', { value: 80, suffix: '' })?.value).toEqual({
      value: 80,
      suffix: '',
    });
  });

  it('compares against the record as amended, not as read', () => {
    const { record } = documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>');
    const dynamics = nodeOf(record, 'dynamics');
    const amended = nodeOf(
      amend(record, [{ node: refOf(dynamics), attribute: 'volume', value: 70 }]),
      'dynamics',
    );
    expect(editTo(amended, 'volume', 70)).toBeNull();
    expect(editTo(amended, 'volume', 60)?.value).toBe(60);
  });
});

describe('amend — the record as a run sees it', () => {
  it('holds an edited attribute as its planned value, every other one as read, and copies', () => {
    const { record } = documentWith(
      '<dynamicsMap><dynamics date="0" volume="60" transition.to="80"/></dynamicsMap>',
    );
    const dynamics = nodeOf(record, 'dynamics');
    const amended = nodeOf(
      amend(record, [{ node: refOf(dynamics), attribute: 'volume', value: 70 }]),
      'dynamics',
    );
    expect(attributeField(amended, 'volume')).toBe(70);
    expect(attributeField(amended, 'transition.to')).toBe(80);
    expect(attributeField(amended, 'curvature')).toBeNull();
    expect(attributeField(dynamics, 'volume')).toBe(60);
  });

  it('returns the record itself for no edits', () => {
    const { record } = documentWith('<dynamicsMap><dynamics date="0" volume="60"/></dynamicsMap>');
    expect(amend(record, [])).toBe(record);
  });
});

describe('applyEdits — the one writer', () => {
  it('puts every edit in place and nothing else', () => {
    const { record, layout } = documentWith(
      '<tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>',
    );
    const tempo = nodeOf(record, 'tempo');
    const written = applyEdits(record, [{ node: refOf(tempo), attribute: 'bpm', value: 150 }]);
    if (!written.ok) throw new Error(written.error);
    expect(writeMpm(written.value, layout)).toBe(
      writeMpm(record, layout).replace('bpm="120"', 'bpm="150"'),
    );
  });

  it.each<[string, (tempo: RecordNode) => readonly Edit[]]>([
    [
      'an edit addressing @date',
      (tempo) => [
        { node: refOf(tempo), attribute: 'bpm', value: 150 },
        { node: refOf(tempo), attribute: 'date', value: 10 },
      ],
    ],
    [
      'an edit addressing an absent attribute',
      (tempo) => [
        { node: refOf(tempo), attribute: 'bpm', value: 150 },
        { node: refOf(tempo), attribute: 'transition.to', value: 90 },
      ],
    ],
    [
      'two edits addressing one attribute',
      (tempo) => [
        { node: refOf(tempo), attribute: 'bpm', value: 150 },
        { node: refOf(tempo), attribute: 'bpm', value: 160 },
      ],
    ],
    [
      'an edit addressing a node the record does not hold',
      () => [{ node: nodeRef(10_000), attribute: 'bpm', value: 150 }],
    ],
  ])('refuses %s, building nothing', (_, editsFor) => {
    const { record } = documentWith('<tempoMap><tempo date="0" bpm="120"/></tempoMap>');
    const tempo = nodeOf(record, 'tempo');
    expect(applyEdits(record, editsFor(tempo)).ok).toBe(false);
    expect(attributeField(tempo, 'bpm')).toBe(120);
  });
});
