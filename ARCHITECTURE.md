# espressivo — Architecture

The design rules that hold today, the gates every change must pass, and the direction the code is
being moved in. Code cites a rule as `RULE <ID>`. IDs are stable: a rule that no longer applies
keeps its ID in [Retired rules](#6-retired-rules). Divergences from meico, approved or frozen, are
recorded in `PARITY.md` and not repeated here; user guides are in `docs/`.

<!-- [knowledge] tests/repoHygiene.test.ts fails if a `RULE <ID>` cited from src/ or tests/ has no
live rule or retired row here, if this file cites a path that does not exist, or if it carries a
`file.ts:line` reference. Cite symbols and files, never line numbers. -->

## 1. Purpose and hard gates

espressivo renders MEI and MSM+MPM to MIDI and must produce what Java meico produces on the
reference fixtures (`docs/equivalence.md`): the same XML by value and the same MIDI bytes. XML by
value is the same element tree (names, namespaces, child order, text) with, on each element, the
same set of attributes in any order, each value equal as text or, where both sides read as
numbers, as the same number (`tests/support/xmlByValue.ts`). A number's spelling and the order of
attributes are not part of it. It adds two modules meico does not have: an MPM expression
transform (`src/expression/`) and an MPM comparison (`src/comparison/`).

The public API is not frozen; a redesign may break it. These gates may not break:

- `npm run gate` runs the four equivalence suites against the Java-generated ground truth in
  `tests/integration/fixtures/`: `cross-validation` (MEI to MSM), `full-xml-equivalence` (the
  performed MSM) and `all-maps-equivalence`, which compare XML by value, and
  `midi-byte-equivalence`, which compares MIDI event by event.
- `npm run verify` runs a clean build, the test typecheck, the strict and lint ratchets
  (`scripts/strict-ratchet.mjs`, `scripts/lint-ratchet.mjs`), `prettier --check` and the full
  suite. It is green before every commit.
- `npm run bench:check` compares rendering time per note against `scripts/bench-baseline.json`
  (RULE I6). Run it by hand before and after any change to a rendering path.
- A negative control backs every load-bearing claim: break the thing the claim says matters and
  watch the gate go red. A gate that stays green under sabotage proves nothing.

<!-- [knowledge] The fixtures are immutable ground truth from the Java fork. Never edit one to make
a test pass; regenerating them is a governed act with its own provenance record. -->

## 2. Layers

`LAYER_ZONES` in `eslint.config.js` is the source of truth; this list restates it from the bottom
up. A module imports from its own directory and from the layers named for it, nothing else.

- leaves: `src/prelude/`, `src/xml/`, `src/fields/` (the values a record holds for an attribute
  and their lenient readings, shared by the MSM and MPM records), `src/music/`,
  `src/supplementary/`, `src/version.ts`, and `src/units.ts`, which imports nothing (RULE U1).
  Leaves import only leaves.
- read: `src/mpm/read/`, the rules over values and texts the record's readings apply: the
  articulation precedence, the v3 temporal values, the ornament frame's names, defaults, clamps
  and clocks, the `@note.order` grammar, a pool note's pitch and the repeat count, and
  MSM-part-to-MPM-part matching; the readings of the MSM record an MPM reading corresponds
  against: an MSM part's identity and the MSM facts; and the cubic Bézier the curve-shaped
  instructions transition along (`bezier.ts`). Imports leaves, the MSM record and
  `src/mpm/names.ts`.
- record: `src/mpm/record/`, an MPM document as an immutable value (`document.ts`), the attribute
  tables of every element kind it models (`tables.ts`), its XML adapter (`readMpm` and `writeMpm`
  in `xml.ts`), and the readings of a record: performances, environments, the date-stable map
  view and style and level resolution (`view.ts`), fields by XML name (`schema.ts`) and the
  ornament readings (`ornament.ts`). Imports leaves, read and `src/mpm/names.ts`.
- midi: `src/midi/`. Imports leaves.
- msm: `src/msm/`. Imports leaves and midi, and may `import type` from the layers above. The MSM
  record, `src/msm/record/` (the document as a value in `document.ts`, its attribute tables in
  `tables.ts`, its XML adapter `readMsm` and `writeMsm` in `xml.ts`), imports leaves only.
- mpm: `src/mpm/`, with the instruction data records in `src/mpm/data/`. Imports leaves, read,
  record, midi and msm.
- mei: `src/mei/`. Imports leaves, midi, msm and mpm.
- expression: `src/expression/`. Imports leaves other than every `src/xml/` module but
  `errors.ts`, record, the read modules whose rules over values and texts it shares
  (`articulation`, `frame`, `msmFacts`, `ornament`, `parts`, `temporalValue`) and
  `src/mpm/names.ts`. It holds no element: it plans on records.
- comparison: `src/comparison/`. Imports leaves other than `src/music/`, `src/units.ts` and every
  `src/xml/` module but `errors.ts`, record, the read modules whose rules over values and texts
  it shares (`articulation`, `frame`, `msmFacts`, `ornament`, `parts`, `temporalValue`), the
  expression layer, `src/mpm/names.ts` and the Bézier math of `src/mpm/read/bezier.ts`. It holds
  no element: it reads records.
- api: `src/api/`, the facade. It has no zone and may import any layer; no layer imports it, and
  the comparison zone forbids it by name.
- barrel: `src/index.ts`. Re-exports the facade, the MPM record surface (the record, its XML
  adapter, its views, `perform` and `applyEdits`) and the class surface.

The renderer is midi, msm, mpm and mei. Expression and comparison sit beside it and read MPM
records through the record layer; the facade in `src/api/` joins them.

<!-- [knowledge] Expression, comparison, the read layer and the record layer must not import a
renderer class: the `Mpm` constructor runs the def parsers, which rewrite the document, so merely
parsing with it mutates the input. A reading rule the consumers share belongs in the read or the
record layer, where the renderer can use it too, never in one consumer for another to import. -->

## 3. Design rules

### 3.1 Modules

RULE M1 (dependency direction). Imports follow the layers in §2. `LAYER_ZONES` encodes it as
`no-restricted-imports` zones and `import/no-cycle` bans runtime cycles; an `import type` edge is
erased by the compiler and may close a cycle. The read and record zones sit after the mpm zone, so
for files under `src/mpm/read/` and `src/mpm/record/` they replace the mpm zone's rule rather than
adding to it.

<!-- [knowledge] import/no-cycle passes silently when its resolver or `import/parsers` mapping is
broken. After changing either, re-point a src/mpm/elements module's names.js import at Mpm.js and
confirm the rule fires. -->

RULE M2 (no `Helper`). meico's `mei.Helper` is not ported as an object. Its members are functions
in `src/xml/tree.ts`, `src/xml/ids.ts`, `src/xml/prettyPrint.ts`, `src/music/`,
`src/mei/msmDraft.ts` (`addToMap` as `insertByDate`) and `src/mei/mpmNoteIds.ts`. These are
internal: the package root exports the facade, the MPM record and its views, the document classes
and the errors, not the utility modules.

RULE M2a (merging navigation code). Two implementations of a navigation primitive are merged only
after a per-method probe feeds both the same trees, namespaced children and same-named children in
different namespaces included, and they agree. Where they differ, both stay under different names
and a test pins the difference: `tests/xml/overloadArmDifferences.test.ts`,
`tests/xml/navigationEquivalence.test.ts`, `tests/msm/navigationEquivalence.test.ts`.

RULE M3 (MPM names are a leaf). `src/mpm/names.ts` holds the MPM vocabulary (namespace URI, style
collection names, map names) and imports nothing. Modules under `src/mpm/elements/` and
`src/mpm/read/`, expression and comparison read names from it, never from `Mpm`; `Mpm` re-exports
them as statics for other callers.

RULE M4 (kind tables, not registries). Which class reads which `<dated>` child is `MAP_SHAPE` in
`src/mpm/elements/maps/map.ts`, declared total over `MapKind`; styles use `STYLE_SHAPE` in
`src/mpm/elements/styles/style.ts`. Neither table lives in a base class's module, nothing registers
itself as an import side effect, and `package.json` has no `sideEffects` field.

<!-- [knowledge] A table inside GenericMap.ts imports its own subclasses and closes a cycle. A
side-effect registry breaks under a tree-shaking bundler (every map parses as a plain GenericMap)
while vitest, which does not tree-shake, stays green. -->

RULE M5 (XomTypes stays XOM). `src/xml/XomTypes.ts` keeps its name and XOM's Java method names and
is not wrapped behind a slimmer interface. Its attribute order, namespace-declaration placement and
escaping tables decide the serialized bytes (its header lists them), and the XOM names keep the
transliterated call sites in `src/mei/`, `src/msm/` and `src/mpm/` comparable with the Java. The
text writer of `src/xml/layout.ts` writes a document without a tree through the same functions
(`escapeAttributeValue`, `escapeTextValue`, `elementDeclaration`, `attributeDeclaration`), and both
parse through `parseDocument`, so each byte rule is stated once.

RULE M6 (`VERSION` is meico's). `VERSION` in `src/version.ts` names the meico release whose
behaviour is reproduced; it is not synced to `package.json`'s `version`, which versions the package.

RULE M7 (dead code). Delete a stub that cannot work in any environment the package ships to. Keep a
working public utility, and a Java-parity code path no fixture reaches, commented as unreached.

### 3.2 The facade

RULE F1 (plain data). Every facade input and output survives `structuredClone` unchanged: strings,
numbers, booleans, `null`, `Uint8Array`, plain objects and arrays of those. No other class
instance, no `Map` or `Set`, no function, and no XomTypes or interior class (`Mei`, `Msm`, `Mpm`,
`Midi`, `Performance`) appears in a facade signature. `tests/api/plain-data.test.ts` checks it.

RULE F2 (XML crosses as text). MEI, MSM and MPM enter and leave the facade as XML strings. The
facade's serialize-and-reparse between stages must be byte-identical to the class API's in-memory
path; `tests/api/facade-equivalence.test.ts` is that gate.

RULE F2a (one serializer). The facade writes document text from records, an MSM with `writeMsm`
and an MPM with `writeMpm`, never with a document class's `toXML()`, so every document it returns
has the one declaration-free form. Inputs may carry an XML declaration or not.

RULE F3 (MIDI is bytes). MIDI leaves the facade as a `Uint8Array`, which is structured-clone safe
but not JSON safe; a caller that needs JSON base64-encodes it.

RULE F4 (no I/O). Nothing under `src/api/` imports `fs`, `path` or `process`, and no facade
function takes or returns a file path. `ConvertOptions.sourceName` stands in where the class API
derives a name from a file.

RULE F5 (named documents). A call that takes more than one document takes them as named properties,
as in `renderExpressiveMidi({ msm, mpm })`. Two XML strings are interchangeable to the type system;
the keys are not. XML strings are not branded.

RULE F7 (seed precedence). A `seed` attribute in the MPM always wins; `options.seed` seeds only the
distributions that carry none, and omitting it leaves those on a `Math.random()` seed. Every random
draw of a render follows this, the per-chord shake of `ImprecisionMap` included. A supplied
seed is spread with `deriveSeed(seed, ordinal, impIndex)` from `src/mpm/RenderOptions.ts`, and that
argument order is normative: reordering it changes every seeded render.

RULE F8 (render options). `RenderOptions` travels from the facade, directly or through
`Msm.exportExpressiveMidi`, into `perform`, which builds one `RenderContext` per call and
passes it down to the render passes. `src/msm/` only type-imports it (RULE M1), so every default is
resolved inside `src/mpm/` at its point of use.

### 3.3 Absence

RULE N1 (null versus undefined). `null` means the domain has nothing there; `undefined` means the
caller supplied nothing. Optional parameters and properties are `?:`; domain absence in a return
type or stored state is `| null`. No function returns `undefined` for a domain absence or accepts
`null` to mean "use the default".

RULE N2 (the XML layer answers null). Every accessor in `src/xml/` that can find nothing returns
`| null`, as the DOM does.

RULE N2a (throwing siblings). The navigation primitives in `src/xml/tree.ts` that callers mostly use
on nodes known to exist have `require*` siblings that throw `MissingNodeError` naming what is
missing. Use the `require*` form where absence breaks a precondition and the nullable form where
absence is an answer.

RULE N2b (provable narrowing). If a function returns `null` only from a guard on its own parameters
and the parameter types already exclude the guarded case, delete the guard, drop `| null` from the
return type, and delete the call-site guards that became dead in the same change.

RULE N3 (the model layer). `AbstractXmlSubtree.getXml()` returns `Element`; `getXmlOrNull()` is for
code that must tell an unset subtree apart. Lookups that a document can fail, such as `getMap`,
`getPart` and `getPerformance`, return `| null`.

RULE N4 (facade output has no undefined). Every field of a facade output type is present, with
`null` for absence; every facade input option is `?:` and never `null`. `JSON.stringify` drops
`undefined` properties, so an `undefined` in output breaks RULE F1's JSON round trip.

RULE N5 (`== null` stays). `x == null` is the test for null-or-undefined, and `eqeqeq` is set to
ignore it. Rewriting one to `=== null` is a bug wherever the XOM layer can return `undefined`.

RULE N6 (type-aware lint). Type-aware rules run over `src/` only, through `projectService`, and each
is enabled by name after its findings are measured; no type-checked preset is enabled. The
comments in `eslint.config.js` record each rule's measurement.

### 3.4 Types and classes

RULE C1a (lazily generated elements). `TemporalSpread`, `DynamicsGradient` and `OrnamentNote`
generate their element on the first `getXml()` and cache it, so they stay outside
`AbstractXmlSubtree`, whose `getXml()` is a field read. Moving one under it changes what a
programmatically built ornament serializes.

RULE C2 (no static-only classes). A class with only static members is a module of functions;
`@typescript-eslint/no-extraneous-class`, in the `strict` preset, holds the count at zero.

RULE C3 (instruction data are records). An MPM instruction's data is a `readonly` record in
`src/mpm/data/`, read by its map's `get<X>DataOf` and written from an `Add<X>Options` object. A
kind's attribute table (`src/mpm/record/tables.ts`, over the codecs and derived functions of
`src/xml/attributeTable.ts`) names each attribute once, with its codec and write order; `add<X>`,
`get<X>OptionsOf` and `update<X>At` derive from it, and `get<X>DataOf` takes its names and decoders
from it, except the two readers the render passes share, ornamentation's and imprecision's
`parseDistribution`. A row states what absence means: a `writeDefault` written for an undefined
field, a `readDefault` an absent attribute reads as and a patch to `undefined` writes, and a codec
that spells one value by absence (`absentAt`). Child content, an ornament's note pool and a
distribution list's measurements, is written and read beside the table on the same element, and no
patch reaches it. Ornamentation's v2 writer has a table of its own, built from the v3 table's rows.
Imprecision has a table per distribution family and options discriminated by `kind`; its positional
`addDistribution*` writers wrap `addDistribution`. Arithmetic shared between instruction kinds lives
in pure modules there (`bezier.ts`, `noteOrder.ts`, `ornamentExpansion.ts`): no XML, no class, no
state, no logging; diagnostics are returned.

### 3.5 Mutation

RULE I1 (mutation boundaries). An object that outlives the current expression is mutated only
inside one of these boundaries:

1. a XomTypes document tree;
2. one `convertMei` call: the private MEI copy it preprocesses, each movement's
   `MovementContext`, and the drafts of the MSM it fills (`src/mei/msmDraft.ts`) until they are
   frozen into a record;
3. `perform` (`src/mpm/render/perform.ts`) and its render passes: the scores pass one of
   ornamentation works on (`OrnamentScore` in `src/mpm/render/ornamentScore.ts`), each made from
   the record of a score it ornaments and read out as a new one after, and a map the render makes
   while it is built (`madeMap`). `perform` writes no record it is
   given and returns a new one; a pass over a table of performed notes writes no row it is given
   (boundary 7);
4. `Midi` and its tracks while a MIDI file is built;
5. `RandomNumberProvider`'s memoized series;
6. `RenderContext.streamOrdinal`, for the `perform` call that created the context;
7. a `Revision`'s copy of a performed-note row (`src/mpm/render/performedNotes.ts`), made at the
   pass's first edit of the row and written until `Revision.done` hands it out; no row handed out
   is written again.

RULE I2 (no argument mutation elsewhere). Outside RULE I1's boundaries no function writes to a
parameter or through one. `no-param-reassign` is an error in `src/`.

RULE I3 (facade results). (a) The facade never mutates its inputs; they are strings. (b) Every
result is freshly allocated: two calls with equal inputs return values that are `!==` at every
level. (c) Every result survives `structuredClone` (RULE F1).

RULE I4 (readonly). Fields never reassigned after construction are `readonly` (`prefer-readonly`
enforces it in `src/`), read-only array and map parameters and returns are `readonly`, and static
tables are `as const`. Working state mutated in place, such as a sampled curve being subdivided,
stays mutable.

RULE I5 (no mutable statics). No non-`readonly` static field exists in `src/`. A knob that would be a
mutable static is a `RenderOptions` field (RULE F8).

RULE I6 (clean first, cost measured). `npm run bench:check` measures rendering before and after
any change to a rendering path. A clean design is preferred over the last few percent of render
time; a change that costs more than that, or makes work grow faster than its input, needs another
design.

### 3.6 Errors

RULE E1 (output parity binds, mechanism does not). The interior reproduces meico's output,
including which malformed elements it skips, except where `PARITY.md` records a divergence. How it
skips may change: a read that Java logs and abandons may return a `Result` instead, provided the
same elements are skipped and the output stays equivalent (`docs/equivalence.md`).

RULE E2 (facade errors). The facade turns every interior failure into a thrown subclass of
`MeicoError` and never returns `null`. The classes are `ParseError`, `EmptyDocumentError`,
`PerformanceNotFoundError`, `InvalidOptionError`, `SelectionNotFoundError`, `EngineInvariantError`
and `ComparisonEngineError` in `src/api/errors.ts`; `MeicoError`, `MissingNodeError`,
`NumberFormatError` and `OutOfRangeError` in `src/xml/errors.ts`; and the performance-selection and
corpus errors in `src/comparison/errors.ts`.

RULE E3 (unperformed MSM). `extractPerformanceData`, and `renderExpressiveMidi` without an `mpm`,
throw `EmptyDocumentError` when the MSM has notes and none carries `milliseconds.date`. An MSM
without notes yields no notes. When some notes are performed, they return what the interior
produced, without repair.

RULE E3a (MSM is validated at the boundary). Every facade function that reads an MSM rejects, with
`ParseError`, a score `<note>` that lacks `date`, `duration` or `midi.pitch`, and any numeric note
attribute that is present but not a number. The interior's defaults (pitch 0, velocity 100) are
never applied to caller input.

RULE E4 (validate domains, not types). The facade checks, for every caller, the domain constraints
the type system cannot express (`ppq > 0`, a finite seed, a key from a fixed set) and does not
re-check types. `Number.isFinite`, `Number.isInteger`, `Array.isArray` and `includes` are total, so
they reject wrong types on their own; a check that reads a field first establishes that it can be
read (`readable`, `checkNested`, `requireOptionBag` in `src/api/validate.ts`). Two type tests stay:
`requireXmlText`, and boolean flags where a truthy string would select the wrong branch.

RULE E5 (the library never prints). A reader or render pass that repairs or skips input says so
through a `Report` sink (`src/prelude/report.ts`): `RenderOptions.onDiagnostic` for a render or a
MIDI export, the trailing `report` argument of `new Mpm(...)`, of `convertMei` and of the readers
and factories they call. The default sink is `discard`, and a report never changes what is produced.
A dropped `Result` error goes to the sink through `valueOrReport` (`src/mpm/elements/parseError.ts`),
not through `unwrapOr(..., null)`. `no-console` enforces it in all of `src/`.

### 3.7 Units

RULE U1 (compile-time brands). `src/units.ts` declares the brands `Ticks`, `Milliseconds`,
`Normalized`, `Midi7Bit` and `Bpm`, and compiles to `export {};` plus comments. Do not add a value
to it.

RULE U2 (no converters). There are no runtime unit converters. A raw number becomes branded with an
`as` cast where it is parsed or constructed.

RULE U3 (where brands apply). Brands apply to (a) the facade output types in `src/api/types.ts`,
and (b) the movement position fields, `movementSegment`'s sampling threshold and
`DEFAULT_MOVEMENT_SAMPLE_MAX_STEP`, which are `Normalized`. `movementSegment` compares its threshold
in 0..1 and returns values scaled to 0..127; a 0..127 threshold subdivides far too often and
double-scales stored values to 16129 = 127². That confusion is the reason for (b).

RULE U3a (inputs are plain). Facade inputs are never branded: every `*Options` field is a plain
`number`, and the implementation applies the brand with one `as` at the boundary.

RULE U4 (not in frozen arithmetic). Brands stay out of parity-frozen arithmetic (`Performance`, the
render passes, duration and pitch computation), where they would force a cast at every operator
and hide the arithmetic changes a reviewer must see. Document the unit in the doc comment instead.

RULE U4a (sampler output). The arrays `movementSegment` and `subNoteDynamicsSegment` return are the
sampler's working state, mutated in place; their elements are neither branded nor `readonly`.

### 3.8 Tests

RULE T1 (tests follow contracts). A test asserts a postcondition, a boundary, or the empty or single
case. It does not test a precondition violation or restate the implementation.

RULE T2 (non-termination). A path that can fail to terminate is tested under a watchdog that
counts work and throws past a bound, with a per-test timeout as the outer net. A vitest timeout
cannot interrupt a synchronous loop. `tests/mpm/elements/ArticulationMap.test.ts` has the pattern.

RULE T3 (count work, not time). A complexity guarantee is tested by counting calls, visits or
draws, never by timing. Timing belongs to `npm run bench`.

RULE T4 (fixture blind spots). A change on a path no fixture reaches is not proven by the gate;
it needs a test that fails when the change is reverted. Known blind spots: documents with more than
one `mdiv` (converter state lifetimes, pinned in `tests/mei/Mei2MsmConverter.test.ts`), `<choice>`,
`absoluteDurationChange`, the millisecond-domain ornament renderer, writing instructions (no
fixture calls `add<X>` or `update<X>At`, so each map's test file pins its kind's written bytes), and
the performed-note tables: no fixture score carries a velocity the render keeps, so
`tests/mpm/render/performedNotes.test.ts` pins the write-back's values and the pass tests beside it
pin what each pass leaves on a whole render.

## 4. Direction

The code is moving from a transliterated, mutable-tree port toward plain values, pure functions,
and no inheritance or incidental data structures. In order:

1. Documents are values. MSM and MPM are parsed once at the boundary into immutable, validated
   records and serialized once at the end. A record holds numbers, names and ids: no `Element`,
   no attribute text. Every element and attribute the record does not model, and where the
   document puts it, belongs to the XML adapter that reads and writes the records, so a second
   format is a second adapter and not a change to the passes. A number's spelling and an element's
   attribute order are not kept anywhere: the adapter writes each value in its codec's spelling and
   each element's attributes in table order. The MPM record is `src/mpm/record/`: `readMpm`
   returns a `Result` of the record and its layout, holding an attribute whose text its codec
   does not read as a `Malformed` field, and `writeMpm` writes a record through the layout, every
   field from the record and new elements as meico writes them, or with no layout as a new
   document. `readMpm` reads the parser's DOM,
   and writes the document without the attributes its fields are read from as the layout's
   skeleton, with the text writer of `src/xml/layout.ts`; `readMpmRecord` reads the record
   alone. `tests/mpm/record/xml.test.ts` holds the value round trip over every MPM document
   under `tests/` (the text written says what the text read says, value for value, and reads back
   as the same record) and the bytes written after an edit. `Mei`, `Msm` and `Mpm` hold their
   document rather than inherit it, and every instruction kind writes, reads and patches its
   attributes through the table the record reads it with (RULE C3); the ornament and
   distribution data readers the render passes share still name theirs by hand. The comparison reads
   records only: the facade reads each MPM text once with `readMpm` and the MSM text once with
   `readMsmRecord`, into its facts (`readMsmFacts` in `src/mpm/read/msmFacts.ts`, over the record),
   and `src/comparison/` imports no `src/xml/` module but its errors and no `src/msm/` module. So
   does the expression transform: the facade reads the MPM text once with `readMpm` and the MSM text
   once with `readMsmRecord`, the transform plans its edits as values (a node's `NodeRef`, an
   attribute, a value) on the record, amends the record with them by path copy (`applyEdits` in
   `src/expression/edits.ts`), and the facade writes the result once with `writeMpm`; an edit is due
   only where the value changes. So does the renderer: the facade reads the MPM text once with
   `readMpmRecord`, and `perform` (`src/mpm/render/perform.ts`) renders a performance record, each
   scope reading the record of every map it renders under once and each style's definitions read
   once per render. A map nested in another map, or a style collection in another, which no
   schema-valid document has, is one of its own in the record, as the renderer's `Dated` and
   `Header` index it (RULE E1). The package root exports the record, its adapter, its views and
   `perform`, so reading and rendering an MPM needs no class. The `Mpm` class family stays as the
   authoring surface over the tree, with meico's API: it writes a document as meico does, and each
   of its readings reads its element as a record through the record layer's readers. The MSM record
   is `src/msm/record/`, by the same rules: `readMsm` returns a `Result` of the record and its
   layout, and `writeMsm` writes a record through the layout, a new element right before its record
   successor or last in its container. Neither builds an element tree: `readMsm` walks the parser's
   DOM once, into the record and the layout of every element in the form it is written in
   (`src/xml/layout.ts`), and `writeMsm` writes text from the two. A document made rather than
   read is read from the tree of the elements it is written as (`madeMsm` of a `MadeTree`), into
   the record and layout `readMsm` reads from the text of that tree; the MEI converter fills
   drafts of the tree (`src/mei/msmDraft.ts`) and freezes them so into the MSM it returns. With no
   layout, `writeMsm` writes every node new. An entry a pass makes as
   a copy of one read names it (`copyOf`) and is written as its element is, with the copy's fields,
   so that a copy keeps what the record does not model. It models every attribute a
   reader of MSM reads, found as meico's readers of it find it, by the one rule the MPM record
   follows too (`src/xml/attributeLookup.ts`, PARITY.md §13), and written back under the name it was
   read under; a map holds every element child as an entry, of one table for all kinds.
   `tests/msm/record/xml.test.ts` holds the value round trip over every MSM document under
   `tests/`, the performed ones included. The MIDI export is a pair of functions over the MSM
   record (`exportMidi` and `exportExpressiveMidi` in `src/msm/midi.ts`), which `Msm`'s export
   methods call on their tree read as a record (`readMsmElement`). `perform` renders an MSM
   record into a new one: the facade reads an MSM text once, into the record and its layout
   (`readMsm`) where it writes the performed MSM back, and once into the record alone
   (`readMsmRecord`) where it exports MIDI or reads performance data, and writes once
   (`writeMsm`), through the layout `performedLayout` orders as meico's `GenericMap` orders each
   map the render indexes. `Performance.perform` reads its `Msm`'s tree as text the same way and
   makes a new `Msm` of what it writes. A change of resolution rescales the record
   (`convertPulsesPerQuarter` in `src/msm/record/time.ts`, over the time fields the entry table
   marks), and reaches no element outside a map (PARITY.md §14); so do meico's other passes over an
   MSM, the expansion of its repeats (`resolveSequencingMaps` in `sequencing.ts`) and the removal
   of its empty maps and rests (`prune.ts`), each a function from a record to a new one
   (PARITY.md §15). Remaining: pass one of
   ornamentation, which runs on elements built from the record (move 3); and authoring on
   records, which retires the `Msm` and `Mpm` class families, of which `Msm` stays for
   `Performance` and the class API.
2. One MPM reader for renderer, expression and comparison. All three read the record, through
   `src/mpm/record/`, and the comparison imports the expression layer for the forward
   scale-space maps alone. Each reading rule is stated once: an ornament's frame as performed
   (`performedFrameOf`, v2/v3 detection and the legacy `@time.unit` included) and as written
   (`frameOf`), the `<ornamentDef>` child that is performed, the pool, the repeat count,
   `@scale`, the gradient endpoints, `@intensity` and `@note.order` in
   `src/mpm/record/ornament.ts`, and a part's identity and whether it renders in
   `src/mpm/record/view.ts`. `TemporalSpread`, `DynamicsGradient`, `OrnamentNote` and
   `OrnamentationMap` read their element as a record through the same functions. The read layer
   holds the rules over values and texts these apply (`src/mpm/read/frame.ts`: names, defaults,
   clamps, clocks; `src/mpm/read/temporalValue.ts`: the v3 grammar). An MSM part finds its MPM
   part by one rule (`correspondingPart` in `src/mpm/read/parts.ts`) in all three. A v3 offset is
   used on its frame's clock alone (`v3OffsetOnFrameClock`, which `resolveFrame` and the
   comparison decide by). The expression transform plans only the `<ornamentDef>` child the
   renderer performs. Remaining, recorded in `PARITY.md` §11: the transform scales an offset the
   renderer drops along with its length, and its `ornamentDynamics` plan counts a non-finite
   `@scale` as 0.
3. Rendering as pure passes `(notes, instructions) -> notes` over a table of performed notes, in
   place of passes that talk through string attributes on the MSM tree. Every render pass is such
   a pass: dynamics, metrical accentuation and a global map's figure loudness
   (`src/mpm/render/velocity.ts`), articulation (`src/mpm/render/articulation.ts`), rubato
   (`src/mpm/render/rubato.ts`), ornamentation's markers (`src/mpm/render/ornamentation.ts`), tempo
   (`src/mpm/render/tempo.ts`), asynchrony (`src/mpm/render/asynchrony.ts`), the millisecond halves
   of articulation and ornamentation, and imprecision (`src/mpm/render/imprecision.ts`) map the
   tables of `src/mpm/render/performedNotes.ts`, whose rows hold the record of the entry each
   performs and no element. A map's table holds a row per entry meico's `GenericMap` indexes, in
   its order (`indexedEntries` in `src/mpm/render/msmTables.ts`), and is written back as a map
   record: its rows' entries as the rows hold them, then the entries it does not index
   (`writtenMap`). Each scope reads every map it renders into a table once and writes the tables
   back once, after its last pass; the maps the render makes, `channelVolumeMap` and
   `positionMap`, are records built in index order (`madeMap`). A pass copies a row it changes
   once, however many slots it writes (`Revision`). The map classes' `render*ToMap` adapters,
   which read one map, run one pass and write it back, serve callers outside `perform`.
   Remaining: pass one of the ornaments that make notes, `applyOrnaments`
   (`src/mpm/render/ornaments.ts`), which finds its notes as elements and clones a principal's
   element into each note it generates. It runs on elements built from the record of each score
   it ornaments, the global ones before the parts are read and a part's own between its passes,
   and the score is read back: a generated note is a new entry, which the table indexes where
   `GenericMap` inserts it and `writeMsm` writes as a new element. Moving it onto the table
   needs its note lookup and its cloning stated over entries.
4. Each comparison document read once per corpus item. Every dimension prices its cells through
   `integrateDifference` in `src/comparison/piecewise.ts`, and `editScript` and `alignEvents` share
   `leastCostMonotonePath` in `src/comparison/monotonePath.ts`. A document is prepared once
   (`prepareDocument` in `src/comparison/document.ts`: selection, tick grid, scopes, map views)
   and read once per scale factor that places it on a pair's common grid (`readDocumentAt` in
   `src/comparison/reading.ts`); `comparePair` compares readings and reads no map. A reading is
   keyed on the factor and the time-signature source, which is bit-identical by construction:
   a corpus of one `@pulsesPerQuarter` reads each item once, a mixed one once per distinct
   `lcm(ppq_i, ppq_j)/ppq_i`, and the corpus checks each item as its self-comparison would
   instead of running one. Remaining: keying on the document alone, which needs proof that every
   reader gives the same result on any tick scale, and the plausibility walk, which still reads
   attributes once per pair.

## 5. Proving a change is output-neutral

- Run `npm run gate` while iterating and `npm run verify` before committing.
- For a change claimed to be type-level only, build the old and new trees into separate output
  directories and compare the emitted JavaScript with comments stripped (`ts.transpileModule` with
  `removeComments`). Any code difference is a runtime change.
- For a change to a rendering path, run `npm run bench:check` before and after.
- For a change to a dispatch table or traversal, generate the census of (element, handler calls,
  terminator) before and after and require it unchanged; in the converter, `'descend'` versus
  `'done'` is the traversal policy.
- Add a negative control for the claim the change rests on, and add a test for any path the
  fixtures do not reach (RULE T4).

<!-- [knowledge] A dist tree built outside the repository needs its own node_modules symlink, and
`tsc --declaration false` also needs `--declarationMap false` or it stops with TS5069. -->

## 6. Retired rules

| ID  | Replaced by                                                                      |
| --- | -------------------------------------------------------------------------------- |
| C1  | Direction move 1: a class wrapping a live XML subtree is the state being removed |
| C4  | Nothing; existing `createX` factory names stay as published API                  |
| C5  | Direction move 1: accessors convert per module, behind `npm run gate`            |
| C6  | `KeyValue` is a plain interface in `src/supplementary/KeyValue.ts`               |
| F6  | RULE F1                                                                          |
| M5a | RULE N2b                                                                         |
