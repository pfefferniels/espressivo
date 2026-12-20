import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Mei } from '../../src/mei/Mei.js';
import { convertMei } from '../../src/mei/Mei2MsmConverter.js';
import { writeMsm } from '../../src/msm/record/xml.js';
import { Msm } from '../../src/msm/Msm.js';
import { Mpm } from '../../src/mpm/Mpm.js';
import { firstXmlDifference } from '../support/xmlByValue.js';

/**
 * The `<pedal>` element, against Java — a path with no other fixture coverage.
 *
 * All 50 `pedalMap`s in the 82 MSM files under `tests/` are empty. Not one `<pedal>` element
 * exists elsewhere in the corpus, so `processPedal`, the two deferred-resolution lists it
 * feeds, and every render stage that touches a pedalMap are no-ops corpus-wide, and the byte
 * gate cannot protect a refactor in any of them. This suite is that gate.
 *
 * See `fixtures-pedal/PROVENANCE.md` for how the references were generated and why the fixture
 * covers the four MEI spellings it does. The short version: each takes a different route
 * through `processPedal` — a plain `@tstamp`, a `@startid`/`@endid` span resolved through the
 * `endids` deferred list, a `@tstamp2` span resolved through the `tstamp2s` deferred list, and
 * a `@staff`-scoped entry that must land in the part's map rather than the global one.
 *
 * Documents compare as XML by value (`tests/support/xmlByValue.ts`), as every equivalence suite
 * does: a number's spelling and the order of attributes are not compared, and nothing else is
 * forgiven.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures-pedal');
const read = (name: string): string => readFileSync(join(FIX, name), 'utf-8');

/** Every `<pedal …>` tag, in document order, as serialized; each is a whole empty element. */
const pedalTags = (xml: string): string[] => [...xml.matchAll(/<pedal [^>]*>/g)].map((m) => m[0]);

describe('<pedal> against the Java reference', () => {
  let msmXml: string;

  beforeAll(() => {
    const mei = Mei.fromXml(read('pedal.mei'));
    mei.setFile('pedal.mei');
    const msms = convertMei(mei).map(({ msm }) => writeMsm(msm.record, msm.layout));
    expect(msms.length).toBe(1);
    msmXml = msms[0]!;
  });

  it('converts MEI to MSM as Java does', () => {
    expect(firstXmlDifference(msmXml, read('pedal.msm'))).toBeNull();
  });

  it('produces five pedals, not an empty pedalMap', () => {
    // The assertion the rest of the file rests on: a fixture that silently produced no
    // `<pedal>` would pass every byte comparison above against a reference that also had
    // none, and prove nothing at all.
    const tags = pedalTags(msmXml);
    expect(tags).toHaveLength(5);
    expect(pedalTags(read('pedal.msm'))).toHaveLength(5);
  });

  it('resolves both span forms — @endid and @tstamp2 — to the same dates as Java', () => {
    const ours = pedalTags(msmXml);
    const theirs = pedalTags(read('pedal.msm'));
    expect(ours).toHaveLength(theirs.length);
    ours.forEach((tag, i) => {
      expect(firstXmlDifference(tag, theirs[i])).toBeNull();
    });

    // Named explicitly, because these two are the deferred-resolution lists and a refactor
    // that dropped either would still produce five pedals.
    const dateEnd = (id: string): number | null => {
      const value = /date\.end="([^"]*)"/.exec(
        ours.find((t) => t.includes(`xml:id="${id}"`)) ?? '',
      );
      return value === null ? null : Number(value[1]);
    };
    expect(dateEnd('ped3')).toBe(7200);
    expect(dateEnd('ped5')).toBe(10080);
  });

  it('puts the @staff-scoped pedal in the part, not in the global map', () => {
    // `processPedal` routes on `@part`, then `@staff`. Java's reference has four pedals under
    // <global> and one under <part>; a port that ignored the attribute would have five and
    // zero, and every date would still match.
    const globalPart = msmXml.slice(msmXml.indexOf('<global>'), msmXml.indexOf('<part '));
    const partPart = msmXml.slice(msmXml.indexOf('<part '));
    expect(pedalTags(globalPart)).toHaveLength(4);
    expect(pedalTags(partPart)).toHaveLength(1);
    expect(pedalTags(partPart)[0]).toContain('xml:id="ped4"');
  });

  it('renders the pedalMap through perform() as Java does', () => {
    const msm = new Msm(read('pedal.msm'));
    const mpm = new Mpm(read('pedal.mpm'));
    const performance = mpm.getAllPerformances()[0]!;
    const augmented = performance.perform(msm);

    expect(firstXmlDifference(augmented.toXML(), read('pedal_augmented.msm'))).toBeNull();
  });

  it('gives every pedal the performance attributes the render pass writes', () => {
    // No other fixture reaches the render stages that touch a pedalMap, so this states what
    // they must produce rather than trusting the byte comparison to notice.
    const msm = new Msm(read('pedal.msm'));
    const mpm = new Mpm(read('pedal.mpm'));
    const augmented = mpm.getAllPerformances()[0]!.perform(msm);
    const tags = pedalTags(augmented.toXML());

    expect(tags).toHaveLength(5);
    for (const tag of tags) {
      expect(tag).toContain('date.perf=');
      expect(tag).toContain('milliseconds.date=');
      expect(tag).toContain('modified=');
    }
    // ...and both spans keep their end through the pass.
    expect(tags.filter((t) => t.includes('milliseconds.date.end='))).toHaveLength(2);
  });
});
