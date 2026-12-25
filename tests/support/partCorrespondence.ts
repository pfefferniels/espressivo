/**
 * Crafted MSM-part / MPM-part pairs on which a reading of `@number` or `@name` other than the
 * renderer's picks a different MPM part, shared by the tests that pin every consumer of
 * `correspondingPart` to the renderer's choice.
 *
 * Each case is one MSM with one `<part>` and one MPM whose `<part>`s each carry a dynamics map
 * the global one does not: part 0's first instruction is at 360, part 1's at 100000, the global
 * map's at 0. An estimate of the notes before the governing map's first instruction therefore
 * names the part that governs: 1 for part 0, 2 for part 1, 0 for the global map.
 */
import { performedEntries } from './performedEntries.js';
import { performedText } from './perform.js';

const MPM_NS = 'http://www.cemfi.de/mpm/ns/1.0';

export interface PartCase {
  readonly name: string;
  /** The MSM `<part>`'s identity attributes. */
  readonly msmPart: string;
  /** Each MPM `<part>`'s attributes; `midi.channel` and `midi.port` are added unless refused. */
  readonly mpmParts: readonly { readonly attributes: string; readonly refused?: true }[];
  /** The MPM part the renderer performs the MSM part with, by position; null for none. */
  readonly renderer: number | null;
}

export const PART_CASES: readonly PartCase[] = [
  {
    name: 'a fractional MSM @number is none, so the name decides',
    msmPart: 'number="1.5" name="a"',
    mpmParts: [{ attributes: 'name="x" number="1"' }, { attributes: 'name="a" number="2"' }],
    renderer: 1,
  },
  {
    name: 'an exponent MSM @number reads as the whole number it is',
    msmPart: 'number="1e2" name="a"',
    mpmParts: [{ attributes: 'name="x" number="1"' }, { attributes: 'name="y" number="100"' }],
    renderer: 1,
  },
  {
    name: 'a hexadecimal MSM @number is none',
    msmPart: 'number="0x10" name="a"',
    mpmParts: [{ attributes: 'name="x" number="0"' }, { attributes: 'name="y" number="16"' }],
    renderer: null,
  },
  {
    name: 'an MPM part whose @number is written 2.0 is part 2',
    msmPart: 'number="2" name="a"',
    mpmParts: [{ attributes: 'name="x" number="2.0"' }],
    renderer: 0,
  },
  {
    name: 'an MPM part with a fractional @number is refused',
    msmPart: 'number="2" name="a"',
    mpmParts: [{ attributes: 'name="x" number="2.5"' }],
    renderer: null,
  },
  {
    name: 'an MPM part with a hexadecimal @number is refused',
    msmPart: 'number="16" name="a"',
    mpmParts: [{ attributes: 'name="x" number="0x10"' }],
    renderer: null,
  },
  {
    name: 'an MPM part the renderer refuses is no candidate',
    msmPart: 'number="1" name="a"',
    mpmParts: [
      { attributes: 'name="x" number="1"', refused: true },
      { attributes: 'name="y" number="1"' },
    ],
    renderer: 1,
  },
  {
    name: 'an MSM part with no name and no number matches the first MPM part with no name',
    msmPart: '',
    mpmParts: [{ attributes: 'name="a" number="3"' }, { attributes: 'number="4"' }],
    renderer: 1,
  },
  {
    name: 'an empty MSM @name matches an MPM part with no name',
    msmPart: 'name=""',
    mpmParts: [{ attributes: 'number="4"' }],
    renderer: 0,
  },
];

/** The case's score: one part of two notes, at 0 and 720. */
export function partCaseMsm(c: PartCase): string {
  return (
    `<msm xmlns="http://www.cemfi.de/msm/ns/1.0" title="t" pulsesPerQuarter="720">` +
    `<global><dated/></global><part ${c.msmPart}><dated><score>` +
    `<note xml:id="n1" date="0.0" midi.pitch="60.0" duration="720.0"/>` +
    `<note xml:id="n2" date="720.0" midi.pitch="62.0" duration="720.0"/>` +
    `</score></dated></part></msm>`
  );
}

/**
 * The case's performance, each part's `<dated>` holding `partDynamics(index)` and the global one
 * a dynamics of 100 at 0.
 */
function performanceOf(c: PartCase, partDynamics: (index: number) => string): string {
  const parts = c.mpmParts.map(
    ({ attributes, refused }, index) =>
      `<part ${attributes}${refused === true ? '' : ' midi.channel="0" midi.port="0"'}><header/>` +
      `<dated><dynamicsMap>${partDynamics(index)}</dynamicsMap></dated></part>`,
  );
  return (
    `<mpm xmlns="${MPM_NS}"><performance name="p" pulsesPerQuarter="720"><global><header/>` +
    `<dated><dynamicsMap><dynamics date="0.0" volume="100.0"/></dynamicsMap></dated></global>` +
    `${parts.join('')}</performance></mpm>`
  );
}

/** The case's performance, with the dynamics maps the module header describes. */
export function partCaseMpm(c: PartCase): string {
  return performanceOf(
    c,
    (index) => `<dynamics date="${index === 0 ? '360.0' : '100000.0'}" volume="40.0"/>`,
  );
}

/**
 * Which MPM part, by position, the renderer itself takes the case's MSM part to: the case
 * performed with each part's dynamics at 0 set to one more than its position, so that the
 * velocity of the first note names the part, and the global 100 names none.
 */
export function rendererPartIndex(c: PartCase): number | null {
  const mpm = performanceOf(c, (index) => `<dynamics date="0.0" volume="${String(index + 1)}"/>`);
  const [first] = performedEntries(performedText(partCaseMsm(c), mpm));
  if (first === undefined) throw new Error('the case performs no note');
  const velocity = /velocity="([^"]*)"/.exec(first)?.[1];
  if (velocity === undefined) throw new Error('the first performed note has no velocity');
  return parseFloat(velocity) === 100 ? null : parseFloat(velocity) - 1;
}

/** The `unreachableLevels` estimate that names `index` as the governing part (header above). */
export function unreachableCountFor(index: number | null): number {
  if (index === null) return 0;
  return index === 0 ? 1 : 2;
}
