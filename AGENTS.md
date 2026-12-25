# Working in espressivo

espressivo is a TypeScript port of Java meico (MEI, MSM and MPM to MIDI), plus an MPM expression
transform and an MPM comparison of its own. On valid input it must stay equivalent to meico: the
same XML by value and the same MIDI bytes (`docs/equivalence.md`). On broken input it follows its
own rule (RULE E1): never write NaN, never guess, skip the smallest piece possible, report it. How
Java reads a number or where it throws is no goal by itself.
`ARCHITECTURE.md` holds the gates, the layers and the design rules, cited as `RULE <ID>`;
`PARITY.md` holds every divergence from meico; `docs/comments.md` holds the comment rules. The
code rules below adapt [stlab/better-code-skills](https://github.com/stlab/better-code-skills).

## Commands and gates

- `npm run gate`: the equivalence suites against `tests/integration/fixtures/`. Iterate on it.
- `npm run verify`: build, test typecheck, strict and lint ratchets, `prettier --check`, full
  suite. Green before every commit.
- `npm run bench:check`: before and after any change to a rendering path (RULE I6).
- `npx vitest run <file> --maxWorkers=1`: one test file. In a worktree, symlink `node_modules`.
- The public API may break when the design needs it; the gates may not. Back every load-bearing
  claim with a negative control: break what it says matters and watch the gate go red.
- Never edit `tests/integration/fixtures/`. A deliberate difference from meico's output gets a
  `PARITY.md` entry in the same commit.

## Code

- Every exported function and type has a contract: a one-line summary, the preconditions a
  caller must meet, the postconditions it can observe, and its complexity when it is not O(1).
  If the contract is hard to state, fix the design first.
- No raw loop hides an algorithm. Use `src/prelude/` (`seq.ts`, `result.ts`, `option.ts`) or a
  named, contracted function; a plain for-each may stay.
- No incidental data structures: objects that point at each other by reference, index or id
  need one owner that maintains the invariant.
- No success-shaped defaults: no `?? 0`, no `[]` on a parse failure, no catch-log-continue.
  Absence that is a domain answer is `null` (RULE N1). Validate untrusted input at the facade
  (RULE E4); interior code relies on its preconditions.
- Values are regular and immutable. Do not return shared mutable state, and copy on storage
  unless ownership is unique. Mutation happens only inside RULE I1's boundaries; imports follow
  the layers of RULE M1.

## Tests

- Tests derive from contracts (RULE T1): postconditions, boundaries, empty and single cases;
  never precondition violations.
- Count work, not time (RULE T3); guard possible non-termination with a watchdog (RULE T2).
- A path no fixture reaches needs a test that fails when the change is reverted (RULE T4).

## Writing

- A comment adds precision or intuition, never a restatement (`docs/comments.md`).
- Rationale a maintainer needs goes in a `[knowledge]` note, written as a constraint and its
  reason: `// [knowledge] ...` in code, `<!-- [knowledge] ... -->` in Markdown.
- No history in comments or docs ("used to", "was", "no longer", "the lean pass"); the commit
  log carries it.
- No `path:line` references and no counts that rot (call sites, tests) in prose. Cite
  symbols, files and rule IDs; `tests/repoHygiene.test.ts` checks the root documents.
- State rules directly; no bold topic labels, no self-praise.

## Commits

- Conventional commits, as in `git log`: `feat(mpm): ...`, `fix(mei): ...`, `refactor(xml): ...`,
  `test: ...`, `docs: ...`, `ci: ...`. The subject states what is now true, in lower case; the
  body says why, and what evidence the gates gave. One logical change per commit; no version
  bump or `chore(release)` commit unless asked.
