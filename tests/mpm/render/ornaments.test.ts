/**
 * Pass one of ornamentation reads the style in scope as meico does: a part's ornamentation map
 * looks each `<style>` switch up afresh, the global map keeps the first style it finds. No
 * reference fixture switches styles twice in one ornamentation map.
 */
import { describe, it, expect } from 'vitest';
import { performMsmToData } from '../../../src/api/index.js';

const MSM = [
  '<?xml version="1.0"?>',
  '<msm title="t" pulsesPerQuarter="720"><global><dated /></global>',
  '<part name="P" number="1" midi.channel="0" midi.port="0"><dated><score>',
  '<note xml:id="low" date="720" duration="720" midi.pitch="60"/>',
  '<note xml:id="high" date="720" duration="720" midi.pitch="64"/>',
  '</score></dated></part></msm>',
].join('');

/** An ornamentation style named `name` whose `arp` ramps the velocity by ±`amount`. */
const style = (name: string, amount: number) =>
  `<styleDef name="${name}"><ornamentDef name="arp">` +
  `<dynamicsGradient transition.from="-${amount}" transition.to="${amount}"/>` +
  '</ornamentDef></styleDef>';

const STYLES = `<ornamentationStyles>${style('a', 1)}${style('b', 10)}</ornamentationStyles>`;

/** Switches to `first`, then to `second`, then one ascending `arp` over the chord. */
const map = (first: string, second: string) =>
  `<ornamentationMap><style date="0" name.ref="${first}"/><style date="360" name.ref="${second}"/>` +
  '<ornament date="720" name.ref="arp" scale="1" note.order="ascending pitch"/></ornamentationMap>';

/** The velocities of the two notes, low then high, with `ornaments` in the global or the part map. */
function velocities(where: 'global' | 'part', ornaments: string): number[] {
  const global = where === 'global' ? ornaments : '';
  const part = where === 'part' ? ornaments : '';
  const mpm = [
    '<?xml version="1.0"?><mpm xmlns="http://www.cemfi.de/mpm/ns/1.0">',
    `<performance name="p" pulsesPerQuarter="720"><global><header>${STYLES}</header>`,
    `<dated>${global}</dated></global>`,
    `<part name="P" number="1" midi.channel="0" midi.port="0"><header/><dated>${part}</dated></part>`,
    '</performance></mpm>',
  ].join('');
  return performMsmToData({ msm: MSM, mpm }).parts.flatMap((p) => p.notes.map((n) => n.velocity));
}

describe('the ornamentation style in scope', () => {
  it('in a part map is the last switch: each switch is looked up afresh', () => {
    expect(velocities('part', map('a', 'b'))).toEqual([90, 110]);
  });

  it('in a part map is none after a switch to a style the headers lack', () => {
    expect(velocities('part', map('a', 'missing'))).toEqual([100, 100]);
  });

  it('in the global map is the first style found: a later switch is not looked up', () => {
    expect(velocities('global', map('a', 'b'))).toEqual([99, 101]);
  });

  it('in the global map is found by a later switch where an earlier one found none', () => {
    expect(velocities('global', map('missing', 'b'))).toEqual([90, 110]);
  });
});
