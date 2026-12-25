/**
 * `perform` end to end on records: what it leaves alone, what it does with no map of a kind, the
 * global maps and their reach into the parts, and the order of its stages.
 */
import { describe, it, expect, vi } from 'vitest';
import type { Element } from '../../../src/xml/XomTypes.js';
import type { RenderOptions } from '../../../src/mpm/RenderOptions.js';
import { writeMsm } from '../../../src/msm/record/xml.js';
import { perform } from '../../../src/mpm/render/perform.js';
import { msmReadOf, performanceOf, performedText } from '../../support/perform.js';
import { rootOf } from '../../support/xom.js';

// One entry per run of the asynchrony or imprecision pass over a table, or per imprecision pass
// skipped for a missing map, in the order the render runs them ("stage order" below).
const passes = vi.hoisted((): string[] => []);
vi.mock('../../../src/mpm/render/asynchrony.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/mpm/render/asynchrony.js')>();
  return {
    ...actual,
    renderAsynchrony: (...args: Parameters<typeof actual.renderAsynchrony>) => {
      passes.push('asynchrony');
      return actual.renderAsynchrony(...args);
    },
  };
});
vi.mock('../../../src/mpm/render/imprecision.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/mpm/render/imprecision.js')>();
  return {
    ...actual,
    renderImprecision: (...args: Parameters<typeof actual.renderImprecision>) => {
      passes.push('imprecision');
      return actual.renderImprecision(...args);
    },
    skipImprecision: (...args: Parameters<typeof actual.skipImprecision>) => {
      passes.push('imprecision skipped');
      actual.skipImprecision(...args);
    },
  };
});

const MPM_NS = 'http://www.cemfi.de/mpm/ns/1.0';

/** An MSM part: its attributes, its `<dated>` maps before the score, and its score's notes. */
interface PartText {
  readonly attributes: string;
  readonly maps?: string;
  readonly notes: string;
}

/** A note of id `id` dated `date`, a quarter long at 720 ppq, carrying `extra` attributes. */
const note = (id: string, date: number, pitch = 60, extra = ''): string =>
  `<note xml:id="${id}" date="${String(date)}" duration="720" midi.pitch="${String(pitch)}"${extra}/>`;

/** The MSM of `parts` at `ppq`, its global `<dated>` holding `globalMaps`. */
function msmText(parts: readonly PartText[], globalMaps = '', ppq = 720): string {
  return (
    `<msm title="Test" xml:id="msm-id" pulsesPerQuarter="${String(ppq)}"><global><header/>` +
    `<dated>${globalMaps}</dated></global>${parts
      .map(
        ({ attributes, maps = '', notes }) =>
          `<part ${attributes}><header/><dated>${maps}<score>${notes}</score></dated></part>`,
      )
      .join('')}</msm>`
  );
}

const PIANO = 'name="Piano" number="1" midi.channel="0" midi.port="0"';

/** One part with notes n1 at 0 and n2 at `ppq`; `extra` goes on n2. */
const oneNotePair = (ppq = 720, extra = ''): string =>
  msmText(
    [
      {
        attributes: PIANO,
        notes:
          `<note xml:id="n1" date="0" duration="${String(ppq)}" midi.pitch="60"/>` +
          `<note xml:id="n2" date="${String(ppq)}" duration="${String(ppq)}" midi.pitch="61"${extra}/>`,
      },
    ],
    '',
    ppq,
  );

/** An MPM part: its attributes and its `<dated>` maps. */
interface MpmPartText {
  readonly attributes: string;
  readonly maps?: string;
}

/** The MPM of one performance `P` at 720 ppq: its global maps, and its parts. */
function mpmText(
  globalMaps: string,
  parts: readonly MpmPartText[] = [{ attributes: PIANO }],
): string {
  return (
    `<mpm xmlns="${MPM_NS}"><performance name="P" pulsesPerQuarter="720"><global><header/>` +
    `<dated>${globalMaps}</dated></global>${parts
      .map(
        ({ attributes, maps = '' }) => `<part ${attributes}><header/><dated>${maps}</dated></part>`,
      )
      .join('')}</performance></mpm>`
  );
}

/** The `<note>`s of the score of part `index` of the performed MSM `text`. */
function scoreNotes(text: string, index = 0): Element[] {
  const part = rootOf(text).getChildElements('part').get(index);
  const score = part.getFirstChildElement('dated')?.getFirstChildElement('score');
  if (score === null || score === undefined) throw new Error('the part has no score');
  return score.getChildElements('note').toArray();
}

/** `name` of `element`, read as a number; NaN where it is absent. */
const num = (element: Element | null | undefined, name: string): number =>
  parseFloat(element?.getAttributeValue(name) ?? 'NaN');

/** `attribute` of every note of part `index` of the performed `text`. */
const column = (text: string, attribute: string, index = 0): number[] =>
  scoreNotes(text, index).map((n) => num(n, attribute));

describe('perform', () => {
  it('returns a new record and leaves the one it was given as it was', () => {
    const msm = msmReadOf(oneNotePair());
    const before = writeMsm(msm.record, msm.layout);
    const performed = perform(performanceOf(mpmText('')), msm.record);
    expect(performed).not.toBe(msm.record);
    expect(writeMsm(msm.record, msm.layout)).toBe(before);
    expect(before).not.toContain('milliseconds.date');
  });

  it('converts the MSM to the performance’s resolution', () => {
    const performed = performedText(oneNotePair(360), mpmText(''));
    expect(rootOf(performed).getAttributeValue('pulsesPerQuarter')).toBe('720');
    expect(column(performed, 'date')).toEqual([0, 720]);
  });

  it('gives every note a velocity of 100 when there is no dynamicsMap', () => {
    expect(column(performedText(oneNotePair(), mpmText('')), 'velocity')).toEqual([100, 100]);
  });

  it('maps ticks to milliseconds one to one when there is no tempoMap', () => {
    const performed = performedText(oneNotePair(), mpmText(''));
    expect(column(performed, 'milliseconds.date')).toEqual([0, 720]);
    expect(column(performed, 'milliseconds.date.end')).toEqual([720, 1440]);
  });

  it('still performs a part no MPM part corresponds to, under the global maps alone', () => {
    const performed = performedText(oneNotePair(), mpmText('', []));
    expect(column(performed, 'milliseconds.date')).toEqual([0, 720]);
    expect(column(performed, 'velocity')).toEqual([100, 100]);
  });

  it('times the entries of the global maps too', () => {
    const msm = msmText(
      [{ attributes: PIANO, notes: note('n1', 0) }],
      '<markerMap><marker date="720" message="m"/></markerMap>',
    );
    const marker = rootOf(performedText(msm, mpmText('')))
      .getFirstChildElement('global')
      ?.getFirstChildElement('dated')
      ?.getFirstChildElement('markerMap')
      ?.getFirstChildElement('marker');
    expect(num(marker, 'date.perf')).toBe(720);
    expect(num(marker, 'milliseconds.date')).toBe(720);
  });

  it('passes over an MSM part that has no <dated>', () => {
    const msm = msmText([{ attributes: PIANO, notes: note('n1', 0) }]).replace(
      '</msm>',
      '<part name="Ghost" number="2" midi.channel="1" midi.port="0"><header/></part></msm>',
    );
    const performed = performedText(msm, mpmText(''));
    expect(column(performed, 'milliseconds.date')).toEqual([0]);
    expect(rootOf(performed).getChildElements('part').get(1).toXML()).toBe(
      '<part name="Ghost" number="2" midi.channel="1" midi.port="0"><header /></part>',
    );
  });

  it('shifts every part and the global pedal map by a global asynchronyMap', () => {
    const msm = msmText(
      [
        { attributes: PIANO, notes: note('n1', 0) + note('n2', 720) },
        {
          attributes: 'name="Violin" number="2" midi.channel="1" midi.port="0"',
          notes: note('v1', 720),
        },
      ],
      '<pedalMap><pedal date="0" state="on"/><pedal date="720" state="off"/></pedalMap>',
    );
    const performed = performedText(
      msm,
      mpmText('<asynchronyMap><asynchrony date="0" milliseconds.offset="25"/></asynchronyMap>'),
    );
    expect(column(performed, 'milliseconds.date')).toEqual([25, 745]);
    expect(column(performed, 'milliseconds.date', 1)).toEqual([745]);
    const pedals = rootOf(performed)
      .getFirstChildElement('global')
      ?.getFirstChildElement('dated')
      ?.getFirstChildElement('pedalMap')
      ?.getChildElements('pedal')
      .toArray()
      .map((pedal) => num(pedal, 'milliseconds.date'));
    expect(pedals).toEqual([25, 745]);
  });
});

// meico leaves out the whole map for a broken date, and aborts for most other broken numbers.
describe('a broken number', () => {
  const tempo = (attributes: string): string => `<tempo ${attributes}/>`;
  const tempoMap = (...tempos: readonly string[]): string =>
    `<tempoMap>${tempos.join('')}</tempoMap>`;
  /** The onsets of the two notes, and what the render reports. */
  const rendered = (
    mpm: string,
    msm = oneNotePair(),
  ): { onsets: readonly number[]; reports: readonly string[] } => {
    const reports: string[] = [];
    const text = performedText(msm, mpm, { onDiagnostic: (message) => reports.push(message) });
    return { onsets: column(text, 'milliseconds.date'), reports };
  };
  const SIXTY = tempo('date="0" bpm="60" beatLength="0.25"');

  it.each([
    ['date', 'date="0x" bpm="30" beatLength="0.25"'],
    ['beatLength', 'date="0" bpm="30" beatLength="x"'],
  ])('in a @%s its instruction needs skips that instruction alone, reported', (name, broken) => {
    const { onsets, reports } = rendered(mpmText(tempoMap(SIXTY, tempo(broken))));
    expect(onsets).toEqual([0, 1000]);
    expect(reports).toEqual([
      expect.stringMatching(
        new RegExp(`^No usable ${name} in <tempo .*bpm="30".*The instruction is skipped\\.$`),
      ),
    ]);
  });

  it('in an attribute its instruction can do without reads as absent, reported', () => {
    const { onsets, reports } = rendered(
      mpmText(tempoMap(tempo('date="0" bpm="60" beatLength="0.25" meanTempoAt="half"'))),
    );
    expect(onsets).toEqual([0, 1000]);
    expect(reports).toEqual([
      expect.stringMatching(/^Cannot read meanTempoAt="half" in <tempo .*It is read as absent\.$/),
    ]);
  });

  // [knowledge] meico's MEI import writes a tempo without @beatLength, and it performs.
  it('is not a missing one: a tempo without @beatLength takes effect, unreported', () => {
    const { onsets, reports } = rendered(
      mpmText(
        tempoMap(SIXTY, tempo('date="0" bpm="30"'), tempo('date="720" bpm="60" beatLength="0.25"')),
      ),
    );
    expect(onsets).toEqual([0, 600]);
    expect(reports).toEqual([]);
  });

  it('leaves the part’s own map in force where every instruction in it is skipped', () => {
    const part = [
      { attributes: PIANO, maps: tempoMap(tempo('date="abc" bpm="30" beatLength="0.25"')) },
    ];
    expect(rendered(mpmText(tempoMap(SIXTY), part)).onsets).toEqual([0, 600]);
  });

  it.each(['720.0', 'lots', '0', '-1'])(
    'in the performance’s @pulsesPerQuarter, %j, is read as 720',
    (ppq) => {
      const mpm = mpmText(tempoMap(SIXTY)).replace(
        /pulsesPerQuarter="[^"]*"/,
        `pulsesPerQuarter="${ppq}"`,
      );
      const { onsets, reports } = rendered(mpm);
      expect(onsets).toEqual([0, 1000]);
      expect(reports).toHaveLength(ppq === '720.0' ? 0 : 1);
    },
  );

  it('in an MSM entry leaves that entry untimed and the rest as they would be', () => {
    const marked = (date: string): string =>
      oneNotePair().replace(
        '<score>',
        `<pedalMap><pedal date="${date}"/><pedal date="720"/></pedalMap><score>`,
      );
    const reports: string[] = [];
    const text = performedText(marked('720x'), mpmText(''), {
      onDiagnostic: (message) => reports.push(message),
    });
    const pedals = rootOf(text)
      .getFirstChildElement('part')
      ?.getFirstChildElement('dated')
      ?.getFirstChildElement('pedalMap')
      ?.getChildElements()
      .toArray()
      .map((pedal) => num(pedal, 'milliseconds.date'));
    expect(pedals?.toSorted()).toEqual([720, NaN]);
    expect(reports).toEqual([
      'Cannot read date="720x" in <pedal date="720x" />. It is read as absent.',
    ]);
  });
});

describe('an MPM part without a whole number, channel or port', () => {
  const slow = '<tempoMap><tempo date="0" bpm="30" beatLength="0.25"/></tempoMap>';
  const rendered = (attributes: string): { onsets: number[]; reports: string[] } => {
    const reports: string[] = [];
    const text = performedText(oneNotePair(), mpmText('', [{ attributes, maps: slow }]), {
      onDiagnostic: (message) => reports.push(message),
    });
    return { onsets: column(text, 'milliseconds.date'), reports };
  };

  it.each([PIANO, PIANO.replace('number="1"', 'number="1.0"')])(
    'performs its MSM part where all three are whole: %s',
    (attributes) => {
      expect(rendered(attributes)).toEqual({ onsets: [0, 2000], reports: [] });
    },
  );

  it.each([
    [
      PIANO.replace('number="1"', 'number="1.5"'),
      'Cannot read part/@number: "1.5" is not an integer',
    ],
    [
      PIANO.replace('channel="0"', 'channel=""'),
      'Cannot read part/@midi.channel: "" is not an integer',
    ],
    [PIANO.replace(' midi.port="0"', ''), 'Missing part/@midi.port'],
  ])('performs nothing, reported: %s', (attributes, reason) => {
    const { onsets, reports } = rendered(attributes);
    expect(onsets).toEqual([0, 720]);
    expect(reports).toContain(`${reason}. The part is not performed.`);
  });
});

// meico's `Performance.renderMillisecondsModifiersToMap`, which a part runs only where an
// ornamentationMap is in effect for it.
describe('ornament millisecond offsets', () => {
  const ORNAMENTATION = '<ornamentationMap/>';
  const withOrnamentation = mpmText('', [{ attributes: PIANO, maps: ORNAMENTATION }]);

  // Java parity (OrnamentationMap.java:477-509): without ornament.noteoff.shift the note END
  // does not move; only the onset shifts, altering the effective duration.
  it('shifts the onset and keeps the end where there is no noteoff shift', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50"'),
      withOrnamentation,
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date')).toBe(670);
    expect(num(scoreNotes(performed)[1], 'milliseconds.date.end')).toBe(1440);
  });

  it('shifts the end along with the onset where ornament.noteoff.shift is set', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50" ornament.noteoff.shift="true"'),
      withOrnamentation,
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date.end')).toBe(1390);
  });

  it('ends a note an absolute ornament.milliseconds.duration after its shifted onset', () => {
    const performed = performedText(
      oneNotePair(
        720,
        ' ornament.milliseconds.date.offset="-50" ornament.milliseconds.duration="100"',
      ),
      withOrnamentation,
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date')).toBe(670);
    expect(num(scoreNotes(performed)[1], 'milliseconds.date.end')).toBe(770);
  });

  it('leaves a note without an offset alone', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50"'),
      withOrnamentation,
    );
    expect(num(scoreNotes(performed)[0], 'milliseconds.date')).toBe(0);
    expect(num(scoreNotes(performed)[0], 'milliseconds.date.end')).toBe(720);
  });

  it('applies no offset where no ornamentationMap is in effect', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50"'),
      mpmText(''),
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date')).toBe(720);
  });
});

// Per Performance.java, the global ornamentationMap applies to every MSM part whose MPM part has
// no ornamentationMap of its own; the MSM part is found by number, then name, then channel and
// port, as meico's `Msm.getPart` finds it.
describe('a global ornamentationMap', () => {
  const ORNAMENTATION = '<ornamentationMap/>';
  const VIOLIN = 'name="Violin" number="2" midi.channel="1" midi.port="0"';

  it('performs as usual where it holds nothing', () => {
    expect(
      column(performedText(oneNotePair(), mpmText(ORNAMENTATION)), 'milliseconds.date'),
    ).toEqual([0, 720]);
  });

  it('applies to a part that has no ornamentationMap of its own', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50"'),
      mpmText(ORNAMENTATION),
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date')).toBe(670);
  });

  it('applies where the performance has no parts', () => {
    const performed = performedText(
      oneNotePair(720, ' ornament.milliseconds.date.offset="-50"'),
      mpmText(ORNAMENTATION, []),
    );
    expect(num(scoreNotes(performed)[1], 'milliseconds.date')).toBe(670);
  });

  /**
   * The onsets of a chord at 720 in each of two MSM parts, under a global map that spreads every
   * chord over 80 ms, where the MPM part `pianoAttributes` brings an ornamentationMap of its own.
   */
  function spread(pianoAttributes: string): { piano: number[]; violin: number[] } {
    const chord = (id: string) => note(`${id}a`, 720, 60) + note(`${id}b`, 720, 64);
    const msm = msmText([
      { attributes: PIANO, notes: chord('p') },
      { attributes: VIOLIN, notes: chord('v') },
    ]);
    const mpm = mpmText(
      '<ornamentationMap><style date="0.0" name.ref="s"/>' +
        '<ornament date="720.0" name.ref="spread"/></ornamentationMap>',
      [{ attributes: pianoAttributes, maps: ORNAMENTATION }, { attributes: VIOLIN }],
    ).replace(
      '<global><header/>',
      '<global><header><ornamentationStyles><styleDef name="s"><ornamentDef name="spread">' +
        '<temporalSpread frame.start="-40.0" frameLength="80.0" time.unit="milliseconds"/>' +
        '</ornamentDef></styleDef></ornamentationStyles></header>',
    );
    const performed = performedText(msm, mpm);
    return {
      piano: column(performed, 'milliseconds.date', 0),
      violin: column(performed, 'milliseconds.date', 1),
    };
  }

  it('leaves out a part that brings its own map, and reaches every other', () => {
    const { piano, violin } = spread(PIANO);
    expect(piano).toEqual([720, 720]);
    expect(violin).not.toEqual([720, 720]);
  });

  it.each([
    ['its number', 'name="Other" number="1" midi.channel="9" midi.port="9"'],
    ['its name, where no number matches', 'name="Piano" number="7" midi.channel="9" midi.port="9"'],
    [
      'its channel and port, where neither number nor name matches',
      'name="Other" number="7" midi.channel="0" midi.port="0"',
    ],
  ])('finds the MSM part an MPM part shadows by %s', (_how, attributes) => {
    expect(spread(attributes).piano).toEqual([720, 720]);
  });

  it('reaches a part no MPM part with a map of its own shadows', () => {
    const { piano, violin } = spread('name="Other" number="7" midi.channel="9" midi.port="9"');
    expect(piano).toEqual(violin);
    expect(piano).not.toEqual([720, 720]);
  });
});

/**
 * Edges of `perform`'s stage order, each found by breaking the order on purpose and watching the
 * suite stay green. The byte-equivalence gate cannot see them: no fixture holds a `<pedal>`, the
 * imprecision fixtures are compared with the attributes imprecision touches filtered out, and
 * no fixture sets `subNoteDynamics`. Each test states an invariant rather than a recorded number.
 */
describe('stage order', () => {
  /** `count` parts with identical notes, so any difference between them is not the music. */
  function partsMsm(count: number, globalMaps = '', partMaps = ''): string {
    return msmText(
      Array.from({ length: count }, (_, p) => ({
        attributes: `name="Part${String(p + 1)}" number="${String(p + 1)}" midi.channel="${String(p)}" midi.port="0"`,
        maps: partMaps,
        notes: [0, 1, 2, 3].map((i) => note(`p${String(p)}n${String(i)}`, i * 720)).join(''),
      })),
      globalMaps,
    );
  }

  /** Global imprecision maps in the domains named, none seeded, so `options.seed` governs. */
  const imprecise = (...domains: string[]): string =>
    mpmText(
      domains
        .map(
          (domain) =>
            `<imprecisionMap.${domain}><distribution.uniform date="0" limit.lower="-30" ` +
            `limit.upper="30"/></imprecisionMap.${domain}>`,
        )
        .join(''),
      [],
    );

  const seeded = (msm: string, mpm: string, options: RenderOptions = { seed: 7 }) =>
    performedText(msm, mpm, options);

  it('gives two identical parts different imprecision offsets', () => {
    // `ctx.streamOrdinal` counts imprecision calls across the whole render, and `deriveSeed`
    // folds it into the seed: reset it per part, and these two parts come out shaken alike.
    const performed = seeded(partsMsm(2), imprecise('timing'));
    expect(column(performed, 'milliseconds.date', 0)).not.toEqual(
      column(performed, 'milliseconds.date', 1),
    );
  });

  it('leaves a part unaffected by the parts that come after it', () => {
    expect(column(seeded(partsMsm(2), imprecise('timing')), 'milliseconds.date', 0)).toEqual(
      column(seeded(partsMsm(1), imprecise('timing')), 'milliseconds.date', 0),
    );
  });

  it('renders the same bytes twice for the same seed', () => {
    const render = () => seeded(partsMsm(2), imprecise('timing', 'dynamics'), { seed: 99 });
    expect(render()).toBe(render());
  });

  it('runs the timing imprecision pass before the other three domains', () => {
    // The four domains advance the same counter, so timing, first among them, cannot depend on
    // whether the other three are there. Only the first part: from the second on, the extra
    // domains of the parts before it have advanced the counter.
    expect(
      column(
        seeded(partsMsm(2), imprecise('timing', 'dynamics', 'toneduration', 'tuning')),
        'milliseconds.date',
        0,
      ),
    ).toEqual(column(seeded(partsMsm(2), imprecise('timing')), 'milliseconds.date', 0));
  });

  it('runs the millisecond passes in the reference order', () => {
    // Asynchrony and imprecision do not commute: an imprecision draw is indexed on the note's
    // millisecond date. Asynchrony runs on the maps the MSM has; imprecision runs, and takes
    // its stream ordinal, whether or not the map is there.
    const msm = partsMsm(1, '<pedalMap><pedal date="0"/><pedal date="720"/></pedalMap>');
    const mpm = mpmText(
      '<asynchronyMap><asynchrony date="0" milliseconds.offset="25"/></asynchronyMap>' +
        '<imprecisionMap.timing><distribution.uniform date="0" limit.lower="-30" ' +
        'limit.upper="30"/></imprecisionMap.timing>',
      [],
    );
    passes.length = 0;
    seeded(msm, mpm);
    expect(passes).toEqual([
      'asynchrony', // the global pedalMap
      'imprecision', //  "     "     "
      'imprecision skipped', // the part has no pedalMap, but takes its stream ordinal
      // no channelVolumeMap or positionMap: the MPM has no dynamics or movement to make them
      'asynchrony', // the score
      'imprecision', // the score, last of all
    ]);
  });

  it('accentuates a part that has no timeSignatureMap against the global one', () => {
    // Same notes, same pattern, different global time signature: the beat each note falls on
    // changes, so the accentuation does. Ignore the fallback and both come out alike.
    const velocities = (numerator: string) =>
      column(
        performedText(
          partsMsm(
            1,
            `<timeSignatureMap><timeSignature date="0.0" numerator="${numerator}" denominator="4"/></timeSignatureMap>`,
          ),
          mpmText(
            '<metricalAccentuationMap><style date="0.0" name.ref="s"/>' +
              '<accentuationPattern date="0.0" name.ref="p" scale="1.0" loop="true" stickToMeasures="true"/>' +
              '</metricalAccentuationMap>',
            [],
          ).replace(
            '<global><header/>',
            '<global><header><metricalAccentuationStyles><styleDef name="s">' +
              '<accentuationPatternDef name="p" length="4.0">' +
              '<accentuation beat="1.0" value="20.0" transition.from="0.0" transition.to="1.0"/>' +
              '<accentuation beat="2.0" value="-10.0" transition.from="0.0" transition.to="1.0"/>' +
              '<accentuation beat="3.0" value="10.0" transition.from="0.0" transition.to="1.0"/>' +
              '<accentuation beat="4.0" value="-10.0" transition.from="0.0" transition.to="1.0"/>' +
              '</accentuationPatternDef></styleDef></metricalAccentuationStyles></header>',
          ),
        ),
        'velocity',
      );
    expect(velocities('4.0')).not.toEqual(velocities('3.0'));
  });

  it('keeps the rubato pass off the channelVolumeMap', () => {
    // The sub-note volume curve is deliberately not in the list rubato and tempo walk. Put it
    // in the list and these dates move; the score's dates move either way, which is what the
    // last assertion checks the case actually exercises rubato.
    const msm = msmText([
      {
        attributes: PIANO,
        notes: Array.from({ length: 8 }, (_, i) => note(`n${String(i)}`, i * 720)).join(''),
      },
    ]);
    const dates = (withRubato: boolean) => {
      const rubato = withRubato
        ? '<rubatoMap><rubato date="0.0" frameLength="2880.0" intensity="0.5" lateStart="0.0" ' +
          'earlyEnd="1.0" loop="true"/></rubatoMap>'
        : '';
      const performed = rootOf(
        performedText(
          msm,
          mpmText(
            `${rubato}<dynamicsMap><dynamics date="0.0" volume="60" transition.to="110" ` +
              'curvature="0.0" protraction="0.0" subNoteDynamics="true"/>' +
              '<dynamics date="5040.0" volume="110"/></dynamicsMap>',
          ),
        ),
      );
      const dated = performed.getChildElements('part').get(0).getFirstChildElement('dated');
      const read = (map: string, child: string) =>
        dated
          ?.getFirstChildElement(map)
          ?.getChildElements(child)
          .toArray()
          .map((e) => e.getAttributeValue('date.perf')) ?? [];
      return { volume: read('channelVolumeMap', 'volume'), score: read('score', 'note') };
    };
    const withRubato = dates(true);
    const withoutRubato = dates(false);
    expect(withRubato.volume.length).toBeGreaterThan(1);
    expect(withRubato.volume).toEqual(withoutRubato.volume);
    expect(withRubato.score).not.toEqual(withoutRubato.score);
  });
});
