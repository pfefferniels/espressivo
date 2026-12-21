import { describe, expect, it } from 'vitest';
import * as root from '../../src/index.js';
import * as tree from '../../src/xml/tree.js';
import { prettyXml } from '../../src/xml/prettyPrint.js';

describe('the package root', () => {
  it('exports every tree helper and the pretty printer, as the same functions', () => {
    const names = Object.keys(tree);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(root[name as keyof typeof root], name).toBe(tree[name as keyof typeof tree]);
    expect(root.prettyXml).toBe(prettyXml);
  });
});
