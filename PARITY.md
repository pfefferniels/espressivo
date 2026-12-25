# Parity ledger

espressivo is a TypeScript port of [meico](https://github.com/cemfi/meico) whose acceptance
criterion is not "works correctly" but **"produces what the Java reference produces"**: the same
XML by value and the same MIDI bytes. XML by value is the same element tree, names, namespaces,
child order and text, with the same attributes on each element, in any order, each value equal as
text or, where both sides read as numbers, as the same number (`tests/support/xmlByValue.ts`).
Where correctness and equivalence disagree on valid input, equivalence wins — a port that silently
improves on its reference cannot be verified against it. On broken input the port has a rule of its
own, stated once (RULE E1) and measured against meico in §1, "A broken number costs one
instruction": how Java reads or refuses a text is no part of the criterion.

That rule has one carve-out, added on the maintainer's instruction in August 2026: an **obvious
bug** gets fixed rather than reproduced, provided the fix is proven not to move the output of any
reference fixture — or, where it does, provided the Java fork is patched and the affected ground
truth regenerated in the same step, so the port is never silently ahead of its reference.
Everything below is therefore one of five things — a bug fixed under that carve-out (§1), a
difference deliberately left in place (§2, §3), a behaviour that reads as a bug and is not
(§5), a feature measured against a Java baseline the reference fork predates (§8), or a piece
of the reference deliberately **not** ported (§9). §10 is a record the converter now keeps of
what it skips — grace notes — and moves no byte of what it converts. §11 lists where the
expression and comparison layers read a document differently from the renderer and now read it
as the renderer does; no renderer byte moves there either. §12 lists where the renderer's own
reading changed when it came to read the MPM record, §13 where the MIDI export's did when it
came to read the MSM record, §14 where the renderer's did, §15 where the passes over an MSM
did, and §16 what meico's MPM authoring API does that a record does not. Nothing is undocumented, and this file is
the audit trail for [README.md](README.md#equivalence-with-java-meico)'s equivalence claim.

**One divergence is large enough to change what the claim covers.** §9 removes the MEI → MPM
half of the converter: espressivo derives no performance from a score, so `convertMeiToMsm`
returns an MSM and nothing else. The equivalence claim is unchanged in kind but narrower in
scope — MEI → MSM is still byte-compared against the reference, and MSM + MPM → augmented
MSM → MIDI now runs on the reference's own documents rather than this port's.

**Two parts of the library are outside that frame entirely**, and each is separated out for
exactly that reason. The **expression module** (§7) implements a feature the Java reference does
not have at all, and is the shorter of the two: it transforms an MPM rather than applying one, and
touches no path the equivalence suites drive.

The other is **MPM v3 ornamentation** (§6), which implements a specification the Java reference does
not implement, so there is no output to be equivalent to. Its correctness standard is the spec plus
hand-computed vectors, not a reference file. Every fixture file in `tests/integration/fixtures/`
is untouched by it, and on the path the equivalence suites drive — the converter built
directly, which is where their references come from — nothing in §6 moves a byte, measured rather
than argued. There is exactly one place where §6 does change output against a Java reference, and
it is a default rather than a divergence: through the **facade**, `composite_advanced.mei`'s
`<trill>` becomes an ornament the reference has no counterpart for. §6.5 states that in full, and
states what makes the two paths agree again. **§9 has since removed that path** — the converter
writes no ornament, so the two agree unconditionally; §6.5 is kept as the record of the ruling.

**A note on the name.** Entries below cite `Mei2MsmMpmConverter.ts`, which is what the file was
called until §9 removed its MPM half. It is `src/mei/Mei2MsmConverter.ts` now, and the class is
`Mei2MsmConverter`. Older citations are left as written — they are the record of what was there
then — and §9.5's `git show` path is deliberately the old one, because that is the path at the tag.

Java citations are `File.java:line` in
[pfefferniels/meico](https://github.com/pfefferniels/meico) (a fork of cemfi/meico); TypeScript
citations are paths in this repository.

**The evidence standard every "fixed" entry below meets.** A pipeline byte-probe — 5 deterministic
all-maps fixtures and all 16 MEI fixtures, each through MSM, MPM, augmented MSM, raw MIDI and
expressive MIDI, with generated UUIDs canonicalized — produces a transcript hash of
`169e964bd492bc6a256cea4cea9cfab748c0502da289bc4be03892ae7b726c1e` through `TD2`. Every
fix here was measured on a clean build against a clean build of the commit before it, and all but
one **left that hash unchanged**.

The exception is the segment-end fix (`TD3`), which moves it by construction — it changes rendered
velocities. A fix in that class is shipped only with the reference moved underneath it in the same
step: the Java fork is patched, the affected ground truth is regenerated from the patched fork, and
the port's agreement with the _new_ reference is then measured directly. `TD3`'s entry below states
what that measurement returned, and the standing hash from `TD3` onwards is
`6e0124f58aa5375e7123d860d35d5116a52470efe1db7175159b9b2076d7b24b`.

---

## Numbers and attribute order are written as JavaScript writes them

|            |                                                                                                                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Java       | `Double.toString` writes every number (`720.0`, `1.0E-4`); attributes stand in the order added; `toXml` writes `<?xml version="1.0"?>` before the root and a newline after it                                                    |
| TypeScript | `String` writes every number (`720`, `0.0001`); attribute order is not reproduced; `writeMsm` and `writeMpm` write the root element alone (RULE F2a)                                                                             |
| Guard test | `tests/support/xmlByValue.test.ts`; `tests/mpm/render/performedNotes.test.ts`, "writes the seeded attributes, each number as String writes it"; `tests/api/pipeline.test.ts`, "serializes without an XML declaration (RULE F2a)" |

**A deliberate, permanent divergence, decided by the repository owner.** A number's spelling and
the order of an element's attributes are artifacts of Java and XOM, not of MSM or MPM: a reader of
either format reads a number's value and an attribute by its name. This port writes every number
as `String` writes it, the shortest text that reads back to the same double, and writes attributes
in an order of its own, such as `writeMsm`'s: the attributes the record does not model first, and
then its fields, in table order. Its output is the same XML by value as meico's and the same
MIDI bytes (`docs/equivalence.md`): the same element tree, the same attributes on each element in
any order, each value equal as text or, where both read as numbers, as the same number.

A frame bound of the MPM v3 temporal grammar (`@frame.offset`, `@frame.start`, `@frameLength`)
is the one number not written as `String` writes it where that is an exponent form, below 1e-6
or from 1e21: the grammar has no exponent, so `positionalNumber` writes the same digits in
positional notation (`-0.0000008ticks`), which reads back to the same value. Java's
`Double.toString` writes `-8.0E-7ticks` there, which meico's own grammar does not read. Guard
tests: `tests/mpm/read/temporalGrammar.test.ts`, "positionalNumber", and
`tests/mpm/record/xml.test.ts`, "a temporal value of an exponent magnitude".

The XML declaration is of the same kind: `<?xml version="1.0"?>` states XML's defaults, so a
document reads alike with it or without it. A caller writing a file that must match one meico
wrote prepends it and a final newline.

What that covers:

- Every number the converter writes into MSM. A whole number differs from meico's by its
  trailing `.0`, most often in `@date`, `@midi.pitch`, `@duration`, `@octave` and `@accidentals`;
  a part's opening `timeSignature` and `keySignature` are dated `0`, and a key signature's
  accidentals are `midi.pitch="5"` and `value="1"`.
- Every number of a performed MSM the record holds (§14): those the render writes on a performed
  note (`date.perf`, `duration.perf`, `date.end.perf`, `velocity`, `milliseconds.date`,
  `milliseconds.date.end`, `tuning.offset`, the parked articulation values and the detuning) and
  on a channel volume entry, and those the score brought, such as `@date`: a note at the default
  velocity carries `velocity="100"`, and a note the score dated `1440.0` is dated `1440`.
- The order of a performed element's attributes. meico's passes add each attribute when they
  first write it, so its order records which pass came first; here `writeMsm` writes the
  attributes the record does not model first, as the score has them, and then each field the
  record holds, in table order.
- The order of the attributes of each element the converter writes into MSM. meico's converter
  adds them in the order its code sets them; here the converter's MSM is a record, and
  `writeMsm` writes each element's attributes the record does not model first, in the order the
  converter set them, and then each field, in table order: a note's `xml:id`, which meico writes
  first, is written last, after its `pitchname`, `accidentals` and `octave` and its other fields.
- Java's scientific notation (`1.2345678E7`, `1.0E-4`, from `>= 1e7` and below `1e-3`) and the
  sign of zero: `1.2345678E7` and `12345678` are the same number, and `-0.0` equals `0` (the note
  in `tests/support/xmlByValue.ts` says why).

The MIDI is unchanged and is compared byte for byte: the export reads every value as a number,
and no spelling or attribute order reaches a MIDI event. Readers accept both spellings, so a
document meico wrote reads as before: `720.0` and `720`, `1.0E-4` and `0.0001` are the same number.

---

## 1. Fixed bugs

Each of these was a defect in the Java reference or in the port. Each is fixed, guarded by tests
that fail if the fix is reverted, and proven not to touch fixture bytes.

### `articulateNote` no longer hangs

|                           |                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| Item                      | `TD1`, approved 2026-08-08                                                                |
| Java                      | `ArticulationData.java:197`                                                               |
| TypeScript                | `src/mpm/render/articulation.ts`, `articulatedBy`                                         |
| Guard tests               | `tests/mpm/render/articulation.test.ts`, "absoluteDurationChange, the halving TD1 guards" |
| Reachable from a fixture? | No — no fixture carries `absoluteDurationChange`                                          |

Java writes the `absoluteDurationChange` loop as
`for (double reduce = 2.0; durNew >= 0.0; reduce *= 2.0)` with no guard, **and that loop never
terminates**: `reduce` doubles to `Infinity`, `durNew` converges back to the unchanged
`duration`, and `>= 0.0` stays true forever. The comment on that same Java line — "as long as
the duration change causes the duration to become 0.0 or negative" — describes the inverse
test, so the code contradicts its author's stated intent.

The port instead uses the spelling Java's own `ArticulationDef.java:420-423` gives the same
computation (mirrored in `articulatedByDef`, `src/mpm/render/articulation.ts`): **both**
the `duration > 0.0` guard **and** `durNew <= 0.0`. Both are needed. With `<=` alone and no
guard, a note whose `duration.perf` is zero or negative plus a negative change still spins
forever — and a zero `duration.perf` is not hypothetical, the reference output
`tests/integration/fixtures/performance-reference/composite_advanced_augmented.msm` carries
one.

This one was repaired long before the others because it hangs the renderer on **well-formed**
MPM: a document using `<articulation absoluteDurationChange="…">` produces no output and no
error, forever.

**Second observable consequence, stated so it is not discovered later.** The branch ends with
`addToListAttribute(note, 'modified', …)`, which `ArticulationDef`'s equivalent does not have.
It now sits _inside_ the guard, so a note with `duration.perf <= 0` and a non-zero
`absoluteDurationChange` no longer gets its `modified` list entry. That is serialization-visible
and deliberate: announcing a modification on a note whose duration was provably not touched is
worse. Two unit tests assert the absence directly, so the choice is pinned rather than
incidental.

**Evidence** ([TD1] entries): zero fixtures reach the branch
(`grep -rl absoluteDurationChange tests/integration/fixtures` ⇒ 0 files); the pipeline probe
hash is unchanged on both sides; and three negative controls, of which the decisive one is that
the comparison-only fix (`<=` without the guard) passes every other assertion and **still hangs**.

### `Msm.getMinimalPPQ` — a port bug fixed _toward_ Java

|            |                                                            |
| ---------- | ---------------------------------------------------------- |
| Item       | `T9b`                                                      |
| Java       | `Msm.java:254-279` (integer division at `:262` and `:270`) |
| TypeScript | `src/msm/record/time.ts`, `minimalPulsesPerQuarter`        |

A divergence discovered in the port and closed, not opened. Java declares both `ppq` and
`subdivs` as `int` (`:255`, `:261`, `:269`), so `ppq / subdivs` truncates; the port used float
division, which agrees with Java only while `subdivs` divides `ppq` evenly — exactly the region
the five pre-existing unit tests lived in. With ppq 720 and duration 22, Java returns 32 and the
port returned 1. `minimalPulsesPerQuarter` truncates with `Math.trunc` at both sites; every
expected value in its tests (`tests/msm/record/time.test.ts`) was produced by **running the Java
arithmetic** (a standalone replica of `Msm.java:254-279` compiled and run with `javac`/`java`),
not by observing the TypeScript.

It has no caller in `src/` — Java's only caller is `exportPitches`, which is out of scope and
was removed — so no fixture path could reach the change.

### The movement fixes, mirrored from the Java fork

|            |                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Item       | `T20b`, ground-truth regeneration approved 2026-08-08                                                                                |
| Java       | `pfefferniels/meico@1b3711f0`, "Fix movementMap XML round-trip and rendering fidelity"                                               |
| TypeScript | `src/mpm/render/movement.ts`, `readMovementInstructions`; `MOVEMENT_TABLE` in `src/mpm/record/tables.ts`; `src/mpm/data/movement.ts` |

This is a divergence from **upstream cemfi/meico**, not from the reference the port is verified
against: the fork fixed five things about `movementMap`, the port mirrors all five, and the
Java-generated reference fixtures were **regenerated from the fixed fork** so that the
equivalence suite tests the corrected behaviour.

1. `MovementData`'s XML constructor reads `controller` as a plain, no-namespace attribute.
2. `addMovement` serializes `controller` (after `protraction`, before `xml:id`).
3. `getMovementDataOf` parses `curvature`, `protraction` and `controller`.
4. The movement sampling step became a knob instead of a literal (see D1 below).
5. The reference generator's movement cases use normalized 0..1 positions — see
   ARCHITECTURE.md RULE U3 for the double-scaling bug this uncovered (fixtures had stored
   16129 = 127 × 127).

**Ground-truth provenance.** Every `tests/integration/fixtures/**` file involving movement
derives from `meico@1b3711f0`. A durable snapshot of the same changes as a patch on the
preceding commit `450193e4` exists at
`/Users/nielspfeffer/Projects/mpmify/ml/patches/meico-movement-fixes-on-450193e4.patch`,
sha256 `3c5fc1b22b5f0312b649bd33e0ac85d31bc36d43759fd005ed287c81ac9704f5`.

**D1, a structural sub-divergence with no behavioural effect.** Java's fix added a mutable
static `MovementMap.movementSampleMaxStep = 0.1`. Shared mutable statics are prohibited by the
immutability policy (ARCHITECTURE.md RULE I5), so the port moved the knob to
`RenderOptions.movementSampleMaxStep` (`src/mpm/RenderOptions.ts`), reachable from the facade as
`PerformOptions.movementSampleMaxStep`. The default is unchanged and every fixture is generated
with it, so output is byte-identical. **Corollary for anyone regenerating fixtures: leave the
Java static at its default**, or the references stop matching.

### The two Java typos in `Mpm.isInNamespace` are now accepted in both spellings

|             |                                               |
| ----------- | --------------------------------------------- |
| Item        | `TD2`                                         |
| Java        | `Mpm.java:214` and `Mpm.java:218`             |
| TypeScript  | `src/mpm/names.ts`, `isMpmElementName`        |
| Guard tests | `tests/mpm/names.test.ts`, `isMpmElementName` |

`Mpm.java:214` has `'accentuation '` **with a trailing space** and `Mpm.java:218` misspells
`dynamicsGradient` as `'dynamcisGradient'`, so the reference rejects both correct spellings.
The port now accepts **all four**: the corrections, because they are the names every schema and
every other tool writes, and the misspellings, because a document written by Java meico may
legitimately carry them.

Accepting both directions is what makes this safe. The vocabulary is a strict **superset** of
the reference's, so no name the reference accepts is rejected here; the only behavioural change
is that two names the reference wrongly rejected are now recognized. Deleting either typo would
be a regression, and a comment at each case label says so.

**Why the byte-probe is not the interesting evidence here.** `isMpmElementName` has **zero callers
in `src/`** — it is a public utility for consumers of the library, and nothing in the MEI/MSM ⇒
MIDI pipeline consults it. The probe hash is unchanged, necessarily. Two tests carry the weight
instead: one asserts all four spellings are accepted, the other that near-misses
(`'accentuation  '`, `'dynamicsGradiant'`, …) are still rejected, so "accept both spellings"
cannot decay into "accept anything close". The first of those replaced a T22 test that pinned
the corrections as _rejected_ — that inversion is the deliberate half of this entry.

### P1 — a definition with a broken number is skipped

|             |                                                                                                                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item        | `TD2`                                                                                                                                                                                              |
| Java        | `TempoDef.java:88`, `DynamicsDef.java:88`, `RubatoDef.java:135,148,153-154`, `AccentuationPatternDef.java:113,122-136,198-212`, `ArticulationDef.java:100-133`, `OrnamentDef.java:253-261,519-525` |
| TypeScript  | `src/mpm/record/definitions.ts`, `defValueOf` in `src/mpm/record/view.ts`, `isReadableOrnamentDef` in `src/mpm/record/ornament.ts`                                                                 |
| Guard tests | the malformed-value cases of `tests/mpm/record/definitions.test.ts`, `tests/mpm/record/ornament.test.ts` and `tests/mpm/record/view.test.ts`                                                       |

A definition is one value, such as a pattern or a warp, and without one of its numbers it would be
another. Its reader refuses it whole and reports it, as meico's factory catches the exception,
prints it and leaves the definition out of its style. An instruction that names it finds no
definition of that name. A v3 frame bound is the exception: one that is no temporal value takes its
default (§6).

What a number is differs from meico only in spellings no document means
(`src/supplementary/number.ts`). Java also reads a type suffix (`90d`), a hexadecimal literal, `NaN`
and `Infinity`; here each is broken.

Every fixture is well-formed, so the probe hash is unchanged.

### A broken number costs one instruction

An attribute that should hold a number and holds `12abc` or nothing reads as if it were absent
(`readable` in `src/fields/read.ts`). A default takes its place where the attribute has one, and an
instruction or entry that cannot do without it is skipped (`lackedBy` in `src/mpm/record/view.ts`);
the one before it stays in force. A render reports each through its `Report` sink (`reportUnread` in
`src/mpm/render/unread.ts`), and writes no NaN for it.

meico has no rule. Where it happens to catch the exception it drops the map or part around the
number, and where it does not, the render aborts:

| Broken                                                                                                                                                      | meico                              | Here                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------ |
| `@date` of an instruction                                                                                                                                   | the whole map is dropped           | the instruction is skipped                       |
| `@date` of an MSM map's entry                                                                                                                               | the whole map is not performed     | the entry is not performed or exported           |
| `@beatLength`                                                                                                                                               | aborts                             | the `<tempo>` is skipped                         |
| `@milliseconds.offset`                                                                                                                                      | aborts                             | the `<asynchrony>` is skipped                    |
| `@scale` of an `<accentuationPattern>`                                                                                                                      | aborts                             | the pattern is skipped                           |
| `@meanTempoAt`, `@curvature`, `@protraction`, a movement's `@transition.to`, a number of a `<rubato>`, `<articulation>`, `<ornament>` or `<distribution.*>` | aborts                             | absent: the definition's value, else the default |
| a level (`@bpm`, `@volume`, their `@transition.to`) that names no definition                                                                                | 100                                | the same                                         |
| a `<measurement>`'s `@value`                                                                                                                                | aborts                             | the measurement is left out                      |
| `@pulsesPerQuarter` of a performance or an MSM                                                                                                              | the performance is dropped; aborts | 720                                              |
| an MPM part's `@number`, `@midi.channel` or `@midi.port`                                                                                                    | the part is dropped                | the same: nothing says which part it performs    |
| `@date`, `@target.date` of a `<goto>`                                                                                                                       | the jump is not taken              | the same                                         |
| `@numerator`, `@denominator`, under an accentuation                                                                                                         | aborts                             | 4                                                |
| a score note's `@date`                                                                                                                                      | the whole score is not performed   | the facade refuses the MSM (RULE E3a)            |

`1.0` and `720.0` are whole numbers here, so a part numbered `1.0` performs and a performance at
`720.0` is listed; `Integer.parseInt` refuses both.

Some numbers can be read and still say nothing. These follow the same rule:

| Input                                                               | meico                             | Here                                       |
| ------------------------------------------------------------------- | --------------------------------- | ------------------------------------------ |
| a `<rubato>` whose `@frameLength` is 0 or below                     | NaN, or a warp over its magnitude | no warp                                    |
| `@milliseconds.timingBasis="0"`                                     | runs out of memory                | derived, as where it is absent             |
| a `<distribution.list>` without a measurement                       | aborts                            | skipped                                    |
| a compensating triangle without a `@degreeOfCorrelation`, or with 0 | aborts                            | skipped                                    |
| an `<accentuationPattern>` whose name no style in scope defines     | aborts                            | skipped                                    |
| an `<accentuationPatternDef>` without an `<accentuation>`           | aborts                            | 0 throughout                               |
| an `<asynchronyMap>`'s `<style>`                                    | aborts                            | no span of its own: the one before runs on |
| a `@pulsesPerQuarter` of 0 or below                                 | NaN, negative times or none       | 720                                        |
| an ornament's `@intensity` below 0 over several chords              | the first at Infinity             | the first stays at its own date            |

A missing attribute is not a broken one. meico's MEI import writes a `<tempo>` without
`@beatLength`, and such an instruction takes effect as it does in meico.

No reference fixture holds an input above, and the gate is unchanged. _Pinned:_
`tests/mpm/render/perform.test.ts` ("a broken number"), `tests/mpm/render/unread.test.ts`,
`tests/mpm/record/view.test.ts` ("lackedBy", "an instruction with a broken date"),
`tests/comparison/malformedValues.test.ts`, which holds the renderer and the comparison to one
reading, `tests/msm/midiEvents.test.ts`, `tests/msm/record/sequencing.test.ts` and
`tests/api/pipeline.test.ts`.

### P2 — a movement that cannot inherit a position is skipped, not placed at 0

|             |                                                                   |
| ----------- | ----------------------------------------------------------------- |
| Item        | `TD2`                                                             |
| Java        | `MovementMap.java:200`                                            |
| TypeScript  | `src/mpm/render/movement.ts`, `readMovementInstructions`          |
| Guard tests | `tests/mpm/render/movement.test.ts`, "position inheritance" block |

A `<movement>` with no `position` inherits the preceding movement's `transition.to`. If that
preceding movement has no `transition.to` either, Java dereferences null and throws a
`NullPointerException` that aborts the entire render; the port silently used **0**, placing the
movement at "fully released" as though that were a real reading — a wrong pedal position
rendered into the MIDI with no signal that anything was missing.

Neither behaviour is defensible, so the inherited position is null for that case
(`inheritedPositionsOf`) and the reader reports and reads null, skipping **that one movement** while the rest of the
map renders. This is the interior's house policy for malformed input (ARCHITECTURE.md RULE E1,
logs-and-returns-null) and the same shape the def factories use, which is why it was preferred
over a typed throw: an aborted render is Java's behaviour and is worse than a skipped movement.

Note what did **not** change here: which entries the scan examines. That bound was off by one
too, and is fixed separately — the last entry in this section. The two meet in one place: a
`<movement>` at entry 0 with no `transition.to` now takes this skip, where before the bound
alone kept it out of reach.

### P4 — `RandomNumberProvider` rejects an index it cannot serve

|             |                                                                          |
| ----------- | ------------------------------------------------------------------------ |
| Item        | `TD2`                                                                    |
| Java        | present identically in `RandomNumberProvider.java` — this fixes both     |
| TypeScript  | `src/supplementary/RandomNumberProvider.ts`, `requireUsableIndex`        |
| Guard tests | `tests/supplementary/RandomNumberProvider.test.ts`, "index guards" block |

`getValue` and `getValueDouble` now reject a non-finite index, or one above
`RandomNumberProvider.MAX_INDEX` (10 million), with `OutOfRangeError`. The realistic route in is
arithmetic rather than a hand-written call: `ImprecisionMap` computes its index as
`milliseconds.date / millisecondsTimingBasis`, so one malformed date is enough.

**The rejected inputs did not all misbehave in the same way, and one of them did not misbehave at
all.** Measured on the unguarded build, Node 23.8:

| index       | unguarded behaviour                                                                                                                | guarded             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `NaN`       | `getValue` and `getValueDouble` call each other until the stack overflows — `RangeError: Maximum call stack size exceeded`         | `OutOfRangeError`   |
| `Infinity`  | draws and memoises without bound for ~3.4 s, then a bare `RangeError: Invalid array length`                                        | `OutOfRangeError`   |
| `1e12`      | same, ~1.9 s                                                                                                                       | `OutOfRangeError`   |
| `-Infinity` | **not pathological**: `Math.max(0, -Infinity)` is 0, so `getValue` returns `series[0]` in ~1 ms and `getValueDouble` returns `NaN` | `OutOfRangeError`   |
| `MAX_INDEX` | returns, 178 ms / 236 MB                                                                                                           | returns, same value |

The `-Infinity` row is the one worth stating plainly, because it is a behaviour change that was
not a repair of a crash: an infinite index used to quietly mean "the first value in the series",
and now it is an error. That is deliberate. A wrong answer dressed as a right one is worse than a
failure, the caller cannot tell the two apart, and the same arithmetic that produces `Infinity`
produces `-Infinity`. Testing `Number.isFinite` is also the honest spelling of the precondition —
screening only for the two loud failure modes would have left the quiet one in place.

`MAX_INDEX` is drawn from the cost curve rather than chosen: 10^7 costs 178 ms and 236 MB, 10^8
costs 1.7 s and 1.5 GB, and 10^9 spends 1.9 s allocating before V8 refuses to grow the array. The
limit sits at the last value that is merely expensive; at the default 100 ms timing basis it
stands for about eleven days of music, where a real document reaches an index in the hundreds.

For the record, the inherited description of this bug says it
"hangs". On this runtime it does not: it allocates for a few seconds and then dies with an
untyped `RangeError`. The table above is what a re-run reproduces.

**The guards are pure preconditions, and that is the load-bearing claim**, because the number and
order of draws _is_ the rendered performance. They allocate nothing, draw nothing and
touch no field. Proven rather than argued: a probe drawing 7,673 values across all five
distributions at three seeds — plus fractional, negative and zero indices — hashes identically on
the unguarded and guarded builds
(`82697d7bf7787eef7b28eff44b7933a5c699354df942001f8907538632bf0a46`). A unit test additionally
asserts that a rejected call leaves the following sequence bit-identical to a fresh provider's.

This diverges from Java deliberately, in the same direction as `TD1`: unusable-on-input beats
hangs-or-overflows.

---

### `AccentuationPatternDef.getAccentuationAt` — the segment-end bug

|                           |                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | `TD3`, ground-truth regeneration approved 2026-08-09                                                                                  |
| Java                      | `pfefferniels/meico@1d662105`, "Fix getAccentuationAt segment-end selection (dead condition)" — `AccentuationPatternDef.java:316-320` |
| TypeScript                | `src/mpm/record/definitions.ts`, `accentuationAt`                                                                                     |
| Guard tests               | `tests/mpm/record/definitions.test.ts`, "accentuationAt"                                                                              |
| Reachable from a fixture? | **Yes** — `metrical_accentuation` and `all_maps`, both regenerated                                                                    |

`segmentEnd` is meant to become the _next_ accentuation's beat, so that each transition ramps to
its own segment's end. Upstream's guard reads `i > this.accentuations.size() - 1`, but the loop
starts at `size - 1` and only counts down, so **the condition can never hold**. `segmentEnd`
therefore stayed at `length + 1.0` and every ramp ran to the end of the whole pattern, flattening
the interpolation of all but the last accentuation. The Java comment on that line — "if it is
between two accentuations" — describes the test the code fails to make.

**The asymmetry in the fix is deliberate, and is the part worth reading twice.** Only an
accentuation that _has_ a successor gets the next one's beat; for the **last** accentuation the
guard does not fire and `segmentEnd` keeps `length + 1.0`, so the final segment still ramps to the
pattern end. That is not an oversight left in the correction — it is what `i < size - 1` means, and
the fork's probe (`mpmify/ml/java/AccentFixProbe.java`) prints the same
`0.05547850208044383` = 40/**721** for the last segment before and after the patch, where 721 is
`2880 + 1 - 2160` and not `2880 - 2160`. A "tidier" fix that also moved the last segment's end
would diverge from the reference.

**Why this one needed the fork patched first.** Unlike every other entry in §1, this fix moves
fixture bytes, and the pre-existing ground truth stored the _buggy_ value:
`all-maps-reference/metrical_accentuation_augmented.msm` contained `velocity="100.0003471017008"`
= `100 + 1/2881`, against the corrected `100.00138888888888` = `100 + 1/720`. So the repair is the
`T20b` pattern — patch the fork, regenerate, mirror — landing as one gated item. The Java side is
`meico@1d662105`; the ground truth was regenerated from that commit by `GenerateAllMapsReference`.

**What the regeneration moved, categorized.** Of the 40 generated all-maps files, 23 were
byte-identical, 13 differed only in UUIDs, two were the nondeterministic
`imprecision_timing_augmented.msm` and `imprecision_timing_expressive.mid`, and exactly **two**
carried a semantic change — and in both it was `note@velocity` and nothing else:

- `metrical_accentuation_augmented.msm`: four distinct values, `100 + k/2881` → `100 + k/720` for
  k = 1..4 (the pattern's anchors are 720 ticks apart).
- `all_maps_augmented.msm`: eight values, each moved by exactly `k/720 - k/2881` for k = 1..4,
  matching to within 1e-14. `all_maps` carries its own four-anchor pattern, so it is the same bug
  in a second document.

Both were confirmed to be the fix rather than run-to-run noise by generating twice from the same
classes (identical apart from UUIDs) and once from a rebuilt pre-fix `AccentuationPatternDef`
(reproducing exactly the committed values).

**Agreement with the new reference, measured.** Running the equivalence gate's own comparison over
all eight all-maps fixtures, the maximum absolute deviation between the port and the regenerated
Java reference across the 863 attributes it compares is **exactly 0** — the suite passes even with
the tolerance set to zero. Reverting the one character reintroduces eight `note@velocity`
diffs of 1.04e-3 to 4.17e-3 in `metrical_accentuation`.

**The tolerance blind spot this bug exposed, stated because it outlived the bug.**
`tests/integration/all-maps-equivalence.test.ts` compares numeric attributes with a tolerance of
**0.01**, and the largest divergence this bug produced is 4.17e-3. The **equivalence gate** is
therefore green on a tree with the bug reintroduced and the corrected ground truth in place —
measured, not hypothesized. A green verify was never evidence for this fix, and the istanbul branch map was
not either: it showed the guard as a dead branch, which proves only that the _buggy_ condition
never fires, not that no fixture reaches the _fixed_ one. What does the work is the unit tests: the
same reverted tree fails four of them, in both the direct and the parse path.

### `Element.toXML` declared the default namespace on every element instead of once

`src/xml/XomTypes.ts`. The serializer emitted `xmlns="…"` for every element carrying a
namespace URI, where Java XOM emits it only where the namespace changes — in practice once, on
the root. A 2185-byte reference MPM came back out at 3527 bytes with the declaration repeated
32 times.

**It was invisible because the gate was laundering it.** `cross-validation.test.ts` carried a
normaliser that collapsed the repeats on both sides before comparing, so the suite compared a
cleaned-up version of our output rather than our output. The normaliser has been deleted. With
the defect deliberately reinstated, `tests/integration/xml-round-trip.test.ts`, which compares the
serialized text and counts each namespace's declarations, goes red; cross-validation does not,
because it compares XML by value and a namespace declaration is not part of the value.

The rule now applied is the one XML specifies: a default-namespace declaration is emitted only
when an element's namespace differs from the one it inherits. Three consequences, the third of
which means the old behaviour was not merely verbose but wrong:

- the root of a namespaced document still declares, having inherited nothing;
- a child in its parent's namespace declares nothing;
- a child with **no** namespace inside a namespaced parent emits `xmlns=""`, undeclaring it.
  Without that the child would silently inherit its parent's namespace on reparse.

A prefixed element declares its own prefix and leaves the default namespace in scope untouched.

### `Attribute.detach()` was a silent no-op on everything that came out of the parser

|                           |                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | `TD4`                                                                                                                                                   |
| Java                      | `nu.xom.Attribute.detach()` — XOM removes the attribute from its parent unconditionally; an attribute in a parsed XOM document always knows its element |
| TypeScript                | `src/xml/XomTypes.ts` — `Element.wrap` at `:389`, the parent wiring at `:418`, `Attribute.detach` at `:264`                                             |
| Guard tests               | `tests/xml/XomTypes.test.ts`                                                                                                                            |
| Reachable from a fixture? | **No** — no conversion or rendering path detaches a parser-sourced attribute; proven by probe, see below                                                |

A port bug, and the second half of one that was only ever half fixed. This layer emulates XOM on
top of `@xmldom/xmldom`, and it keeps its own parent pointers rather than reading the DOM's.
`Element.wrap` sets `_xomParent` on every child element and text node it creates (`:429`, `:435`)
but did not set it on the attributes it creates — while `Attribute.detach` acts only
`if (this._xomParent)`. So `detach()` on any attribute that came out of the parser did nothing at
all, silently, and the attribute stayed in the serialized XML.

The `Attribute.detach` override itself dates to the pre-refactor baseline (`62c125f`), where it
fixed the same defect for **constructed** elements: `XomNode.detach`, which it overrides, searches
child nodes only, so before that override a detached attribute survived serialization in every
case. `Element.addAttribute` sets the parent, so the override worked from the day it was written —
for attributes the code had built itself. Nothing set the parent on the parser's side, so parsed
documents kept the bug for another year. The two halves are now symmetric: **every** attribute
that sits on an element carries `_xomParent`, whichever route put it there.

**The live consequence** is any removal of an attribute from a parsed tree by detaching it: the
code that removed an `xml:id` reports it gone while the serialized XML still carries it. The one
assignment fixes every such site, and the tests above pin it on parsed trees.

**Why the parent is assigned directly rather than routed through `addAttribute`.** `addAttribute`
would also set the parent, but it first removes any same-named attribute, and its lookup
(`getAttribute(name, undefined)`) matches on **local name or qualified name**. Adding a plain `id`
to an element that already carries `xml:id` therefore deletes the `xml:id` — measured, not
inferred: `addAttribute('xml:id')` then `addAttribute('id')` leaves an element with **one**
attribute, while the parser's direct push leaves both. Routing `wrap` through it would have
introduced silent attribute loss on any document with a local-name collision across namespaces.
No fixture has one (0 collisions over 10 368 attributes on 3 020 elements across all four fixture
directories), which makes it worse rather than better — an unexercised corruption is one no test
would have caught. The direct assignment also cannot reorder anything, and attribute storage order
is byte-visible in serialization.

**Evidence that fixture bytes cannot move.** The standing pipeline probe returns
`6e0124f58aa5375e7123d860d35d5116a52470efe1db7175159b9b2076d7b24b` on both builds, with the two
JSON transcripts `diff`-clean. A wider TD4-specific probe — 306 hashed checks over **88** fixture
files: MEI conversion, both reference sets performed from parsed MSM+MPM, augmented MSM, raw and
expressive MIDI, plus parse/serialize identity, `copy`, `fixDuplicateIds`, `removeAllAttributes`
and `removeAllElements` — moves **exactly** the 64 checks that detach a parsed attribute on
purpose, and not one of the other 242. On the old build those 64 all hash to the _unchanged_
document, which is the bug stated as a measurement.

### Two map reads that skipped attributes Java reads, and the fixture blind spot that hid them

|                           |                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | `E1`/`E2` — reported by the mpmify v4 data generator, from outside this port                                                           |
| Java                      | `ArticulationMap.java:310-356`, `DynamicsMap.java:344-350`                                                                             |
| TypeScript                | `src/mpm/render/articulation.ts`, `readArticulationInstructions`; `src/mpm/render/dynamics.ts`, `readDynamicsInstructions`             |
| Guard tests               | `tests/mpm/render/articulation.test.ts`, "readArticulationInstructions"; `tests/mpm/data/dynamics.test.ts`, "readDynamicsInstructions" |
| Reachable from a fixture? | **No** — for a reason worth reading, see below                                                                                         |

Two port bugs of the same shape: a map's reader stopped short of attributes its Java
counterpart reads, so the values were silently dropped on the way in.

The articulation reader read the identifying fields and stopped. The twelve numeric modifiers an
`<articulation>` may carry itself — `absoluteVelocity`, `relativeVelocity`,
`absoluteVelocityChange`, `absoluteDuration`, `absoluteDurationChange`, `relativeDuration`,
`absoluteDelay`, `absoluteDurationMs`, `absoluteDurationChangeMs`, `absoluteDelayMs`,
`detuneCents`, `detuneHz` — were never read, so every one of them kept its neutral default and an
inline articulation rendered as the **identity**. `ArticulationData`'s own XML constructor parses
all twelve; it is simply not the path the map takes. The dynamics reader had the same omission in
its transition branch: `curvature` and `protraction` were never read, leaving both null, so every
transition rendered on the straight Bézier whatever curve the document asked for. Both now read
what Java reads, in Java's order, and the two curve parameters pass the boundary guards Java
applies (`curvature` into `[0, 1]`, `protraction` into `[-1, 1]`) on the way in. Java's
`addDynamics` clamps them on the way out as well (`DynamicsMap.java:91-163,225-230`); a record is
written with the values it holds (§16).

**The fixture blind spot, which is the part worth keeping.** Both defects survived every
equivalence suite because the fixtures cannot express them. Every `<articulation>` in
`tests/integration/fixtures` carries `name.ref` and `noteid` and nothing else, and every
`<dynamics>` with a `transition.to` carries `curvature="0.0" protraction="0.0"` — which is what
the fields default to anyway. So the reference corpus agreed with a port that read neither, and
kept agreeing. The gap was found from outside, by generating MPM documents with literal non-zero
values and comparing the two renderers directly. The guard tests above therefore build their XML
rather than reach for a fixture, and that is deliberate: a fixture cannot pin this.

**Evidence.** An independent probe — 407 hashed checks: all 16 MEI fixtures through MSM,
MPM, augmented MSM, raw and expressive MIDI; all 16 reference MSM+MPM pairs performed from disk;
6 all-maps fixtures; and the XML-layer operations over 88 fixture files — returns
`528b234043d64d532428c72a176d34ca2d6e1e1831428f4bee3cafe1e64b2175` on both builds, so no fixture
byte moves and the standing transcript hash above is untouched. That is only meaningful with a
driven control, because a probe blind to the fix would report the same thing: injecting inline
modifiers into every `<articulation>` of the reference MPMs moves all three fixtures that have
articulations and none of the one that does not, and replacing `curvature="0.0" protraction="0.0"`
with a real curve moves all three that have transitions and not the one that does not. The
instrument sees the fix; the fixtures do not exercise it.

**End to end.** A 40-piece pilot of generated MPM documents that _do_ carry these attributes
(mpmify `ml/node/generate_v4.mjs`, seed 20260809, all six v4 maps), rendered by both this port and
the Java fork and compared field by field — 124 134 scalar comparisons — goes from **3169
differing values, 3133 of them outside the libm envelope** to **37 differing, 0 outside it**.
Velocity, the field E1 and E2 both land on, goes from 2408 of 4513 disagreeing to **0**;
`milliseconds.date.end` from 735 (725 out of envelope) to 11, all within envelope and at most
2 ULP. What is left is only the `pow`/`log` divergence between Java's fdlibm and macOS' libm on
millisecond fields, and that attribution is itself controlled: the same 40 pieces with tempo
transitions and rubato stripped — the configuration with no `pow`/`log` on the render path at
all — compare **bit-exact, 124 134 comparisons, 0 differing**.

### `parseDocument` — a UTF-8 BOM no longer rejects the document

|                           |                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------- |
| Item                      | `CMP1`                                                                             |
| Java                      | `XmlBase.java:99`, `:128`, `:162`; `mei/Helper.java:1042`, `:1061`                 |
| TypeScript                | `src/xml/XomTypes.ts` — `stripByteOrderMark`, applied in `parseDocument`           |
| Guard tests               | `tests/xml/XomTypes.test.ts` (Builder), `tests/api/bom-tolerance.test.ts` (facade) |
| Reachable from a fixture? | No — no fixture carries a BOM; reached from the MPM format's own sample corpus     |

A port bug fixed _toward_ Java, in the same sense as `Msm.getMinimalPPQ` above: Java accepts
these documents and the port did not.

**Why Java accepts them.** Every Java entry point hands XOM **bytes** —
`builder.build(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)))`
(`XmlBase.java:99`, and identically in `Helper.java:1042`/`:1061`), `builder.build(inputStream)`
(`:128`), or `builder.build(file)` (`:162`). XOM parses all three through a SAX/Xerces
`XMLReader`, and for a byte stream a leading `EF BB BF` is the UTF-8 encoding signature of
XML 1.0 §4.3.3 and Appendix F: it is consumed while determining the encoding, before the
document entity begins. Nothing in Java ever sees it as content.

**Why the port did not.** `Builder.build` takes a `string` and calls
`DOMParser.parseFromString`. By then the bytes have been decoded, and the signature has become
a U+FEFF **character** sitting in front of the XML declaration. `@xmldom/xmldom` treats that as
content outside the root and raises a fatal error — `processing instruction at position 1 is an
xml declaration which is only at the start of the document` — so the whole document is refused.
The divergence is an artefact of parsing characters where Java parses bytes; it is not a
decision either side made about BOMs.

**Where the fix goes, and why not higher up.** In `parseDocument`, which is the one choke point
every document passes through: `Builder.build`, which the `Mei` constructor uses, and
`parseLaidOut` (`src/xml/layout.ts`), which `readMpm` and `readMsm` use. The obvious alternative, `src/api/parse.ts`, cannot do it:
`parseOrThrow` receives an already-bound `() => parse(text)` closure and never sees the text, so
normalising there would have meant changing its signature and would still have covered only the
facade — leaving the expression engine, and any future module that follows its raw-`Builder`
discipline, still unable to read a BOM'd file.

**Exactly one leading mark is removed.** U+FEFF is only a signature at position 0; anywhere else
it is ZERO WIDTH NO-BREAK SPACE and is ordinary character data, which the guard tests pin. A
_run_ of marks is not stripped either: the second one is content, content before the declaration
is an error, and Java rejects that case too — so over-normalising it would open a new divergence
in the course of closing one.

**Not reachable from any fixture, and reached constantly outside them.** No file under
`tests/integration/fixtures/**` carries a BOM, which is why the port could refuse them for as
long as it did. Three of the six encodings in the MPM format's own sample corpus do carry one,
including both of its multi-performance documents (Telemann _Grave_ TWV 51-D7 with Baroque/Fast/
Romantic, and Vulpius _Die helle Sonn_ with Baroque/Romantic/Amateur) — the only real
multi-performance MPM available to the comparison module, and the reason the item was pulled
forward. All four BOM-affected sample files parse after the fix; before it, three of them threw.

**Evidence.** `npm run verify` green at 4005 tests, up from 3992 — the 13 added are all new
assertions, and no existing test changed. Because the fix only ever removes a character that
made the parse throw, no document that parsed before can parse differently now: the guard tests
assert equality of downstream products (`canonicalMpm`, `performMsm`, `convertMeiToMsmMpm`)
between BOM'd and un-BOM'd input rather than merely asserting that parsing succeeded, which is
what would catch a mark that survived into the tree.

### `processSlur` ignored `@staff`, so every slur was a global instruction

`src/mei/Mei2MsmMpmConverter.ts`'s `processSlur` carried the comment _"Simplified -- the full
implementation handles plist, tstamp2, endid, staff assignment, etc."_ and did exactly one of the
three things `Mei2MsmMpmConverter.java:2960-3130` does: it built a `slur` entry and put it in the
**global** `miscMap`, unconditionally. Java routes on the association attribute — `part`, else
`staff` — and only the unassociated (or `%all`) case is global. A `staff`-bearing slur is
**local**: one entry per named staff, in that staff's part `miscMap`, and a staff number matching
no MSM part contributes nothing at all. The `plist` branch, which marks the named notes directly
and produces no map entry, was missing outright, as was the `startid`/`endid` inference that fills
in `@staff` and then `@layer` when both endpoints share one.

The consequence was that a slur confined to one staff was applied to **every** part, and that a
slur pointing at a staff that does not exist was applied everywhere instead of being dropped.

Invisible in all sixteen MEI fixtures, because each one's slurs either carry no `@staff` or carry
a `@staff` that matches the only part present — global and local coincide there. It became visible
the moment §8's `layersToStaffs` renumbered the staffs underneath such a slur: `articulations.mei`
and `comprehensive.mei` then gained four `legato` articulations apiece that the Java reference does
not have. That is what a dangling `@staff` is supposed to produce — nothing.

**Fixed**, by porting the method in full. The evidence standard is met in both directions: the
complete suite (**4062 tests, 90 files**) passes unchanged, so no reference fixture moves a byte,
and §8's sixteen-fixture equivalence suite goes green, which is the direct measurement of the
behaviour the fix restores.

### A sharp key signature reached MIDI as no accidentals

|            |                                                                     |
| ---------- | ------------------------------------------------------------------- |
| Item       | ground-truth regeneration approved 2026-08-21                       |
| Java       | `pfefferniels/meico@db83c7c5`, "Fix key signature accidental count" |
| TypeScript | `src/msm/midi.ts`, `keySignatures`                                  |

`parseKeySignatureMap` reduces a `<keySignature>`'s `<accidental>` children to the signed count
MIDI wants, and its thresholds were `value > 1.0` and `value < 1.0` (`Msm.java:1151,1155`).
`value` is a semitone offset, so a sharp is exactly `1.0` and a flat is `-1.0`. A sharp is
neither greater than nor less than `1.0` — it fell through both branches and was **not counted
at all**, while flats counted correctly. That asymmetry is why it never read as an off-by-one:
key signatures were simply right in flats and empty in sharps.

This was previously preserved under the bug-for-bug rule, on the grounds that the reference MIDI
was generated with it. That reasoning does not survive the lesson recorded under `attribute()`
below: the byte gate compares against a fork, and a fork can be wrong. The thresholds should be
`> 0` / `< 0`, and now are.

**Fixed in the fork first, then here**, with the reference MIDI regenerated from the fixed fork,
so byte equivalence still holds — it is now equivalence with a Java that counts sharps. Verified
in the fork with a probe on `keys_accidentals.msm`, whose outer key signatures are D major and
whose middle one is E-flat major: `sf=0, -3, 0` before, `sf=2, -3, 2` after, i.e. the flats were
already right and the sharps went from silently absent to correct.

**Ground-truth provenance.** Eight files moved, all under
`tests/integration/fixtures/performance-reference/`: `keys_accidentals`, `comprehensive`,
`composite_advanced` and `tuplets`, each in `_raw` and `_expressive`. The total change is six
distinct bytes, every one an `sf` byte of `0` becoming the sharp count it always should have
been. All 120 reference files were regenerated and compared; the other 112 are unchanged
(barring the two nondeterministic imprecision outputs of §4).

Note that the v3 key reading (`OrnamentScore.keyFifthsAt` in `src/mpm/render/ornamentScore.ts`)
had already declined to reproduce this bug — as new v3 code bound by no fixture, it counted with
`> 0` from the start so that a trill would not be put in the wrong key. The two readings now agree rather than
diverging deliberately.

### `GenericMap.sort()` swapped where it must shift, so it was not a sort

|            |                                                                          |
| ---------- | ------------------------------------------------------------------------ |
| Item       | fixed 2026-08-21, alongside the key signature repair                     |
| Java       | `pfefferniels/meico@a1bdf254`, "Fix GenericMap.sort"                     |
| TypeScript | none: the render holds a map's entries in index order and never re-sorts |

The pass computes the leftmost index an element should move to and then **swapped** the two
positions, where an insertion sort shifts the intervening elements right. A swap strands
everything between the two ends, so the pass left the array unsorted and was not stable either:
`[2,3,1]` became `[1,3,2]`, `[1,3,2,0]` became `[0,2,3,1]`, `[5,4,3,2,1]` became `[1,5,4,3,2]`.
Java did the same (`GenericMap.java`, `Collections.swap(this.elements, i, moveToIndex)`), so it
was inherited rather than a port defect.

**Why no output moves.** The index is keyed on `@date`, the _symbolic_ date, and its one caller
cannot perturb what it re-checks: `ArticulationMap`'s `if (mapTimingChanged) map.sort()` runs
after articulating notes, and articulation writes `@date.perf`, `@duration.perf` and `@velocity` —
never `@date`. The call is a no-op by construction in Java, where `ArticulationMap.java:479` is
the only `sort()` call in the entire `mpm` package. The port's render holds each map's entries in
the order `GenericMap` indexes them (`indexedEntries` in `src/mpm/render/msmTables.ts`), and no
pass writes `@date`, so it has no counterpart of the call. The regeneration from the fixed fork
moved none of the 120 reference files.

### `Goto`'s attribute constructor dropped the last character of `target.id`

|            |                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| Item       | GH issue #1, fixed 2026-08-21                                                                           |
| Java       | `pfefferniels/meico`, `Goto.java:40` (was `substring(1, targetId.length() - 1)`)                        |
| TypeScript | `src/msm/record/sequencing.ts`, `resolveSequencingMaps`; `src/mei/Mei2MsmConverter.ts`, `processEnding` |

Java's parameter constructor stripped a leading `#` with `substring(1, length - 1)`, which drops
the first character _and_ the last, so `#marker1` became `marker`, not `marker1`; its element
constructor strips with `substring(1)` (`Goto.java:40` vs `:57`), so one class parsed one value
two ways. The fork fixed the parameter constructor to `substring(1)`. The port has no `Goto` class:
`resolveSequencingMaps` strips one leading `#` from a `<goto>`'s `@target.id`, as `Goto.java:57`
does, and `processEnding` writes the `<goto>` element that meico's constructor and `toXml` write
for its values.

No output moves. meico's only caller of the parameter constructor, `processEnding`
(`Mei2MsmMpmConverter.java:1098`), passes an internally generated `endingMarker_…` id that never
starts with `#`, so the buggy branch is not reached, and no fixture reaches it.

### `ArticulationData.xmlId` — the third and last `xml:id` misspelling

|                           |                                                                           |
| ------------------------- | ------------------------------------------------------------------------- |
| Item                      | GH issue #14, fixed 2026-08-22                                            |
| Java                      | `ArticulationMap.java:293`, fixed in the fork at `meico@c1f3fffd`         |
| TypeScript                | `src/mpm/render/articulation.ts`, `readArticulationInstructions`          |
| Guard tests               | `tests/mpm/render/articulation.test.ts`, "readArticulationInstructions"   |
| Reachable from a fixture? | No — every fixture articulation carries `name.ref`/`noteid`/`xml:id` only |

The last of the three sites `68ccd3b8` opened. `Helper.getAttribute` matches **local** names, so
`"xml:id"` missed every time and `ArticulationData.xmlId` stayed null for every input. Both sides
now ask for `'id'`.

This one is upstream code (`701d2cf9`, v0.7.0), so "the fork was wrong" is not automatic — except
that the class disagrees with itself: `ArticulationData`'s own XML constructor reads the same
attribute correctly at `ArticulationData.java:147`. And the field is live, not decorative:
`getArticulationDataOf` is on the render path (`:401`) and `addArticulation(ArticulationData)`
writes the field back out (`:166-167`), so a read/modify/write round-trip dropped the id.

**Evidence — zero moved bytes, measured not assumed.** All 120 reference files regenerated from
builds of `c1f3fffd` and its parent `b04a2747`; after UUID canonicalization only the two
`imprecision_timing` outputs differ, which two runs of the _same_ build also do (§4). The corpus
misses it because the eleven `@modified` writes in `articulateNote` each sit behind a **local**
modifier being non-neutral, and no fixture articulation has one. Add one and it appears at once:

    direct read, on <articulation … xml:id="art1" relativeDuration="0.5">
      unpatched   xmlId null   modified ""
      patched     xmlId art1   modified "art1"

    full pipeline, articulations.mei + relativeDuration="0.9" on the first articulation
      unpatched   modified values seen [""]
      patched     modified values seen ["", "n1"]

Reverting the read reds three guard tests — one of them the pre-existing round-trip test, which
asserted date and def name but not the id, and so stayed green over a round-trip that lost it.

### The position-inheritance scan stopped one entry short

|                           |                                                                 |
| ------------------------- | --------------------------------------------------------------- |
| Item                      | GH issue #2, fixed 2026-08-25                                   |
| Java                      | `MovementMap.java:200`, fixed in the fork at `meico@c13e7ae4`   |
| TypeScript                | `src/mpm/render/movement.ts`, `inheritedPositionsOf`            |
| Guard tests               | `tests/mpm/render/movement.test.ts`, "position inheritance"     |
| Reachable from a fixture? | No — every fixture `<movement>` carries an explicit `@position` |

`for (int j = index - 1; j > 0; --j)` where the loop means `j >= 0`, so **entry 0 was never
examined**. A `<movement>` with no `@position` whose nearest preceding `<movement>` was the map's
first entry inherited the initial 0 rather than that entry's `@transition.to` — a pedal silently
at "fully released" where the author wrote a position. What makes it a defect rather than a
reading is that it is positional: put any `<style>` in front and the same predecessor, now at
entry 1, is inherited from after all.

    probe: position="1.0" transition.to="0.25" at 0, a position-less <movement> at 360
      unpatched   inherit from entry 0      position=0.0
      patched     inherit from entry 0      position=0.25
      both        leading-<style> control   position=0.25

**This is not P2, and the two are pinned by separate tests.** P2 changes what happens when the
entry that _is_ examined carries no `@transition.to`; this changes which entries are examined.
They meet in one case — a `<movement>` at entry 0 with no `@transition.to`, which now takes P2's
skip here and reaches the NullPointerException P2 describes in Java — and that case has its own
test.

**Evidence — zero moved bytes.** All 120 reference files regenerated from clean builds of
`c13e7ae4` and its parent `c1f3fffd`; after UUID canonicalization the only two that differ are
`imprecision_timing_augmented.msm` and `imprecision_timing_expressive.mid`, which two runs of the
_same_ build also differ in (§4). The corpus does not reach the change at all: every `<movement>`
in `movement.mpm` and `all_maps.mpm` carries an explicit `@position`, so no position is ever
inherited. Hence no regeneration.

The comparison module transliterates this scan and moved with it — `inheritedPosition` in
`src/comparison/pedalCurve.ts` now slices from 0, and `tests/comparison/pedal.test.ts` pins the
renderer's own `<position>` events at the inheriting date against it.

### A doubled note is struck once

|                           |                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Item                      | fixed 2026-11-09, on the maintainer's request                                                                      |
| Java                      | `OrnamentationMap.java`, the v2 chord sequence: one single-note chord per note                                     |
| TypeScript                | `src/mpm/render/unisons.ts`, called from `applyOrnaments` (`src/mpm/render/ornaments.ts`)                          |
| Guard tests               | `tests/mpm/render/passOne.test.ts`, "unisons share a slot"; `tests/mpm/render/unisons.test.ts`                     |
| Reachable from a fixture? | No — no fixture has two notes of one pitch at the date of a v2 ornament, and no v2 `note.order` names a note twice |

A score writes a note shared by two voices, two layers or two parts as two `<note>`s of one
pitch at one date; an instrument plays it as one key. A v2 ornament put each of them in a
**slot of its own** — its chord sequence is `Element[][]`, one chord per slot, but the reference
fills it with one-note chords — so a `<temporalSpread>` gave the two notes two onsets and a
`<dynamicsGradient>` two velocities, and the key was struck twice. For `ascending pitch` and
`descending pitch` the order of the two was not even the ornament's: the pitch sort ties, and
the tie is broken by part and document order. An explicit id list did the same when it named
both notes, and when it named only one, moved that one and left the other at the written
onset.

**Fixed**, by making the slots keys rather than notes. Notes of one pitch at one date share a
slot, in both branches: the date-pooled chords are grouped before the pitch sort, and an id
list's named note brings every unison partner in the maps the ornament reaches into its own
slot, whether the list names it or not — a note named again stays where it was first placed.
A note without a readable `midi.pitch` or `date` is in unison with nothing.

Since the spread is spaced over the slots, a chord with a unison is now spaced over one slot
fewer, which moves its other notes too. That is the point — the frame is spread over the keys
that sound — but it means the fix is not confined to the doubled notes. Measured on the
Welte-Mignon reconstruction of _Träumerei_ (`welte225.org/mpm/`), which has 18 such pairs, 12
of them under an arpeggio: before, those 12 were struck twice, 5.6 to 147.4 ms apart and up to
4.8 velocity units apart; after, every pair shares its onset and velocity, and of the other
440 notes two move, by 12.1 and 13.5 ms, both in the five-note chord at tick 90720. The other
eleven are three-note chords of two keys, which take the two ends of the frame either way.

**Evidence — zero moved bytes.** The change regroups only where two notes share a key; every
other note keeps the one-note slot the reference gives it, so the chord sequences, and every
attribute written from them, are as before. Measured rather than argued: an instrumented build
counted the merged slots over every MSM + MPM pair under `tests/` (all reference fixtures, the
v3 and comparison fixtures included) and every MEI fixture performed with its reference MPM —
**zero**, against 12 per render of the _Träumerei_. A byte probe over the same documents, clean
builds of the commit before and after, differs only in the _Träumerei_ and in the twelve
documents that two runs of the _same_ build also differ in (§4's imprecision outputs and the
v3 fixtures' generated ids). The full suite passes unchanged. The Java fork is not patched: no
reference fixture reaches the case, so no ground truth needs regenerating, and the fork is
behind here in one more respect, as it already is for MPM v3.

The comparison module needs no counterpart. It prices an ornament's resolved effect, not its
slots, and `OrnamentAtom.poolBound` is an upper bound on the slots that a list of length L
yields — which a unison can only lower.

MPM v3 note-generating ornaments are not touched: a figure is built on one principal note, and
a unison partner of that note goes on sounding under the figure, as before.

### Three MEI-converter fixes no fixture reaches

|                           |                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | fixed 2026-12-19                                                                                                                                                                                              |
| TypeScript                | `src/mei/Mei.ts` (`copyWithFreshIds`), `src/mei/Mei2MsmConverter.ts` (`MovementContext`)                                                                                                                      |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`: "an expansion plays a repeated section twice", "a note without @oct takes the octave.default in force", "keeps an enclosing movement whole across an mdiv nested in it" |
| Reachable from a fixture? | No — no MEI fixture has an `<expansion>`, an `octave.default` or more than one `<mdiv>`                                                                                                                       |

| Case                                         | Java                                                                                          | Before                                         | Now                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| `<expansion plist="#A #B #A">`               | `Mei.java`: the `MultipleParentException` handler copies `A` with fresh ids, refs rewritten   | `appendChild` re-parents silently: plays `B A` | plays `A B A`; the repeat is a copy with `meico_expansion_of_…` ids, as in Java |
| a note without `@oct` under `octave.default` | `Mei2MsmMpmConverter.java` writes the miscMap entry's `@oct` and reads `@oct.default`: null   | same as Java: `MissingNodeError`               | reads `@oct`                                                                    |
| an `<mdiv>` nested in another                | `reset()` per mdiv clears the enclosing movement's accidentals, spans, endings and note index | same as Java                                   | each movement owns its state; the enclosing one resumes intact                  |

The first restores Java's behaviour; the other two fix Java bugs under the carve-out. The gate
passes unchanged.

### An onset rolled back before a tempo curve is timed under the tempo in force there

|                           |                                                                                                                                                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | fixed 2026-12-22, reported from welte225.org                                                                                                                                                                                                              |
| Java                      | `TempoMap.renderTempoToMap`: an onset is `computeDiffTiming(date.perf, ppq, td) + td.startDateMilliseconds` for the `td` whose span holds its `@date`; an end under the first `td` from there on whose span reaches it, at 100 bpm at or before its start |
| TypeScript                | `src/mpm/render/tempo.ts`, `renderTempo` and `millisecondsAt`                                                                                                                                                                                             |
| Guard tests               | `tests/mpm/render/tempo.test.ts`, "renderTempo, a performed date moved out of its instruction"                                                                                                                                                            |
| Reachable from a fixture? | No — no fixture moves an onset before the start of a transition, or an end before its onset's instruction where an earlier one holds it                                                                                                                   |

meico picks the tempo instruction a note is timed under by its symbolic date and evaluates it at
its performed onset, which rubato and a tick-domain ornament have moved. A transition is a curve
over its span's fraction, and before its start that fraction is negative: `pow` of it is NaN
unless the curve's exponent is a whole number, as it is for `@meanTempoAt` 0.5. An end, which
meico times under the first instruction from its onset's on whose span reaches it, is timed at 100
bpm from tick 0 where it lies at or before that instruction's start. Consumers saw a note of a
chord rolled back across the start of a tempo curve with a NaN onset; welte225.org reads it as
the onset's tick, seconds off its chord and, under a fast tempo, after the note's end.

    welte225.org/mpm/, exaggerated by weightedFactors(s, {}), every tempo as written or doubled
      s = 2    ny3j1yd, rolled by ornament_50040 and rubato to 49676, before tempo_49680:
               milliseconds.date NaN
      s = 2.5  np0a80i (ornament_50040) and nnvjq93 (to before tempo_53640) as well
      s = 3    n1dddcnp (ornament_50040) as well, every tempo doubled

**Fixed.** An onset moved before the start of a transition, and every end, is timed under the
first instruction read whose span ends at or after it (`millisecondsAt`), as meico chooses for an
end, but looked up over every instruction read so far. The fix changes nothing else: on the
Träumerei, at s = 1 and s = 2, every tempo as written and doubled, only `ny3j1yd` moves, from NaN.

Everything else stays meico's. An onset dated at or before its instruction's start, before the
first instruction or past one that does not read, is timed at 100 bpm from tick 0 wherever it
moved: the Java reference times `all-maps-reference/ornamentation`'s `n3`, dated 0 and rolled to
22 under a 120 bpm tempo, at 18.33 ms, and a build that times it under the 120 turns
`all-maps-equivalence` and `midi-byte-equivalence` red on that attribute. A constant tempo is
carried on to an onset moved out of its span either way, and a transition past its end: a note on
a tempo change that rubato's `lateStart` delays takes the old tempo over the delay in ordinary
scores, `bach-bwv1007-minuet2` and `vulpius-die-helle-sonn` in `tests/comparison/fixtures`, and
the instruction holding it would move both their milliseconds and the minuet's MIDI bytes. A
ritardando carried past its end keeps falling, so under strong exaggeration a chord rolled past it
still comes apart: in the Träumerei, from s = 2.5 on, `n1ennzqw` and `n1wgljx2`, rolled past the
end of `tempo_86400`, start after they end.
Timing those onsets under the instruction that holds them would also move ordinary
performances, which are fitted against meico's timing: 24 onsets of the Träumerei as published
move by up to 43 ms, most of them away from the recording. espressivo departs from meico's
rendering only where meico's output is invalid, as a NaN onset is.

**Evidence — zero moved bytes.** An instrumented build recorded every date the pass times over
the 24 reference MSM + MPM pairs. No onset left its instruction for a date before a transition's
start, and those dated at or before it, `n3` the one an ornament moved, keep meico's 100 bpm.
The three ends at or before an instruction's start, in `tempo_dynamics_spans`, lie past a
`<tempo>` without `@beatLength`, where no earlier instruction holds them and the lookup keeps
meico's 100 bpm. The gate passes unchanged, the rendered output of the comparison fixtures does
not move, and the Java fork is not patched: no reference fixture reaches the case.

### An ornament delay that reaches a note's end shifts the end

|                           |                                                                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | fixed 2026-12-22, reported from welte225.org                                                                                                                                                                     |
| Java                      | `OrnamentationMap.renderAllNonmillisecondsModifiersToMap` and `renderMillisecondsModifiersToMap`: without `ornament.noteoff.shift`, the onset shifts by the offset and the end stays, however far the onset goes |
| TypeScript                | `src/mpm/render/ornamentation.ts`, `ornamentNote`, `endOf` and `ornamentInMilliseconds`                                                                                                                          |
| Guard tests               | `tests/mpm/render/ornamentation.test.ts`, "shifts the end with an onset the offset would carry to or past it"; `tests/mpm/render/milliseconds.test.ts`, the same in milliseconds                                 |
| Reachable from a fixture? | Not from a reference or comparison fixture; four of the facade's synthetic cases move, below                                                                                                                     |

Without `noteoff.shift` an ornament delays a note's onset and keeps its end, so the notes of a
rolled chord release together. A delay as long as what is left of the note leaves a note that
ends before it starts, which meico renders as such. An arpeggio spread wider than a short note
reaches it: welte225.org strikes held chords again on a grid, one ornament for each, and from
`weightedFactors(1.5, {})` on notes such as `nusg357-r1` in its piece on sixteenths ended
before they started, the delay of 167 ticks plus rubato's 24 past the end of a note of 180.

**Fixed.** Where the shifted onset would reach the end, the end shifts with it, as under
`noteoff.shift`, so the note keeps the length it had. A delay short of the end is meico's.

**Evidence.** The gate passes unchanged, and the comparison fixtures' output does not move. The
tick-domain rule moves nothing in the facade's cases. The millisecond rule moves 14 values in
`orn-global`, `orn-part-all`, `global-everything` and `all-part`, whose millisecond ornament
offsets outrun notes at 720: `orn-global`'s `c`, which meico ends 17.7 ms before its onset, now
lasts 22.3 ms. In the cases that also run imprecision, other notes move as well, because its
draws are keyed by millisecond position; there `all-part`'s `c` still ends before it starts,
by imprecision's own offsets.

### A set-tempo event slower than 7.15 BPM reads as the tempo it states

|                           |                                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Item                      | GH issue #5                                                                                                                                      |
| Java                      | `Midi.getTempoMap` (`Midi.java:311`), through `EventMaker.byteArrayToInt` (`EventMaker.java:353`)                                                |
| TypeScript                | `microsecondsPerQuarterOf` in `src/midi/MidiTypes.ts`, read by `Midi.getTempoData` and `Sequence.getMicrosecondLength`                           |
| Guard tests               | `tests/midi/MidiTypes.test.ts`, "microsecondsPerQuarterOf"; `tests/midi/Midi.test.ts`, "reads a tempo slower than 7.15 BPM as the tempo written" |
| Reachable from a fixture? | No: the suites write MIDI and compare it, and read no tempo back                                                                                 |

A set-tempo payload is an unsigned 24-bit count of microseconds per quarter. meico reads it with
`new BigInteger(bytes).intValue()`, which is signed, so a payload from `0x800000` on, a tempo of
7.15 BPM or slower, reads as a negative tempo. The JDK's own `Sequence.getMicrosecondLength`
reads the same payload unsigned, and so does this port. A set-tempo event with fewer than three
bytes is passed over, where meico reads the bytes there are and throws for none.

`EventMaker.byteArrayToInt` is not a tempo reader and reads as meico's does, signed; its expected
values in `tests/midi/EventMaker.test.ts` are the ones Java answers.

### A name with a second colon is refused, not truncated

|                           |                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| Item                      | GH issue #7                                                                                            |
| Java                      | XOM's `Attribute` and `Element` constructors: `IllegalNameException`                                   |
| TypeScript                | `splitQualifiedName` in `src/xml/XomTypes.ts`, which both constructors read a name with                |
| Guard tests               | `tests/xml/XomTypes.test.ts`, "the name …"                                                             |
| Reachable from a fixture? | No. The parser refuses such a name in a document, so only a caller that builds a tree can construct it |

A port bug fixed _toward_ Java. `new Attribute('a:b:c', …)` made an attribute `a:b`, and `':b'`
one named `b`. XOM 1.3.8, run on `a:b:c`, `a::b`, `:b`, `a:` and `:`, refuses each for an
attribute and an element; here each throws a `MeicoError` that quotes the name. XOM also refuses
the empty name, a prefix without a namespace and a character no name may hold; those are not
checked here.

### An accentuation pattern is read in beat order

|                           |                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Item                      | GH issue #8                                                                                                |
| Java                      | `AccentuationPatternDef.addAccentuationToArrayList`                                                        |
| TypeScript                | `accentuationPatternOf` in `src/mpm/record/definitions.ts`                                                 |
| Guard tests               | `tests/mpm/record/definitions.test.ts`, "sorts by beat, keeping equal beats in document order"             |
| Reachable from a fixture? | No: every fixture pattern states its accentuations in beat order. Reachable from any pattern that does not |

`getAccentuationAt` reads the pattern as sorted by beat. meico inserts each accentuation after
the last one at or before its beat, and one before them all it appends, where its comment says
"add it at the beginning": the pattern is then out of order, and accents are lost. Here the
accentuations are sorted by beat, equal beats in document order. A pattern without an accentuation
gives every note 0, where meico aborts.

The accents at beats 1, 1.5, 2 and 3 of a pattern of length 4 whose accentuations are worth 0.1,
0.2 and 0.3 in document order, from both programs:

| Beats, in document order | meico              | Here               |
| ------------------------ | ------------------ | ------------------ |
| `1 2 3`                  | 0.1, 0.1, 0.2, 0.3 | 0.1, 0.1, 0.2, 0.3 |
| `2 3 1`                  | 0, 0, 0.3, 0.3     | 0.3, 0.3, 0.1, 0.2 |

The order an MPM is written in is not this one: `writeMpm` writes a pattern's accentuations as
the record holds them, in document order.

### A plain export beats in quarters where the time signature states no beat unit

|                           |                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Item                      | GH issue #11                                                                                                               |
| Java                      | `Msm.makeInitialTempo` (`Msm.java:928-937`)                                                                                |
| TypeScript                | `initialTempo` in `src/msm/midi.ts`                                                                                        |
| Guard tests               | `tests/msm/midiEvents.test.ts`, "beats in quarters for a timeSignature whose denominator is absent, no integer or below 1" |
| Reachable from a fixture? | No: every fixture `<timeSignature>` has an integer `denominator`. Reachable from any MSM whose first global one has none   |

The tempo of a plain export counts beats of the first global time signature's denominator, and
quarters where that states none, as meico does where `Integer.parseInt` throws. `8.0` is 8 here,
where meico takes it for none, and a denominator of 0 is none, where meico writes a tempo of zero
microseconds.

### `IMP1` — a `@seed` on a correlated distribution picks its numbers

|                           |                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | `IMP1`                                                                                                                                                                          |
| Java                      | `RandomNumberProvider.setSeed` (`:163-166`), called after `doHandover` (`ImprecisionMap.java:601-620`)                                                                          |
| TypeScript                | `providerFor` in `src/mpm/render/imprecision.ts`                                                                                                                                |
| Guard tests               | `tests/mpm/RenderOptions.test.ts`, "with a @seed to finite numbers, reproducibly"; `tests/comparison/imprecisionLaws.test.ts`, "@seed picks the numbers of a %s, not their law" |
| Reachable from a fixture? | No: no fixture puts a `@seed` on one of the three families                                                                                                                      |

The MPM guidelines promise the same numbers in every render for a `@seed`. meico aborts on one at a
`brownianNoise`, a `compensatingTriangle` or a `<distribution.list>`: `setSeed` clears the series,
which by then holds the walk's start value, or the list itself. Here the seed comes first and the
start value off the seeded stream. A list draws no random number, so a seed changes nothing in it.
The numbers of the three uncorrelated families are the same as with the seed applied last.

### An accentuation pattern off the measures repeats from its own date

|                           |                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Item                      | review of 2026-12, finding 18                                                                                                                                            |
| Java                      | `MetricalAccentuationMap.java:316`                                                                                                                                       |
| TypeScript                | `accentuate` in `src/mpm/render/velocity.ts`; `beatAt` in `src/comparison/accentuationCurve.ts`                                                                          |
| Guard tests               | `tests/mpm/render/velocity.test.ts`, "starts a pattern that does not stick at its own date"; `tests/comparison/accentuation.test.ts`, "where the beats are counted from" |
| Reachable from a fixture? | No reference fixture states `stickToMeasures="false"`. Reachable from any that does, at a date that is no whole number of patterns after the time signature              |

The MPM guidelines apply an `<accentuationPattern>` "repeatedly, starting at" its date, and let
`stickToMeasures` start it over at each measure instead. meico counts both from the time
signature's date. A two-measure hemiola written at measure 10 of a 3/4 piece then starts with its
second half; here it starts with its first. A pattern that sticks to the measures is the same in
both.

### An ornament spreads the notes at its date and no later one

|                           |                                                                                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Item                      | review of 2026-12, finding 5                                                                                                                                                   |
| Java                      | `GenericMap.getAllElementsAt` (`:275-285`), called at `OrnamentationMap.java:378`                                                                                              |
| TypeScript                | `OrnamentScore.at` in `src/mpm/render/ornamentScore.ts`                                                                                                                        |
| Guard tests               | `tests/mpm/render/passOne.test.ts`, "leaves the next note of a part that is silent at its date alone"; `tests/mpm/render/ornamentScore.test.ts`, "a date no entry is keyed at" |
| Reachable from a fixture? | No. Reachable from a global ornament without a `note.order` id list, or a part's own at a date it rests at                                                                     |

`getAllElementsAt` answers a date the map does not carry with the next entry. A global arpeggio
over a chord of the left hand then takes in the right hand's next note, however far away: it is
moved and made louder or softer, and the chord is spaced over one note too many. Here a part with
no note at the date gives the ornament none.

### A transposition holds until another is stated

|                           |                                                                                |
| ------------------------- | ------------------------------------------------------------------------------ |
| Item                      | review of 2026-12, finding 2                                                   |
| Java                      | `Mei2MsmMpmConverter.processStaffDef` and `processScoreDef`                    |
| TypeScript                | `makeTransposition` in `src/mei/Mei2MsmConverter.ts`                           |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "how long a transposition holds"         |
| Reachable from a fixture? | No. Reachable from any transposing instrument whose clef, key or meter changes |

A `<staffDef>` or `<scoreDef>` without `trans.semi` puts a transposition of 0 in force in meico, so
a horn in F plays at written pitch from its next clef change on. Here a definition changes the
transposition only by stating one, 0 included. One that is no number is reported and changes
nothing.

### A stated sounding octave has the octave lines in it

|                           |                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 3                                                                                                        |
| Java                      | `Mei2MsmMpmConverter.computePitch`                                                                                                  |
| TypeScript                | `computePitch` in `src/mei/Mei2MsmConverter.ts`                                                                                     |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "is already in a stated @oct.ges"                                                             |
| Reachable from a fixture? | No. Reachable from any note under an `<octave>` that states `oct.ges` and no `pname.ges`, as the example of the MEI guidelines does |

meico leaves a note's transpositions out only where it states both `pname.ges` and `oct.ges`, so a
c4 with `oct.ges="5"` under an 8va plays as c6. Here `oct.ges` alone leaves the octave lines out
and keeps the instrument's transposition, which concerns the pitch name too.

### An octave line without `staff` is for the staff it starts in

|                           |                                                                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 14                                                                                                      |
| Java                      | `Mei2MsmMpmConverter.processOctave`                                                                                                |
| TypeScript                | `partsOf` and `processOctave` in `src/mei/Mei2MsmConverter.ts`                                                                     |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "the staff an octave line without @staff is for"                                             |
| Reachable from a fixture? | No. Reachable from any `<octave>` without `staff` and `part` in a score of several staves, as the example of the MEI guidelines is |

meico moves every staff by it. Here it moves the staff its `startid`, else the first entry of its
`plist`, stands in, and every staff only with `%all` or where it names no start.

### The key signature of MEI 5 is read

|                           |                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 25                                                                                             |
| Java                      | `Mei2MsmMpmConverter.makeKeySignature`, which reads `key.sig` alone                                                       |
| TypeScript                | `makeKeySignature` in `src/mei/Mei2MsmConverter.ts`                                                                       |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "the key signature of a scoreDef or staffDef"                                       |
| Reachable from a fixture? | No: every fixture states `key.sig`. Reachable from any MEI 5 score with a key signature in a `<scoreDef>` or `<staffDef>` |

MEI 5 renamed the `key.sig` of a `<scoreDef>` and a `<staffDef>` to `keysig`; meico plays such a
score without its key signature. Where both stand, `keysig` counts.

### An `<instrDef>` picks the instrument

|                           |                                                                          |
| ------------------------- | ------------------------------------------------------------------------ |
| Item                      | review of 2026-12, finding 13                                            |
| Java                      | `Mei2MsmMpmConverter.makePart` (`:1648-1690`)                            |
| TypeScript                | `programOf` in `src/mei/Mei2MsmConverter.ts`                             |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "the instrument an instrDef names" |
| Reachable from a fixture? | No: no fixture has an `<instrDef>`                                       |

A port bug fixed _toward_ Java: the port left the `<programChangeMap>` out that meico writes for the
`midi.instrnum`, else the `midi.instrname`, of a `<staffDef>`'s first `<instrDef>`, so the MIDI
export guessed the program from the staff's label. Two things go beyond meico, both by the MEI
guidelines: a `midi.instrnum` with a trailing `o` counts from 1, where meico reports it as invalid,
and an `<instrDef>` of a `<staffGrp>` is for each staff in it that has none, where meico passes it
over.

### A tuplet span without `staff` shortens the notes of the staff it starts in

|                           |                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 11                                                                             |
| Java                      | `Mei2MsmMpmConverter.processTupletSpan` (`:1951-2023`)                                                    |
| TypeScript                | `partsOf`, `processTupletSpan` and `eventsById` in `src/mei/Mei2MsmConverter.ts`                          |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "the staff a tuplet span without @staff is for"                     |
| Reachable from a fixture? | No. Reachable from any `<tupletSpan>` without `staff` and `part`, as the example of the MEI guidelines is |

meico files such a span under the score, where no note looks for it, so the tuplet plays in plain
note values. Here it is for the staff its `startid`, else the first entry of its `plist`, stands in,
and is reported and passed over where it names no start.

The start may be a rest, as in the example of the guidelines. That holds for every span dated by its
start: a slur, a pedal or an octave line that starts on a rest starts there, where meico, which
finds notes and chords only, starts it at the beginning of the measure.

### A two-bar repeat repeats two bars

|                           |                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 12                                                          |
| Java                      | `Mei2MsmMpmConverter.processMRpt2` (`:2915-2952`) and `processMultiRpt` (`:2958-2989`) |
| TypeScript                | `repeatBars` in `src/mei/Mei2MsmConverter.ts`                                          |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "the bars mRpt2 and multiRpt repeat"             |
| Reachable from a fixture? | No: no fixture has an `<mRpt2>` or a `<multiRpt>`                                      |

An `<mRpt2>` "represents repetition of a 2-measure fragment". meico repeats two bars only where a
time signature starts within them, and one bar otherwise. Here it repeats the two before it, and a
`<multiRpt>` the `num` before it, each as long as it is; a `<multiRest>` counts as the bars it
rests. The measure with the sign is one long measure in the MSM, as it is with a `<multiRest>`; the
time signatures within the repeated bars are not written again, which meico does. A sign with too
few bars before it, or a `num` that is no number of bars, is reported and repeats nothing.

### An accidental reaches the other voices of its staff

|                           |                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                      | review of 2026-12, finding 8                                                                                                                                |
| Java                      | `Mei2MsmMpmConverter.processLayer`, which empties the list of accidentals after each layer                                                                  |
| TypeScript                | `shareAccidentals` in `src/mei/Mei2MsmConverter.ts`                                                                                                         |
| Guard tests               | `tests/mei/Mei2MsmConverter.test.ts`, "an accidental and the other voices of its staff"                                                                     |
| Reachable from a fixture? | No. Reachable from any staff of two layers with a written accidental and, later in the bar in the other layer, a note on its line or space that states none |

An accidental holds for its line or space to the end of the bar, whichever voice it is written in.
meico keeps to the layer it stands in. Here a note that states no accidental takes the last one
written at or before its date in any layer of the staff; so do the grace notes a conversion reports
and the notes a repeat sign repeats.

A note that takes its accidental from another layer is held through a tie over the barline, as in
meico.

## 2. Frozen divergences

Known, journaled, and deliberately **not** repaired. Two are reachable on input a caller can
supply: `XB1`, from any source text that is not well-formed XML, where this port
throws and Java hands back an empty document, and `ID1`, from a part name equally near two
names of the instruments dictionary. `TS1` was the third, and the only plain defect
among them; §9 removed the code that produced it, so its entry below is a record of the ruling
rather than a live divergence. The first bullet comes from a capability gap in the XML layer
rather than from a choice; the second is benign by construction.

- **The `setLocalName` family.** Java renames an element in place when parsing a foreign one
  (`GenericMap.setType`, `ImprecisionMap.setDomain`, and the `tempoDef` / `rubatoDef` /
  `articulationDef` factories). The XomTypes layer has no `setLocalName` — xmldom nodes cannot
  be renamed in place — and the MPM record writes every element under the name it was read
  under, so an element read under another name keeps it. None of the five sites is reachable,
  since the styles only ever feed the factories correctly named children.
- **Global ornamentation guard.** `distributeGlobalOrnamentation` (`src/mpm/render/perform.ts`)
  tests only for a map where `OrnamentationMap.java:215` tests `(map == null) || map.isEmpty()`,
  so an _empty_ global `ornamentationMap` reaches pass one here and returns early there. Benign:
  pass one over no ornament changes no score.

### `XB1` — malformed XML throws here and yields an empty document there

|                           |                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Item                      | `XB1` (`src/xml`)                                                                                                       |
| Java                      | `XmlBase`'s string constructor: `try { data = builder.build(xml); } catch (ParsingException e) { print; data = null; }` |
| TypeScript                | the `Mei` constructor, `readMpm`, and `Builder.build` in `src/xml/XomTypes.ts`                                          |
| Guard tests               | `tests/mei/Mei.test.ts`, "construction"; `tests/mpm/record/xml.test.ts`, "refuses a text that is not well-formed XML"   |
| Reachable from a fixture? | No fixture is malformed. Reachable from any caller who hands a document type text that is not well-formed XML           |

Java's XOM `Builder` throws `ParsingException` for malformed XML, `XmlBase` catches it, and the
caller gets a document whose `isEmpty()` is true. Here no document type catches, so none is
ever empty. Under `@xmldom/xmldom`, `DOMParser.parseFromString` raises its own `ParseError`
before `Builder.build` can throw `ParsingException`; probed across seven categories (plain text,
empty source, comment-only, two roots, invalid element name, undeclared prefix, unterminated
CDATA), all seven throw out of the constructor.

`Builder.build`'s `parsererror` probe is browser-`DOMParser` semantics, so under xmldom it fires
only as a false positive: a well-formed document containing an element named `parsererror`
throws `ParsingException`. No MEI, MSM or MPM schema has such an element.

Frozen deliberately: `src/api/parse.ts`'s `parseOrThrow` turns every parser throw into the
facade's `ParseError`, so restoring Java's silent empty document would change the facade's
contract.

### `TS1` — the work-level tempo's style switch is written even with no style to point at

**Retired by §9**, which removed the branch. Kept as the record of the ruling.

| Item                      | `TS1` (`src/mei`)                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Java                      | `Mei2MsmMpmConverter.convert`'s per-`mdiv` epilogue: `if (…getAllStyleTypes().get(Mpm.TEMPO_STYLE) != null) tempoMap.addStyleSwitch(0.0, "MEI export");` |
| TypeScript                | `src/mei/Mei2MsmMpmConverter.ts`, `finishMdiv`'s "finalize the tempoMap" block — removed in §9                                                           |
| Guard tests               | were in `tests/mei/Mei2MsmMpmConverter.test.ts`; deleted with the branch, see §9.4                                                                       |
| Reachable from a fixture? | No, and no longer reachable at all — the converter emits no MPM                                                                                          |

**A transcription slip, found by lint and pinned rather than repaired.** Java's guard means
"switch to the MEI-export tempo style only if one was actually defined". The port kept the
literal `!= null` while the collection it queries became a JavaScript `Map`, whose `get`
answers **`undefined`** for an absent key — so the test was true whatever the header held and
`no-unnecessary-condition` flagged it as a comparison whose types have no overlap. The same
Java line appears a second time in `parseTempo` and is transcribed `!== undefined` there,
correctly, which is what identifies this one as a slip and not a decision.

What it produces is a dangling reference. A work-level tempo that is a purely directional
descriptor — `ritardando`, `accelerando`, `calando`, and the other words `parseTempo` routes to
its `transitionTo` arm — defines no style at all, so the MPM is written with
`<style … name.ref="MEI export"/>` in a document that carries no `<tempoStyles>` element. A
named tempo (`Allegro`) takes the other arm, defines the style, and the two spellings agree.

Measured, both directions: instrumenting the branch shows it is entered **exactly once** in the
whole 6208-test suite, and on that one input the style is present — so aligning the condition
with Java left every test green. Four tests pinned the behaviour, three of them on the
directional descriptors; aligning the condition redded all three.

Frozen rather than fixed because the repair changed output bytes on a path no Java-generated
reference in this repo covered, so nothing here could adjudicate it — and it was the one entry in
this section that was a **defect** rather than a capability gap or a choice. The question is moot
now: §9 removed the branch, and §9.4 records the loss of its regression test.

The general hazard it exposed outlives it — a Java `!= null` transcribed onto a `Map.get` that
answers `undefined`, so that a guard silently stops guarding. That class is held at zero by
`@typescript-eslint/no-unnecessary-condition`, an error over `src/**` (eslint.config.js) and gated
by the lint ratchet in `npm run verify`. `src/` reports zero findings for it; the negative control
is a `Map.get(…) !== null` in a throwaway `src/` file, which the rule flags as "types have no
overlap". The typed block is `src/**`-only by RULE N6, so `tests/**` is not swept.

### `ID1` — a name equally near two instruments takes the one listed first

|                           |                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Item                      | `ID1`, GH issue #6                                                                                           |
| Java                      | `InstrumentsDictionary.getProgramChange`, a scan of `HashMap.entrySet()` that keeps the first nearest name   |
| TypeScript                | `getProgramChange` in `src/midi/InstrumentsDictionary.ts`, the same scan in the order `DICT_DATA` lists them |
| Guard tests               | `tests/midi/InstrumentsDictionary.test.ts`, "equally near two names"                                         |
| Reachable from a fixture? | No fixture's part name is equally near two names of different programs. Reachable from any part name         |

A part's program change is that of the dictionary name nearest the part's name. An exact name is
unambiguous, and so is a name with one nearest neighbour: there the two agree. Of names equally
near, meico takes the first its `HashMap` iterates, an order `HashMap`'s contract does not
specify, so there is no answer of Java's to be equivalent to. This port takes the one the
dictionary lists first, which a reader of the dictionary can predict:

| Name           | Equally near                         | Here | meico on OpenJDK |
| -------------- | ------------------------------------ | ---- | ---------------- |
| `Tromba in D`  | `tromba` (56), `trombone` (57)       | 56   | 57               |
| `Becken`       | `pauken` (47), `bock` (109)          | 47   | 109              |
| `Cembalo solo` | `cembalo` (6), `alt solo` (53), more | 6    | 53               |

---

### `MEI1` — the conversion leaves the MEI as it was

|            |                                                                                                |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Java       | `Mei2MsmMpmConverter.java` preprocesses the caller's `Mei` and restores it only with `cleanup` |
| TypeScript | `convertMei` in `src/mei/Mei2MsmConverter.ts` converts a private copy                          |
| Guard test | `tests/mei/Mei2MsmConverter.test.ts`, "the MEI it converts is left as it was"                  |

Java rewrites the input (`copyof`, `rend`, `expansion`, a fresh `mdiv/@xml:id`, missing `@oct`)
and keeps the rewrite when `cleanup` is off. Here the input is never touched, and `cleanup` has
one meaning: strip the working attributes from the MSM. The walk's clocks are typed values,
not attributes, so an uncleaned MSM carries no `currentDate`. The cleaned MSM, the only one the
byte gate compares, is unchanged.

## 3. Bug-for-bug preservations

Behaviours that look like defects and are reproduced anyway. Unlike §1's entries these are not
queued for repair: either the Java source leaves the intent genuinely ambiguous, or the "defect"
costs nothing. Several are pinned by unit tests that assert the wrong-looking value on purpose.

### Articulation duration modifiers overwrite, they do not compose

`articulateBy` in `src/mpm/render/articulation.ts`. `duration` is read **once**, up front,
and every branch computes from that original value rather than from what the previous branch
wrote — so `absoluteDuration`, `relativeDuration` and `absoluteDurationChange` do not compose;
the last one to fire simply overwrites.

This one is preserved on **design-intent grounds rather than fixture grounds**, which is what
separates it from §1's entries: nothing in the Java source says which reading was meant, so it
went to Niels rather than being decided here — ruling: overwrite is correct (issue #9, closed).
It survived the `TD1` divergence intact (the
guard tests the hoisted local, and the attribute is deliberately not re-read) and a unit test
pins it: `relativeDuration=0.5` plus `absoluteDurationChange=-70` on `duration.perf=200` yields
**130**, computed from the original 200, not from the 100 that `relativeDuration` just wrote.

### `attribute()` matched qualified names — and the divergence was Java's bug, not ours

`src/xml/tree.ts`. Java's `Helper.getAttribute` (`Helper.java:346-359`) tries three lookups, all
by **local** name. The attribute's local name is `id`, so `Helper.getAttributeValue("xml:id", n)`
missed all three and returned `""` — always, for every element. This port's `attribute()`
originally matched the _qualified_ name too, so the same call found the id.

**The first reading of this was backwards, and is corrected here.** Java's references carry
`modified=""` 105 times and twelve `FF 01 00` zero-length text events, so the port was aligned to
them. But both features are fork additions, not upstream meico —
`82dc1f0c` "Track which performance elements modified each note" and `0bfb44e0` "add text event" —
and the empty output is a **defect in them**, not a contract. `@modified` exists to record which
instruction moved a note and recorded nothing; the text event exists to carry a note's id into the
MIDI and carried nothing. Matching that reproduced a bug.

**Resolved by fixing the fork, not by matching it.** `meico@68ccd3b8` changes both sites to ask
for `"id"`. Verified before and after with a probe building an asynchrony instruction that carries
an `xml:id` — the case no fixture contains, because `GenerateAllMapsReference` calls
`addAsynchrony(date, offset)` with no id:

    unpatched   modified=""
    patched     modified="asyn_ID_HERE"

The port asks for `'id'` at both sites, which reaches the same attribute through `attribute()`'s
third lookup while leaving `attribute()` itself faithful to XOM. **24 `_raw.mid` references were
regenerated** from the fixed fork; the change is confined to text-event payloads, with event
counts identical (`simple_notes_raw.mid` 177 → 193 bytes, eight `FF 01 00` becoming `n1`…`n8`).
No `.msm` reference moved, because no fixture's asynchrony instruction has an id to record —
`tests/mpm/render/asynchrony.test.ts` pins that case instead.

`imprecision_timing_augmented.msm` and `imprecision_timing_expressive.mid` were deliberately **not**
replaced: those two are nondeterministic in Java itself, so a diff there is expected and carries no
information.

**The third site, `ArticulationMap.java:293`, is now fixed too** — `meico@c1f3fffd` and the
matching read here, closing #14. It was left standing on the expectation of a large blast radius;
measured, it moved **zero reference bytes**. §1 has the entry.

`OrnamentationMap.java:200` has the identical misspelling upstream, but the port does not
reproduce it: an ornament's `xmlId` is its record's `id` field, `xml:id` found as `attribute()`'s
third lookup finds it (`ornamentOf` in `src/mpm/render/ornaments.ts`; pinned by
`tests/mpm/render/ornamentInstantiation.test.ts`, "a global ornamentation map", where each
generated note's `ornament.ref` is its ornament's `xml:id`). That's a
deliberate divergence from the Java fork, predating #14 — MPM v3's `ornament.ref` /
`ornament.anchor` provenance depends on reading a real id — not an unfixed carryover.

**The lesson worth keeping.** The byte gate compares against a fork, and a fork can be wrong. Where
a divergence sits on a feature the fork _added_, "Java does X" is not an argument — it is the thing
to check.

---

## 4. Nondeterminism — why some outputs are never byte-compared

Not divergences, but part of the equivalence claim's shape, and the reason two fixture families
are excluded from byte comparison.

- **Imprecision rendering is nondeterministic even with a fixed seed.** Where two imprecision
  offsets land on the same `milliseconds.date`, the interior picks which one keeps its value
  with a bare `Math.random()` and re-rolls the rest through an unseeded generator — faithfully,
  from `ImprecisionMap.java:845,894`. A seeded render is therefore reproducible only while no
  two offsets share a date, which for polyphonic input is often false. The facade's
  `PerformOptions.seed` documents exactly this. **Never add byte comparison for imprecision
  output**; the suite excludes it, as do all pipeline probes.
- **Generated `meico_<uuid>` identifiers** differ per run by construction. The equivalence
  suites canonicalize them by first-occurrence order, which is stronger than deleting them: it
  keeps `goto` → `marker` wiring verifiable. Keep ID-generation call order stable, or the tests
  will say so.

---

## 5. What is _not_ a divergence

Two behaviours that reliably read as bugs on first encounter and are neither:

- **The last movement in a `movementMap` is not rendered** (`movementIndex < size() - 1`). A
  movement is a transition _towards_ the next one, so the final entry has no span to cover and
  only serves as the target the previous transition aims at. Movements at a negative date are
  skipped as well.
- **The library logs to the console during conversion and rendering**, including
  `Failed to convert dynamics string "-" to double.` on perfectly ordinary input. That is
  Java's logs-and-returns-null error policy (ARCHITECTURE.md RULE E1), reproduced deliberately;
  the interior never throws where Java logs. The facade is the layer that converts interior
  failure into typed errors — see `src/api/errors.ts`. `OutOfRangeError` does not weaken that rule:
  it is thrown only for an index no series can have.

---

## 6. MPM v3 ornamentation — spec-derived, not Java-verified

Everything above compares two implementations of the same thing. This section describes the one
feature where there is no second implementation to compare against: the **MPM v3 ornamentation
model** — discrete auxiliary notes, note pools, the `note.order` grammar with chords and
repetition groups, `repetitions`, `alignment`, per-value unit suffixes, and MEI ornament-sign
expansion.

Upstream cemfi/meico does not implement it either, so there is nothing on that side to compare
against and nothing the fork removed: `OrnamentationMap.java`, `OrnamentData.java` and
`OrnamentationStyle.java` are **byte-identical between upstream master and the verified fork**.
The single difference anywhere in the ornamentation classes runs the other way — upstream has a
ten-line `OrnamentDef.clone()` that the fork lacks, added upstream in `4d7cf1cb` (v0.11.11), nine
releases after the fork's branch point. It is live code, not a dead-code fix: upstream calls it
from `GenericStyle.merge()` (`GenericStyle.java:270,279`), a method the fork does not have at
all. Neither side reads a note pool, and a `<trill>` in an MEI file reaches its MPM as nothing at
all in both. So for this feature the port is not behind its reference or ahead of it — it is
somewhere the reference does not go, and **"produces the same bytes" is unavailable as a
criterion**.

**What replaces it.** Every number this feature produces is derived by hand from the
specification before it is asserted, and the derivation is written above the assertion — the
arithmetic in `tests/integration/ornamentation-v3.test.ts` and
`tests/mpm/render/ornamentInstantiation.test.ts` is the readable part of this section's
claim. The v3 inputs live in their own directory, `tests/integration/fixtures-v3/` (nine
hand-authored MSM + MPM pairs), kept apart from the Java-generated ground truth in
`tests/integration/fixtures/`, which the whole feature leaves untouched.

The one thing that _is_ measured against the old standard is that **v3 changes nothing about
v2**, and it is measured rather than argued: the pipeline byte probe returns
`ed158a07d553f9346b958e8943b98c3b8c55a046f4fb4061654567e864e8757f` over 1284 checks and its
companion `0b58d5a4c281914e605de46eb44be54e223d1eb7b08724702eca1ac703ca8c7c` over 83, both
identical to the values the pre-ornamentation tree produced; and a call tracer wrapping every
map class's render entry points over the eight all-maps fixtures produces a byte-identical
557-call transcript on both builds. A v2 document takes the v2 code path untouched — the
detection that decides this triggers only on features v2 cannot express — and
`fixtures-v3/v2-passthrough` is a v2 document performed through the v3 build to prove the gate
is not vacuous.

### 6.1 Provenance: which documents this implements

|                    |                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Specification      | [axelberndt/MPM](https://github.com/axelberndt/MPM) `develop` @ **`1de00bb`** (v3.0.2). Pinned, because v3.0.1 is the only published release    |
| Order of authority | schematrons > attribute-definition tables > ODD prose > figures                                                                                 |
| Reference impl     | LarsEngeln/meico `develop` @ **`3deb141c`** = open PR [cemfi/meico#31](https://github.com/cemfi/meico/pull/31) — unmerged, unreviewed, no tests |
| How it is used     | consulted where the spec is silent, adopted formula by formula, **never wholesale**                                                             |
| Corpus             | real MPM encodings decide reader lenience — the strict schematrons reject the format's own sample files                                         |

The reference implementation was audited before any of it was adopted (24-item spec-fidelity
table, 29-item defect catalogue), and the
audit's headline is why §6.2 exists at all: **the PR cannot read a spec-conformant v3 file**. Its
pool child element is `ornamentNote`, which no spec release defines; its `frameLength` parser
throws on the unit suffix the schematron requires; and its v2 ornamentation path is commented
out. Adopting it as ground truth would have meant reproducing that.

### 6.2 Where this deliberately diverges from the reference implementation

Each of these carries a `D…` number, cited by that number from `src/` and `tests/`, and is
pinned by tests. They are divergences from an unreviewed pull request, not from a release.

- **D1 — the pool child is `<note>`, not `<ornamentNote>`.** The spec's `note.xml` names `note`;
  `ornamentNote` is a pre-release name that was reverted and appears in no release. The reference
  reads the pool under that old name while its own MEI converter writes `<note>`, so its
  `od.notes` is always empty — which costs it nothing by itself, because its renderer reads the
  children directly rather than through that field. The damage appears in the case the name is
  actually used: a document whose children really are `ornamentNote` has them cloned under that
  name, and the transformer phase indexes only `note` and `rest`, so every lookup returns null,
  both transformers are skipped, and the generated elements never reach MIDI export either —
  a seven-note cluster stacked on one instant, silent. `note` is also now accepted by
  `isMpmElementName`, which was already a deliberate superset of Java's vocabulary (§1).
  _Pinned:_ `tests/mpm/record/ornament.test.ts`, "poolOf"; `tests/mpm/names.test.ts`.
- **D3 — unit suffixes are parsed, and a suffix-less value still reads.** This is the reference's
  worst defect, and it is worth stating at full strength: `frameLength="80%"` — the spec's own
  spelling — reaches a bare `Double.parseDouble`, whose `NumberFormatException` propagates out of
  the `TemporalSpread` constructor and out of `OrnamentDef.parseData` into
  `createOrnamentDef`'s `catch` (`OrnamentDef.java:62-71`). That prints a stack trace and returns
  null, so the **whole `ornamentDef` is dropped and every `<ornament>` referencing it is skipped**
  (`OrnamentationMap.java:593-595`): a spec-valid v3 file loses all of its ornaments. Here the
  suffix is the grammar (`^-?[0-9]+(\.[0-9]+)?(ms|%|ticks)$`),
  with three documented leniencies for the corpus the schematron rejects: a suffix-less value
  takes the legacy `time.unit` if the element still carries one and ticks otherwise, and
  `frame.start` is accepted as the old name of `frame.offset`. Reading is lenient, writing is
  canonical v3. _Pinned:_ `tests/mpm/read/temporalGrammar.test.ts`,
  `tests/mpm/record/ornament.test.ts`, and end to end on
  `fixtures-v3/legacy-timeunit`.
- **D4 — `%` resolves against the principal note's TICK duration**, where the reference uses its
  millisecond duration. Three reasons, in the order they carry weight: the ODD's pipeline
  assigns only "milliseconds modifiers" to the post-tempo pass and a percentage is not one;
  Berndt's ruling on MPM issue #55 is that tick-domain ornaments are "tempo dependent … we can
  use the tempo and rubato models to refine its timing", which only tick-domain placement gives;
  and the guidelines' own figure derives the percentage from notated duration. The audible
  consequence is that a `50%` trill breathes with rubato instead of being pinned to wall-clock
  time. _Pinned:_ `fixtures-v3/turn-atstart` and the `%`-frame vectors.
- **D5 — two phases, not one.** The reference moved all ornamentation after tempo rendering. Here
  note _instantiation_ and tick/`%` spacing happen in the symbolic phase, and only millisecond
  frames go through the existing v2 millisecond pass. This is what lets generated notes flow
  through tempo, articulation, asynchrony and imprecision like any other note, and what lets a
  dynamics gradient reach `velocity` at all — in the reference it cannot, because velocity is
  already fixed by then. One millisecond marker is new (`ornament.milliseconds.fromend.offset`,
  for an end-aligned millisecond frame whose anchor does not exist before the tempo pass); it
  lands in both copies of the duplicated millisecond pass, and three tests compare the two copies
  token for token so they cannot drift. _Pinned:_ `tests/mpm/render/ornamentInstantiation.test.ts`,
  `fixtures-v3/atend-ms`.
- **D9 — `repetitions` plays every group `r + 1` times.** The reference reuses its
  fill-the-frame loop with a note budget and charges the non-repeated slots against it, so
  `#a |: #b #c :| #d` with `repetitions="2"` gives six slots where the spec's own wording ("three
  times … so it is played four times") gives eight. Multiple repeat groups each expand; the
  reference supports one. _Pinned:_ `tests/mpm/data/ornamentExpansion.test.ts`.
- **D9 — dedup never reaches inside a chord.** Consecutive duplicate pitches are dropped (unless
  the whole sequence is one pitch, which preserves tremolos), but the reference's "last note"
  cursor persists across `[` and `]`, so it mutilates chords. Ours treats a chord as one slot
  throughout. The one consequence worth knowing: `[ #x #x ]` keeps both notes, i.e. two identical
  pitches at one onset survive into the MIDI.
- **D9 — the tremolo exception is decided over the expanded sequence**, not over the pool. The
  reference's pool-based test misfires whenever the pool holds notes `note.order` never uses, and
  the spec says pool order and membership carry no meaning.
- **D8 — `interval.diatonic` is resolved against the MSM key signature**, at render time, where
  the reference resolves diatonic steps up in the MEI layer and writes halftones. Ours does both:
  the MEI expander keeps the steps diatonic in the MPM (so an MPM-authored document works too),
  and the renderer resolves them against the part's own `keySignatureMap`, falling back to the
  global one and then to C major. _Pinned:_ `fixtures-v3/diatonic-key` (two sharps ⇒ D major:
  74 − 1 ⇒ 73, 74 + 2 ⇒ 78, 74 + 7 ⇒ 86; a key-blind reading gives 77 for the middle one).
  **PARITY NOTE at the site:** this reading counts sharps with `> 0`. It always did — as new
  code bound by no fixture and no Java output, reproducing `Msm.parseKeySignatureMap`'s inherited
  `> 1.0`, which counted no sharp at all, would have put a trill in the wrong key. That bug has
  since been fixed at the source and in the port (§1), so the two readings now agree rather than
  diverging deliberately.
- **D12 — serialization says what the record says**, and the two writer divergences below are
  how a new `<ornament>` is written (`ORNAMENT_TABLE`). A document read is written through its
  layout, each field under the name it was read under: a v2 document stays v2 and a v3 one v3,
  its aliases (`frame.start`) and a legacy `@time.unit` included — that is what keeps the
  all-maps fixtures byte-green. Nothing is converted to canonical v3 on the way out.
  - **`scale` is always written.** The reference omits it at `1.0`, but the attribute's schema
    default is `0.0`, which multiplies every dynamics gradient to nothing — so its omission is a
    round-trip bug that silently deletes the gradient it just wrote.
  - **`repetitions` is written only when it is not `0`.** The reference stamps `repetitions="0"`
    onto ornaments that have no repeat group at all, including v2 ones.
- **D9/D17 — the `repetitions="-1"` fill sentinel is accepted but never authored.** It is an
  undocumented meico extension (schema-invalid: the attribute's minimum is 0) meaning "fill the
  frame", one note per 150 ms. It is honoured on read, and only for a frame whose length is in
  milliseconds — a tick or `%` frame has no millisecond budget before the tempo pass, so the
  sentinel is logged and the ornament skipped. Two further nuances: the budget is measured over
  the **frame**, where the reference measures the principal's millisecond duration; and the MEI
  expander does **not** emit the sentinel the way the reference does for every repeat barline,
  because every def it authors is `ticks` or `%`, where the sentinel would silence the ornament
  it was meant to fill.
- **Termination is structural, not defensive.** The reference's `note.order` tokenizer fails to
  advance its index on a token without `#` and hangs forever; its expansion loop can allocate
  without bound. Here the tokenizer is one forward pass over a fixed array, the expansion
  computes pass counts arithmetically and refuses anything over a million slots before allocating,
  the diagnostics per value are capped, and the cases that can actually loop carry explicit
  per-test timeouts so that a regression fails the suite instead of hanging it: 2 of the 62 `it(`
  declarations in the pure expansion suite — 125 runtime cases via `it.each` — (the two that
  expand to the million-slot ceiling), 6 of 48 in the
  `note.order` parser's, 12 of 85 in the renderer's, and **all 45** of the integration suite's,
  which times every case on principle. The rest inherit the 30-second global timeout.

### 6.3 Semantics the specification does not fix, decided here

- **An ornament over score notes is spread in place, in whichever generation its def is
  written.** Only a note pool, `repetitions` or the `note.order` grouping syntax makes an
  ornament generate notes (`generatesNotesOf`). A `noteid` alone does not: it names the principal,
  as in the guidelines' own arpeggio (`<ornament noteid="#n96" … note.order="#n96 #n97 #n98"/>`).
  Such an ornament runs through the v2 engine, and a v3 `temporalSpread` is first resolved
  against its principal, the `noteid` note or else the first note of the sequence: `%` against
  that note's tick duration, `at end` from its end. Both `note.order` keywords keep working. An
  end-aligned millisecond frame is measured from each note's own end, which is the principal's
  end when the chord's notes end together. `tests/integration/ornamentation-v3-chords.test.ts`
  renders two chords with a v2 frame and with the same numbers as a v3 frame, with and without
  `noteid`, over both units, both keywords, two id lists and all three `noteoff.shift` values:
  every performed note is identical, and all eight cases fail on the tree before this rule.
- **An end-aligned MILLISECOND frame drops its principal's head, deliberately.** A tick or `%`
  frame aligned `at end` shortens the principal and leaves it sounding up to where the figure
  starts. A millisecond frame cannot: it is anchored at a millisecond end that does not exist
  until the tempo pass, so the principal is removed whole and only the figure sounds. On the
  fixture, 90 of the principal's 1000 ms survive as the figure and 910 are dropped.
  **The alternative was considered and rejected:** leave the principal at its full length and let
  the figure overlay its end. That reading doubles the pitch for most of the note and contradicts
  what every other alignment does — an ornament _replaces_ its principal here. Carving the head
  properly would need a second new millisecond marker (a duration measured back from an end
  nobody knows yet); the option is documented and left open. What the code does instead is
  **say so**: it logs which ornament, and how much of the note is left, computed from the same
  spacing function that writes the markers rather than from a formula of its own. _Pinned:_
  `ornamentInstantiation.test.ts` (the warning fires for `at end`, is silent for `at start`, and
  names 90 ms for the standard vector and 30 ms at `intensity="0"`, where every slot piles at the
  frame's end).
- **A frame that abuts its principal's end produces a zero-length final note.** In
  `fixtures-v3/turn-atend` the last slot is pinned at the frame end, the frame ends where the
  principal ends, and `monophonic` measures the last duration to that same point: 1440 − 1440 = 0.
  It is the spec's own arithmetic rather than a defect, so it is pinned as `0` rather than
  tolerated as a range. MIDI export emits the note-on and note-off at the same tick; nothing is
  dropped and every synthesizer reads it as an immediate release.
- **The principal's `xml:id` goes to the head leftover or to the heir — never to both.** When an
  end-aligned tick frame leaves a head, that leftover _is_ the principal and keeps its id; when
  the principal is consumed whole, the id moves to the first generated note the expansion sourced
  from it, so `goto`/`marker` wiring and MEI id links survive. An earlier draft gave it to both,
  which produced two elements with the same `xml:id` — not a valid document. The ruling is
  structural: carving reports whether the principal survived, and the id assignment is the
  exclusive branch of that answer. _Pinned at both levels_, and in both directions:
  `ornamentInstantiation.test.ts` and `ornamentation-v3.test.ts`.
- **A generated note is its principal, less what makes it that note.** It is written as a copy
  of its principal's element, so it carries every attribute of the principal the record does not
  model, such as `@staff`, and every field but these: the identity (`id`, `xml:id`), the dates
  and durations, symbolic, performed (`.perf`) and in milliseconds, `midi.pitch`, the spelling
  (`pitchname`, `accidentals`, `octave`: a note a third above its principal is not spelled as it),
  and the `ornament.*` markers an earlier ornament left on the principal, `ornament.dynamics`
  aside (below). It has no children. Each name it does not inherit is a field of the record, so
  the copy cannot carry one past `NOT_INHERITED` (`src/mpm/render/ornamentInstantiation.ts`),
  even from a principal read back from an augmented MSM. What the copy carries that no field
  finds, an `xml:date.end` and text, is in §14. _Pinned:_ `ornamentation-v3.test.ts`, "a
  generated note is its principal, less what makes it that note": red where a generated note
  keeps the spelling or `ornament.carved`, through the list or through the copy.
- **A generated note keeps the dynamics a v2 ornament gave its principal.** The renderer copies
  the principal and strips every `ornament.*` marker an earlier ornament left on it, because the
  timing ones would place the figure twice. `ornament.dynamics` was stripped with them, and it is
  not a position but a loudness: where a v2 roll's gradient shades the principal down, a v3
  figure replacing it came out louder than the roll it belongs to — on WM 225, a grace F under a
  rolled chord at 30 where the roll's own F had been 14. It is now kept, once on each generated
  note and not at all on the removed principal; pass two folds it into `velocity` after the v3
  instantiation, so nothing applies it twice, and a v3 gradient adds to it as a v2 one adds to
  what it finds. _Pinned:_ `ornamentInstantiation.test.ts`, "keeps the shading a v2 ornament gave
  the principal" — red with the marker stripped.
- **A figure is as loud as its principal, in a global map as in a part's.** A part's
  ornaments are instantiated after the dynamics and accentuation passes, so a generated note
  copies the principal's `velocity` and the figure plays at the loudness the principal would have
  had. A global map's are instantiated before either pass has run, and the two passes then read
  each generated note at its own laid-out date. On WM 225, where every ornament is global, a
  grace figure struck a beat early sat on the crescendo arriving at its rolled chord and came out
  at 61 and 63, where the roll has it at 35. The same figure was louder or softer depending on
  which map held it. Every generated note now records its principal's date
  (`ornament.anchor.date`), and once the part's two loudness passes have run, they run again
  over a stand-in at that date for each note a global map generated, which then takes the
  stand-in's velocity. A part's figures are not in the score yet at that point and are left as
  they were. Nothing under the equivalence claim moves: the step does nothing in a score without
  generated notes. _Pinned:_ `ornamentation-v3.test.ts`, `grace-crescendo` — the figure at 80,
  the principal's, where the crescendo is at 60, and equal to the same figure in the part's map;
  red on the tree before.
- **A carved head is marked.** The surviving leftover is the one note an ornament _alters_
  without generating, and it used to carry nothing to say so — which made the facade's
  `ornamented` contract ("generated by **or altered by** an ornament") false on exactly that
  path. It now carries `ornament.carved="true"` plus `ornament.ref` when the ornament has an id,
  and deliberately none of the positional provenance below: it occupies no slot in the expanded
  sequence, and it is the anchor rather than pointing at one. That the predicate is complete is
  measured rather than reasoned: performing all nine v3 fixtures with `expandOrnaments` off and
  on, and comparing every surviving score note's pitch, date, duration, velocity and millisecond
  times between the two runs, finds **nine altered notes, all nine reporting `ornamented: true`
  with a ref, and no altered-but-unmarked note anywhere**.
- **Numbers are written the way this port writes every number.** `String(x)` gives `"0ticks"` and
  `"50%"` where Java's `Double.toString` would give `"0.0ticks"` and `"50.0%"`. Both satisfy the
  schematron. This is the port-wide divergence recorded at the head of this file, applied
  consistently rather than specially.

### 6.4 The provenance attributes

Generated notes carry their own bookkeeping, so that a consumer can join a performed note back to
the score without parsing `note.order` and without depending on generated identifiers. None of
these exists in MPM v2 or in the reference implementation, and none can appear in a v2 document's
output. They are additive, and two downstream projects (an ML supervision pipeline and a
score-performance alignment tool) key on them by agreement.

| Attribute              | On                               | Value                                                                                                |
| ---------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ornament.generated`   | every generated note             | `"true"` — this note did not exist in the score                                                      |
| `ornament.carved`      | a surviving head leftover only   | `"true"` — this note was in the score and an ornament shortened it                                   |
| `ornament.ref`         | both of the above                | the `<ornament>`'s `xml:id`, when it has one                                                         |
| `ornament.source`      | generated notes                  | the `note.order` token this note resolved from — a pool id, the principal's, or another score note's |
| `ornament.slot`        | generated notes                  | 0-based position in the **expanded** sequence, after dedup and landing                               |
| `ornament.pass`        | repeat-group notes only          | 0-based repetition pass; absent elsewhere, which is how "not repeated" is spelled                    |
| `ornament.anchor`      | generated notes with a principal | the `xml:id` the principal had **before** the ornament replaced it                                   |
| `ornament.anchor.date` | generated notes                  | the principal's symbolic date, where the figure takes its loudness from (§6.3)                       |

Two of them are worth a sentence each. `ornament.slot` numbers the expansion, not the survivors:
when a note is dropped for ending at or before tick 0, the remaining notes keep their original
indices and the sequence has a gap — provenance has to stay true to what it describes.
`ornament.anchor` exists because the join would otherwise not be total: an ornament whose
`note.order` never names its principal, and which leaves no leftover, would erase that id from
the document entirely. `ornament.anchor` is written only when the principal has an `xml:id` of
its own — with nothing to point at, the attribute is absent rather than empty.

`ornament.anchor.date` is the renderer's own: it says where the figure's loudness is read and
reaches no field of the facade. The other seven attributes reach it as six plain fields on
`PerformedNote`: `ornamented` is a
`boolean` and is `false`, never `null`, when a note carries none of the markers (it answers "did
an ornament touch this note", and the answer is no); `ornamentRef`, `ornamentSource`,
`ornamentSlot`, `ornamentPass` and `ornamentAnchor` are `null` for absence. Six rather than seven
because `ornament.generated` and `ornament.carved` are two of the markers behind the one boolean,
not fields of their own. _Pinned:_ `tests/api/pipeline.test.ts`, `tests/api/plain-data.test.ts`.

### 6.5 MEI ornament signs: expanded by the facade, not by the converter

`<trill>`, `<mordent>` and `<turn>` (with their SMuFL and `@altsym` aliases) expand into MPM v3
ornaments — a pool, a `note.order` from the standard ornament dictionary, and an `<ornamentDef>`
in an `"MEI export"` style. **Which entry point you use decides whether that happens:**

- `new Mei2MsmConverter(…).convert(mei)` — the class API — does **not** expand. Default `false`.
- `convertMeiToMsmMpm(mei, options)` — the facade — **did**, unless `expandOrnaments: false`.

**§9 has closed this.** Neither entry point expands, because neither writes an MPM: the facade
is `convertMeiToMsm` and returns an MSM alone. What follows is the record of the ruling while
the two paths differed.

That asymmetry mirrors Java's own layering, where expansion is a document pre-pass in
`Mei.exportMsmMpm` and the converter itself never expands. It is also what keeps the four
auto-discovering MEI equivalence suites meaningful: they all drive the converter directly, and
they compare against Java references that contain no expansion. **State the setting on both sides
and the two paths agree byte for byte** — that is asserted, with a non-vacuity check that they
genuinely diverge at the facade default (`tests/integration/mei-ornament-expansion.test.ts`, the
last describe; and the round-trip gate `tests/api/facade-equivalence.test.ts`).

**One fixture is therefore Java-verified on one path and spec-derived on the other.**
`tests/integration/fixtures/mei/composite_advanced.mei:105` carries
`<trill xml:id="tr1" staff="1" startid="#n20"/>`, and its Java reference
`fixtures/reference/composite_advanced.mpm` has **no `ornamentationMap`** — upstream meico ignores
the sign. Through the direct converter this port agrees with that reference exactly, as it always
has. Through the facade it writes an ornament the reference has no counterpart for, on the part
that owns staff 1 (`Oboe`, `n=1`) rather than on the global map. It is the one place in the corpus
where the two paths diverge, and it does so by design.

`<arpeg>` is **not** governed by any of this: it has always converted to a **v2** ornament and
still does. What is asserted, on a purpose-built arpeggio MEI because no fixture has one, is that
the whole MPM and the whole MSM are byte-identical with the flag **off** and with it **left at
its default** — which is the on state, since the facade reads `?? true` — with generated ids
canonicalized and a non-vacuity check that the arpeggio is really in both.

Out of scope, and named so the absence is not mistaken for a defect: `<ornam>` and `@altsym` are
not wired to the dictionary (the dictionary module already normalizes the names they would use).

### 6.6 Two flags named `expandOrnaments`

They act at different stages and compose, and the shared name is deliberate — it is the same
question asked twice.

- **`ConvertOptions.expandOrnaments`** (default `true` at the facade) decides whether MEI ornament
  signs are ever _written into the MPM_.
- **`PerformOptions.expandOrnaments`** (default `true`) decides whether the v3 ornaments already
  in an MPM _generate their notes_ during rendering. With it off, the ornaments stay in the
  document — a consumer still reads them — and the score performs without them, so no
  provenance attribute records an expansion that did not happen.

Neither flag touches MPM **v2** ornaments. A v2 ornament generates no notes in the first place —
it shifts and shades notes the score already has — so there is nothing to suppress, and those
notes still report `ornamented: true`. Suppressing them would be a much larger promise ("perform
the score without its ornamentation") and is not what either flag says.

### 6.7 Generated identifiers are not reproducible across runs

Every generated ornament note draws a fresh `meico_<uuid>` (`addUUID`, the codebase's own
generator), so **any ornament-bearing input renders to MIDI that differs run to run in its note
identifiers** — the same property §4 records for the converter's generated ids, now reachable from
performance rather than only from conversion. Tests canonicalize the ids by first-occurrence
order, which is strictly stronger than deleting them: it keeps id-to-id wiring verifiable. Nothing
else about the output moves; expansion and rendering draw no random values, and the provenance
attributes above are id-independent by construction, which is why the two downstream consumers
were asked to key on them.

Deriving the ids from the ornament and slot instead (`<ornament id>_<slot>`, say) would make
renders reproducible byte for byte. It is a real option, it is not taken here, and taking it later
would be a small isolated change — but it is a change to identifiers that consumers may already
have stored, so it belongs in a release note rather than in a patch.

### 6.8 Numbers in v3 parse code

- **`TemporalValue`** (`frame.offset`, `frameLength`) has a grammar of its own, the spec's regex,
  which admits plain decimal literals alone. On those `Number` and `Double.parseDouble` are the same
  function, measured: a Java 17 harness running the same regex plus `Double.parseDouble` over a
  481-input corpus (pseudo-random decimals up to 18 integer and 20 fractional digits, the 2^53 tie
  neighbourhood, 1e308/1e309, 309- and 1000-digit strings, 324-digit subnormals, the classic
  `2.2250738585072012e-308` hang input, signed zeros, the spec's own examples, and 37 rejects)
  agrees with this module on **443 values bit-compared, with 0 acceptance mismatches and 0 bit
  mismatches**.
- **A pool note's pitch attributes and `@repetitions`** are numbers as every other attribute's are
  (`src/supplementary/number.ts`). A pool note without one is reported and skipped; a `repetitions`
  that is none falls back to the schema default `0`, reported. _Pinned:_
  `tests/mpm/record/ornament.test.ts`, "repetitionsOf" and "poolOf".

### 6.9 Degenerate frames produce no notes, rather than impossible ones

The v3 renderer feeds the **v2** spacing engine, and inherits its two unguarded edges on purpose:
`intensity="0"` puts every slot at the end of the frame (`pow(0, 0)` is 1), and a negative
intensity sends the first slot to `Infinity`. In v2 those inputs could only ever write a marker
_attribute_ onto a note the score already had. v3 turns positions into elements, so the same input
materialized a real `<note date="Infinity" duration="NaN">` that flowed into the augmented MSM and
on into the MIDI export.

A note whose computed date or end is not finite is now dropped at creation, with one log line per
ornament naming how many of its notes went and why. Dropping is the only available reading —
there is no note at an infinite date — and it follows the shape of the existing rule that drops a
note ending at or before tick 0. The guard is per note, not per ornament: the slots of finite
position are kept. A note the score holds already is not dropped; it stays where it is
(`addToMarker` in `src/mpm/render/ornamentTransformers.ts`). _Pinned:_
`ornamentInstantiation.test.ts`, "non-finite positions are dropped, not written into the score
(W9)", at the renderer; and `tests/integration/ornamentation-v3.test.ts`, "a negative intensity
reaches neither the augmented MSM nor the MIDI export", which drives the same construction through
the real pipeline and asserts the two documents named above — the augmented MSM and the exported
MIDI — come out clean.

---

## 7. The expression module — espressivo-only, prototype-inspired

`src/expression/**` and the `exaggerateMpm` / `spotlightMpm` facade entry points are outside the
equivalence frame for a simpler reason than §6's: **the Java reference has no such feature at all.**
meico applies an MPM to a score; it does not transform the MPM. There is no Java output to be
byte-identical to, so this module makes no parity claim of any kind, and nothing in it is
reachable from the conversion or rendering paths the equivalence suites drive.

**Where the ideas come from, and what that does not mean.** The design descends from a Java
prototype outside meico — `meicotools`, in the `mpm-renderer` project — whose `ModifyService`,
`Shader` and `PerformService` first posed the question this module answers. That prototype is the
**idea source, not a parity target**, and the distinction was made explicitly at the start of the
work: it is unpublished exploratory code, its numbers are undocumented, and reproducing it
faithfully would mean reproducing decisions its own author never wrote down. Five differences are
worth naming because each is a place where matching the prototype would have been the easier
option:

- **Articulation is implemented.** The prototype declared `relativeDuration` and
  `relativeVelocity` fields, wired them through its weight vector, and never applied them to a
  document. Here `articulation` is a full dimension covering both ratios and six absolute offsets —
  which is also why the prototype's two weights collapse onto one in `PROTOTYPE_WEIGHTS`, taking
  the lower of the two.
- **The magic constants are gone.** `Shader.bringOut`'s hardcoded `0.1` is now the required
  `attenuation` option; the eight tuned weights `getDefaultWeights()` applied invisibly to every
  render that asked for exaggeration — with no parameter to inspect them or turn them off
  (`PerformService.java:92-95`) — are now the exported `PROTOTYPE_WEIGHTS` preset, documented as
  one person's heuristic, with no weighting as the default. Both changes are the same principle: a
  number that changes what a caller hears is either derived, or an option, or a named preset —
  never a literal in a private method.
- **The preset's correspondence is documented against the prototype's _levers_, not its field
  names.** The two diverge in three places, and reading the names would credit the prototype with
  controls it never had: its `dynamics` field never touched `@curvature`/`@protraction`
  (`ModifyService.java:227-245`), its `temporalSpread` field scaled `@frameLength` and never
  `@intensity` (`:291-317`), and its `dynamicsGradient` field in fact multiplied `ornament@scale`
  (`:320-327`), an attribute this port excludes as a dead lever. The weights on `dynamicsShape`,
  `ornamentSpacing` and `ornamentDynamics` are therefore this port's decision — taken so a preset
  has no invisible holes across dimensions the design split after the vector was tuned — and
  `src/expression/weights.ts` records which of the fifteen are inherited and which are decided.
- **Selection failures are errors.** The prototype's shader skipped an unresolvable id with a bare
  `continue` and ignored an element type it had no mapping for. A selection of nothing but
  `<style>` switches therefore derived an empty spare set and damped **every** dimension — a
  flattened performance returned as a successful "bring out". `spotlightMpm` raises
  `SelectionNotFoundError` listing every offender instead, and an empty spare set is the identity.
- **`Isolation.contextualize` is not ported.** Isolation and excerpt rendering are out of scope,
  and the prototype's implementation additionally confuses a date with a volume. Neither the
  feature nor the bug is here.

Three prototype capabilities are simply not here at all: plain `Increase` scaling (a different
operation — it shifts the mean rather than the contrast, so it is provided only if a concrete
consumer asks for it), the sketchiness exponent curves (a UI recipe rather than library semantics,
composable from `factors` by any caller that wants them), and `humanize` (it _adds_ imprecision
instructions rather than transforming existing ones, and the consumer driving this work needs
determinism). DESIGN §5 is the full ledger with the reasoning for each.

**What replaces byte equivalence as the standard.** The mathematics: every dimension is a monotone
bijection into a space where the attribute's neutral maps to 0, and the properties that follow
(identity at `s = 1`, composition, domain closure, the neutral as a fixed point) are property-tested
rather than asserted. Because those properties hold for _any_ such bijection and so validate no
particular choice, each of the fifteen dimensions additionally carries an expected-direction test
at the strongest deterministically observable level — rendered where the rendered effect is
deterministic, written-attribute where a PRNG stands in the way. The reasoning behind every
inclusion, exclusion and metric choice is in
`docs/expression.md` —
a repository document, not part of the npm package; §5 of that document is the prototype-feature
ledger this section summarizes, and §9 records the adversarial review that shaped it.

**What it does not touch.** The transform never writes a `@date`, never adds or removes an element
or an attribute, and is deterministic — no RNG, so §4's nondeterminism caveat does not extend here.
The one place its output can move a symbolic date is through the renderer rather than the
document: `ornamentSpread` and `ornamentSpacing` on an MPM **v3** ornament that generates notes
into a tick-resolved frame, where the renderer derives the generated notes' geometry from the very
frame those dimensions scale. That boundary is stated in the facade's own documentation, pinned in
both directions by `tests/integration/expression-transform.test.ts`, and is a property of §6's
model rather than of this one.

---

## 8. `Mei.layersToStaffs` — a backport from a newer upstream than the reference fork

`Mei.layersToStaffs()` splits every multi-layer MEI `staff` into one single-layer `staff` per
layer, so the conversion emits **one MSM `part` per MEI layer** rather than one per staff. Without
it the voices of a keyboard or divisi staff are merged into a single part and share one MIDI
channel and one instrument; with it each voice becomes independently addressable, which is what
per-voice performance rendering needs.

It is **not** part of the conversion pipeline. `Mei2MsmConverter` never calls it, the default
output is unchanged, and unlike the three passes in `convertMei` it is not undone by the `cleanup`
flag — it mutates the instance, so a caller who needs the original clones first. Nothing in this
section is reachable unless a caller invokes the method.

### 8.1 Why it is not in the reference fork

The method is upstream `meico.mei.Mei.layersToStaffs()`, added in **cemfi/meico v0.11.10** and
amended in **v0.11.12** ("to ensure that the sequence of elements within a `measure` does not get
mixed up" — the fix that inserts each new staff at the original's position instead of appending it
to the end of the measure; upstream's superseded `appendChild` line is still there, commented out).
The Java fork this port is measured against, [pfefferniels/meico](https://github.com/pfefferniels/meico)
at `1d662105`, is **v0.11.2** and predates both. So there is no method in the reference to be
byte-equivalent to, and §0's rule needed a construction rather than an exemption.

### 8.2 How ground truth was obtained anyway

The fork's sources were copied to a scratch directory, upstream's `layersToStaffs()` was spliced
into that **copy** verbatim (the two files' import blocks are identical, so it compiles unchanged),
and the copy was compiled into its own output directory per the proof-harness discipline — the
read-only fork's git state and class files are untouched, and `src/resources` was copied alongside
so `InstrumentsDictionary` finds `instuments.dict` and MIDI program changes are real. Everything
_around_ the spliced method is therefore the v0.11.2 converter the rest of this ledger measures,
not v0.11.14's; the two later converter changes in that range (grace-note handling in
`indexNotesAndChords` and `processSlur`) are deliberately **not** in the build, so the only
difference from the standard reference generator is the pass under test.

A companion generator applies the pass and exports MSM + MPM. Its output is committed as
`tests/integration/fixtures-layers-to-staffs/` — a **sibling** of `fixtures/`, not a child, because
`tests/integration/fixtures/**` is frozen against additions as well as edits, and
`fixtures-v3/` set the precedent for a reference set that arrives with a new feature. The frozen
directory is bit-for-bit untouched by this work; the MEI inputs are read from it and nothing is
written back. The new set is driven by
`tests/integration/layers-to-staffs-equivalence.test.ts`, which auto-discovers every
`fixtures/mei/*.mei` on the same terms as the other suites: strict string equality after the
normalizations `cross-validation.test.ts` uses, and a missing reference is a failure, not a skip.

**Result: all sixteen fixtures agree, MSM and MPM, 48 assertions.** Two MPM disagreements found on
the first run were traced to the port's `processSlur` stub rather than to this pass — the same
disagreement reproduces when Java's _own_ transformed MEI is fed through both converters with the
pass applied to neither — and are fixed in §1.

### 8.3 The numbering scheme, and two upstream behaviours reproduced

New staffs are numbered by **string concatenation** of the original values, `staff@n + layer@n`;
staff 2 layer 1 becomes staff `21`. A staff with no `@n` contributes `1000000`, a layer with no
`@n` contributes `<its index> * 1000000`, and each moved layer is renumbered `@n="1"`. Every
`staffDef` is regenerated as a deep copy of the one its original staff referenced — so clef, key,
transposition and instrument carry over — renumbered, appended to the copy's original container,
and the originals detached; the copies are appended in ascending **numeric** order of the new `@n`.

Two consequences are reproduced rather than repaired, both pinned by unit tests:

- **The scheme is ambiguous.** Staff 1 / layer 11 and staff 11 / layer 1 both yield `111`, and
  then collide into one `staffDef` and one part. Upstream has no separator; adding one would move
  every generated number and put the port ahead of the reference for no gain the caller asked for.
- **An `oStaff` holding `oLayer` children is dropped.** The staff query matches `staff` and
  `oStaff`, but the inner query moves only `layer` children, and the original is detached
  unconditionally — so an ossia staff encoded with `oLayer` yields no replacement and disappears.
  Callers with ossia content should not run this pass on it.

Control events are **not** renumbered either: a `<slur staff="1">` still says `staff="1"` after the
staffs become `11` and `12`, and is then dropped as a dangling reference. That is upstream's
behaviour, it is now also this port's (§1), and it is the sharpest edge of the feature.

### 8.4 The return value Java discards

Java declares `public void layersToStaffs()`. It builds a `newStaffN → origStaffN` table
internally — it needs one, to regenerate each `staffDef` from the right original — and then drops
it when the method returns. The port **returns** that table instead, widened to carry the layer as
well: one `Map<string, StaffProvenance>` per `mdiv`, in `getAllMdivs()` order.

This changes no XML, no fixture byte and no behaviour; it stops discarding something already
computed, and something a consumer needs, because §8.3's numbering is **lossy**: `111` alone cannot tell you whether it came
from staff 1 / layer 11 or staff 11 / layer 1, so without the table a consumer cannot map an MSM
part back to the voice it represents. Requested by a downstream consumer whose schema codes part
numbers as small integers with "part 1 = top voice", for which the concatenated numbers are
otherwise uninterpretable.

The maps are per-`mdiv` rather than merged for the same reason: the numbering is unique only
within one movement, so merging would silently collapse two movements' staff `1`. An `mdiv` with
no `score` contributes an empty map rather than being skipped, keeping the result index-aligned
with `getAllMdivs()`.

### 8.5 The one deliberate hardening

Java orders the regenerated `staffDef`s through a `TreeMap<Integer, …>` keyed by
`Integer.parseInt(newStaffN)`, which throws `NumberFormatException` on a non-integer `@n`. MEI
types `staff/@n` and `layer/@n` as `data.INT` (`att.nInteger`), so a conforming encoding cannot
reach it. The port sorts such entries last instead of throwing: strictly more useful than a crash,
and unobservable on any schema-valid input.

### 8.6 `fixDuplicateIds`

`layersToStaffs` ends by calling it (a module function in `src/mei/Mei.ts`), because the `staffDef` copies carry the originals' `xml:id`s.
It is a straight port of `XmlBase.java:448` — first occurrence keeps its id, every later one is
reassigned `meico_<uuid>` — and that asymmetry is what keeps the original's references valid while
the copies move. It draws a UUID per duplicate and so is not idempotent in the ids it produces,
only in the property it establishes. It existed in the fork already; only this port lacked it.

## 9. The MEI → MPM half of the converter, removed

**This is the largest deliberate divergence in the ledger, and it is a scope decision rather
than a behaviour one.** `Mei2MsmConverter` converts MEI into MSM only. The half that wrote
an MPM is gone.

### 9.1 What was removed and why

Java meico's converter emits two documents per `mdiv`: an MSM (what is played) and an MPM
named `"MEI export performance"`, transcribed from the score's own markings — `<tempo>` into
`tempoDef`/`tempoMap`, `<dynam>` and hairpins into `dynamicsMap`, `<artic>` and `<slur>` into
`articulationMap`, `<arpeg>` and the ornament signs into `ornamentationMap`.

espressivo applies a performance to a score; it does not derive one. Both of its inputs come
from outside, and a transcription of what the score already notates is not a performance in
the sense the rest of the library means. Keeping it also made the pipeline ambiguous: a
conversion that hands back an MPM, next to the MPM a caller supplies, leaves open which one
is the performance.

Removed: `processTempo`/`addTempoToMpm`, `processDynam`/`addDynamicsToMpm`,
`processArtic`/`addArticulationToMap`, `processSlur`, `checkSlurs`, `processBreath`,
`processArpeg`, `processOrnamentSign`, `parseTempo`, `mpmPostprocessing`, the MPM skeleton in
`makeMovement`/`makePart`, and `src/mei/MeiOrnamentExpander.ts` + `src/mei/ornamentsDict.ts`
whole — 1220 lines of `src/`. The eleven MEI elements they handled are now `IGNORE` in
`ELEMENT_HANDLERS`. `<pedal>` is **not** among them: it writes the MSM's `pedalMap` and stays.

`convertMeiToMsmMpm` is now `convertMeiToMsm` and returns `{ index, title, msm }`.
`ConvertOptions.expandOrnaments` is gone with it; `PerformOptions.expandOrnaments`, which
governs whether v3 ornaments **already in an MPM** generate their notes, is untouched.

### 9.2 The MSM output is unchanged

Every MSM byte the converter produced before, it produces now. `cross-validation.test.ts`
still compares all 16 fixtures against the Java reference MSMs and still passes.

Two removals needed care, because they touch the MSM:

- **the `hasArticulations` marker.** `processChord` sets it, and `processNote` reads it to
  mint an `xml:id` for an anonymous note in an articulated chord. That id is written onto the
  MEI note and `copyId` carries it into the MSM, so it is output-visible. It is kept, even
  though the articulations it existed for are gone.
- **`checkSlurs`.** It writes `@slur` onto MEI notes, and the attribute is not in
  `MSM_SCAFFOLDING_ATTRIBUTES` — so a reader might expect it in the output. It never reaches
  one: no reference MSM in the corpus contains `slur`, because the attribute is consumed by
  the articulation pass. Removed with that pass.

### 9.3 What the equivalence suites measure now

The renderer suites no longer convert. `full-xml-equivalence`, `performance-equivalence`,
`midi-byte-equivalence` and `midi-export` read `fixtures/reference/{name}.msm` and
`{name}.mpm` — Java's own conversion output, already committed — and perform those. This is a
**stronger** gate than before: the input is the reference implementation's bytes rather than
this port's, so a converter defect can no longer cancel against a renderer defect. It also
makes the UUID canonicalisation unnecessary on that path, both sides carrying the same ids.

The split is now clean: `cross-validation` gates MEI → MSM, and the four suites above gate
MSM + MPM → augmented MSM → MIDI.

### 9.4 Coverage this cost

126 tests, 6323 → 6197. Deleted whole: `tests/integration/mei-ornament-expansion.test.ts`,
`tests/mei/MeiOrnamentExpander.test.ts`, `tests/mei/ornamentsDict.test.ts`, and
`cross-validation`'s MPM comparison.

Three losses are worth naming, because nothing replaces them:

1. **`Mei.layersToStaffs` has no equivalence suite.** The pass is only observable through a
   conversion, and what it changes — MSM part numbering — was compared against 32
   Java-generated files in `fixtures-layers-to-staffs/`. Those and
   `layers-to-staffs-equivalence.test.ts` are deleted. The method, its `StaffProvenance`
   return and §8 above all stand; the gate under them does not. See §8 for what regenerating
   would require.
2. **Two `reset()` controls.** The tests for `allNotesAndChords` and `currentWork` observed
   their subject through MPM output and had no MSM-visible equivalent. The `endids` and
   work-level `<meter>` controls were saved by re-pointing them at `<pedal>`, which parks on
   the same deferred list and reaches the same `tstampToTicks`.
3. **The work-level tempo style switch** (§2, the transcription slip that wrote
   `name.ref="MEI export"` into a document with no `<tempoStyles>`) is no longer reachable,
   and its regression test is gone. The ruling is kept above as a record, not as a live
   divergence.

### 9.5 Recovering the removed code

The last commit carrying it is tagged:

```
git show mei-to-mpm-converter-final:src/mei/Mei2MsmMpmConverter.ts
git worktree add ../espressivo-converter mei-to-mpm-converter-final
```

A downstream consumer that needs an MEI-derived MPM pins that tag or a commit; the released
versions on npm do not carry the half.

---

## 10. Grace notes: recorded, not converted

The reference skips a grace `chord` whole (`Mei2MsmMpmConverter.java:243`) and a `graceGrp`
whole, by having no case for it, and the port does the same: MSM has no place for a note
that takes no time, and a performance is not derived from the score (§9). What changed is that the
port now **keeps a record of what it skipped**. `convertMei(...)[i].graces` and the
facade's `MovementDocuments.graces` report, per movement, one entry per `graceGrp` or grace
`chord`: each note's pitch and spelling, the MSM note the group leads to, its date, and whether
the group's last note is tied into it. That is what an MPM v3 `<ornament>` needs to play the
group — a note pool and a `@noteid` — and it is a fact about the score, not a performance, so it
does not reopen §9.

**No byte of the MSM moves, and that is measured.** The `graceGrp` handler converts nothing and
returns `'done'`, the same traversal as before for everything below it. Two writes had to be kept
out of the reading:

- **Pitch computation writes into the MSM once.** A note that consults the key, in a part whose
  own key signature is older than a global one, copies the global one into the part's
  `keySignatureMap`. A grace note can be the first or the only note to consult it, and the
  reference never reads the grace note. `computePitch` therefore takes a `readOnly` flag, which
  skips that copy and the `oct` write-back onto the MEI element; the converter's own calls never
  pass it. _Pinned:_ `tests/mei/graceNotes.test.ts`, "not even the key signature it consults" —
  red with the guard removed, green with it.
- **A grace note's `accid` is not put on the bar's list.** Every walked `accid` enters the list
  that later notes of the same pitch and octave consult. The reference never walks the grace
  note's, so its sharp does not reach the F later in the bar, and the port's must not either; the
  attributes are copied onto the grace note itself and nowhere else. _Pinned:_ "takes its own
  accid child, and does not carry it on to the bar".

Every score in the new suite is also converted with its grace groups deleted, and the two MSMs
compared byte for byte with generated ids masked; the gate (`npm run gate`) and the byte probes
are unchanged. On the WM 225 transcription the record holds eight groups — four of them tied into
their principal, the left hand's B♭–F before an F it holds — and the MSM is the one published
beside it.

**What is not reported.** A bare `note` with `@grace` outside a `graceGrp` is not skipped: the
reference's guard for it is commented out (`Mei2MsmMpmConverter.java:421`), so it reaches the MSM
as a note of `duration="0"` at the date of the note it leads to (`computeDuration` answers 0 for a
grace, `:3884`), in the port as in the reference. cemfi/meico master has since re-enabled the
guard; that is an upstream change the fork predates, like §8's. The note is in the MSM and
addressable by its `xml:id` there, so the record does not repeat it.

**Decided here, because MEI does not say.** The principal is the next `note` or `chord` of the
group's layer — looking through beams and tuplets, past other grace notes, into the same staff and
layer of the next measure when the group ends its bar — or the previous one under
`@attach="pre"`; a rest or space first means none. In a chord it is the member the group is tied
into, else the one nearest in pitch to the group's last note, the higher of two as near. Grace
chords outside a `graceGrp` that lead to the same note merge into one group. The date is the
principal's, written back onto its MEI element by `processNote`; with no principal it is the
converter's clock at the group.

## 11. Expression and comparison readers agree with the renderer

The expression transform's estimates and the comparison each read an MPM document without
rendering it, and each had readings of its own for facts the renderer also reads. Those readings
now follow one set of rules, and the renderer is the truth: where a reader disagreed with it, the
reader changed. The renderer, the comparison and the expression transform all read records, and
read an ornament through `src/mpm/record/ornament.ts` and a part through `src/mpm/record/view.ts`,
the one statement of each rule; the rules over values and texts they apply are the read layer's
(`src/mpm/read/`). The renderer's own bytes do not move — the gate is unchanged, and it goes red
when the shared reader is broken, so the renderer really reads through it. None of the inputs
below occurs in a reference fixture; each is pinned by a test that fails on the reader it
replaced.

The frame of a `<temporalSpread>` is read by the record's `frameOf` (as written) and
`performedFrameOf` (as performed), the transformer an `<ornamentDef>` performs by
`performedSpreadOf` and `performedGradientOf`. A v3
offset is used only on its frame's clock (`v3OffsetOnFrameClock`, which `resolveFrame` decides
by): milliseconds for a millisecond `frameLength`, ticks for a tick or `%` one. The renderer
drops an offset off that clock to 0; the comparison reads it as 0 (`PerformedSpread.startDomain`
carries the domain a used offset is in), and the expression estimates leave it out
(`usedFrameBounds`).

| Input                                                     | Reader               | Reading before                                    | Reading now (the renderer's)                                                               |
| --------------------------------------------------------- | -------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| an `<ornamentDef>` with two `<temporalSpread>` children   | comparison           | the first child is priced                         | the last child, the one `OrnamentDef.parseData` keeps                                      |
| the same                                                  | expression estimates | every child is counted for `ornamentSpreadCliffs` | the last child alone                                                                       |
| an `<ornamentDef>` with two `<dynamicsGradient>` children | comparison           | the first child is priced                         | the last child                                                                             |
| an `<ornamentDef>` with two `<temporalSpread>` children   | expression transform | both are scaled, and counted transformed          | the last; the first is left as found and counted inert, with a `transformer-shadowed` note |
| an `<ornamentDef>` with two `<dynamicsGradient>` children | expression transform | both are scaled                                   | the last, likewise                                                                         |
| a v2 spread with `time.unit="relative"`                   | expression estimates | each bound measured as a percentage of the note   | ticks: v2 knows only `milliseconds` and ticks                                              |
| a negative `frameLength`                                  | expression estimates | its magnitude is measured                         | it is clamped to 0 first, and reaches nowhere                                              |
| `frame.offset="100ms" frameLength="360ticks"`             | comparison           | a start of 100, priced as 100 ticks               | a start of 0: the offset is off the frame's clock                                          |
| `frame.offset="100ticks" frameLength="200ms"`             | comparison           | a start of 100 ticks priced as 100 ms             | a start of 0                                                                               |
| `frame.offset="5000ms" frameLength="10ticks"`             | expression estimates | the offset needs a millisecond note length        | the offset reaches nowhere; the length is measured                                         |
| `frame.offset="100ticks" frameLength="50%"`               | comparison           | a start of 100 priced as a percentage             | a start of 100 ticks, priced in quarters                                                   |
| the same, on a one-note pool                              | comparison           | one shift of 150 percent                          | a 100-tick start and a 50% length, kept apart                                              |
| `frame.offset="10%"` against `"72ticks"`, both on `50%`   | comparison           | 10 against 72 on one scale                        | incomparable: only the principal relates the two                                           |

_Pinned:_ `tests/comparison/ornamentation.test.ts` ("the transformer a def performs, and its
frame, read as the renderer reads them"; "a v3 frame offset, used or dropped as the renderer
resolves it"), `tests/api/expression-facade.test.ts` ("measures the frame the renderer
performs"; "plans the `<ornamentDef>` child the renderer performs, and leaves the rest"), and rule
by rule in `tests/mpm/record/ornament.test.ts`.

An MSM part finds the MPM part that performs it through `correspondingPart`, on both sides'
identities as `partIdentity` and the record's `partIdentityOf` read them (`@number` where it is a
whole number, `@name` with absent read as `''`), among the parts `isRenderablePart` admits. That
predicate reads the part's attributes alone, and is exact for a parsed document: meico's `Part` also
refuses a part whose `<dated>` fails to parse, but its `Dated` and `Header` read every map and
styleDef on its own, so no parsed document reaches that refusal. Each row below is an MSM part whose
map governs differently under the reading before.

| Input                                                             | Reader                 | Reading before                   | Reading now (the renderer's)                |
| ----------------------------------------------------------------- | ---------------------- | -------------------------------- | ------------------------------------------- |
| MSM `number="0x10"` against MPM parts 0 and 16                    | comparison, expression | 0, MPM part 0                    | no part: the global maps govern             |
| MPM `number="0x10"` against MSM part 0                            | expression             | 0, a match                       | the part is refused                         |
| an MPM part without `@midi.channel`, before a renderable one      | expression             | the refused part is matched      | the renderable part                         |
| an MSM part with no `@name` and no usable `@number`, or `name=""` | comparison, expression | no match: the global maps govern | the first MPM part with no or empty `@name` |

_Pinned:_ `tests/mpm/read/parts.test.ts` against the renderer, hostile `<header>` and `<dated>` children included, and per consumer in `tests/comparison/compare.test.ts` ("a score part is compared
in the MPM part the renderer performs it with") and `tests/api/expression-facade.test.ts`, over
the cases of `tests/support/partCorrespondence.ts`.

An `<ornament>`'s note pool and `@repetitions` are read by the record's `poolOf` and
`repetitionsOf`, the latter by `parseOrnamentRepetitions` (`src/mpm/read/ornamentPool.ts`), for the
renderer and the comparison alike. The comparison's v3-shape gate is the renderer's own,
`generatesNotesOf`, which asks whether a usable pool note is left.

| Input                                                                         | Reader     | Reading before                               | Reading now (the renderer's)                     |
| ----------------------------------------------------------------------------- | ---------- | -------------------------------------------- | ------------------------------------------------ |
| a pool of only unusable `<note>`s (no `xml:id`, or a pitch that is no number) | comparison | v3-shaped, and skipped without `@note.order` | v2-shaped: the def's gradient and spread perform |
| `repetitions="2abc"`                                                          | comparison | 2                                            | 0, with a `repetitions-unusable` note            |
| `repetitions="0x10"`                                                          | comparison | 0, without a note                            | 0, with a `repetitions-unusable` note            |

_Pinned:_ `tests/comparison/ornamentation.test.ts` ("the pool and the repeat count, read by the
renderer's own reader"), `tests/mpm/record/ornament.test.ts` and
`tests/mpm/read/ornamentPool.test.ts`.

An `<ornament>`'s `@scale` and `@note.order`, a `<dynamicsGradient>`'s endpoints and a
`<temporalSpread>`'s `@intensity` are read by the record's `ornamentScaleOf`, `noteOrderTextOf`
(listed by `noteOrderList` in `src/mpm/read/ornament.ts`), `gradientEndpointsOf` and
`spreadIntensityOf`, which `OrnamentationMap`, `DynamicsGradient` and `TemporalSpread` read
through too. The comparison
follows the renderer's arithmetic: a lone chord gets `to·scale` and the frame's far end
alone, several chords get `scale·(to−from)/(n−1)·k + from·scale` and onsets at
`(i/(n−1))^intensity` of the frame, so whether a negative exponent matters depends on the pool.

| Input                                               | Reader     | Reading before                                      | Reading now (the renderer's)                 |
| --------------------------------------------------- | ---------- | --------------------------------------------------- | -------------------------------------------- |
| `note.order="#n1 #n3"` against `note.order="n1 n3"` | comparison | two pools: a `note-order-ids` finding, no composing | one pool                                     |
| `note.order="n1 n1"`                                | comparison | a pool of up to 2: both endpoints priced            | a pool of 1: `transition.to` alone           |
| `note.order=""` or `note.order="#"`                 | comparison | no list: every note at the date                     | a list naming the id `""`, a pool of up to 1 |
| `x:note.order="n1"`, in a foreign namespace         | comparison | absent: every note at the date                      | the list `n1`                                |
| `intensity="-1"` over more than one chord           | comparison | an exponent of −1                                   | `⊥`: the first onset has no place            |

_Pinned:_ `tests/comparison/ornamentation.test.ts` ("@scale, the gradient, @intensity and
@note.order, read as the renderer reads them"), `tests/mpm/record/ornament.test.ts` and
`tests/mpm/read/ornament.test.ts`.

Still read differently: the expression transform scales a v3 offset the renderer drops
together with its length, since the frame is one atomic pair and the offset is used again once
the length is on its clock.

---

## 12. The renderer reads the MPM record

The render reads the performance's record (`perform` in `src/mpm/render/perform.ts`), the reading
the comparison and the expression transform take: each scope reads the record of every map it
renders under once, through the readers of `src/mpm/render/`, and pass one of ornamentation
performs each ornament's definition as `ornamentDefinitionOf` reads it. The facade reads the MPM
text once with `readMpm`. The record holds a number by its value and not its spelling, and
finds an attribute by meico's namespace priority (no namespace, then the element's own, then
XML's; `src/xml/attributeLookup.ts`). Where an element reader read the text, the renderer now reads what the record holds. No
reference fixture holds an input below, and the gate is unchanged; each row is pinned by a test
that fails on the element readers.

| Input                                                                                               | Reading before                       | Reading now                                                                        |
| --------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------- |
| `bpm="120.0"` under a style holding `<tempoDef name="120.0">`; likewise `@volume`, `@transition.to` | that definition                      | the number 120: a level that reads as a number names the definition `"120"`        |
| `bpm="120.0"` under a style holding `<tempoDef name="120">`                                         | the number 120                       | that definition                                                                    |
| a `distribution.*` with `x:limit.lower`, `x` bound to a foreign namespace                           | read as `@limit.lower`               | absent                                                                             |
| `seed="1e3"` on a `distribution.*`                                                                  | seed 1, as `parseInt` reads the text | seed 1000, the number's value                                                      |
| the articulation whose date its referee note does not share, quoted in the diagnostic               | the element as written               | the record: each number as `String` spells it, the attributes in table order       |
| a definition the reader repairs or refuses, such as `<rubatoDef intensity="0">`                     | reported when `new Mpm` parses it    | reported to `onDiagnostic` once a render, by the first map that looks its style up |

_Pinned:_ `tests/mpm/render/recordReadings.test.ts`, which also holds that a distribution
attribute in the MPM namespace is read as before, and that a map nested in another map is a map of
its own and shadows the one of its local name before it, as `Dated` indexes it.

The render writes nothing into the MPM. A note-generating ornament no longer leaves the
`note.order.perf` attribute on its `<ornament>`, the expanded sequence written back for
downstream visibility: the generated notes carry the same sequence as their `ornament.source`
and `ornament.slot` (§6.4). No reference fixture holds a v3 ornament. _Pinned:_
`tests/integration/ornamentation-v3.test.ts` ("leaves the ornament element as written").

## 13. The MIDI export reads the MSM record

The MIDI export is a pair of functions over the MSM record (`exportMidi` and `exportExpressiveMidi`
in `src/msm/midi.ts`). The record finds each attribute as meico's readers of it
do (`src/xml/attributeLookup.ts`, the lookups of `src/msm/record/tables.ts`): by
`Helper.getAttribute`'s three lookups (no namespace, the element's own, XML's), or in no namespace
alone where one of them reads it with XOM's one-argument `getAttribute`. The element readers read
some attributes with this port's one-argument `Element.getAttribute`, which matches a local name in
any namespace; the first row departs from the port alone, toward meico. Where meico's readers of
one attribute disagree, the record holds what all of them find; the second row departs from meico.
The record holds a number by its value. No reference fixture holds an input below, and the gate is
unchanged; each row is pinned by a test that fails on the element readers.

| Input                                                                                                                                                                        | Reading before                                                  | Reading now                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| a `<part>` with `x:midi.channel` or `xml:name`, `x` bound to any namespace; likewise `@midi.port`, `@numerator`, `@denominator`, `@message` and an `<accidental>`'s `@value` | read, as by a local name: a track on that channel, that program | absent, as in meico: no channel, so no track; Acoustic Grand Piano                                                        |
| an entry with `xml:date` or `xml:duration` and no attribute of that name in no namespace                                                                                     | read, as meico's MIDI export reads it: a note at that date      | absent, as meico's `convertPPQ` and its sequencing find it: a note at no date, which the facade refuses in a score        |
| an entry without a number it cannot be exported without: its date, a note's pitch or end, a `<programChange>`'s, `<volume>`'s or `<pedal>`'s value                           | an event at no tick or of value 0; meico aborts                 | left out, reported (§1)                                                                                                   |
| an entry without `@milliseconds.date` or `@milliseconds.date.end`, quoted in the diagnostic                                                                                  | the element as written                                          | the record: fields in table order, as `String` spells each number; no children and no attribute the record does not model |

_Pinned:_ `tests/msm/midi.test.ts` ("the readings PARITY.md §13 records"), and for the facade
`tests/api/pipeline.test.ts` ("checks a score note's attributes as the record finds them").

meico's `Msm.exportExpressiveMidi` without a performance fits the velocities of its own document
into the MIDI range in place; `exportExpressiveMidi` leaves the record it exports as it was and
plays the fitted velocities (`fitVelocities`).

## 14. The renderer renders the MSM record

`perform` (`src/mpm/render/perform.ts`) renders an MSM record into a new one. The facade reads the
MSM text once (`readMsm`) and writes the performed record once, through the layout the read
returned, each map the render indexes ordered as meico's `GenericMap` orders it (`writeMsm`,
`performedLayout`). A map's table holds a row per entry `GenericMap` indexes, in its order
(`indexedEntries` in `src/mpm/render/msmTables.ts`), and the row holds its entry's record
(`PerformedNote` in `src/mpm/render/performedNotes.ts`); the maps the render makes,
`channelVolumeMap` and `positionMap`, are records built in that order; a change of resolution
rescales the record (`convertPulsesPerQuarter`). Pass one of ornamentation runs on the entries of
each score it ornaments, held in the order `GenericMap` indexes them (`OrnamentScore` in
`src/mpm/render/ornamentScore.ts`), and reads them out as a new map record.

The record finds each attribute as §13 says. Where meico's renderer finds an attribute by
`Helper.getAttribute`'s three lookups and another reader of meico finds it in no namespace alone,
the record holds what all of them find: the first four rows depart from meico's renderer, toward
its other reader. The record models the entries of maps, and no other element and no attribute
outside its tables: the last rows. No reference fixture holds an input below, and the gate is
unchanged; each row is pinned by a test that fails on the element trees.

| Input                                                                                                                            | Reading before                                                                                           | Reading now                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| an entry with `xml:duration` or `xml:date.end` and no attribute of that name in none                                             | read, as meico's renderer reads it: `duration.perf`, `date.end.perf`                                     | absent, as meico's `convertPPQ` finds it: no `duration.perf` or `date.end.perf` from it                                   |
| an entry of a map the render indexes, such as a `<pedal>`, with `xml:date` and no `@date`                                        | indexed, as meico's `GenericMap` indexes it: performed, in date order                                    | not indexed, as meico's `convertPPQ` finds no date: unperformed, after the entries the map indexes                        |
| a `<timeSignature>` with `xml:numerator` or `xml:denominator` and no attribute of that name in none, under an accentuation       | read, as meico's metrical accentuation reads it                                                          | absent, as meico's MIDI export finds it: 4                                                                                |
| a `<part>` with `xml:name` and no `@name`                                                                                        | matched to the MPM part of that name, as meico's renderer matches it                                     | no name, as meico's MIDI export finds it: matched by number alone                                                         |
| an `<accidental>` with `xml:value` and no `@value`, in the key a v3 ornament's diatonic steps read (§6)                          | read                                                                                                     | absent, as the MIDI export finds it: no accidental                                                                        |
| a principal note of a note-generating ornament (§6) with `xml:date.end` and no `@date.end`, or with text                         | every note generated from it given a `@date.end` of its own, and neither the `xml:date.end` nor the text | every note generated from it carries both, as a copy of its principal's element (§6.3), and no `@date.end`                |
| an element outside a map with `@date`, `@date.end` or `@duration`, such as a header's, when the performance's resolution differs | rescaled, as meico's `convertPPQ` rescales every element                                                 | as written: the record rescales the entries of maps                                                                       |
| an MSM part no MPM part corresponds to, named in the diagnostic                                                                  | `@number` and `@name` as written, each found by `Helper.getAttribute`                                    | the record's: the number as `String` spells it (`07` is `7`), the name found in no namespace alone                        |
| the referee note an articulation's date does not match, quoted in the diagnostic                                                 | the element as written, with the performance attributes the passes gave                                  | the record: fields in table order, as `String` spells each number; no children and no attribute the record does not model |

_Pinned:_ `tests/mpm/render/msmReadings.test.ts`, and `tests/mpm/render/performedNotes.test.ts`
("reads @duration and @date.end in no namespace only", "quotes a row as its entry").

## 15. The MSM passes read the MSM record

The passes meico's `Msm` makes over a document are functions over the MSM record:
`resolveSequencingMaps` (`src/msm/record/sequencing.ts`) plays its maps through their
`sequencingMap`s, `deleteEmptyMaps` and `removeRests` (`src/msm/record/prune.ts`) remove its empty
maps and its rests, and `convertPulsesPerQuarter`, `minimalPulsesPerQuarter` and `endDate`
(`src/msm/record/time.ts`) change its resolution and measure its notes. Each returns a new record;
written through the layout the document was read with, an entry the pass keeps keeps its element,
and an entry it repeats is written as a copy of that element (`copyOf`), with what the record does
not model, as meico copies it. `@repetitionCounter` is a field of the entry table, read as meico
reads it.

The record finds each attribute as §13 says, in no namespace alone where meico's `Goto`, its
sequencing and its `convertPPQ` read it with XOM's one-argument `getAttribute`; this port's
one-argument `Element.getAttribute` matches a local name in any namespace, so the second row
departs from the port alone, toward meico, and the last departs from meico's `getEndDate` and
`getMinimalPPQ`, toward its `convertPPQ`, as §13's second row does. The record holds no text
between entries and no element outside its environments' maps: the other rows. On a document with
neither, each pass writes what meico's writes, by value. No reference fixture holds an input below,
and the gate is unchanged; each row is pinned by a test.

| Input                                                                                                                | Reading before                                                                               | Reading now                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| a map played through a `<goto>` whose entries text separates, such as a pretty-printed `<score>`                     | copied up to the first text node and no further: the walk steps to an adjacent element alone | every entry played                                                                                                        |
| a `<goto>` or an entry with `xml:date`, `xml:target.date` or another attribute the expansion reads, and none in none | read, as by a local name                                                                     | absent, as in meico: a `<goto>` that describes no jump, an entry with no date                                             |
| a `<goto>` that describes no jump, quoted in the diagnostic                                                          | the element as written                                                                       | the record: fields in table order, as `String` spells each number; no children and no attribute the record does not model |
| a map holding text alone, such as a pretty-printed empty `<markerMap>`                                               | kept by `deleteEmptyMaps`: it holds a node                                                   | removed: it holds no entry                                                                                                |
| an element outside a map whose name contains `Map`, or that is a `<rest>`, such as one in a `<header>`               | removed by `deleteEmptyMaps` where empty, by `removeRests` always                            | kept: the record models the entries of maps                                                                               |
| a `<note>` with `xml:date` or `xml:duration` and none in none, measured by `getEndDate` or `getMinimalPPQ`           | read, by `Helper.getAttribute`'s three lookups                                               | absent, as meico's `convertPPQ` finds it: an end at NaN, after no date                                                    |

An entry of a map played through a `<goto>` that has no number in `@date` is reported and not
played; meico aborts on one after the first entry it plays.

A repetition whose `xml:id` finds no chain to extend, as where an entry with an `xml:id` carries a
`@repetitionCounter` above 0, is refused with a `MeicoError`; meico's `HashMap` answers null there and records the new id under a null key.

_Pinned:_ `tests/msm/record/sequencing.test.ts` ("the readings PARITY.md §15 records", "writes the
map and every copy as the entry it copies is written, under its own fields", "counts the
repetitions a repetitionCounter says were made, and leaves none behind", "describes no jump
without a date, or a date that is no number"), `tests/msm/record/prune.test.ts` ("removes a map
holding text alone, which the record does not hold"), and `tests/msm/record/time.test.ts` ("reads
no date or duration outside no namespace").

## 16. MPM documents are authored as records

An MPM document is authored as a record (`src/mpm/record/document.ts`): built from literals or
with the authoring functions of `src/mpm/record/author.ts` and written with `writeMpm` and no
layout, each new element as meico writes one of its kind, or read with `readMpm`, amended
(`applyEdits`, or the authoring functions, which add, replace and remove performances, parts,
instructions and definitions and replace the metadata) and written through its layout, every element
and attribute the record does not model as it was read. The authoring functions follow meico's
authoring classes where they place a node: a new part, map, style collection, styleDef or definition
last in its container, an instruction after every entry dated at or before it, a style switch before
every entry dated at or after it, and an entry whose date a replacement changes where meico's
re-sort puts it. meico's authoring API, the `Mpm` class family (`Mpm`,
`Performance`, `Part`, `Global`, `Header`, the maps and the style definitions), is not ported, and
neither are its readings of one instruction: the readings of `src/mpm/render/readings.ts` stand
for `TempoMap.getTempoDataOf` and its siblings, and a caller finds the instruction at a date in
`orderedEntriesOf`'s view, where `TempoMap.getTempoDataAt` and its siblings looked it up.
`OrnamentationMap.getOrnamentDataOf` has no counterpart: what an ornament performs depends on the
score it ornaments, which pass one reads (§6). The reference fixtures were authored through
meico's API, and the port reads them as documents, so the gate is unchanged. What meico's writers
do that a record does not:

| meico's API                                                                                                                                                                                                                                 | A record                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DynamicsMap.addDynamics` clamps `@curvature` into `[0, 1]` and `@protraction` into `[-1, 1]` as it writes them                                                                                                                             | a new element is written clamped, and `insertInstruction` holds the clamped values; an element read is written with the values it states, and the reader clamps them on the way in, as meico's does (E1/E2), so a render is the same                                                                                                            |
| `ImprecisionMap.addDistributionCompensatingTriangle` writes `@degreeOfCorrelation` clamped at 0                                                                                                                                             | a new element is written clamped, and `insertInstruction` holds the clamped value; an element read is written with the value it states, and rendered as meico renders a document that says it                                                                                                                                                   |
| `Header.addStyleDef` removes a styleDef of the same name before it adds one, and a style's `addDef` a definition of the same name                                                                                                           | a style collection holds the definitions its record holds; of two of a name, the render resolves the last, as meico's `Header` reads a document. `insertDef` adds to the last styleDef of the name, creating one only where none is, and refuses a name the styleDef holds (`defNameTaken`); `replaceDef` replaces that definition in its place |
| `GenericMap.addStyleSwitch` and `ArticulationMap.addArticulationStyleSwitch` put a switch dated after every entry of a non-empty map first in it: `insertElement` falls through to the front where no entry is dated at or after the switch | `insertInstruction` puts it last, in date order, where it takes effect                                                                                                                                                                                                                                                                          |
| `GenericMap.addElement` and the maps' `add*` methods add an element with no `xml:id`, or with one the document has                                                                                                                          | `insertInstruction` refuses an instruction with no `xml:id` (`missingAttribute`) or with one a node of the record carries (`idTaken`): `findInstruction`, `replaceInstruction` and `removeInstruction` find an instruction by its id                                                                                                            |
| `Performance.addPart` adds a part of a number another part has, which `Performance.getPart` does not find                                                                                                                                   | `addPart` refuses it (`partNumberTaken`): a `Place` finds a part by its number                                                                                                                                                                                                                                                                  |
| `ImprecisionMap.setDetuneUnit` writes `@detuneUnit`, `Hertz` as `Hz`                                                                                                                                                                        | not modelled: a document read keeps it through its layout, and a new document carries none                                                                                                                                                                                                                                                      |
| `Mpm.addMetadata` appends a new `<metadata>` to the root, after the performances of a document that has them, and adds to one it has; `Metadata.addAuthor`, `addComment` and `addRelatedResource` append                                    | `setMetadata` replaces the whole `<metadata>`, its children in the order given; `writeMpm` writes a new one right before the first performance, as the content model `metadata? performance+` puts it, and one read in its place                                                                                                                |
| `Author` and `Comment` read the element's first child where it is a text; XOM writes a `\r` in a text as `&#x0D;`                                                                                                                           | an author's name and a comment's text are the texts before the first child element, joined over a comment, which the layout does not keep; the text writer escapes no line end, so `setMetadata` holds a text's `\r\n` and `\r` as the `\n` the parser reads back                                                                               |
| `RelatedResource` adds an empty `@uri` or `@type` to a resource read without one, and `setType` takes out the whitespace of a type                                                                                                          | a resource read is written as read, without them and with its type as stated; a new one is written with both, the empty one for null, and its type without Java's `\s` whitespace                                                                                                                                                               |
| `TempoDef.createDefaultTempoDef`, `DynamicsDef.createDefaultDynamicsDef`, `ArticulationDef.createDefaultArticulationDef` and `OrnamentDef.createDefaultOrnamentDef` fill a definition from meico's tables of named defaults                 | no counterpart: a definition says the values its record holds                                                                                                                                                                                                                                                                                   |

_Pinned:_ `tests/mpm/writingSurface.test.ts` (a document authored from literals, and a read
document changed by one value, written with what the record does not model as it was read),
`tests/mpm/record/xml.test.ts` ("writeMpm with no layout", and where a new `<metadata>` goes)
and `tests/mpm/record/author.test.ts` (the placement of an inserted instruction and switch, a
replacement's re-sort, the refusals, and the metadata `setMetadata` holds and writes).
