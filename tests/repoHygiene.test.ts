/**
 * Repository hygiene: properties of the source files rather than of what they compute.
 *
 * The first rule, no NUL bytes, exists because `src/comparison/diff.ts` shipped with two raw
 * NUL bytes in it — a separator written as the character instead of as the `\u0000` escape —
 * and that one byte made the whole file binary to the tools this project is reviewed with:
 *
 * - `git diff` and `git show` reported `Bin 21151 bytes` and no lines, so 537 lines went
 *   through two cuts and a wave gate without ever appearing in a reviewable diff;
 * - `grep` and `rg` skipped it in silence — exit 1, no output, not even a "binary file
 *   matches" line — so a sweep over `src/comparison/**` came back clean having never read it;
 * - `file` called it `data`.
 *
 * The failure mode is that nothing complains. Every other guard in this suite catches a wrong
 * answer, and a wrong answer announces itself; this one catches a file that quietly stops
 * being reviewable.
 *
 * The perimeter is every tracked directory the project's own text lives in, documents
 * included: they are reviewed the same way the code is, and a NUL makes them just as
 * unreadable. Fixture directories stay out, because the MIDI references under
 * `tests/integration/fixtures/**` are legitimately binary — they are byte-for-byte comparison
 * targets, and a NUL is what a MIDI file is made of.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file under `directory`, depth first, skipping the binary-by-design corners. */
function walk(directory: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    // `fixtures*` holds byte-comparison targets — MIDI, and whatever a future parity check
    // needs. Matched by prefix: `fixtures-v3` and `fixtures-layers-to-staffs` are the same
    // kind of directory and an exact match misses both.
    // A dotfile here is never source. `.DS_Store` is the one that actually turns up — Finder
    // writes it into any directory it displays, it is full of NULs, and it is gitignored, so
    // without this the suite fails on a file git cannot even see.
    if (entry.startsWith('fixtures') || entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...walk(path));
    else found.push(path);
  }
  return found;
}

describe('no source file is binary to git and grep', () => {
  const files = [
    ...walk(join(ROOT, 'src')),
    ...walk(join(ROOT, 'tests')),
    ...walk(join(ROOT, 'docs')),
    join(ROOT, 'README.md'),
  ];

  it('finds no raw NUL byte under src/ or tests/', () => {
    const offenders: string[] = [];
    for (const path of files) {
      const bytes = readFileSync(path);
      const at = bytes.indexOf(0);
      if (at < 0) continue;
      // Report the line, because "this file has a NUL somewhere" is not actionable and the
      // failure will be read by someone who has just been told their file is invisible.
      const line = bytes.subarray(0, at).toString('utf-8').split('\n').length;
      offenders.push(
        `${relative(ROOT, path)}:${String(line)} — write it as the \\u0000 ESCAPE, never as the ` +
          'character; see clustering.ts and diff.ts for the same separator done right',
      );
    }
    expect(offenders).toEqual([]);
  });

  it('is non-vacuous: it really did read the files, including the one that had it', () => {
    // A walk that silently found nothing would pass the test above for the wrong reason.
    expect(files.length).toBeGreaterThan(150);
    const walked = files.map((path) => relative(ROOT, path));
    expect(walked).toContain('src/comparison/diff.ts');
    // The widened perimeter, named file by file so a future narrowing fails here.
    expect(walked).toContain('docs/comparison.md');
    expect(walked).toContain('docs/equivalence.md');
    expect(walked).toContain('docs/README.md');
    expect(walked).toContain('README.md');
    // …and the byte-comparison fixtures stay out, by prefix rather than by exact name.
    expect(walked.some((path) => path.includes('fixtures-v3'))).toBe(false);
    expect(walked.some((path) => path.includes('fixtures-layers-to-staffs'))).toBe(false);
    expect(walked.some((path) => path.includes('tests/integration/fixtures/'))).toBe(false);
    // …and the check itself detects a NUL when there is one to detect.
    expect(Buffer.from('a\u0000b', 'utf-8').indexOf(0)).toBe(1);
  });
});

/**
 * The second group keeps the root documents from rotting. `ARCHITECTURE.md` is cited by rule ID
 * from all over the tree, so a renamed or deleted rule leaves citations pointing at nothing; a
 * line reference goes stale with the next edit to the file it points into; a path goes stale
 * with the next move. None of those fails anything else, so they are checked here.
 */
describe('the root documents stay current', () => {
  const read = (name: string): string => readFileSync(join(ROOT, name), 'utf-8');
  const architecture = read('ARCHITECTURE.md');
  const rootDocuments = ['ARCHITECTURE.md', 'AGENTS.md'] as const;

  /** `RULE M1 (dependency direction).` opens a live rule; `| M5a | ... |` is a retired row. */
  const live = [...architecture.matchAll(/^RULE ([A-Z]+[0-9]+[a-z]?) \(/gm)].map((m) => m[1]!);
  const retired = [...architecture.matchAll(/^\|\s*([A-Z]+[0-9]+[a-z]?)\s*\|/gm)].map((m) => m[1]!);
  const defined = new Set([...live, ...retired]);

  /** Every file whose text may cite a rule: the source, the tests, and the prose around them. */
  const citing = [
    ...walk(join(ROOT, 'src')),
    ...walk(join(ROOT, 'tests')),
    ...walk(join(ROOT, 'docs')),
    ...walk(join(ROOT, 'scripts')),
    ...['eslint.config.js', 'vitest.config.ts', 'README.md', 'PARITY.md', 'AGENTS.md'].map((name) =>
      join(ROOT, name),
    ),
  ];
  const citations = citing.flatMap((path) =>
    [...readFileSync(path, 'utf-8').matchAll(/RULE ([A-Z]+[0-9]+[a-z]?)/g)].map((m) => ({
      id: m[1]!,
      file: relative(ROOT, path),
    })),
  );

  it('carry no line references', () => {
    const offenders = rootDocuments.flatMap((name) =>
      read(name)
        .split('\n')
        .flatMap((line, index) =>
          /\.ts:\d+/.test(line) ? [`${name}:${String(index + 1)}: ${line.trim()}`] : [],
        ),
    );
    expect(offenders).toEqual([]);
  });

  it('resolve every cited rule ID to a live rule or a retired row of ARCHITECTURE.md', () => {
    const unresolved = citations
      .filter(({ id }) => !defined.has(id))
      .map(({ id, file }) => `RULE ${id} in ${file}`);
    expect(unresolved).toEqual([]);
  });

  it('define each rule ID once', () => {
    const all = [...live, ...retired];
    expect(all.filter((id, index) => all.indexOf(id) !== index)).toEqual([]);
  });

  it('cite only paths that exist', () => {
    const missing = rootDocuments.flatMap((name) =>
      [...read(name).matchAll(/\b(?:src|tests|scripts)\/[A-Za-z0-9_./*-]*/g)]
        // A glob or a directory names the longest prefix that must exist.
        .map((m) => m[0].split('*')[0]!.replace(/[./]+$/, ''))
        .filter((path) => !existsSync(join(ROOT, path)))
        .map((path) => `${name}: ${path}`),
    );
    expect(missing).toEqual([]);
  });

  it('are cited by rule ID, never by section number, which moves when a section does', () => {
    const offenders = citing
      .filter((path) => /ARCHITECTURE(?:\.md)? §/.test(readFileSync(path, 'utf-8')))
      .map((path) => relative(ROOT, path));
    expect(offenders).toEqual([]);
  });

  it('is non-vacuous: it found rules, citations and paths to check', () => {
    expect(live).toContain('M1');
    expect(live).toContain('F1');
    expect(retired).toContain('M5a');
    expect(new Set(citations.map(({ file }) => file))).toContain('eslint.config.js');
    expect(citations.map(({ id }) => id)).toContain('N2a');
    expect(architecture).toContain('src/mpm/names.ts');
    // …and each pattern detects what it is for.
    expect(/\.ts:\d+/.test('see Performance.ts:537')).toBe(true);
    expect(defined.has('Z9')).toBe(false);
  });
});

/**
 * RULE M4: nothing in `src/` is imported for its side effects alone. vitest does not tree-shake,
 * so a module that registers itself on import works here and silently drops out of a bundle
 * built with `treeshake.moduleSideEffects: false`. The bundle is the evidence and needs a
 * bundler; what this suite can hold is the invariant behind it.
 */
describe('no module is imported for its side effects alone', () => {
  it('leaves package.json with no sideEffects field to maintain', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(pkg).not.toHaveProperty('sideEffects');
  });

  it('finds no bare import in src/', () => {
    const offenders = walk(join(ROOT, 'src'))
      .filter((path) => path.endsWith('.ts'))
      .filter((path) => /^import\s+['"]/m.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path));
    expect(offenders).toEqual([]);
  });
});
