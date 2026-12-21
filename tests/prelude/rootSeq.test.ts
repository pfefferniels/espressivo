import { describe, expect, it } from 'vitest';
import * as root from '../../src/index.js';
import * as seq from '../../src/prelude/seq.js';

describe('the package root', () => {
  it('exports every sequence helper the prelude exports, as the same function', () => {
    const names = Object.keys(seq);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(root[name as keyof typeof root], name).toBe(seq[name as keyof typeof seq]);
  });
});
