# Documentation

The [README](../README.md) is the short version: install, quick start, the API table, and a
paragraph on each of the things espressivo adds to meico. These are the long versions.

| Guide                                        | What it covers                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| [`ornamentation.md`](ornamentation.md)       | The MPM v3 ornamentation model: signs become sounding notes, grace notes played back from `graces`, the provenance, the two switches |
| [`expression.md`](expression.md)             | `exaggerateMpm` / `spotlightMpm` — MPM in, MPM out; what `s` means, what is guaranteed, building a slider                            |
| [`comparison.md`](comparison.md)             | `compareMpm` / `diffMpm` / `compareMpmCorpus` / scapes — the metric, the decomposition, the cookbook, and the three limits           |
| [`reading.md`](reading.md)                   | Reading an MPM as data — the record and its views, rendering a record, the readings, charting one instruction's curve                |
| [`authoring.md`](authoring.md)               | Authoring an MPM — performances, parts, instructions and definitions added, replaced and removed as pure functions of the record     |
| [`layers-to-staffs.md`](layers-to-staffs.md) | `Mei.layersToStaffs()` — one MSM part, channel and instrument per MEI layer                                                          |
| [`equivalence.md`](equivalence.md)           | How "produces what meico produces" is enforced, and the eight deliberate departures                                                  |

Three documents live at the repository root because they are not guides:

- [`PARITY.md`](../PARITY.md) — the parity ledger. Every divergence from Java meico, every bug
  reproduced on purpose, with Java line citations. Cited by identifier from the guides above.
- [`ARCHITECTURE.md`](../ARCHITECTURE.md) — the gates, the layers, the design rules and the
  direction of the code. Its `RULE`s are cited by ID from `src/` and `tests/`, and partly
  enforced by `eslint.config.js`.
- [`AGENTS.md`](../AGENTS.md) — how to work in this repository: commands, gates, and the rules a
  change is held to.
