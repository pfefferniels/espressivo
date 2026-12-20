import { describe, it, expect } from 'vitest';
import { collectInto, discard, type Report } from '../../../src/prelude/index.js';
import {
  DEFAULT_EXPAND_ORNAMENTS,
  renderContext,
  type RenderContext,
} from '../../../src/mpm/RenderOptions.js';
import { generatesNotesOf } from '../../../src/mpm/record/ornament.js';
import { readElement, readMpm } from '../../../src/mpm/record/xml.js';
import { globalEnvironmentOf, partEnvironmentsOf } from '../../../src/mpm/record/view.js';
import { MPM_NAMESPACE as NS } from '../../../src/mpm/names.js';
import { NoteOffShift } from '../../../src/mpm/read/frame.js';
import type { OrnamentPitchSpec } from '../../../src/mpm/read/ornamentPool.js';
import { TEMPORAL_DOMAIN_SUFFIX, type TemporalValue } from '../../../src/mpm/read/temporalValue.js';
import { OrnamentScore } from '../../../src/mpm/render/ornamentScore.js';
import {
  applyOrnaments,
  readOrnamentationInstructions,
} from '../../../src/mpm/render/ornaments.js';
import { StyleDefinitions } from '../../../src/mpm/render/scope.js';
import { tableOf, writtenMap } from '../../../src/mpm/render/msmTables.js';
import { ornamentNotes } from '../../../src/mpm/render/ornamentation.js';
import { readMsmRecord } from '../../../src/msm/record/xml.js';
import type { MsmEntryRecord, MsmMapRecord } from '../../../src/msm/record/document.js';
import { ENTRY_TABLE } from '../../../src/msm/record/tables.js';
import { elementAt } from '../../../src/prelude/index.js';
import { at } from '../../support/at.js';
import { attributeList } from '../../support/msmMaps.js';
import { okValue } from '../../support/result.js';
import { rootOf } from '../../support/xom.js';

/**
 * The MPM v3 discrete-note renderer, driven through pass one of ornamentation as a render drives
 * it (`readOrnamentationInstructions`, `applyOrnaments`) over the score of one MSM part, or of
 * several under a global map.
 *
 * Every expected number below is computed by hand in the comment above it, from the worked
 * vectors and the v2 spacing formula
 * `dateOffset(i) = pow(i / (n − 1), intensity) * frameLength + frameStart`, last slot pinned
 * at `frameStart + frameLength`. None of them was read off the implementation.
 *
 * Per-test timeouts are explicit on every case that expands a repeat group: a regression in
 * an expansion loop should fail the suite rather than hang it.
 */

/** Where a render reports; a test that checks the reports points it at a list for one render. */
let sink: Report = discard;

/** A render context that reports to {@link sink}. */
const reporting = (): RenderContext => renderContext({ onDiagnostic: sink });

const TIMEOUT = 5000;

/** An MSM note as it looks when the pipeline reaches the symbolic ornamentation slot. */
function makeNote(
  id: string,
  date: number,
  pitch: number,
  duration = 1440,
  velocity = 100,
  extra: Record<string, string> = {},
): string {
  return `<note${attributeList({
    'xml:id': id,
    date: String(date),
    'midi.pitch': String(pitch),
    duration: String(duration),
    'date.perf': String(date),
    'duration.perf': String(duration),
    velocity: String(velocity),
    ...extra,
  })}/>`;
}

/** One part's score: its notes and key signatures as written, and the map pass one leaves. */
interface Score {
  readonly notes: string;
  readonly keySignatureMap: string;
  performed: MsmMapRecord | null;
}

function makeScore(notes: readonly string[], keySignatureMap = ''): Score {
  return { notes: notes.join(''), keySignatureMap, performed: null };
}

interface DefOptions {
  readonly frameOffset?: TemporalValue;
  readonly frameLength?: TemporalValue;
  readonly v2FrameStart?: number;
  readonly v2FrameLength?: number;
  readonly v2Domain?: 'ticks' | 'milliseconds';
  readonly intensity?: number;
  readonly noteOffShift?: NoteOffShift;
  readonly alignment?: 'at start' | 'at end';
  readonly gradient?: readonly [number, number];
  readonly noSpread?: boolean;
}

/** An `<ornamentDef>`, by name and as written. */
interface Def {
  readonly name: string;
  readonly text: string;
}

/** A v3 temporal value as written, with its suffix. */
const temporal = ({ value, domain }: TemporalValue): string =>
  `${String(value)}${TEMPORAL_DOMAIN_SUFFIX[domain]}`;

/**
 * The `<ornamentDef>` `name` of `options`: a v2 frame where a v2 length is given, else a v3 one
 * from `0ticks`, `100%` long; intensity 1 and no note-off shift unless stated.
 */
function makeDef(name: string, options: DefOptions = {}): Def {
  const gradient =
    options.gradient === undefined
      ? ''
      : `<dynamicsGradient${attributeList({
          'transition.from': String(options.gradient[0]),
          'transition.to': String(options.gradient[1]),
        })}/>`;
  const frame: Record<string, string> =
    options.v2FrameLength !== undefined
      ? {
          'frame.start': String(options.v2FrameStart ?? 0),
          frameLength: String(options.v2FrameLength),
          'time.unit': options.v2Domain ?? 'ticks',
        }
      : {
          'frame.offset': temporal(options.frameOffset ?? { value: 0, domain: 'ticks' }),
          frameLength: temporal(options.frameLength ?? { value: 100, domain: 'relative' }),
        };
  const spread =
    options.noSpread === true
      ? ''
      : `<temporalSpread${attributeList({
          ...frame,
          intensity: String(options.intensity ?? 1.0),
          'noteoff.shift': options.noteOffShift ?? NoteOffShift.False,
        })}/>`;
  const alignment: Readonly<Record<string, string>> =
    options.alignment === undefined ? {} : { alignment: options.alignment };
  return {
    name,
    text: `<ornamentDef${attributeList({ name, ...alignment })}>${gradient}${spread}</ornamentDef>`,
  };
}

function chromatic(value: number): OrnamentPitchSpec {
  return { kind: 'chromatic', value };
}

/** A note of an ornament's pool, as written. */
function poolNote(id: string, pitch: OrnamentPitchSpec): string {
  const attribute = {
    midi: 'midi.pitch',
    chromatic: 'interval.chromatic',
    diatonic: 'interval.diatonic',
  }[pitch.kind];
  return `<note${attributeList({ 'xml:id': id, [attribute]: String(pitch.value) })}/>`;
}

/** Everything an `<ornament>` says, each written only where given. */
interface OrnamentOptions {
  readonly date: number;
  readonly nameRef: string;
  readonly scale?: number;
  readonly noteOrder?: string;
  readonly noteid?: string;
  readonly repetitions?: number;
  readonly notes?: readonly string[];
  readonly id?: string;
}

/** The `<ornament>` of `options`: `scale` always, `repetitions` only where it is not 0. */
function ornament(options: OrnamentOptions): string {
  const attributes: Record<string, string> = {
    date: String(options.date),
    'name.ref': options.nameRef,
    scale: String(options.scale ?? 0.0),
  };
  if (options.noteid !== undefined && options.noteid !== '') attributes['noteid'] = options.noteid;
  if (options.noteOrder !== undefined && options.noteOrder !== '')
    attributes['note.order'] = options.noteOrder;
  if (options.repetitions !== undefined && options.repetitions !== 0)
    attributes['repetitions'] = String(options.repetitions);
  if (options.id !== undefined && options.id !== '') attributes['xml:id'] = options.id;
  return `<ornament${attributeList(attributes)}>${(options.notes ?? []).join('')}</ornament>`;
}

/**
 * An `<ornamentationMap>` switching to the style "orn style" at 0, under a header holding `defs`
 * in that style: a part's map, or the global map, which reaches the notes of every part.
 */
class Ornamentation {
  readonly #defs: readonly Def[];
  readonly #where: 'part' | 'global';
  readonly #entries: string[] = [];

  constructor(defs: readonly Def[], where: 'part' | 'global') {
    this.#defs = defs;
    this.#where = where;
  }

  addOrnamentV3(options: OrnamentOptions): void {
    this.#entries.push(ornament(options));
  }

  /** The v2 shape: an id list is written `#`-prefixed, a pitch keyword bare. */
  addOrnamentV2(
    date: number,
    nameRef: string,
    scale: number,
    noteOrder: readonly string[],
    id: string,
  ): void {
    const keyword = noteOrder.length === 1 && noteOrder[0]?.endsWith(' pitch') === true;
    const order = keyword ? noteOrder.join('') : noteOrder.map((ref) => `#${ref}`).join(' ');
    this.#entries.push(ornament({ date, nameRef, scale, noteOrder: order, id }));
  }

  /**
   * Pass one of this part map over `score`, then its tick markers folded into the score's
   * notes, as a part render does; `score` then holds the map that leaves.
   */
  renderOrnamentationToMap(score: Score, ctx: RenderContext): void {
    this.renderToParts([score], ctx);
    if (score.performed === null) throw new Error('the score was not rendered');
    const table = tableOf(score.performed, null, false);
    score.performed = writtenMap({ ...table, notes: ornamentNotes(table.notes) });
  }

  /** Pass one of this map over the scores of `scores`, one part each, as the global stage runs it. */
  renderToParts(scores: readonly Score[], ctx: RenderContext = reporting()): void {
    const styles =
      `<ornamentationStyles><styleDef name="orn style">` +
      `${this.#defs.map((def) => def.text).join('')}</styleDef></ornamentationStyles>`;
    const map = `<ornamentationMap><style date="0" name.ref="orn style"/>${this.#entries.join('')}</ornamentationMap>`;
    const global = this.#where === 'global';
    const performance = elementAt(
      okValue(
        readMpm(
          `<mpm xmlns="${NS}"><performance name="p" pulsesPerQuarter="720">` +
            `<global><header>${global ? styles : ''}</header><dated>${global ? map : ''}</dated></global>` +
            `<part name="P" number="1" midi.channel="0" midi.port="0"><header>${global ? '' : styles}</header>` +
            `<dated>${global ? '' : map}</dated></part></performance></mpm>`,
        ),
      ).record.performances,
      0,
      'performance',
    );
    const environment = global
      ? globalEnvironmentOf(performance)
      : elementAt(partEnvironmentsOf(performance), 0, 'part');
    const mapRecord = environment.maps.get('ornamentationMap');
    if (mapRecord === undefined) throw new Error('no ornamentationMap');
    const scope = {
      environment,
      global: globalEnvironmentOf(performance),
      definitions: new StyleDefinitions(),
    };
    const parts = scores
      .map(
        (score, i) =>
          `<part name="P${String(i)}" number="${String(i + 1)}" midi.channel="0" midi.port="0">` +
          `<dated>${score.keySignatureMap}<score>${score.notes}</score></dated></part>`,
      )
      .join('');
    const msm = okValue(
      readMsmRecord(
        `<msm title="t" pulsesPerQuarter="720"><global><dated/></global>${parts}</msm>`,
      ),
    );
    const ornamented = msm.parts.map((part) => {
      const maps = part.dated?.maps ?? [];
      const mapNamed = (name: string) => maps.find((m) => m.localName === name) ?? null;
      const score = mapNamed('score');
      if (score === null) throw new Error('a part without a score');
      return new OrnamentScore(score, { local: mapNamed('keySignatureMap'), global: null });
    });
    applyOrnaments(
      readOrnamentationInstructions(mapRecord, scope, ctx.report),
      ornamented,
      ctx.options.expandOrnaments ?? DEFAULT_EXPAND_ORNAMENTS,
      ctx.report,
    );
    ornamented.forEach((score, i) => {
      elementAt(scores, i, 'score').performed = score.map();
    });
  }
}

function makeMap(defs: readonly Def[], where: 'part' | 'global' = 'part'): Ornamentation {
  return new Ornamentation(defs, where);
}

/** The attribute `name` of `entry` as written, or null where it has none. */
function attributeOf(entry: MsmEntryRecord, name: string): string | null {
  const key = (Object.keys(ENTRY_TABLE) as (keyof typeof ENTRY_TABLE)[]).find(
    (k) => ENTRY_TABLE[k].name === name,
  );
  if (key === undefined) throw new Error(`no entry field is written ${name}`);
  const value: unknown = entry[key];
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && 'malformed' in value) return String(value.malformed);
  return String(value);
}

/** The notes of the map pass one left in `score`, in its order. */
function noteEntriesOf(score: Score): MsmEntryRecord[] {
  if (score.performed === null) throw new Error('the score was not rendered');
  return score.performed.entries.filter((entry) => entry.localName === 'note');
}

/** The score's notes, in map order, as plain records — the shape assertions read from. */
function notesOf(score: Score) {
  return noteEntriesOf(score).map((note) => {
    const number = (name: string) => {
      const value = attributeOf(note, name);
      return value === null ? null : parseFloat(value);
    };
    return {
      id: attributeOf(note, 'xml:id'),
      date: number('date'),
      pitch: number('midi.pitch'),
      duration: number('duration'),
      datePerf: number('date.perf'),
      durationPerf: number('duration.perf'),
      velocity: number('velocity'),
      generated: attributeOf(note, 'ornament.generated'),
      carved: attributeOf(note, 'ornament.carved'),
      ref: attributeOf(note, 'ornament.ref'),
      source: attributeOf(note, 'ornament.source'),
      slot: attributeOf(note, 'ornament.slot'),
      pass: attributeOf(note, 'ornament.pass'),
      anchor: attributeOf(note, 'ornament.anchor'),
      msOffset: number('ornament.milliseconds.date.offset'),
      msFromEnd: number('ornament.milliseconds.fromend.offset'),
      msDuration: number('ornament.milliseconds.duration'),
      noteoffShift: attributeOf(note, 'ornament.noteoff.shift'),
      dynamics: number('ornament.dynamics'),
    };
  });
}

describe('MPM v3 ornament instantiation', () => {
  describe('worked vector 1: figure-1 turn at start', () => {
    /**
     * Principal P: midi.pitch 64, date 0, duration 1440 ticks.
     * Pool: n2 = +1 chromatic (65), n3 = −1 chromatic (63). note.order = "#n2 #P #n3 #P".
     * Def: frameLength="50%", alignment="at start", noteoff.shift="monophonic", intensity 1.
     *
     * Frame: 50% of the principal's 1440-tick duration = 720; offset 0, "at start" ⇒
     * start = 0, so the frame is [0, 720] measured from the principal's date 0.
     *
     * Spacing, n = 4 slots, intensity 1:
     *   i=0: pow(0/3, 1) * 720 + 0 =   0
     *   i=1: pow(1/3, 1) * 720 + 0 = 240
     *   i=2: pow(2/3, 1) * 720 + 0 = 480
     *   last (pinned):        0 + 720 = 720
     * Absolute dates = principal date 0 + those ⇒ 0, 240, 480, 720.
     *
     * monophonic ⇒ each note ends where the next begins, the last at the principal's end:
     *   durations 240 − 0 = 240; 480 − 240 = 240; 720 − 480 = 240; 1440 − 720 = 720
     *   i.e. note-offs at 240, 480, 720, 1440 — figure 1's tie into the principal.
     */
    const render = () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('turn', {
          frameLength: { value: 50, domain: 'relative' },
          noteOffShift: NoteOffShift.Monophonic,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'turn',
        noteid: '#P',
        noteOrder: '#n2 #P #n3 #P',
        notes: [poolNote('n2', chromatic(1)), poolNote('n3', chromatic(-1))],
        id: 'orn1',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('places four notes at 0, 240, 480, 720', () => {
      expect(render().map((note) => note.date)).toEqual([0, 240, 480, 720]);
    });

    it('gives them monophonic durations 240, 240, 240, 720 (ends 240/480/720/1440)', () => {
      const notes = render();
      expect(notes.map((note) => note.duration)).toEqual([240, 240, 240, 720]);
      expect(notes.map((note) => note.date! + note.duration!)).toEqual([240, 480, 720, 1440]);
    });

    it('resolves the pool pitches against the principal: 65, 64, 63, 64', () => {
      expect(render().map((note) => note.pitch)).toEqual([65, 64, 63, 64]);
    });

    it('replaces the principal — four notes, none of them the original element', () => {
      const notes = render();
      expect(notes).toHaveLength(4);
      expect(notes.every((note) => note.generated === 'true')).toBe(true);
      expect(notes.every((note) => note.ref === 'orn1')).toBe(true);
    });

    it("keeps the principal's xml:id on the first principal-pitch note (D10)", () => {
      const notes = render();
      // slot 1 is "#P", the first reference the expansion resolves from the principal itself
      expect(at(notes, 1).id).toBe('P');
      expect(notes.filter((note) => note.id === 'P')).toHaveLength(1);
      for (const note of [at(notes, 0), at(notes, 2), at(notes, 3)])
        expect(note.id).toMatch(/^meico_[0-9a-f-]{36}$/);
    });

    it("clones the principal's velocity onto every generated note", () => {
      expect(render().map((note) => note.velocity)).toEqual([100, 100, 100, 100]);
    });

    it('writes no ornament.carved anywhere — "at start" leaves no leftover to carve', () => {
      expect(render().map((note) => note.carved)).toEqual([null, null, null, null]);
    });

    it('mirrors the layout into the performance attributes', () => {
      const notes = render();
      expect(notes.map((note) => note.datePerf)).toEqual([0, 240, 480, 720]);
      expect(notes.map((note) => note.durationPerf)).toEqual([240, 240, 240, 720]);
    });
  });

  describe('worked vector 2: figure-2 turn at end', () => {
    /**
     * Same ornament as vector 1 with alignment="at end".
     *
     * Frame: length still 50% of 1440 = 720. "at end" anchors it at the principal's end:
     *   start = principalDuration − frameLength + offset = 1440 − 720 + 0 = 720
     * so the frame is [720, 1440] from the principal's date 0.
     *
     * Spacing, n = 4, intensity 1:
     *   i=0: pow(0/3,1)*720 + 720 =  720
     *   i=1: pow(1/3,1)*720 + 720 =  960
     *   i=2: pow(2/3,1)*720 + 720 = 1200
     *   last (pinned):      720 + 720 = 1440
     * monophonic durations: 960−720=240, 1200−960=240, 1440−1200=240, and the last note runs
     * to the principal's end 1440, i.e. duration 1440 − 1440 = 0.
     *
     * Head leftover: the earliest generated note begins at 720 > the principal's date 0, so
     * the principal survives as [0, 720) — 720 ticks — with its own id.
     */
    const render = () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('turn', {
          frameLength: { value: 50, domain: 'relative' },
          noteOffShift: NoteOffShift.Monophonic,
          alignment: 'at end',
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'turn',
        noteid: '#P',
        noteOrder: '#n2 #P #n3 #P',
        notes: [poolNote('n2', chromatic(1)), poolNote('n3', chromatic(-1))],
        id: 'orn2',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('leaves a head leftover [0, 720) carrying the principal id', () => {
      const head = at(render(), 0);
      expect(head.id).toBe('P');
      expect(head.date).toBe(0);
      expect(head.duration).toBe(720);
      expect(head.generated).toBeNull();
    });

    /**
     * The leftover is the one note an ornament alters without generating, and D15's facade
     * contract ("generated by or altered by an ornament") can only see what the document says.
     *
     * It gets two attributes and deliberately not the other four: `ornament.carved` (a
     * separate name from `generated` because the two are opposites — this note was in the
     * score and stayed) and `ornament.ref`. No `source`/`slot`/`pass`, because the leftover
     * occupies no position in the expanded sequence; no `anchor`, because the leftover is the
     * anchor — it keeps the principal's own `xml:id`.
     */
    it('marks the leftover as carved, naming the ornament that did it', () => {
      const head = at(render(), 0);
      expect(head.carved).toBe('true');
      expect(head.ref).toBe('orn2');
      // it is altered, not generated, and it is not a member of the figure
      expect(head.generated).toBeNull();
      expect(head.source).toBeNull();
      expect(head.slot).toBeNull();
      expect(head.pass).toBeNull();
      // the anchor stays generated-note-only: this note needs no pointer to itself
      expect(head.anchor).toBeNull();
    });

    it('marks only the leftover — the generated notes are generated, not carved', () => {
      expect(render().map((note) => note.carved)).toEqual(['true', null, null, null, null]);
    });

    /**
     * The D10 id-uniqueness ruling (), pinned at
     * the level that decides it: the id goes to the leftover when one survives, else to the
     * heir, never to both, because two elements sharing an `xml:id` is not a valid document.
     * Every generated note carries `ornament.anchor` instead, which is what makes that safe.
     *
     * Nothing else in this suite constrains the heir when a leftover survives, so a renderer
     * putting the id on both passes everywhere but here.
     */
    it('gives the id to the leftover alone, never also to the heir', () => {
      const notes = render();
      expect(notes.filter((note) => note.id === 'P')).toHaveLength(1);
      // the heir is the second slot, `#P` — the first reference sourced from the principal —
      // and it keeps the id it drew, reaching its principal through the anchor
      const heir = at(notes, 2);
      expect(heir.source).toBe('P');
      expect(heir.id).toMatch(/^meico_[0-9a-f-]{36}$/);
      expect(notes.slice(1).map((note) => note.anchor)).toEqual(['P', 'P', 'P', 'P']);
    });

    it('places the four ornament notes at 720, 960, 1200, 1440', () => {
      expect(render().map((note) => note.date)).toEqual([0, 720, 960, 1200, 1440]);
    });

    it('ends the sequence at the principal note-off 1440', () => {
      const notes = render().slice(1);
      expect(notes.map((note) => note.date! + note.duration!)).toEqual([960, 1200, 1440, 1440]);
    });

    it('shortens the leftover in the performance domain too', () => {
      const head = at(render(), 0);
      expect(head.datePerf).toBe(0);
      expect(head.durationPerf).toBe(720);
    });
  });

  describe('worked vector 3: figure-3 trill', () => {
    /**
     * Principal P: pitch 64, date 0, duration 1440. Pool n1 = +1 chromatic (65).
     * note.order = "|: #n1 #P :|", repetitions = 3, frameLength = "50%",
     * frame.offset = "360ticks", alignment "at start", intensity 1.
     *
     * Expansion: the group holds 2 slots and is played repetitions + 1 = 4 times ⇒ 8 slots.
     * The landing rule does not fire — the group opens on n1 (65), not on the principal's
     * pitch — and dedup collapses nothing, since the sequence alternates 65/64.
     *
     * Frame: 50% of 1440 = 720, offset 360 ⇒ start = 360, frame [360, 1080].
     * Spacing, n = 8, intensity 1: pow(i/7, 1) * 720 + 360 for i = 0..6, last pinned at 1080:
     *   i=0: 360
     *   i=1: 720/7 + 360 = 102.857142857… + 360 = 462.857142857…
     *   i=2: 1440/7 + 360 = 565.714285714…
     *   i=3: 2160/7 + 360 = 668.571428571…
     *   i=4: 2880/7 + 360 = 771.428571428…
     *   i=5: 3600/7 + 360 = 874.285714285…
     *   i=6: 4320/7 + 360 = 977.142857142…
     *   i=7: 360 + 720 = 1080
     */
    const render = () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('trill', {
          frameOffset: { value: 360, domain: 'ticks' },
          frameLength: { value: 50, domain: 'relative' },
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'trill',
        noteid: '#P',
        noteOrder: '|: #n1 #P :|',
        repetitions: 3,
        notes: [poolNote('n1', chromatic(1))],
        id: 'orn3',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it(
      'expands the repeat group to 8 slots in the frame [360, 1080]',
      () => {
        const notes = render();
        expect(notes).toHaveLength(8);
        expect(at(notes, 0).date).toBe(360);
        expect(at(notes, 7).date).toBe(1080);
      },
      TIMEOUT,
    );

    it(
      'spaces them evenly by the v2 power formula',
      () => {
        const dates = render().map((note) => note.date!);
        for (let i = 0; i < 7; ++i) expect(dates[i]).toBeCloseTo((i / 7) * 720 + 360, 10);
        expect(dates[7]).toBe(1080);
      },
      TIMEOUT,
    );

    it(
      'alternates 65 and 64',
      () => {
        expect(render().map((note) => note.pitch)).toEqual([65, 64, 65, 64, 65, 64, 65, 64]);
      },
      TIMEOUT,
    );

    /**
     * The provenance family over the same eight notes. Every slot of this figure comes from
     * inside the repeat group, so all eight carry a pass:
     * the group holds 2 slots and is played repetitions + 1 = 4 times, giving passes
     * 0 0 1 1 2 2 3 3 against slot indices 0…7 and sources alternating n1 / P.
     */
    it(
      'stamps source, slot and pass across all four passes of the trill',
      () => {
        const notes = render();
        expect(notes.map((note) => note.source)).toEqual([
          'n1',
          'P',
          'n1',
          'P',
          'n1',
          'P',
          'n1',
          'P',
        ]);
        expect(notes.map((note) => note.slot)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
        expect(notes.map((note) => note.pass)).toEqual(['0', '0', '1', '1', '2', '2', '3', '3']);
      },
      TIMEOUT,
    );

    it(
      'anchors all eight to the principal, and marks them generated by this ornament',
      () => {
        const notes = render();
        expect(notes.map((note) => note.anchor)).toEqual(Array(8).fill('P'));
        expect(notes.map((note) => note.ref)).toEqual(Array(8).fill('orn3'));
        expect(notes.map((note) => note.generated)).toEqual(Array(8).fill('true'));
      },
      TIMEOUT,
    );

    it(
      'ends every note at the principal note-off (noteoff.shift false)',
      () => {
        for (const note of render()) expect(note.date! + note.duration!).toBeCloseTo(1440, 10);
      },
      TIMEOUT,
    );

    it(
      'leaves no head leftover — "at start" never carves one (D10)',
      () => {
        expect(render().every((note) => note.generated === 'true')).toBe(true);
      },
      TIMEOUT,
    );
  });

  describe('worked vector 5: millisecond frame writes v2 markers', () => {
    /**
     * The Java reference fixture's `spreadMs` def, applied to a generated sequence instead of
     * to an existing chord: frame.start −30 ms, frameLength 60 ms, intensity 2,
     * noteoff.shift="true". Over three slots the v2 engine produces:
     *   i=0: pow(0/2, 2) * 60 − 30 = −30
     *   i=1: pow(1/2, 2) * 60 − 30 = 0.25 * 60 − 30 = −15
     *   last (pinned):        −30 + 60 = +30
     * and `ornament.noteoff.shift="true"` on every note. Those are the exact values the
     * committed `ornamentation_augmented.msm` carries for notes n7/n8/n9.
     */
    const render = () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('spreadMs', {
          frameOffset: { value: -30, domain: 'milliseconds' },
          frameLength: { value: 60, domain: 'milliseconds' },
          intensity: 2,
          noteOffShift: NoteOffShift.True,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'spreadMs',
        noteid: '#P',
        noteOrder: '#n1 #P #n2',
        notes: [poolNote('n1', chromatic(-2)), poolNote('n2', chromatic(2))],
        id: 'ornMs',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('writes the v2 offsets −30, −15, +30', () => {
      expect(render().map((note) => note.msOffset)).toEqual([-30, -15, 30]);
    });

    it('writes the presence-only noteoff.shift flag on every note', () => {
      expect(render().map((note) => note.noteoffShift)).toEqual(['true', 'true', 'true']);
    });

    it('leaves every generated note on the principal’s tick date and duration', () => {
      const notes = render();
      expect(notes.map((note) => note.date)).toEqual([0, 0, 0]);
      expect(notes.map((note) => note.duration)).toEqual([1440, 1440, 1440]);
    });

    it('writes no tick-domain marker at all', () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('spreadMs', {
          frameOffset: { value: -30, domain: 'milliseconds' },
          frameLength: { value: 60, domain: 'milliseconds' },
          intensity: 2,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'spreadMs',
        noteid: '#P',
        noteOrder: '#n1 #P',
        notes: [poolNote('n1', chromatic(-2))],
      });
      map.renderOrnamentationToMap(score, reporting());
      for (const entry of noteEntriesOf(score))
        expect(attributeOf(entry, 'ornament.date.offset')).toBeNull();
    });
  });

  describe('millisecond frame aligned "at end" (D5 amendment)', () => {
    /**
     * Same numbers as vector 5, alignment="at end". The marker is end-anchored:
     *   value = spacing + frame.offset − frameLength
     * with the spacing measured from 0, so with intensity 2 over three slots:
     *   i=0: pow(0/2,2)*60 = 0   ⇒ 0 + (−30) − 60 = −90
     *   i=1: pow(1/2,2)*60 = 15  ⇒ 15 + (−30) − 60 = −75
     *   last:            60      ⇒ 60 + (−30) − 60 = −30
     */
    const render = (shift = NoteOffShift.False) => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('spreadMsEnd', {
          frameOffset: { value: -30, domain: 'milliseconds' },
          frameLength: { value: 60, domain: 'milliseconds' },
          intensity: 2,
          noteOffShift: shift,
          alignment: 'at end',
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'spreadMsEnd',
        noteid: '#P',
        noteOrder: '#n1 #P #n2',
        notes: [poolNote('n1', chromatic(-2)), poolNote('n2', chromatic(2))],
        id: 'ornMsEnd',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('writes ornament.milliseconds.fromend.offset −90, −75, −30', () => {
      expect(render().map((note) => note.msFromEnd)).toEqual([-90, -75, -30]);
    });

    it('writes no ornament.carved — this frame carves nothing, it consumes the note', () => {
      // The other "at end" reading. A millisecond frame cannot shorten its principal (its anchor
      // does not exist until the tempo pass), so the principal is removed whole and there is no
      // leftover to mark — which is exactly what the warning above is about.
      expect(render().map((note) => note.carved)).toEqual([null, null, null]);
    });

    it('says out loud that the principal’s head is dropped', () => {
      // The one case where carving throws away music the author wrote: the frame is anchored
      // at a millisecond end that does not exist yet, so the principal cannot be shortened and
      // is removed whole. Everything before the first onset is silently gone unless this fires.
      //
      // The span named is the first onset the spread produces, measured back from the note's
      // end — here the i=0 marker, −90, so 90 ms. For this vector that coincides with
      // frameLength − frame.offset = 60 − (−30) = 90; the intensity-0 case below is where the
      // two part company.
      const logged: string[] = [];
      sink = collectInto(logged);
      try {
        render();
      } finally {
        sink = discard;
      }
      const warning = logged.find((line) => line.includes('head is dropped'));
      expect(warning).toBeDefined();
      expect(warning).toContain('ornament "ornMsEnd"');
      expect(warning).toContain('only the last 90ms of it are rendered');
    });

    it('names the span the spread really produces, not the frame’s length (W9)', () => {
      /**
       * `intensity === 0` is one of the v2 engine's two unguarded edges (`pow(i/(n−1), 0)` is
       * 1 for every i, including i = 0), so every slot lands at the frame's end rather than
       * spreading across it:
       *   i=0: pow(0/2,0)*60 = 60 ⇒ 60 + (−30) − 60 = −30
       *   i=1: pow(1/2,0)*60 = 60 ⇒ −30
       *   last (pinned):      60 ⇒ −30
       * All three onsets sit 30 ms before the note's end, so 30 ms of the principal is what
       * survives — not the 90 ms that `frameLength − frame.offset` claims, which overstates
       * by exactly one frameLength.
       */
      const logged: string[] = [];
      sink = collectInto(logged);
      let notes: ReturnType<typeof notesOf> = [];
      try {
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([
          makeDef('spreadMsEndFlat', {
            frameOffset: { value: -30, domain: 'milliseconds' },
            frameLength: { value: 60, domain: 'milliseconds' },
            intensity: 0,
            alignment: 'at end',
          }),
        ]);
        map.addOrnamentV3({
          date: 0,
          nameRef: 'spreadMsEndFlat',
          noteid: '#P',
          noteOrder: '#n1 #P #n2',
          notes: [poolNote('n1', chromatic(-2)), poolNote('n2', chromatic(2))],
          id: 'ornMsFlat',
        });
        map.renderOrnamentationToMap(score, reporting());
        notes = notesOf(score);
      } finally {
        sink = discard;
      }

      expect(notes.map((note) => note.msFromEnd)).toEqual([-30, -30, -30]);
      const warning = logged.find((line) => line.includes('head is dropped'));
      expect(warning).toContain('ornament "ornMsFlat"');
      expect(warning).toContain('only the last 30ms of it are rendered');
    });

    it('stays quiet for the same frame aligned at start', () => {
      const logged: string[] = [];
      sink = collectInto(logged);
      try {
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([
          makeDef('spreadMs', {
            frameOffset: { value: -30, domain: 'milliseconds' },
            frameLength: { value: 60, domain: 'milliseconds' },
          }),
        ]);
        map.addOrnamentV3({
          date: 0,
          nameRef: 'spreadMs',
          noteid: '#P',
          noteOrder: '#n1 #P',
          notes: [poolNote('n1', chromatic(1))],
        });
        map.renderOrnamentationToMap(score, reporting());
      } finally {
        sink = discard;
      }
      expect(logged.filter((line) => line.includes('head is dropped'))).toEqual([]);
    });

    it('writes no onset-anchored marker for the same notes', () => {
      expect(render().map((note) => note.msOffset)).toEqual([null, null, null]);
    });

    it('writes the monophonic absolute durations onto the previous chord', () => {
      // consecutive marker differences: −75 − (−90) = 15, −30 − (−75) = 45; the last chord
      // gets none, exactly as the v2 engine leaves the last chord's duration alone
      const notes = render(NoteOffShift.Monophonic);
      expect(notes.map((note) => note.msDuration)).toEqual([15, 45, null]);
    });
  });

  describe('noteoff.shift over generated notes (D10)', () => {
    const render = (shift: NoteOffShift) => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('fig', {
          frameLength: { value: 50, domain: 'relative' },
          noteOffShift: shift,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #P #n2',
        notes: [poolNote('n1', chromatic(1)), poolNote('n2', chromatic(-1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    // frame [0, 720], n = 3, intensity 1 ⇒ onsets 0, 360, 720
    it('false: every note ends at the principal note-off 1440', () => {
      const notes = render(NoteOffShift.False);
      expect(notes.map((note) => note.date)).toEqual([0, 360, 720]);
      expect(notes.map((note) => note.duration)).toEqual([1440, 1080, 720]);
    });

    it("true: every note keeps the principal's duration 1440", () => {
      expect(render(NoteOffShift.True).map((note) => note.duration)).toEqual([1440, 1440, 1440]);
    });

    it('monophonic: 360, 360, then the tail to 1440', () => {
      expect(render(NoteOffShift.Monophonic).map((note) => note.duration)).toEqual([360, 360, 720]);
    });
  });

  describe('dynamics gradient over the generated sequence', () => {
    it('folds ornament.dynamics into velocity in the same slot', () => {
      // gradient −1 → +1 at scale 2: constFac = (2 * (1 − (−1))) / (3 − 1) = 2,
      // fromVelocity = −1 * 2 = −2 ⇒ markers −2, 0, +2 ⇒ velocities 98, 100, 102.
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('fig', {
          frameLength: { value: 50, domain: 'relative' },
          gradient: [-1, 1],
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        scale: 2,
        noteid: '#P',
        noteOrder: '#n1 #P #n2',
        notes: [poolNote('n1', chromatic(1)), poolNote('n2', chromatic(-1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      expect(notes.map((note) => note.dynamics)).toEqual([-2, 0, 2]);
      expect(notes.map((note) => note.velocity)).toEqual([98, 100, 102]);
    });

    it('keeps the shading a v2 ornament gave the principal, once per generated note', () => {
      // A two-note roll with a gradient −1 → +1 at scale 4: constFac = (4 * (1 − (−1))) / (2 − 1)
      // = 8, fromVelocity = −1 * 4 = −4 ⇒ A −4, P +4. A grace on P replaces it: both notes of
      // the figure are as loud as P in its chord, 104, and P's own copy is gone. Stripping the
      // marker, as the timing markers are stripped, played the figure at 100 — louder than the
      // roll it is part of whenever the gradient shades the principal down.
      const score = makeScore([makeNote('A', 0, 60), makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('roll', { gradient: [-1, 1], noSpread: true }),
        makeDef('grace', {
          frameOffset: { value: -360, domain: 'ticks' },
          frameLength: { value: 360, domain: 'ticks' },
        }),
      ]);
      map.addOrnamentV3({ date: 0, nameRef: 'roll', scale: 4, noteOrder: '#A #P' });
      map.addOrnamentV3({
        date: 0,
        nameRef: 'grace',
        noteid: '#P',
        noteOrder: '#g #P',
        notes: [poolNote('g', chromatic(2))],
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      expect(notes.map((note) => [note.pitch, note.source, note.dynamics, note.velocity])).toEqual([
        [60, null, -4, 96],
        [66, 'g', 4, 104],
        [64, 'P', 4, 104],
      ]);
    });
  });

  describe('principal resolution (D7)', () => {
    const renderWith = (options: {
      noteid?: string;
      noteOrder: string;
      notes?: readonly string[];
    }) => {
      const score = makeScore([makeNote('a', 0, 60), makeNote('b', 0, 67)]);
      const map = makeMap([makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: options.noteid,
        noteOrder: options.noteOrder,
        notes: options.notes ?? [poolNote('n1', chromatic(1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('prefers @noteid, stripping its "#"', () => {
      // principal b (67) ⇒ n1 = 68
      const notes = renderWith({ noteid: '#b', noteOrder: '[ #n1 ]' });
      expect(notes.map((note) => note.pitch)).toEqual([60, 68]);
    });

    it('accepts a raw @noteid without the "#"', () => {
      expect(renderWith({ noteid: 'b', noteOrder: '[ #n1 ]' }).map((n) => n.pitch)).toEqual([
        60, 68,
      ]);
    });

    it('falls back to the first non-pool reference in note.order', () => {
      // no noteid; "#n1" is a pool id and is skipped, "#a" (60) becomes the principal ⇒ n1 = 61.
      // Document order is b(67) first because GenericMap.addElement appends a new element
      // *after* the last one already at its date — the generated notes join the date-0 group
      // at its end, which is the same rule every other map insertion follows.
      const notes = renderWith({ noteOrder: '#n1 #a' });
      expect(notes.map((note) => note.pitch)).toEqual([67, 61, 60]);
    });

    it('renders without a principal when every pool note is absolute', () => {
      const score = makeScore([makeNote('a', 0, 60)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: 0, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteOrder: '#n1 #n2',
        notes: [
          poolNote('n1', { kind: 'midi', value: 72 }),
          poolNote('n2', { kind: 'midi', value: 74 }),
        ],
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      // the principal-less frame anchors at the ornament's own date 0 and lasts as long as it
      // is: offset 0 + length 480 ⇒ onsets 0 and 480, the existing note untouched
      expect(notes.map((note) => note.pitch)).toEqual([60, 72, 74]);
      expect(notes.map((note) => note.date)).toEqual([0, 0, 480]);
      expect(at(notes, 0).generated).toBeNull();
    });

    it('skips an ornament whose relative pool notes have no principal', () => {
      const score = makeScore([makeNote('a', 0, 60)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: 0, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteOrder: '#n1',
        notes: [poolNote('n1', chromatic(1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      expect(notesOf(score)).toHaveLength(1);
    });

    it('lays out every principal group BEFORE any principal-less ornament', () => {
      /**
       * `instantiateOrnaments` runs in two phases — the ornaments that share a principal
       * first, then the ones that have none — and the order is byte-visible, because layout
       * appends generated notes to the score and `GenericMap.addElement` puts a new element
       * after the last one already at its date.
       *
       * Measured: swapping the two phases leaves tests/mpm, tests/ornamentation and
       * tests/integration green apart from this one. Orphans appear in only two other tests,
       * and neither has a parented ornament to be ordered against.
       */
      const score = makeScore([makeNote('a', 0, 60)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: 0, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
        }),
      ]);
      // The principal-less one is added first, so document order alone would put it first —
      // which is what makes the assertion below about the phases rather than about the order
      // the ornaments were encountered in.
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteOrder: '#n1',
        notes: [poolNote('n1', { kind: 'midi', value: 72 })],
        id: 'ornOrphan',
      });
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#a',
        noteOrder: '[ #n2 ]',
        notes: [poolNote('n2', chromatic(1))],
        id: 'ornParented',
      });
      map.renderOrnamentationToMap(score, reporting());

      const refs = notesOf(score).map((note) => note.ref);
      const parented = refs.indexOf('ornParented');
      const orphan = refs.indexOf('ornOrphan');
      // Non-vacuous: both really did generate a note.
      expect({ parented: parented >= 0, orphan: orphan >= 0 }).toEqual({
        parented: true,
        orphan: true,
      });
      expect({ parentedBeforeOrphan: parented < orphan }).toEqual({ parentedBeforeOrphan: true });
    });
  });

  describe('multiple ornaments on one principal (D11)', () => {
    it(
      'runs a front cursor through them in map order',
      () => {
        // Two 25%-frames (360 ticks each) on a 1440-tick principal: total 720 ≤ 1440, so
        // scaleFactor = min(1, 1440/720) = 1. The first occupies [0, 360], the second
        // [360, 720]. Two slots each, intensity 1 ⇒ onsets 0, 360 and 360, 720.
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([makeDef('fig', { frameLength: { value: 25, domain: 'relative' } })]);
        for (const id of ['o1', 'o2'])
          map.addOrnamentV3({
            date: 0,
            nameRef: 'fig',
            noteid: '#P',
            noteOrder: '#n1 #P',
            notes: [poolNote('n1', chromatic(1))],
            id,
          });
        map.renderOrnamentationToMap(score, reporting());
        const notes = notesOf(score);
        expect(notes.map((note) => note.date)).toEqual([0, 360, 360, 720]);
        expect(notes.map((note) => note.ref)).toEqual(['o1', 'o1', 'o2', 'o2']);
      },
      TIMEOUT,
    );

    it(
      'shrinks both proportionally when they overflow the principal',
      () => {
        // Two 100%-frames (1440 each) on a 1440-tick principal: totalRaw = 2880 and
        // scaleFactor = min(1, 1440/2880) = 0.5, so each frame becomes 720 ticks. The first
        // runs [0, 720], the second [720, 1440]; two slots each ⇒ onsets 0, 720 and 720, 1440.
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })]);
        for (const id of ['o1', 'o2'])
          map.addOrnamentV3({
            date: 0,
            nameRef: 'fig',
            noteid: '#P',
            noteOrder: '#n1 #P',
            notes: [poolNote('n1', chromatic(1))],
            id,
          });
        map.renderOrnamentationToMap(score, reporting());
        expect(notesOf(score).map((note) => note.date)).toEqual([0, 720, 720, 1440]);
      },
      TIMEOUT,
    );

    it(
      'packs the at-end group against the principal end',
      () => {
        // One "at start" 25% frame (360) and one "at end" 25% frame (360). totalRaw = 720,
        // scale 1. Front: [0, 360]. End group total 360, so it starts at 1440 − 360 = 1080 and
        // runs [1080, 1440]. Onsets 0, 360 and 1080, 1440.
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([
          makeDef('front', { frameLength: { value: 25, domain: 'relative' } }),
          makeDef('back', { frameLength: { value: 25, domain: 'relative' }, alignment: 'at end' }),
        ]);
        for (const nameRef of ['front', 'back'])
          map.addOrnamentV3({
            date: 0,
            nameRef,
            noteid: '#P',
            noteOrder: '#n1 #P',
            notes: [poolNote('n1', chromatic(1))],
            id: nameRef,
          });
        map.renderOrnamentationToMap(score, reporting());
        // no head leftover: an "at start" ornament already begins at the principal's date
        expect(notesOf(score).map((note) => note.date)).toEqual([0, 360, 1080, 1440]);
      },
      TIMEOUT,
    );

    it(
      'lays tick and millisecond ornaments out independently',
      () => {
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([
          makeDef('tickFig', { frameLength: { value: 50, domain: 'relative' } }),
          makeDef('msFig', {
            frameOffset: { value: 0, domain: 'milliseconds' },
            frameLength: { value: 60, domain: 'milliseconds' },
          }),
        ]);
        for (const nameRef of ['tickFig', 'msFig'])
          map.addOrnamentV3({
            date: 0,
            nameRef,
            noteid: '#P',
            noteOrder: '#n1 #P',
            notes: [poolNote('n1', chromatic(1))],
            id: nameRef,
          });
        map.renderOrnamentationToMap(score, reporting());
        const notes = notesOf(score);
        // the tick ornament spans [0, 720] on its own cursor; the millisecond one is not scaled
        // against it and stays on the principal's date with its own markers
        expect(notes.map((note) => note.date)).toEqual([0, 0, 0, 720]);
        expect(notes.map((note) => note.msOffset)).toEqual([null, 0, 60, null]);
      },
      TIMEOUT,
    );
  });

  describe('negative dates (D14)', () => {
    it('drops a generated note that ends at or before tick 0', () => {
      // frame offset −960 ticks, length 480, two slots, noteoff.shift true (each note keeps
      // the principal's 480-tick duration): onsets −960 and −480, ends −480 and 0. Both end
      // at or before 0, so both are dropped and nothing is generated.
      const score = makeScore([makeNote('P', 0, 64, 480)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: -960, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
          noteOffShift: NoteOffShift.True,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #P',
        notes: [poolNote('n1', chromatic(1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      // the principal is left alone: nothing replaced it
      const notes = notesOf(score);
      expect(notes).toHaveLength(1);
      expect(at(notes, 0).id).toBe('P');
    });

    it('clamps a generated note that straddles tick 0', () => {
      // frame offset −240, length 480, two slots, noteoff.shift true: onsets −240 and 240,
      // durations 480 each ⇒ the first spans [−240, 240) and is clamped to [0, 240).
      const score = makeScore([makeNote('P', 0, 64, 480)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: -240, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
          noteOffShift: NoteOffShift.True,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #P',
        notes: [poolNote('n1', chromatic(1))],
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      expect(notes.map((note) => note.date)).toEqual([0, 240]);
      expect(notes.map((note) => note.duration)).toEqual([240, 480]);
    });

    /**
     * Ruling 5: a dropped note leaves a gap in `ornament.slot` rather than renumbering the
     * notes after it. The attribute is provenance about the expansion, and the
     * expansion is what it has to stay true to — a consumer joining generated notes back to
     * `note.order` positions would be silently misaligned by renumbering.
     *
     * Principal P: date 0, duration 1440. Pool a/b/c/d at +1/+2/+3/+4 chromatic (65/66/67/68),
     * `note.order = "#a #b #c #d"`, frame.offset −960 ticks, frameLength 1440 ticks,
     * noteoff.shift="monophonic". The frame is exactly as long as the principal, so D11's
     * overflow factor is min(1, 1440/1440) = 1 and no scaling interferes with the arithmetic.
     *
     * Spacing, n = 4, intensity 1, start = −960, length = 1440:
     *   i=0: pow(0/3,1)*1440 − 960 = −960
     *   i=1: pow(1/3,1)*1440 − 960 =  480 − 960 = −480
     *   i=2: pow(2/3,1)*1440 − 960 =  960 − 960 =    0
     *   last (pinned):        −960 + 1440       =  480
     * monophonic durations are the gaps 480, 480, 480 and then the tail 1440 − 480 = 960, so
     * the note-offs are −480, 0, 480, 1440. D14 drops a note whose end is at or before tick 0,
     * so slots 0 and 1 go and slots 2 and 3 stay — and the first surviving note must report
     * `ornament.slot="2"`, not `"0"`.
     *
     * On the shape of the dropped run: for every non-negative intensity the spacing offsets
     * are non-decreasing in i and every noteoff.shift mode keeps the note-off non-decreasing
     * too (`true` adds a constant, `false` is constant, `monophonic` takes the next onset), so
     * `end <= 0` holds only for an initial run. A negative intensity reverses that ordering
     * (pow(i/(n−1), intensity) decreases in i while the last slot stays pinned), so it can
     * drop an interior run — by construction (): intensity
     * −1, offset −1000, length 100, monophonic, 4 slots drops slots 1 and 2. This prefix
     * vector is the strongest form against survivor-renumbering: the survivors' first index is
     * non-zero, which is what renumbering would destroy. The describe below takes the negative
     * intensity, where the finiteness guard also drops slot 0.
     */
    it('keeps the expansion’s slot numbering when D14 drops the notes before it', () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: -960, domain: 'ticks' },
          frameLength: { value: 1440, domain: 'ticks' },
          noteOffShift: NoteOffShift.Monophonic,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#a #b #c #d',
        notes: [
          poolNote('a', chromatic(1)),
          poolNote('b', chromatic(2)),
          poolNote('c', chromatic(3)),
          poolNote('d', chromatic(4)),
        ],
        id: 'ornDrop',
      });
      map.renderOrnamentationToMap(score, reporting());

      const notes = notesOf(score);
      expect(notes).toHaveLength(2);
      expect(notes.map((note) => note.date)).toEqual([0, 480]);
      expect(notes.map((note) => note.duration)).toEqual([480, 960]);
      expect(notes.map((note) => note.pitch)).toEqual([67, 68]);
      expect(notes.map((note) => note.slot)).toEqual(['2', '3']);
      expect(notes.map((note) => note.source)).toEqual(['c', 'd']);
    });
  });

  describe('non-finite positions are dropped, not written into the score (W9)', () => {
    /**
     * The construction: intensity −1, `frame.offset="-1000ticks"`,
     * `frameLength="100ticks"`, `noteoff.shift="monophonic"`, four slots, principal P at date 0
     * with duration 1440.
     *
     * A negative intensity is one of the two unguarded edges this renderer inherits from the v2
     * spacing engine on purpose, and `pow(0, −1)` is `Infinity`:
     *   i=0: pow(0/3,−1)*100 − 1000 = Infinity
     *   i=1: pow(1/3,−1) = 3   ⇒  300 − 1000 = −700
     *   i=2: pow(2/3,−1) = 1.5 ⇒  150 − 1000 = −850
     *   last (pinned):            −1000 + 100 = −900
     * monophonic durations are the gaps to the next onset — −700 − Infinity = −Infinity,
     * −850 − (−700) = −150, −900 − (−850) = −50 — and the tail 1440 − (−900) = 2340. Negative
     * durations clamp to 0, so the ends are Infinity, −700, −850 and −900 + 2340 = 1440.
     *
     * D14 drops slots 1 and 2 (their ends are at or before tick 0). Slot 0 is the one this
     * describe is about: its end is `Infinity`, D14's `end <= 0` does not hold, and the clamp
     * then computes `duration = end − date = Infinity − Infinity = NaN`, so an unguarded
     * renderer emits a real `<note date="Infinity" duration="NaN">` into the augmented MSM and
     * on into the MIDI export. In MPM v2 the same input could only ever write a marker
     * attribute onto an existing note; v3 turns positions into elements.
     *
     * Only slot 3 survives: date max(0, −900) = 0, duration 1440 − 0 = 1440, pitch 68.
     */
    const render = () => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('degenerate', {
          frameOffset: { value: -1000, domain: 'ticks' },
          frameLength: { value: 100, domain: 'ticks' },
          intensity: -1,
          noteOffShift: NoteOffShift.Monophonic,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'degenerate',
        noteid: '#P',
        noteOrder: '#a #b #c #d',
        notes: [
          poolNote('a', chromatic(1)),
          poolNote('b', chromatic(2)),
          poolNote('c', chromatic(3)),
          poolNote('d', chromatic(4)),
        ],
        id: 'ornInf',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('emits no note at an infinite date or a NaN duration', () => {
      const notes = render();
      for (const note of notes) {
        expect(Number.isFinite(note.date)).toBe(true);
        expect(Number.isFinite(note.duration)).toBe(true);
      }
    });

    it('keeps the one slot whose arithmetic is finite, with its expansion index', () => {
      const notes = render();
      expect(notes).toHaveLength(1);
      expect(at(notes, 0).date).toBe(0);
      expect(at(notes, 0).duration).toBe(1440);
      expect(at(notes, 0).pitch).toBe(68);
      expect(at(notes, 0).slot).toBe('3');
      expect(at(notes, 0).source).toBe('d');
    });

    it('says how many notes it dropped and why', () => {
      const logged: string[] = [];
      sink = collectInto(logged);
      try {
        render();
      } finally {
        sink = discard;
      }
      const warning = logged.find((line) => line.includes('not a finite number'));
      expect(warning).toBeDefined();
      expect(warning).toContain('ornament "ornInf"');
      // one of the four, counted over what the expansion planned rather than what survived
      expect(warning).toContain('1 of its 4 ornament notes');
    });

    it('drops only the notes an unreadable intensity spoils, and keeps the pinned one', () => {
      /**
       * `intensity="abc"` reads as `NaN` the way every numeric MSM/MPM attribute in this port
       * does, and `pow(x, NaN)` is `NaN`. But the last slot is placed outside the spacing
       * loop at `start + length`, which never touches `intensity` — so a NaN intensity spoils
       * every slot except that one, and the guard is per note rather than per ornament.
       *
       * Principal P at date 0, duration 1440; `frameLength="50%"` ⇒ frame [0, 720]; two slots:
       *   i=0: pow(0/1, NaN) * 720 + 0 = NaN   ⇒ dropped
       *   last (pinned):        0 + 720 = 720  ⇒ kept
       * noteoff.shift is `false` by default, so the survivor ends where the principal would
       * have: 1440 − 720 = 720. It is the only generated note, so it inherits the principal's
       * `xml:id` under D10 — the score is not left empty, and the one dropped note is reported.
       */
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([
        makeDef('unreadable', {
          frameLength: { value: 50, domain: 'relative' },
          intensity: Number.NaN,
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'unreadable',
        noteid: '#P',
        noteOrder: '#a #b',
        notes: [poolNote('a', chromatic(1)), poolNote('b', chromatic(2))],
        id: 'ornNaN',
      });

      const logged: string[] = [];
      sink = collectInto(logged);
      try {
        map.renderOrnamentationToMap(score, reporting());
      } finally {
        sink = discard;
      }

      const notes = notesOf(score);
      expect(notes).toHaveLength(1);
      expect(at(notes, 0).date).toBe(720);
      expect(at(notes, 0).duration).toBe(720);
      expect(at(notes, 0).pitch).toBe(66);
      expect(at(notes, 0).slot).toBe('1');
      expect(logged.find((line) => line.includes('not a finite number'))).toContain(
        '1 of its 2 ornament notes',
      );
    });
  });

  describe('repetitions="-1" outside the millisecond domain (W9)', () => {
    /**
     * `repetitions="-1"` is meico's undocumented "fill the frame" sentinel, and the count it
     * stands for is `ceil(frameLength_ms / 150)`. A tick or `%` frame has no millisecond length
     * before the tempo pass, so `frameNoteBudget` returns null for it and the expansion refuses
     * the ornament rather than inventing a count — the D9 refinement recorded with the D5
     * amendment (PARITY §6.2).
     */
    const renderWithFrame = (frameLength: TemporalValue) => {
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([makeDef('fill', { frameLength })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fill',
        noteid: '#P',
        noteOrder: '|: #P #u :|',
        notes: [poolNote('u', chromatic(2))],
        repetitions: -1,
        id: 'ornFill',
      });

      const logged: string[] = [];
      sink = collectInto(logged);
      try {
        map.renderOrnamentationToMap(score, reporting());
      } finally {
        sink = discard;
      }
      return { notes: notesOf(score), logged };
    };

    it('skips a % frame, says it has no budget, and leaves the score alone', () => {
      const { notes, logged } = renderWithFrame({ value: 50, domain: 'relative' });

      // nothing generated, and the principal is still the score's own note
      expect(notes).toHaveLength(1);
      expect(at(notes, 0).id).toBe('P');
      expect(at(notes, 0).generated).toBeNull();
      expect(logged.join('\n')).toContain('needs a frame note budget of at least 1 slot; got null');
    });

    it('skips a ticks frame the same way', () => {
      const { notes, logged } = renderWithFrame({ value: 720, domain: 'ticks' });

      expect(notes).toHaveLength(1);
      expect(at(notes, 0).id).toBe('P');
      expect(logged.join('\n')).toContain('needs a frame note budget of at least 1 slot; got null');
    });

    it('fills a millisecond frame, which is the case the sentinel exists for', () => {
      // 600 ms / 150 ⇒ a 4-slot budget; the group holds 2 slots, so the extra passes are
      // floor((4 − 2) / 2) = 1 ⇒ 2 + 2 = 4 slots, pitches 64/66/64/66. The landing rule then
      // appends one more principal-pitch slot, because the group opens on the principal's own
      // pitch — so the figure is five notes, 64/66/64/66/64, one over the budget. That
      // overshoot is deliberate and matches the reference, which also appends its landing copy
      // after the fill loop: the budget bounds the repetition, not the landing.
      const { notes, logged } = renderWithFrame({ value: 600, domain: 'milliseconds' });

      expect(notes.map((note) => note.pitch)).toEqual([64, 66, 64, 66, 64]);
      expect(notes.every((note) => note.generated === 'true')).toBe(true);
      expect(logged.join('\n')).not.toContain('frame note budget');
    });
  });

  describe('a malformed note.order does not flood the reports (W9)', () => {
    it(
      'reports the first diagnostics and counts the rest',
      () => {
        // The two pure modules return their diagnostics instead of logging them, and both
        // arrays grow with the length of the value: 2000 references to notes that do not
        // exist produce 2000 expansion diagnostics (at 50 000 references, 100 000 — measured).
        // The renderer is where E1 decides what a human sees, so the cap sits there; the
        // parser additionally caps its own array, so the memory is bounded as well.
        const references = 2000;
        const score = makeScore([makeNote('P', 0, 64)]);
        const map = makeMap([makeDef('fig', { frameLength: { value: 50, domain: 'relative' } })]);
        map.addOrnamentV3({
          date: 0,
          nameRef: 'fig',
          noteid: '#P',
          // every reference resolves to nothing, and the brackets keep it on the v3 path
          noteOrder: `[ ${Array.from({ length: references }, (_, i) => `#ghost${String(i)}`).join(' ')} ]`,
          notes: [],
          id: 'ornNoisy',
        });

        const logged: string[] = [];
        sink = collectInto(logged);
        try {
          map.renderOrnamentationToMap(score, reporting());
        } finally {
          sink = discard;
        }

        // 2001 diagnostics in the array: one per unresolvable reference, plus the one saying
        // the chord lost every reference it had. Twenty are printed and 1981 are counted.
        const unresolved = logged.filter((line) => line.includes('neither a pool note'));
        expect(unresolved).toHaveLength(20);
        expect(logged.find((line) => line.includes('further diagnostics'))).toContain(
          `and ${String(references + 1 - 20)} further diagnostics about the same value`,
        );
        expect(logged.length).toBeLessThan(30);
      },
      TIMEOUT,
    );
  });

  describe('the note-generation gate (D6)', () => {
    /** Whether the `<ornament>` written `xml` generates notes. */
    const generates = (xml: string) =>
      generatesNotesOf(
        readElement(rootOf(xml.replace('<ornament', `<ornament xmlns="${NS}"`)), 'ornament'),
      );

    it('fires on a note pool', () => {
      expect(generates('<ornament><note xml:id="n1" interval.chromatic="1"/></ornament>')).toBe(
        true,
      );
    });

    it('does not fire on a pool of unusable notes only', () => {
      expect(generates('<ornament><note interval.chromatic="1"/></ornament>')).toBe(false);
    });

    it('does not fire on noteid alone: an arpeggio may name its principal', () => {
      expect(generates('<ornament noteid="#p" note.order="#p #q"/>')).toBe(false);
    });

    it('fires on a repetitions attribute, even when it is the default 0', () => {
      expect(generates('<ornament repetitions="0"/>')).toBe(true);
    });

    it('fires on the grouping and repeat tokens of note.order', () => {
      for (const order of ['|: #a :|', '[ #a #b ]', '#a :|: #b', '#a | #b'])
        expect(generates(`<ornament note.order="${order}"/>`)).toBe(true);
    });

    it('does not fire on any v2 note.order', () => {
      for (const order of ['#a #b #c', 'ascending pitch', 'descending pitch', '#a'])
        expect(generates(`<ornament note.order="${order}"/>`)).toBe(false);
    });

    it('leaves a v2 ornament on the v2 path — markers, not notes', () => {
      // the reference fixture's arpeggio over a triad: three notes in, three notes out, each
      // carrying ornament.date.offset −22 / 0 / +22 and no generated note anywhere
      const score = makeScore([makeNote('a', 0, 60), makeNote('b', 0, 64), makeNote('c', 0, 67)]);
      const map = makeMap([makeDef('arpeggio', { v2FrameStart: -22, v2FrameLength: 44 })]);
      map.addOrnamentV2(0, 'arpeggio', 1.0, ['a', 'b', 'c'], 'orn1');
      map.renderOrnamentationToMap(score, reporting());
      const notes = noteEntriesOf(score);
      expect(notes).toHaveLength(3);
      expect(notes.map((note) => attributeOf(note, 'ornament.date.offset'))).toEqual([
        '-22',
        '0',
        '22',
      ]);
      expect(notes.every((note) => attributeOf(note, 'ornament.generated') === null)).toBe(true);
    });
  });

  describe('a v3 frame over score notes', () => {
    const ticks = (value: number): TemporalValue => ({ value, domain: 'ticks' });
    const ms = (value: number): TemporalValue => ({ value, domain: 'milliseconds' });

    /** A triad at 0: `a` 720 ticks long, `b` 1440, `c` 360. */
    const triad = () =>
      makeScore([makeNote('a', 0, 60, 720), makeNote('b', 0, 64, 1440), makeNote('c', 0, 67, 360)]);

    const render = (def: Def, ornament: { noteOrder: string; noteid?: string }) => {
      const score = triad();
      const map = makeMap([def]);
      map.addOrnamentV3({ date: 0, nameRef: def.name, ...ornament });
      map.renderOrnamentationToMap(score, reporting());
      return (name: string) => noteEntriesOf(score).map((entry) => attributeOf(entry, name));
    };

    it('spreads a keyword order as its v2 twin does', () => {
      // −22 + (i / 2) · 44 for i = 0, 1, 2
      const marker = render(makeDef('arp', { frameOffset: ticks(-22), frameLength: ticks(44) }), {
        noteOrder: 'descending pitch',
      });
      expect(marker('ornament.date.offset')).toEqual(['22', '0', '-22']);
    });

    it('measures % against the first note of the order when there is no noteid', () => {
      // `c` comes first, 360 ticks: 50% is 180, so 0 / 90 / 180
      const marker = render(makeDef('arp', { frameLength: { value: 50, domain: 'relative' } }), {
        noteOrder: '#c #a #b',
      });
      expect(marker('ornament.date.offset')).toEqual(['90', '180', '0']);
    });

    it('measures % against the noteid note', () => {
      // `b` is the principal, 1440 ticks: 50% is 720, so 0 / 360 / 720
      const marker = render(makeDef('arp', { frameLength: { value: 50, domain: 'relative' } }), {
        noteOrder: '#c #a #b',
        noteid: '#b',
      });
      expect(marker('ornament.date.offset')).toEqual(['360', '720', '0']);
    });

    it('anchors an end-aligned tick frame at the principal end', () => {
      // `a` is the principal, 720 ticks; a 120-tick frame ends there: 600 / 660 / 720
      const def = makeDef('arp', { frameLength: ticks(120), alignment: 'at end' });
      const marker = render(def, { noteOrder: 'ascending pitch' });
      expect(marker('ornament.date.offset')).toEqual(['600', '660', '720']);
    });

    it('writes a millisecond frame as the v2 millisecond markers', () => {
      const def = makeDef('arp', { frameOffset: ms(-30), frameLength: ms(60) });
      const marker = render(def, { noteOrder: 'ascending pitch' });
      expect(marker('ornament.milliseconds.date.offset')).toEqual(['-30', '0', '30']);
      expect(marker('ornament.date.offset')).toEqual([null, null, null]);
    });

    it('measures an end-aligned millisecond frame from the end', () => {
      // the frame closes at the end: −60 / −30 / 0 from it
      const def = makeDef('arp', { frameLength: ms(60), alignment: 'at end' });
      const marker = render(def, { noteOrder: 'ascending pitch' });
      expect(marker('ornament.milliseconds.fromend.offset')).toEqual(['-60', '-30', '0']);
    });
  });

  describe('key signature reading (D8)', () => {
    /** A part's `keySignatureMap` holding one key signature of `accidentals` at `date`. */
    const keySignatureMap = (accidentals: number[], date = 0) => {
      const values = accidentals.map((value) => `<accidental value="${String(value)}"/>`);
      return `<keySignatureMap><keySignature date="${String(date)}">${values.join('')}</keySignature></keySignatureMap>`;
    };

    it('resolves interval.diatonic against it', () => {
      // D major (two sharps, scale pitch classes 1 2 4 6 7 9 11). Principal F♯ = 66,
      // one diatonic step up ⇒ G = 67 (research: the worked example in resolveDiatonicPitch).
      const score = makeScore([makeNote('P', 0, 66)], keySignatureMap([1, 1]));
      const map = makeMap([makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #P',
        notes: [poolNote('n1', { kind: 'diatonic', value: 1 })],
      });
      map.renderOrnamentationToMap(score, reporting());
      expect(notesOf(score).map((note) => note.pitch)).toEqual([67, 66]);
    });
  });

  /**
   * A *global* `ornamentationMap` reaches across parts — that is what it is for — and it runs
   * in `Performance`'s global stage, before any part has been through
   * `collectPartMaps`/`seedPerformance`. Both facts change what the renderer
   * must do, and neither is exercised by the per-part tests above.
   */
  describe('a global ornamentation map (Performance’s global stage)', () => {
    /** The attribute `name` of every note of `score`, in map order. */
    const partNotes = (score: Score, name: string) =>
      noteEntriesOf(score).map((note) => attributeOf(note, name));

    it('puts each ornament’s notes into the part its principal lives in', () => {
      // Two parts, one global map, one ornament per part. Frame 100% over each principal
      // (duration 1440), two slots, intensity 1 ⇒ onsets 0 and 1440 in each part.
      const partA = makeScore([makeNote('a1', 0, 60)]);
      const partB = makeScore([makeNote('b1', 0, 72)]);
      const map = makeMap(
        [makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })],
        'global',
      );
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#a1',
        noteOrder: '#n1 #a1',
        notes: [poolNote('n1', chromatic(1))],
        id: 'ornA',
      });
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#b1',
        noteOrder: '#n1 #b1',
        notes: [poolNote('n1', chromatic(-1))],
        id: 'ornB',
      });

      map.renderToParts([partA, partB]);

      // Part A keeps only its own ornament's notes, and part B only its own: nothing was
      // funnelled into the first map. 61/60 in A (principal 60, n1 = +1), 71/72 in B.
      expect(partNotes(partA, 'midi.pitch')).toEqual(['61', '60']);
      expect(partNotes(partB, 'midi.pitch')).toEqual(['71', '72']);
      expect(partNotes(partA, 'ornament.ref')).toEqual(['ornA', 'ornA']);
      expect(partNotes(partB, 'ornament.ref')).toEqual(['ornB', 'ornB']);
      expect(partNotes(partA, 'ornament.anchor')).toEqual(['a1', 'a1']);
      expect(partNotes(partB, 'ornament.anchor')).toEqual(['b1', 'b1']);
      expect(partNotes(partA, 'ornament.slot')).toEqual(['0', '1']);
      expect(partNotes(partB, 'ornament.slot')).toEqual(['0', '1']);
      expect(partNotes(partA, 'xml:id')[1]).toBe('a1');
      expect(partNotes(partB, 'xml:id')[1]).toBe('b1');
    });

    it('writes no performance attributes when the principal has none yet', () => {
      // The global stage runs before seedPerformance, so a principal has `date`
      // and `duration` but no `.perf` anything. A generated note must not invent them —
      // date.end.perf above all, which nothing downstream would ever correct.
      const part = makeScore(['<note xml:id="p1" date="0" midi.pitch="64" duration="1440"/>']);
      const map = makeMap(
        [makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })],
        'global',
      );
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#p1',
        noteOrder: '#n1 #p1',
        notes: [poolNote('n1', chromatic(1))],
      });

      map.renderToParts([part]);

      const notes = noteEntriesOf(part);
      expect(notes).toHaveLength(2);
      for (const note of notes) {
        expect(attributeOf(note, 'date.end.perf')).toBeNull();
        expect(attributeOf(note, 'date.perf')).toBeNull();
        expect(attributeOf(note, 'duration.perf')).toBeNull();
        // the symbolic attributes are all there, which is what D13 requires
        expect(attributeOf(note, 'date')).not.toBeNull();
        expect(attributeOf(note, 'duration')).not.toBeNull();
        expect(attributeOf(note, 'midi.pitch')).not.toBeNull();
      }
      expect(partNotes(part, 'date')).toEqual(['0', '1440']);
    });
  });

  describe('provenance attributes on generated notes', () => {
    const renderTrill = () => {
      // "#P |: #n1 #P :|" with repetitions 1 on principal P (64, date 0, duration 1440):
      // slot 0 is the authored leading #P (no pass), then the group twice ⇒ n1 P n1 P with
      // passes 0 0 1 1. The landing rule does not fire (the group opens on n1, not on the
      // principal's pitch), and dedup collapses nothing — 64 then 65 are distinct.
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([makeDef('trill', { frameLength: { value: 100, domain: 'relative' } })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'trill',
        noteid: '#P',
        noteOrder: '#P |: #n1 #P :|',
        repetitions: 1,
        notes: [poolNote('n1', chromatic(1))],
        id: 'ornT',
      });
      map.renderOrnamentationToMap(score, reporting());
      return notesOf(score);
    };

    it('names the note.order token each note resolved from', () => {
      expect(renderTrill().map((note) => note.source)).toEqual(['P', 'n1', 'P', 'n1', 'P']);
    });

    it('numbers the slots of the final expanded sequence from 0', () => {
      expect(renderTrill().map((note) => note.slot)).toEqual(['0', '1', '2', '3', '4']);
    });

    it('stamps the repetition pass only on notes from the repeat group', () => {
      expect(renderTrill().map((note) => note.pass)).toEqual([null, '0', '0', '1', '1']);
    });

    it("anchors every generated note to the principal's original id", () => {
      expect(renderTrill().map((note) => note.anchor)).toEqual(['P', 'P', 'P', 'P', 'P']);
    });

    it('anchors even when note.order never names the principal and no leftover survives', () => {
      // the join the anchor exists for: the id P appears on no note's xml:id afterwards
      // (the expansion never resolved anything from the principal, so the heir is the first
      // generated note — but every note still points home through ornament.anchor)
      const score = makeScore([makeNote('P', 0, 64)]);
      const map = makeMap([makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #n2',
        notes: [poolNote('n1', chromatic(1)), poolNote('n2', chromatic(2))],
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      expect(notes.map((note) => note.pitch)).toEqual([65, 66]);
      expect(notes.map((note) => note.anchor)).toEqual(['P', 'P']);
    });

    it('carries no anchor when the ornament has no principal (D7 step 3)', () => {
      const score = makeScore([makeNote('a', 0, 60)]);
      const map = makeMap([
        makeDef('fig', {
          frameOffset: { value: 0, domain: 'ticks' },
          frameLength: { value: 480, domain: 'ticks' },
        }),
      ]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteOrder: '#n1 #n2',
        notes: [
          poolNote('n1', { kind: 'midi', value: 72 }),
          poolNote('n2', { kind: 'midi', value: 74 }),
        ],
      });
      map.renderOrnamentationToMap(score, reporting());
      const generated = notesOf(score).filter((note) => note.generated === 'true');
      expect(generated).toHaveLength(2);
      expect(generated.map((note) => note.anchor)).toEqual([null, null]);
      // the rest of the family is still written — only the anchor needs a principal
      expect(generated.map((note) => note.source)).toEqual(['n1', 'n2']);
      expect(generated.map((note) => note.slot)).toEqual(['0', '1']);
    });

    it('does not let a second ornament inherit the first one’s provenance', () => {
      // the principal of the second ornament is a plain score note that the first never
      // touched, so nothing stale can reach it; the guard is that a generated note's copy
      // source never carries ornament.* through (NOT_INHERITED)
      //
      // `ornament.carved` is in the stale set too. Within a single render it cannot be on a
      // principal — createChords copies before carve marks — but a principal read back from an
      // already augmented MSM (the second performance of one document, the same scenario the
      // `milliseconds.*` entries exist for) does arrive carrying the mark, and without the
      // entry every note generated from it would claim to be a carved head.
      const first = makeNote('P', 0, 64, 1440, 100, {
        'ornament.generated': 'true',
        'ornament.carved': 'true',
        'ornament.ref': 'stale',
        'ornament.anchor': 'staleAnchor',
        'ornament.slot': '9',
        'ornament.pass': '9',
      });
      const score = makeScore([first]);
      const map = makeMap([makeDef('fig', { frameLength: { value: 100, domain: 'relative' } })]);
      map.addOrnamentV3({
        date: 0,
        nameRef: 'fig',
        noteid: '#P',
        noteOrder: '#n1 #P',
        notes: [poolNote('n1', chromatic(1))],
        id: 'fresh',
      });
      map.renderOrnamentationToMap(score, reporting());
      const notes = notesOf(score);
      expect(notes.map((note) => note.ref)).toEqual(['fresh', 'fresh']);
      expect(notes.map((note) => note.anchor)).toEqual(['P', 'P']);
      expect(notes.map((note) => note.slot)).toEqual(['0', '1']);
      expect(notes.map((note) => note.pass)).toEqual([null, null]);
      expect(notes.map((note) => note.carved)).toEqual([null, null]);
    });
  });
});
