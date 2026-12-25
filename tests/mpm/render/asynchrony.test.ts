import { describe, it, expect } from 'vitest';
import { at } from '../../support/at.js';
import { seedPerformance, type PerformedNote } from '../../../src/mpm/render/performedNotes.js';
import {
  asynchronyNotes,
  readAsynchronySpans,
  type AsynchronySpan,
} from '../../../src/mpm/render/asynchrony.js';
import { mapRecordOf } from '../../support/documents.js';
import { entryRow } from '../../support/msmMaps.js';

/** A seeded row of one `<note>` dated `date`, timed at `ms` to `msEnd`, carrying `attributes`. */
function timed(
  date: number,
  ms: number,
  msEnd: number,
  attributes: Record<string, string> = {},
): PerformedNote {
  const row = entryRow(
    { ...attributes, 'milliseconds.date': String(ms), 'milliseconds.date.end': String(msEnd) },
    'note',
    date,
  );
  return at(seedPerformance([row]), 0);
}

function span(startDate: number, endDate: number, offset: number, id = 'as'): AsynchronySpan {
  return { startDate, endDate, offset, id };
}

describe('asynchronyNotes', () => {
  it('leaves every row as it was with no span', () => {
    const rows = [timed(0, 0, 300, { duration: '360' })];
    expect(asynchronyNotes(rows, [])).toEqual(rows);
  });

  it('shifts the onset and an end in the same span, recording the span once', () => {
    const row = at(
      asynchronyNotes([timed(0, 100, 300, { duration: '360' })], [span(0, 720, 20)]),
      0,
    );
    expect(row.millisecondsDate).toEqual(120);
    expect(row.millisecondsDateEnd).toEqual(320);
    expect(row.modified).toBe('as');
  });

  it('floors the onset at 0 and the end one millisecond past the onset', () => {
    const row = at(
      asynchronyNotes([timed(0, 10, 40, { duration: '360' })], [span(0, 720, -50)]),
      0,
    );
    expect(row.millisecondsDate).toEqual(0);
    expect(row.millisecondsDateEnd).toEqual(1);
  });

  it('shifts an end in a later span by that span, from the onset that span gave none', () => {
    const row = at(
      asynchronyNotes(
        [timed(0, 100, 900, { duration: '1080' })],
        [span(0, 720, 20, 'a1'), span(720, Number.MAX_VALUE, -850, 'a2')],
      ),
      0,
    );
    expect(row.millisecondsDate).toEqual(120);
    // 900 - 850 = 50, floored at 0 + 1 rather than at the onset the first span gave
    expect(row.millisecondsDateEnd).toEqual(50);
    expect(row.modified).toBe('a1 a2');
  });

  it('shifts the onset alone of a row without a duration, and only by its own span', () => {
    const [bare, later] = asynchronyNotes(
      [timed(0, 100, 300), timed(720, 600, 900)],
      [span(0, 720, 20), span(720, Number.MAX_VALUE, 5)],
    );
    expect(bare?.millisecondsDate).toEqual(120);
    expect(bare?.millisecondsDateEnd).toEqual(300);
    expect(later?.millisecondsDate).toEqual(605);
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

describe('readAsynchronySpans', () => {
  it('spans each entry to the next, the last to the end, with its offset and id', () => {
    const spans = readAsynchronySpans(
      mapRecordOf(
        '<asynchronyMap><asynchrony date="720" milliseconds.offset="20" xml:id="b"/>' +
          '<asynchrony date="0" milliseconds.offset="-10" xml:id="a"/></asynchronyMap>',
      ),
    );
    expect(spans).toEqual([
      { startDate: 0, endDate: 720, offset: -10, id: 'a' },
      { startDate: 720, endDate: Number.MAX_VALUE, offset: 20, id: 'b' },
    ]);
  });

  it('gives an entry without an offset no span: the one before runs on', () => {
    const spans = readAsynchronySpans(
      mapRecordOf(
        '<asynchronyMap><asynchrony date="0" milliseconds.offset="10" xml:id="a"/>' +
          '<style date="360" name.ref="s"/><asynchrony date="480"/>' +
          '<asynchrony date="600" milliseconds.offset="x"/>' +
          '<asynchrony date="720" milliseconds.offset="20" xml:id="b"/></asynchronyMap>',
      ),
    );
    expect(spans).toEqual([
      { startDate: 0, endDate: 720, offset: 10, id: 'a' },
      { startDate: 720, endDate: Number.MAX_VALUE, offset: 20, id: 'b' },
    ]);
  });
});

describe('asynchronyNotes over a map of several spans', () => {
  it('shifts each row by the span its onset falls in', () => {
    const spans = readAsynchronySpans(
      mapRecordOf(
        '<asynchronyMap><asynchrony date="0" milliseconds.offset="10"/>' +
          '<asynchrony date="720" milliseconds.offset="20"/></asynchronyMap>',
      ),
    );
    const [first, second] = asynchronyNotes(
      [timed(0, 100, 200, { duration: '360' }), timed(720, 300, 400, { duration: '360' })],
      spans,
    );
    expect([first?.millisecondsDate, first?.millisecondsDateEnd]).toEqual([110, 210]);
    expect([second?.millisecondsDate, second?.millisecondsDateEnd]).toEqual([320, 420]);
  });
});
