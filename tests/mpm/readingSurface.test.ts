/**
 * The MPM reading API from the package root, `docs/reading.md`: the record, read and rendered with
 * no class, and the object model, walked from document text down to a drawable curve, plus the
 * renderer behaviours a hand-rolled reader gets wrong.
 *
 * Every import is from `src/index.js`: a deep import would pass while the public surface was
 * broken, which is the regression this file catches. The guide's code blocks are typechecked by
 * being written the same way here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  Mpm,
  DYNAMICS_MAP,
  METRICAL_ACCENTUATION_MAP,
  TEMPO_MAP,
  TempoMap,
  dynamicsAt,
  innerControlPointsXPositions,
  isConstantDynamics,
  mapOfKind,
  orderedEntriesOf,
  perform,
  performMsm,
  performedLayout,
  readMpm,
  readMsm,
  writeMsm,
  renderedPerformancesOf,
  resolveLevel,
  tempoAt,
  type Dynamics,
  type GenericMap,
  type Performance,
  type Tempo,
} from '../../src/index.js';

/** The value of a read that succeeds. */
function readOk<T>(read: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!read.ok) throw new Error('the fixture does not read');
  return read.value;
}

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'integration', 'fixtures');
const allMaps = readFileSync(join(FIXTURES, 'all-maps-reference', 'all_maps.mpm'), 'utf-8');
const allMapsMsm = readFileSync(join(FIXTURES, 'all-maps-reference', 'all_maps.msm'), 'utf-8');

/** The fixture's sole performance, as a consumer reaches it. */
function performanceOf(text: string): Performance {
  const performance = new Mpm(text).getPerformance(0);
  if (performance === null) throw new Error('fixture has no performance');
  return performance;
}

/**
 * The map of `kind` governing `part`, with the shadowing rule applied: a part's own map wins
 * outright over the global one, rather than merging with it.
 */
function mapInScope<K extends 'tempoMap' | 'dynamicsMap' | 'metricalAccentuationMap'>(
  performance: Performance,
  partIndex: number | null,
  kind: K,
) {
  const part = partIndex === null ? null : (performance.getAllParts()[partIndex] ?? null);
  return (
    part?.getDated()?.getMapOfKind(kind) ??
    performance.getGlobal()?.getDated()?.getMapOfKind(kind) ??
    null
  );
}

describe('the MPM object model is reachable and nameable from the package root', () => {
  it('walks performance → environment → map → instruction without a deep import', () => {
    const performance = performanceOf(allMaps);
    expect(performance.getName()).toBe('test performance');
    expect(performance.getPulsesPerQuarter()).toBe(720);

    // Global and part are both readable, and each answers its own maps.
    const globalMaps = performance.getGlobal()?.getDated()?.getAllMaps();
    expect([...(globalMaps?.keys() ?? [])]).toEqual(['tempoMap', 'rubatoMap']);

    const partMaps = performance.getAllParts()[0]?.getDated()?.getAllMaps();
    expect([...(partMaps?.keys() ?? [])]).toContain('dynamicsMap');
  });

  it('takes an inventory of every dated entry, style switches included', () => {
    const performance = performanceOf(allMaps);
    const rows: { container: string; type: string; date: number; xmlId: string | null }[] = [];

    for (const environment of [performance.getGlobal(), ...performance.getAllParts()]) {
      for (const [name, map] of environment?.getDated()?.getAllMaps() ?? []) {
        const generic: GenericMap = map;
        for (const { key: date, value: element } of generic.getAllElements())
          rows.push({
            container: name,
            type: element.getLocalName(),
            date,
            xmlId: element.getAttributeValue('id'),
          });
      }
    }

    expect(rows.length).toBeGreaterThan(10);
    // A `<style>` switch is a dated entry like any other — the guide warns readers not to
    // assume every entry is an instruction, and this is the evidence for that sentence.
    expect(rows.some((row) => row.type === 'style')).toBe(true);
    // …and this fixture carries no ids at all, which is why `docs/reading.md` tells a viewer to
    // locate by (container, index) and treat `xml:id` as the nicety it is.
    expect(rows.every((row) => row.xmlId === null)).toBe(true);
  });

  it('resolves one instruction into the renderer’s own arithmetic', () => {
    const performance = performanceOf(allMaps);
    const tempoMap = mapInScope(performance, null, TEMPO_MAP);
    const tempo: Tempo | null = tempoMap?.getTempoDataOf(0) ?? null;

    expect(tempo).not.toBeNull();
    expect(tempo?.kind).toBe('constant');
    expect(tempo?.bpm).toBe(120);
    // `@bpm` as written survives beside the resolved number, so a popover can print what the
    // document says rather than what it means.
    expect(tempo?.bpmString).toBe('120');
    expect(tempo?.beatLength).toBe(0.25);
    expect(tempo?.startDate).toBe(0);
    expect(tempo?.endDate).toBe(2880);

    if (tempo !== null) expect(tempoAt(tempo, 1440)).toBe(120);
  });

  it('samples an instruction into a polyline, which is what a chart draws', () => {
    const performance = performanceOf(allMaps);
    const tempo = mapInScope(performance, null, TEMPO_MAP)?.getTempoDataOf(0) ?? null;
    if (tempo === null) throw new Error('fixture lost its first tempo');

    const points = Array.from({ length: 100 }, (_, k) => {
      const date = tempo.startDate + ((tempo.endDate - tempo.startDate) * k) / 99;
      return [date, tempoAt(tempo, date)] as const;
    });

    expect(points).toHaveLength(100);
    expect(points.every(([, bpm]) => Number.isFinite(bpm))).toBe(true);
    expect(points[0]?.[0]).toBe(0);
  });

  it('hands back the Bézier already derived, and the geometry behind it', () => {
    const performance = performanceOf(allMaps);
    const dynamicsMap = mapInScope(performance, 0, DYNAMICS_MAP);
    const d: Dynamics | null = dynamicsMap?.getDynamicsDataOf(0) ?? null;

    expect(d).not.toBeNull();
    expect(d?.volume).toBe(80);
    expect(isConstantDynamics(d!)).toBe(true);
    // `x1`/`x2` are computed once at read time, so a caller never re-derives them per sample.
    expect(Number.isFinite(d!.x1)).toBe(true);
    expect(Number.isFinite(d!.x2)).toBe(true);
    expect(dynamicsAt(d!, 0)).toBe(80);

    expect(innerControlPointsXPositions(0.5, 0.2)).toEqual([0.6, 0.6]);
  });

  it('narrows a kind-erased walk with mapOfKind, the door getAllMaps needs', () => {
    // `getAllMaps()` is keyed by name and typed `GenericMap`, so a walk cannot reach
    // `getTempoDataOf` without narrowing. This is the pattern `docs/reading.md` shows, and the
    // reason `mapOfKind` is exported at all.
    const performance = performanceOf(allMaps);
    const found: string[] = [];

    for (const environment of [performance.getGlobal(), ...performance.getAllParts()]) {
      for (const [, map] of environment?.getDated()?.getAllMaps() ?? []) {
        const tempoMap = mapOfKind(map, TEMPO_MAP);
        if (tempoMap === null) continue;
        found.push(tempoMap.getType());
        // Narrowed for real: the accessor exists and answers.
        expect(tempoMap.getTempoDataOf(0)?.bpm).toBe(120);
        expect(map instanceof TempoMap).toBe(true); // the doc's "equivalent" claim
      }
    }

    expect(found).toEqual(['tempoMap']);
  });

  it('distinguishes the imprecision domains by NAME, which no class test can do', () => {
    // All five `imprecisionMap.*` kinds parse to one `ImprecisionMap` class, so `mapOfKind` and
    // `instanceof` are both blind to the domain. The key of `getAllMaps()` — equivalently
    // `getType()` — is what carries it, which is the correction this guide makes explicit.
    const performance = performanceOf(allMaps);
    const imprecision = [...(performance.getAllParts()[0]?.getDated()?.getAllMaps() ?? [])].filter(
      ([name]) => name.startsWith('imprecisionMap'),
    );

    expect(imprecision.map(([name]) => name)).toEqual([
      'imprecisionMap.timing',
      'imprecisionMap.dynamics',
    ]);
    // Two domains, one class — so the name is the only discriminator.
    expect(new Set(imprecision.map(([, map]) => map.constructor.name)).size).toBe(1);
    for (const [name, map] of imprecision) expect(map.getType()).toBe(name);
  });

  it('resolves an accentuationPattern’s def, length and all, in one call', () => {
    const performance = performanceOf(allMaps);
    const accentuation = mapInScope(performance, 0, METRICAL_ACCENTUATION_MAP);
    // Entry 0 is the `<style>` switch; the instruction is entry 1.
    const md = accentuation?.getMetricalAccentuationDataOf(1) ?? null;

    expect(md).not.toBeNull();
    expect(md?.accentuationPatternDefName).toBe('4/4');
    // `@name.ref` is resolved through the style in scope for the caller — the reason
    // `docs/reading.md` does not publish a separate def reader.
    expect(md?.accentuationPatternDef).not.toBeNull();
    expect(md?.accentuationPatternDef?.length).toBe(2880);
    expect(md?.loop).toBe(true);
  });
});

describe('the renderer behaviours a hand-rolled reader gets wrong (docs/reading.md)', () => {
  it('performs a TRAILING transition as a constant, not as a ramp', () => {
    const performance = performanceOf(allMaps);
    const tempoMap = mapInScope(performance, null, TEMPO_MAP);
    // The fixture's last <tempo> declares `bpm="120" transition.to="90"`. Reading that as a
    // ritardando would invent the most audible gesture in the file; the renderer's span-end for
    // a trailing instruction is MAX_VALUE, so it never leaves 120.
    const trailing = tempoMap?.getTempoDataOf(1) ?? null;

    expect(trailing?.kind).toBe('transitioning');
    expect(trailing?.endDate).toBe(Number.MAX_VALUE);
    for (const date of [2880, 3600, 5760, 100_000])
      expect(tempoAt(trailing!, date)).toBeCloseTo(120, 9);

    // The consequence for a UI, and why `docs/reading.md` tells a chart to label its endpoints
    // with what the instruction PERFORMS rather than with `@transition.to` as written: on this
    // instruction the attribute says 90 and the performance says 120, so a label reading the
    // attribute announces a ritardando the listener never hears.
    if (trailing?.kind !== 'transitioning') throw new Error('fixture lost its trailing arm');
    expect(trailing.transitionTo).toBe(90);
    expect(tempoAt(trailing, 5760)).toBeCloseTo(120, 9);
    expect(tempoAt(trailing, 5760)).not.toBeCloseTo(trailing.transitionTo, 9);
  });

  it('performs a trailing <dynamics> transition flat, by the same rule', () => {
    const performance = performanceOf(allMaps);
    const d = mapInScope(performance, 0, DYNAMICS_MAP)?.getDynamicsDataOf(1) ?? null;

    // `volume="80" transition.to="110"` on the map's last instruction.
    expect(d?.volume).toBe(80);
    expect(d?.transitionTo).toBe(110);
    expect(d?.endDate).toBe(Number.MAX_VALUE);
    for (const date of [2880, 3600, 5760]) expect(dynamicsAt(d!, date)).toBeCloseTo(80, 9);
  });

  it('returns null for an instruction the renderer SKIPS, rather than guessing', () => {
    // `@bpm` present but `@beatLength` absent: `getTempoDataOf` is null, and the renderer times
    // the following notes at the 100-quarter-bpm default instead of extending anything.
    const text = `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720"><global><header /><dated><tempoMap><tempo date="0.0" bpm="120" /></tempoMap></dated></global></performance></mpm>`;
    const tempoMap = mapInScope(performanceOf(text), null, TEMPO_MAP);

    expect(tempoMap?.size()).toBe(1);
    expect(tempoMap?.getTempoDataOf(0)).toBeNull();
  });

  it('resolves an unresolvable level to a number, not to an absence', () => {
    // `volume="-"` names no dynamicsDef and parses as no number, so the renderer fabricates
    // 100.0 and logs. A viewer that wants to SHOW the document is broken must compare
    // `volumeString` against the resolved value, because the value alone cannot say.
    const text = `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720"><global><header /><dated><dynamicsMap><dynamics date="0.0" volume="-" /></dynamicsMap></dated></global></performance></mpm>`;
    const d = mapInScope(performanceOf(text), null, DYNAMICS_MAP)?.getDynamicsDataOf(0) ?? null;

    expect(d?.volume).toBe(100);
    expect(d?.volumeString).toBe('-');
  });
});

describe('the MPM record reads and renders from the package root, with no class', () => {
  /** The fixture's sole rendered performance, read as a record. */
  function recordOf(text: string) {
    const read = readMpm(text);
    if (!read.ok) throw new Error(read.error.message);
    const [view] = renderedPerformancesOf(read.value.record);
    if (view === undefined) throw new Error('fixture has no rendered performance');
    return view;
  }

  it('renders the performance record into the MSM record the facade writes', () => {
    const { record, layout } = readOk(readMsm(allMapsMsm));
    const rendered = perform(recordOf(allMaps).performance, record);

    expect(writeMsm(rendered, performedLayout(layout, rendered))).toBe(
      performMsm({ msm: allMapsMsm, mpm: allMaps }),
    );
  });

  it('is plain data: a structured clone of either record renders the same MSM', () => {
    const performance = recordOf(allMaps).performance;
    const msm = readOk(readMsm(allMapsMsm)).record;
    const rendered = perform(performance, msm);

    expect(perform(structuredClone(performance), structuredClone(msm))).toEqual(rendered);
    expect(structuredClone(rendered)).toEqual(rendered);
  });

  it('walks an environment to one instruction and resolves its level', () => {
    const view = recordOf(allMaps);
    const tempoMap = view.global.maps.get(TEMPO_MAP);
    if (tempoMap === undefined) throw new Error('fixture lost its global tempoMap');
    const [first] = orderedEntriesOf(tempoMap);
    if (first?.instruction.kind !== 'tempo' || first.instruction.bpm === null)
      throw new Error('fixture lost its first <tempo>');
    const { bpm } = first.instruction;

    expect(first.date).toBe(0);
    expect(bpm).toBe(120);
    expect(resolveLevel(String(bpm), 'tempo', null, view.global, view.global)).toEqual({
      kind: 'literal',
      value: 120,
    });
  });
});
