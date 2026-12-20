/**
 * Ornamentation.
 *
 * Every renderer claim here is measured through the facade's `performMsm`: "the
 * renderer determines it" means the PIPELINE, not the nearest method — a map-level probe once
 * produced a false "global maps perform nothing" claim. The harness performs a real MSM against
 * a real MPM and reads the notes back, and the reader is asserted against those notes rather
 * than against numbers worked out by hand.
 */
import { describe, it, expect } from 'vitest';
import { performMsm } from '../../src/api/pipeline.js';
import { readComparisonPair } from '../../src/comparison/document.js';
import type { ComparisonDocument } from '../../src/comparison/document.js';
import {
  readOrnamentAtoms,
  type OrnamentAtom,
  type OrnamentAtoms,
} from '../../src/comparison/ornamentAtoms.js';
import {
  ornamentationDistance,
  ornamentDistance,
  deviationFromNeutral,
  composeAnchors,
} from '../../src/comparison/ornamentationDistance.js';
import { comparisonRowFor, COMPARISON_JND_KEYS } from '../../src/comparison/registry.js';
import { isBottom } from '../../src/comparison/values.js';
import { elementAt } from '../../src/prelude/index.js';

/** Ornament atom `index` of a read, checked. */
const ornamentAt = (read: OrnamentAtoms, index = 0): OrnamentAtom =>
  elementAt(read.atoms, index, 'the atoms this ornamentation map read');

const NS = 'http://www.cemfi.de/mpm/ns/1.0';
const PPQ = 720;

/** Three notes of one chord at date 0, plus one at 360 for the style-switch cases. */
const MSM = `<?xml version="1.0" encoding="UTF-8"?>
<msm xmlns="http://www.cemfi.de/msm/ns/1.0" title="t" pulsesPerQuarter="${PPQ}">
  <global><dated/></global>
  <part name="p" number="1" midi.channel="0" midi.port="0"><dated><score>
    <note xml:id="n1" date="0.0" midi.pitch="60.0" duration="720.0"/>
    <note xml:id="n2" date="0.0" midi.pitch="64.0" duration="720.0"/>
    <note xml:id="n3" date="0.0" midi.pitch="67.0" duration="720.0"/>
    <note xml:id="m1" date="1440.0" midi.pitch="60.0" duration="720.0"/>
    <note xml:id="m2" date="1440.0" midi.pitch="64.0" duration="720.0"/>
  </score></dated></part>
</msm>`;

/** An MPM whose ornamentationMap sits in the part or in `<global>`, styles always global. */
const mpmDoc = (defs: string, map: string, where: 'part' | 'global' = 'part'): string => {
  const mapXml = `<ornamentationMap>${map}</ornamentationMap>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="${PPQ}">
  <global><header><ornamentationStyles><styleDef name="O">${defs}</styleDef></ornamentationStyles></header>
    <dated>${where === 'global' ? mapXml : ''}</dated></global>
  <part name="p" number="1" midi.channel="0" midi.port="0"><header/>
    <dated>${where === 'part' ? mapXml : ''}</dated></part>
</performance></mpm>`;
};

interface PerformedNote {
  readonly id: string;
  readonly velocity: number;
  readonly datePerf: number;
}

/** Perform the pair and read every note back — the only renderer evidence this file accepts. */
function perform(defs: string, map: string, where: 'part' | 'global' = 'part'): PerformedNote[] {
  const out = performMsm({ msm: MSM, mpm: mpmDoc(defs, map, where) });
  return [...out.matchAll(/<note\b[^>]*>/g)].map((match) => {
    const tag = match[0];
    const read = (name: string): string =>
      new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? 'NaN';
    return {
      id: /xml:id="([^"]*)"/.exec(tag)?.[1] ?? '?',
      velocity: parseFloat(read('velocity')),
      datePerf: parseFloat(read('date\\.perf')),
    };
  });
}

/** The performed velocities of the chord at date 0, in document order. */
const chordVelocities = (defs: string, map: string, where: 'part' | 'global' = 'part'): number[] =>
  perform(defs, map, where)
    .filter((note) => ['n1', 'n2', 'n3'].includes(note.id))
    .map((note) => note.velocity);

const chordOnsets = (defs: string, map: string): number[] =>
  perform(defs, map)
    .filter((note) => ['n1', 'n2', 'n3'].includes(note.id))
    .map((note) => note.datePerf);

const atomsOf = (defs: string, map: string, where: 'part' | 'global' = 'part'): OrnamentAtoms => {
  const document: ComparisonDocument = readComparisonPair({ a: mpmDoc(defs, map, where) }).a;
  const scope = document.scopes.find((candidate) => candidate.scope === where);
  if (scope === undefined) throw new Error(`no ${where} scope`);
  return readOrnamentAtoms(
    scope.views.get('ornamentationMap') ?? null,
    document.scaleFactor,
    scope.environment,
    document.performance.global,
    where,
  );
};

const distance = (a: OrnamentAtoms, b: OrnamentAtoms): number =>
  ornamentationDistance(a, b, { startQuarters: 0, endQuarters: 8 } as never, PPQ).distance;

const GRAD =
  '<ornamentDef name="g"><dynamicsGradient transition.from="-20.0" transition.to="20.0"/></ornamentDef>';
const STYLE0 = '<style date="0.0" name.ref="O"/>';
const ORN = (extra = ''): string => `<ornament date="0.0" name.ref="g" scale="1.0"${extra}/>`;

describe('a GLOBAL ornamentationMap performs', () => {
  it('performs identically from <global> and from a <part>, through the pipeline', () => {
    expect(chordVelocities(GRAD, `${STYLE0}${ORN()}`, 'part')).toEqual([80, 100, 120]);
    expect(chordVelocities(GRAD, `${STYLE0}${ORN()}`, 'global')).toEqual([80, 100, 120]);
  });

  it('reads atoms from a global scope, where 404fd57 read none', () => {
    const global = atomsOf(GRAD, `${STYLE0}${ORN()}`, 'global');
    expect(global.atoms).toHaveLength(1);
    expect(global.notes.map((note) => note.kind)).not.toContain('global-scope-inert');
    expect(ornamentAt(global).gradient).toEqual({ kind: 'value', value: { from: -20, to: 20 } });
  });
});

describe('the gradient the renderer actually performs', () => {
  it('defaults @transition.to to @transition.from, not to 0', () => {
    const flat = '<ornamentDef name="g"><dynamicsGradient transition.from="-20.0"/></ornamentDef>';
    // A −20 → 0 reading predicts 80/90/100; the renderer performs a flat ramp.
    expect(chordVelocities(flat, `${STYLE0}${ORN()}`)).toEqual([80, 80, 80]);
    expect(ornamentAt(atomsOf(flat, `${STYLE0}${ORN()}`)).gradient).toEqual({
      kind: 'value',
      value: { from: -20, to: -20 },
    });
  });

  it('prices two encodings of one performed ramp at 0', () => {
    const half =
      '<ornamentDef name="g"><dynamicsGradient transition.from="-10.0" transition.to="10.0"/></ornamentDef>';
    const scaled = `<ornament date="0.0" name.ref="g" scale="2.0"/>`;
    expect(chordVelocities(GRAD, `${STYLE0}${ORN()}`)).toEqual(
      chordVelocities(half, `${STYLE0}${scaled}`),
    );
    expect(distance(atomsOf(GRAD, `${STYLE0}${ORN()}`), atomsOf(half, `${STYLE0}${scaled}`))).toBe(
      0,
    );
  });

  it('performs nothing without @scale, and the spread still applies', () => {
    const both =
      '<ornamentDef name="g"><dynamicsGradient transition.from="-20.0" transition.to="20.0"/>' +
      '<temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
    const unscaled = '<ornament date="0.0" name.ref="g"/>';
    expect(chordVelocities(both, `${STYLE0}${unscaled}`)).toEqual([100, 100, 100]);
    expect(chordOnsets(both, `${STYLE0}${unscaled}`)).toEqual([-22, 0, 22]);
  });
});

describe('absence has a NEUTRAL, measured', () => {
  const none = '<ornamentDef name="g"/>';
  const neutralGradient =
    '<ornamentDef name="g"><dynamicsGradient transition.from="0" transition.to="0"/></ornamentDef>';
  const neutralSpread =
    '<ornamentDef name="g"><temporalSpread frame.start="0" frameLength="0"/></ornamentDef>';

  it('an absent <dynamicsGradient> performs what (0,0) performs', () => {
    expect(chordVelocities(none, `${STYLE0}${ORN()}`)).toEqual(
      chordVelocities(neutralGradient, `${STYLE0}${ORN()}`),
    );
  });

  it('an absent <temporalSpread> performs what a zero frame performs', () => {
    expect(chordOnsets(none, `${STYLE0}${ORN()}`)).toEqual(
      chordOnsets(neutralSpread, `${STYLE0}${ORN()}`),
    );
  });

  it('so both compare at distance 0 rather than at ⊥', () => {
    expect(
      distance(atomsOf(none, `${STYLE0}${ORN()}`), atomsOf(neutralGradient, `${STYLE0}${ORN()}`)),
    ).toBe(0);
    expect(
      distance(atomsOf(none, `${STYLE0}${ORN()}`), atomsOf(neutralSpread, `${STYLE0}${ORN()}`)),
    ).toBe(0);
  });

  it('drops cost by CONTENT, not by a flat constant (the point)', () => {
    const small = atomsOf(
      '<ornamentDef name="g"><dynamicsGradient transition.from="-1" transition.to="1"/></ornamentDef>',
      `${STYLE0}${ORN()}`,
    );
    const large = atomsOf(
      '<ornamentDef name="g"><dynamicsGradient transition.from="-40" transition.to="40"/></ornamentDef>',
      `${STYLE0}${ORN()}`,
    );
    const dropSmall = deviationFromNeutral(ornamentAt(small), PPQ);
    const dropLarge = deviationFromNeutral(ornamentAt(large), PPQ);
    expect(dropSmall).toBeGreaterThan(0);
    expect(dropLarge).toBeGreaterThan(dropSmall);
  });
});

describe('the frame, read in its own generation whatever the ornament’s shape', () => {
  const v2 =
    '<ornamentDef name="g"><temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
  const v3 =
    '<ornamentDef name="g"><temporalSpread frame.offset="-22ticks" frameLength="44ticks"/></ornamentDef>';
  const suffixOnly =
    '<ornamentDef name="g"><temporalSpread frame.start="-22ticks" frameLength="44"/></ornamentDef>';
  const none = '<ornamentDef name="g"/>';

  it('a v3 frame spreads exactly as its v2 twin does', () => {
    expect(chordOnsets(v2, `${STYLE0}${ORN()}`)).toEqual([-22, 0, 22]);
    expect(chordOnsets(v3, `${STYLE0}${ORN()}`)).toEqual([-22, 0, 22]);
  });

  it('a unit suffix on @frame.start alone makes it v3, the bare length read in ticks', () => {
    expect(chordOnsets(suffixOnly, `${STYLE0}${ORN()}`)).toEqual([-22, 0, 22]);
  });

  it('so a v3 frame compares equal to its v2 twin, and not to no frame', () => {
    expect(distance(atomsOf(v3, `${STYLE0}${ORN()}`), atomsOf(v2, `${STYLE0}${ORN()}`))).toBe(0);
    expect(
      distance(atomsOf(suffixOnly, `${STYLE0}${ORN()}`), atomsOf(v2, `${STYLE0}${ORN()}`)),
    ).toBe(0);
    expect(
      distance(atomsOf(v3, `${STYLE0}${ORN()}`), atomsOf(none, `${STYLE0}${ORN()}`)),
    ).toBeGreaterThan(0);
  });

  it('and a v2 frame does NOT compare equal to no frame', () => {
    expect(
      distance(atomsOf(v2, `${STYLE0}${ORN()}`), atomsOf(none, `${STYLE0}${ORN()}`)),
    ).toBeGreaterThan(0);
  });

  it('clamps a negative v2 @frameLength to 0, which is a rigid shift', () => {
    const negative =
      '<ornamentDef name="g"><temporalSpread frame.start="-22.0" frameLength="-44"/></ornamentDef>';
    expect(chordOnsets(negative, `${STYLE0}${ORN()}`)).toEqual([-22, -22, -22]);
    const spread = ornamentAt(atomsOf(negative, `${STYLE0}${ORN()}`)).spread;
    expect(spread !== null && !isBottom(spread) && spread.value.frameLength).toBe(0);
  });

  it('reports a @time.unit domain mismatch as incomparable, not as a big difference', () => {
    const ms =
      '<ornamentDef name="g"><temporalSpread frame.start="-22.0" frameLength="44.0" time.unit="milliseconds"/></ornamentDef>';
    const result = ornamentationDistance(
      atomsOf(v2, `${STYLE0}${ORN()}`),
      atomsOf(ms, `${STYLE0}${ORN()}`),
      { startQuarters: 0, endQuarters: 8 } as never,
      PPQ,
    );
    expect(result.findings.map((finding) => finding.kind)).toContain('time-unit');
    // Two frame rows at δ_row each, the identical intensity contributing nothing.
    expect(result.distance).toBeCloseTo(
      2 * comparisonRowFor('ornamentation/temporalSpread@frame.start').delta,
      9,
    );
  });
});

describe('the v3 SHAPE gate (@repetitions)', () => {
  it('a present @repetitions deletes the whole ornament', () => {
    expect(chordVelocities(GRAD, `${STYLE0}${ORN()}`)).toEqual([80, 100, 120]);
    expect(chordVelocities(GRAD, `${STYLE0}${ORN(' repetitions="0"')}`)).toEqual([100, 100, 100]);
  });

  it('while @noteid only names the principal and keeps the ornament on the chord', () => {
    expect(chordVelocities(GRAD, `${STYLE0}${ORN(' noteid="#n1"')}`)).toEqual([80, 100, 120]);
    expect(atomsOf(GRAD, `${STYLE0}${ORN(' noteid="#n1"')}`).atoms).toHaveLength(1);
  });

  it('so the reader emits no atom for it, and says why', () => {
    const read = atomsOf(GRAD, `${STYLE0}${ORN(' repetitions="0"')}`);
    expect(read.atoms).toHaveLength(0);
    expect(read.notes.map((note) => note.kind)).toContain('v3-shape-skipped');
  });

  it('which makes a document with the attribute differ from one without it', () => {
    expect(
      distance(
        atomsOf(GRAD, `${STYLE0}${ORN()}`),
        atomsOf(GRAD, `${STYLE0}${ORN(' repetitions="0"')}`),
      ),
    ).toBeGreaterThan(0);
  });
});

describe('the pool and the repeat count, read by the renderer’s own reader', () => {
  it.each([
    ['a pool note with no xml:id', '<note midi.pitch="62"/>'],
    ['a pool note whose pitch is no number', '<note xml:id="a" midi.pitch="abc"/>'],
    ['a pool note whose pitch Java does not read', '<note xml:id="a" midi.pitch="0x10"/>'],
  ])('leaves an ornament whose pool holds only %s v2-shaped', (_label, note) => {
    const map = `${STYLE0}<ornament date="0.0" name.ref="g" scale="1.0">${note}</ornament>`;
    expect(chordVelocities(GRAD, map)).toEqual([80, 100, 120]);
    const read = atomsOf(GRAD, map);
    expect(read.atoms).toHaveLength(1);
    expect(ornamentAt(read).shape).toBe('v2');
    expect(ornamentAt(read).gradient).toEqual({ kind: 'value', value: { from: -20, to: 20 } });
  });

  const repeated = (repetitions: string): string =>
    `${STYLE0}<ornament date="0.0" name.ref="g" scale="1.0" noteid="#n1" note.order="|: #a :|" ` +
    `repetitions="${repetitions}"><note xml:id="a" interval.chromatic="1"/></ornament>`;

  it.each(['2abc', '0x10'])(
    'reads repetitions=%j as the renderer does: unusable, so 0, and says so',
    (repetitions) => {
      const performedNotes = (r: string) => perform(GRAD, repeated(r)).length;
      expect(performedNotes(repetitions)).toBe(performedNotes('0'));
      expect(performedNotes('2')).toBeGreaterThan(performedNotes('0'));
      const read = atomsOf(GRAD, repeated(repetitions));
      expect(ornamentAt(read).repetitions).toBe(0);
      expect(read.notes.map((note) => note.kind)).toContain('repetitions-unusable');
    },
  );

  it('quotes a well-formed unusable repeat count in its number’s spelling', () => {
    const read = atomsOf(GRAD, repeated('-2.0'));
    expect(ornamentAt(read).repetitions).toBe(0);
    const note = read.notes.find((candidate) => candidate.kind === 'repetitions-unusable');
    expect(note?.detail).toMatch(/^repetitions="-2" /);
  });
});

describe('@note.order', () => {
  it('the two orderings genuinely swap which note gets which step', () => {
    expect(chordVelocities(GRAD, `${STYLE0}${ORN(' note.order="ascending pitch"')}`)).toEqual([
      80, 100, 120,
    ]);
    expect(chordVelocities(GRAD, `${STYLE0}${ORN(' note.order="descending pitch"')}`)).toEqual([
      120, 100, 80,
    ]);
  });

  it('so the enumerated pair is a priced row, not a structural finding', () => {
    const up = atomsOf(GRAD, `${STYLE0}${ORN(' note.order="ascending pitch"')}`);
    const down = atomsOf(GRAD, `${STYLE0}${ORN(' note.order="descending pitch"')}`);
    expect(ornamentAt(up).noteOrderKind).toBe('ascending');
    expect(ornamentAt(down).noteOrderKind).toBe('descending');
    expect(distance(up, down)).toBeCloseTo(
      1 / comparisonRowFor('ornamentation/ornament@note.order').jnd,
      9,
    );
  });

  it('treats an absent @note.order as ascending, which is the renderer’s own default', () => {
    expect(chordVelocities(GRAD, `${STYLE0}${ORN()}`)).toEqual(
      chordVelocities(GRAD, `${STYLE0}${ORN(' note.order="ascending pitch"')}`),
    );
    expect(
      distance(
        atomsOf(GRAD, `${STYLE0}${ORN()}`),
        atomsOf(GRAD, `${STYLE0}${ORN(' note.order="ascending pitch"')}`),
      ),
    ).toBe(0);
  });

  it('sends an explicit id list to the finding channel', () => {
    const list = atomsOf(GRAD, `${STYLE0}${ORN(' note.order="#n1 #n2"')}`);
    expect(ornamentAt(list).noteOrderKind).toBe('id-list');
    expect(ornamentAt(list).poolBound).toBe(2);
    const result = ornamentationDistance(
      list,
      atomsOf(GRAD, `${STYLE0}${ORN(' note.order="#n2 #n1"')}`),
      { startQuarters: 0, endQuarters: 8 } as never,
      PPQ,
    );
    expect(result.findings.map((finding) => finding.kind)).toContain('note-order-ids');
  });
});

describe('a one-note pool collapses both families', () => {
  it('performs @transition.to alone, so the reader flattens the ramp to it', () => {
    const one = `${STYLE0}${ORN(' note.order="#n2"')}`;
    const performed = perform(GRAD, one).filter((note) => note.id === 'n2');
    expect(elementAt(performed, 0, 'the performed n2 notes').velocity).toBe(120);
    expect(ornamentAt(atomsOf(GRAD, one)).gradient).toEqual({
      kind: 'value',
      value: { from: 20, to: 20 },
    });
  });

  it('so a def differing only in @transition.from compares equal on a one-note pool', () => {
    const other =
      '<ornamentDef name="g"><dynamicsGradient transition.from="5.0" transition.to="20.0"/></ornamentDef>';
    const one = `${STYLE0}${ORN(' note.order="#n2"')}`;
    expect(perform(GRAD, one).find((note) => note.id === 'n2')!.velocity).toBe(
      perform(other, one).find((note) => note.id === 'n2')!.velocity,
    );
    expect(distance(atomsOf(GRAD, one), atomsOf(other, one))).toBe(0);
  });

  it('places a lone chord at frameStart + frameLength, so @intensity goes inert', () => {
    const wide =
      '<ornamentDef name="g"><temporalSpread frame.start="-22.0" frameLength="44.0" intensity="3"/></ornamentDef>';
    const one = `${STYLE0}${ORN(' note.order="#n2"')}`;
    expect(perform(wide, one).find((note) => note.id === 'n2')!.datePerf).toBe(22);
    const spread = ornamentAt(atomsOf(wide, one)).spread;
    expect(spread !== null && !isBottom(spread) && spread.value).toEqual({
      frameStart: 22,
      frameLength: 0,
      intensity: 1,
      domain: 'ticks',
      startDomain: 'ticks',
      source: 'v2',
    });
  });
});

describe('unusable values', () => {
  it('an unusable @scale poisons every velocity, so the gradient reads ⊥', () => {
    const map = `${STYLE0}<ornament date="0.0" name.ref="g" scale="abc"/>`;
    expect(chordVelocities(GRAD, map).every(Number.isNaN)).toBe(true);
    const atom = ornamentAt(atomsOf(GRAD, map));
    expect(atom.gradient).toEqual({ kind: 'bottom', cause: 'renderer-error' });
    expect(atomsOf(GRAD, map).notes.map((note) => note.kind)).toContain('scale-unusable');
  });

  it('an unusable v2 @frameLength poisons every onset, so the frame reads ⊥', () => {
    const bad =
      '<ornamentDef name="g"><temporalSpread frame.start="-22.0" frameLength="abc"/></ornamentDef>';
    expect(chordOnsets(bad, `${STYLE0}${ORN()}`).every(Number.isNaN)).toBe(true);
    expect(ornamentAt(atomsOf(bad, `${STYLE0}${ORN()}`)).spread).toEqual({
      kind: 'bottom',
      cause: 'renderer-error',
    });
  });

  it('never lets NaN reach the metric', () => {
    const map = `${STYLE0}<ornament date="0.0" name.ref="g" scale="abc"/>`;
    expect(Number.isFinite(distance(atomsOf(GRAD, map), atomsOf(GRAD, `${STYLE0}${ORN()}`)))).toBe(
      true,
    );
  });
});

describe('the style is CARRIED, and a failed switch differs by scope', () => {
  const defs = `${GRAD}<ornamentDef name="h"><dynamicsGradient transition.from="-5.0" transition.to="5.0"/></ornamentDef>`;
  const late = '<ornament date="1440.0" name.ref="g" scale="1.0"/>';
  const broken = `${STYLE0}${ORN()}<style date="1440.0" name.ref="NOPE"/>${late}`;

  const lateVelocities = (map: string, where: 'part' | 'global'): number[] =>
    perform(defs, map, where)
      .filter((note) => ['m1', 'm2'].includes(note.id))
      .map((note) => note.velocity);

  it('a failed switch CANCELS the style in a part-local map', () => {
    expect(lateVelocities(broken, 'part')).toEqual([100, 100]);
    expect(atomsOf(defs, broken, 'part').atoms).toHaveLength(1);
  });

  it('and changes nothing in a global map', () => {
    expect(lateVelocities(broken, 'global')).toEqual([80, 120]);
    expect(atomsOf(defs, broken, 'global').atoms).toHaveLength(2);
  });

  it('a global map ignores EVERY switch after its first successful one', () => {
    const reswitch = `${STYLE0}${ORN()}<style date="1440.0" name.ref="O"/>${late}`;
    // In a global map the second switch is never looked up at all, which the notes report.
    const read = atomsOf(defs, reswitch, 'global');
    expect(read.notes.map((note) => note.kind)).toContain('style-switch-ignored');
  });

  it('skips an ornament before the map’s first <style>', () => {
    const early = `${ORN()}<style date="1440.0" name.ref="O"/>${late}`;
    expect(chordVelocities(defs, early)).toEqual([100, 100, 100]);
    const read = atomsOf(defs, early);
    expect(read.atoms).toHaveLength(1);
    expect(read.notes.map((note) => note.kind)).toContain('no-style-in-scope');
  });

  it('skips an ornament naming a def the style does not have', () => {
    const ghost = `${STYLE0}<ornament date="0.0" name.ref="ghost" scale="1.0"/>`;
    expect(chordVelocities(defs, ghost)).toEqual([100, 100, 100]);
    expect(atomsOf(defs, ghost).atoms).toHaveLength(0);
  });
});

describe('the transformer a def performs, and its frame, read as the renderer reads them', () => {
  const def = (children: string): string => `<ornamentDef name="g">${children}</ornamentDef>`;
  const spreadOf = (defs: string) => ornamentAt(atomsOf(defs, `${STYLE0}${ORN()}`)).spread;

  it('reads the LAST of two <temporalSpread> children, the one the renderer performs', () => {
    const twice = def(
      '<temporalSpread frame.start="-22.0" frameLength="44.0"/>' +
        '<temporalSpread frame.start="-100.0" frameLength="200.0"/>',
    );
    expect(chordOnsets(twice, `${STYLE0}${ORN()}`)).toEqual([-100, 0, 100]);
    expect(spreadOf(twice)).toEqual({
      kind: 'value',
      value: {
        frameStart: -100,
        frameLength: 200,
        intensity: 1,
        domain: 'ticks',
        startDomain: 'ticks',
        source: 'v2',
      },
    });
  });

  it('reads a later v3 spread over an earlier v2 one, in the later one’s generation', () => {
    const mixed = def(
      '<temporalSpread frame.start="-22.0" frameLength="44.0"/>' +
        '<temporalSpread frameLength="50%"/>',
    );
    expect(chordOnsets(mixed, `${STYLE0}${ORN()}`)).toEqual([0, 180, 360]);
    expect(spreadOf(mixed)).toEqual({
      kind: 'value',
      value: {
        frameStart: 0,
        frameLength: 50,
        intensity: 1,
        domain: 'relative',
        startDomain: 'ticks',
        source: 'v3',
      },
    });
  });

  it('reads the LAST of two <dynamicsGradient> children, the one the renderer performs', () => {
    const twice = def(
      '<dynamicsGradient transition.from="-30.0" transition.to="30.0"/>' +
        '<dynamicsGradient transition.from="-10.0" transition.to="10.0"/>',
    );
    expect(chordVelocities(twice, `${STYLE0}${ORN()}`)).toEqual([90, 100, 110]);
    expect(ornamentAt(atomsOf(twice, `${STYLE0}${ORN()}`)).gradient).toEqual({
      kind: 'value',
      value: { from: -10, to: 10 },
    });
  });

  it('clamps a v2 @frameLength of -Infinity to 0, a rigid shift and not ⊥', () => {
    const negative = def('<temporalSpread frame.start="-22.0" frameLength="-Infinity"/>');
    expect(chordOnsets(negative, `${STYLE0}${ORN()}`)).toEqual([-22, -22, -22]);
    expect(spreadOf(negative)).toEqual({
      kind: 'value',
      value: {
        frameStart: -22,
        frameLength: 0,
        intensity: 1,
        domain: 'ticks',
        startDomain: 'ticks',
        source: 'v2',
      },
    });
  });
});

describe('a v3 frame offset, used or dropped as the renderer resolves it', () => {
  const v3 = (attributes: string): string =>
    `<ornamentDef name="g"><temporalSpread ${attributes}/></ornamentDef>`;
  const map = `${STYLE0}${ORN()}`;
  const spreadOf = (defs: string, at = map) => ornamentAt(atomsOf(defs, at)).spread;
  const performed = (defs: string): string =>
    performMsm({ msm: MSM, mpm: mpmDoc(defs, map) }).replace(/xml:id="[^"]*"/g, '');

  it('drops a millisecond offset on a tick frame, which performs as no offset', () => {
    const ms = v3('frame.offset="100ms" frameLength="360ticks"');
    const none = v3('frame.offset="0ticks" frameLength="360ticks"');
    expect(chordOnsets(ms, map)).toEqual([0, 180, 360]);
    expect(performed(ms)).toBe(performed(none));
    expect(spreadOf(ms)).toEqual(spreadOf(none));
    expect(distance(atomsOf(ms, map), atomsOf(none, map))).toBe(0);
  });

  it('drops a tick offset on a millisecond frame, which performs as no offset', () => {
    const ticks = v3('frame.offset="100ticks" frameLength="200ms"');
    const none = v3('frame.offset="0ms" frameLength="200ms"');
    expect(performed(ticks)).toBe(performed(none));
    expect(distance(atomsOf(ticks, map), atomsOf(none, map))).toBe(0);
    expect(spreadOf(ticks)).toEqual({
      kind: 'value',
      value: {
        frameStart: 0,
        frameLength: 200,
        intensity: 1,
        domain: 'milliseconds',
        startDomain: 'milliseconds',
        source: 'v3',
      },
    });
  });

  it('uses a tick offset on a % frame, and prices it in ticks', () => {
    const offset = v3('frame.offset="100ticks" frameLength="50%"');
    expect(chordOnsets(offset, map)).toEqual([100, 280, 460]);
    // The same 100-tick shift costs the same over a % length as over a tick length.
    const zero = v3('frame.offset="0ticks" frameLength="50%"');
    const tickFrame = v3('frame.offset="100ticks" frameLength="360ticks"');
    const tickZero = v3('frame.offset="0ticks" frameLength="360ticks"');
    expect(distance(atomsOf(offset, map), atomsOf(zero, map))).toBe(
      distance(atomsOf(tickFrame, map), atomsOf(tickZero, map)),
    );
    expect(spreadOf(offset)).toEqual({
      kind: 'value',
      value: {
        frameStart: 100,
        frameLength: 50,
        intensity: 1,
        domain: 'relative',
        startDomain: 'ticks',
        source: 'v3',
      },
    });
  });

  it('keeps a % offset and a tick offset apart, since only the principal relates them', () => {
    const percent = v3('frame.offset="10%" frameLength="50%"');
    const ticks = v3('frame.offset="72ticks" frameLength="50%"');
    // Equal on this 720-tick principal only.
    expect(chordOnsets(percent, map)).toEqual([72, 252, 432]);
    expect(chordOnsets(ticks, map)).toEqual([72, 252, 432]);
    // Incomparable: the price does not depend on how far apart the two numbers are.
    const a = ornamentAt(atomsOf(percent, map));
    const priceAgainst = (offset: string): number =>
      ornamentDistance(
        a,
        ornamentAt(atomsOf(v3(`frame.offset="${offset}" frameLength="50%"`), map)),
        PPQ,
      );
    expect(priceAgainst('11ticks')).toBe(priceAgainst('72ticks'));
    expect(priceAgainst('11ticks')).toBeGreaterThan(0);
  });

  it('places a lone chord at a tick offset plus a % length without adding the two', () => {
    const lone = `${STYLE0}${ORN(' note.order="#n2"')}`;
    const offset = v3('frame.offset="100ticks" frameLength="50%" intensity="3"');
    expect(perform(offset, lone).find((note) => note.id === 'n2')!.datePerf).toBe(460);
    expect(spreadOf(offset, lone)).toMatchObject({
      value: { frameStart: 100, frameLength: 50, domain: 'relative' },
    });
    expect(spreadOf(offset, lone)).toEqual({
      kind: 'value',
      value: {
        frameStart: 100,
        frameLength: 50,
        intensity: 1,
        domain: 'relative',
        startDomain: 'ticks',
        source: 'v3',
      },
    });
  });
});

describe('@scale, the gradient, @intensity and @note.order, read as the renderer reads them', () => {
  const map = (extra = ''): string => `${STYLE0}${ORN(extra)}`;
  const findingsOf = (a: OrnamentAtoms, b: OrnamentAtoms) =>
    ornamentationDistance(a, b, { startQuarters: 0, endQuarters: 8 } as never, PPQ).findings.map(
      (finding) => finding.kind,
    );
  const velocityOf = (defs: string, at: string, id: string): number =>
    perform(defs, at).find((note) => note.id === id)!.velocity;

  it('reads "#n1 #n3" and "n1 n3" as one pool, which they are', () => {
    expect(chordVelocities(GRAD, map(' note.order="#n1 #n3"'))).toEqual([80, 100, 120]);
    expect(chordVelocities(GRAD, map(' note.order="n1 n3"'))).toEqual([80, 100, 120]);
    const hashed = atomsOf(GRAD, map(' note.order="#n1 #n3"'));
    const bare = atomsOf(GRAD, map(' note.order="n1 n3"'));
    expect(findingsOf(hashed, bare)).not.toContain('note-order-ids');
    expect(distance(hashed, bare)).toBe(0);
    expect(ornamentAt(hashed).noteOrderIds).toEqual(['n1', 'n3']);
  });

  it('strikes an id written twice once, so "n1 n1" is a one-note pool', () => {
    const twice = map(' note.order="n1 n1"');
    expect(velocityOf(GRAD, twice, 'n1')).toBe(120);
    const atom = ornamentAt(atomsOf(GRAD, twice));
    expect(atom.poolBound).toBe(1);
    expect(atom.gradient).toEqual({ kind: 'value', value: { from: 20, to: 20 } });
  });

  it('reads an empty @note.order as a list naming no note, not as the date’s notes', () => {
    expect(chordVelocities(GRAD, map(' note.order=""'))).toEqual([100, 100, 100]);
    expect(chordVelocities(GRAD, map(' note.order="#"'))).toEqual([100, 100, 100]);
    const atom = ornamentAt(atomsOf(GRAD, map(' note.order=""')));
    expect(atom.noteOrderKind).toBe('id-list');
    expect(atom.noteOrderIds).toEqual(['']);
    expect(atom.poolBound).toBe(1);
  });

  it('reads @note.order in a foreign namespace, which the renderer orders the pool by', () => {
    const foreign = map(' xmlns:x="urn:example" x:note.order="n1"');
    expect(velocityOf(GRAD, foreign, 'n1')).toBe(120);
    const atom = ornamentAt(atomsOf(GRAD, foreign));
    expect(atom.gradient).toEqual({ kind: 'value', value: { from: 20, to: 20 } });
    expect(atom.noteOrderIds).toEqual(['n1']);
  });

  it('prices a gradient whose @transition.from is no number on a one-note pool, which ignores it', () => {
    const lone = map(' note.order="#n2"');
    for (const from of ['abc', 'Infinity']) {
      const defs = `<ornamentDef name="g"><dynamicsGradient transition.from="${from}" transition.to="10"/></ornamentDef>`;
      expect(velocityOf(defs, lone, 'n2')).toBe(110);
      expect(ornamentAt(atomsOf(defs, lone)).gradient).toEqual({
        kind: 'value',
        value: { from: 10, to: 10 },
      });
    }
    // Over the date's three notes the same gradient poisons every velocity.
    const poisoned =
      '<ornamentDef name="g"><dynamicsGradient transition.from="abc" transition.to="10"/></ornamentDef>';
    expect(chordVelocities(poisoned, map()).every(Number.isNaN)).toBe(true);
    expect(isBottom(ornamentAt(atomsOf(poisoned, map())).gradient!)).toBe(true);
  });

  it('reads @intensity as the renderer spaces the chords with it', () => {
    const spread = (intensity: string): string =>
      `<ornamentDef name="g"><temporalSpread frame.start="0.0" frameLength="100.0" intensity="${intensity}"/></ornamentDef>`;
    // An infinite exponent puts every chord but the last at the frame's start.
    expect(chordOnsets(spread('Infinity'), map())).toEqual([0, 0, 100]);
    expect(ornamentAt(atomsOf(spread('Infinity'), map())).spread).toMatchObject({
      kind: 'value',
      value: { intensity: Infinity },
    });
    // A negative one writes an infinite onset for the first chord.
    expect(chordOnsets(spread('-1'), map()).every(Number.isFinite)).toBe(false);
    expect(isBottom(ornamentAt(atomsOf(spread('-1'), map())).spread!)).toBe(true);
    // A lone chord never reads it.
    const lone = map(' note.order="#n2"');
    expect(velocityOf(spread('abc'), lone, 'n2')).toBe(100);
    expect(perform(spread('abc'), lone).find((note) => note.id === 'n2')!.datePerf).toBe(100);
    expect(ornamentAt(atomsOf(spread('abc'), lone)).spread).toMatchObject({
      kind: 'value',
      value: { frameStart: 100, frameLength: 0, intensity: 1 },
    });
  });
});

describe('the new registry rows', () => {
  it('exports @note.order and @repetitions in the closed vocabulary', () => {
    expect(COMPARISON_JND_KEYS).toContain('ornamentation/ornament@note.order');
    expect(COMPARISON_JND_KEYS).toContain('ornamentation/ornament@repetitions');
  });

  it('admits meico’s -1 fill-frame extension and rejects a real negative count', () => {
    const row = comparisonRowFor('ornamentation/ornament@repetitions');
    expect(row.valueDomain(-1)).toBe(true);
    expect(row.valueDomain(0)).toBe(true);
    expect(row.valueDomain(3)).toBe(true);
    expect(row.valueDomain(-2)).toBe(false);
    expect(row.valueDomain(Number.NaN)).toBe(false);
  });

  it('keeps @note.order a {0,1} row', () => {
    const row = comparisonRowFor('ornamentation/ornament@note.order');
    expect(row.valueDomain(0)).toBe(true);
    expect(row.valueDomain(1)).toBe(true);
    expect(row.valueDomain(0.5)).toBe(false);
  });
});

describe('the aligner’s interface, unchanged by its second consumer', () => {
  it('aligns ornaments by date and prices the optimum', () => {
    const a = atomsOf(GRAD, `${STYLE0}${ORN()}<ornament date="1440.0" name.ref="g" scale="1.0"/>`);
    const b = atomsOf(GRAD, `${STYLE0}${ORN()}`);
    const result = ornamentationDistance(a, b, { startQuarters: 0, endQuarters: 8 } as never, PPQ);
    expect(result.matched).toBe(1);
    expect(result.unmatchedA).toBe(1);
    expect(result.unmatchedB).toBe(0);
    expect(result.distance).toBeCloseTo(deviationFromNeutral(a.atoms[1] as OrnamentAtom, PPQ), 9);
  });
});

describe('stacked ornaments at one date', () => {
  const gradB =
    '<ornamentDef name="h"><dynamicsGradient transition.from="-10.0" transition.to="30.0"/></ornamentDef>';
  const summed =
    '<ornamentDef name="g"><dynamicsGradient transition.from="-30.0" transition.to="50.0"/></ornamentDef>';
  const ORN_H = '<ornament date="0.0" name.ref="h" scale="1.0"/>';

  it('gradients compose by summing endpoints, and the renderer says so', () => {
    expect(chordVelocities(`${GRAD}${gradB}`, `${STYLE0}${ORN()}${ORN_H}`)).toEqual([70, 110, 150]);
    expect(chordVelocities(summed, `${STYLE0}${ORN()}`)).toEqual([70, 110, 150]);
  });

  it('so two stacked ornaments compare equal to the one that sums them', () => {
    expect(
      distance(
        atomsOf(`${GRAD}${gradB}`, `${STYLE0}${ORN()}${ORN_H}`),
        atomsOf(summed, `${STYLE0}${ORN()}`),
      ),
    ).toBe(0);
  });

  it('a descending ornament contributes SWAPPED endpoints, measured', () => {
    const mixed = `${STYLE0}${ORN(' note.order="ascending pitch"')}<ornament date="0.0" name.ref="h" scale="1.0" note.order="descending pitch"/>`;
    // asc(-20,20) + desc(-10,30) is a flat +10 — identical to the single gradient (10,10).
    expect(chordVelocities(`${GRAD}${gradB}`, mixed)).toEqual([110, 110, 110]);
    const flat =
      '<ornamentDef name="g"><dynamicsGradient transition.from="10.0" transition.to="10.0"/></ornamentDef>';
    expect(chordVelocities(flat, `${STYLE0}${ORN()}`)).toEqual([110, 110, 110]);
    expect(distance(atomsOf(`${GRAD}${gradB}`, mixed), atomsOf(flat, `${STYLE0}${ORN()}`))).toBe(0);
  });

  it('does NOT compose across different pools', () => {
    const byId = `${STYLE0}${ORN()}<ornament date="0.0" name.ref="h" scale="1.0" note.order="#n1 #n2"/>`;
    const composed = composeAnchors(atomsOf(`${GRAD}${gradB}`, byId).atoms);
    // Two pools, so two gradients survive rather than one sum and one neutral.
    expect(composed.map((atom) => atom.gradient)).toEqual([
      { kind: 'value', value: { from: -20, to: 20 } },
      { kind: 'value', value: { from: -10, to: 30 } },
    ]);
  });

  it('stacked SPREADS of equal intensity DO sum, which narrows the residual', () => {
    const s =
      '<ornamentDef name="s"><temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
    const t =
      '<ornamentDef name="t"><temporalSpread frame.start="-100.0" frameLength="200.0"/></ornamentDef>';
    const both =
      '<ornamentDef name="s"><temporalSpread frame.start="-122.0" frameLength="244.0"/></ornamentDef>';
    const stacked = `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/><ornament date="0.0" name.ref="t" scale="1.0"/>`;
    expect(chordOnsets(`${s}${t}`, stacked)).toEqual([-122, 0, 122]);
    expect(chordOnsets(both, `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/>`)).toEqual([
      -122, 0, 122,
    ]);
  });

  it('and of DIFFERENT intensity do not sum to any single frame', () => {
    const s =
      '<ornamentDef name="s"><temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
    const u =
      '<ornamentDef name="u"><temporalSpread frame.start="0" frameLength="360" intensity="3"/></ornamentDef>';
    const stacked = `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/><ornament date="0.0" name.ref="u" scale="1.0"/>`;
    // −22/45/382: the second slot is not (i/(n−1))·L of any single frame with these ends.
    expect(chordOnsets(`${s}${u}`, stacked)).toEqual([-22, 45, 382]);
  });

  it('equal-intensity spreads now COMPOSE, so the encodings compare equal', () => {
    const s =
      '<ornamentDef name="s"><temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
    const t =
      '<ornamentDef name="t"><temporalSpread frame.start="-100.0" frameLength="200.0"/></ornamentDef>';
    const both =
      '<ornamentDef name="s"><temporalSpread frame.start="-122.0" frameLength="244.0"/></ornamentDef>';
    const stacked = `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/><ornament date="0.0" name.ref="t" scale="1.0"/>`;
    const single = `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/>`;
    // They perform identically (the test above), so they compare identically.
    expect(distance(atomsOf(`${s}${t}`, stacked), atomsOf(both, single))).toBe(0);
  });

  it('but UNEQUAL intensities stay individual, with the limitation still pinned', () => {
    const s =
      '<ornamentDef name="s"><temporalSpread frame.start="-22.0" frameLength="44.0"/></ornamentDef>';
    const u =
      '<ornamentDef name="u"><temporalSpread frame.start="0" frameLength="360" intensity="3"/></ornamentDef>';
    const stacked = `${STYLE0}<ornament date="0.0" name.ref="s" scale="1.0"/><ornament date="0.0" name.ref="u" scale="1.0"/>`;
    const composedFrames = composeAnchors(atomsOf(`${s}${u}`, stacked).atoms).map((atom) =>
      atom.spread !== null && !isBottom(atom.spread) ? atom.spread.value.frameLength : null,
    );
    // Two frames survive rather than one sum and one neutral: no single frame reproduces them.
    expect(composedFrames).toEqual([44, 360]);
  });
});

/**
 * the atom placement, for the aligner's second consumer.
 *
 * Ornament anchors always carry a date — the window filter drops the ones outside it — so
 * everything here is a real placement and the interesting case is the SPREADING rule, which is
 * where a matched pair at two dates stops being a scalar.
 */
describe('ornament atom placement', () => {
  const WINDOW = { startQuarters: 0, endQuarters: 8 } as never;
  const at = (date: string, extra = ''): string =>
    `<ornament date="${date}" name.ref="g" scale="1.0"${extra}/>`;

  it('decomposes the distance without losing or inventing mass', () => {
    const result = ornamentationDistance(
      atomsOf(GRAD, `${STYLE0}${at('0.0')}${at('1440.0')}`),
      atomsOf(GRAD, `${STYLE0}${at('720.0')}`),
      WINDOW,
      PPQ,
    );
    const mass = result.atoms.reduce((sum, atom) => sum + atom.mass, 0);
    expect(mass).toBeCloseTo(result.distance, 9);
    expect(result.atoms).toHaveLength(result.matched + result.unmatchedA + result.unmatchedB);
  });

  it('spreads a matched pair over the interval between the two dates', () => {
    const wider =
      '<ornamentDef name="g"><dynamicsGradient transition.from="-30.0" transition.to="30.0"/></ornamentDef>';
    const result = ornamentationDistance(
      atomsOf(GRAD, `${STYLE0}${at('0.0')}`),
      atomsOf(wider, `${STYLE0}${at('45.0')}`),
      WINDOW,
      PPQ,
    );
    expect(result.matched).toBe(1);
    expect(result.atoms).toHaveLength(1);
    const placed = elementAt(result.atoms, 0, 'the atoms this distance decomposes into');
    expect([placed.startTicks, placed.endTicks]).toEqual([0, 45]);
    expect(placed.datePositionKnown).toBe(true);
  });

  it('is symmetric under the swap, placement and mass together', () => {
    const forward = ornamentationDistance(
      atomsOf(GRAD, `${STYLE0}${at('0.0')}${at('1440.0')}`),
      atomsOf(GRAD, `${STYLE0}${at('1440.0')}`),
      WINDOW,
      PPQ,
    );
    const reverse = ornamentationDistance(
      atomsOf(GRAD, `${STYLE0}${at('1440.0')}`),
      atomsOf(GRAD, `${STYLE0}${at('0.0')}${at('1440.0')}`),
      WINDOW,
      PPQ,
    );
    expect(reverse.atoms.map((atom) => [atom.startTicks, atom.endTicks, atom.mass])).toEqual(
      forward.atoms.map((atom) => [atom.startTicks, atom.endTicks, atom.mass]),
    );
  });
});
