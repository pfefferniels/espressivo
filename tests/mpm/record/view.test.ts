/**
 * The record view: performances and their environments, the date-stable order of a map, the
 * positional style scope, and level resolution, each pinned against meico's reading of the same
 * document, and where the renderer reads a level, against what it renders.
 *
 * The documents are hand-built: every `<articulation>` in the integration corpus carries only
 * `name.ref` and `noteid`, its maps are already in date order, and none of them puts a `<style>`
 * switch at the same date as the instruction it would govern, so a test drawn from those
 * fixtures could not fail on any of the orderings or scope rules this layer exists to reproduce.
 */
import { describe, it, expect } from 'vitest';
import type { DynamicsDefRecord, MapRecord } from '../../../src/mpm/record/document.js';
import { attributeText } from '../../../src/mpm/record/schema.js';
import {
  defValueOf,
  environmentsOf,
  findStyleDef,
  lackedBy,
  orderedEntriesOf,
  performancesOf,
  readLevel,
  renderedPerformancesOf,
  resolveLevel,
  styleNameAt,
  styleNamesOf,
  styleSwitchAt,
  type EnvironmentView,
  type LevelReading,
  type OrderedEntry,
  type PerformanceView,
} from '../../../src/mpm/record/view.js';
import { readMpm, writeMpm } from '../../../src/mpm/record/xml.js';
import { readDynamicsInstructions } from '../../../src/mpm/render/dynamics.js';
import { StyleDefinitions } from '../../../src/mpm/render/scope.js';
import {
  DYNAMICS_MAP,
  DYNAMICS_STYLE,
  IMPRECISION_MAP_TIMING,
  MPM_NAMESPACE,
  TEMPO_MAP,
  TEMPO_STYLE,
} from '../../../src/mpm/names.js';
import { elementAt } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';

/** Wrap a body in an `<mpm>` root carrying the MPM default namespace. */
function mpmDocument(body: string): string {
  return `<mpm xmlns="${MPM_NAMESPACE}">${body}</mpm>`;
}

/** Wrap a body in a single named `<performance>` inside an `<mpm>` root. */
function performanceDocument(body: string, name = 'P'): string {
  return mpmDocument(`<performance name="${name}">${body}</performance>`);
}

/** A `<global>` environment from its header and dated bodies. */
function globalEnvironment(header: string, dated: string): string {
  return `<global><header>${header}</header><dated>${dated}</dated></global>`;
}

/** A `<part>` environment from its header and dated bodies. */
function partEnvironment(header: string, dated: string, name = 'A', number = 1): string {
  return (
    `<part name="${name}" number="${number}" midi.channel="0" midi.port="0">` +
    `<header>${header}</header><dated>${dated}</dated></part>`
  );
}

/** The performances of `text`, read. */
function performancesIn(text: string): readonly PerformanceView[] {
  return performancesOf(okValue(readMpm(text)).record);
}

/** The sole performance of `text`. */
function soleOf(text: string): PerformanceView {
  return elementAt(performancesIn(text), 0, 'the document’s performances');
}

/** Part `index` of `performance`. */
function partAt(performance: PerformanceView, index: number): EnvironmentView {
  return elementAt(performance.parts, index, 'the performance’s parts');
}

/** The map `name` of `environment`, checked. */
function mapOf(environment: EnvironmentView, name: string): MapRecord {
  const map = environment.maps.get(name);
  if (map === undefined) throw new Error(`no ${name}`);
  return map;
}

/** The `@xml:id` of an entry's instruction, `?` where it carries none. */
const idOf = (entry: OrderedEntry): string => attributeText(entry.instruction, 'xml:id') ?? '?';

/** A global `<tempoMap>` holding `children`, as a document. */
function tempoMapDocument(children: string): string {
  return performanceDocument(globalEnvironment('', `<tempoMap>${children}</tempoMap>`));
}

/** The ordered entries of the global tempo map of `children`. */
function entriesOf(children: string): readonly OrderedEntry[] {
  return orderedEntriesOf(mapOf(soleOf(tempoMapDocument(children)).global, TEMPO_MAP));
}

/** A tempo after every other. */
const LATER_TEMPO = '<tempo xml:id="z" date="1000000"/>';

/** The ids of the ordered entries of the global tempo map of `children`. */
function viewIds(children: string): string[] {
  return entriesOf(children).map(idOf);
}

/**
 * The volumes the dynamics pass renders for the `<dynamicsMap>` of `environment`, by indexed
 * entry: null for an entry that is no `<dynamics>`.
 */
function renderedVolumes(
  environment: EnvironmentView,
  global: EnvironmentView,
): readonly (number | null)[] {
  const map = mapOf(environment, DYNAMICS_MAP);
  const scope = { environment, global, definitions: new StyleDefinitions() };
  return readDynamicsInstructions(map, scope).dynamics.map(({ value }) => value?.volume ?? null);
}

const FULL = performanceDocument(
  globalEnvironment(
    '<tempoStyles><styleDef name="S"/></tempoStyles><dynamicsStyles><styleDef name="S"/></dynamicsStyles>',
    '<tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
      '<imprecisionMap.timing><distribution.uniform date="0"/></imprecisionMap.timing>',
  ) +
    partEnvironment('<dynamicsStyles><styleDef name="P"/></dynamicsStyles>', '<dynamicsMap/>') +
    partEnvironment('', '<articulationMap/>', 'B', 2),
);

describe('performancesOf', () => {
  it('reads performances in document order with their names', () => {
    const text = mpmDocument('<performance name="one"/><performance name="two"/>');
    expect(performancesIn(text).map((p) => [p.index, p.name])).toEqual([
      [0, 'one'],
      [1, 'two'],
    ]);
  });

  it('gives an unnamed performance the empty name rather than null', () => {
    expect(soleOf(mpmDocument('<performance/>')).name).toBe('');
  });

  it('finds no performances in a document that has none', () => {
    expect(performancesIn(mpmDocument('<metadata/>'))).toEqual([]);
  });

  it('scopes and indexes the environments', () => {
    expect(environmentsOf(soleOf(FULL)).map((e) => [e.scope, e.partIndex])).toEqual([
      ['global', null],
      ['part', 0],
      ['part', 1],
    ]);
  });

  it('indexes maps by element local name, imprecision domains included', () => {
    const performance = soleOf(FULL);
    expect([...performance.global.maps.keys()]).toEqual([TEMPO_MAP, IMPRECISION_MAP_TIMING]);
    expect(mapOf(performance.global, TEMPO_MAP).localName).toBe('tempoMap');
  });

  it('gives each part only the maps physically present in it', () => {
    const performance = soleOf(FULL);
    expect([...partAt(performance, 0).maps.keys()]).toEqual(['dynamicsMap']);
    expect([...partAt(performance, 1).maps.keys()]).toEqual(['articulationMap']);
  });

  it('keeps the LAST of two maps of the same type, and writes both back', () => {
    // Dated.addMap removes the earlier map's element from the document; the view keeps the
    // renderer's choice without performing the deletion.
    const text = performanceDocument(
      globalEnvironment(
        '',
        '<tempoMap><tempo xml:id="first" date="0" bpm="1"/></tempoMap>' +
          '<tempoMap><tempo xml:id="second" date="0" bpm="2"/></tempoMap>',
      ),
    );
    const { record, layout } = okValue(readMpm(text));
    const map = mapOf(elementAt(performancesOf(record), 0, 'the performances').global, TEMPO_MAP);
    expect(orderedEntriesOf(map).map(idOf)).toEqual(['second']);
    expect(writeMpm(record, layout)).toContain('xml:id="first"');
  });

  describe('a map nested in another', () => {
    const NESTED = performanceDocument(
      globalEnvironment(
        '',
        '<tempoMap><tempo xml:id="outer" date="0" bpm="60" beatLength="0.25"/>' +
          '<dynamicsMap><dynamics xml:id="d" date="0" volume="30"/></dynamicsMap>' +
          '<tempo xml:id="later" date="720" bpm="90" beatLength="0.25">' +
          '<tempoMap><tempo xml:id="inner" date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
          '</tempo></tempoMap>',
      ),
    );

    // meico's `Dated` indexes every map element below `<dated>`, at any depth, by local name,
    // a later one replacing an earlier: the inner `<tempoMap>` follows the outer in document
    // order and is the global tempo map.
    it('is a map of its own, wherever it sits, the last of a local name kept, as `Dated` reads it', () => {
      const { global } = soleOf(NESTED);
      const view = Object.fromEntries(
        [...global.maps].map(([name, map]) => [name, orderedEntriesOf(map).map(idOf)]),
      );
      expect(view).toEqual({ tempoMap: ['inner'], dynamicsMap: ['d'] });
    });

    it('is no entry of the outer map, and is written back where it was', () => {
      const { record, layout } = okValue(readMpm(NESTED));
      const outer = elementAt(
        record.performances[0]?.global?.dated?.maps ?? [],
        0,
        'the outer map',
      );
      expect(outer.entries.map((entry) => entry.kind)).toEqual(['tempo', 'tempo']);
      expect(outer.maps.map((map) => map.localName)).toEqual(['dynamicsMap', 'tempoMap']);
      const written = writeMpm(record, layout);
      expect(okValue(readMpm(written)).record).toEqual(record);
      expect(written).toContain(
        '<tempo date="720" bpm="90" beatLength="0.25" xml:id="later"><tempoMap>',
      );
    });
  });

  it('indexes a style collection nested in another as a collection of its own, as `Header` does', () => {
    const text = performanceDocument(
      globalEnvironment(
        '<tempoStyles><styleDef name="S"><dynamicsStyles><styleDef name="D"/></dynamicsStyles>' +
          '<tempoDef name="t" value="80"/></styleDef></tempoStyles>',
        '',
      ),
    );
    const { global } = soleOf(text);
    expect([...global.styleCollections.keys()]).toEqual([TEMPO_STYLE, DYNAMICS_STYLE]);
    expect(
      global.styleCollections.get(TEMPO_STYLE)?.styleDefs[0]?.defs.map((def) => def.kind),
    ).toEqual(['tempoDef']);
  });

  it('yields no maps when the environment has no <dated>', () => {
    expect(soleOf(performanceDocument('<global><header/></global>')).global.maps.size).toBe(0);
  });

  it('indexes style collections by kind', () => {
    const performance = soleOf(FULL);
    expect([...performance.global.styleCollections.keys()]).toEqual([TEMPO_STYLE, DYNAMICS_STYLE]);
    expect([...partAt(performance, 0).styleCollections.keys()]).toEqual([DYNAMICS_STYLE]);
    expect(partAt(performance, 1).styleCollections.size).toBe(0);
  });

  it('discovers a collection by name shape, not by an allow-list', () => {
    const text = performanceDocument(
      globalEnvironment('<vendorStyles><styleDef name="V"/></vendorStyles>', ''),
    );
    expect([...soleOf(text).global.styleCollections.keys()]).toEqual(['vendorStyles']);
  });

  it('yields no style collections when the environment has no <header>', () => {
    const text = performanceDocument('<global><dated/></global>');
    expect(soleOf(text).global.styleCollections.size).toBe(0);
  });

  it('yields an empty global environment for a performance without a <global>', () => {
    const text = performanceDocument(partEnvironment('', '<dynamicsMap/>'));
    const performance = soleOf(text);
    expect(performance.global.scope).toBe('global');
    expect(performance.global.maps.size).toBe(0);
    expect(performance.parts).toHaveLength(1);
  });
});

// meico drops the whole map for one such date (PARITY.md §1).
describe('an instruction with a broken date', () => {
  it.each(['later', '720x', '', '0x10', '7,5', '720d', 'NaN', 'Infinity'])(
    'is left out alone: %j',
    (date) => {
      expect(
        viewIds(`<tempo xml:id="a" date="0"/><tempo xml:id="x" date="${date}"/>${LATER_TEMPO}`),
      ).toEqual(['a', 'z']);
    },
  );

  it.each([' 720 ', '7.2e2', '720.0'])('is one only where the date is no number: %j', (date) => {
    expect(
      viewIds(`<tempo xml:id="a" date="0"/><tempo xml:id="x" date="${date}"/>${LATER_TEMPO}`),
    ).toEqual(['a', 'x', 'z']);
  });

  it('leaves the last map of a name in force, as a map without one is', () => {
    const global = soleOf(
      performanceDocument(
        globalEnvironment(
          '',
          '<tempoMap><tempo xml:id="first" date="0"/></tempoMap>' +
            '<tempoMap><tempo xml:id="second" date="later"/></tempoMap>',
        ),
      ),
    ).global;
    expect(global.maps.get(TEMPO_MAP)?.entries[0]?.id).toBe('second');
  });
});

describe('lackedBy', () => {
  /** What the one instruction of `map` lacks. */
  const lackOf = (map: string, instruction: string): string | null => {
    const { global } = soleOf(
      performanceDocument(globalEnvironment('', `<${map}>${instruction}</${map}>`)),
    );
    const found = global.maps.get(map)?.entries[0];
    if (found === undefined) throw new Error(`no ${map} with an entry`);
    return lackedBy(found);
  };

  it.each([
    ['tempoMap', '<tempo date="0" bpm="60" beatLength="0.25"/>'],
    ['dynamicsMap', '<dynamics date="0" volume="60"/>'],
    ['asynchronyMap', '<asynchrony date="0" milliseconds.offset="5"/>'],
    ['tempoMap', '<style date="0" name.ref="s"/>'],
  ])('is null where nothing is missing: %s %s', (map, instruction) => {
    expect(lackOf(map, instruction)).toBeNull();
  });

  // [knowledge] meico's own MEI import writes such tempos, and performs them (PARITY.md §1).
  it.each([
    ['tempoMap', '<tempo date="0" bpm="60"/>'],
    ['tempoMap', '<tempo date="0" beatLength="0.25"/>'],
    ['dynamicsMap', '<dynamics date="0"/>'],
    ['metricalAccentuationMap', '<accentuationPattern date="0" name.ref="p"/>'],
  ])('is null for an absent attribute the pass has an answer for: %s %s', (map, instruction) => {
    expect(lackOf(map, instruction)).toBeNull();
  });

  it.each([
    ['tempoMap', '<tempo bpm="60" beatLength="0.25"/>', 'date'],
    ['tempoMap', '<tempo date="x" bpm="60" beatLength="0.25"/>', 'date'],
    ['tempoMap', '<tempo date="0" bpm="60" beatLength="x"/>', 'beatLength'],
    ['tempoMap', '<style date="0"/>', 'name.ref'],
    ['metricalAccentuationMap', '<accentuationPattern date="0" name.ref="p" scale="x"/>', 'scale'],
    ['asynchronyMap', '<asynchrony date="0"/>', 'milliseconds.offset'],
    ['asynchronyMap', '<asynchrony date="0" milliseconds.offset="x"/>', 'milliseconds.offset'],
    ['imprecisionMap.timing', '<distribution.list date="0"/>', 'measurement'],
    [
      'imprecisionMap.timing',
      '<distribution.list date="0"><measurement value="x"/></distribution.list>',
      'measurement',
    ],
    [
      'imprecisionMap.timing',
      '<distribution.correlated.compensatingTriangle date="0" degreeOfCorrelation="0"/>',
      'degreeOfCorrelation',
    ],
  ])('names the attribute that keeps it out: %s %s', (map, instruction, lacked) => {
    expect(lackOf(map, instruction)).toBe(lacked);
  });
});

describe('renderedPerformancesOf', () => {
  const rendered = (attributes: string): number =>
    renderedPerformancesOf(okValue(readMpm(mpmDocument(`<performance ${attributes}/>`))).record)
      .length;

  it.each(['', '720', '720.0', 'abc', '', '0'])(
    'holds a named performance, whatever its pulsesPerQuarter: %j',
    (ppq) => {
      expect(rendered(`name="P" pulsesPerQuarter="${ppq}"`)).toBe(1);
      expect(rendered('name="P"')).toBe(1);
    },
  );

  it('leaves out one without a name', () => {
    expect(rendered('')).toBe(0);
    expect(rendered('name=""')).toBe(0);
  });
});

describe('orderedEntriesOf', () => {
  it('sorts out-of-order children by @date', () => {
    expect(
      viewIds(
        '<tempo xml:id="c" date="2"/><tempo xml:id="a" date="0"/><tempo xml:id="b" date="1"/>',
      ),
    ).toEqual(['a', 'b', 'c']);
  });

  it('keeps document order among equal dates', () => {
    expect(
      viewIds(
        '<tempo xml:id="a" date="0"/><tempo xml:id="b" date="0"/><tempo xml:id="c" date="0"/>',
      ),
    ).toEqual(['a', 'b', 'c']);
  });

  it('interleaves an equal-dated late arrival after its equals, not before them', () => {
    expect(
      viewIds(
        '<tempo xml:id="a" date="0"/><tempo xml:id="z" date="9"/><tempo xml:id="b" date="0"/>',
      ),
    ).toEqual(['a', 'b', 'z']);
  });

  it('excludes children without @date', () => {
    expect(
      viewIds('<tempo xml:id="a" date="1"/><tempo xml:id="nodate"/><tempo xml:id="b" date="0"/>'),
    ).toEqual(['b', 'a']);
  });

  it('excludes a <style> without @name.ref', () => {
    expect(viewIds('<style xml:id="s" date="0"/><tempo xml:id="a" date="0"/>')).toEqual(['a']);
  });

  it('carries the document-order position, not the view position', () => {
    expect(
      entriesOf('<tempo xml:id="c" date="2"/><tempo xml:id="a" date="0"/>').map(
        (e) => e.documentIndex,
      ),
    ).toEqual([1, 0]);
  });

  // The orders meico's `GenericMap.parseData` gives these maps.
  it.each([
    ['already ordered', '<tempo xml:id="a" date="0"/><tempo xml:id="b" date="1"/>', ['a', 'b']],
    ['reversed', '<tempo xml:id="b" date="1"/><tempo xml:id="a" date="0"/>', ['a', 'b']],
    [
      'ties, a style and a dateless child',
      '<tempo xml:id="c" date="2"/><tempo xml:id="a" date="0"/><style xml:id="s" date="0" name.ref="S"/>' +
        '<tempo xml:id="nodate"/><tempo xml:id="b" date="0"/><tempo xml:id="d" date="3"/>',
      ['a', 's', 'b', 'c', 'd'],
    ],
    ['a style without name.ref', '<style xml:id="s" date="0"/><tempo xml:id="a" date="0"/>', ['a']],
  ])('orders as GenericMap.parseData does: %s', (_label, children, ids) => {
    expect(viewIds(children)).toEqual(ids);
  });
});

describe('styleSwitchAt / styleNameAt', () => {
  const EQUAL_DATES =
    '<tempo xml:id="before" date="0.0" bpm="f"/><style xml:id="s" date="0.0" name.ref="MEI export"/>' +
    '<tempo xml:id="after" date="0.0" bpm="f"/>';

  it('gives an instruction BEFORE the switch no style, even at the same date', () => {
    // `findStyleSwitchAt` is positional scope, not date-based. getStyleAt would hand this
    // instruction the switch and resolve a different number.
    const entries = entriesOf(EQUAL_DATES);
    expect(entries.map(idOf)).toEqual(['before', 's', 'after']);
    expect(styleSwitchAt(entries, 0)).toBeNull();
    expect(styleNameAt(entries, 0)).toBeNull();
  });

  it('gives an instruction AFTER the switch that style', () => {
    expect(styleNameAt(entriesOf(EQUAL_DATES), 2)).toBe('MEI export');
  });

  it('puts a switch in scope at its own position — the scan starts AT the index', () => {
    expect(styleNameAt(entriesOf(EQUAL_DATES), 1)).toBe('MEI export');
  });

  it('takes the nearest preceding switch when several precede', () => {
    const entries = entriesOf(
      '<style date="0" name.ref="first"/><style date="1" name.ref="second"/>' +
        '<tempo xml:id="a" date="2" bpm="120"/>',
    );
    expect(styleNameAt(entries, 2)).toBe('second');
  });

  it('distinguishes "no switch yet" from "a switch to nothing"', () => {
    const entries = entriesOf(
      '<style date="0" name.ref=""/><tempo xml:id="a" date="1" bpm="120"/>',
    );
    expect(styleNameAt(entries, 1)).toBe('');
  });
});

describe('styleNamesOf', () => {
  // `styleNamesOf` is `styleNameAt` for every position in one forward pass, a `scanl`; the
  // `+ 1` inside is where an off-by-one would live, since `scanl` is seed-first. These cases
  // catch a slip in either direction: `before` must not see the switch that shares its date,
  // `s` and `after` must.
  it.each([
    [
      'no styles at all',
      '<tempo xml:id="a" date="0" bpm="120"/><tempo xml:id="b" date="1" bpm="130"/>',
    ],
    [
      'a switch between two instructions',
      '<tempo xml:id="a" date="0" bpm="120"/><style date="1" name.ref="s1"/><tempo xml:id="b" date="2" bpm="130"/>',
    ],
    [
      'co-dated switch — positional scope',
      '<tempo xml:id="before" date="0.0" bpm="f"/><style xml:id="s" date="0.0" name.ref="MEI export"/>' +
        '<tempo xml:id="after" date="0.0" bpm="f"/>',
    ],
    [
      'several switches, nearest preceding wins',
      '<style date="0" name.ref="first"/><style date="1" name.ref="second"/>' +
        '<tempo xml:id="a" date="2" bpm="120"/>',
    ],
    [
      'a switch to nothing, which is not "no switch yet"',
      '<style date="0" name.ref=""/><tempo xml:id="a" date="1" bpm="120"/>',
    ],
    ['a map with a single instruction', '<tempo xml:id="a" date="0" bpm="120"/>'],
  ])('agrees with styleNameAt at every index: %s', (_label, children) => {
    const entries = entriesOf(children);
    expect(entries.length).toBeGreaterThan(0);
    expect(styleNamesOf(entries)).toEqual(
      entries.map((_entry, index) => styleNameAt(entries, index)),
    );
  });

  it('answers an empty view with an empty list', () => {
    expect(styleNamesOf(entriesOf(''))).toEqual([]);
  });

  it('keeps "no switch yet" as null rather than collapsing it to the empty string', () => {
    const entries = entriesOf(
      '<tempo xml:id="a" date="0" bpm="120"/><style date="1" name.ref=""/>',
    );
    expect(styleNamesOf(entries)).toEqual([null, '']);
  });
});

/** Resolve every `<dynamics>` of a map the way the engine's walker does. */
function resolveMap(
  environment: EnvironmentView,
  globalEnvironment: EnvironmentView,
): LevelReading[] {
  const entries = orderedEntriesOf(mapOf(environment, DYNAMICS_MAP));
  return entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.instruction.kind !== 'style')
    .map(({ entry, index }) => {
      const level = attributeText(entry.instruction, 'volume');
      if (level === null) throw new Error('a <dynamics> without @volume');
      return resolveLevel(
        level,
        'dynamics',
        styleNameAt(entries, index),
        environment,
        globalEnvironment,
      );
    });
}

/** Reading `index` of a resolved map, checked. */
function readingAt(readings: readonly LevelReading[], index: number): LevelReading {
  return elementAt(readings, index, 'the readings this map resolved to');
}

const MEI_STYLES =
  '<dynamicsStyles><styleDef name="MEI export">' +
  '<dynamicsDef name="f" value="97"/><dynamicsDef name="p" value="48"/>' +
  '</styleDef></dynamicsStyles>';

describe('positional style scope decides which levels resolve', () => {
  const EQUAL_DATES = performanceDocument(
    globalEnvironment(
      MEI_STYLES,
      '<dynamicsMap><dynamics date="0.0" volume="f"/><style date="0.0" name.ref="MEI export"/>' +
        '<dynamics date="1.0" volume="p"/></dynamicsMap>',
    ),
  );

  it('leaves the instruction before the equal-dated switch unresolvable', () => {
    const { global } = soleOf(EQUAL_DATES);
    const readings = resolveMap(global, global);
    expect(readingAt(readings, 0).kind).toBe('unresolvable');
    expect(readingAt(readings, 0).value).toBeNaN();
    expect(readingAt(readings, 1)).toMatchObject({ kind: 'def', value: 48 });
  });

  it('agrees with the renderer, which reads the same two levels as 100 and 48', () => {
    // 100.0 is `numericDynamicsValue`'s unresolvable fallback, not a reading of the document,
    // which is why the engine reports NaN there and skips the site instead of exaggerating a
    // level nobody wrote.
    const { global } = soleOf(EQUAL_DATES);
    const rendered = renderedVolumes(global, global);
    expect(rendered).toEqual([100, null, 48]);

    const readings = resolveMap(global, global);
    expect(readingAt(readings, 0).kind).toBe('unresolvable');
    expect(readingAt(readings, 1).value).toBe(rendered[2]);
  });
});

describe('whole-styleDef shadowing, part over global', () => {
  const SHADOWED = performanceDocument(
    globalEnvironment(
      '<dynamicsStyles><styleDef name="S">' +
        '<dynamicsDef name="f" value="97"/><dynamicsDef name="p" value="48"/>' +
        '</styleDef></dynamicsStyles>',
      '',
    ) +
      partEnvironment(
        '<dynamicsStyles><styleDef name="S"><dynamicsDef name="p" value="10"/></styleDef></dynamicsStyles>',
        '<dynamicsMap><style date="0.0" name.ref="S"/><dynamics date="0.0" volume="p"/>' +
          '<dynamics date="1.0" volume="f"/></dynamicsMap>',
      ),
  );

  it('takes the part styleDef whole — a def missing from it does NOT fall back per-def', () => {
    const performance = soleOf(SHADOWED);
    const readings = resolveMap(partAt(performance, 0), performance.global);
    expect(readingAt(readings, 0)).toMatchObject({ kind: 'def', value: 10 });
    // The global "S" HAS an f=97; whole-styleDef shadowing means it is unreachable here.
    expect(readingAt(readings, 1).kind).toBe('unresolvable');
  });

  it('agrees with the renderer on both levels', () => {
    const performance = soleOf(SHADOWED);
    // Index 0 is the <style> switch; the two instructions follow it.
    expect(renderedVolumes(partAt(performance, 0), performance.global)).toEqual([null, 10, 100]);
  });

  it('falls back to the global header when the part declares no styleDef of that name', () => {
    const text = performanceDocument(
      globalEnvironment(MEI_STYLES, '') +
        partEnvironment(
          '<dynamicsStyles><styleDef name="other"><dynamicsDef name="p" value="10"/></styleDef></dynamicsStyles>',
          '<dynamicsMap><style date="0.0" name.ref="MEI export"/><dynamics date="0.0" volume="p"/></dynamicsMap>',
        ),
    );
    const performance = soleOf(text);
    const p = readingAt(resolveMap(partAt(performance, 0), performance.global), 0);
    expect(p).toMatchObject({ kind: 'def', value: 48 });
    // The site reported is the GLOBAL one — its blast radius is the whole performance.
    expect(p.kind === 'def' && p.environment.scope).toBe('global');
  });

  it('reports a part-local def as a part site', () => {
    const performance = soleOf(SHADOWED);
    const p = readingAt(resolveMap(partAt(performance, 0), performance.global), 0);
    expect(p.kind === 'def' && p.environment.scope).toBe('part');
    expect(p.kind === 'def' && p.environment.partIndex).toBe(0);
  });

  it('resolves nothing for an absent or empty style name', () => {
    const { global } = soleOf(SHADOWED);
    expect(findStyleDef(DYNAMICS_STYLE, null, global, global)).toBeNull();
    expect(findStyleDef(DYNAMICS_STYLE, '', global, global)).toBeNull();
    expect(findStyleDef(DYNAMICS_STYLE, 'nonexistent', global, global)).toBeNull();
    expect(findStyleDef(TEMPO_STYLE, 'S', global, global)).toBeNull();
  });
});

describe('def lookup first, then the number the text is', () => {
  const NUMERIC_NAME = performanceDocument(
    globalEnvironment(
      '<tempoStyles><styleDef name="S"><tempoDef name="120" value="60"/></styleDef></tempoStyles>',
      '',
    ),
  );

  it('lets a def named "120" shadow the numeric reading of bpm="120"', () => {
    const { global } = soleOf(NUMERIC_NAME);
    expect(resolveLevel('120', 'tempo', 'S', global, global)).toMatchObject({
      kind: 'def',
      value: 60,
    });
  });

  it.each([' 90 ', '90.0', '9e1'])('reads bpm=%j as 90', (level) => {
    const { global } = soleOf(NUMERIC_NAME);
    expect(resolveLevel(level, 'tempo', 'S', global, global)).toEqual({
      kind: 'literal',
      value: 90,
    });
  });

  it.each(['+', '-', '?', '', 'sfz', '120bpm', '90d', '0x10', 'NaN'])(
    'reports %j as unresolvable rather than as the renderer 100.0',
    (placeholder) => {
      const { global } = soleOf(NUMERIC_NAME);
      const reading = resolveLevel(placeholder, 'tempo', 'S', global, global);
      expect(reading.kind).toBe('unresolvable');
      expect(reading.value).toBeNaN();
    },
  );

  it('agrees with the levels the dynamics pass renders everywhere except the fallback', () => {
    const levels = ['f', 'p', '64', '64.5', '120bpm', '?'];
    const text = performanceDocument(
      globalEnvironment(
        MEI_STYLES,
        `<dynamicsMap><style date="0.0" name.ref="MEI export"/>${levels
          .map((level, i) => `<dynamics date="${String(i + 1)}.0" volume="${level}"/>`)
          .join('')}</dynamicsMap>`,
      ),
    );
    const { global } = soleOf(text);
    const rendered = renderedVolumes(global, global).slice(1);
    expect(rendered).toEqual([97, 48, 64, 64.5, 100, 100]);
    expect(
      levels
        .slice(0, 4)
        .map((level) => resolveLevel(level, 'dynamics', 'MEI export', global, global).value),
    ).toEqual(rendered.slice(0, 4));
    // The one divergence, and it is deliberate: 100.0 is invented, NaN is reported.
    expect(resolveLevel('?', 'dynamics', 'MEI export', global, global).value).toBeNaN();
  });
});

describe('def validity', () => {
  function defsIn(defs: string): EnvironmentView {
    return soleOf(
      performanceDocument(
        globalEnvironment(
          `<dynamicsStyles><styleDef name="S">${defs}</styleDef></dynamicsStyles>`,
          '',
        ),
      ),
    ).global;
  }

  it('skips a def whose @value is no number, falling through to the level’s own text', () => {
    const global = defsIn('<dynamicsDef name="f" value="loud"/>');
    expect(resolveLevel('f', 'dynamics', 'S', global, global).kind).toBe('unresolvable');
    // Same def, a level string that IS numeric: the literal path still works.
    expect(resolveLevel('64', 'dynamics', 'S', global, global)).toEqual({
      kind: 'literal',
      value: 64,
    });
  });

  it('skips a def with no @value at all', () => {
    const global = defsIn('<dynamicsDef name="f"/>');
    expect(resolveLevel('f', 'dynamics', 'S', global, global).kind).toBe('unresolvable');
  });

  it('skips a def with no @name', () => {
    const global = defsIn('<dynamicsDef value="97"/>');
    expect(resolveLevel('', 'dynamics', 'S', global, global).kind).toBe('unresolvable');
  });

  it('keeps the LAST of duplicate names, as the name-keyed index does', () => {
    const global = defsIn('<dynamicsDef name="f" value="97"/><dynamicsDef name="f" value="110"/>');
    expect(resolveLevel('f', 'dynamics', 'S', global, global)).toMatchObject({ value: 110 });
  });

  it('does not let an INVALID duplicate displace the valid def before it', () => {
    // parseDefs `continue`s past a rejected def without assigning it (`GenericStyle.parseDefs`).
    const global = defsIn('<dynamicsDef name="f" value="97"/><dynamicsDef name="f" value="loud"/>');
    expect(resolveLevel('f', 'dynamics', 'S', global, global)).toMatchObject({ value: 97 });
  });

  it.each(['NaN', 'Infinity', '97.5f', '0x10'])('skips a def whose @value is %j', (value) => {
    const global = defsIn(`<dynamicsDef name="f" value="${value}"/>`);
    expect(resolveLevel('f', 'dynamics', 'S', global, global).kind).toBe('unresolvable');
  });
});

describe('defValueOf / readLevel without a style', () => {
  it('reads nothing when no style is in scope, whatever the string looks like', () => {
    expect(readLevel('f', null, 'dynamics').kind).toBe('unresolvable');
    expect(readLevel('64', null, 'dynamics')).toEqual({ kind: 'literal', value: 64 });
  });

  it('returns null for a def the class would have dropped', () => {
    const { global } = soleOf(
      performanceDocument(
        globalEnvironment(
          '<dynamicsStyles><styleDef name="S"><dynamicsDef name="f" value="loud"/></styleDef></dynamicsStyles>',
          '',
        ),
      ),
    );
    const collection = global.styleCollections.get(DYNAMICS_STYLE);
    if (collection === undefined) throw new Error('no <dynamicsStyles>');
    const styleDef = elementAt(collection.styleDefs, 0, 'the styleDefs');
    // Sound: a `<dynamicsDef>` under `<dynamicsStyles>` is read as a `DynamicsDefRecord`.
    const def = elementAt(styleDef.defs, 0, 'the defs') as DynamicsDefRecord;
    expect(def.kind).toBe('dynamicsDef');
    expect(defValueOf(def)).toBeNull();
  });
});
