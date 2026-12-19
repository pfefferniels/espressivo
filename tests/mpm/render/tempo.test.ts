import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import { TempoMap } from '../../../src/mpm/elements/maps/TempoMap.js';
import {
  computed,
  readPerformedNote,
  seedPerformance,
  spelledAs,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';

const PPQ = 720;

/** A seeded row of one `<note>` dated `date` and carrying `attributes`. */
function seeded(date: number, attributes: Record<string, string> = {}): PerformedNote {
  const e = new Element('note');
  e.addAttribute(new Attribute('date', String(date)));
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  return at(seedPerformance([readPerformedNote(e, date)]), 0);
}

function tempoMap(...tempi: { date: number; bpm: string }[]): TempoMap {
  const map = TempoMap.createTempoMap();
  tempi.forEach(({ date, bpm }) => map.addTempo({ date, bpm, beatLength: 0.25 }));
  return map;
}

describe('TempoMap.renderTempo without a tempo map', () => {
  it('copies the performed dates as spelled, appending a missing end from the duration', () => {
    const [ended, lasting] = TempoMap.renderTempo(
      [seeded(0, { 'date.end': '77.0', duration: '100' }), seeded(100, { duration: '50.0' })],
      PPQ,
      null,
    );
    expect(ended?.millisecondsDate).toEqual(spelledAs('0'));
    expect(ended?.millisecondsDateEnd).toEqual(spelledAs('77.0'));
    expect(lasting?.dateEndPerf).toEqual(computed(150));
    expect(lasting?.millisecondsDateEnd).toEqual(computed(150));
    expect(lasting?.appended.slice(-3)).toEqual([
      'millisecondsDate',
      'dateEndPerf',
      'millisecondsDateEnd',
    ]);
  });
});

describe('TempoMap.renderTempo with an empty tempo map', () => {
  it('times at 100 bpm and takes the end from the duration alone, whatever end the row has', () => {
    const row = at(
      TempoMap.renderTempo([seeded(720, { 'date.end': '7200', duration: '360' })], PPQ, tempoMap()),
      0,
    );
    expect(row.millisecondsDate).toEqual(computed(600));
    expect(row.millisecondsDateEnd).toEqual(computed(900));
    expect(row.dateEndPerf).toEqual(spelledAs('7200'));
  });
});

describe('TempoMap.renderTempo', () => {
  it('times an end by the tempo whose span holds it, whichever tempo the onset fell under', () => {
    // 60 bpm in quarters at 720 ppq: 1000 ms a quarter from 720 on, 600 ms a quarter before
    const [crossing, inside] = TempoMap.renderTempo(
      [seeded(0, { 'date.end': '1440' }), seeded(360, { duration: '180' })],
      PPQ,
      tempoMap({ date: 0, bpm: '100' }, { date: 720, bpm: '60' }),
    );
    expect(crossing?.millisecondsDate).toEqual(computed(0));
    expect(crossing?.millisecondsDateEnd).toEqual(computed(600 + 1000));
    // resolved in the first span although an end past it was queued in front of it
    expect(inside?.millisecondsDate).toEqual(computed(300));
    expect(inside?.millisecondsDateEnd).toEqual(computed(450));
  });

  it('reads no instruction past the last row, and reports only what it reads', () => {
    const map = tempoMap({ date: 0, bpm: '100' }, { date: 1440, bpm: 'nosuch' });
    const heard = (rows: PerformedNote[]): string[] => {
      const diagnostics: string[] = [];
      TempoMap.renderTempo(rows, PPQ, map, (m) => diagnostics.push(m));
      return diagnostics;
    };
    expect(heard([seeded(0, { duration: '360' })])).toEqual([]);
    expect(heard([seeded(0, { duration: '360' }), seeded(2160)])).toHaveLength(1);
  });

  it('writes nothing to the rows it was given', () => {
    const row = seeded(0, { duration: '360' });
    const before = { ...row };
    TempoMap.renderTempo([row], PPQ, tempoMap({ date: 0, bpm: '100' }));
    expect(row).toEqual(before);
  });
});
