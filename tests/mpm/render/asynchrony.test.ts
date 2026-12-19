import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { Attribute, Element } from '../../../src/xml/XomTypes.js';
import {
  computed,
  readPerformedNote,
  seedPerformance,
  type PerformedNote,
} from '../../../src/mpm/render/performedNotes.js';
import { asynchronyNotes, type AsynchronySpan } from '../../../src/mpm/render/asynchrony.js';

/** A seeded row of one `<note>` dated `date`, timed at `ms` to `msEnd`, carrying `attributes`. */
function timed(
  date: number,
  ms: number,
  msEnd: number,
  attributes: Record<string, string> = {},
): PerformedNote {
  const e = new Element('note');
  e.addAttribute(new Attribute('date', String(date)));
  Object.entries(attributes).forEach(([key, value]) => e.addAttribute(new Attribute(key, value)));
  e.addAttribute(new Attribute('milliseconds.date', String(ms)));
  e.addAttribute(new Attribute('milliseconds.date.end', String(msEnd)));
  return at(seedPerformance([readPerformedNote(e, date)]), 0);
}

function span(startDate: number, endDate: number, offset: number, id = 'as'): AsynchronySpan {
  return { startDate, endDate, offset, id };
}

describe('asynchronyNotes', () => {
  it('leaves every row as it was with no span', () => {
    const rows = [timed(0, 0, 300, { duration: '360' })];
    expect(asynchronyNotes(rows, [])).toEqual(rows);
  });

  it('shifts the onset and an end in the same span, in place, recording the span once', () => {
    const row = at(
      asynchronyNotes([timed(0, 100, 300, { duration: '360' })], [span(0, 720, 20)]),
      0,
    );
    expect(row.millisecondsDate).toEqual(computed(120));
    expect(row.millisecondsDateEnd).toEqual(computed(320));
    expect(row.modified).toBe('as');
    expect(row.appended).toEqual(timed(0, 100, 300, { duration: '360' }).appended);
  });

  it('floors the onset at 0 and the end one millisecond past the onset', () => {
    const row = at(
      asynchronyNotes([timed(0, 10, 40, { duration: '360' })], [span(0, 720, -50)]),
      0,
    );
    expect(row.millisecondsDate).toEqual(computed(0));
    expect(row.millisecondsDateEnd).toEqual(computed(1));
  });

  it('shifts an end in a later span by that span, from the onset that span gave none', () => {
    const row = at(
      asynchronyNotes(
        [timed(0, 100, 900, { duration: '1080' })],
        [span(0, 720, 20, 'a1'), span(720, Number.MAX_VALUE, -850, 'a2')],
      ),
      0,
    );
    expect(row.millisecondsDate).toEqual(computed(120));
    // 900 - 850 = 50, floored at 0 + 1 rather than at the onset the first span gave
    expect(row.millisecondsDateEnd).toEqual(computed(50));
    expect(row.modified).toBe('a1 a2');
  });

  it('shifts the onset alone of a row without a duration, and only by its own span', () => {
    const [bare, later] = asynchronyNotes(
      [timed(0, 100, 300), timed(720, 600, 900)],
      [span(0, 720, 20), span(720, Number.MAX_VALUE, 5)],
    );
    expect(bare?.millisecondsDate).toEqual(computed(120));
    expect(bare?.millisecondsDateEnd).toEqual(computed(300));
    expect(later?.millisecondsDate).toEqual(computed(605));
  });

  it('records no id where the span has none', () => {
    const row = at(asynchronyNotes([timed(0, 100, 300)], [span(0, 720, 20, '')]), 0);
    expect(row.modified).toBe('');
  });

  it('writes nothing to the rows it was given', () => {
    const row = timed(0, 100, 300, { duration: '360' });
    const before = { ...row };
    asynchronyNotes([row], [span(0, 720, 20)]);
    expect(row).toEqual(before);
  });
});
