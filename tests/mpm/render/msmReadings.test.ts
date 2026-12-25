/**
 * PARITY.md §14, "The renderer renders the MSM record": the readings in which the record and the
 * element trees the renderer read before differ, pinned through the facade and the record path
 * of `tests/support/perform.ts`. Each case fails on the element trees.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { performMsm } from '../../../src/api/index.js';
import { performedText } from '../../support/perform.js';

const INTEGRATION = join(import.meta.dirname, '..', '..', 'integration');

/** A fixture's text. */
const fixture = (path: string): string => readFileSync(join(INTEGRATION, path), 'utf-8');

/** `text` with `from` replaced by `to`, which it holds once. */
function edited(text: string, from: string, to: string): string {
  expect(text.split(from)).toHaveLength(2);
  return text.replace(from, to);
}

/** Every value of `attribute` the text holds, in order. */
const valuesOf = (text: string, attribute: string): string[] =>
  [...text.matchAll(new RegExp(`\\s${attribute.replaceAll('.', '\\.')}="([^"]*)"`, 'g'))].map(
    (m) => m[1]!,
  );

/** The diagnostics a render of `msm` under the first performance of `mpm` reports. */
function diagnostics(msm: string, mpm: string): string[] {
  const reports: string[] = [];
  performedText(msm, mpm, { onDiagnostic: (m) => reports.push(m) });
  return reports;
}

describe('an entry the record does not find', () => {
  it('leaves a pedal with xml:date and no @date unindexed: unperformed, after the indexed ones', () => {
    const msm = edited(
      fixture('fixtures-pedal/pedal.msm'),
      '<pedal date="1440.0" state="up"',
      '<pedal xml:date="1440.0" state="up"',
    );
    const pedals = /<pedalMap>(.*?)<\/pedalMap>/.exec(
      performMsm({ msm, mpm: fixture('fixtures-pedal/pedal.mpm') }),
    )![1]!;
    expect(pedals).toMatch(/<pedal [^>]*xml:id="ped5" \/><pedal xml:date="1440.0" state="up"/);
    expect(pedals).toMatch(/<pedal xml:date="1440.0" state="up" xml:id="ped2" \/>/);
  });

  it('counts four beats for a time signature with xml:numerator and no @numerator', () => {
    const dir = 'fixtures/all-maps-reference';
    const msm = fixture(`${dir}/metrical_accentuation.msm`).replaceAll(
      '<timeSignature date="0.0" numerator=',
      '<timeSignature date="0.0" xml:numerator=',
    );
    const velocities = (text: string) =>
      valuesOf(
        performMsm({ msm: text, mpm: fixture(`${dir}/metrical_accentuation.mpm`) }),
        'velocity',
      );
    expect(velocities(msm)).toEqual(
      velocities(msm.replaceAll(/xml:numerator="[^"]*"/g, 'numerator="4"')),
    );
  });

  it("steps over a key signature's accidental with xml:value and no @value", () => {
    const [msm, mpm] = ['msm', 'mpm'].map((ext) => fixture(`fixtures-v3/diatonic-key.${ext}`));
    const sharp = '<accidental midi.pitch="1.0" pitchname="C" value=';
    const pitches = (text: string): string[] =>
      [...performMsm({ msm: text, mpm: mpm! }).matchAll(/<note [^>]*>/g)]
        .filter(([note]) => note.includes('ornament.generated'))
        .map(([note]) => /midi\.pitch="([^"]*)"/.exec(note)![1]!);
    expect(pitches(msm!)[0]).toBe('73');
    expect(pitches(edited(msm!, sharp, sharp.replace('value=', 'xml:value=')))[0]).toBe('72');
  });

  it('matches a part with xml:name and no @name by its number alone', () => {
    const [msm, mpm] = ['msm', 'mpm'].map((ext) => fixture(`fixtures-v3/atend-ms.${ext}`));
    const renamed = edited(
      msm!,
      '<part name="Piano" number="1"',
      '<part xml:name="Piano" number="07"',
    );
    expect(diagnostics(renamed, mpm!)).toContain(
      'No MPM part found that corresponds to MSM part 7 ""',
    );
  });
});

describe('a generated note', () => {
  const PRINCIPAL =
    '<note xml:id="P" date="2880.0" midi.pitch="64.0" pitchname="x" accidentals="0.0" ' +
    'octave="3.0" duration="1440.0" />';

  /** The notes `atend-ms` generates with its principal written as `principal`, as written. */
  function generated(principal: string): string[] {
    const [msm, mpm] = ['msm', 'mpm'].map((ext) => fixture(`fixtures-v3/atend-ms.${ext}`));
    const performed = performMsm({ msm: edited(msm!, PRINCIPAL, principal), mpm: mpm! });
    return [...performed.matchAll(/<note [^>]*?(?:\/>|>[^<]*<\/note>)/g)]
      .map(([note]) => note)
      .filter((note) => note.includes('ornament.generated'));
  }

  it("is given no @date.end by its principal's xml:date.end, which it carries", () => {
    const notes = generated(PRINCIPAL.replace('<note ', '<note xml:date.end="7" '));
    expect(notes).toHaveLength(3);
    expect(notes.filter((note) => note.includes(' xml:date.end="7"'))).toHaveLength(3);
    expect(notes.filter((note) => / date\.end="/.test(note))).toEqual([]);
  });

  it("carries its principal's text", () => {
    const notes = generated(PRINCIPAL.replace(' />', '>sung</note>'));
    expect(notes).toHaveLength(3);
    expect(notes.filter((note) => note.endsWith('>sung</note>'))).toHaveLength(3);
  });
});

describe('a change of resolution', () => {
  it('rescales the entries of maps, and no other element', () => {
    const [msm, mpm] = ['msm', 'mpm'].map((ext) => fixture(`fixtures-v3/atend-ms.${ext}`));
    const coarse = edited(
      edited(msm!, 'pulsesPerQuarter="720"', 'pulsesPerQuarter="360"'),
      '<global>\n    <header />',
      '<global>\n    <header><info date="10" /></header>',
    );
    const performed = performMsm({ msm: coarse, mpm: mpm! });
    expect(performed).toContain('<info date="10" />');
    expect(performed).toContain('<section date="0" date.end="8640" date.perf="0"');
  });
});
