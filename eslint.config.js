import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettierConfig from 'eslint-config-prettier';
import importPlugin from 'eslint-plugin-import';

/**
 * Flat ESLint config for meico-ts.
 *
 * Baseline: typescript-eslint `strict` + `stylistic` (non-type-checked presets), plus
 * type-aware rules enabled one by one, over `src/` only (ARCHITECTURE.md RULE N6). The presets
 * stay non-type-checked because N6 rejects the type-checked presets: hundreds of findings over
 * parity-frozen code would drown the gate.
 *
 * ARCHITECTURE.md RULE M1 is enforced at the bottom of this file: `import/no-cycle` for the
 * cycle ban, and per-layer `no-restricted-imports` zones for the dependency directions. Both
 * sit at zero violations and exist so the tree cannot drift back.
 *
 * Formatting is Prettier's job alone; `prettierConfig` must stay last so it can
 * switch off every stylistic rule that would fight the formatter.
 */

/**
 * RULE M1's table, as data. Each entry says: files under `layer` may not import from any
 * of `forbidden`. `typeOk` marks the one direction RULE M1 permits as `import type` — the MSM
 * layer names `Performance` in `Msm.exportExpressiveMidi`'s signature, and a type import is
 * erased before it can become a module edge.
 *
 * Globs match the import *specifier*, which is always relative here, so `**` has to absorb
 * the leading `../`. `src/mei/**` is the top interior layer of the renderer, so everything
 * below it is fair game for the converter; its only entry is the reverse guard below.
 *
 * An `expression` glob appears in every renderer zone for the REVERSE direction: the expression
 * transform sits above the whole renderer and reads the MPM record, so no renderer module may
 * reach up into it. Fencing only the downward direction would leave the new layer half-enforced — the
 * edge count is zero today, and these entries are what keeps it there.
 *
 * A `comparison` glob appears in every zone below it for the same reason, the `expression` zone
 * included: the comparison module sits above the expression
 * transform, which it reads for the forward scale-space maps and nothing else.
 *
 * `src/mpm/record/**` and six modules of `src/mpm/read/**` are what expression and comparison
 * may import under `src/mpm/`: the MPM record and the value rules of the raw, non-mutating MPM
 * readers. The `read` and `record` zones come after the `mpm` zone, so that for their files they
 * replace the `mpm` zone's rule rather than adding to it, and let them import leaves,
 * `src/mpm/names.ts` and, for the record, the raw readers only.
 */
const LAYER_ZONES = [
  {
    layer: 'leaves',
    files: [
      'src/prelude/**/*.ts',
      'src/xml/**/*.ts',
      'src/fields/**/*.ts',
      'src/music/**/*.ts',
      'src/supplementary/**/*.ts',
      'src/version.ts',
    ],
    forbidden: [
      '**/midi/**',
      '**/msm/**',
      '**/mpm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/expression/**',
      '**/comparison/**',
    ],
    why: 'L0/L1 leaf modules import nothing from a higher layer, the expression transform and the comparison module at the top of the tree included (ARCHITECTURE.md RULE M1).',
  },
  {
    layer: 'midi',
    files: ['src/midi/**/*.ts'],
    forbidden: [
      '**/msm/**',
      '**/mpm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/expression/**',
      '**/comparison/**',
    ],
    why: 'src/midi/** is L2 and must not know about MSM, MPM, MEI, or the two document layers above them (RULE M1).',
  },
  {
    layer: 'msm',
    files: ['src/msm/**/*.ts'],
    forbidden: ['**/mpm/**', '**/mei/**', '**/musicxml/**', '**/expression/**', '**/comparison/**'],
    typeOk: true,
    why: 'src/msm/** is L3: MPM, MEI, the expression transform and the comparison module are above it, so only `import type` may cross (RULE M1).',
  },
  {
    layer: 'msmRecord',
    files: ['src/msm/record/**/*.ts'],
    // The MSM record and its XML adapter sit on the leaves alone, by the `record` zone's
    // gitignore idiom: `../*` is the rest of `src/msm/`, `!../..` re-includes the source root.
    // Verified by negative control: `../Msm.js`, `../../midi/Midi.js` and
    // `../../mpm/names.js` error while `../../xml/XomTypes.js` and `../../fields/fields.js` pass.
    forbidden: [
      '../*',
      '!../record',
      '!../record/*',
      '!../..',
      '**/api/**',
      '**/midi/**',
      '**/mpm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/expression/**',
      '**/comparison/**',
    ],
    why:
      'src/msm/record/** is the MSM record and its XML adapter, shared by the renderer, the ' +
      'MIDI export and the facades: it imports the leaves and nothing else (ARCHITECTURE.md ' +
      'RULE M1).',
  },
  {
    layer: 'mpm',
    files: ['src/mpm/**/*.ts'],
    forbidden: ['**/mei/**', '**/musicxml/**', '**/expression/**', '**/comparison/**'],
    why: 'src/mpm/** is L4 and must not import the MEI layer or the two document layers above it (RULE M1/M2).',
  },
  {
    layer: 'read',
    files: ['src/mpm/read/**/*.ts'],
    // The specifiers are relative to `src/mpm/read/`, so `../*` is everything one level up — the
    // renderer's `Mpm.ts`, `elements/`, `render/` and the rest of `src/mpm/` — and it also
    // excludes `../..`, the source root, as a directory. The negations re-include `names.ts` and
    // the source root, and the globs after them re-exclude every non-leaf directory under it.
    // gitignore semantics, as in the `comparison` zone below: a file under an excluded directory
    // cannot be re-included, which is why `!../..` comes before the per-layer exclusions.
    // Verified by negative control: `../Mpm.js`, `../elements/Part.js`, `../../midi/Midi.js` and
    // `../../expression/edits.js` error while `../names.js`, `../../xml/tree.js` and
    // `../../prelude/index.js` pass.
    forbidden: [
      '../*',
      '!../names.js',
      '!../..',
      '**/api/**',
      '**/midi/**',
      '**/msm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/expression/**',
      '**/comparison/**',
      '**/mpm/**',
      '!**/mpm/names.js',
      '!**/mpm/read',
      '!**/mpm/read/*',
      '!**/msm/record',
      '!**/msm/record/*',
    ],
    why:
      'src/mpm/read/** is the raw MPM reader layer shared by the renderer, the expression ' +
      'transform and the comparison: it may import the leaves, the MPM name constants and the ' +
      'MSM record, and nothing else. A renderer class here would bring the mutating def parsers ' +
      'of `new Mpm(text)` into every reader above it (ARCHITECTURE.md RULE M1).',
  },
  {
    layer: 'record',
    files: ['src/mpm/record/**/*.ts'],
    // The MPM record and its XML adapter sit on the raw readers: the zone is the `read` zone's,
    // with `read/` itself re-included, by the same gitignore idiom. Verified by negative
    // control: `../Mpm.js`, `../elements/Part.js` and `../../expression/edits.js` error while
    // `../read/temporalValue.js`, `../names.js` and `../../xml/attributeTable.js` pass.
    forbidden: [
      '../*',
      '!../names.js',
      '!../read',
      '!../read/*',
      '!../..',
      '**/api/**',
      '**/midi/**',
      '**/msm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/expression/**',
      '**/comparison/**',
      '**/mpm/**',
      '!**/mpm/names.js',
      '!**/mpm/read',
      '!**/mpm/read/*',
      '!**/mpm/record',
      '!**/mpm/record/*',
    ],
    why:
      'src/mpm/record/** is the MPM record and its XML adapter, shared by the renderer, the ' +
      'expression transform and the comparison: it may import the leaves, the MPM name ' +
      'constants and the raw readers in src/mpm/read/**, and nothing else (ARCHITECTURE.md ' +
      'RULE M1).',
  },
  {
    layer: 'mei',
    files: ['src/mei/**/*.ts'],
    forbidden: ['**/expression/**', '**/comparison/**'],
    why: "src/mei/** is the renderer's top interior layer, still below the expression transform and the comparison module.",
  },
  {
    layer: 'expression',
    files: ['src/expression/**/*.ts'],
    // Negated last, gitignore-style, by the comparison zone's staircase: everything under
    // `src/mpm/` is forbidden EXCEPT `names.ts`, the MPM vocabulary, a documented leaf that
    // imports nothing; `record/`, the MPM record the transform reads and amends; and the six
    // modules of `read/` that hold rules over values and texts (`articulation`, `frame`,
    // `ornament`, `temporalValue`) and the MSM facts and part identities (`msmFacts`, `parts`),
    // which read the MSM record. With `src/xml/` and `src/msm/` closed, but for the XML errors,
    // the transform holds no element to hand any reader: it reads and writes records only, the
    // facade reading the MSM text into its facts. Verified by negative control:
    // `../xml/XomTypes.js`, `../xml/tree.js`, `../msm/record/xml.js` and
    // `../mpm/read/ornamentPool.js` error while `../mpm/record/view.js`, `../mpm/read/frame.js`
    // and `../xml/errors.js` pass.
    forbidden: [
      '**/api/**',
      '**/midi/**',
      '**/msm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/comparison/**',
      '**/xml/**',
      '!**/xml/errors.js',
      '**/mpm/**',
      '!**/mpm/names.js',
      '!**/mpm/record',
      '!**/mpm/record/*',
      '!**/mpm/read',
      '**/mpm/read/*',
      '!**/mpm/read/articulation.js',
      '!**/mpm/read/frame.js',
      '!**/mpm/read/msmFacts.js',
      '!**/mpm/read/ornament.js',
      '!**/mpm/read/parts.js',
      '!**/mpm/read/temporalValue.js',
    ],
    why:
      'src/expression/** is a transform over the MPM record: it may use src/xml/errors.ts, ' +
      'src/supplementary/**, the MPM name constants, the MPM record in src/mpm/record/** and ' +
      'the value rules of six raw readers in src/mpm/read/**, and nothing else: no element and ' +
      'no XML tree. Importing a renderer class would reintroduce exactly what this layering ' +
      'forbids — `new Mpm(text)` runs the mutating def parsers in its CONSTRUCTOR, so merely ' +
      'parsing a document rewrites it.',
  },
  {
    layer: 'comparison',
    files: ['src/comparison/**/*.ts'],
    // The negations are part of the zone, not decoration. It PERMITS
    // `**/expression/**`, which is the whole point of the placement decision: the forward
    // scale-space maps `T` live in `expression/transforms.ts` so they sit beside the closed
    // forms they are property-tested against, and comparison is their only consumer.
    //
    // Four carve-outs, all narrow, all measured:
    //   - `mpm/names.js`, exactly as the expression zone carves it out — the format's
    //     spelling, from a leaf that imports nothing.
    //   - `mpm/record/*`, the MPM record the comparison reads, and its XML adapter.
    //   - six modules of `mpm/read/`, for what they hold besides their element readers: rules
    //     over values and texts (`articulation`, `frame`, `ornament`, `temporalValue`) and the
    //     MSM facts and part identities (`msmFacts`, `parts`), which read the MSM record. With
    //     `src/xml/` and `src/msm/` closed, but for the XML errors, the comparison holds no
    //     element to hand any reader: it reads records only, the facade reading the MSM text
    //     into its facts.
    //   - `mpm/elements/maps/data/bezier.js`, the ideal-curve math the dynamics and pedal
    //     comparisons measure against rather than transliterating another copy of. Safe for
    //     the same reason: it imports nothing, so it drags in neither `Mpm.js` nor the map
    //     modules.
    //
    // The staircase of alternating negations is required, not decorative. This rule matches
    // with gitignore semantics (`no-restricted-imports.js:311`), and gitignore cannot
    // re-include a file whose parent directory is excluded: a single negation,
    // `!**/mpm/elements/maps/data/bezier.js`, is silently inert under `**/mpm/**`.
    // Re-including each ancestor and re-excluding its contents is gitignore's own idiom for
    // "everything under here except this one file". Verified by negative control: the bezier
    // import is allowed while `mpm/Mpm.js`, `mpm/elements/GenericMap.js`,
    // `mpm/elements/maps/TempoMap.js` and `mpm/elements/maps/data/tempo.js` still error, and
    // `mpm/record/view.js`, `mpm/read/frame.js` and `xml/errors.js` are allowed while
    // `mpm/read/ornamentPool.js`, `msm/record/xml.js` and `xml/XomTypes.js` error.
    forbidden: [
      '**/api/**',
      '**/midi/**',
      '**/msm/**',
      '**/mei/**',
      '**/musicxml/**',
      '**/xml/**',
      '!**/xml/errors.js',
      // Named here as well as in the `why` below: a zone that is stated but not enforced
      // drifts silently, since nothing catches it until an import turns it into a defect.
      '**/music/**',
      '**/units.js',
      '**/mpm/**',
      '!**/mpm/names.js',
      '!**/mpm/record',
      '!**/mpm/record/*',
      '!**/mpm/read',
      '**/mpm/read/*',
      '!**/mpm/read/articulation.js',
      '!**/mpm/read/frame.js',
      '!**/mpm/read/msmFacts.js',
      '!**/mpm/read/ornament.js',
      '!**/mpm/read/parts.js',
      '!**/mpm/read/temporalValue.js',
      '!**/mpm/elements',
      '**/mpm/elements/*',
      '!**/mpm/elements/maps',
      '**/mpm/elements/maps/*',
      '!**/mpm/elements/maps/data',
      '**/mpm/elements/maps/data/*',
      '!**/mpm/elements/maps/data/bezier.js',
    ],
    why:
      'src/comparison/** reads the records of two MPM documents and writes none: it may use ' +
      'src/xml/errors.ts, src/supplementary/**, src/expression/** (the forward scale-space ' +
      'maps), the MPM name constants, the MPM record in src/mpm/record/**, the value rules of ' +
      'six raw readers in src/mpm/read/** and the dependency-free Bézier math, and nothing ' +
      'else: no element and no XML tree. The ban ' +
      'on the renderer classes is the same one the expression zone carries and for the same ' +
      'reason — `new Mpm(text)` runs the mutating def parsers in its CONSTRUCTOR, so merely ' +
      'parsing a document rewrites it, and a comparison that mutates its input is not one. ' +
      '`**/api/**` is banned for the same reason at one remove: src/api/index.ts ' +
      'transitively reaches Mpm.js, and it is an upward import besides.',
  },
];
export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      // typedoc output; its assets ship their own bundled js
      'api-docs/**',
      // Agent worktrees are checkouts of this same repo nested inside it; linting them lints
      // another branch's work-in-progress and attributes it here.
      '.claude/worktrees/**',
      // Java-generated ground truth + MEI inputs. Immutable.
      'tests/integration/fixtures/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,

  // Node scripts, not library code. `scripts/bench.mjs` is a measurement tool that runs
  // against `dist/`, so it is the one place in the repo that legitimately prints to stdout
  // and reads `process.argv`; the two globals are declared rather than pulled from the
  // `globals` package to avoid a dependency for two names.
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly' },
    },
  },

  {
    files: ['**/*.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      // `===` everywhere, except `x == null`, which ARCHITECTURE.md RULE N5 blesses: it is
      // TypeScript's correct test for "null or undefined", and it is load-bearing because the
      // XOM layer returns `null` on some paths and `undefined` on others. Rewriting one of
      // those to `=== null` introduces a bug.
      eqeqeq: ['error', 'always', { null: 'ignore' }],

      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-template': 'error',

      '@typescript-eslint/no-unused-vars': 'error',

      // Exported API must state its return type; inference is fine internally.
      '@typescript-eslint/explicit-module-boundary-types': 'error',

      // `for (let i = 0; i < xs.length; i++)` over an indexable => `for..of`.
      '@typescript-eslint/prefer-for-of': 'error',

      // --- Immutable-friendly direction ---

      // Reassigning a parameter hides the fact that the caller's value is being
      // shadowed. Deliberately `warn`, not `error`: the conversion/rendering core
      // has an explicit mutation boundary (RULE I1), so some of these are legitimate.
      // Left at the default `props: false` — it flags rebinding the parameter
      // itself, not mutation through it. Flipping `props: true` would flag
      // `renderXToMap(map)`-style writes, which ARE the documented purpose here.
      'no-param-reassign': 'warn',
    },
  },

  {
    files: ['tests/**/*.ts'],
    rules: {
      // Test helpers are internal by definition, and `!` on a fixture lookup that
      // is provably present is clearer than a redundant guard.
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },

  // --- Type-aware linting (ARCHITECTURE.md RULE N6) ---
  //
  // Named rules, no preset, `src/` only. A type-checked preset over parity-frozen code adds
  // hundreds of findings at once; each rule here was measured before it was turned on. The
  // first three are the base: `prefer-readonly` is the only way to measure RULE I4 at all, and
  // the other two are the safety net for the null policy (N2b's `?? []` guards and N3's `!`s
  // become *provably* dead here rather than by argument).
  //
  // `projectService` is what makes them work and what makes them slow, so it is scoped to
  // `src/**` exactly as N6 requires; `tests/**` keeps the cheap syntactic parse.
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',

      // --- The functional turn ---
      //
      // A sum type is only worth having if every arm is handled, and a `switch` without an
      // exhaustiveness check is where the next arm gets dropped silently.
      // `switch-exhaustiveness-check` is type-aware, so it lives in this block rather than the
      // syntactic one.
      // Each measured against the tree before being turned on; all but the first were
      // already at zero, so they cost nothing and stop the tree drifting back.
      //
      //   no-unnecessary-type-parameters       2 — a type parameter used once is a `any` in
      //                                            disguise, which is the opposite of the point
      //   no-unnecessary-template-expression   1
      //   prefer-reduce-type-parameter         0
      //   no-unnecessary-boolean-literal-compare 0
      //   require-array-sort-compare           0 — `.sort()` on numbers sorts lexicographically,
      //                                            which for a tick list is a silent disaster
      //
      // NOT enabled, having been measured and found cosmetic here:
      //   prefer-nullish-coalescing  56 sites, and they are not the bug hunt they look like.
      //     41 are `if (x === null) x = d`, where the field is `T | null` and `??=` means
      //     exactly the same thing. The 15 real `||` were each checked for the failure that
      //     makes this rule worth having — a falsy-but-valid left operand — and none has it:
      //     they are `map.get(k) || 0` over a counter, `namespaceURI || ''`, and the like,
      //     where the falsy value and the default coincide. No `date || …` or `velocity || …`
      //     anywhere, which is the case that would actually have bitten.
      //   prefer-optional-chain      17 sites, pure style.
      '@typescript-eslint/no-unnecessary-type-parameters': 'error',
      '@typescript-eslint/no-unnecessary-template-expression': 'error',
      '@typescript-eslint/prefer-reduce-type-parameter': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',

      // `src/` is at zero, so promoting this costs
      // nothing here and makes the regression loud. `tests/**` keeps `warn`: the two
      // remaining sites are in `tests/integration/**`, which no source item may touch.
      'no-param-reassign': 'error',
    },
  },

  // --- A library does not narrate to stdout ---
  //
  // RULE E5: nothing in `src/` prints; a repair or skip goes to a `Report` sink.
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-console': 'error',
    },
  },

  // --- Architecture enforcement (ARCHITECTURE.md RULE M1, RULE M3, RULE M4) ---

  {
    files: ['src/**/*.ts'],
    plugins: { import: importPlugin },
    settings: {
      // Both of these are load-bearing, and their failure mode is a SILENT PASS — the rule
      // reports nothing because it never sees a graph, not because the graph is acyclic.
      // If you change either, re-run the negative control: re-point any
      // `src/mpm/elements/**` module's `names.js` import at `Mpm.js` and confirm
      // `import/no-cycle` fires.
      //   - resolver: sources import each other with `.js` specifiers naming `.ts` files.
      //   - parsers:  no-cycle walks the graph by re-parsing each *dependency*, and
      //               without this mapping it hands `.ts` files to espree, which cannot
      //               read them, so every dependency looks import-free.
      'import/parsers': { '@typescript-eslint/parser': ['.ts'] },
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: 'tsconfig.json' },
      },
    },
    rules: {
      /**
       * Zero cycles, and the rule is what keeps it that way: deep-importing any
       * `mpm/elements/**` module used to throw, through cycles that all ran via `Mpm.ts`.
       *
       * `no-cycle` ignores `import type` edges by construction (they are erased by tsc and
       * cannot deadlock module evaluation), which is exactly the notion of "cycle" that
       * matters here — `Msm` ⇄ `Performance` and `Global` ⇄ `Dated` are type-only closures
       * that RULE M1 deliberately permits, and this rule correctly stays quiet about them.
       */
      'import/no-cycle': ['error', { maxDepth: Infinity, ignoreExternal: true }],
    },
  },

  ...LAYER_ZONES.map(({ files, forbidden, typeOk, why }) => ({
    files,
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [{ group: forbidden, allowTypeImports: typeOk ?? false, message: why }] },
      ],
    },
  })),

  prettierConfig,
);
