/**
 * The `@note.order` text rules of `src/mpm/read/ornament.ts`: how a text lists pool ids, and
 * when it is written in the v3 grammar. The attribute readings of an ornament and its
 * transformers are the record's, in `tests/mpm/record/ornament.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { hasV3NoteOrderGrammar, noteOrderList } from '../../../src/mpm/read/ornament.js';

describe('@note.order', () => {
  it.each([
    ['ascending pitch', ['ascending pitch']],
    [' descending pitch ', ['descending pitch']],
    ['ascending  pitch', ['ascending', 'pitch']],
    ['#n1 #n3', ['n1', 'n3']],
    ['n1 n1', ['n1', 'n1']],
    ['', ['']],
    ['#', ['']],
    ['# n1', ['', 'n1']],
  ] as const)('lists %j as %j', (text, list) => {
    expect(noteOrderList(text)).toEqual(list);
  });

  it.each([
    ['[n1 n2] n3', true],
    ['|: n1 n2 :|', true],
    ['#n1 #n2', false],
    ['ascending pitch', false],
  ] as const)('finds the v3 grammar in %j: %s', (text, v3) => {
    expect(hasV3NoteOrderGrammar(text)).toBe(v3);
  });
});
