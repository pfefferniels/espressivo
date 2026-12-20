import { describe, it, expect } from 'vitest';
import * as names from '../../src/mpm/names.js';
import { isMpmElementName } from '../../src/mpm/names.js';

describe('the MPM vocabulary', () => {
  it('names the namespace, the style collections and the maps as Java’s `Mpm` does', () => {
    expect(names.MPM_NAMESPACE).toBe('http://www.cemfi.de/mpm/ns/1.0');
    expect([
      names.ARTICULATION_STYLE,
      names.ORNAMENTATION_STYLE,
      names.DYNAMICS_STYLE,
      names.METRICAL_ACCENTUATION_STYLE,
      names.TEMPO_STYLE,
      names.RUBATO_STYLE,
    ]).toEqual([
      'articulationStyles',
      'ornamentationStyles',
      'dynamicsStyles',
      'metricalAccentuationStyles',
      'tempoStyles',
      'rubatoStyles',
    ]);
    expect([
      names.ARTICULATION_MAP,
      names.ORNAMENTATION_MAP,
      names.DYNAMICS_MAP,
      names.MOVEMENT_MAP,
      names.METRICAL_ACCENTUATION_MAP,
      names.TEMPO_MAP,
      names.RUBATO_MAP,
      names.ASYNCHRONY_MAP,
      names.IMPRECISION_MAP,
      names.IMPRECISION_MAP_TIMING,
      names.IMPRECISION_MAP_DYNAMICS,
      names.IMPRECISION_MAP_TONEDURATION,
      names.IMPRECISION_MAP_TUNING,
    ]).toEqual([
      'articulationMap',
      'ornamentationMap',
      'dynamicsMap',
      'movementMap',
      'metricalAccentuationMap',
      'tempoMap',
      'rubatoMap',
      'asynchronyMap',
      'imprecisionMap',
      'imprecisionMap.timing',
      'imprecisionMap.dynamics',
      'imprecisionMap.toneduration',
      'imprecisionMap.tuning',
    ]);
  });
});

describe('isMpmElementName', () => {
  it.each([
    'mpm',
    'performance',
    'global',
    'part',
    'header',
    'dated',
    'tempoMap',
    'dynamicsMap',
    'tempo',
    'dynamics',
  ])('recognizes %j', (name) => {
    expect(isMpmElementName(name)).toBe(true);
  });

  it.each(['nonExistentElement', 'div', 'score', ''])('rejects %j', (name) => {
    expect(isMpmElementName(name)).toBe(false);
  });

  // MPM v3 gives an `<ornament>` a pool of `<note>` children (PARITY.md §6.2 D1, spec
  // `note.xml`), so `note` is MPM vocabulary. `score` above stays MSM-only.
  it('recognizes the MPM v3 ornament pool note', () => {
    expect(isMpmElementName('note')).toBe(true);
  });

  // Two names in the Java vocabulary are typos: a trailing space in 'accentuation '
  // (Mpm.java:214) and 'dynamcisGradient' for dynamicsGradient (Mpm.java:218). This
  // vocabulary accepts the corrections and keeps accepting the misspellings, making it a
  // superset of the reference's: dropping either misspelling would reject a name a
  // Java-written MPM may legitimately carry. See PARITY.md TD2.
  it.each(['accentuation ', 'accentuation', 'dynamcisGradient', 'dynamicsGradient'])(
    'accepts %j, a corrected spelling or one of the two Java typos',
    (name) => {
      expect(isMpmElementName(name)).toBe(true);
    },
  );

  it.each(['accentuation  ', ' accentuation', 'dynamicsGradiant', 'dynamcisGradients'])(
    'rejects %j, a near-miss of the two corrected names',
    (name) => {
      expect(isMpmElementName(name)).toBe(false);
    },
  );
});
