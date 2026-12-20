/**
 * Full XML equivalence: the complete augmented MSM output — all elements, all attributes,
 * all maps — compared against the Java reference.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Msm } from '../../src/msm/Msm.js';
import { Mpm } from '../../src/mpm/Mpm.js';
import type { Element } from '../../src/xml/XomTypes.js';
import { descendantElements } from '../../src/xml/tree.js';
import { canonicalMeicoUuids, firstXmlDifference } from '../support/xmlByValue.js';

const __dirname2 = dirname(fileURLToPath(import.meta.url));
const MEI_DIR = join(__dirname2, 'fixtures', 'mei');
const PERF_REF_DIR = join(__dirname2, 'fixtures', 'performance-reference');
const REF_DIR = join(__dirname2, 'fixtures', 'reference');

/** The augmented MSM `perform` makes of a fixture's MSM and MPM, and Java's, as text. */
function performed(fixture: string): { ours: string; theirs: string } {
  const msm = new Msm(readFileSync(join(REF_DIR, `${fixture}.msm`), 'utf-8'));
  const mpm = new Mpm(readFileSync(join(REF_DIR, `${fixture}.mpm`), 'utf-8'));
  const augmented = mpm.getAllPerformances()[0].perform(msm);
  return {
    ours: augmented.getRootElement()!.toXML(),
    theirs: readFileSync(join(PERF_REF_DIR, `${fixture}_augmented.msm`), 'utf-8'),
  };
}

/** Every element of `root`'s subtree named `name`, in document order. */
function elementsNamed(root: Element, name: string): Element[] {
  return descendantElements(root, (e) => e.getLocalName() === name);
}

// Every fixture must have a Java reference: a missing one is a failure, not a skip.
const fixtures = readdirSync(MEI_DIR)
  .filter((f) => f.endsWith('.mei'))
  .map((f) => f.replace(/\.mei$/, ''))
  .sort();

describe('Full XML equivalence: augmented MSM (TS vs Java)', () => {
  for (const fixture of fixtures) {
    it(`${fixture}: ALL elements and ALL attributes match Java reference`, () => {
      const refPath = join(PERF_REF_DIR, `${fixture}_augmented.msm`);
      expect(
        existsSync(refPath),
        `missing Java reference ${fixture}_augmented.msm — regenerate with GeneratePerformanceReference`,
      ).toBe(true);

      // Generated UUIDs are canonicalised by first occurrence, so the references between them
      // stay checkable; nothing else is forgiven beyond what XML by value forgives.
      const { ours, theirs } = performed(fixture);
      expect(firstXmlDifference(canonicalMeicoUuids(ours), canonicalMeicoUuids(theirs))).toBeNull();
    });
  }
});

describe('Attribute-level coverage audit', () => {
  /** The rendered MSM of `fixture`, as the port's own tree. */
  const augmentedRoot = (fixture: string): Element => {
    const msm = new Msm(readFileSync(join(REF_DIR, `${fixture}.msm`), 'utf-8'));
    const mpm = new Mpm(readFileSync(join(REF_DIR, `${fixture}.mpm`), 'utf-8'));
    return mpm.getAllPerformances()[0].perform(msm).getRootElement()!;
  };
  const has = (element: Element, name: string): boolean => element.getAttribute(name) !== null;

  it('should verify all performance-specific attributes are present on notes', () => {
    const expectedNoteAttrs = [
      'date',
      'midi.pitch',
      'duration',
      'date.perf',
      'duration.perf',
      'date.end.perf',
      'milliseconds.date',
      'milliseconds.date.end',
      'velocity',
      'modified',
    ];

    for (const fixture of fixtures) {
      const notes = elementsNamed(augmentedRoot(fixture), 'note');
      expect(notes.length).toBeGreaterThan(0);

      for (const note of notes)
        for (const expected of expectedNoteAttrs)
          expect(has(note, expected), `${fixture}: "${expected}" missing on ${note.toXML()}`).toBe(
            true,
          );
    }
  });

  it('should verify channelVolumeMap is present when dynamics are rendered', () => {
    for (const fixture of ['dynamics', 'comprehensive']) {
      const refXml = readFileSync(join(PERF_REF_DIR, `${fixture}_augmented.msm`), 'utf-8');
      if (!refXml.includes('channelVolumeMap')) continue;
      expect(elementsNamed(augmentedRoot(fixture), 'channelVolumeMap').length).toBeGreaterThan(0);
    }
  });

  it('should verify global sectionMap gets performance timing attributes', () => {
    for (const fixture of fixtures) {
      for (const section of elementsNamed(augmentedRoot(fixture), 'section'))
        for (const expected of ['date.perf', 'milliseconds.date', 'modified'])
          expect(has(section, expected), `${fixture}: section missing ${expected}`).toBe(true);
    }
  });
});
