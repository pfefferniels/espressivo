import { describe, it, expect } from 'vitest';
import { performMsm, renderExpressiveMidi } from '../../src/api/index.js';
import {
  DEFAULT_MOVEMENT_SAMPLE_MAX_STEP,
  deriveSeed,
  renderContext,
  type RenderContext,
  type RenderOptions,
} from '../../src/mpm/RenderOptions.js';
import {
  readImprecisionInstructions,
  renderImprecision,
} from '../../src/mpm/render/imprecision.js';
import { performedNoteOf, seedPerformance } from '../../src/mpm/render/performedNotes.js';
import { mapRecordOf } from '../support/documents.js';
import { msmEntryOf } from '../support/msmMaps.js';

const MPM_NS = 'http://www.cemfi.de/mpm/ns/1.0';

/**
 * An MSM with one part and eight notes for imprecision to move around. `chords` adds a second
 * note under each, so that offsets share a `milliseconds.date` and the chord shake runs.
 */
function msmText(chords = false): string {
  const ppq = 720;
  const notes = Array.from({ length: 8 }, (_, i) =>
    (chords ? [0, 4] : [0]).map(
      (interval) =>
        `<note xml:id="n${String(i + 1)}_${String(interval)}" date="${String(i * ppq)}" ` +
        `duration="${String(chords ? ppq : ppq / 2)}" midi.pitch="${String(60 + i + interval)}"/>`,
    ),
  ).flat();
  return (
    `<msm title="Options Test" xml:id="msm-id" pulsesPerQuarter="${String(ppq)}"><global><header/>` +
    '<dated/></global><part name="Piano" number="1" midi.channel="0" midi.port="0"><header/>' +
    `<dated><score>${notes.join('')}</score></dated></part></msm>`
  );
}

/** A performance at 120 bpm whose global `<dated>` also holds `maps`. */
function mpmText(maps: string): string {
  return (
    `<mpm xmlns="${MPM_NS}"><performance name="perf" pulsesPerQuarter="720"><global><header/>` +
    '<dated><tempoMap><tempo date="0" bpm="120" beatLength="0.25"/></tempoMap>' +
    `${maps}</dated></global><part name="Piano" number="1" midi.channel="0" midi.port="0">` +
    '<header/><dated/></part></performance></mpm>'
  );
}

/** A global timing imprecision map holding `distribution`. */
const timing = (distribution: string): string =>
  `<imprecisionMap.timing>${distribution}</imprecisionMap.timing>`;

/**
 * A performance whose global timing imprecision perturbs every note. `mpmSeed` writes a
 * `seed` attribute into the MPM itself, which RULE F7 says must beat `options.seed`.
 */
function imprecisePerformance(mpmSeed?: number): string {
  const seed = mpmSeed === undefined ? '' : ` seed="${String(mpmSeed)}"`;
  return mpmText(
    timing(`<distribution.uniform date="0" limit.lower="-30" limit.upper="30"${seed}/>`),
  );
}

/**
 * A performance that renders a `positionMap`, for the sampling-step half of the item. The last
 * entry of a movementMap is never rendered; it marks where the transition aims.
 */
const MOVEMENT_PERFORMANCE = mpmText(
  '<movementMap><movement date="0" position="0" transition.to="1" controller="sustain"/>' +
    '<movement date="5760" position="1" transition.to="1" controller="sustain"/></movementMap>',
);

/** Rendered MIDI as bytes, through the facade and the whole chain of ARCHITECTURE.md RULE F8. */
function midiBytes(options?: RenderOptions, chords = false, mpm = imprecisePerformance()): string {
  const midi = renderExpressiveMidi({ msm: msmText(chords), mpm }, options);
  return Buffer.from(midi).toString('hex');
}

/** How many `<position>` events the performance sampled into the performed MSM. */
function positionEventCount(options?: RenderOptions): number {
  return (
    performMsm({ msm: msmText(), mpm: MOVEMENT_PERFORMANCE }, options).match(/<position /g) ?? []
  ).length;
}

describe('RenderOptions', () => {
  // The normative sub-seed derivation of ARCHITECTURE.md RULE F7.
  describe('deriveSeed', () => {
    it('is deterministic', () => {
      expect(deriveSeed(12345, 0, 0)).toBe(deriveSeed(12345, 0, 0));
      expect(deriveSeed(12345, 3, 7)).toBe(deriveSeed(12345, 3, 7));
    });

    it('folds the parts in argument order, so the order is part of the contract', () => {
      expect(deriveSeed(12345, 1, 2)).not.toBe(deriveSeed(12345, 2, 1));
    });

    it('separates both the stream ordinal and the distribution index', () => {
      const seeds = new Set<number>();
      for (let ordinal = 0; ordinal < 4; ++ordinal)
        for (let impIndex = 0; impIndex < 4; ++impIndex)
          seeds.add(deriveSeed(99, ordinal, impIndex));
      expect(seeds.size).toBe(16);
    });

    it('returns the base itself, unsigned, when there are no parts', () => {
      expect(deriveSeed(5)).toBe(5);
      expect(deriveSeed(-1)).toBe(4294967295);
    });

    it('never returns 0, because Mulberry32 must not be seeded 0', () => {
      expect(deriveSeed(0)).toBe(1);
      for (let ordinal = 0; ordinal < 200; ++ordinal)
        expect(deriveSeed(0, ordinal, ordinal)).not.toBe(0);
    });

    it('always yields a non-negative 32-bit integer', () => {
      for (let i = 0; i < 100; ++i) {
        const s = deriveSeed(-2147483648 + i * 40000000, i, i * 3);
        expect(Number.isInteger(s)).toBe(true);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(0xffffffff);
      }
    });

    it('matches the derivation the design specifies, recomputed independently', () => {
      // The re-implementation pins the multiplier, the unsigned coercions and the
      // left-to-right fold, any of which could be "simplified" without a test failing.
      const expected = (base: number, parts: number[]) => {
        let h = base >>> 0;
        for (const p of parts) h = Math.imul(h ^ (p >>> 0), 0x27d4eb2d) >>> 0;
        return h || 1;
      };
      for (const [base, parts] of [
        [0, [0, 0]],
        [1, [0, 0]],
        [42, [1, 2]],
        [2 ** 31, [5]],
        [123456789, [3, 1, 4, 1, 5]],
      ] as [number, number[]][]) {
        expect(deriveSeed(base, ...parts)).toBe(expected(base, parts));
      }
    });
  });

  // Seed plumbing: RULE F7, through the whole chain of RULE F8.
  describe('seed', () => {
    it('renders byte-identical MIDI for the same seed', () => {
      expect(midiBytes({ seed: 1234 })).toBe(midiBytes({ seed: 1234 }));
    });

    it('renders byte-identical MIDI for the same seed when offsets coincide', () => {
      // Chords, and every note ending where the next begins: the chord shake runs on every date.
      expect(midiBytes({ seed: 7 }, true)).toBe(midiBytes({ seed: 7 }, true));
      expect(midiBytes({ seed: 7 }, true)).not.toBe(midiBytes({ seed: 8 }, true));
    });

    it('leaves the chord shake nondeterministic without a seed', () => {
      expect(midiBytes(undefined, true)).not.toBe(midiBytes(undefined, true));
    });

    it('renders different MIDI for a different seed', () => {
      expect(midiBytes({ seed: 1234 })).not.toBe(midiBytes({ seed: 5678 }));
    });

    it('stays nondeterministic without a seed — the default path is untouched', () => {
      expect(midiBytes()).not.toBe(midiBytes());
      expect(midiBytes({})).not.toBe(midiBytes({}));
    });

    it('lets a seed in the MPM win over options.seed (RULE F7)', () => {
      const withMpmSeed = (options: RenderOptions) =>
        midiBytes(options, false, imprecisePerformance(4242));

      // Two different option seeds, one MPM seed: the MPM wins, so all three renders agree.
      expect(withMpmSeed({ seed: 1 })).toBe(withMpmSeed({ seed: 2 }));
      expect(withMpmSeed({ seed: 1 })).toBe(withMpmSeed({}));
    });

    /**
     * `options.seed` must not destroy the document it is pinning.
     *
     * Reseeding a provider clears its series, and for the two correlated families that series
     * is the walk's current value, while for a list it is the list. A seed applied after the
     * provider is built leaves nothing to draw from, and every note renders
     * `milliseconds.date="NaN"`. The same holds for a `@seed` in the MPM (PARITY.md IMP1).
     */
    describe('reaches every distribution family without poisoning it', () => {
      const families = {
        uniform: '<distribution.uniform date="0" limit.lower="-30" limit.upper="30"/>',
        gaussian:
          '<distribution.gaussian date="0" deviation.standard="10" limit.lower="-30" limit.upper="30"/>',
        triangular:
          '<distribution.triangular date="0" limit.lower="-30" limit.upper="30" mode="0" ' +
          'clip.lower="-30" clip.upper="30"/>',
        brownianNoise:
          '<distribution.correlated.brownianNoise date="0" stepWidth.max="5" limit.lower="-30" ' +
          'limit.upper="30" milliseconds.timingBasis="100"/>',
        compensatingTriangle:
          '<distribution.correlated.compensatingTriangle date="0" degreeOfCorrelation="3" ' +
          'limit.lower="-30" limit.upper="30" clip.lower="-30" clip.upper="30" ' +
          'milliseconds.timingBasis="100"/>',
        list:
          '<distribution.list date="0" milliseconds.timingBasis="100"><measurement value="-10"/>' +
          '<measurement value="0"/><measurement value="10"/><measurement value="20"/>' +
          '</distribution.list>',
      };

      // The performed MSM rather than the MIDI: a NaN date is rounded away into a tick by the
      // MIDI export, so the bytes cannot show what went wrong.
      const performed = (distribution: string, options?: RenderOptions) =>
        performMsm({ msm: msmText(), mpm: mpmText(timing(distribution)) }, options);

      for (const [name, distribution] of Object.entries(families)) {
        it(`renders ${name} to finite numbers, reproducibly`, () => {
          const seeded = performed(distribution, { seed: 1234 });
          expect(seeded).not.toContain('NaN');
          expect(seeded).toBe(performed(distribution, { seed: 1234 }));
        });

        it(`renders ${name} with a @seed to finite numbers, reproducibly`, () => {
          const seeded = performed(distribution.replace(' date=', ' seed="99" date='));
          expect(seeded).not.toContain('NaN');
          expect(seeded).toBe(performed(distribution.replace(' date=', ' seed="99" date=')));
        });
      }

      it('lets the seed decide the output of every family that draws one', () => {
        // A list is not one of them: it indexes its measurements and draws nothing, so a seed
        // is inert rather than destructive.
        for (const [name, distribution] of Object.entries(families)) {
          const differs =
            performed(distribution, { seed: 1234 }) !== performed(distribution, { seed: 5678 });
          expect([name, differs]).toEqual([name, name !== 'list']);
        }
      });

      it('leaves the unseeded path nondeterministic, correlated families included', () => {
        for (const [name, distribution] of Object.entries(families)) {
          if (name === 'list') continue;
          expect(performed(distribution)).not.toBe(performed(distribution));
        }
      });
    });

    it('advances the stream ordinal per call, so two maps in one render differ', () => {
      const ctx = renderContext({ seed: 7 });
      const instructions = readImprecisionInstructions(
        mapRecordOf(timing('<distribution.uniform date="0" limit.lower="-30" limit.upper="30"/>')),
      );
      const notes = seedPerformance(
        Array.from({ length: 6 }, (_, i) =>
          performedNoteOf(
            msmEntryOf(`<note date="${String(i * 720)}" milliseconds.date="${String(i * 500)}"/>`),
            i * 720,
          ),
        ),
      );
      const render = (c: RenderContext) =>
        renderImprecision(notes, instructions, true, c).map((note) => note.millisecondsDate);

      const first = render(ctx);
      const second = render(ctx);
      expect(ctx.streamOrdinal).toBe(2);
      expect(second).not.toEqual(first);

      expect(render(renderContext({ seed: 7 }))).toEqual(first);
    });
  });

  // RULE I5, from the facade into the movement pass.
  describe('movementSampleMaxStep', () => {
    it('defaults to the historic 0.1 every fixture is generated with', () => {
      expect(DEFAULT_MOVEMENT_SAMPLE_MAX_STEP).toBe(0.1);
      expect(positionEventCount()).toBe(positionEventCount({}));
      expect(positionEventCount()).toBe(positionEventCount({ movementSampleMaxStep: 0.1 }));
    });

    it('changes the sampling density of the rendered positionMap', () => {
      const atDefault = positionEventCount();
      expect(atDefault).toBeGreaterThan(0);
      expect(positionEventCount({ movementSampleMaxStep: 0.5 })).toBeLessThan(atDefault);
      expect(positionEventCount({ movementSampleMaxStep: 0.02 })).toBeGreaterThan(atDefault);
    });

    it('survives the whole chain into the MIDI bytes', () => {
      const bytes = (options?: RenderOptions) => midiBytes(options, false, MOVEMENT_PERFORMANCE);

      expect(bytes()).toBe(bytes({}));
      expect(bytes({ movementSampleMaxStep: 0.5 })).not.toBe(bytes());
    });
  });
});
