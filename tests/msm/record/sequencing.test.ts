import { describe, expect, it } from 'vitest';
import type { MsmMapRecord, MsmRecord } from '../../../src/msm/record/document.js';
import { resolveSequencingMaps } from '../../../src/msm/record/sequencing.js';
import { readMsm, readMsmRecord, writeMsm } from '../../../src/msm/record/xml.js';
import { collectInto } from '../../../src/prelude/index.js';
import { MeicoError, MissingNodeError } from '../../../src/xml/errors.js';

/** The record `text` reads as. */
function recordOf(text: string): MsmRecord {
  const read = readMsmRecord(text);
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

/** `<goto>` carrying `attributes`, in order. */
function goto(attributes: Record<string, string>): string {
  const text = Object.entries(attributes).map(([name, value]) => ` ${name}="${value}"`);
  return `<goto${text.join('')}/>`;
}

/** Four quarter notes at 0, 720, 1440 and 2160, `xml:id` n1 to n4. */
const NOTES =
  '<note date="0" duration="720" midi.pitch="60" xml:id="n1"/>' +
  '<note date="720" duration="720" midi.pitch="62" xml:id="n2"/>' +
  '<note date="1440" duration="720" midi.pitch="64" xml:id="n3"/>' +
  '<note date="2160" duration="720" midi.pitch="65" xml:id="n4"/>';

/** A document whose global `<dated>` holds `global` and each of `parts` parts' holds `part`. */
function document(global: string, part: string, parts = 1): string {
  const partText = (number: number) =>
    `<part name="p${String(number)}" number="${String(number)}" midi.channel="0" midi.port="0">` +
    `<dated>${part}</dated></part>`;
  const all = Array.from({ length: parts }, (_, index) => partText(index + 1)).join('');
  return `<msm title="t" pulsesPerQuarter="720"><global><dated>${global}</dated></global>${all}</msm>`;
}

/** A document with one part, `<score>` {@link NOTES}, played through a global `sequencingMap`. */
function scored(sequencing: string, score = NOTES): MsmRecord {
  return recordOf(
    document(`<sequencingMap>${sequencing}</sequencingMap>`, `<score>${score}</score>`),
  );
}

/** The map named `localName` of part `part`'s `<dated>`, or of the global one for -1. */
function mapOf(msm: MsmRecord, localName: string, part = 0): MsmMapRecord | null {
  const dated = part < 0 ? msm.global?.dated : msm.parts[part]?.dated;
  return dated?.maps.find((map) => map.localName === localName) ?? null;
}

/** The dates of the entries of `msm`'s map `localName` in part `part`. */
function dates(msm: MsmRecord, localName = 'score', part = 0): unknown[] {
  return (mapOf(msm, localName, part)?.entries ?? []).map((entry) => entry.date);
}

/** The `xml:id`s of the entries of part `part`'s `<score>`. */
function ids(msm: MsmRecord, part = 0): unknown[] {
  return (mapOf(msm, 'score', part)?.entries ?? []).map((entry) => entry.xmlId);
}

const REPEAT = goto({ date: '1440', 'target.date': '0', activity: '10' });

describe('resolveSequencingMaps: one map played through a sequencingMap', () => {
  it('keeps the map as it is where the sequencingMap holds no goto', () => {
    const msm = scored('<marker date="0" xml:id="rptstart1"/>');
    expect(mapOf(resolveSequencingMaps(msm).msm, 'score')).toBe(mapOf(msm, 'score'));
    const empty = scored('');
    expect(mapOf(resolveSequencingMaps(empty).msm, 'score')).toBe(mapOf(empty, 'score'));
  });

  it('reports and leaves out a goto that describes no jump, once per map played', () => {
    const reports: string[] = [];
    resolveSequencingMaps(scored(goto({ 'target.date': '0.0' })), collectInto(reports));
    expect(reports).toEqual(['Missing attribute date in <goto target.date="0" />']);
  });

  it.each([
    [{ date: '1440x', 'target.date': '0' }, 'date'],
    [{ date: '0x5A0', 'target.date': '0' }, 'date'],
    [{ date: '1440', 'target.date': '0x' }, 'target.date'],
  ])('leaves out a goto with a date that is no number: %j', (attributes, invalid) => {
    const reports: string[] = [];
    const msm = scored(goto({ ...attributes, activity: '10' }));
    expect(dates(resolveSequencingMaps(msm, collectInto(reports)).msm)).toEqual([
      0, 720, 1440, 2160,
    ]);
    expect(reports).toEqual([expect.stringContaining(`Invalid attribute ${invalid} in <goto `)]);
  });

  it('leaves out a goto whose target has a date that is no number', () => {
    const msm = scored(
      `<marker date="0x" xml:id="m"/>${goto({ date: '1440', 'target.id': '#m', activity: '10' })}`,
    );
    expect(dates(resolveSequencingMaps(msm).msm)).toEqual([0, 720, 1440, 2160]);
  });

  it('takes a goto dated in any spelling of a number', () => {
    const msm = scored(goto({ date: '1.44e3', 'target.date': ' 0 ', activity: '10' }));
    expect(dates(resolveSequencingMaps(msm).msm)).toHaveLength(6);
  });

  describe('a repeat taken once: |: n1 n2 :| n3 n4', () => {
    const viaMarker = `<marker date="0" xml:id="rptstart1"/>${goto({
      date: '1440',
      'target.id': '#rptstart1',
      activity: '10',
    })}`;

    it('plays the notes before the goto twice and moves every later one', () => {
      expect(dates(resolveSequencingMaps(scored(viaMarker)).msm)).toEqual([
        0, 720, 1440, 2160, 2880, 3600,
      ]);
      expect(dates(resolveSequencingMaps(scored(REPEAT)).msm)).toEqual([
        0, 720, 1440, 2160, 2880, 3600,
      ]);
    });

    it('gives the repetitions new ids and leaves the first copies theirs', () => {
      const expected = ['n1', 'n2', 'meico_repetition_1_n1', 'meico_repetition_1_n2', 'n3', 'n4'];
      expect(ids(resolveSequencingMaps(scored(viaMarker)).msm)).toEqual(expected);
      expect(ids(resolveSequencingMaps(scored(REPEAT)).msm)).toEqual(expected);
    });

    it('maps each id to the id of its repetition', () => {
      const { repetitionIds } = resolveSequencingMaps(scored(viaMarker));
      expect([...repetitionIds.entries()].sort()).toEqual([
        ['n1', 'meico_repetition_1_n1'],
        ['n2', 'meico_repetition_1_n2'],
      ]);
    });

    it('keeps every other field of a repeated entry', () => {
      const score = mapOf(resolveSequencingMaps(scored(REPEAT)).msm, 'score');
      expect(score?.entries[2]).toMatchObject({ midiPitch: 60, duration: 720, ref: null });
    });

    it('changes nothing of the record it is given', () => {
      const msm = scored(REPEAT);
      const before = JSON.stringify(msm);
      resolveSequencingMaps(msm);
      expect(JSON.stringify(msm)).toBe(before);
    });

    it('writes the map and every copy as the entry it copies is written, under its own fields', () => {
      const text = document(
        `<sequencingMap>${REPEAT}</sequencingMap>`,
        '<score someAttribute="someValue"><note date="0.0" duration="720" staff="1" ' +
          'xml:id="n1"><lyrics verse="1">la &amp; li</lyrics></note>' +
          '<mei:note xmlns:mei="http://www.music-encoding.org/ns/mei" date="720" dur="4"/>' +
          '<note date="1440" duration="720" xml:id="n3"/></score>',
      );
      const read = readMsm(text);
      if (!read.ok) throw new Error(read.error.message);
      const { msm } = resolveSequencingMaps(read.value.record);
      const score = mapOf(msm, 'score');
      expect(score?.entries.map((entry) => [entry.ref === null, entry.copyOf === null])).toEqual([
        [false, true],
        [false, true],
        [true, false],
        [true, false],
        [false, true],
      ]);
      // A field is written after the attributes the record does not model, in its own spelling.
      const mei = 'xmlns:mei="http://www.music-encoding.org/ns/mei"';
      expect(writeMsm(msm, read.value.layout)).toContain(
        '<score someAttribute="someValue"><note staff="1" date="0" duration="720" ' +
          'xml:id="n1"><lyrics verse="1">la &amp; li</lyrics></note>' +
          `<mei:note ${mei} dur="4" date="720" />` +
          '<note staff="1" date="1440" duration="720" xml:id="meico_repetition_1_n1">' +
          '<lyrics verse="1">la &amp; li</lyrics></note>' +
          `<mei:note ${mei} dur="4" date="2160" />` +
          '<note date="2880" duration="720" xml:id="n3" /></score>',
      );
    });
  });

  describe('a repeat taken twice (activity "110")', () => {
    const twice = goto({ date: '1440', 'target.date': '0', activity: '110' });

    it('plays the repeated notes three times and numbers their ids by pass', () => {
      const { msm } = resolveSequencingMaps(scored(twice));
      expect(dates(msm)).toEqual([0, 720, 1440, 2160, 2880, 3600, 4320, 5040]);
      expect(ids(msm)).toEqual([
        'n1',
        'n2',
        'meico_repetition_1_n1',
        'meico_repetition_1_n2',
        'meico_repetition_2_n1',
        'meico_repetition_2_n2',
        'n3',
        'n4',
      ]);
    });

    it('chains each id to the next repetition, not to the first', () => {
      const { repetitionIds } = resolveSequencingMaps(scored(twice));
      expect(Object.fromEntries(repetitionIds)).toEqual({
        n1: 'meico_repetition_1_n1',
        meico_repetition_1_n1: 'meico_repetition_2_n1',
        n2: 'meico_repetition_1_n2',
        meico_repetition_1_n2: 'meico_repetition_2_n2',
      });
    });
  });

  it('takes a jump on each 1 of its activity, one character per encounter', () => {
    const never = resolveSequencingMaps(
      scored(goto({ date: '1440', 'target.date': '0', activity: '0' })),
    );
    expect(dates(never.msm)).toEqual([0, 720, 1440, 2160]);
    expect(ids(never.msm)).toEqual(['n1', 'n2', 'n3', 'n4']);
    const once = resolveSequencingMaps(scored(goto({ date: '1440', 'target.date': '0' })));
    expect(dates(once.msm)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
    const none = resolveSequencingMaps(
      scored(goto({ date: '1440', 'target.date': '0', activity: '' })),
    );
    expect(dates(none.msm)).toEqual([0, 720, 1440, 2160]);
    // The second goto's first encounter consumes its 0; the jump back to 0 meets it again.
    const second = resolveSequencingMaps(
      scored(
        goto({ date: '1440', 'target.date': '0', activity: '01' }) +
          goto({ date: '2160', 'target.date': '0', activity: '1' }),
      ),
    );
    expect(dates(second.msm)).toEqual([0, 720, 1440, 2160, 2880, 3600, 4320, 5040, 5760]);
  });

  it('moves date.end with date, in the tail and inside the goto loop', () => {
    const pedals = (activity: string, end: string) =>
      recordOf(
        document(
          `<sequencingMap>${goto({ date: '720', 'target.date': '0', activity })}</sequencingMap>`,
          `<pedalMap><pedal date="0" date.end="${end}"/></pedalMap>`,
        ),
      );
    const ends = (msm: MsmRecord) =>
      (mapOf(msm, 'pedalMap')?.entries ?? []).map((entry) => [entry.date, entry.dateEnd]);
    expect(ends(resolveSequencingMaps(pedals('10', '1440')).msm)).toEqual([
      [0, 1440],
      [720, 2160],
    ]);
    expect(ends(resolveSequencingMaps(pedals('110', '360')).msm)).toEqual([
      [0, 360],
      [720, 1080],
      [1440, 1800],
    ]);
  });

  it('repeats an entry without xml:id and maps no id for it', () => {
    const { msm, repetitionIds } = resolveSequencingMaps(
      scored(
        REPEAT,
        '<note date="0" duration="720"/><note date="720" duration="720"/>' +
          '<note date="1440" duration="720"/>',
      ),
    );
    expect(dates(msm)).toEqual([0, 720, 1440, 2160, 2880]);
    expect(repetitionIds.size).toBe(0);
  });

  it('does not test again a goto that lies before where a later jump lands', () => {
    const { msm } = resolveSequencingMaps(
      scored(
        goto({ date: '720', 'target.date': '0', activity: '10' }) +
          goto({ date: '2160', 'target.date': '1440', activity: '10' }),
      ),
    );
    expect(dates(msm)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
    expect(ids(msm)).toEqual([
      'n1',
      'meico_repetition_1_n1',
      'n2',
      'n3',
      'meico_repetition_1_n3',
      'n4',
    ]);
  });

  it('does not test a goto before where playback is, which would consume its pass', () => {
    // From 1440 the first goto, whose second pass would jump, is not tested again.
    const { msm } = resolveSequencingMaps(
      scored(
        goto({ date: '720', 'target.date': '0', activity: '01' }) +
          goto({ date: '2160', 'target.date': '1440', activity: '1' }),
      ),
    );
    expect(dates(msm)).toEqual([0, 720, 1440, 2160, 2880]);
    expect(ids(msm)).toEqual(['n1', 'n2', 'n3', 'meico_repetition_1_n3', 'n4']);
  });

  it('applies the gotos that describe a jump beside one that does not', () => {
    const { msm } = resolveSequencingMaps(scored(goto({ 'target.date': '0' }) + REPEAT));
    expect(dates(msm)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
  });

  it('plays a map straight through where no goto describes a jump', () => {
    const { msm } = resolveSequencingMaps(
      scored(goto({ 'target.date': '0' }), '<note date="0.0" duration="720"/><note date="720"/>'),
    );
    expect(dates(msm)).toEqual([0, 720]);
  });

  it('drops what a forward jump skips and moves the rest back', () => {
    const { msm } = resolveSequencingMaps(
      scored(goto({ date: '720', 'target.date': '2160', activity: '1' })),
    );
    expect(dates(msm)).toEqual([0, 720]);
    expect(ids(msm)).toEqual(['n1', 'n4']);
  });

  it('leaves out the entries without a date, reported, wherever they stand', () => {
    const leading = resolveSequencingMaps(scored(REPEAT, `<note duration="1"/>${NOTES}`));
    expect(dates(leading.msm)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
    const reports: string[] = [];
    const between = NOTES.replace('/>', '/><note duration="1"/><note date="x"/>');
    expect(dates(resolveSequencingMaps(scored(REPEAT, between), collectInto(reports)).msm)).toEqual(
      [0, 720, 1440, 2160, 2880, 3600],
    );
    expect(reports).toEqual([
      'No number in attribute date of <note duration="1" />. It is not played.',
      'No number in attribute date of <note date="x" />. It is not played.',
    ]);
  });

  it('refuses an xml:id that breaks the chain of another repetition', () => {
    const score = '<note date="0" xml:id="meico_repetition_1_b"/><note date="1" xml:id="b"/>';
    // The first repetition of b maps b to the first note's id; the second then overwrites the
    // step the first note's third repetition walks.
    const reports: string[] = [];
    expect(() =>
      resolveSequencingMaps(
        scored(goto({ date: '2', 'target.date': '0', activity: '111' }), score),
        collectInto(reports),
      ),
    ).toThrow(MeicoError);
  });
});

describe('resolveSequencingMaps: the readings PARITY.md §15 records', () => {
  it('plays every entry of a map whose entries text separates', () => {
    const pretty = NOTES.replaceAll('/><', '/>\n  <');
    expect(dates(resolveSequencingMaps(scored(REPEAT, pretty)).msm)).toEqual([
      0, 720, 1440, 2160, 2880, 3600,
    ]);
  });

  it('reads no attribute of a goto or an entry outside no namespace', () => {
    const reports: string[] = [];
    const namespaced = '<goto xml:date="1440" target.date="0"/>';
    resolveSequencingMaps(scored(namespaced), collectInto(reports));
    expect(reports).toEqual(['Missing attribute date in <goto target.date="0" />']);
    const { msm } = resolveSequencingMaps(scored(REPEAT, '<note date="0"/><note xml:date="720"/>'));
    expect(dates(msm)).toEqual([0, 1440]);
  });

  it('counts the repetitions a repetitionCounter says were made, and leaves none behind', () => {
    const counted = NOTES.replace('xml:id="n1"', 'xml:id="n1" repetitionCounter="0"').replace(
      '<note date="1440" duration="720" midi.pitch="64" xml:id="n3"/>',
      '<note date="1440" duration="720" midi.pitch="64" xml:id="n3">' +
        '<lyrics repetitionCounter="2"/></note>',
    );
    const { msm } = resolveSequencingMaps(scored(REPEAT, counted));
    expect(ids(msm)).toEqual([
      'meico_repetition_1_n1',
      'n2',
      'meico_repetition_2_n1',
      'meico_repetition_1_n2',
      'n3',
      'n4',
    ]);
    expect(mapOf(msm, 'score')?.entries.map((entry) => entry.repetitionCounter)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    const [, , , , n3] = mapOf(msm, 'score')?.entries ?? [];
    expect(n3?.children.map((child) => child.repetitionCounter)).toEqual([null]);
    const above = NOTES.replace('xml:id="n1"', 'xml:id="n1" repetitionCounter="1"');
    expect(() => resolveSequencingMaps(scored(REPEAT, above))).toThrow(MeicoError);
  });
});

describe('resolveSequencingMaps: a goto', () => {
  /** What `resolveSequencingMaps` reports for `sequencing` over {@link NOTES}. */
  const reported = (sequencing: string): string[] => {
    const reports: string[] = [];
    resolveSequencingMaps(scored(sequencing), collectInto(reports));
    return reports;
  };
  const played = (sequencing: string): unknown[] =>
    dates(resolveSequencingMaps(scored(sequencing)).msm);

  it('jumps to the entry of its sequencingMap its target.id names, # or not, trimmed', () => {
    const marker = '<marker date="720" xml:id="m"/>';
    for (const target of ['#m', 'm', '  #m '])
      expect(played(marker + goto({ date: '1440', 'target.id': target }))).toEqual([
        0, 720, 1440, 2160, 2880,
      ]);
  });

  it('finds its target at any depth, the first in document order', () => {
    const nested =
      '<marker date="9"><marker date="720" xml:id="m"/></marker><marker date="0" xml:id="m"/>';
    expect(played(nested + goto({ date: '1440', 'target.id': 'm' }))).toEqual([
      0, 720, 1440, 2160, 2880,
    ]);
  });

  it('takes its target.date over its target', () => {
    const marker = '<marker date="720" xml:id="m"/>';
    expect(played(marker + goto({ date: '1440', 'target.id': 'm', 'target.date': '0' }))).toEqual([
      0, 720, 1440, 2160, 2880, 3600,
    ]);
  });

  it('reads fractional dates', () => {
    expect(played(goto({ date: '720.5', 'target.date': '0.5' }))).toEqual([
      0, 720, 1440, 2160, 2880,
    ]);
  });

  it('describes no jump without a date, or a date that is no number', () => {
    expect(reported(goto({ 'target.date': '0' }))).toEqual([
      'Missing attribute date in <goto target.date="0" />',
    ]);
    expect(reported(goto({ date: 'x', 'target.date': '0' }))).toEqual([
      'Invalid attribute date in <goto date="x" target.date="0" />',
    ]);
  });

  it('describes no jump without a target, or with one that is no number', () => {
    expect(reported(goto({ date: '1' }))).toEqual([
      'Missing attribute target.date or a valid target.id in <goto date="1" />',
    ]);
    expect(reported(goto({ date: '1', 'target.id': '' }))).toEqual([
      'Missing attribute target.date or a valid target.id in <goto date="1" target.id="" />',
    ]);
    expect(
      reported(`<marker date="0" xml:id="elsewhere"/>${goto({ date: '1', 'target.id': 'm' })}`),
    ).toEqual([
      'Missing attribute target.date or a valid target.id in <goto date="1" target.id="m" />',
    ]);
    expect(reported(goto({ date: '1', 'target.date': 'x' }))).toEqual([
      'Invalid attribute target.date in <goto date="1" target.date="x" />',
    ]);
    for (const marker of ['<marker xml:id="m"/>', '<marker date="x" xml:id="m"/>'])
      expect(reported(marker + goto({ date: '1', 'target.id': 'm' }))).toEqual([
        'The target of <goto date="1" target.id="m" /> has no valid attribute date.',
      ]);
  });
});

describe('resolveSequencingMaps: a document', () => {
  /** A document of `parts` parts, each `<score>` {@link NOTES} and `own` its `sequencingMap`. */
  const built = (options: {
    readonly global?: string;
    readonly markers?: string;
    readonly own?: string | null;
    readonly parts?: number;
  }): MsmRecord =>
    recordOf(
      document(
        `<markerMap>${options.markers ?? ''}</markerMap>` +
          `<sequencingMap>${options.global ?? ''}</sequencingMap>` +
          '<miscMap><misc date="0"/></miscMap>',
        `${
          options.own === null || options.own === undefined
            ? ''
            : `<sequencingMap>${options.own}</sequencingMap>`
        }<score>${NOTES}</score>`,
        options.parts,
      ),
    );

  it('plays a part without a sequencingMap of its own through the global one', () => {
    const { msm, repetitionIds } = resolveSequencingMaps(built({ global: REPEAT, parts: 2 }));
    expect(dates(msm, 'score', 0)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
    expect(dates(msm, 'score', 1)).toEqual([0, 720, 1440, 2160, 2880, 3600]);
    expect(repetitionIds.get('n1')).toBe('meico_repetition_1_n1');
  });

  it('plays the global maps, but not the miscMap', () => {
    const { msm } = resolveSequencingMaps(
      built({ global: REPEAT, markers: '<marker date="0"/><marker date="1440"/>' }),
    );
    expect(dates(msm, 'markerMap', -1)).toEqual([0, 1440, 2880]);
    expect(dates(msm, 'miscMap', -1)).toEqual([0]);
  });

  it('removes the global sequencingMap and a part one', () => {
    const { msm } = resolveSequencingMaps(built({ global: REPEAT, own: REPEAT }));
    expect(mapOf(msm, 'sequencingMap', -1)).toBeNull();
    expect(mapOf(msm, 'sequencingMap', 0)).toBeNull();
  });

  it('plays a part through its own sequencingMap over the global one, empty or not', () => {
    const own = goto({ date: '720', 'target.date': '0', activity: '10' });
    expect(dates(resolveSequencingMaps(built({ global: REPEAT, own })).msm)).toEqual([
      0, 720, 1440, 2160, 2880,
    ]);
    expect(dates(resolveSequencingMaps(built({ global: REPEAT, own: '' })).msm)).toEqual([
      0, 720, 1440, 2160,
    ]);
  });

  it('leaves a part as it is where no sequencingMap holds a goto', () => {
    const msm = built({});
    expect(resolveSequencingMaps(msm).msm.parts[0]).toBe(msm.parts[0]);
  });

  it('refuses a document without a global <dated>, or with a part without one', () => {
    expect(() => resolveSequencingMaps(recordOf('<msm/>'))).toThrow(
      new MissingNodeError(`no child element 'global' found`),
    );
    expect(() => resolveSequencingMaps(recordOf('<msm><global/></msm>'))).toThrow(
      new MissingNodeError(`no child element 'dated' found`),
    );
    expect(() =>
      resolveSequencingMaps(recordOf('<msm><global><dated/></global><part/></msm>')),
    ).toThrow(new MissingNodeError(`no child element 'dated' found`));
  });
});
