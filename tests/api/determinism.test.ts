/**
 * The render knobs, exercised through the facade: the imprecision seed (RULE F7, the downstream
 * consumer's request) and the movement sampling step
 * (RULE I5).
 *
 * The class-level tests prove the plumbing through the render chain (ARCHITECTURE.md RULE F8).
 * What is proved here
 * is that `PerformOptions` reaches it: the facade is the layer the consumer calls, and a knob
 * that is validated and then dropped passes every one of those tests.
 */
import { describe, it, expect } from 'vitest';
import { Element, Attribute } from '../../src/xml/XomTypes.js';
import { Msm } from '../../src/msm/Msm.js';
import { MPM_NAMESPACE } from '../../src/mpm/names.js';
import { performMsm, renderExpressiveMidi } from '../../src/api/index.js';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const PPQ = 720;

/**
 * Eight notes, as MSM text.
 *
 * The half-length durations are load-bearing; do not tidy them to `ppq`. A seeded render is
 * reproducible only while no two imprecision offsets share a `milliseconds.date`:
 * where two do, the interior picks the survivor with a bare `Math.random()` and re-rolls the
 * rest unseeded, faithfully from `ImprecisionMap.java:845,894`. At `duration = ppq` every
 * note's end lands on the next note's start and the seed stops deciding the output.
 * `tests/mpm/RenderOptions.test.ts` carries the same fixture and the same warning.
 */
function msmText(): string {
  const msm = Msm.createMsm('Facade Options Test', 'msm-id', PPQ);
  const part = Msm.makePart('Piano', 1, 0, 0);
  const score = part.getFirstChildElement('dated')!.getFirstChildElement('score')!;
  for (let i = 0; i < 8; ++i) {
    const note = new Element('note');
    note.addAttribute(new Attribute('xml:id', XML_NS, `n${i + 1}`));
    note.addAttribute(new Attribute('date', String(i * PPQ)));
    note.addAttribute(new Attribute('duration', String(PPQ / 2)));
    note.addAttribute(new Attribute('midi.pitch', String(60 + i)));
    score.appendChild(note);
  }
  msm.addPart(part);
  return msm.getRootElement()!.toXML();
}

/** A performance at 120 bpm with `maps` in its global `<dated>` and one part, as MPM text. */
function mpmTextOf(...maps: string[]): string {
  return (
    `<mpm xmlns="${MPM_NAMESPACE}"><performance name="facade test" pulsesPerQuarter="${PPQ}">` +
    '<global><header/><dated><tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
    `${maps.join('')}</dated></global>` +
    '<part name="Piano" number="1" midi.channel="0" midi.port="0"><header/><dated/></part>' +
    '</performance></mpm>'
  );
}

/** A global timing imprecision that perturbs every note. `mpmSeed` writes MPM's own `seed`. */
function imprecisionMpm(mpmSeed?: number): string {
  const seed = mpmSeed === undefined ? '' : ` seed="${String(mpmSeed)}"`;
  return mpmTextOf(
    '<imprecisionMap.timing>' +
      `<distribution.uniform date="0" limit.lower="-30" limit.upper="30"${seed}/>` +
      '</imprecisionMap.timing>',
  );
}

/** A movement ramp, whose sampling density `movementSampleMaxStep` controls. */
function movementMpm(): string {
  // The last entry of a movementMap is never rendered; it marks where the transition aims.
  return mpmTextOf(
    '<movementMap><movement date="0" position="0" transition.to="1" controller="sustain"/>' +
      '<movement date="5760" position="1" transition.to="1" controller="sustain"/></movementMap>',
  );
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

describe('facade: imprecision seed (RULE F7)', () => {
  const input = { msm: msmText(), mpm: imprecisionMpm() };
  const render = (seed?: number) =>
    hex(renderExpressiveMidi(input, seed === undefined ? undefined : { seed }));

  it('renders byte-identical MIDI for the same seed', () => {
    expect(render(1234)).toBe(render(1234));
  });

  it('renders different MIDI for a different seed', () => {
    expect(render(1234)).not.toBe(render(5678));
  });

  it('stays nondeterministic without a seed — the default path is untouched', () => {
    // The third leg of the gate (c), and the one a sabotaged derivation turns red: if the
    // seed derivation applied when no seed was given, these two would become identical.
    expect(render()).not.toBe(render());
  });

  it('lets a seed in the MPM win over options.seed', () => {
    const seeded = { msm: input.msm, mpm: imprecisionMpm(4242) };
    const withOption = (seed: number) => hex(renderExpressiveMidi(seeded, { seed }));

    expect(withOption(1)).toBe(withOption(2));
    expect(withOption(1)).toBe(hex(renderExpressiveMidi(seeded)));
  });

  it('reaches the augmented MSM as well as the MIDI', () => {
    expect(performMsm(input, { seed: 99 })).toBe(performMsm(input, { seed: 99 }));
    expect(performMsm(input, { seed: 99 })).not.toBe(performMsm(input, { seed: 100 }));
  });
});

describe('facade: movementSampleMaxStep (RULE I5)', () => {
  const input = { msm: msmText(), mpm: movementMpm() };
  const positionCount = (movementSampleMaxStep?: number) =>
    [
      ...performMsm(
        input,
        movementSampleMaxStep === undefined ? undefined : { movementSampleMaxStep },
      ).matchAll(/<position\s/g),
    ].length;

  it('defaults to the historic 0.1 that every reference fixture is generated with', () => {
    expect(positionCount()).toBe(positionCount(0.1));
    expect(positionCount()).toBeGreaterThan(0);
  });

  it('changes the sampling density of the rendered positionMap', () => {
    const atDefault = positionCount();
    expect(positionCount(0.5)).toBeLessThan(atDefault);
    expect(positionCount(0.02)).toBeGreaterThan(atDefault);
  });

  it('reaches the MIDI bytes too', () => {
    expect(hex(renderExpressiveMidi(input, { movementSampleMaxStep: 0.5 }))).not.toBe(
      hex(renderExpressiveMidi(input)),
    );
  });
});
