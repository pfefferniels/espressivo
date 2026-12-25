# Equivalence with Java meico

> How the port's correctness is enforced, what it covers since the MEI → MPM half of the
> converter was removed, and the places where it deliberately departs from the reference. The complete ledger — every divergence, every bug reproduced on purpose, with Java
> line citations — is [PARITY.md](../PARITY.md).
>
> Back to the [README](../README.md).

The port's correctness criterion is not "passes its tests", it is **"produces what meico
produces"** — over the part of meico espressivo ports: the same XML by value and the same MIDI
bytes. One large piece is deliberately not
ported: the converter derives no MPM from an MEI, because a performance comes from outside
([PARITY.md §9](../PARITY.md)). So the claim is now two claims, gated separately:

| stage                            | gated by                                              | against                            |
| -------------------------------- | ----------------------------------------------------- | ---------------------------------- |
| MEI ⇒ MSM                        | `cross-validation`                                    | `fixtures/reference/*.msm`         |
| MSM + MPM ⇒ augmented MSM ⇒ MIDI | `full-xml`, `performance`, `midi-byte`, `midi-export` | `fixtures/performance-reference/*` |

The second row reads its **inputs** from `fixtures/reference/` too — Java's own MSM and MPM —
so no output of this port stands between the fixture and the comparison. That is stricter than
converting first: a converter defect can no longer cancel against a renderer defect.

Both are enforced mechanically:

- **Java-generated ground truth.** `tests/integration/fixtures/` holds 16 MEI inputs and the
  reference output the Java library produces for each: MSM + MPM (32 files), augmented MSM plus
  raw and expressive MIDI (48 files), and 40 programmatically built per-map fixtures covering
  rubato, asynchrony, metrical accentuation, movement, imprecision and a combined case. These
  files are **immutable** — regenerating them is a governed act with its own provenance record.
- **Six equivalence suites** compare against them: MEI ⇒ MSM cross-validation, full XML
  equivalence of the augmented MSM, performance equivalence, per-map equivalence, MIDI
  equivalence event by event, and the MIDI export pipeline. They auto-discover every fixture, so
  a missing reference is a **failure, not a skip**. `cross-validation` and `full-xml-equivalence`
  canonicalize generated `meico_<uuid>` identifiers by first-occurrence order — which keeps
  `goto` → `marker` wiring verifiable rather than deleting it.
- **The full suite**, run as a gate (`npm run verify` = clean build, typecheck of the test
  sources, the strict and lint ratchets, the format check and the full suite) before every single
  commit.
- **Byte probes for every refactor.** Beyond the suite, each structural change was proven with a
  pipeline probe: all fixtures pushed through MSM, MPM, augmented MSM, raw MIDI and expressive
  MIDI on both the old and the new tree, hashed, and compared — plus emitted-JavaScript diffs to
  show that "style-only" changes were style-only.
- **Negative controls.** Where a claim was load-bearing, the inverse was tested too: deliberately
  mutating the new code had to _break_ the probe, so that a green result proves the probe can see
  the thing it claims to check. The `AccentuationPatternDef` control is why we know a one-character "fix" there moves fixture bytes —
  which is why that fix shipped only once the Java fork had been patched and the affected ground
  truth regenerated from it.

## Running the gate

The gate is four suites, and they run in **about 2.5 seconds**:

```sh
npm run gate
```

That is `cross-validation` (MEI ⇒ MSM), `full-xml-equivalence` (the augmented MSM),
`midi-byte-equivalence` (event by event, `tickTolerance = 0`) and `all-maps-equivalence` (the 40
programmatic per-map fixtures), covering MSM text, augmented MSM, raw MIDI and
expressive MIDI, from both MEI input and programmatic MSM+MPM input. The three XML suites compare
by value, through one comparator (`tests/support/xmlByValue.ts`) that reports the first
difference: its path, the attribute, and both values. Values are compared exactly: there is no
numeric tolerance, and a missing or an extra attribute is a difference.

Use it to iterate. It is not a substitute for `npm run verify` (clean build, typecheck of the
test sources, the strict and lint ratchets, `prettier --check` and the full suite), which stays
the gate before every commit.

There is deliberately no separate pipeline-probe script in the repo: the gate _is_ the
suite, which is why the suites auto-discover their fixtures and treat a missing reference as a
failure rather than a skip.

## What "the same" means

XML is compared by value: the same element tree (names, namespaces, child order, text) and, on
each element, the same set of attributes, each value equal as text or, where both sides read as
numbers, as the same number. Two things a byte comparison would see are not part of it, by the
repository owner's decision: a number's spelling (Java's `Double.toString` writes `720.0` and
`1.0E-4`, JavaScript's `String` writes `720` and `0.0001`), and the order of an element's
attributes. Both are artefacts of the Java implementation that no reader of an MSM or MPM can
observe, and espressivo writes neither as meico does: its numbers are written as `String` writes
them and its attributes in the order its own code adds them ([PARITY.md](../PARITY.md), "Numbers
and attribute order are written as JavaScript writes them"). MIDI is compared exactly.

Beyond that, the suites forgive two things, both genuinely incomparable: generated UUIDs,
canonicalised by first occurrence, and, in `cross-validation`, file paths. The imprecision fixtures of
`all-maps-equivalence` compare the attributes an imprecision map draws by presence alone, since
Java and this port draw from different generators.

So "produces what meico produces" means, precisely: **the same XML by value and the same MIDI,
apart from generated identifiers, file paths and random draws.**

## What this does not claim

Imprecision output is nondeterministic by design and its draws are never compared (see
[PARITY.md §4](../PARITY.md)); a short list of behaviours on malformed or unreachable input still
differs from the reference — those are enumerated in [PARITY.md §2](../PARITY.md) rather than
fixed; and the four features listed in the README as additions are outside the claim entirely,
because the Java library has no counterpart to be equivalent to:
[MPM v3 ornamentation](ornamentation.md) ([PARITY.md §6](../PARITY.md)), the
[expression transforms](expression.md) ([PARITY.md §7](../PARITY.md)), the
[comparison module](comparison.md), and the facade itself. Ornamentation is verified against the
specification and hand-computed vectors instead, in its own fixture directory — including the proof
that it moves no byte of anything above. [`Mei.layersToStaffs`](layers-to-staffs.md) is a third
case again: it exists upstream but postdates the reference fork, so ground truth for it was
constructed rather than exempted ([PARITY.md §8](../PARITY.md)). **It no longer has a suite** —
the pass is only observable through a conversion's MPM, and [PARITY.md §9](../PARITY.md)
removed that; §9.4 records the loss.

## Where this deliberately differs from Java

On valid input the reference is the specification, so its bugs are reproduced rather than corrected.
On broken input it is not: a number that is none reads as an absent attribute, and only the
instruction that cannot do without it is skipped, where meico drops the whole map or aborts
([PARITY.md §1](../PARITY.md), "A broken number costs one instruction"). The
other exception is an **obvious** bug, which is fixed provided the fix is proven not to move the
output of any reference fixture:

1. **The articulation hang is fixed.** `ArticulationData.articulateNote`'s
   `absoluteDurationChange` branch never terminates in Java (`ArticulationData.java:197`); the port
   uses the spelling Java's own `ArticulationDef.java:420-423` gives the same computation.
2. **The `movementMap` fixes are mirrored** from the maintained fork, and the reference fixtures
   were regenerated from it.
3. **`Msm.getMinimalPPQ` was repaired toward Java**, which uses integer division where the port
   had used float division.
4. **Both spellings of the two `Mpm.isInNamespace` typos are accepted** by `isMpmElementName` —
   the corrections as well as Java's `'accentuation '` and `'dynamcisGradient'`, so the
   vocabulary is a superset of the reference's.
5. **A definition with a broken number is skipped**, as in meico, instead of yielding one whose
   value is `NaN`.
6. **A movement that cannot inherit a position is skipped**, where Java throws a
   `NullPointerException` and the port used to render it at position 0.
7. **The random-number provider rejects an unusable index** — `NaN`, infinite, or absurdly large —
   instead of overflowing the stack or allocating without bound, as both Java and the port did.
8. **The default namespace is declared once, not on every element.** `Element.toXML` emitted
   `xmlns` for every namespaced element where Java emits it only where the namespace changes,
   inflating a 2185-byte MPM to 3527. The equivalence suite had a normaliser that hid it, so
   this fix also **deleted the normaliser**. A namespace declaration is not part of XML by value,
   so `tests/integration/xml-round-trip.test.ts`, which counts declarations in the serialized
   text, is the suite that goes red when the defect is reinstated.

9. **`AccentuationPatternDef.getAccentuationAt` ramps each segment to the next accentuation**,
   where a guard that can never hold (`i > size - 1`) made every segment ramp to the end of the
   whole pattern. This is the one fix that moves fixture bytes, so it shipped the way entry 2 did:
   the fork was patched first and the affected ground truth regenerated from it.

Full accounts, with Java line citations and the evidence for each, are in
[PARITY.md](../PARITY.md) — along with the differences left in place and the Java bugs reproduced
on purpose.
