/**
 * What every reader of a map shares: the entries in the order the renderer walks them, the
 * style in scope at each, where each instruction's span ends, and how a level resolves.
 */
import { elementAt, scanl, type Report } from '../../prelude/index.js';
import type { InstructionRecord, MapRecord } from '../record/document.js';
import { levelText } from '../../fields/read.js';
import {
  orderedEntriesOf,
  resolveLevel,
  styleNamesOf,
  type LevelDomain,
  type OrderedEntry,
} from '../record/view.js';
import type { RenderScope } from './scope.js';

/** A map's entries as the renderer walks them, and the style name in scope at each. */
export interface MapReading {
  readonly entries: readonly OrderedEntry[];
  readonly styleNames: readonly (string | null)[];
}

/** {@link MapReading} of `map`. O(entries²), the order's insertion. */
export function mapReadingOf(map: MapRecord): MapReading {
  const entries = orderedEntriesOf(map);
  return { entries, styleNames: styleNamesOf(entries) };
}

/**
 * Per entry, the date of the next entry of kind `kind` after it, `Number.MAX_VALUE` where none
 * follows: where an instruction of that kind stops being in force. O(entries).
 */
export function nextDatesOf(
  entries: readonly OrderedEntry[],
  kind: InstructionRecord['kind'],
): readonly number[] {
  const following = scanl([...entries].reverse(), Number.MAX_VALUE, (next, entry) =>
    entry.instruction.kind === kind ? entry.date : next,
  );
  return entries.map((_entry, index) =>
    elementAt(following, entries.length - 1 - index, 'the next date of a kind'),
  );
}

/** The message a level no definition and no number spells is reported with, by domain. */
const UNRESOLVED: Readonly<Record<LevelDomain, (text: string) => string>> = {
  tempo: (text) =>
    `Failed to convert tempo string "${text}" to double. No tempoDef, no number format.`,
  dynamics: (text) => `Failed to convert dynamics string "${text}" to double.`,
};

/**
 * The number a level attribute (`@bpm`, `@volume`, `@transition.to`) stands for under the style
 * named `styleName`: the value of the definition it names, else its text as a number, else 100,
 * reported (`numericBpmValue`, `numericDynamicsValue`).
 *
 * Precondition: `field` is present. O(definitions).
 */
export function levelValue(
  field: number | string,
  domain: LevelDomain,
  styleName: string | null,
  scope: RenderScope,
  report: Report,
): number {
  const text = levelText(field);
  const reading = resolveLevel(text, domain, styleName, scope.environment, scope.global);
  if (reading.kind !== 'unresolvable') return reading.value;
  report(UNRESOLVED[domain](text));
  return 100.0;
}
