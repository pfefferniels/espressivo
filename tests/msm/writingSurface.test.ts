/**
 * What the `Msm` class writes: a document, a part, a note and a time signature — the sibling of
 * `tests/mpm/writingSurface.test.ts`.
 *
 * Every import is from `src/index.js` deliberately: a deep import would pass while the public
 * surface was broken. What this file pins is the part a consumer cannot check for itself,
 * because MSM has no schema: the attribute order of each element and the `<dated>` child order
 * of each scope.
 */
import { describe, it, expect } from 'vitest';
import { Element, Msm, performMsm } from '../../src/index.js';

/** `expect(x).not.toBeNull()` as an expression, so a sample can be used on the next line. */
function present<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`expected ${what}, got null`);
  return value;
}

function localNames(parent: Element): string[] {
  return parent
    .getChildElements()
    .toArray()
    .map((child) => child.getLocalName());
}

function datedOf(scope: Element): Element {
  return present(scope.getFirstChildElement('dated'), '<dated>');
}

/** The §1 minimal document: one global, one part, one time signature, two notes. */
function minimal(): { msm: Msm; part: Element } {
  const msm = Msm.createMsm('Minimal', 'mdiv1', 720);
  const part = Msm.makePart({ name: 'Piano', number: 1, midiChannel: 0, midiPort: 0 });
  msm.addPart(part);
  const global = datedOf(present(msm.getGlobal(), '<global>'));
  present(global.getFirstChildElement('timeSignatureMap'), '<timeSignatureMap>').appendChild(
    Msm.makeTimeSignature({ date: 0, numerator: 4, denominator: 4 }),
  );
  const score = present(datedOf(part).getFirstChildElement('score'), '<score>');
  score.appendChild(Msm.makeNote({ date: 0, duration: 720, midiPitch: 60, id: 'n1' }));
  score.appendChild(Msm.makeNote({ date: 720, duration: 720, midiPitch: 62, id: 'n2' }));
  return { msm, part };
}

describe('the MSM writing surface', () => {
  /**
   * One row per element kind, asserting the whole serialisation rather than a field list: an
   * attribute the factory forgot, or wrote in the wrong place, has nowhere to hide.
   *
   * The orders differ per element: `<note>` puts `xml:id` first, `<timeSignature>` last.
   */
  it.each([
    {
      element: 'note',
      write: () =>
        Msm.makeNote({
          date: 0,
          duration: 720,
          midiPitch: 60,
          pitchname: 'c',
          accidentals: 0,
          octave: 3,
          velocity: 100,
          millisecondsDate: 0,
          millisecondsDateEnd: 500,
          id: 'n1',
        }),
      expected:
        '<note xml:id="n1" date="0" midi.pitch="60" pitchname="c" accidentals="0" octave="3"' +
        ' duration="720" velocity="100" milliseconds.date="0" milliseconds.date.end="500" />',
    },
    {
      element: 'timeSignature',
      write: () => Msm.makeTimeSignature({ date: 0, numerator: 4, denominator: 4, id: 'ts1' }),
      expected: '<timeSignature date="0" numerator="4" denominator="4" xml:id="ts1" />',
    },
  ])('$element: writes its attributes in its own order', ({ write, expected }) => {
    expect(write().toXML()).toBe(expected);
  });

  it('leaves out every attribute the options do not name', () => {
    expect(Msm.makeNote({ date: 0, duration: 720, midiPitch: 60 }).toXML()).toBe(
      '<note date="0" midi.pitch="60" duration="720" />',
    );
  });

  it('writes the same bytes from the options form as from the positional one', () => {
    expect(
      Msm.makeTimeSignature({ date: 0, numerator: 3, denominator: 8, id: 'ts1' }).toXML(),
    ).toBe(Msm.makeTimeSignature(0, 3, 8, 'ts1').toXML());
    expect(Msm.makeTimeSignature({ date: 0, numerator: 3, denominator: 8 }).toXML()).toBe(
      Msm.makeTimeSignature(0, 3, 8, null).toXML(),
    );
    expect(Msm.makePart({ name: 'P', number: 2, midiChannel: 1, midiPort: 0 }).toXML()).toBe(
      Msm.makePart('P', 2, 1, 0).toXML(),
    );
  });

  /**
   * The two `<dated>` orders, which differ from each other: the global has a `<sectionMap>` and
   * no `<score>`, the part has a `<score>` and no `<sectionMap>`, and `phraseMap` and
   * `sequencingMap` swap places between them.
   */
  it('gives the global and a part their own <dated> child orders', () => {
    const { msm, part } = minimal();

    expect(localNames(datedOf(present(msm.getGlobal(), '<global>')))).toEqual([
      'timeSignatureMap',
      'keySignatureMap',
      'markerMap',
      'sectionMap',
      'phraseMap',
      'sequencingMap',
      'pedalMap',
      'miscMap',
    ]);
    expect(localNames(datedOf(part))).toEqual([
      'timeSignatureMap',
      'keySignatureMap',
      'markerMap',
      'sequencingMap',
      'pedalMap',
      'phraseMap',
      'miscMap',
      'score',
    ]);
  });

  it('renders: a document built here performs against an MPM', () => {
    const { msm } = minimal();
    const mpm =
      '<mpm xmlns="http://www.cemfi.de/mpm/ns/1.0"><performance name="p" pulsesPerQuarter="720">' +
      '<global><header/><dated><tempoMap><tempo date="0.0" bpm="120" beatLength="0.25"/>' +
      '</tempoMap></dated></global></performance></mpm>';

    const performed = performMsm({
      msm: present(msm.getRootElement(), 'a root element').toXML(),
      mpm,
    });

    // 120 bpm on a quarter note: the first note starts at 0 ms and ends at 500.
    expect(performed).toContain('milliseconds.date="0"');
    expect(performed).toContain('milliseconds.date.end="500"');
    expect(performed).toContain('milliseconds.date="500"');
  });
});
