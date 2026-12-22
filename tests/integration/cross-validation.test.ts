import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Mei } from '../../src/mei/Mei.js';
import { convertMei } from '../../src/mei/Mei2MsmConverter.js';
import { writeMsm } from '../../src/msm/record/xml.js';
import { canonicalMeicoUuids, firstXmlDifference } from '../support/xmlByValue.js';

const __dirname2 = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname2, 'fixtures');
const MEI_DIR = join(FIXTURES, 'mei');
const REF_DIR = join(FIXTURES, 'reference');

/**
 * What this comparison forgives beyond what XML by value does (`tests/support/xmlByValue.ts`),
 * and why neither is a blind spot. A normaliser applied to both sides can only hide a difference,
 * so each names something incomparable:
 *
 * - generated UUIDs: nondeterministic by construction, canonicalised by first-occurrence order
 *   rather than deleted, so `goto/@target.id` to `marker/@xml:id` wiring stays checkable;
 * - resource URIs: file paths, which depend on where the fixture lives.
 *
 * The metadata `<comment>` is not forgiven. If the package version is bumped its text changes
 * and this suite reds, which is correct: the bump does change generated output, and the person
 * doing it should see that rather than have it normalised away.
 */
function normalizeXml(xml: string): string {
  return canonicalMeicoUuids(xml).replace(/uri="[^"]*\.(mei|msm|mpm)"/g, 'uri="NORMALIZED.$1"');
}

const meiFiles = readdirSync(MEI_DIR).filter((f) => f.endsWith('.mei'));

describe('Cross-validation: TypeScript port vs Java reference', () => {
  for (const meiFile of meiFiles) {
    const baseName = meiFile.replace('.mei', '');

    describe(baseName, () => {
      let actualMsms: string[];

      beforeAll(() => {
        const meiXml = readFileSync(join(MEI_DIR, meiFile), 'utf-8');
        const mei = Mei.fromXml(meiXml);
        mei.setFile(meiFile);
        actualMsms = convertMei(mei).map(({ msm }) => writeMsm(msm.record, msm.layout));
      });

      it('should produce 1 MSM', () => {
        expect(actualMsms.length).toBe(1);
      });

      it('MSM output should match Java reference', () => {
        const refMsm = readFileSync(join(REF_DIR, `${baseName}.msm`), 'utf-8');
        const actualMsmXml = actualMsms[0] ?? '';

        expect(firstXmlDifference(normalizeXml(actualMsmXml), normalizeXml(refMsm))).toBeNull();
      });
    });
  }
});
