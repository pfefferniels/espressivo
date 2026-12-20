/**
 * Edits: what the engine does to a document, as values, and the one function that applies them.
 *
 * The planner never writes. It reads the MPM record and answers with {@link Edit}s;
 * {@link applyEdits} is the only code in `src/expression/**` that builds the edited record.
 * Three structural guarantees of the transform are properties of this pair rather than of any
 * dimension: an edit can only change the value of an attribute that already exists, so no
 * element or attribute is ever added or removed; no edit addresses `@date`; and no edit holds a
 * non-finite number, because {@link editTo} refuses to make one.
 */
import { err, ok, traverse, type Result } from '../prelude/index.js';
import { isMalformed, type Field, type NodeRef } from '../mpm/record/fields.js';
import type { MpmRecord, RecordNode } from '../mpm/record/document.js';
import { attributeField, nodesByRef, withFields } from '../mpm/record/schema.js';
import type { TemporalText } from '../mpm/read/temporalValue.js';

/** A value an edit writes: a number, or a temporal value with its suffix. */
export type EditValue = number | TemporalText;

/** One planned assignment: the existing `@attribute` of the node `node` holds `value`. */
export interface Edit {
  readonly node: NodeRef;
  /** The attribute's qualified name, as the record's tables name it. */
  readonly attribute: string;
  readonly value: EditValue;
}

/**
 * The field `node` holds for `attribute`. Precondition: the node's kind has a row for it.
 */
export function fieldOf(node: RecordNode, attribute: string): Field<unknown> {
  const field = attributeField(node, attribute);
  if (field === undefined) throw new Error(`a ${node.kind} has no attribute ${attribute}`);
  return field;
}

/** Whether `field` holds `value`: the same number, or the same temporal value and suffix. */
function holds(field: Field<unknown>, value: EditValue): boolean {
  if (typeof value === 'number') return field === value;
  if (typeof field !== 'object' || field === null || isMalformed(field)) return false;
  // Sound: a field that is an object and not malformed on a row a temporal edit addresses is the
  // temporal value its codec reads.
  const temporal = field as TemporalText;
  return temporal.value === value.value && temporal.suffix === value.suffix;
}

/**
 * The edit that makes `node@attribute` hold `value`, or null when no edit is due.
 *
 * Null in exactly three cases. The attribute is absent: nothing is ever created, because
 * materializing an absent `@transition.to` would invent a gesture the author never wrote. The
 * value is not finite: no NaN or infinity reaches a document. The attribute already holds the
 * value: a no-op run must plan no edits, which is what makes `totalWrites === 0` exact. The
 * comparison is on value, so an attribute written `"1.0"` planned as 1 is no edit, and a
 * malformed text or a name is always one.
 *
 * A temporal value carries its suffix: an MPM v3 value written `"80%"` comes back `"120%"` and a
 * suffix-less one comes back suffix-less.
 *
 * Precondition: the node's kind has a row for `attribute`.
 */
export function editTo(node: RecordNode, attribute: string, value: EditValue): Edit | null {
  if (!Number.isFinite(typeof value === 'number' ? value : value.value)) return null;
  const existing = fieldOf(node, attribute);
  if (existing === null || holds(existing, value)) return null;
  if (node.ref === null) throw new Error(`an edit addresses a ${node.kind} the record added`);
  return { node: node.ref, attribute, value };
}

/** A broken engine invariant, as the sentence that names it: a defect, never a document condition. */
export type EngineFault = string;

/** `record` with every edit's value in place, unchecked. Preconditions: {@link applyEdits}'. */
export function amend<T extends RecordNode>(record: T, edits: readonly Edit[]): T {
  return withFields(
    record,
    edits.map(({ node, attribute, value }) => ({ ref: node, attribute, field: value })),
  );
}

/**
 * `record` with every edit applied, or the fault the first broken precondition names.
 *
 * Preconditions, all checked before the record is built: every addressed node is in the record
 * and its attribute exists, none is `@date`, and no two edits address the same attribute. A
 * violation is a planner defect and is answered with the fault.
 *
 * Postcondition on success: exactly the addressed attributes hold new values.
 * Complexity: O(nodes + |edits|).
 */
export function applyEdits(
  record: MpmRecord,
  edits: readonly Edit[],
): Result<MpmRecord, EngineFault> {
  const nodes = nodesByRef(record);
  const seen = new Map<NodeRef, Set<string>>();
  const checked = traverse(edits, (edit): Result<Edit, EngineFault> => {
    const node = nodes.get(edit.node);
    if (node === undefined)
      return err(`an edit addresses node ${String(edit.node)}, which is not in the record`);
    const where = `<${node.kind}>@${edit.attribute}`;
    if (edit.attribute === DATE_ATTRIBUTE) return err(`an edit addresses ${where}`);
    const existing = attributeField(node, edit.attribute);
    if (existing === undefined || existing === null)
      return err(`an edit addresses ${where}, which does not exist`);
    const attributes = seen.get(edit.node) ?? new Set<string>();
    if (attributes.has(edit.attribute)) return err(`two edits address the same ${where}`);
    attributes.add(edit.attribute);
    seen.set(edit.node, attributes);
    return ok(edit);
  });
  if (!checked.ok) return checked;
  return ok(amend(record, checked.value));
}

/** The one attribute no edit may address: the engine never moves a symbolic date. */
const DATE_ATTRIBUTE = 'date';
