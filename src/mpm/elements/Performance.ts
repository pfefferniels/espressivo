import { Attribute, Element } from '../../xml/XomTypes.js';
import { AbstractXmlSubtree } from '../../xml/AbstractXmlSubtree.js';
import {
  discard,
  elementAt,
  err,
  filterMap,
  find,
  isErr,
  ok,
  type Report,
  type Result,
} from '../../prelude/index.js';
import { valueOrReport, type MpmParseError } from './parseError.js';
import {
  allChildElements,
  attribute,
  firstChildElement,
  requireAttribute,
} from '../../xml/tree.js';
import { MissingNodeError } from '../../xml/errors.js';
import type { Dated } from './Dated.js';
import { MPM_NAMESPACE } from '../names.js';
import { Global } from './Global.js';
import { Part } from './Part.js';
import { correspondingPart, partIdentity } from '../read/parts.js';
import type { RenderOptions } from '../RenderOptions.js';
import { Msm } from '../../msm/Msm.js';
import { DEFAULT_PULSES_PER_QUARTER } from '../record/view.js';
import { readElement } from '../record/xml.js';
import { perform as performRecord } from '../render/perform.js';
import { performedLayout } from '../render/msmTables.js';
import { readMsm, writeMsm } from '../../msm/record/xml.js';

/**
 * An MPM `<performance>` element: one complete interpretation of a piece.
 * Port of meico.mpm.elements.Performance
 *
 * A performance owns a {@link Global} environment (style definitions and instruction maps
 * that apply to every part) and a list of {@link Part}s (the same, per MSM part). It builds and
 * edits the element; {@link perform} renders the element as it stands, read as a record.
 */
export class Performance extends AbstractXmlSubtree {
  /**
   * The `name` attribute node, held so {@link setName} writes where {@link readFrom} read.
   *
   * Unlike `Part`'s namesake there is no defaulting path here — {@link readFrom} REFUSES a
   * `<performance>` with no `name` — so the placeholder this is initialised to is never the one
   * in the document: `readFrom` always replaces it with the declared node before the object can
   * escape the factory.
   */
  private nameAttr: Attribute;
  private pulsesPerQuarter = DEFAULT_PULSES_PER_QUARTER;
  private global: Global | null = null;
  private readonly parts: Part[] = [];

  private constructor() {
    super();
    this.nameAttr = new Attribute('name', '');
  }

  /**
   * Create a performance from scratch: `name`, optionally `pulsesPerQuarter` and `id`.
   *
   * Split from {@link fromXml} — same return type on both arms, so the overload carried no
   * information. Note what the split makes plain: `pulsesPerQuarter` and `id` were only ever
   * meaningful for THIS form, but the shared implementation signature offered them to the
   * parse arm too, where they were silently ignored.
   */
  static fromName(
    name: string,
    pulsesPerQuarter?: number,
    id?: string,
  ): Result<Performance, MpmParseError> {
    const p = new Performance();
    const performance = new Element('performance', MPM_NAMESPACE);
    performance.addAttribute(new Attribute('name', name));
    const parsed = p.readFrom(performance, discard);
    if (isErr(parsed)) return parsed;
    if (pulsesPerQuarter !== undefined) p.setPulsesPerQuarter(pulsesPerQuarter);
    if (id !== undefined) p.setId(id);
    return parsed;
  }

  /**
   * Create a performance by parsing an existing `<performance>` element.
   *
   * A `<performance>` with no `@name` is the one thing a document can get wrong here, and the
   * `Result` (see `elements/parseError.ts`) is what distinguishes "this MPM has no performances"
   * from "it has one that could not be read".
   */
  static fromXml(
    xml: Element | null,
    report: Report = discard,
  ): Result<Performance, MpmParseError> {
    if (xml === null) return err({ kind: 'noElement', what: 'Performance' });
    return new Performance().readFrom(xml, report);
  }

  /**
   * After this has run, {@link getXml} returns the very element passed in — `setXml` stores
   * it verbatim rather than copying, so the attributes cached below ({@link nameAttr},
   * {@link id}, the `pulsesPerQuarter` attribute) stay live views onto that element and
   * the setters write through to the document.
   *
   * Parsing is not read-only: a `<performance>` without `pulsesPerQuarter` gets one added
   * (defaulting to 720) and one without a `<global>` child gets an empty one appended, so
   * that every performance is renderable afterwards. `<part>` children that fail to parse
   * are skipped, and the reason `Part.fromXml` gives goes to `report`.
   */
  private readFrom(xml: Element, report: Report): Result<Performance, MpmParseError> {
    const name = attribute('name', xml);
    if (name === null || name.getValue() === '')
      return err({ kind: 'missingAttribute', what: 'Performance', attribute: 'name' });
    this.setXml(xml);
    this.nameAttr = name;
    this.id = attribute('id', this.getXml());

    let ppqAtt = attribute('pulsesPerQuarter', this.getXml());
    if (ppqAtt === null) {
      ppqAtt = new Attribute('pulsesPerQuarter', String(DEFAULT_PULSES_PER_QUARTER));
      this.getXml().addAttribute(ppqAtt);
      this.pulsesPerQuarter = DEFAULT_PULSES_PER_QUARTER;
    } else {
      this.pulsesPerQuarter = parseInt(ppqAtt.getValue());
    }

    const globalElt = firstChildElement('global', this.getXml());
    if (globalElt === null) {
      const fresh = Global.createGlobal();
      if (isErr(fresh))
        return err({ kind: 'childFailed', what: 'Performance', cause: fresh.error });
      this.global = fresh.value;
      this.getXml().appendChild(this.global.getXml());
    } else {
      // A `<global>` that will not parse leaves this null and the performance usable; see
      // {@link requireGlobalDated}.
      this.global = valueOrReport(Global.createGlobal(globalElt, report), report);
    }

    const parts = allChildElements(this.getXml(), 'part');
    for (const part of filterMap(parts, (e) => valueOrReport(Part.fromXml(e, report), report))) {
      part.setGlobal(this.global);
      this.parts.push(part);
    }
    return ok(this);
  }

  /** Not an entry point — see {@link Global.parseData} for the shape and the reason. */
  protected parseData(): never {
    throw new Error('Performance is constructed by its factory; parseData is not an entry point.');
  }

  size(): number {
    return this.parts.length;
  }
  getAllParts(): readonly Part[] {
    return this.parts;
  }

  /**
   * The first part with this number. {@link getPartByName} and {@link getPartByMidi} are the
   * other two lookups; each likewise returns the first match.
   */
  getPart(number: number): Part | null {
    return find(this.parts, (p) => p.getNumber() === number);
  }

  getPartByName(name: string): Part | null {
    return find(this.parts, (p) => p.getName() === name);
  }

  getPartByMidi(midiChannel: number, midiPort: number): Part | null {
    return find(
      this.parts,
      (p) => p.getMidiChannel() === midiChannel && p.getMidiPort() === midiPort,
    );
  }

  /** Null is accepted and refused, as `Performance.java`'s `part == null` does. */
  addPart(part: Part): boolean {
    if (this.parts.includes(part)) return false;
    const parent = part.getXml().getParent();
    if (parent === null || parent !== this.getXml()) {
      part.getXml().detach();
      this.getXml().appendChild(part.getXml());
    }
    part.setGlobal(this.getGlobal());
    return this.parts.push(part) > 0;
  }

  removePartByNumber(number: number): void {
    this.removePartsWhere((part) => part.getNumber() === number);
  }

  removePartByName(name: string): void {
    this.removePartsWhere((part) => part.getName() === name);
  }

  /**
   * Remove every part the predicate accepts, from the list and from the XML. Walked backwards
   * and spliced per match, so a removal cannot make the walk skip the next one.
   */
  private removePartsWhere(matches: (part: Part) => boolean): void {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const part = elementAt(this.parts, i, 'part');
      if (!matches(part)) continue;
      this.getXml().removeChild(part.getXml());
      this.parts.splice(i, 1);
    }
  }

  removePart(part: Part): void {
    const idx = this.parts.indexOf(part);
    if (idx !== -1) {
      this.getXml().removeChild(part.getXml());
      this.parts.splice(idx, 1);
    }
  }

  getGlobal(): Global | null {
    return this.global;
  }

  /**
   * The global environment's `dated`, which every render stage reads.
   *
   * {@link readFrom} builds a `<global>` when the document has none, but a `<global>` that will
   * not PARSE leaves {@link global} null and the performance usable — so a caller really can
   * hold a `Performance` whose `global` is null and call `perform` on it. Java NPEs on the same
   * input (`Performance.java`'s `this.global.getDated()`), so this throws too, naming which half
   * was missing.
   */
  private requireGlobalDated(): Dated {
    const global = this.global;
    if (global === null)
      throw new MissingNodeError(
        `the performance '${this.getName()}' has no readable <global> environment`,
      );
    return global.requireDated();
  }
  getName(): string {
    return this.nameAttr.getValue();
  }
  setName(name: string): void {
    this.nameAttr.setValue(name);
  }
  getPulsesPerQuarter(): number {
    return this.pulsesPerQuarter;
  }
  getPPQ(): number {
    return this.getPulsesPerQuarter();
  }
  setPulsesPerQuarter(ppq: number): void {
    this.pulsesPerQuarter = ppq;
    // Re-read from the element on every call, as Java does. `readFrom` ADDS a
    // `pulsesPerQuarter` where the document omits one, so a constructed performance always
    // carries the attribute this writes to.
    requireAttribute('pulsesPerQuarter', this.getXml()).setValue(String(ppq));
  }
  setPPQ(ppq: number): void {
    this.setPulsesPerQuarter(ppq);
  }

  /**
   * The part that performs `msmPart`: by `@number`, then by `@name`, under the one matching rule
   * the expression estimates and the comparison share (`correspondingPart` in
   * `src/mpm/read/parts.ts`). Null for a null part or when nothing matches.
   */
  getCorrespondingPart(msmPart: Element | null): Part | null {
    if (msmPart === null) return null;
    return correspondingPart(partIdentity(msmPart), this.parts, (part) => ({
      number: part.getNumber(),
      name: part.getName(),
    }));
  }

  /**
   * Render this performance into `msm`: an augmented copy of `msm`, named after the performance
   * (`perform` in `src/mpm/render/perform.ts`, over this performance's element and `msm`'s
   * document read as records, written back through `msm`'s layout). `msm` is left as it is.
   * O(the render) plus O(both documents) for the reads and the write.
   */
  perform(msm: Msm, options?: RenderOptions): Msm {
    const read = readMsm(msm.getRootElement().toXML());
    // Sound: the text is a tree's serialization, which reads.
    if (!read.ok) throw new Error(`an Msm does not read as a record: ${read.error.message}`);
    const { record, layout } = read.value;
    const performance = readElement(this.getXml(), 'performance');
    const performed = performRecord(performance, record, options);
    const clone = new Msm(writeMsm(performed, performedLayout(layout, performed)));
    const file = msm.getFile();
    if (file !== null) {
      const dot = file.lastIndexOf('.');
      // As meico's string concatenation spells it: `null` for a performance with no name.
      clone.setFile(`${dot > 0 ? file.substring(0, dot) : file}_${String(performance.name)}.msm`);
    }
    return clone;
  }
}
