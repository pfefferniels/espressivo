/**
 * Pass one of ornamentation over the scores of an MSM (`readOrnamentationInstructions`,
 * `applyOrnaments`): which notes an ornament spreads, in which order, and which ornaments it
 * passes over. Every case uses the "arpeggio" of the reference fixture: a frame from -22 to +22
 * ticks and a dynamics ramp from -1 to +1, at scale 2.
 */
import { readable } from '../../../src/fields/read.js';
import { describe, it, expect } from 'vitest';
import { readMsmRecord } from '../../../src/msm/record/xml.js';
import { readMpm } from '../../../src/mpm/record/xml.js';
import { globalEnvironmentOf, partEnvironmentsOf } from '../../../src/mpm/record/view.js';
import { StyleDefinitions } from '../../../src/mpm/render/scope.js';
import { OrnamentScore, type ScoreEntry } from '../../../src/mpm/render/ornamentScore.js';
import {
  applyOrnaments,
  readOrnamentationInstructions,
} from '../../../src/mpm/render/ornaments.js';
import { MPM_NAMESPACE } from '../../../src/mpm/names.js';
import { discard, elementAt } from '../../../src/prelude/index.js';
import { okValue } from '../../support/result.js';

const ARPEGGIO_STYLE =
  '<ornamentationStyles><styleDef name="orn style"><ornamentDef name="arpeggio">' +
  '<dynamicsGradient transition.from="-1.0" transition.to="1.0"/>' +
  '<temporalSpread frame.start="-22.0" frameLength="44.0" time.unit="ticks"/>' +
  '</ornamentDef></styleDef></ornamentationStyles>';

/** A note `id` at `date` of pitch `pitch`, as pass one finds it; `pitch` null writes none. */
const note = (id: string, date: number, pitch: number | null): string =>
  `<note xml:id="${id}" date="${String(date)}" duration="1440"` +
  `${pitch === null ? '' : ` midi.pitch="${String(pitch)}"`}/>`;

/** The notes of every score after pass one, by id. */
type Performed = ReadonlyMap<string, ScoreEntry>;

interface Scenario {
  /** The notes of each MSM part. */
  readonly parts: readonly string[];
  /** The ornamentation map's entries. */
  readonly ornaments: string;
  /** Whether the map is the global one or the first part's. */
  readonly where?: 'global' | 'part';
  /** The global header, and the first part's. */
  readonly globalHeader?: string;
  readonly partHeader?: string;
}

/** Pass one of `scenario`'s map over its parts' scores. */
function passOne({
  parts,
  ornaments,
  where = 'global',
  globalHeader = ARPEGGIO_STYLE,
  partHeader = '',
}: Scenario): Performed {
  const map = `<ornamentationMap>${ornaments}</ornamentationMap>`;
  const mpm = okValue(
    readMpm(
      `<mpm xmlns="${MPM_NAMESPACE}"><performance name="p" pulsesPerQuarter="720">` +
        `<global><header>${globalHeader}</header><dated>${where === 'global' ? map : ''}</dated></global>` +
        `<part name="P" number="1" midi.channel="0" midi.port="0"><header>${partHeader}</header>` +
        `<dated>${where === 'part' ? map : ''}</dated></part></performance></mpm>`,
    ),
  ).record;
  const performance = elementAt(mpm.performances, 0, 'performance');
  const global = globalEnvironmentOf(performance);
  const environment =
    where === 'global' ? global : elementAt(partEnvironmentsOf(performance), 0, 'part');
  const mapRecord = environment.maps.get('ornamentationMap');
  if (mapRecord === undefined) throw new Error('no ornamentationMap');
  const scope = { environment, global, definitions: new StyleDefinitions() };

  const msmParts = parts
    .map(
      (notes, i) =>
        `<part name="P${String(i)}" number="${String(i + 1)}" midi.channel="0" midi.port="0">` +
        `<dated><score>${notes}</score></dated></part>`,
    )
    .join('');
  const msm = okValue(
    readMsmRecord(
      `<msm title="t" pulsesPerQuarter="720"><global><dated/></global>${msmParts}</msm>`,
    ),
  );
  const scores = msm.parts.map((part) => {
    const score = part.dated?.maps.find((m) => m.localName === 'score');
    if (score === undefined) throw new Error('a part without a score');
    return new OrnamentScore(score, { local: null, global: null });
  });
  applyOrnaments(readOrnamentationInstructions(mapRecord, scope, discard), scores, true, discard);
  return new Map(
    scores.flatMap((score) => score.notes().map((n) => [n.entry.xmlId ?? '', n] as const)),
  );
}

/** The onset offsets pass one wrote on the notes `ids`, null where it wrote none. */
function offsets(performed: Performed, ...ids: string[]): (number | null)[] {
  return ids.map((id) => readable(performed.get(id)?.entry.ornamentDateOffset ?? null));
}

/** The ornament dynamics pass one wrote on the notes `ids`, null where it wrote none. */
function dynamics(performed: Performed, ...ids: string[]): (number | null)[] {
  return ids.map((id) => readable(performed.get(id)?.entry.ornamentDynamics ?? null));
}

/** A switch to the arpeggio's style at 0, then an arpeggio at 0 over `noteOrder`. */
const arpeggio = (noteOrder: string | null = null, date = 0): string =>
  '<style date="0" name.ref="orn style"/>' +
  `<ornament date="${String(date)}" name.ref="arpeggio" scale="2"` +
  `${noteOrder === null ? '' : ` note.order="${noteOrder}"`}/>`;

// PARITY.md §1, "A doubled note is struck once": the slots of the sequence are keys, not notes.
describe('pass one: unisons share a slot', () => {
  it('strikes a note doubled across two parts once, and spreads the keys, not the notes', () => {
    const performed = passOne({
      parts: [note('a1', 0, 60) + note('a2', 0, 67), note('b1', 0, 60) + note('b2', 0, 64)],
      ornaments: arpeggio(),
    });
    // three keys (60, 64, 67) over the frame, as if the 60 were written once
    expect(offsets(performed, 'a1', 'b1', 'b2', 'a2')).toEqual([-22, -22, 0, 22]);
    expect(dynamics(performed, 'a1', 'b1', 'a2')).toEqual([-2, -2, 2]);
  });

  it('strikes a note doubled within one part once', () => {
    const performed = passOne({
      parts: [note('low', 0, 41) + note('held', 0, 41) + note('high', 0, 65)],
      ornaments: arpeggio(),
    });
    expect(offsets(performed, 'low', 'held', 'high')).toEqual([-22, -22, 22]);
  });

  it('keeps the unison together in a descending arpeggio', () => {
    const performed = passOne({
      parts: [note('a1', 0, 72), note('b1', 0, 72) + note('b2', 0, 60)],
      ornaments: arpeggio('descending pitch'),
    });
    expect(offsets(performed, 'a1', 'b1', 'b2')).toEqual([-22, -22, 22]);
  });

  it('puts two listed notes of one key in the slot of the first, written once each', () => {
    const performed = passOne({
      parts: [note('a', 0, 60) + note('b', 0, 64), note('c', 0, 60) + note('d', 0, 67)],
      ornaments: arpeggio('#b #a #d #c'),
    });
    expect(offsets(performed, 'b', 'a', 'c', 'd')).toEqual([-22, 0, 0, 22]);
    expect(dynamics(performed, 'a', 'c')).toEqual([0, 0]);
  });

  it('brings the unison partner an id list leaves out into the named note’s slot', () => {
    const performed = passOne({
      parts: [note('a', 0, 60) + note('b', 0, 64), note('c', 0, 60)],
      ornaments: arpeggio('#b #a'),
    });
    expect(offsets(performed, 'b', 'a', 'c')).toEqual([-22, 22, 22]);
    expect(dynamics(performed, 'c')).toEqual([2]);
  });

  it('does not join notes of one pitch at different dates', () => {
    const performed = passOne({
      parts: [note('a', 0, 60) + note('b', 960, 60) + note('c', 0, 64)],
      ornaments: arpeggio('#a #c #b'),
    });
    expect(offsets(performed, 'a', 'c', 'b')).toEqual([-22, 0, 22]);
  });

  it('keeps a later note a silent part lends the pool apart from a unison at the date', () => {
    // A part with no note at 0 contributes its next one, its 60 at 960, to the pool at 0: a key
    // of its own, as in the reference.
    const performed = passOne({
      parts: [note('a1', 0, 60) + note('a2', 0, 64), note('b1', 960, 60)],
      ornaments: arpeggio(),
    });
    const [a1, b1, a2] = offsets(performed, 'a1', 'b1', 'a2');
    expect(a1).not.toEqual(b1);
    expect([a1, b1, a2].toSorted((x, y) => (x ?? NaN) - (y ?? NaN))).toEqual([-22, 0, 22]);
  });

  it('leaves each note with no readable pitch a slot of its own', () => {
    const performed = passOne({
      parts: [
        note('a', 0, 60) +
          note('b', 0, 64) +
          note('c', 0, 60) +
          note('odd', 0, null) +
          note('odd2', 0, null),
      ],
      ornaments: arpeggio('#a #odd #b #odd2 #c'),
    });
    // keys: a+c, odd, b, odd2
    const [a, c, odd, odd2] = offsets(performed, 'a', 'c', 'odd', 'odd2');
    expect([a, c, odd2]).toEqual([-22, -22, 22]);
    expect(odd).not.toEqual(odd2);
  });
});

describe('pass one: the notes an ornament spreads', () => {
  it('follows an id list across dates, over pitch and date', () => {
    const performed = passOne({
      parts: [note('a', 0, 72) + note('b', 960, 60) + note('c', 1920, 64)],
      ornaments: arpeggio('#c #a #b'),
    });
    expect(offsets(performed, 'c', 'a', 'b')).toEqual([-22, 0, 22]);
    expect(dynamics(performed, 'c', 'b')).toEqual([-2, 2]);
  });

  it('passes over a listed id that names no note', () => {
    const performed = passOne({
      parts: [note('a', 0, 60) + note('b', 0, 64)],
      ornaments: arpeggio('#a #ghost #b'),
    });
    expect(offsets(performed, 'a', 'b')).toEqual([-22, 22]);
  });

  it('orders by ascending pitch by default and for "ascending pitch"', () => {
    for (const order of [null, 'ascending pitch']) {
      const performed = passOne({
        parts: [note('high', 0, 72) + note('low', 0, 60)],
        ornaments: arpeggio(order),
      });
      expect(offsets(performed, 'low', 'high')).toEqual([-22, 22]);
    }
  });
});

describe('pass one: the ornaments it passes over', () => {
  const lone = { parts: [note('n1', 0, 60)] };

  it('passes over every ornament where no header defines the style', () => {
    const performed = passOne({ ...lone, ornaments: arpeggio(), globalHeader: '' });
    expect([offsets(performed, 'n1'), dynamics(performed, 'n1')]).toEqual([[null], [null]]);
  });

  it('passes over an ornament before any style switch', () => {
    const performed = passOne({
      parts: [note('early', 0, 60) + note('late', 960, 60)],
      ornaments:
        '<ornament date="0" name.ref="arpeggio" scale="2"/><style date="480" name.ref="orn style"/>' +
        '<ornament date="960" name.ref="arpeggio" scale="2"/>',
      where: 'part',
    });
    expect(offsets(performed, 'early', 'late')).toEqual([null, 22]);
  });

  it.each([
    [
      'a switch to a style no header defines',
      '<style date="0" name.ref="no such style"/><ornament date="0" name.ref="arpeggio" scale="2"/>',
    ],
    [
      'a name.ref no ornamentDef has',
      '<style date="0" name.ref="orn style"/><ornament date="0" name.ref="nosuchdef" scale="2"/>',
    ],
    ['no note at or after its date', arpeggio(null, 9600)],
  ])('passes over an ornament under %s', (_, ornaments) => {
    expect(offsets(passOne({ ...lone, ornaments, where: 'part' }), 'n1')).toEqual([null]);
  });

  it('looks a part map’s style up in the global header where the part’s lacks it', () => {
    const performed = passOne({
      parts: [note('n1', 0, 60) + note('n2', 0, 64)],
      ornaments: arpeggio(),
      where: 'part',
      partHeader: '<ornamentationStyles/>',
    });
    expect(offsets(performed, 'n1', 'n2')).toEqual([-22, 22]);
  });
});

// PARITY.md D6: an ornament carrying anything of v3 leaves the v2 path, whether or not it can
// generate notes.
describe('pass one: the generation an ornament is read in', () => {
  const triad = { parts: [note('n1', 0, 60) + note('n2', 0, 64) + note('n3', 0, 67)] };
  const v3 = (noteOrder: string) =>
    '<style date="0" name.ref="orn style"/>' +
    `<ornament date="0" name.ref="arpeggio" scale="2" noteid="#n1"${noteOrder}>` +
    '<note xml:id="aux" interval.chromatic="1"/></ornament>';

  it('writes no v2 marker for a v3 ornament with no sequence to play, and generates nothing', () => {
    const performed = passOne({ ...triad, ornaments: v3(' repetitions="3"'), where: 'part' });
    expect([...performed.keys()]).toEqual(['n1', 'n2', 'n3']);
    expect(offsets(performed, 'n1', 'n2', 'n3')).toEqual([null, null, null]);
    expect(dynamics(performed, 'n1', 'n2', 'n3')).toEqual([null, null, null]);
  });

  it('generates the pool note for a v3 ornament that names a sequence', () => {
    const performed = passOne({ ...triad, ornaments: v3(' note.order="[ #aux ] #n1"') });
    const pitches = [...performed.values()].map((n) => n.entry.midiPitch);
    expect(performed.size).toBe(4);
    expect(new Set(pitches)).toEqual(new Set([60, 61, 64, 67]));
    expect(offsets(performed, 'n2', 'n3')).toEqual([null, null]);
  });
});
