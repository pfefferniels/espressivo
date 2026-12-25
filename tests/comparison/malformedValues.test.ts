/**
 * A number that is none reads the same to the renderer and to the comparison: as if the attribute
 * were absent, or, where the instruction cannot do without it, as if the instruction were.
 *
 * Each case performs a broken document beside the document it reads as, and compares the two: the
 * performances are equal, no value of either is NaN, and the distance is 0 with nothing at `⊥`.
 */
import { describe, it, expect } from 'vitest';
import { performMsm } from '../../src/api/pipeline.js';
import { compareMpm } from '../../src/api/index.js';
import type { ComparisonDimension } from '../../src/comparison/registry.js';

const NS = 'http://www.cemfi.de/mpm/ns/1.0';
const PPQ = 720;

/** Four notes, one per quarter — enough to see where a span's behaviour changes. */
const MSM = `<?xml version="1.0" encoding="UTF-8"?>
<msm xmlns="http://www.cemfi.de/msm/ns/1.0" title="t" pulsesPerQuarter="${PPQ}">
  <global><dated/></global>
  <part name="p" number="1" midi.channel="0" midi.port="0"><dated><score>
    <note xml:id="n1" date="0.0" midi.pitch="60.0" duration="720.0"/>
    <note xml:id="n2" date="720.0" midi.pitch="62.0" duration="720.0"/>
    <note xml:id="n3" date="1440.0" midi.pitch="64.0" duration="720.0"/>
    <note xml:id="n4" date="2160.0" midi.pitch="65.0" duration="720.0"/>
  </score></dated></part>
</msm>`;

const doc = (dated: string, header = ''): string =>
  `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="${String(PPQ)}">` +
  `<global><header>${header}</header><dated>${dated}</dated></global>` +
  '<part name="p" number="1" midi.channel="0" midi.port="0"><header/><dated/></part>' +
  '</performance></mpm>';

/** The performed text of the score under `dated`. */
const performed = (dated: string, header: string): string =>
  performMsm({ msm: MSM, mpm: doc(dated, header) }, { seed: 1 });

const STYLES =
  '<rubatoStyles><styleDef name="S">' +
  '<rubatoDef name="D" frameLength="1440.0" intensity="2.0" lateStart="0.1" earlyEnd="0.9"/>' +
  '</styleDef></rubatoStyles>' +
  '<metricalAccentuationStyles><styleDef name="S">' +
  '<accentuationPatternDef name="D" length="4.0">' +
  '<accentuation beat="1" value="20" transition.to="-5"/>' +
  '<accentuation beat="3" value="-10" transition.to="8"/>' +
  '</accentuationPatternDef></styleDef></metricalAccentuationStyles>' +
  '<articulationStyles><styleDef name="S"><articulationDef name="D" relativeDuration="0.5"/>' +
  '</styleDef></articulationStyles>' +
  '<ornamentationStyles><styleDef name="S"><ornamentDef name="D">' +
  '<dynamicsGradient transition.from="-20" transition.to="20"/></ornamentDef></styleDef>' +
  '</ornamentationStyles>';

const SWITCH = '<style date="0.0" name.ref="S"/>';

/** `<name attributes/>` between an instruction before it and one after it, in a map. */
const inMap =
  (map: string, before: string, after: string) =>
  (instruction: string): string =>
    `<${map}>${before}${instruction}${after}</${map}>`;

const TEMPO = inMap(
  'tempoMap',
  '<tempo date="0.0" bpm="60" beatLength="0.25"/>',
  '<tempo date="2160.0" bpm="80" beatLength="0.25"/>',
);
const DYNAMICS = inMap(
  'dynamicsMap',
  '<dynamics date="0.0" volume="40"/>',
  '<dynamics date="2160.0" volume="90"/>',
);
const RUBATO = inMap('rubatoMap', SWITCH, '<rubato date="2160.0" name.ref="D"/>');
const ASYNCHRONY = inMap(
  'asynchronyMap',
  '<asynchrony date="0.0" milliseconds.offset="10"/>',
  '<asynchrony date="2160.0" milliseconds.offset="-10"/>',
);
const ACCENTUATION = inMap(
  'metricalAccentuationMap',
  `${SWITCH}<accentuationPattern date="0.0" name.ref="D" scale="1" loop="true"/>`,
  '',
);
const ARTICULATION = inMap('articulationMap', SWITCH, '');
const ORNAMENTATION = inMap('ornamentationMap', SWITCH, '');
const IMPRECISION = inMap('imprecisionMap.timing', '', '');

/** A broken instruction, and the one it reads as; an empty text for none at all. */
type Case = readonly [
  dimension: ComparisonDimension,
  map: (instruction: string) => string,
  broken: string,
  reads: string,
];

const CASES: readonly Case[] = [
  // Left out whole: the instruction cannot do without the number.
  ['tempo', TEMPO, '<tempo date="x" bpm="99" beatLength="0.25"/>', ''],
  ['tempo', TEMPO, '<tempo date="720" bpm="99" beatLength="x"/>', ''],
  ['dynamics', DYNAMICS, '<dynamics date="720x" volume="99"/>', ''],
  ['rubato', RUBATO, '<rubato date="NaN" name.ref="D"/>', ''],
  ['asynchrony', ASYNCHRONY, '<asynchrony date="720" milliseconds.offset="x"/>', ''],
  ['accentuation', ACCENTUATION, '<accentuationPattern date="720" name.ref="D" scale="x"/>', ''],
  ['articulation', ARTICULATION, '<articulation date="" name.ref="D"/>', ''],
  ['ornamentation', ORNAMENTATION, '<ornament date="0x10" name.ref="D" scale="1"/>', ''],
  ['imprecisionTiming', IMPRECISION, '<distribution.list date="0"/>', ''],
  // Read without the attribute: a default, the definition's value or nothing takes its place.
  [
    'tempo',
    TEMPO,
    '<tempo date="720" bpm="99" beatLength="0.25" transition.to="50" meanTempoAt="x"/>',
    '<tempo date="720" bpm="99" beatLength="0.25" transition.to="50"/>',
  ],
  [
    'dynamics',
    DYNAMICS,
    '<dynamics date="720" volume="99" transition.to="50" curvature="x" protraction="NaN"/>',
    '<dynamics date="720" volume="99" transition.to="50"/>',
  ],
  [
    'rubato',
    RUBATO,
    '<rubato date="0" name.ref="D" intensity="x" loop="true"/>',
    '<rubato date="0" name.ref="D" loop="true"/>',
  ],
  [
    'rubato',
    RUBATO,
    '<rubato date="0" frameLength="1440" intensity="2" lateStart="x"/>',
    '<rubato date="0" frameLength="1440" intensity="2"/>',
  ],
  ['rubato', RUBATO, '<rubato date="0" frameLength="x" intensity="2"/>', '<rubato date="0"/>'],
  [
    'articulation',
    ARTICULATION,
    '<articulation date="720" name.ref="D" relativeVelocity="x"/>',
    '<articulation date="720" name.ref="D"/>',
  ],
  [
    'ornamentation',
    ORNAMENTATION,
    '<ornament date="720" name.ref="D" scale="x"/>',
    '<ornament date="720" name.ref="D"/>',
  ],
  [
    'imprecisionTiming',
    IMPRECISION,
    '<distribution.uniform date="0" limit.lower="x" limit.upper="30"/>',
    '<distribution.uniform date="0" limit.upper="30"/>',
  ],
];

describe('a number that is none', () => {
  it.each(CASES)(
    'reads alike to the renderer and to the comparison: %s, %3$s',
    (dimension, map, broken, reads) => {
      const text = performed(map(broken), STYLES);
      expect(text).toBe(performed(map(reads), STYLES));
      expect(text).not.toMatch(/"(?:NaN|-?Infinity)"/);

      const { report } = compareMpm({
        a: doc(map(broken), STYLES),
        b: doc(map(reads), STYLES),
        window: { start: 0, end: 4 },
      });
      expect(report.dimensions[dimension].distance).toBe(0);
      expect(report.dimensions[dimension].bottomLengthQuarters).toBe(0);
    },
  );

  // Non-vacuity: the instruction would be heard, had it no broken number.
  it.each([
    [TEMPO, '<tempo date="720" bpm="99" beatLength="0.25"/>'],
    [DYNAMICS, '<dynamics date="720" volume="99"/>'],
    [RUBATO, '<rubato date="0" name.ref="D"/>'],
    [ASYNCHRONY, '<asynchrony date="720" milliseconds.offset="30"/>'],
    [ACCENTUATION, '<accentuationPattern date="720" name.ref="D" scale="2"/>'],
    [ARTICULATION, '<articulation date="720" name.ref="D"/>'],
    [ORNAMENTATION, '<ornament date="720" name.ref="D" scale="1"/>'],
    [IMPRECISION, '<distribution.uniform date="0" limit.lower="-30" limit.upper="30"/>'],
  ])('is all that keeps the instruction from sounding: %2$s', (map, instruction) => {
    expect(performed(map(instruction), STYLES)).not.toBe(performed(map(''), STYLES));
  });
});

describe('a frame length of 0 or below', () => {
  it.each(['0', '-720'])('is no frame, so nothing is warped: %s', (length) => {
    const warp = `<rubato date="0" frameLength="${length}" intensity="2" loop="true"/>`;
    const text = performed(RUBATO(warp), STYLES);
    expect(text).toBe(performed(RUBATO('<rubato date="0"/>'), STYLES));
    expect(text).not.toContain('"NaN"');
  });
});
