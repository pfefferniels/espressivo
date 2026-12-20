/**
 * The MPM reading API from the package root, `docs/reading.md`: the record, read, walked and
 * rendered, and the readings, from document text down to a drawable curve, plus the renderer
 * behaviours a hand-rolled reader gets wrong.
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
  ARTICULATION_MAP,
  DYNAMICS_MAP,
  METRICAL_ACCENTUATION_MAP,
  MOVEMENT_MAP,
  RUBATO_MAP,
  TEMPO_MAP,
  accentuationAt,
  accentuationReadingsOf,
  articulationReadingsOf,
  dynamicsAt,
  dynamicsReadingsOf,
  environmentsOf,
  innerControlPointsXPositions,
  isConstantDynamics,
  movementReadingsOf,
  orderedEntriesOf,
  perform,
  performMsm,
  performedLayout,
  positionAt,
  pulsesPerQuarterOf,
  readMpm,
  readMsm,
  renderedPerformancesOf,
  resolveLevel,
  rubatoReadingsOf,
  tempoAt,
  tempoReadingsOf,
  writeMsm,
  type Dynamics,
  type EnvironmentView,
  type MapRecord,
  type PerformanceView,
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

/** The fixture's sole rendered performance, as a consumer reaches it. */
function viewOf(text: string): PerformanceView {
  const [view] = renderedPerformancesOf(readOk(readMpm(text)).record);
  if (view === undefined) throw new Error('the fixture has no rendered performance');
  return view;
}

/** The part at `index` of `view`. */
function partOf(view: PerformanceView, index: number): EnvironmentView {
  const part = view.parts[index];
  if (part === undefined) throw new Error(`the fixture has no part ${String(index)}`);
  return part;
}

/** The map named `name` governing `part`, and the environment its names resolve in (the guide's). */
function mapInEffect(view: PerformanceView, part: EnvironmentView, name: string) {
  const own = part.maps.get(name);
  if (own !== undefined) return { map: own, environment: part };
  const global = view.global.maps.get(name);
  return global === undefined ? null : { map: global, environment: view.global };
}

/** The global map named `name` of `view`. */
function globalMap(view: PerformanceView, name: string): MapRecord {
  const map = view.global.maps.get(name);
  if (map === undefined) throw new Error(`the fixture has no global ${name}`);
  return map;
}

/** The global tempo readings of `text`'s performance. */
function globalTempos(text: string): readonly (Tempo | null)[] {
  const view = viewOf(text);
  return tempoReadingsOf(globalMap(view, TEMPO_MAP), view.global, view.global);
}

/** The dynamics readings of part 0 of `view`, read where they govern it. */
function partDynamics(view: PerformanceView): readonly (Dynamics | null)[] {
  const found = mapInEffect(view, partOf(view, 0), DYNAMICS_MAP);
  if (found === null) throw new Error('the fixture has no dynamicsMap');
  return dynamicsReadingsOf(found.map, found.environment, view.global);
}

/** The reading at `index`, which must be one. */
function at<T>(readings: readonly (T | null)[], index: number): T {
  const reading = readings[index];
  if (reading === undefined || reading === null) throw new Error(`no reading at ${String(index)}`);
  return reading;
}

describe('the MPM record is reachable and nameable from the package root', () => {
  it('walks performance → environment → map without a deep import', () => {
    const view = viewOf(allMaps);
    expect(view.name).toBe('test performance');
    expect(pulsesPerQuarterOf(view.performance)).toBe(720);

    // Global and part are both readable, and each answers its own maps.
    expect([...view.global.maps.keys()]).toEqual(['tempoMap', 'rubatoMap']);
    expect([...partOf(view, 0).maps.keys()]).toContain('dynamicsMap');
  });

  it('takes an inventory of every dated entry, style switches included', () => {
    const view = viewOf(allMaps);
    const rows: { container: string; kind: string; date: number; xmlId: string | null }[] = [];

    for (const environment of environmentsOf(view))
      for (const [name, map] of environment.maps)
        for (const { date, instruction } of orderedEntriesOf(map))
          rows.push({ container: name, kind: instruction.kind, date, xmlId: instruction.id });

    expect(rows.length).toBeGreaterThan(10);
    // A `<style>` switch is a dated entry like any other — the guide warns readers not to
    // assume every entry is an instruction, and this is the evidence for that sentence.
    expect(rows.some((row) => row.kind === 'style')).toBe(true);
    // …and this fixture carries no ids at all, which is why `docs/reading.md` tells a viewer to
    // locate by (container, index) and treat `xml:id` as the nicety it is.
    expect(rows.every((row) => row.xmlId === null)).toBe(true);
  });

  it('finds the map governing a part, and the environment its names resolve in', () => {
    const view = viewOf(allMaps);
    const part = partOf(view, 0);

    // The part has its own dynamicsMap, which shadows any global one…
    expect(mapInEffect(view, part, DYNAMICS_MAP)?.environment).toBe(part);
    // …and no tempoMap, so the global one governs it and resolves in the global environment.
    const tempo = mapInEffect(view, part, TEMPO_MAP);
    expect(tempo?.map).toBe(view.global.maps.get(TEMPO_MAP));
    expect(tempo?.environment).toBe(view.global);
  });

  it('distinguishes the imprecision domains by NAME, which no entry kind can do', () => {
    // All five `imprecisionMap.*` maps hold `distribution` entries, so the kind is blind to the
    // domain. The key of `maps` — equivalently `map.localName` — is what carries it.
    const imprecision = [...partOf(viewOf(allMaps), 0).maps].filter(([name]) =>
      name.startsWith('imprecisionMap'),
    );

    expect(imprecision.map(([name]) => name)).toEqual([
      'imprecisionMap.timing',
      'imprecisionMap.dynamics',
    ]);
    for (const [name, map] of imprecision) {
      expect(map.localName).toBe(name);
      expect(map.entries.map((entry) => entry.kind)).toEqual(['distribution']);
    }
  });
});

describe('the readings say what the renderer makes of each instruction', () => {
  it('resolves one instruction into the renderer’s own arithmetic', () => {
    const tempo = at(globalTempos(allMaps), 0);

    expect(tempo.kind).toBe('constant');
    expect(tempo.bpm).toBe(120);
    // `@bpm` as written survives beside the resolved number, so a popover can print what the
    // document says rather than what it means.
    expect(tempo.bpmString).toBe('120');
    expect(tempo.beatLength).toBe(0.25);
    expect(tempo.startDate).toBe(0);
    expect(tempo.endDate).toBe(2880);
    expect(tempoAt(tempo, 1440)).toBe(120);
  });

  it('samples an instruction into a polyline, which is what a chart draws', () => {
    const view = viewOf(allMaps);
    const tempo = at(globalTempos(allMaps), 1);

    /** A drawable end for a span that runs to the end of time. */
    const spanEnd = (instruction: { startDate: number; endDate: number }, fallbackTicks: number) =>
      instruction.endDate === Number.MAX_VALUE
        ? instruction.startDate + fallbackTicks
        : instruction.endDate;

    const end = spanEnd(tempo, pulsesPerQuarterOf(view.performance));
    const points = Array.from({ length: 100 }, (_, k) => {
      const date = tempo.startDate + ((end - tempo.startDate) * k) / 99;
      return [date, tempoAt(tempo, date)] as const;
    });

    expect(points).toHaveLength(100);
    expect(points.every(([, bpm]) => Number.isFinite(bpm))).toBe(true);
    expect(points[0]?.[0]).toBe(2880);
    expect(points.at(-1)?.[0]).toBe(2880 + 720);
  });

  it('answers one reading per ordered entry, so a chart locates what it draws', () => {
    const view = viewOf(allMaps);
    const found = mapInEffect(view, partOf(view, 0), ARTICULATION_MAP);
    if (found === null) throw new Error('the fixture has no articulationMap');
    const entries = orderedEntriesOf(found.map);
    const readings = articulationReadingsOf(found.map, found.environment, view.global);

    expect(readings).toHaveLength(entries.length);
    expect(entries.map(({ instruction }) => instruction.kind)).toEqual([
      'style',
      'articulation',
      'articulation',
    ]);
    // The `<style>` switch reads null; each `<articulation>` reads its def through the style.
    expect(readings[0]).toBeNull();
    expect(readings.slice(1).map((reading) => reading?.date)).toEqual([0, 720]);
    expect(at(readings, 1).articulationDef?.relativeDuration).toBe(0.5);
  });

  it('hands back the Bézier already derived, and the geometry behind it', () => {
    const d = at(partDynamics(viewOf(allMaps)), 0);

    expect(d.volume).toBe(80);
    expect(isConstantDynamics(d)).toBe(true);
    // `x1`/`x2` are computed once at read time, so a caller never re-derives them per sample.
    expect(Number.isFinite(d.x1)).toBe(true);
    expect(Number.isFinite(d.x2)).toBe(true);
    expect(dynamicsAt(d, 0)).toBe(80);

    expect(innerControlPointsXPositions(0.5, 0.2)).toEqual([0.6, 0.6]);
  });

  it('reads a movement with no environment, and a rubato through its own', () => {
    const view = viewOf(allMaps);
    const movement = mapInEffect(view, partOf(view, 0), MOVEMENT_MAP);
    if (movement === null) throw new Error('the fixture has no movementMap');
    const pedal = at(movementReadingsOf(movement.map), 0);
    expect(pedal.kind).toBe('transitioning');
    expect(positionAt(pedal, 0)).toBe(1);

    const rubato = at(rubatoReadingsOf(globalMap(view, RUBATO_MAP), view.global, view.global), 0);
    expect(rubato.frameLength).toBe(2880);
    expect(rubato.intensity).toBe(0.3);
  });

  it('resolves an accentuationPattern’s def, length and all, in one call', () => {
    const view = viewOf(allMaps);
    const found = mapInEffect(view, partOf(view, 0), METRICAL_ACCENTUATION_MAP);
    if (found === null) throw new Error('the fixture has no metricalAccentuationMap');
    const readings = accentuationReadingsOf(found.map, found.environment, view.global);
    // Entry 0 is the `<style>` switch; the instruction is entry 1.
    expect(readings[0]).toBeNull();
    const md = at(readings, 1);

    expect(md.accentuationPatternDefName).toBe('4/4');
    // `@name.ref` is resolved through the style in scope for the caller, so the guide publishes
    // no separate def reader.
    const pattern = md.accentuationPatternDef;
    if (pattern === null) throw new Error('the fixture’s pattern names its def');
    expect(pattern.length).toBe(2880);
    expect(accentuationAt(pattern, 0)).toBe(15);
    expect(accentuationAt(pattern, 720)).toBe(-5);
    expect(md.loop).toBe(true);
  });

  it('resolves a level in the styles of the environment before the global ones', () => {
    // The same style and level name in both environments, each with its own value: a part's map
    // reads its own, the global map the global one.
    const styles = (bpm: number) =>
      `<header><tempoStyles><styleDef name="s"><tempoDef name="fast" value="${String(bpm)}" />` +
      '</styleDef></tempoStyles></header>';
    const tempoMap =
      '<dated><tempoMap><style date="0" name.ref="s" />' +
      '<tempo date="0" bpm="fast" beatLength="0.25" /></tempoMap></dated>';
    const text =
      '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
      `<global>${styles(120)}${tempoMap}</global>` +
      `<part name="a" number="1" midi.channel="0" midi.port="0">${styles(90)}${tempoMap}</part>` +
      '</performance></mpm>';
    const view = viewOf(text);
    const part = partOf(view, 0);
    const partMap = part.maps.get(TEMPO_MAP);
    if (partMap === undefined) throw new Error('the part has no tempoMap');

    expect(at(tempoReadingsOf(partMap, part, view.global), 1).bpm).toBe(90);
    expect(at(globalTempos(text), 1).bpm).toBe(120);
  });
});

describe('the renderer behaviours a hand-rolled reader gets wrong (docs/reading.md)', () => {
  it('performs a TRAILING transition as a constant, not as a ramp', () => {
    // The fixture's last <tempo> declares `bpm="120" transition.to="90"`. Reading that as a
    // ritardando would invent the most audible gesture in the file; the renderer's span-end for
    // a trailing instruction is MAX_VALUE, so it never leaves 120.
    const trailing = at(globalTempos(allMaps), 1);

    expect(trailing.endDate).toBe(Number.MAX_VALUE);
    for (const date of [2880, 3600, 5760, 100_000])
      expect(tempoAt(trailing, date)).toBeCloseTo(120, 9);

    // The consequence for a UI, and why `docs/reading.md` tells a chart to label its endpoints
    // with what the instruction PERFORMS rather than with `@transition.to` as written: on this
    // instruction the attribute says 90 and the performance says 120, so a label reading the
    // attribute announces a ritardando the listener never hears.
    if (trailing.kind !== 'transitioning') throw new Error('fixture lost its trailing arm');
    expect(trailing.transitionTo).toBe(90);
    expect(tempoAt(trailing, 5760)).not.toBeCloseTo(trailing.transitionTo, 9);
  });

  it('performs a trailing <dynamics> transition flat, by the same rule', () => {
    const d = at(partDynamics(viewOf(allMaps)), 1);

    // `volume="80" transition.to="110"` on the map's last instruction.
    expect(d.volume).toBe(80);
    expect(d.transitionTo).toBe(110);
    expect(d.endDate).toBe(Number.MAX_VALUE);
    for (const date of [2880, 3600, 5760]) expect(dynamicsAt(d, date)).toBeCloseTo(80, 9);
  });

  it('reads null for an instruction the renderer SKIPS, rather than guessing', () => {
    // `@bpm` present but `@beatLength` absent: the reading is null, and the renderer times the
    // following notes at the 100-quarter-bpm default instead of extending anything.
    const text = `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720"><global><header /><dated><tempoMap><tempo date="0.0" bpm="120" /></tempoMap></dated></global></performance></mpm>`;

    expect(globalTempos(text)).toEqual([null]);
  });

  it('resolves an unresolvable level to a number and reports it', () => {
    // `volume="-"` names no dynamicsDef and parses as no number, so the renderer fabricates
    // 100.0 and reports. A viewer that wants to SHOW the document is broken listens to the
    // report, or compares `volumeString` against the resolved value, because the value alone
    // cannot say.
    const text = `<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720"><global><header /><dated><dynamicsMap><dynamics date="0.0" volume="-" /></dynamicsMap></dated></global></performance></mpm>`;
    const view = viewOf(text);
    const reports: string[] = [];
    const [d] = dynamicsReadingsOf(
      globalMap(view, DYNAMICS_MAP),
      view.global,
      view.global,
      (message) => reports.push(message),
    );

    expect(d?.volume).toBe(100);
    expect(d?.volumeString).toBe('-');
    expect(reports).toEqual(['Failed to convert dynamics string "-" to double.']);
  });
});

describe('the MPM record renders from the package root', () => {
  it('renders the performance record into the MSM record the facade writes', () => {
    const { record, layout } = readOk(readMsm(allMapsMsm));
    const rendered = perform(viewOf(allMaps).performance, record);

    expect(writeMsm(rendered, performedLayout(layout, rendered))).toBe(
      performMsm({ msm: allMapsMsm, mpm: allMaps }),
    );
  });

  it('is plain data: a structured clone of either record renders the same MSM', () => {
    const performance = viewOf(allMaps).performance;
    const msm = readOk(readMsm(allMapsMsm)).record;
    const rendered = perform(performance, msm);

    expect(perform(structuredClone(performance), structuredClone(msm))).toEqual(rendered);
    expect(structuredClone(rendered)).toEqual(rendered);
  });

  it('walks an environment to one instruction and resolves its level', () => {
    const view = viewOf(allMaps);
    const [first] = orderedEntriesOf(globalMap(view, TEMPO_MAP));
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
