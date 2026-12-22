import type { MsmEntryRecord, MsmMapRecord } from '../../src/msm/record/document.js';
import { readMsmRecord } from '../../src/msm/record/xml.js';
import {
  performedNoteOf,
  type PerformedNote,
  type PerformedNotes,
} from '../../src/mpm/render/performedNotes.js';
import { tableOf } from '../../src/mpm/render/msmTables.js';
import { at } from './at.js';
import { okValue } from './result.js';

/**
 * MSM maps a test writes as text, read as the renderer reads them: through `readMsmRecord`, in
 * a part's `<dated>`. Each fails the test where the text does not read.
 */

/**
 * The map `<localName>entries</localName>`, the only map of a part's `<dated>`, as
 * `readMsmRecord` reads it. Precondition: `entries` is well-formed element content.
 * O(length of `entries`).
 */
export function msmMapOf(entries: string, localName = 'score'): MsmMapRecord {
  const record = okValue(
    readMsmRecord(
      '<msm title="t" pulsesPerQuarter="720"><global><dated/></global>' +
        `<part name="P" number="1"><dated><${localName}>${entries}</${localName}></dated></part></msm>`,
    ),
  );
  const dated = at(record.parts, 0, 'part').dated;
  if (dated === null) throw new Error('the part has no <dated>');
  return at(dated.maps, 0, 'map');
}

/** The one entry `entry`, as {@link msmMapOf} reads it in a `<score>`. O(length of `entry`). */
export function msmEntryOf(entry: string): MsmEntryRecord {
  return at(msmMapOf(entry).entries, 0, 'entry');
}

/**
 * The rows a render reads the map `<localName>entries</localName>` into before it seeds them:
 * a row per entry the map indexes, in its index order (`tableOf`). O(entries²) at worst.
 */
export function rowsOf(entries: string, localName = 'score'): PerformedNotes {
  return tableOf(msmMapOf(entries, localName), null, false).notes;
}

/**
 * `attributes`, written as an element's attribute list, each preceded by a space and its value
 * escaped. O(length of the values).
 */
export function attributeList(attributes: Readonly<Record<string, string>>): string {
  const escaped = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  return Object.entries(attributes)
    .map(([key, value]) => ` ${key}="${escaped(value)}"`)
    .join('');
}

/**
 * The row of one entry named `name`, dated `date` and carrying `attributes`, as a render reads
 * it (`performedNoteOf`), unseeded. O(attributes).
 */
export function entryRow(
  attributes: Readonly<Record<string, string>>,
  name = 'note',
  date = 0,
): PerformedNote {
  return performedNoteOf(
    msmEntryOf(`<${name} date="${String(date)}"${attributeList(attributes)}/>`),
    date,
  );
}
