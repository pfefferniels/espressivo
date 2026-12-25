import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';
import { Mei } from '../../src/mei/Mei.js';
import { convertMei } from '../../src/mei/Mei2MsmConverter.js';
import { collectInto, elementAt } from '../../src/prelude/index.js';
import { writeMsm, type MsmRead } from '../../src/msm/record/xml.js';
import { Builder, type Element } from '../../src/xml/XomTypes.js';

/**
 * Converter behaviour the byte-equivalence corpus cannot see.
 *
 * Every test here was written because a negative control came back green: the code under
 * test was broken deliberately and the suite still passed. Each `describe` below names the
 * mutation it was written to catch, so a later reader can re-run the same control and watch
 * it go red.
 *
 * The corpus is blind to these three for structural reasons, not by oversight:
 * - `tests/integration/fixtures/mei/**` contains no `section` or `phrase` carrying `@label`
 *   or `@n`, so the label the MSM section/phrase maps get is never compared;
 * - `layer` is a *working* attribute — `msmCleanup` strips it, along with `tie`, before the
 *   MSM is written — so the Java reference MSMs
 *   contain no `layer` at all and a fixture can only catch it through a downstream effect.
 *   The converter's `cleanup` flag is the seam: with it off, the working attributes survive
 *   and the voice tracking becomes directly observable;
 * - exactly one fixture carries a standalone `<accid>` element, on the only note of its
 *   pitch in its measure, so the deferred-accidental list it feeds is never read back.
 *
 * The fourth blind spot has its own section further down, and is the largest of them: every
 * one of the sixteen MEI fixtures holds exactly one `mdiv`, so nothing in the corpus ever
 * crosses a movement boundary, and whether the walk's state is the movement's or the
 * conversion's is invisible to a byte-equivalence suite. See "nothing of one movement reaches
 * the next" below.
 *
 * The fifth is the plainest: no MEI fixture contains a `<choice>` element, so the whole
 * editorial-variant selector `processChoice` is never executed by the byte gate. See
 * "processChoice picks one editorial reading".
 */

/** the MEI everything below is a variation of: one staff, `sectionInner` inside `section` */
function score(sections: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
    ${sections}
  </score></mdiv></body></music>
</mei>`;
}

/** the root element of the text `writeMsm` writes for a converted MSM */
function rootOf(msm: MsmRead): Element {
  return new Builder().build(writeMsm(msm.record, msm.layout)).getRootElement();
}

/** convert `xml`, returning the single MSM's root element */
function convertToMsm(xml: string, cleanup = true): Element {
  const msms = convertMei(Mei.fromXml(xml), { cleanup }).map(({ msm }) => msm);
  expect(msms.length).toBe(1);
  return rootOf(elementAt(msms, 0, 'the converted movements'));
}

/** every descendant element of `root` with the given local name, in document order */
function descendants(root: Element, localName: string): Element[] {
  return root
    .query(`descendant::*[local-name()='${localName}']`)
    .toArray()
    .map((n) => n as unknown as Element);
}

// control: make `labelOrN` return null unconditionally
describe('Mei2MsmConverter – the label an MSM sectionMap entry carries', () => {
  it('prefers @label over @n, and falls back to @n', () => {
    const msm = convertToMsm(
      score(`
    <section n="1" label="Exposition">
      <measure n="1"><staff n="1"><layer n="1"><note pname="c" oct="4" dur="4"/></layer></staff></measure>
    </section>
    <section n="2">
      <measure n="2"><staff n="1"><layer n="1"><note pname="d" oct="4" dur="4"/></layer></staff></measure>
    </section>
    <section>
      <measure n="3"><staff n="1"><layer n="1"><note pname="e" oct="4" dur="4"/></layer></staff></measure>
    </section>`),
    );

    const sections = descendants(msm, 'section');
    expect(sections.length).toBe(3);
    // @label wins where both are present — `n="1"` must not reach the output
    expect(sections[0]?.getAttributeValue('label')).toBe('Exposition');
    // @n is the fallback, and it is written into `label`, not into `n`
    expect(sections[1]?.getAttributeValue('label')).toBe('2');
    expect(sections[1]?.getAttributeValue('n')).toBeNull();
    // neither present: no `label` attribute at all, rather than an empty one
    expect(sections[2]?.getAttributeValue('label')).toBeNull();
  });
});

// control: make `addLayerAttribute` write nothing
describe('Mei2MsmConverter – the layer an MSM note remembers it came from', () => {
  /**
   * `cleanup: false` is what makes this observable at all; with the default `true`,
   * `msmCleanup` deletes every `layer` attribute on the way out, which is why the Java
   * reference MSMs carry none and why the byte suites cannot see this.
   */
  it('stamps each note with its layer, preferring @def over @n', () => {
    const msm = convertToMsm(
      score(`
    <section>
      <measure n="1"><staff n="1">
        <layer n="1"><note xml:id="a" pname="c" oct="4" dur="4"/></layer>
        <layer n="2"><note xml:id="b" pname="e" oct="4" dur="4"/></layer>
        <layer def="upper" n="9"><note xml:id="c" pname="g" oct="4" dur="4"/></layer>
      </staff></measure>
    </section>`),
      false,
    );

    const byId = new Map(descendants(msm, 'note').map((n) => [n.getAttributeValue('xml:id'), n]));
    expect(byId.size).toBe(3);
    expect(byId.get('a')?.getAttributeValue('layer')).toBe('1');
    expect(byId.get('b')?.getAttributeValue('layer')).toBe('2');
    // `def` names a layerDef and is therefore stable across measures, so it wins over `n`
    expect(byId.get('c')?.getAttributeValue('layer')).toBe('upper');
  });

  it('leaves the attribute off music that is in no layer', () => {
    const msm = convertToMsm(
      score(`
    <section>
      <measure n="1"><staff n="1"><note xml:id="bare" pname="c" oct="4" dur="4"/></staff></measure>
    </section>`),
      false,
    );

    const notes = descendants(msm, 'note');
    expect(notes.length).toBe(1);
    expect(notes[0]?.getAttributeValue('layer')).toBeNull();
  });

  it('still deletes the attribute when cleanup is on, which is what the fixtures compare', () => {
    const inner = `
    <section>
      <measure n="1"><staff n="1"><layer n="1"><note pname="c" oct="4" dur="4"/></layer></staff></measure>
    </section>`;
    const cleaned = convertToMsm(score(inner));
    expect(descendants(cleaned, 'note')[0]?.getAttributeValue('layer')).toBeNull();
  });
});

// control: drop `this.accid.push(accid)` from processAccid
describe('Mei2MsmConverter – an <accid> element carries to later notes in the measure', () => {
  /**
   * `keys_accidentals.mei` is the one fixture with a standalone `<accid>`, and it puts it on
   * the only note of that pitch in its measure — so the whole deferred-accidental mechanism
   * (`this.accid`, drained per measure, consulted by `computePitch`) never fires, and the
   * suite passed with `processAccid` neither recording the accidental nor writing a correct
   * `pname` on it. The MEI rule has three parts and this pins all three.
   */
  /** the pitch and accidental count of each note in the single MSM `<score>`, by `xml:id` */
  function pitches(msm: Element): Map<string | null, string> {
    return new Map(
      descendants(msm, 'note').map((n) => [
        n.getAttributeValue('xml:id'),
        `${n.getAttributeValue('midi.pitch') ?? '?'}/${n.getAttributeValue('accidentals') ?? '?'}`,
      ]),
    );
  }

  it('applies to the same pitch and octave, not to another octave, and not past the barline', () => {
    const byId = pitches(
      convertToMsm(
        score(`
    <section>
      <measure n="1"><staff n="1"><layer n="1">
        <note xml:id="n1" pname="f" oct="4" dur="4"><accid xml:id="a1" accid="s"/></note>
        <note xml:id="n2" pname="f" oct="4" dur="4"/>
        <note xml:id="n3" pname="f" oct="5" dur="4"/>
      </layer></staff></measure>
      <measure n="2"><staff n="1"><layer n="1">
        <note xml:id="n4" pname="f" oct="4" dur="4"/>
      </layer></staff></measure>
    </section>`),
      ),
    );

    expect(byId.size).toBe(4);
    // the note the `accid` sits in is sharpened by it
    expect(byId.get('n1')).toBe('66/1');
    // …and so is the next note of the same pitch class *and octave* in the same measure,
    // which is the whole point of the deferred list
    expect(byId.get('n2')).toBe('66/1');
    // a different octave is a different note: f5 stays natural
    expect(byId.get('n3')).toBe('77/0');
    // and the list is cleared at the barline, so f4 in the next measure is natural again
    expect(byId.get('n4')).toBe('65/0');
  });

  /**
   * The shape that reaches `processAccid`'s *own* registration. When the `accid` sits inside
   * a note, `processAccid` copies its `@accid` onto that note and `processNote` is what
   * records it — so the standalone form, which names its pitch with `@ploc`/`@oloc` and has
   * no note to copy onto, is the only one that depends on the `pname` and `oct` attributes
   * `processAccid` writes and on it pushing the element itself.
   */
  it('does the same for a standalone accid that names its pitch with @ploc and @oloc', () => {
    const byId = pitches(
      convertToMsm(
        score(`
    <section>
      <measure n="1"><staff n="1"><layer n="1">
        <accid xml:id="a1" accid="s" ploc="f" oloc="4"/>
        <note xml:id="n1" pname="f" oct="4" dur="4"/>
        <note xml:id="n2" pname="f" oct="5" dur="4"/>
      </layer></staff></measure>
      <measure n="2"><staff n="1"><layer n="1">
        <note xml:id="n3" pname="f" oct="4" dur="4"/>
      </layer></staff></measure>
    </section>`),
      ),
    );

    expect(byId.size).toBe(3);
    expect(byId.get('n1')).toBe('66/1');
    expect(byId.get('n2')).toBe('77/0');
    expect(byId.get('n3')).toBe('65/0');
  });
});

/**
 * What belongs to a movement, what to the whole conversion, and what a cursor is worth once the
 * walk leaves the element that set it.
 *
 * Nothing in `tests/integration/fixtures/**` reaches this. All sixteen MEI fixtures hold
 * exactly one `mdiv`, so every "does this carry into the next movement?" question answers itself
 * trivially, and the byte suites cannot tell a movement's state from the conversion's.
 */

/** two movements in one document — the shape no fixture has */
function twoMovements(first: string, second: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body>
    <mdiv n="1" xml:id="mdivOne"><score>
      <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
      <section>${first}</section>
    </score></mdiv>
    <mdiv n="2" xml:id="mdivTwo"><score>
      <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
      <section>${second}</section>
    </score></mdiv>
  </body></music>
</mei>`;
}

/** convert a multi-movement document; `cleanup` defaults to *off* so working state is visible */
function convertMovements(
  xml: string,
  cleanup = false,
  ppq = 720,
): { msm: Element[]; graces: (string | null)[][] } {
  const movements = convertMei(Mei.fromXml(xml), { ppq, cleanup });
  return {
    msm: movements.map(({ msm }) => rootOf(msm)),
    graces: movements.map(({ graces }) => graces.map((group) => group.id)),
  };
}

/** one measure holding one quarter note, in one layer of staff 1 */
function measure(n: number, noteId: string, pname: string, extra = ''): string {
  return `<measure n="${n}"><staff n="1"><layer n="1">
    <note xml:id="${noteId}" pname="${pname}" oct="4" dur="4"/>
  </layer></staff>${extra}</measure>`;
}

describe('Mei2MsmConverter – nothing of one movement reaches the next', () => {
  it('gives each mdiv its own MSM, in document order', () => {
    const { msm } = convertMovements(
      twoMovements(measure(1, 'm1n1', 'c'), measure(1, 'm2n1', 'e')),
    );

    expect(msm.length).toBe(2);
    // the title is the work title plus the mdiv's `n`, so it names which movement is which
    expect(elementAt(msm, 0, 'the converted movements').getAttributeValue('title')).toBe(
      'Oracle - 1',
    );
    expect(elementAt(msm, 1, 'the converted movements').getAttributeValue('title')).toBe(
      'Oracle - 2',
    );
    // and each MSM holds only its own movement's notes
    expect(
      descendants(elementAt(msm, 0, 'the converted movements'), 'note').map((n) =>
        n.getAttributeValue('xml:id'),
      ),
    ).toEqual(['m1n1']);
    expect(
      descendants(elementAt(msm, 1, 'the converted movements'), 'note').map((n) =>
        n.getAttributeValue('xml:id'),
      ),
    ).toEqual(['m2n1']);
  });

  // control: count the endings per conversion rather than per movement
  it('restarts the ending counter, so the second movement numbers its endings from zero', () => {
    // an `ending` with `@label` and no `@n` is the one shape whose marker message is the
    // *counter* rather than the label — which is what makes the counter observable at all
    const ending = (label: string, n: number, noteId: string, pname: string) =>
      `<ending label="${label}">${measure(n, noteId, pname)}</ending>`;

    const { msm } = convertMovements(
      twoMovements(
        measure(1, 'm1n1', 'c') +
          ending('first', 2, 'm1n2', 'd') +
          ending('second', 3, 'm1n3', 'e'),
        measure(1, 'm2n1', 'f') + ending('third', 2, 'm2n2', 'g'),
      ),
    );

    const messages = (root: Element) =>
      descendants(root, 'marker').map((m) => m.getAttributeValue('message'));
    expect(messages(elementAt(msm, 0, 'the converted movements'))).toEqual(['ending0', 'ending1']);
    // not `ending2`: the counter belongs to the movement, not to the conversion
    expect(messages(elementAt(msm, 1, 'the converted movements'))).toEqual(['ending0']);
  });

  // control: collect the grace groups per conversion rather than per movement
  it('reports each grace group with the movement it is in', () => {
    const graceGroup = `<graceGrp xml:id="gg" grace="unacc">
        <note xml:id="g1" dur="16" pname="d" oct="4"/>
      </graceGrp>`;
    const { graces } = convertMovements(
      twoMovements(
        `<measure n="1"><staff n="1"><layer n="1">
           ${graceGroup}<note xml:id="m1n1" pname="c" oct="4" dur="4"/>
         </layer></staff></measure>`,
        measure(1, 'm2n1', 'e'),
      ),
    );

    expect(graces).toEqual([['gg'], []]);
  });

  // control: share one pendingElementEnds table between movements
  it('drops unresolved endids, so a span cannot be closed by the next movement', () => {
    const { msm } = convertMovements(
      twoMovements(
        measure(1, 'm1n1', 'c', '<pedal xml:id="m1ped" dir="down" endid="#m2n1"/>'),
        measure(1, 'm2n1', 'e'),
      ),
    );

    // the parked MSM entry stays in movement 1's global pedalMap…
    const pedals = descendants(elementAt(msm, 0, 'the converted movements'), 'pedal');
    expect(pedals.length).toBe(1);
    const slur = elementAt(pedals, 0, "movement 1's pedals");
    // …and never gains a `date.end`, which is what `checkEndid` would write had the parked
    // entry survived into the walk that meets `m2n1`
    expect(slur.getAttributeValue('date.end')).toBeNull();
    // nor does the span leak the other way, into the movement that holds the target
    expect(descendants(elementAt(msm, 1, 'the converted movements'), 'slur').length).toBe(0);
  });

  // control: move the `computeMinimalPPQ` raise in `convertMei` inside the per-mdiv loop
  it('keeps the tick grid across movements, raised once for the whole document', () => {
    // a 32nd note needs ppq 8; the converter is asked for 4, and the note is in movement *2*
    const { msm } = convertMovements(
      twoMovements(
        measure(1, 'm1n1', 'c'),
        `<measure n="1"><staff n="1"><layer n="1">
           <note xml:id="m2n1" pname="e" oct="4" dur="32"/>
         </layer></staff></measure>`,
      ),
      false,
      4,
    );

    // both movements are on the raised grid — `ppq` belongs to the conversion, not to a
    // movement
    for (const root of msm) expect(root.getAttributeValue('pulsesPerQuarter')).toBe('8');
  });

  // control: share one pendingGraces list between movements
  it('keeps an enclosing movement whole across an mdiv nested in it', () => {
    const { msm, graces } = convertMovements(`<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body>
    <mdiv n="1"><score>
      <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
      <section><measure n="1"><staff n="1"><layer n="1">
        <graceGrp xml:id="gg" grace="unacc"><note xml:id="g1" dur="16" pname="d" oct="4"/></graceGrp>
        <note xml:id="m1n1" pname="c" oct="4" dur="4"/>
      </layer></staff></measure></section>
      </score>
      <mdiv n="2"><score>
        <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
        <section>${measure(1, 'm2n1', 'e')}</section>
      </score></mdiv>
    </mdiv>
  </body></music>
</mei>`);

    // the enclosing movement is listed first, and the nested one does not take its grace group
    expect(msm.map((root) => root.getAttributeValue('title'))).toEqual([
      'Oracle - 1',
      'Oracle - 2',
    ]);
    expect(graces).toEqual([['gg'], []]);
  });
});

// control: give the movement context `work: null` unconditionally
describe('Mei2MsmConverter – the meiHead work a movement claims', () => {
  /**
   * The `work` a movement claims has exactly one ambient read — the `<meter>` fallback in
   * `getCurrentTimeSignature`, taken only when neither the part's nor the global
   * `timeSignatureMap` holds anything — and nothing reached it. Dropping the work from the
   * movement context entirely left `tests/integration` and `tests/mei` passing, including
   * the fallback-tempo test above, which reads the same lookup's result inside
   * `makeMovement` and never goes through the context at all.
   *
   * A `@tstamp` is the shortest path to it: `tstampToTicks` scales the beat by
   * `4 * ppq / denominator`, so the work's `unit` moves a control event's date.
   */
  it('supplies the time signature when neither the part nor the score states one', () => {
    /** the MSM date of the one `<pedal>` entry, for a document whose work carries `meter` */
    const pedalDate = (meter: string): string | null => {
      const msms = convertMei(
        Mei.fromXml(`<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc>
    <workList><work xml:id="w1"><title>One</title>${meter}</work></workList>
  </meiHead>
  <music><body><mdiv n="1"><score>
    <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
    <section>
      <measure n="1">
        <staff n="1"><layer n="1"><note xml:id="n1" pname="c" oct="4" dur="1"/></layer></staff>
        <pedal xml:id="p1" tstamp="3" dir="down"/>
      </measure>
    </section>
  </score></mdiv></body></music>
</mei>`),
        { cleanup: false },
      ).map(({ msm }) => msm);
      const msm = rootOf(elementAt(msms, 0, 'the converted movements'));
      const pedals = descendants(msm, 'pedal');
      expect(pedals.length).toBe(1);
      return elementAt(pedals, 0, 'the pedal entries').getAttributeValue('date');
    };

    // beat 3 of a half-note beat: (3 - 1) * 4 * 720 / 2
    expect(pedalDate('<meter count="3" unit="2"/>')).toBe('2880');
    // …and 4/4 is the default the same document falls back to with no work meter at all
    expect(pedalDate('')).toBe('1440');
  });
});

// control: delete `this.currentLayer = parentLayer` from processLayer
describe('Mei2MsmConverter – a cursor stops applying when the walk leaves its element', () => {
  /**
   * The four other cursor restores are pinned by the byte corpus — deleting any of
   * `processStaffDef`'s or `processStaff`'s `this.currentPart = parentPart`,
   * `processMeasure`'s `this.currentMeasure = null` or `processChord`'s
   * `this.currentChord = f` reds `tests/integration/cross-validation.test.ts`. The layer
   * cursor is the exception: it survives only into `msmCleanup`'s working attributes, so
   * with `cleanup` on nothing downstream can see it, and the whole suite passed with the
   * restore deleted.
   */
  it('stops stamping a layer once the layer is closed', () => {
    const msm = convertToMsm(
      score(`
    <section>
      <measure n="1"><staff n="1"><layer n="1"><note xml:id="inLayer" pname="c" oct="4" dur="4"/></layer></staff></measure>
      <measure n="2"><staff n="1"><note xml:id="afterLayer" pname="d" oct="4" dur="4"/></staff></measure>
    </section>`),
      false,
    );

    const byId = new Map(descendants(msm, 'note').map((n) => [n.getAttributeValue('xml:id'), n]));
    expect(byId.size).toBe(2);
    expect(byId.get('inLayer')?.getAttributeValue('layer')).toBe('1');
    // the previous measure's layer must not still be in force here
    expect(byId.get('afterLayer')?.getAttributeValue('layer')).toBeNull();
  });

  /**
   * The other end of the same cursor, and the second control that came back green: making
   * `processStaffDef` walk its own children under the enclosing context — i.e. never opening
   * the part it just created — changed nothing anywhere else.
   *
   * It is unobserved because a `staffDef` in this corpus never contains anything the walk
   * descends into. `layerDef` is the shape that makes the difference visible: `processLayerDef`
   * writes its defaults into the part's `miscMap` when a part is open and into the *global*
   * one when none is, so the two contexts send the same three elements to two different
   * places.
   */
  it('opens the part for a staffDef’s own children, not just for the staff that uses it', () => {
    // `cleanup: false` again: `msmCleanup` prunes the miscMaps this is about
    const msm = convertToMsm(
      `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef><staffGrp>
      <staffDef n="1" lines="5"><layerDef n="1" dur.default="8" octave.default="3"/></staffDef>
    </staffGrp></scoreDef>
    <section>
      <measure n="1"><staff n="1"><layer n="1"><note pname="c" oct="4" dur="4"/></layer></staff></measure>
    </section>
  </score></mdiv></body></music>
</mei>`,
      false,
    );

    /** the local names of everything the given container's `miscMap` holds */
    const miscMapContents = (container: Element): string[] =>
      elementAt(descendants(container, 'miscMap'), 0, 'the miscMaps')
        .query('descendant::*')
        .toArray()
        .map((n) => (n as unknown as Element).getLocalName());

    const parts = descendants(msm, 'part');
    expect(parts.length).toBe(1);
    const inPart = miscMapContents(elementAt(parts, 0, 'the MSM parts'));
    // all three of `processLayerDef`'s outputs belong to the part the staffDef opened
    expect(inPart).toContain('layerDef');
    expect(inPart).toContain('dur.default');
    expect(inPart).toContain('oct.default');

    // …and none of them to the global section, which is where `processLayerDef` sends them
    // when no part is open — the observable difference between the two contexts
    const globals = descendants(msm, 'global');
    expect(miscMapContents(elementAt(globals, 0, 'the MSM global sections'))).not.toContain(
      'layerDef',
    );
  });
});

/**
 * The fifth blind spot, and the plainest: no MEI fixture in the corpus contains a `<choice>`
 * element at all, so `processChoice` — the whole editorial-variant selector — is never
 * executed by the byte gate. The control that found it changed the fallback arm from
 * "convert the first child" to "convert the second" and left the suite green.
 *
 * The method has three behaviours worth pinning and they are independent of each other: the
 * preference order over the nine editorial names, the recursion into a nested `choice`, and
 * the any-name fallback for a `choice` holding none of the nine.
 */
describe('Mei2MsmConverter – processChoice picks one editorial reading', () => {
  /** the `xml:id`s of the MSM notes, which is which MEI branch survived selection */
  const noteIds = (msm: Element): (string | null)[] =>
    descendants(msm, 'note').map((n) => n.getAttributeValue('xml:id'));

  /** a one-measure score whose single layer holds `content` */
  const inLayer = (content: string): string =>
    score(
      `<section><measure n="1"><staff n="1"><layer n="1">${content}</layer></staff></measure></section>`,
    );

  it('takes the first child in preference order, not in document order', () => {
    // `sic` comes first in the document and last but one in `prefOrder`; `corr` is first.
    const msm = convertToMsm(
      inLayer(`<choice>
        <sic><note xml:id="SIC" pname="c" oct="4" dur="4"/></sic>
        <corr><note xml:id="CORR" pname="d" oct="4" dur="4"/></corr>
      </choice>`),
    );
    expect(noteIds(msm)).toEqual(['CORR']);
  });

  it('recurses when the preferred child is itself a choice', () => {
    const msm = convertToMsm(
      inLayer(`<choice>
        <choice><corr><note xml:id="INNER" pname="e" oct="4" dur="4"/></corr></choice>
      </choice>`),
    );
    expect(noteIds(msm)).toEqual(['INNER']);
  });

  it('falls back to the first child of any name, and converts only that one', () => {
    // Neither `add` nor `supplied` is in the preference list, so the fallback decides — and
    // it takes exactly one child. This is the case the green control mutated.
    const msm = convertToMsm(
      inLayer(`<choice>
        <add><note xml:id="FIRST" pname="e" oct="4" dur="4"/></add>
        <supplied><note xml:id="SECOND" pname="f" oct="4" dur="4"/></supplied>
      </choice>`),
    );
    expect(noteIds(msm)).toEqual(['FIRST']);
  });

  it('converts nothing for an empty choice, and does not disturb what follows it', () => {
    const msm = convertToMsm(inLayer(`<choice/><note xml:id="AFTER" pname="g" oct="4" dur="4"/>`));
    expect(noteIds(msm)).toEqual(['AFTER']);
  });
});

describe('Mei2MsmConverter – an expansion plays a repeated section twice', () => {
  it('converts `#A #B #A` as A, B, A', () => {
    const msm = convertToMsm(`<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef meter.count="1" meter.unit="4"><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
    <section>
      <expansion plist="#A #B #A"/>
      <section xml:id="A"><measure n="1"><staff n="1"><layer n="1"><note xml:id="a" pname="c" oct="4" dur="4"/></layer></staff></measure></section>
      <section xml:id="B"><measure n="2"><staff n="1"><layer n="1"><note xml:id="b" pname="d" oct="4" dur="4"/></layer></staff></measure></section>
    </section>
  </score></mdiv></body></music>
</mei>`);

    const notes = descendants(msm, 'note');
    expect(notes.map((n) => n.getAttributeValue('pitchname'))).toEqual(['c', 'd', 'c']);
    expect(notes.map((n) => n.getAttributeValue('date'))).toEqual(['0', '720', '1440']);
    // the repeat's note carries the copy's id, so every MSM note stays addressable
    expect(notes[2]?.getAttributeValue('xml:id')).toMatch(/^meico_expansion_of_a_/);
  });
});

describe('Mei2MsmConverter – the MEI it converts is left as it was', () => {
  /** every MEI file under `tests/`, the documents the byte gate converts */
  const fixtures = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return fixtures(path);
      return entry.name.endsWith('.mei') ? [path] : [];
    });
  const testsDir = join(dirname(fileURLToPath(import.meta.url)), '..');

  /**
   * Everything the conversion writes onto MEI elements, in one score: `copyof` and `rend`
   * (preprocessing), a repeated `expansion` entry, an mdiv without an id, a staffDef without
   * `n`, a note without `oct`, a chord with articulations, an `accid`, a `dot`, a `tie`, a
   * pedal placed by `startid`, and a `restore`d `del`.
   */
  const everyWrite = `<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle <rend>bold</rend></title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef meter.count="4" meter.unit="4" octave.default="4"><staffGrp><staffDef lines="5"/></staffGrp></scoreDef>
    <section>
      <expansion plist="#A #A"/>
      <section xml:id="A"><measure n="1"><staff n="-0"><layer n="1">
        <note xml:id="n1" pname="c" dur="4"><accid accid="s"/></note>
        <note xml:id="n2" pname="c" dur="4"><dot/></note>
        <chord xml:id="ch" dur="8"><note pname="e" oct="4"/><note pname="g" oct="4"/><artic artic="stacc"/></chord>
        <note copyof="#n1"/>
        <restore><del><note pname="a" oct="4" dur="8"/></del></restore>
      </layer></staff>
      <tie startid="#n1" endid="#n2"/>
      <pedal startid="#n2" dir="down"/>
      <dir><rend>dolce</rend></dir>
      </measure></section>
    </section>
  </score></mdiv></body></music>
</mei>`;

  const sources = [
    ...fixtures(testsDir).map((path) => ({
      name: relative(testsDir, path),
      xml: readFileSync(path, 'utf-8'),
    })),
    { name: 'every write', xml: everyWrite },
  ];

  for (const { name, xml } of sources)
    for (const cleanup of [true, false])
      it(`${name}, cleanup ${String(cleanup)}`, () => {
        const mei = Mei.fromXml(xml);
        const before = mei.toXML();

        const msms = convertMei(mei, { cleanup }).map(({ msm }) => msm);

        expect(msms.length).toBeGreaterThan(0);
        expect(mei.toXML()).toBe(before);
      });
});

describe('Mei2MsmConverter – a note without @oct takes the octave.default in force', () => {
  const pitches = (scoreDef: string, staffDef: string, layer: string): (string | null)[] =>
    descendants(
      convertToMsm(`<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef ${scoreDef}><staffGrp><staffDef n="1" lines="5" ${staffDef}/></staffGrp></scoreDef>
    <section><measure n="1"><staff n="1"><layer n="1">${layer}</layer></staff></measure></section>
  </score></mdiv></body></music>
</mei>`),
      'note',
    ).map((n) => n.getAttributeValue('midi.pitch'));

  const twoCs = '<note pname="c" dur="4"/><note pname="c" dur="4"/>';

  it("reads the score's default", () => {
    expect(pitches('octave.default="3"', '', twoCs)).toEqual(['48', '48']);
  });

  it("prefers the part's default over the score's", () => {
    expect(pitches('octave.default="3"', 'octave.default="5"', twoCs)).toEqual(['72', '72']);
  });
});

describe('Mei2MsmConverter – the part clocks', () => {
  it("dates a part's opening signatures at 0", () => {
    const msm = convertToMsm(
      score(`<section><measure n="1"><staff n="1"><layer n="1">
        <note pname="c" oct="4" dur="4"/></layer></staff></measure></section>`).replace(
        '<staffDef n="1" lines="5"/>',
        '<staffDef n="1" lines="5" meter.count="3" meter.unit="4" key.sig="1s"/>',
      ),
    );
    const part = elementAt(descendants(msm, 'part'), 0, 'the MSM parts');
    const dates = (name: string) =>
      descendants(part, name).map((e) => parseFloat(e.getAttributeValue('date') ?? 'NaN'));
    expect(dates('timeSignature')).toEqual([0]);
    expect(dates('keySignature')).toEqual([0]);
  });

  it('starts every layer where its staff starts, and what follows after the longest', () => {
    const msm = convertToMsm(
      score(`<section>
      <measure n="1" metcon="false"><staff n="1">
        <layer n="1"><note xml:id="a" pname="c" oct="4" dur="4"/></layer>
        <layer n="2"><note xml:id="b" pname="e" oct="4" dur="4"/><note xml:id="c" pname="f" oct="4" dur="4"/></layer>
        <layer n="3"><note xml:id="d" pname="g" oct="4" dur="4"/></layer>
      </staff></measure>
      <measure n="2" metcon="false"><staff n="1"><layer n="1"><note xml:id="e" pname="c" oct="5" dur="4"/></layer></staff></measure>
    </section>`),
    );
    const dates = new Map(
      descendants(msm, 'note').map((n) => [
        n.getAttributeValue('xml:id'),
        n.getAttributeValue('date'),
      ]),
    );
    expect(Object.fromEntries(dates)).toEqual({ a: '0', b: '0', c: '720', d: '0', e: '1440' });
  });
});

describe('Mei2MsmConverter – where a control event span ends', () => {
  /** the `[date, date.end]` of each MSM pedal, for pedals placed in measure 1 of three */
  const pedalSpans = (pedals: string): [string | null, string | null][] =>
    descendants(
      convertToMsm(
        score(`<section>
      <measure n="1"><staff n="1"><layer n="1"><note xml:id="n1" pname="c" oct="4" dur="1"/></layer></staff>${pedals}</measure>
      <measure n="2"><staff n="1"><layer n="1"><note xml:id="n2" pname="d" oct="4" dur="1"/></layer></staff></measure>
      <measure n="3"><staff n="1"><layer n="1"><note xml:id="n3" pname="e" oct="4" dur="1"/></layer></staff></measure>
    </section>`).replace('<scoreDef>', '<scoreDef meter.count="4" meter.unit="4">'),
      ),
      'pedal',
    ).map((p) => [p.getAttributeValue('date'), p.getAttributeValue('date.end')]);

  it('at a beat of the same measure', () => {
    expect(pedalSpans('<pedal tstamp="2" tstamp2="0m+4" dir="down"/>')).toEqual([['720', '2160']]);
  });

  it('at a beat of a later measure, counted down measure by measure', () => {
    expect(pedalSpans('<pedal tstamp="1" tstamp2="2m+3" dir="down"/>')).toEqual([['0', '7200']]);
  });

  it('after the element its endid names, for every span waiting for it', () => {
    expect(
      pedalSpans(
        '<pedal tstamp="1" endid="#n2" dir="down"/><pedal tstamp="2" endid="#n2" dir="up"/>',
      ),
    ).toEqual([
      ['0', '5760'],
      ['720', '5760'],
    ]);
  });

  it('nowhere, when it names neither', () => {
    expect(pedalSpans('<pedal tstamp="1" dir="down"/>')).toEqual([['0', null]]);
  });
});

describe('convertMei – what it skips goes to the report, not the console', () => {
  const withPedal = (pedal: string): Mei =>
    Mei.fromXml(`<?xml version="1.0" encoding="UTF-8"?>
<mei xmlns="http://www.music-encoding.org/ns/mei">
  <meiHead><fileDesc><titleStmt><title>Oracle</title></titleStmt><pubStmt/></fileDesc></meiHead>
  <music><body><mdiv><score>
    <scoreDef><staffGrp><staffDef n="1" lines="5"/></staffGrp></scoreDef>
    <section><measure n="1">
      <staff n="1"><layer n="1"><note xml:id="n1" pname="c" oct="4" dur="4"/></layer></staff>
      ${pedal}
    </measure></section>
  </score></mdiv></body></music>
</mei>`);

  it('reports a pedal without @dir, and converts the rest', () => {
    const reports: string[] = [];
    const movements = convertMei(withPedal('<pedal startid="#n1"/>'), {}, collectInto(reports));

    expect(reports).toEqual([expect.stringMatching(/Missing attribute 'dir'/)]);
    expect(movements).toHaveLength(1);
  });

  it('reports nothing for a pedal it can read', () => {
    const reports: string[] = [];
    convertMei(withPedal('<pedal startid="#n1" dir="down"/>'), {}, collectInto(reports));

    expect(reports).toEqual([]);
  });
});

/** One staff's `staffDef`, then `sections`, in a 4/4 score whose `scoreDef` carries `scoreDef`. */
function fourFour(staffDef: string, sections: string, scoreDef = ''): string {
  return score(sections).replace(
    '<scoreDef><staffGrp><staffDef n="1" lines="5"/>',
    `<scoreDef meter.count="4" meter.unit="4" ${scoreDef}><staffGrp>${staffDef}`,
  );
}

/** A measure `n` of one staff, whose only layer holds `layer`. */
const oneLayer = (n: number, layer: string): string =>
  `<measure n="${n}"><staff n="1"><layer n="1">${layer}</layer></staff></measure>`;

/** The `midi.pitch` of every note of the only movement of `xml`, in document order. */
const pitchesOf = (xml: string): (string | null)[] =>
  descendants(convertToMsm(xml), 'note').map((n) => n.getAttributeValue('midi.pitch'));

describe('Mei2MsmConverter – how long a transposition holds', () => {
  const C = '<note pname="c" oct="4" dur="1"/>';
  const HORN = '<staffDef n="1" lines="5" trans.semi="-7"/>';

  it.each([
    ['a staffDef that states another clef', '<staffDef n="1" clef.shape="F" clef.line="4"/>'],
    ['a scoreDef that states another key', '<scoreDef key.sig="1s"/>'],
  ])('past %s', (_, change) => {
    const xml = fourFour(HORN, `<section>${oneLayer(1, C)}${change}${oneLayer(2, C)}</section>`);
    expect(pitchesOf(xml)).toEqual(['53', '53']);
  });

  it('until another is stated, 0 included', () => {
    const next = (semi: string): string => `<staffDef n="1" trans.semi="${semi}"/>`;
    const xml = fourFour(
      HORN,
      `<section>${oneLayer(1, C)}${next('-2')}${oneLayer(2, C)}${next('0')}${oneLayer(3, C)}</section>`,
    );
    expect(pitchesOf(xml)).toEqual(['53', '58', '60']);
  });

  it("the score's too, past a scoreDef that states none", () => {
    const xml = fourFour(
      '<staffDef n="1" lines="5"/>',
      `<section>${oneLayer(1, C)}<scoreDef meter.count="4"/>${oneLayer(2, C)}</section>`,
      'trans.semi="-3"',
    );
    expect(pitchesOf(xml)).toEqual(['57', '57']);
  });

  it('reports one that is no number, and keeps the one in force', () => {
    const xml = fourFour(
      HORN,
      `<section><staffDef n="1" trans.semi="two"/>${oneLayer(1, C)}</section>`,
    );
    expect(pitchesOf(xml)).toEqual(['53']);
    const reports: string[] = [];
    convertMei(Mei.fromXml(xml), {}, collectInto(reports));
    expect(reports).toEqual([expect.stringContaining('trans.semi="two"')]);
  });
});

describe('Mei2MsmConverter – an octave line', () => {
  const EIGHT_UP = '<octave tstamp="1" tstamp2="0m+4" staff="1" dis="8" dis.place="above"/>';
  /** The pitch of a whole note c4 under an octave line, with `attributes`. */
  const underLine = (attributes: string, staffDef = '<staffDef n="1" lines="5"/>') =>
    pitchesOf(
      fourFour(
        staffDef,
        `<section>${oneLayer(1, `<note pname="c" oct="4" dur="1" ${attributes}/>`).replace('</measure>', `${EIGHT_UP}</measure>`)}</section>`,
      ),
    );

  it('moves a note whose sounding octave is not stated', () => {
    expect(underLine('')).toEqual(['72']);
  });

  it('is already in a stated @oct.ges', () => {
    expect(underLine('oct.ges="5"')).toEqual(['72']);
    expect(underLine('oct.ges="5" pname.ges="c"')).toEqual(['72']);
  });

  it("leaves the instrument's transposition to a note that states @oct.ges alone", () => {
    const horn = '<staffDef n="1" lines="5" trans.semi="-7"/>';
    expect(underLine('', horn)).toEqual(['65']);
    expect(underLine('oct.ges="5"', horn)).toEqual(['65']);
    expect(underLine('oct.ges="4" pname.ges="f"', horn)).toEqual(['65']);
  });
});

describe('Mei2MsmConverter – the staff an octave line without @staff is for', () => {
  /** The pitches of the two staves, each a c4 in quarters `r1 r2` (staff 1) and `l1 l2` (staff 2). */
  const twoStaves = (octave: string): (string | null)[] => {
    const quarters = (id: string): string =>
      [1, 2].map((n) => `<note xml:id="${id}${n}" pname="c" oct="4" dur="4"/>`).join('');
    const staff = (n: number, id: string): string =>
      `<staff n="${n}"><layer n="1">${quarters(id)}</layer></staff>`;
    return pitchesOf(
      fourFour(
        '<staffDef n="1" lines="5"/><staffDef n="2" lines="5"/>',
        `<section><measure n="1">${staff(1, 'r')}${staff(2, 'l')}${octave}</measure></section>`,
      ),
    );
  };
  const line = (where: string): string => `<octave dis="8" dis.place="above" ${where}/>`;

  it.each([
    ['its start note stands in', 'startid="#l2" endid="#l2"', ['60', '60', '60', '72']],
    [
      'its start note stands in, dated by a @tstamp',
      'startid="#l1" tstamp="1" tstamp2="2.5"',
      ['60', '60', '72', '72'],
    ],
    ['the first note of its @plist stands in', 'plist="#l1 #l2"', ['60', '60', '72', '72']],
  ])('is the one %s', (_, where, pitches) => {
    expect(twoStaves(line(where))).toEqual(pitches);
  });

  it('is every staff where it names no start, and where it says %all', () => {
    expect(twoStaves(line('tstamp="2"'))).toEqual(['60', '72', '60', '72']);
    expect(twoStaves(line('tstamp="2" staff="%all" startid="#l2"'))).toEqual([
      '60',
      '72',
      '60',
      '72',
    ]);
  });

  it('is the staff it names, whatever staff it starts in', () => {
    expect(twoStaves(line('startid="#r2" endid="#l2" staff="2"'))).toEqual([
      '60',
      '60',
      '60',
      '72',
    ]);
  });
});

describe('Mei2MsmConverter – the key signature of a scoreDef or staffDef', () => {
  const F = '<note pname="f" oct="4" dur="1"/>';
  const keyed = (scoreDef: string, staffDef = ''): (string | null)[] =>
    pitchesOf(
      fourFour(
        `<staffDef n="1" lines="5" ${staffDef}/>`,
        `<section>${oneLayer(1, F)}</section>`,
        scoreDef,
      ),
    );

  it('is its @keysig (MEI 5) or its @key.sig (MEI 3 and 4)', () => {
    expect(keyed('')).toEqual(['65']);
    expect(keyed('keysig="1s"')).toEqual(['66']);
    expect(keyed('key.sig="1s"')).toEqual(['66']);
    expect(keyed('', 'keysig="1s"')).toEqual(['66']);
  });

  it('is its @keysig where it states both', () => {
    expect(keyed('keysig="0" key.sig="1s"')).toEqual(['65']);
  });
});

describe('Mei2MsmConverter – the instrument an instrDef names', () => {
  const NOTE = `<section>${oneLayer(1, '<note pname="c" oct="4" dur="1"/>')}</section>`;
  const staffDef = (content: string): string => `<staffDef n="1" lines="5">${content}</staffDef>`;
  /** The `[date, value]` of the program changes of a one-staff score, and what is reported. */
  const programs = (staves: string) => {
    const reports: string[] = [];
    const [movement] = convertMei(Mei.fromXml(fourFour(staves, NOTE)), {}, collectInto(reports));
    if (movement === undefined) throw new Error('no movement');
    const changes = descendants(rootOf(movement.msm), 'programChange').map((change) => [
      change.getAttributeValue('date'),
      change.getAttributeValue('value'),
    ]);
    return { changes, reports };
  };

  it.each([
    ['midi.instrnum="0"', '0'],
    ['midi.instrnum="127"', '127'],
    ['midi.instrnum="1o"', '0'],
    ['midi.instrnum="128o"', '127'],
    ['midi.instrname="Church_Organ"', '19'],
    ['midi.instrnum="40" midi.instrname="Church_Organ"', '40'],
  ])('plays <instrDef %s/> as program %s from the start', (attributes, program) => {
    expect(programs(staffDef(`<instrDef ${attributes}/>`))).toEqual({
      changes: [['0', program]],
      reports: [],
    });
  });

  it('writes none where no instrDef states one', () => {
    expect(programs(staffDef(''))).toEqual({ changes: [], reports: [] });
    expect(programs(staffDef('<instrDef midi.volume="50"/>'))).toEqual({
      changes: [],
      reports: [],
    });
  });

  it.each(['128', '-1', '0o', '129o', '3.5', 'flute', ''])(
    'reports midi.instrnum="%s" and falls back on the name, if there is one',
    (number) => {
      const report = [expect.stringContaining(`midi.instrnum="${number}"`)];
      expect(programs(staffDef(`<instrDef midi.instrnum="${number}"/>`))).toEqual({
        changes: [],
        reports: report,
      });
      expect(
        programs(staffDef(`<instrDef midi.instrnum="${number}" midi.instrname="Flute"/>`)),
      ).toEqual({ changes: [['0', '73']], reports: report });
    },
  );

  it("takes the nearest staffGrp's where the staffDef has none", () => {
    const grouped = (inner: string): string =>
      `<staffGrp><instrDef midi.instrnum="1"/><staffGrp><instrDef midi.instrnum="2"/>${inner}</staffGrp></staffGrp>`;
    expect(programs(grouped(staffDef(''))).changes).toEqual([['0', '2']]);
    expect(programs(grouped(staffDef('<instrDef midi.instrnum="3"/>'))).changes).toEqual([
      ['0', '3'],
    ]);
  });
});

describe('Mei2MsmConverter – the staff a tuplet span without @staff is for', () => {
  /** The `[id, date]` of the notes of two staves, and what is reported. */
  const played = (
    span: string,
    first: string,
    second = '<note xml:id="l1" pname="c" oct="4" dur="4"/><note xml:id="l2" pname="c" oct="4" dur="4"/>',
  ) => {
    const reports: string[] = [];
    const staff = (n: number, layer: string): string =>
      `<staff n="${n}"><layer n="1">${layer}</layer></staff>`;
    const [movement] = convertMei(
      Mei.fromXml(
        fourFour(
          '<staffDef n="1" lines="5"/><staffDef n="2" lines="5"/>',
          `<section><measure n="1">${staff(1, first)}${staff(2, second)}${span}</measure></section>`,
        ),
      ),
      {},
      collectInto(reports),
    );
    if (movement === undefined) throw new Error('no movement');
    const dates = descendants(rootOf(movement.msm), 'note').map((n) => [
      n.getAttributeValue('xml:id'),
      n.getAttributeValue('date'),
    ]);
    return { dates: Object.fromEntries(dates) as Record<string, string>, reports };
  };
  const quarter = (id: string): string => `<note xml:id="${id}" pname="c" oct="4" dur="4"/>`;
  const triplet = (where: string): string => `<tupletSpan num="3" numbase="2" ${where}/>`;
  const FOUR = [1, 2, 3, 4].map((n) => quarter(`r${n}`)).join('');

  it.each([
    ['startid="#r1" endid="#r3"'],
    ['startid="#r1" endid="#r3" tstamp="1"'],
    ['plist="#r1 #r2 #r3" endid="#r3"'],
    ['startid="#r1" endid="#r3" staff="1"'],
  ])('is the one its start stands in: %s', (where) => {
    expect(played(triplet(where), FOUR)).toEqual({
      dates: { r1: '0', r2: '480', r3: '960', r4: '1440', l1: '0', l2: '720' },
      reports: [],
    });
  });

  it('is found through a rest it starts at', () => {
    const music = `${quarter('r0')}<rest xml:id="rest" dur="4"/>${quarter('r2')}${quarter('r3')}${quarter('r4')}`;
    expect(played(triplet('startid="#rest" endid="#r3"'), music).dates).toEqual({
      r0: '0',
      r2: '1200',
      r3: '1680',
      r4: '2160',
      l1: '0',
      l2: '720',
    });
  });

  it('is each staff with %all', () => {
    const { dates } = played(triplet('staff="%all" tstamp="1" tstamp2="0m+3"'), FOUR);
    expect([dates.r2, dates.l2]).toEqual(['480', '480']);
  });

  it.each(['tstamp="1" tstamp2="0m+3"', 'startid="#nowhere" endid="#r3"'])(
    'is none, and reported, where it names no start: %s',
    (where) => {
      expect(played(triplet(where), FOUR)).toEqual({
        dates: { r1: '0', r2: '720', r3: '1440', r4: '2160', l1: '0', l2: '720' },
        reports: [expect.stringContaining('Cannot tell which staff')],
      });
    },
  );

  it('converts an octave line between the staves whose length is a @dur', () => {
    const line = '<octave tstamp="1" dur="4" dis="8" dis.place="above"/>';
    expect(played(line, FOUR).reports).toEqual([]);
  });
});

describe('Mei2MsmConverter – the bars mRpt2 and multiRpt repeat', () => {
  const BAR = 4 * 720;
  const whole = (pname: string): string => `<note pname="${pname}" oct="4" dur="1"/>`;
  /** The `[pitch, date]` of each note of the measures holding `layers`, and what is reported. */
  const played = (...layers: string[]) => {
    const reports: string[] = [];
    const measures = layers.map((layer, i) =>
      layer.startsWith('<scoreDef') ? layer : oneLayer(i, layer),
    );
    const [movement] = convertMei(
      Mei.fromXml(
        fourFour('<staffDef n="1" lines="5"/>', `<section>${measures.join('')}</section>`),
      ),
      {},
      collectInto(reports),
    );
    if (movement === undefined) throw new Error('no movement');
    const notes = descendants(rootOf(movement.msm), 'note').map((n) => [
      Number(n.getAttributeValue('midi.pitch')),
      Number(n.getAttributeValue('date')),
    ]);
    return { notes, reports };
  };
  const [C, D, E, F] = [60, 62, 64, 65];

  it('mRpt2: the two before it, in one measure', () => {
    expect(played(whole('c'), whole('d'), whole('e'), '<mRpt2/>', whole('f'))).toEqual({
      notes: [
        [C, 0],
        [D, BAR],
        [E, 2 * BAR],
        [D, 3 * BAR],
        [E, 4 * BAR],
        [F, 5 * BAR],
      ],
      reports: [],
    });
  });

  it('mRpt2 twice over: the same two bars again', () => {
    const { notes } = played(whole('c'), whole('d'), whole('e'), '<mRpt2/>', '<mRpt2/>');
    expect(notes.map(([pitch]) => pitch)).toEqual([C, D, E, D, E, D, E]);
    expect(notes.map(([, date]) => date)).toEqual([0, 1, 2, 3, 4, 5, 6].map((bar) => bar * BAR));
  });

  it('each as long as its meter makes it', () => {
    const threeFour = '<scoreDef meter.count="3" meter.unit="4"/>';
    const dotted = '<note pname="d" oct="4" dur="2" dots="1"/>';
    const { notes } = played(whole('c'), threeFour, dotted, '<mRpt2/>', dotted);
    const quarters = notes.map(([pitch, date]) => [pitch, (date ?? NaN) / 720]);
    expect(quarters).toEqual([
      [C, 0],
      [D, 4],
      [C, 7],
      [D, 11],
      [D, 14],
    ]);
  });

  it('counts each bar of a multiRest', () => {
    const { notes } = played(whole('c'), '<multiRest num="3"/>', '<mRpt2/>', whole('d'));
    expect(notes).toEqual([
      [C, 0],
      [D, 6 * BAR],
    ]);
  });

  it('multiRpt: as many as its @num, one where it states none', () => {
    const three = [whole('c'), whole('d'), whole('e')];
    expect(played(...three, '<multiRpt num="3"/>', whole('f')).notes.slice(3)).toEqual([
      [C, 3 * BAR],
      [D, 4 * BAR],
      [E, 5 * BAR],
      [F, 6 * BAR],
    ]);
    expect(played(...three, '<multiRpt/>').notes.slice(3)).toEqual([[E, 3 * BAR]]);
  });

  it.each([
    ['mRpt2 after one bar', [whole('c'), '<mRpt2/>', whole('d')]],
    ['more than there are', [whole('c'), '<multiRpt num="2"/>', whole('d')]],
    ['no bar', [whole('c'), '<multiRpt num="0"/>', whole('d')]],
    ['part of a bar', [whole('c'), '<multiRpt num="0.5"/>', whole('d')]],
    ['no number', [whole('c'), '<multiRpt num="two"/>', whole('d')]],
  ])('reports a repeat of %s, and leaves its measure empty', (_, layers) => {
    expect(played(...layers)).toEqual({
      notes: [
        [C, 0],
        [D, 2 * BAR],
      ],
      reports: [expect.stringContaining('no such bars to repeat')],
    });
  });
});

describe('Mei2MsmConverter – an accidental and the other voices of its staff', () => {
  /** The `midi.pitch` of each note of one staff, by its id: each element of `bars` a bar's layers. */
  const voices = (bars: string[][], staffDef = '<staffDef n="1" lines="5"/>') => {
    const measures = bars.map(
      (layers, n) =>
        `<measure n="${n}"><staff n="1">${layers.map((layer, l) => `<layer n="${l + 1}">${layer}</layer>`).join('')}</staff></measure>`,
    );
    const msm = convertToMsm(fourFour(staffDef, `<section>${measures.join('')}</section>`));
    return Object.fromEntries(
      descendants(msm, 'note').map((n) => [
        (n.getAttributeValue('xml:id') ?? '').replace(/^meico_repeats_(.*)_[^_]*$/, 'again $1'),
        n.getAttributeValue('midi.pitch'),
      ]),
    );
  };
  const f = (id: string, attributes = '', dur = 4): string =>
    `<note xml:id="${id}" pname="f" oct="4" dur="${dur}" ${attributes}/>`;
  const SHARP = 'accid="s"';
  const REST = '<rest dur="4"/>';

  it('reaches a note at its date or after it, in a voice before or after its own', () => {
    expect(voices([[f('a') + f('b') + f('c'), REST + f('sharp', SHARP)]])).toEqual({
      a: '65',
      b: '66',
      c: '66',
      sharp: '66',
    });
    expect(voices([[REST + f('sharp', SHARP), f('a') + f('b') + f('c')]])).toEqual({
      a: '65',
      b: '66',
      c: '66',
      sharp: '66',
    });
  });

  it('reaches its own line or space only, and ends with the bar', () => {
    const f5 = '<note xml:id="f5" pname="f" oct="5" dur="4"/>';
    expect(
      voices([
        [f('sharp', SHARP), REST + f5 + f('b')],
        [f('next'), f('next2')],
      ]),
    ).toEqual({
      sharp: '66',
      f5: '77',
      b: '66',
      next: '65',
      next2: '65',
    });
  });

  it('goes by the written octave of a note that states its sounding one too', () => {
    const under8va = (id: string): string =>
      `<note xml:id="${id}" pname="f" oct="4" oct.ges="5" dur="4"/>`;
    const sharp5 = '<note xml:id="sharp5" pname="f" oct="5" dur="4" accid="s"/>';
    expect(voices([[f('sharp', SHARP), REST + under8va('a')]])).toEqual({ sharp: '66', a: '78' });
    expect(voices([[sharp5, REST + under8va('a')]])).toEqual({ sharp5: '78', a: '77' });
  });

  it('gives way to a later one, of whichever voice', () => {
    const first = f('sharp', SHARP) + f('a') + f('natural', 'accid="n"') + f('b');
    const second = f('c') + f('d') + f('e') + f('flat', 'accid="f"');
    expect(voices([[first, second]])).toEqual({
      sharp: '66',
      a: '66',
      natural: '65',
      b: '64',
      c: '66',
      d: '66',
      e: '65',
      flat: '64',
    });
  });

  it('leaves a note that states its own as it is', () => {
    expect(
      voices([[f('sharp', SHARP, 1), f('a', 'accid.ges="n"') + f('b', 'accid="n"') + f('c')]]),
    ).toEqual({ sharp: '66', a: '65', b: '65', c: '65' });
  });

  it('is written before the key signature and under the transposition of the instrument', () => {
    const horn = '<staffDef n="1" lines="5" key.sig="1s" trans.semi="-7"/>';
    expect(voices([[f('natural', 'accid="n"'), REST + f('a')], [f('next')]], horn)).toEqual({
      natural: '58',
      a: '58',
      next: '59',
    });
  });

  it('reaches what a beatRpt repeats of a note as it does the note', () => {
    expect(voices([[`${f('a')}<beatRpt/>`, f('sharp', SHARP, 2)]])).toEqual({
      a: '66',
      'again a': '66',
      sharp: '66',
    });
  });

  it('leaves a note tied over the barline held', () => {
    const held = (tie: string): string => f(tie, `tie="${tie}"`, 1);
    expect(voices([[held('i'), f('sharp', SHARP)], [held('t')]])).toEqual({ i: '66', sharp: '66' });
  });

  it('reaches the grace notes of the other voice', () => {
    const grace =
      '<graceGrp><note xml:id="g" pname="f" oct="4" dur="8" grace="acc"/></graceGrp>' +
      '<note xml:id="g4" pname="g" oct="4" dur="4"/>';
    const xml = fourFour(
      '<staffDef n="1" lines="5"/>',
      `<section><measure n="1"><staff n="1"><layer n="1">${REST}${grace}</layer><layer n="2">${f('sharp', SHARP)}</layer></staff></measure></section>`,
    );
    const [movement] = convertMei(Mei.fromXml(xml), {});
    expect(movement?.graces[0]?.notes).toEqual([
      { id: 'g', pitch: 66, pitchname: 'f', accidentals: 1, octave: 3, slot: 0 },
    ]);
  });
});
