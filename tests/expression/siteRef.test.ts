import { describe, it, expect } from 'vitest';
import {
  defContainerLabel,
  defSiteRef,
  documentSites,
  instructionSiteRef,
  siteRefOf,
  type DocumentSites,
  type SiteRef,
} from '../../src/expression/siteRef.js';
import { attributeText } from '../../src/mpm/record/schema.js';
import {
  orderedEntriesOf,
  performancesOf,
  resolveLevel,
  styleNameAt,
  type EnvironmentView,
  type PerformanceView,
} from '../../src/mpm/record/view.js';
import { documentElements } from '../../src/mpm/record/xml.js';
import { DYNAMICS_MAP, DYNAMICS_STYLE, MPM_NAMESPACE } from '../../src/mpm/names.js';
import { elementAt } from '../../src/prelude/index.js';
import { readDocument } from './applierFixtures.js';

/** A one-performance document from its environments. */
function performanceDocument(body: string): string {
  return `<mpm xmlns="${MPM_NAMESPACE}"><performance name="P">${body}</performance></mpm>`;
}

/** A `<global>` environment from its header and dated bodies. */
function globalEnvironment(header: string, dated: string): string {
  return `<global><header>${header}</header><dated>${dated}</dated></global>`;
}

/** A `<part>` environment from its dated body. */
function partEnvironment(dated: string, name: string, number: number): string {
  return (
    `<part name="${name}" number="${number}" midi.channel="0" midi.port="0">` +
    `<header/><dated>${dated}</dated></part>`
  );
}

const STYLES =
  '<dynamicsStyles><styleDef name="MEI export">' +
  '<dynamicsDef name="p" value="48"/><dynamicsDef name="f" value="97"/>' +
  '</styleDef></dynamicsStyles>';

/** An out-of-order map, so document order and view order are provably different. */
const DOCUMENT = performanceDocument(
  globalEnvironment(
    STYLES,
    '<dynamicsMap>' +
      '<dynamics xml:id="late" date="2.0" volume="97"/>' +
      '<style date="0.0" name.ref="MEI export"/>' +
      '<dynamics date="1.0" volume="p"/>' +
      '</dynamicsMap>',
  ),
);

/** `text` read: its sole performance and where each of its elements sits. */
function read(text: string): { performance: PerformanceView; sites: DocumentSites } {
  const { record, layout } = readDocument(text);
  return {
    performance: elementAt(performancesOf(record), 0, 'the performances'),
    sites: documentSites(documentElements(record, layout)),
  };
}

/** The map named `name` of `environment`, checked. */
function mapOf(environment: EnvironmentView, name: string) {
  const map = environment.maps.get(name);
  if (map === undefined) throw new Error(`no ${name}`);
  return map;
}

/** Every `<dynamics>` of the global dynamicsMap, as (entry, view index) pairs. */
function instructions(text: string) {
  const { performance, sites } = read(text);
  const entries = orderedEntriesOf(mapOf(performance.global, DYNAMICS_MAP));
  return {
    performance,
    sites,
    entries,
    dynamics: entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry.instruction.kind === 'dynamics'),
  };
}

/** The `<dynamics>` at `index` of a read, checked. */
const dynamicAt = <T extends NonNullable<unknown>>(dynamics: readonly T[], index: number): T =>
  elementAt(dynamics, index, 'the map’s <dynamics> instructions');

describe('siteRef', () => {
  describe('instructionSiteRef', () => {
    it('locates a site by DOCUMENT order, not by the date-stable view order', () => {
      const { performance, sites, dynamics } = instructions(DOCUMENT);
      // View order is style(0.0), dynamics(1.0), dynamics(2.0); document order puts the
      // 2.0 instruction first. The locator has to name the file, not the reading.
      expect(dynamics.map(({ index }) => index)).toEqual([1, 2]);
      expect(
        dynamics.map(
          ({ entry }) =>
            instructionSiteRef(sites, performance.global, DYNAMICS_MAP, entry, 'volume').index,
        ),
      ).toEqual([2, 0]);
    });

    it('fills every field', () => {
      const { performance, sites, dynamics } = instructions(DOCUMENT);
      const site = instructionSiteRef(
        sites,
        performance.global,
        DYNAMICS_MAP,
        dynamicAt(dynamics, 1).entry,
        'volume',
      );
      expect(site).toEqual<SiteRef>({
        scope: 'global',
        partIndex: null,
        container: 'dynamicsMap',
        date: 2,
        index: 0,
        attribute: 'volume',
        xmlId: 'late',
      });
    });

    it('reports a null xmlId when the element carries none', () => {
      const { performance, sites, dynamics } = instructions(DOCUMENT);
      expect(
        instructionSiteRef(
          sites,
          performance.global,
          DYNAMICS_MAP,
          dynamicAt(dynamics, 0).entry,
          'volume',
        ).xmlId,
      ).toBeNull();
    });

    it('reads a bare @id where the element carries no @xml:id', () => {
      const text = performanceDocument(
        globalEnvironment(
          '',
          '<dynamicsMap><dynamics id="bare" date="0" volume="97"/></dynamicsMap>',
        ),
      );
      const { performance, sites, dynamics } = instructions(text);
      expect(
        instructionSiteRef(
          sites,
          performance.global,
          DYNAMICS_MAP,
          dynamicAt(dynamics, 0).entry,
          'volume',
        ).xmlId,
      ).toBe('bare');
    });

    it('reports a non-finite @date as null, never as NaN', () => {
      // RULE N4: every numeric field of a report is finite or null.
      const text = performanceDocument(
        globalEnvironment('', '<dynamicsMap><dynamics date="later" volume="97"/></dynamicsMap>'),
      );
      const { performance, sites, dynamics } = instructions(text);
      expect(
        instructionSiteRef(
          sites,
          performance.global,
          DYNAMICS_MAP,
          dynamicAt(dynamics, 0).entry,
          'volume',
        ).date,
      ).toBeNull();
    });

    it('carries the part scope and index for a part site', () => {
      const text = performanceDocument(
        globalEnvironment(STYLES, '') +
          partEnvironment('<dynamicsMap><dynamics date="0.0" volume="97"/></dynamicsMap>', 'A', 1) +
          partEnvironment('<dynamicsMap><dynamics date="0.0" volume="48"/></dynamicsMap>', 'B', 2),
      );
      const { performance, sites } = read(text);
      const part = elementAt(performance.parts, 1, 'the parts');
      const entry = elementAt(orderedEntriesOf(mapOf(part, DYNAMICS_MAP)), 0, 'the entries');
      expect(instructionSiteRef(sites, part, DYNAMICS_MAP, entry, 'volume')).toMatchObject({
        scope: 'part',
        partIndex: 1,
      });
    });

    it('is stable across two independent reads of the same text', () => {
      const first = instructions(DOCUMENT);
      const second = instructions(DOCUMENT);
      expect(
        first.dynamics.map(({ entry }) =>
          instructionSiteRef(first.sites, first.performance.global, DYNAMICS_MAP, entry, 'volume'),
        ),
      ).toEqual(
        second.dynamics.map(({ entry }) =>
          instructionSiteRef(
            second.sites,
            second.performance.global,
            DYNAMICS_MAP,
            entry,
            'volume',
          ),
        ),
      );
    });

    it('is plain data — no record node reaches the report', () => {
      const { performance, sites, dynamics } = instructions(DOCUMENT);
      const site = instructionSiteRef(
        sites,
        performance.global,
        DYNAMICS_MAP,
        dynamicAt(dynamics, 0).entry,
        'volume',
      );
      expect(structuredClone(site)).toEqual(site);
    });
  });

  describe('defSiteRef', () => {
    it('labels the container as collection/styleDef and indexes among the defs', () => {
      const { performance, sites, entries, dynamics } = instructions(DOCUMENT);
      const { entry, index } = dynamicAt(dynamics, 0);
      const level = attributeText(entry.instruction, 'volume');
      if (level === null) throw new Error('the instruction carries no @volume');
      const reading = resolveLevel(
        level,
        'dynamics',
        styleNameAt(entries, index),
        performance.global,
        performance.global,
      );
      expect(reading.kind).toBe('def');
      if (reading.kind !== 'def') return;

      expect(
        defSiteRef(
          sites,
          reading.environment,
          DYNAMICS_STYLE,
          reading.styleDef,
          reading.def,
          'value',
        ),
      ).toEqual<SiteRef>({
        scope: 'global',
        partIndex: null,
        container: 'dynamicsStyles/MEI export',
        date: null,
        index: 0,
        attribute: 'value',
        xmlId: null,
      });
    });

    it('builds the label from the parts', () => {
      expect(defContainerLabel(DYNAMICS_STYLE, 'MEI export')).toBe('dynamicsStyles/MEI export');
    });
  });

  describe('siteRefOf', () => {
    it('locates an arbitrary child of a container the caller holds', () => {
      const text = performanceDocument(
        globalEnvironment(
          '',
          '<imprecisionMap.timing><distribution.uniform xml:id="d1" date="0.0" limit.lower="-1" limit.upper="1"/></imprecisionMap.timing>',
        ),
      );
      const { performance, sites } = read(text);
      const map = mapOf(performance.global, 'imprecisionMap.timing');
      const distribution = elementAt(map.entries, 0, 'the map’s entries');
      expect(
        siteRefOf(
          sites,
          performance.global,
          'imprecisionMap.timing',
          map,
          distribution,
          'limit.upper',
        ),
      ).toEqual<SiteRef>({
        scope: 'global',
        partIndex: null,
        container: 'imprecisionMap.timing',
        date: 0,
        index: 0,
        attribute: 'limit.upper',
        xmlId: 'd1',
      });
    });

    it('reports -1 rather than throwing when the node is not in the container', () => {
      const { performance, sites, dynamics } = instructions(DOCUMENT);
      const map = mapOf(performance.global, DYNAMICS_MAP);
      const instruction = dynamicAt(dynamics, 0).entry.instruction;
      expect(siteRefOf(sites, performance.global, 'dynamicsMap', map, map, 'volume').index).toBe(
        -1,
      );
      expect(
        siteRefOf(sites, performance.global, 'dynamicsMap', instruction, instruction, 'volume')
          .index,
      ).toBe(-1);
    });
  });
});
