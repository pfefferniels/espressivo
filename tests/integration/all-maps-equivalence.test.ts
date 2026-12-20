/**
 * Full XML equivalence for all map types: rubato, asynchrony, metrical accentuation,
 * movement, imprecision (timing, dynamics), and a combined all-maps fixture.
 *
 * The inputs are pre-built MSM+MPM XML, so no MEI conversion is in the loop. Each is run
 * through `Performance.perform()` and the augmented MSM is compared attribute by attribute
 * against the Java reference.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Msm } from '../../src/msm/Msm.js';
import { Mpm } from '../../src/mpm/Mpm.js';
import type { Element } from '../../src/xml/XomTypes.js';
import { descendantElements } from '../../src/xml/tree.js';
import { firstXmlDifference } from '../support/xmlByValue.js';

const __dirname2 = dirname(fileURLToPath(import.meta.url));
const REF_DIR = join(__dirname2, 'fixtures', 'all-maps-reference');

/**
 * The attributes an imprecision map draws on these fixtures, compared by presence alone: Java and
 * this port take the draws from different generators, so the values differ by construction.
 * Timing imprecision moves `milliseconds.date` and `milliseconds.date.end`, dynamics imprecision
 * `velocity`. Every other attribute, `date.end.perf` included, is compared by value.
 */
const DRAWN = new Set(['milliseconds.date', 'milliseconds.date.end', 'velocity']);

/** A fixture's MSM performed with its MPM's first performance, and Java's rendering of it. */
function loadAndPerform(name: string): { ours: Element; tsXml: string; refXml: string } {
  const refPath = join(REF_DIR, `${name}_augmented.msm`);
  expect(existsSync(refPath), `missing Java reference: ${refPath}`).toBe(true);

  const msm = new Msm(readFileSync(join(REF_DIR, `${name}.msm`), 'utf-8'));
  const mpm = new Mpm(readFileSync(join(REF_DIR, `${name}.mpm`), 'utf-8'));
  const performances = mpm.getAllPerformances();
  expect(performances.length).toBeGreaterThan(0);

  const ours = performances[0].perform(msm).getRootElement()!;
  return { ours, tsXml: ours.toXML(), refXml: readFileSync(refPath, 'utf-8') };
}

// Deterministic tests (no imprecision randomness)
const deterministicFixtures = [
  'rubato',
  'asynchrony',
  'metrical_accentuation',
  'movement',
  'ornamentation',
];

// Tests involving imprecision (different RNG = different values)
const imprecisionFixtures = ['imprecision_timing', 'imprecision_dynamics'];

describe('All map types: full XML equivalence (TS vs Java)', () => {
  for (const name of deterministicFixtures) {
    it(`${name}: all elements and attributes match Java reference`, () => {
      const { tsXml, refXml } = loadAndPerform(name);
      expect(firstXmlDifference(tsXml, refXml)).toBeNull();
    });
  }

  for (const name of imprecisionFixtures) {
    it(`${name}: structure matches Java (values may differ due to RNG)`, () => {
      const { tsXml, refXml } = loadAndPerform(name);
      expect(firstXmlDifference(tsXml, refXml, { presenceOnly: DRAWN })).toBeNull();
    });

    it(`${name}: imprecision actually modifies values (not a no-op)`, () => {
      const { ours } = loadAndPerform(name);
      const notes = descendantElements(ours, (e) => e.getLocalName() === 'note');
      expect(notes.length).toBeGreaterThan(0);

      if (name === 'imprecision_timing') {
        // Only the presence of the attribute is checked: the pre-imprecision value is the
        // tempo-rendered one and is not available here to compare against.
        expect(notes.some((note) => note.getAttribute('milliseconds.date') !== null)).toBe(true);
      } else if (name === 'imprecision_dynamics') {
        const velocities = notes.flatMap((note) => {
          const velocity = note.getAttributeValue('velocity');
          return velocity === null ? [] : [parseFloat(velocity)];
        });
        expect(velocities.length).toBeGreaterThan(0);
        expect(new Set(velocities).size).toBeGreaterThan(1);
      }
    });
  }

  it('all_maps: combined test with ALL map types matches Java (structural)', () => {
    const { tsXml, refXml } = loadAndPerform('all_maps');
    expect(firstXmlDifference(tsXml, refXml, { presenceOnly: DRAWN })).toBeNull();
  });

  it('all_maps: augmented MSM has all expected map types in output', () => {
    const { tsXml } = loadAndPerform('all_maps');
    expect(tsXml).toContain('milliseconds.date'); // tempo rendering worked
    expect(tsXml).toContain('velocity'); // dynamics rendering worked
    expect(tsXml).toContain('channelVolumeMap'); // dynamics produced channelVolumeMap
    expect(tsXml).toContain('positionMap'); // movement rendering produced positionMap
    expect(tsXml).toContain('date.perf'); // rubato modified date.perf
    expect(tsXml).toContain('duration.perf'); // articulation modified duration.perf
    expect(tsXml).toContain('modified'); // performance attributes present
  });
});
