import { Attribute, Element } from '../../../../xml/XomTypes.js';
import { MPM_NAMESPACE } from '../../../names.js';
import { discard, type Report } from '../../../../prelude/index.js';
import { readPoolNote, type OrnamentPitchSpec, type PoolNote } from '../../../read/ornamentPool.js';
import type { OrnamentPoolNote } from '../../../record/ornament.js';

/**
 * One `<note>` of an MPM v3 `<ornament>`'s note pool: an auxiliary note the ornament may
 * play, identified by its `xml:id` and carrying at most one pitch specification
 * (`src/specs/note.xml` of the MPM spec at develop @ 1de00bb).
 *
 * WHERE IT SITS. The pool is the *vocabulary* of an ornament; `note.order` on the same
 * `<ornament>` is the *score*, naming pool ids in playing order (see `noteOrder.ts` next
 * door). Pool order itself carries no meaning — `ornament.xml:78-79`: "the order of these
 * note elements have no semantic meaning". Turning ids plus pitch specs into real MSM notes
 * is the renderer's job; this class only wraps and writes the element. Reading one is
 * `readPoolNote`'s (`src/mpm/read/ornamentPool.ts`), which the comparison reads through too.
 *
 * A class rather than a plain interface because it wraps a live XML subtree, in the
 * generate-on-demand shape of its sibling transformers (RULE C1a): {@link getXml} lazily
 * builds and caches an element for a note that was constructed in code.
 *
 * PARITY NOTE — v3-only, with no Java precedent to match. v2 ornaments never had children at
 * all, so nothing here can move a v2 byte. The reference implementation does read a pool, but
 * under the element name `ornamentNote`, which appears in no spec release and which its own
 * MEI converter never writes, so its pool is always empty. That name is ruled out here: the
 * pool child is `note`.
 */

/** The attribute each {@link OrnamentPitchSpec} kind is written as. */
const PITCH_ATTRIBUTE = {
  midi: 'midi.pitch',
  chromatic: 'interval.chromatic',
  diatonic: 'interval.diatonic',
} as const;

const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

/**
 * A new pool `<note>` element for `note`, in canonical spec form: `xml:id` first, then the one
 * pitch attribute, written even at `interval.chromatic="0"`, the value a note with no pitch
 * attribute reads as, so that the round trip is stable. Attributes follow the spec's own
 * exempla (`note.xml:60-70`).
 */
export function poolNoteElement(note: OrnamentPoolNote): Element {
  const element = new Element('note', MPM_NAMESPACE);
  element.addAttribute(new Attribute('xml:id', XML_NAMESPACE, note.id));
  element.addAttribute(
    new Attribute(PITCH_ATTRIBUTE[note.pitchSpec.kind], String(note.pitchSpec.value)),
  );
  return element;
}

/** One note of an ornament's note pool; see the module documentation above. */
export class OrnamentNote {
  /** The `xml:id`, without a `#`. Required — `note.order` addresses pool notes by it. */
  readonly id: string;
  readonly pitchSpec: OrnamentPitchSpec;
  private xml: Element | null = null;

  constructor(id: string, pitchSpec: OrnamentPitchSpec) {
    this.id = id;
    this.pitchSpec = pitchSpec;
  }

  /**
   * Parse a pool `<note>` element.
   *
   * @returns null after reporting when the note cannot be used: with no `xml:id` nothing can
   *   reference it (`note.order` is a list of ID references, so an anonymous pool note is
   *   unreachable by construction and its presence is an encoding error), and with an
   *   unreadable pitch attribute its pitch is unknown. RULE E1: report and skip, never throw.
   */
  static fromXml(xml: Element, report: Report = discard): OrnamentNote | null {
    const read = readPoolNote(xml, report);
    return read === null ? null : OrnamentNote.fromPoolNote(read);
  }

  /** The note a pool reading describes, bound to the element it was read from. */
  static fromPoolNote(read: PoolNote): OrnamentNote {
    const note = new OrnamentNote(read.id, read.pitchSpec);
    note.xml = read.element;
    return note;
  }

  /**
   * NOT a pure read: for a note built in code this GENERATES the element and caches it, so
   * the first call has a side effect — the `TemporalSpread` idiom (RULE C1a).
   * {@link toXml} deliberately does not; it returns '' while there is no element.
   */
  getXml(): Element {
    if (this.xml === null) return this.generateXML();
    return this.xml;
  }

  /**
   * Build (and cache) the element for this note ({@link poolNoteElement}). No parity is at
   * stake: this element is new in v3 and no Java reference writes it — the reference writes
   * `ornamentNote`, which no spec release defines.
   */
  generateXML(): Element {
    this.xml = poolNoteElement(this);
    return this.xml;
  }

  toXml(): string {
    if (this.xml === null) return '';
    return this.xml.toXML();
  }
}
