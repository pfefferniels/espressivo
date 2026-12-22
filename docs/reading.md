# Reading an MPM as data

> Back to the [README](../README.md).

The rest of espressivo's API takes documents in and gives documents or MIDI back. This guide is
for the other job: you already have an MPM, and you want to **show it** — draw its instructions
on a timeline, chart what one `<tempo>` does across its span, tell a user what they clicked on.

For that, two kinds of function below the facade are exported from the package root:

- The **record** (`readMpm` and the views over it) is the document as an immutable plain value:
  what the document says, and nothing more. It is the one reading the renderer, the comparison
  and the expression transform take, `perform` renders it, and `writeMpm` writes it.
- The **readings** (`tempoReadingsOf`, `dynamicsReadingsOf` and their siblings) say what the
  renderer makes of each instruction of one map: its level names resolved through the
  `<styleDef>` in scope, its absent attributes defaulted, its span closed against the next
  instruction.

## The one sentence to read first

**The numbers here are the renderer's.** The readings, and `tempoAt`, `dynamicsAt` and
`positionAt` over them, are the code paths `perform` runs — shared with it, not reimplemented
beside it. If you chart from them, the chart and the audio cannot disagree.

That makes them a **different object** from the curves `compareMpm` integrates. Those live in
`src/comparison/` and are deliberately the _ideal_ mathematical curve, because a metric needs
something smooth to integrate ([`comparison.md`](comparison.md) §5.0 rule 3). The renderer's
own resolution is a staircase that approximates it to within one tick. Both are correct; they
answer different questions. **If you are drawing what a listener will hear, you want this
guide. If you are measuring how far apart two performances are, you want `compareMpm`.**

## The record

```ts
import {
  orderedEntriesOf,
  perform,
  performedLayout,
  readMpm,
  readMsm,
  renderedPerformancesOf,
  writeMsm,
} from 'espressivo';

const read = readMpm(mpmText); // Result<MpmRead, MpmReadError>
if (!read.ok) throw new Error(read.error.message);
const [view] = renderedPerformancesOf(read.value.record); // the performances the renderer renders

for (const environment of [view.global, ...view.parts]) {
  for (const [name, map] of environment.maps) {
    for (const { date, instruction } of orderedEntriesOf(map)) {
      instruction.kind; // 'tempo' | 'dynamics' | 'style' | …
    }
  }
}

const score = readMsm(msmText); // Result<MsmRead, MsmReadError>
if (!score.ok) throw new Error(score.error.message);
const performed = perform(view.performance, score.value.record); // a new record; the inputs are as they were
const performedText = writeMsm(performed, performedLayout(score.value.layout, performed));
```

A field says what the document says, and nothing more: the value its attribute's codec reads, a
malformed text kept as `{ malformed }` (`isMalformed`), or `null` where the attribute is absent.
No default is filled in. The view functions apply the renderer's rules over it:
`pulsesPerQuarterOf` its default resolution, `findStyleDef` and `resolveLevel` the style lookup
of a level such as `volume="forte"`, `orderedEntriesOf` the order the renderer walks a map's
entries in (stably by date, a `<style>` only with a `@name.ref`), and `partIdentityOf` and
`midiPlacementOf` the attributes an MSM part is matched by.

An environment's `maps` holds the last map of each local name, a map nested in another map
included, as the renderer looks maps up. A part's maps shadow the global ones of the same name,
as below.

An MSM reads the same way: `readMsm(msmText)` gives the record of the score and its layout, and
`writeMsm` writes a record back through the layout. A part's `dated.maps` holds every map of its
`<dated>`, and a map's `entries` every element in it, a note, a rest, a time signature or a
volume, each an `MsmEntryRecord` of one table with a field per attribute a reader of MSM reads
(`entry.date`, `entry.midiPitch`, `entry.millisecondsDate`, `entry.xmlId`), found in the namespaces
meico's readers find it in (`src/xml/attributeLookup.ts`); `exportMidi` and
`exportExpressiveMidi` render a record as MIDI. `perform` takes the MSM record and returns the
performed one; `performedLayout` gives the layout that writes it as meico orders a performed map,
and `exportExpressiveMidi` plays it as it is.

The record survives `structuredClone`, so it crosses to a worker and renders the same there.
`writeMpm(record, layout)` writes a record back through the layout `readMpm` gave with it: every
field in its codec's spelling, and what the record does not model — the unmodelled attributes and
elements, the text between elements — as it was read. `applyEdits` changes values of a record by
path copy, which is how the expression transform writes. A document is authored as a record of plain
object literals, each node with `ref: null` and a field per row of its table, `null` where the
attribute is absent, and `writeMpm(record)` writes it with no layout, every element as meico writes
a new one of its kind. A record that was read writes the same way with no layout: its refs are
passed over, and what only the layout holds is left out.

## The shape of a document

```
MpmRecord
├── MetadataRecord        metadata     — its authors, comments and related resources, or null
└── PerformanceRecord[]   performances — performancesOf(record) / renderedPerformancesOf(record)
    ├── GlobalRecord       global       — view.global
    │   ├── HeaderRecord   header       — the style collections: what "forte" and "Allegro" mean
    │   └── DatedRecord    dated        — the instruction maps
    └── PartRecord[]       parts        — view.parts
        ├── HeaderRecord
        └── DatedRecord
```

A view (`PerformanceView`) pairs each environment with its maps and style collections by local
name. A part's maps **shadow** the global ones of the same name — a part with its own
`dynamicsMap` ignores the global one entirely, rather than merging with it — and a map resolves
its level names in the environment it belongs to. So the map governing a part, and where its
names resolve, is:

```ts
import { DYNAMICS_MAP, type EnvironmentView, type PerformanceView } from 'espressivo';

/** The map named `name` governing `part`, and the environment its names resolve in. */
function mapInEffect(view: PerformanceView, part: EnvironmentView, name: string) {
  const own = part.maps.get(name);
  if (own !== undefined) return { map: own, environment: part };
  const global = view.global.maps.get(name);
  return global === undefined ? null : { map: global, environment: view.global };
}

const dynamics = mapInEffect(view, view.parts[0], DYNAMICS_MAP);
```

## Taking an inventory

An inventory across every map of every environment is a walk over the views:

```ts
import { environmentsOf, orderedEntriesOf } from 'espressivo';

for (const environment of environmentsOf(view)) {
  for (const [name, map] of environment.maps) {
    for (const { date, instruction, documentIndex } of orderedEntriesOf(map)) {
      instruction.kind; // 'tempo' | 'dynamics' | 'style' | 'unmodelled' | …
      instruction.id; // xml:id, or null
      date; // parseFloat(@date)
      documentIndex; // its position among the map's element children
    }
  }
}
```

`instruction.kind` is the discriminant of a real sum type: narrow on it and the compiler gives
you that kind's fields, `instruction.bpm` on a `'tempo'`, `instruction.volume` on a
`'dynamics'`. An imprecision map's domain is its **name**, not a kind: the five
`imprecisionMap.*` maps all hold `'distribution'` entries, and the walk above hands you the name
as the key of `environment.maps` (`map.localName` for a map you hold on its own).

Three things that walk will teach you, all worth knowing before you design around them.

**A map contains `<style>` switches as well as instructions.** They are dated entries like any
other and `orderedEntriesOf` gives them in order with the rest. Filter on `instruction.kind`; do
not assume every entry is an instruction.

**An element the record does not model is an entry too.** It reads as `kind: 'unmodelled'`
with its `localName`, its date and its id, and it stays in its place when the record is written.

**Most MPM in the wild carries no `xml:id` at all.** Most of the reference documents in this
repository have none — `@xml:id` is optional in MPM and the MEI converter only emits one where
the source had one. A viewer whose selection model is _only_ `xml:id` will silently fail
to select anything on those documents. Use `(container, index)` as the load-bearing locator and
treat `xml:id` as the nicety it is; this is exactly the reasoning behind `SiteRef` in the
expression engine, which orders its fields the same way.

## One instruction, resolved

A reading is where an entry becomes arithmetic. `tempoReadingsOf(map, environment, global)`
answers one value per entry of `orderedEntriesOf(map)`, at the same index, with the
style-relative name resolved (`bpm="Allegro"` → a number, through the `<tempoDef>` in scope),
every absent attribute filled in with the renderer's default, and the span closed against the
next instruction of the same name:

```ts
import { TEMPO_MAP, tempoAt, tempoReadingsOf } from 'espressivo';

const tempoMap = view.global.maps.get(TEMPO_MAP)!;

for (const tempo of tempoReadingsOf(tempoMap, view.global, view.global)) {
  if (tempo === null) continue; // null where the renderer SKIPS the entry

  tempo.kind; // 'constant' | 'transitioning' — a real sum type, not a nullable bag
  tempo.bpm; // @bpm resolved to a number
  tempo.bpmString; // @bpm as written — 'Allegro', for printing back to the user
  tempo.beatLength; // @beatLength: 0.25 is a quarter, so bpm counts quarters
  tempo.startDate; // ticks
  tempo.endDate; // ticks, or Number.MAX_VALUE where nothing follows
}
```

The siblings read the other kinds the same way: `dynamicsReadingsOf`, `rubatoReadingsOf`,
`articulationReadingsOf` and `accentuationReadingsOf` take the same three arguments, and
`movementReadingsOf` takes the map alone, because a `<movement>` names no style. Each takes an
optional `Report` last, the sink what reading the map reports goes to.

`Tempo` is `ConstantTempo | TransitioningTempo`, and that is load-bearing: only the
transitioning arm has `transitionTo`, `meanTempoAt` and `exponent`, so there is no arm on which
you can read a field that isn't there. Narrow on `kind` and the compiler does the rest.
`Dynamics` is a single record instead, for a documented reason — constant-ness is a predicate
over its values (`isConstantDynamics`), not a structural fact, because the sub-note sampler
draws a Bézier for constant spans too, and it just comes out flat.

To chart it, sample. Note the first line: **the last instruction of a map has an `endDate` of
`Number.MAX_VALUE`**, so every consumer drawing one needs a finite window of its own choosing.
A quarter note or a bar are both defensible; what matters is that you pick one rather than
letting `MAX_VALUE` into the arithmetic, where it turns the whole span into a single pixel.

```ts
import { pulsesPerQuarterOf } from 'espressivo';

/** A drawable end for a span that runs to the end of time. */
const spanEnd = (instruction: { startDate: number; endDate: number }, fallbackTicks: number) =>
  instruction.endDate === Number.MAX_VALUE
    ? instruction.startDate + fallbackTicks
    : instruction.endDate;

const end = spanEnd(tempo, pulsesPerQuarterOf(view.performance));
const points = Array.from({ length: 100 }, (_, k) => {
  const date = tempo.startDate + ((end - tempo.startDate) * k) / 99;
  return [date, tempoAt(tempo, date)] as const;
});
```

`tempoAt(tempo, date)` gives **bpm counted in the instruction's own `@beatLength`** — the
number the document says and the user recognises. Multiply by `beatLength * 4` if you want it
normalized to quarter-note bpm. `dynamicsAt(d, date)` is the sibling for dynamics,
`positionAt(m, date)` for `<movement>` (pedalling), and `rubatoAt(r, date)` for `<rubato>`.

For dynamics you also get the Bézier already derived: `d.x1` and `d.x2` are the inner control
points' x-positions, computed once from `@curvature` and `@protraction` and clamped on the way
in. `innerControlPointsXPositions(curvature, protraction)` is exported too if you want the
geometry without an instruction, and `sampleSegment` is the renderer's own adaptive subdivision
if a fixed 100 points is the wrong grid for a long ramp.

## Three renderer behaviours a hand-rolled reader gets wrong

These are not edge cases; the first one fires on the last instruction of nearly every real
document.

**1. A trailing transition is inert.** The span-end of the last `<tempo>` in a map is
`Number.MAX_VALUE`, so the fraction of the way through the span is ~0 for every real date and
the tempo never leaves `@bpm`. This repository's own `all_maps.mpm` ends with
`bpm="120" transition.to="90"` and performs a flat 120 — reading it as a ritardando would
invent the most audible gesture in the file. `<dynamics>` behaves identically. `tempoAt` and
`dynamicsAt` already account for this; a `lerp(from, to, u)` of your own would not.

This reaches further than the curve. **Label a chart's endpoints with what the instruction
performs there, not with `@transition.to` as written** — `tempoAt(tempo, end)` rather than
`tempo.transitionTo`. On an inert trailing transition the attribute says 90 and the performance
says 120, and a label reading the attribute announces a ritardando the listener will never
hear. The two agree everywhere else, so this costs nothing to get right.

**2. A skipped instruction is not a gap in the previous one.** `tempoReadingsOf` reads null for
a `<tempo>` without `@bpm` or `@beatLength`, and the renderer then times the following notes at
MPM's no-tempo default of **100 quarter-bpm** — it does not extend the previous instruction.
The same applies to a `<dynamics>` with no `@volume`, which pins its notes to velocity 100.
Where you `continue` past a null, draw the default, not a held value.

**3. An unresolvable name is a number, not an absence.** `volume="-"` with no matching
`<dynamicsDef>` does not fail; it reports and performs **100.0**. So `Dynamics.volume` is always
a number and you never have to render "unknown" — but if you want to _show_ that the document is
broken, pass a `Report` to the reading and listen, or compare `volumeString` against what it
resolved to, because the resolved value alone cannot tell you.

## Metrical accentuation, which needs its def

An `<accentuationPattern>` carries only a `@name.ref`; the pattern and its length live on the
`<accentuationPatternDef>` in the header. `accentuationReadingsOf` does that lookup for you and
hands back the pattern the def reads as:

```ts
import { accentuationAt, accentuationReadingsOf } from 'espressivo';

const [md] = accentuationReadingsOf(map, environment, view.global).filter((m) => m !== null);
md?.accentuationPatternDef?.length; // @length, in beats
md?.accentuationPatternDef && accentuationAt(md.accentuationPatternDef, beat);
md?.loop; // does it repeat past its own length?
md?.endDate; // the next <accentuationPattern>, or MAX_VALUE
```

If you are computing which notes a pattern covers, the renderer's rule
(`accentuate` in `src/mpm/render/velocity.ts`) is:

```
covered  ⟺  date < md.endDate  AND  (md.loop  OR  date < md.startDate + patternLengthTicks)
patternLengthTicks = md.accentuationPatternDef.length * 4 * ppq / timeSignatureDenominator
```

Note both halves. `@length` is in **beats relative to the time-signature denominator**, not in
ticks — the tick conversion needs the ppq _and_ the denominator in force, so `length * 720` is
right only at 720 ppq in a `/4` metre. And the next instruction bounds the span regardless of
length or loop.

A pattern whose style is in scope but defines no pattern of its name reads with a null
`accentuationPatternDef`, and **aborts the render**, as it does in meico; one with no style in
scope at all reads null and is skipped. A viewer can show the first as broken and the second as
inert.

## What this is not

**Not a parity claim.** Nothing here is new behaviour, so nothing here is new risk: the readings
are the readers the byte-equivalence suite already drives on every fixture through `perform`.
`PARITY.md` is unchanged by this guide.

**Not the ornaments.** An `<ornament>` is performed against the notes of the score it ornaments,
so there is no reading of an ornamentation map without one; `perform` renders them, and the
ornament records and what their definitions read as (`OrnamentDefinition`) are data like any
other.

## Reference

Exported from the package root:

- **Record** — `readMpm`, `writeMpm`, `MpmRead`, `MpmReadError`, `MpmLayout`; `MpmRecord`,
  `PerformanceRecord`, `PartRecord`, `MapRecord`, `InstructionRecord` and the other record
  types; `Field`, `Malformed`, `isMalformed`, `NodeRef`; `TemporalText`, `WrittenSuffix`;
  what a definition and an ornament read as: `ArticulationModifiers`, `AccentuationPattern`,
  `AccentuationTuple`, `accentuationAt`, `RubatoDefinition`, `OrnamentDefinition`,
  `OrnamentSpread`, `PerformedFrame`, `GradientEndpoints`, `OrnamentPoolNote`,
  `OrnamentPitchSpec`, `NoteOffShift`, `OrnamentAlignment`, `FrameFormat`; `distributionOf`,
  `UnknownDistributionFamily`
- **MSM record** — `readMsm`, `writeMsm`, `MsmRead`, `MsmReadError`, `MsmLayout`;
  `MsmRecord`, `MsmGlobalRecord`, `MsmPartRecord`, `MsmDatedRecord`, `MsmMapRecord`,
  `MsmEntryRecord`; `exportMidi`, `exportExpressiveMidi`, `fitVelocities`, `MidiExportOptions`
- **Record views** — `performancesOf`, `renderedPerformancesOf`, `PerformanceView`,
  `globalEnvironmentOf`, `partEnvironmentsOf`, `environmentsOf`, `EnvironmentView`,
  `pulsesPerQuarterOf`, `orderedEntriesOf`, `OrderedEntry`, `findStyleDef`, `resolveLevel`,
  `LevelReading`, `partIdentityOf`, `isRenderablePart`, `midiPlacementOf`
- **Readings** — `tempoReadingsOf`, `dynamicsReadingsOf`, `movementReadingsOf`,
  `rubatoReadingsOf`, `articulationReadingsOf`, `accentuationReadingsOf`
- **Render and edit** — `perform`, `performedLayout`, `RenderOptions`, `Report`;
  `applyEdits`, `editTo`, `Edit`, `EditValue`, `EngineFault`
- **Resolved instructions** — `Tempo`, `TempoLevel`, `Dynamics`, `Movement`, `Rubato`,
  `Articulation`, `MetricalAccentuation`, `Ornament`, `Distribution`; with `tempoAt`,
  `dynamicsAt`, `positionAt`, `rubatoAt`, `isConstantDynamics`, `subNoteDynamicsSegment`,
  `movementSegment`
- **Curve geometry** — `innerControlPointsXPositions`, `bezierPoint`, `sampleSegment`,
  `tForDate`, `CurvePoint`
- **Names** — `TEMPO_MAP`, `DYNAMICS_MAP`, … and the six `*_STYLE` collection names
