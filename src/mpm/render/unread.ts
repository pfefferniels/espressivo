/**
 * What a render says about the text it cannot read (RULE E5): which instructions it leaves out,
 * and which attributes it reads as absent, in the performance and in the score.
 *
 * The readings themselves are `readable`'s and `lackedBy`'s, taken where each pass reads its map;
 * this walk repeats none of them, so it changes nothing a render produces, and a render nobody
 * listens to skips it.
 */
import { isMalformed, type Field } from '../../fields/fields.js';
import type { Report } from '../../prelude/index.js';
import type {
  MsmDatedRecord,
  MsmEntryRecord,
  MsmPartRecord,
  MsmRecord,
} from '../../msm/record/document.js';
import { entryTable, PART_TABLE } from '../../msm/record/tables.js';
import { resolutionOf } from '../../msm/record/time.js';
import { entryText } from '../../msm/record/xml.js';
import type { InstructionRecord, PerformanceRecord } from '../record/document.js';
import { schemaOf, type NodeProperties } from '../record/schema.js';
import { lackedBy, pulsesPerQuarterOf, type EnvironmentView } from '../record/view.js';
import { elementTextOf } from '../record/xml.js';

/** Report each malformed field of `node` that `table` names, in table order. O(rows). */
function reportMalformed(
  node: Readonly<Record<string, unknown>>,
  table: Readonly<Record<string, { readonly name: string }>>,
  quoted: () => string,
  report: Report,
): void {
  for (const [key, { name }] of Object.entries(table)) {
    // The pass that repeats an ornament reports this one, with the count it takes instead.
    if (name === 'repetitions') continue;
    const field = node[key];
    if (isMalformed(field))
      report(`Cannot read ${name}="${field.malformed}" in ${quoted()}. It is read as absent.`);
  }
}

/** Report why the renderer leaves `instruction` out, else each attribute it reads as absent. */
function reportInstruction(instruction: InstructionRecord, report: Report): void {
  // The renderer performs none of these, so nothing in one is missed.
  if (instruction.kind === 'unmodelled') return;
  const quoted = (): string => elementTextOf(instruction);
  const lacked = lackedBy(instruction);
  if (lacked !== null) {
    report(`No usable ${lacked} in ${quoted()}. The instruction is skipped.`);
    return;
  }
  // Sound: every record node is a tree of `NodeProperties` (`schema.ts`).
  const properties = instruction as unknown as NodeProperties;
  reportMalformed(properties, schemaOf(properties).fields, quoted, report);
  if (instruction.kind !== 'distribution') return;
  for (const { value } of instruction.measurements)
    if (isMalformed(value))
      report(
        `Cannot read a measurement's value="${value.malformed}" in ${quoted()}. It is left out.`,
      );
}

/** Report each attribute of `entry`, and of the entries in it, that is read as absent. */
function reportEntry(entry: MsmEntryRecord, report: Report): void {
  reportMalformed(entry, entryTable(entry.localName), () => entryText(entry), report);
  for (const child of entry.children) reportEntry(child, report);
}

/** {@link reportEntry} for every entry of `dated`. O(entries). */
function reportDated(dated: MsmDatedRecord | null, report: Report): void {
  for (const map of dated?.maps ?? []) for (const entry of map.entries) reportEntry(entry, report);
}

/** Report each attribute of `part`, and of the entries in it, that is read as absent. */
function reportPart(part: MsmPartRecord, report: Report): void {
  reportMalformed(part, PART_TABLE, () => `the MSM part "${part.name ?? ''}"`, report);
  reportDated(part.dated, report);
}

/** Report the `@pulsesPerQuarter` of `what` where `resolution` stands in for the one it states. */
function reportResolution(
  stated: Field<number>,
  resolution: number,
  what: string,
  report: Report,
): void {
  if (stated === null || stated === resolution) return;
  const text = isMalformed(stated) ? stated.malformed : String(stated);
  report(`Cannot use pulsesPerQuarter="${text}" of ${what}. It is read as ${String(resolution)}.`);
}

/**
 * Report to `report` every text `perform` cannot read in `performance`, in the maps of
 * `environments`, the ones it renders, and in `msm`: each instruction left out, each attribute read
 * as absent and each resolution replaced by the default.
 *
 * What a pass or a style lookup reports itself is left to it: a refused definition, an ornament's
 * repetitions and note pool. O(entries × attributes).
 */
export function reportUnread(
  performance: PerformanceRecord,
  environments: readonly EnvironmentView[],
  msm: MsmRecord,
  report: Report,
): void {
  reportResolution(
    performance.pulsesPerQuarter,
    pulsesPerQuarterOf(performance),
    `the performance "${performance.name ?? ''}"`,
    report,
  );
  for (const { maps } of environments)
    for (const map of maps.values())
      for (const instruction of map.entries) reportInstruction(instruction, report);

  reportResolution(msm.pulsesPerQuarter, resolutionOf(msm), 'the MSM', report);
  reportDated(msm.global?.dated ?? null, report);
  for (const part of msm.parts) reportPart(part, report);
}
