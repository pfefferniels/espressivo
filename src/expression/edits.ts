/**
 * Edits: what the engine does to a document, as values, and the one function that writes them.
 *
 * The planner never writes. It reads the parsed tree through an {@link AttributeReader} and
 * answers with {@link Edit}s; {@link applyEdits} is the only code in `src/expression/**` that
 * changes a tree. Three structural guarantees of the transform are properties of this pair
 * rather than of any dimension: an edit can only change the value of an attribute that already
 * exists, so no element or attribute is ever added, removed or reordered; no edit addresses
 * `@date`; and no edit holds a non-finite number, because {@link editTo} refuses to make one.
 */
import type { Element } from '../xml/XomTypes.js';
import { err, ok, traverse, type Result } from '../prelude/index.js';
import { numberToString, readAttributeValue, writeAttributeValue } from './attributes.js';

/** One planned assignment: `element`'s existing `@attribute` reads `text` once applied. */
export interface Edit {
  readonly element: Element;
  readonly attribute: string;
  readonly text: string;
}

/** The text of `@name` on `element` as a run sees it, or null when the attribute is absent. */
export type AttributeReader = (element: Element, name: string) => string | null;

/** The parsed tree, unamended. */
export const readParsed: AttributeReader = readAttributeValue;

/**
 * `@name` read through `read` with `parseFloat` semantics — the renderer's own reading for every
 * attribute that is not a style-resolvable level. NaN for both absent and non-numeric.
 */
export function readNumber(read: AttributeReader, element: Element, name: string): number {
  const raw = read(element, name);
  return raw === null ? NaN : parseFloat(raw);
}

/** `parseFloat` of an attribute that is physically present, or null when it is not. */
export function presentNumber(
  read: AttributeReader,
  element: Element,
  name: string,
): number | null {
  return read(element, name) === null ? null : readNumber(read, element, name);
}

/**
 * The document as it reads once `edits` are applied over `base`.
 *
 * Precondition: no two edits address the same attribute. Complexity: O(|edits|) to build, one
 * map lookup plus one `base` read per read.
 */
export function amend(base: AttributeReader, edits: readonly Edit[]): AttributeReader {
  if (edits.length === 0) return base;
  const amended = new Map<Element, Map<string, string>>();
  for (const { element, attribute, text } of edits) {
    const attributes = amended.get(element) ?? new Map<string, string>();
    attributes.set(attribute, text);
    amended.set(element, attributes);
  }
  return (element, name) => amended.get(element)?.get(name) ?? base(element, name);
}

/**
 * The edit that makes `element@attribute` spell `value` followed by `suffix`, or null when no
 * edit is due.
 *
 * Null in exactly three cases. The attribute is absent: nothing is ever created, because
 * materializing an absent `@transition.to` would invent a gesture the author never wrote. The
 * value is not finite: no NaN or infinity reaches a document. The spelling is unchanged: a
 * no-op run must plan no edits, which is what makes `totalWrites === 0` exact. The comparison
 * is on text, not number, so `"1.0"` planned as 1 IS an edit (to `"1"`); P1's identity
 * guarantee rests on the dimension-level `s === 1` short-circuit for that reason.
 *
 * The suffix is carried verbatim: an MPM v3 value written `"80%"` comes back `"120%"` and a
 * suffix-less one comes back suffix-less.
 */
export function editTo(
  read: AttributeReader,
  element: Element,
  attribute: string,
  value: number,
  suffix = '',
): Edit | null {
  if (!Number.isFinite(value)) return null;
  const existing = read(element, attribute);
  if (existing === null) return null;
  const text = `${numberToString(value)}${suffix}`;
  return existing === text ? null : { element, attribute, text };
}

/** A broken engine invariant, as the sentence that names it: a defect, never a document condition. */
export type EngineFault = string;

/**
 * Write every edit into the tree it addresses, or none of them.
 *
 * Preconditions, all checked before the first write: every addressed attribute exists, none is
 * `@date`, and no two edits address the same attribute. A violation is a planner defect and is
 * answered with the fault and an untouched tree.
 *
 * Postcondition on success: exactly the addressed attribute values changed. Values are set in
 * place, so the serialized attribute order is preserved. Complexity: O(|edits|).
 */
export function applyEdits(edits: readonly Edit[]): Result<number, EngineFault> {
  const seen = new Map<Element, Set<string>>();
  const checked = traverse(edits, (edit): Result<Edit, EngineFault> => {
    const where = `<${edit.element.getLocalName()}>@${edit.attribute}`;
    if (edit.attribute === DATE_ATTRIBUTE) return err(`an edit addresses ${where}`);
    if (readAttributeValue(edit.element, edit.attribute) === null)
      return err(`an edit addresses ${where}, which does not exist`);
    const attributes = seen.get(edit.element) ?? new Set<string>();
    if (attributes.has(edit.attribute)) return err(`two edits address the same ${where}`);
    attributes.add(edit.attribute);
    seen.set(edit.element, attributes);
    return ok(edit);
  });
  if (!checked.ok) return checked;
  // Each write targets an attribute the check above found, so none can fail.
  for (const { element, attribute, text } of checked.value)
    writeAttributeValue(element, attribute, text);
  return ok(checked.value.length);
}

/** The one attribute no edit may address: the engine never moves a symbolic date. */
const DATE_ATTRIBUTE = 'date';
