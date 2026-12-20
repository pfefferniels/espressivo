/**
 * The public facade: MEI ⇒ MSM+MPM ⇒ performed data / MIDI (ARCHITECTURE.md RULE F1).
 *
 * Nothing in `src/` calls anything here; what this layer adds is a boundary:
 *
 * - **documents cross it as XML text** (RULE F2), which is what makes every other guarantee
 *   free: text is plain data, so inputs cannot be mutated (RULE I3(a)) and outputs are
 *   `structuredClone`-safe (RULE F1). No XomTypes type appears in any exported signature
 *   here, only in the module-private readers below;
 * - **document text is produced by `getRootElement().toXML()`** (RULE F2a), never
 *   `Document.toXML()`: the declaration-free form is the exact byte sequence the equivalence
 *   suite compares against the Java fixtures;
 * - **failures throw** (RULE E2). The interior logs and returns null, bug-for-bug with Java
 *   (RULE E1); every one of those nulls becomes a typed error here, and no function in this
 *   module returns `null`;
 * - **there is no file I/O and no process access** (RULE F4). Nothing here imports `fs`,
 *   `path` or `process`, and no function takes or returns a path.
 */
import { EventMaker } from '../midi/EventMaker.js';
import { Mei } from '../mei/Mei.js';
import { convertMei, DEFAULT_MEI_CONVERSION } from '../mei/Mei2MsmConverter.js';
import type { GraceGroup as ConvertedGraceGroup } from '../mei/graceNotes.js';
import { exportExpressiveMidi, exportMidi } from '../msm/midi.js';
import type {
  MsmEntryRecord,
  MsmMapRecord,
  MsmPartRecord,
  MsmRecord,
} from '../msm/record/document.js';
import { entryText, writeMsm, type MsmRead } from '../msm/record/xml.js';
import { performedLayout } from '../mpm/render/msmTables.js';
import type { Field } from '../fields/fields.js';
import { numberText, parsedInteger, parsedNumber } from '../fields/read.js';
import type { RenderOptions } from '../mpm/RenderOptions.js';
import type { MpmRecord } from '../mpm/record/document.js';
import {
  pulsesPerQuarterOf,
  renderedPerformancesOf,
  type PerformanceView,
} from '../mpm/record/view.js';
import { perform } from '../mpm/render/perform.js';
import type { Midi7Bit, Milliseconds, Ticks } from '../units.js';
import type { Element } from '../xml/XomTypes.js';
import { MissingNodeError } from '../xml/errors.js';
import {
  EmptyDocumentError,
  InvalidOptionError,
  ParseError,
  PerformanceNotFoundError,
} from './errors.js';
import {
  parseOrThrow,
  readMpmRecordText,
  readMsmDocument,
  readMsmText,
  requireXmlText,
  type DocumentKind,
} from './parse.js';
import {
  accepted,
  allOf,
  describeValue,
  orInvalidOption,
  rejected,
  type Checked,
} from './validate.js';
import type {
  ControlChangePoint,
  ControlChangeStream,
  ConvertOptions,
  GraceGroup,
  MidiOptions,
  MovementDocuments,
  PerformanceData,
  PerformanceInfo,
  PerformOptions,
  PerformedNote,
  PerformedPart,
  XmlText,
} from './types.js';
import { groupBy } from '../prelude/seq.js';

/** The library version: the meico release whose behaviour this reproduces, not the npm one. */
export { VERSION } from '../version.js';

// ---------------------------------------------------------------------------
// Input parsing. Everything below this line is module-private.
// ---------------------------------------------------------------------------

/** Anything with a root element to check or serialize: `Mei`, `Msm`. */
interface Rooted {
  getRootElement(): Element;
}

/**
 * Checks that `doc`'s root element is named `rootName`.
 * @throws {ParseError} when it is another one
 */
function checkParsed(doc: Rooted, kind: DocumentKind, rootName: string): void {
  const root = doc.getRootElement();
  if (root.getLocalName() !== rootName)
    throw new ParseError(
      `${kind}: expected a <${rootName}> root element, found <${root.getLocalName()}>`,
    );
}

function parseMei(mei: XmlText): Mei {
  requireXmlText('MEI', mei);
  const doc = parseOrThrow('MEI', () => Mei.fromXml(mei));
  checkParsed(doc, 'MEI', 'mei');
  return doc;
}

/**
 * Reads MSM text into its record and its layout, once, and checks every score note
 * ({@link checkScoreNotes}): the read of a facade that writes the MSM back.
 * @throws {ParseError} when the text is not a well-formed `<msm>` document, or a `<note>` of a
 *   part's score lacks `date`, `duration` or `midi.pitch` or carries a non-number there
 */
function parseMsmDocument(msm: XmlText): MsmRead {
  const read = readMsmDocument(msm);
  checkScoreNotes(read.record);
  return read;
}

/**
 * Reads MSM text into its record, once, and checks every score note ({@link checkScoreNotes}).
 * @throws {ParseError} as {@link parseMsmDocument}
 */
function parseMsmRecord(msm: XmlText): MsmRecord {
  const record = readMsmText(msm);
  checkScoreNotes(record);
  return record;
}

/**
 * Reads MPM text into its record, once.
 * @throws {ParseError} when the text is not a well-formed `<mpm>` document
 */
function parseMpm(mpm: XmlText): MpmRecord {
  return readMpmRecordText('MPM', mpm);
}

/** A converted grace group as plain, branded facade data (RULE F1, U3). */
function toGraceGroup(group: ConvertedGraceGroup): GraceGroup {
  return {
    id: group.id,
    part: group.part,
    date: group.date as Ticks,
    principal: group.principal,
    tiedToPrincipal: group.tiedToPrincipal,
    kind: group.kind,
    attach: group.attach,
    notes: group.notes.map((note) => ({
      id: note.id,
      pitch: note.pitch as Midi7Bit,
      pitchname: note.pitchname,
      accidentals: note.accidentals,
      octave: note.octave,
      slot: note.slot,
    })),
  };
}

/** RULE F2a: the declaration-free serialization, which is what the fixtures are compared as. */
function serialize(doc: Rooted): XmlText {
  return doc.getRootElement().toXML();
}

// ---------------------------------------------------------------------------
// Option validation (RULE E2's InvalidOptionError)
// ---------------------------------------------------------------------------

function checkConvertOptions(options: ConvertOptions | undefined): Checked {
  if (options === undefined) return accepted;
  return allOf(
    options.ppq === undefined || (Number.isInteger(options.ppq) && options.ppq > 0)
      ? accepted
      : rejected(`ppq must be a positive integer, got ${String(options.ppq)}`),
    checkSourceName(options.sourceName),
  );
}

/** A non-blank label. Absent and blank are different answers; only the second is a mistake. */
function checkSourceName(sourceName: string | undefined): Checked {
  if (sourceName === undefined) return accepted;
  // `.trim()` is a member read, so being a string is this check's readability row (RULE E4).
  // `setFile` writes the value into the document, so nothing downstream re-establishes it.
  if (typeof sourceName !== 'string')
    return rejected(`sourceName must be a string, got ${describeValue(sourceName)}`);
  return sourceName.trim() !== ''
    ? accepted
    : rejected('sourceName must be a non-empty name; omit it for the file-less variant');
}

function checkPerformOptions(options: PerformOptions | undefined): Checked {
  if (options === undefined) return accepted;
  return allOf(
    options.seed === undefined || Number.isFinite(options.seed)
      ? accepted
      : rejected(`seed must be a finite number, got ${String(options.seed)}`),
    options.movementSampleMaxStep === undefined ||
      (Number.isFinite(options.movementSampleMaxStep) && options.movementSampleMaxStep > 0)
      ? accepted
      : rejected(
          `movementSampleMaxStep must be a positive finite number, got ${String(options.movementSampleMaxStep)}` +
            ' — the movement subdivision compares against it and never terminates at zero',
        ),
    // Checked rather than coerced: the flag reaches `OrnamentationMap` through `??`, so a
    // truthy non-boolean from an untyped caller ('false', 'no') expands what was meant to be
    // suppressed.
    checkOrnamentFlag(options.expandOrnaments),
  );
}

/** Anti-coercion for the render-side ornament flag; see RULE E4's named exceptions. */
function checkOrnamentFlag(expandOrnaments: boolean | undefined): Checked {
  return expandOrnaments === undefined || typeof expandOrnaments === 'boolean'
    ? accepted
    : rejected(`expandOrnaments must be a boolean, got ${String(expandOrnaments)}`);
}

/** The interior's own options object. Defaults are resolved inside `src/mpm/`, not here. */
function toRenderOptions(options: PerformOptions | undefined): RenderOptions {
  orInvalidOption(checkPerformOptions(options));
  return {
    seed: options?.seed,
    movementSampleMaxStep: options?.movementSampleMaxStep,
    expandOrnaments: options?.expandOrnaments,
  };
}

/**
 * The performance `which` picks among those the renderer renders (`renderedPerformancesOf`): by
 * position among them for a number, the first of that name for a string, the first for none.
 * @throws {InvalidOptionError} `which` is a number but no non-negative integer
 * @throws {PerformanceNotFoundError} `which` picks nothing
 */
function selectPerformance(mpm: MpmRecord, which: string | number | undefined): PerformanceView {
  const selector = which ?? 0;
  const performances = renderedPerformancesOf(mpm);

  if (typeof selector === 'number') {
    if (!Number.isInteger(selector) || selector < 0)
      throw new InvalidOptionError(
        `performance index must be a non-negative integer, got ${String(selector)}`,
      );
    const byIndex = performances[selector];
    if (byIndex === undefined)
      throw new PerformanceNotFoundError(
        `MPM: no performance at index ${selector}; the document has ${performances.length}`,
      );
    return byIndex;
  }

  const byName = performances.find((performance) => performance.name === selector);
  if (byName === undefined)
    throw new PerformanceNotFoundError(`MPM: no performance named '${selector}'`);
  return byName;
}

// ---------------------------------------------------------------------------
// Reading an augmented MSM, from its record.
// ---------------------------------------------------------------------------

/**
 * A numeric attribute the MSM must carry, `name` on an element named `localName`. Absent →
 * `MissingNodeError`; present but unparseable → `ParseError`. Never `NaN`: `JSON.stringify`
 * turns that into `null` and the value would not survive RULE F1's round trip.
 */
function requiredNumber(name: string, field: Field<number>, localName: string): number {
  if (field === null) throw new MissingNodeError(`no attribute '${name}' found`);
  const value = parsedNumber(field);
  if (value === null || !Number.isFinite(value))
    throw new ParseError(
      `MSM: attribute '${name}' of <${localName}> is not a number: '${numberText(field) ?? ''}'`,
    );
  return value;
}

/**
 * A numeric attribute that may be absent: `null` when absent, its finite value when present.
 * @throws {ParseError} when present but not a finite number
 */
function optionalNumber(name: string, field: Field<number>, localName: string): number | null {
  return field === null ? null : requiredNumber(name, field, localName);
}

/**
 * Every `ornament.*` field the ornamentation renderer can leave on a `<note>` — the complete
 * evidence behind {@link PerformedNote.ornamented}.
 *
 * - `ornament.dynamics` — `DynamicsGradient.apply`, the velocity offset.
 * - `ornament.date.offset` / `ornament.duration` — `TemporalSpread.apply` in the tick domain,
 *   folded into `date.perf` / `duration.perf` by `OrnamentationMap`'s second pass.
 * - `ornament.milliseconds.date.offset` / `ornament.milliseconds.duration` — the same pair in
 *   the millisecond domain, folded by the third pass.
 * - `ornament.noteoff.shift` — `TemporalSpread.apply` and the v3 renderer, on the notes whose
 *   note-off travels with their onset.
 * - `ornament.milliseconds.fromend.offset` — the v3 renderer's end-anchored millisecond
 *   marker, the one branch MPM v3 adds to the third pass.
 * - `ornament.carved` — the v3 renderer's `carve`, on the head leftover: the surviving
 *   principal of an end-aligned ornament, shortened so the generated notes fit after it. It is
 *   the one alteration v3 makes to a note the score already had, which is why this list is not
 *   simply "the markers a *generated* note carries" (D10/D15).
 * - the last six — the v3 renderer's provenance stamp on a generated note.
 *
 * Read here rather than into an ornament-shaped mirror of the notes: the rule against a
 * second representation applies to ornaments as much as to notes.
 */
const ORNAMENT_MARKERS = [
  'ornamentDynamics',
  'ornamentDateOffset',
  'ornamentDuration',
  'ornamentNoteoffShift',
  'ornamentMillisecondsDateOffset',
  'ornamentMillisecondsDuration',
  'ornamentMillisecondsFromendOffset',
  'ornamentCarved',
  'ornamentGenerated',
  'ornamentRef',
  'ornamentSource',
  'ornamentSlot',
  'ornamentPass',
  'ornamentAnchor',
] as const satisfies readonly (keyof MsmEntryRecord)[];

/** The first map of `part`'s `<dated>` named `localName`; null where there is none. */
function mapOf(part: MsmPartRecord, localName: string): MsmMapRecord | null {
  return part.dated?.maps.find((map) => map.localName === localName) ?? null;
}

/** The entries of `map` named `localName`, in document order; none where `map` is null. */
function entriesOf(map: MsmMapRecord | null, localName: string): readonly MsmEntryRecord[] {
  return map === null ? [] : map.entries.filter((entry) => entry.localName === localName);
}

/** `<part><dated><score><note>`, as the MIDI export reads the score. */
function scoreNotes(part: MsmPartRecord): readonly MsmEntryRecord[] {
  return entriesOf(mapOf(part, 'score'), 'note');
}

/**
 * Every score note of `msm` carries a numeric `date`, `duration` and `midi.pitch` (RULE E3a).
 * @throws {ParseError} naming the first attribute a note lacks or does not spell a number in
 */
function checkScoreNotes(msm: MsmRecord): void {
  for (const note of msm.parts.flatMap(scoreNotes))
    for (const [name, field] of [
      ['date', note.date],
      ['duration', note.duration],
      ['midi.pitch', note.midiPitch],
    ] as const)
      if (field === null)
        throw new ParseError(`MSM: a <note> lacks the attribute '${name}': ${entryText(note)}`);
      else requiredNumber(name, field, note.localName);
}

function readNote(note: MsmEntryRecord): PerformedNote {
  const date = requiredNumber('date', note.date, note.localName);
  const duration = requiredNumber('duration', note.duration, note.localName);

  // An absent attribute falls back as the MIDI renderer does (RULE E3): the milliseconds date
  // to `date`, the end to date + duration, the velocity to 100. Nothing is rounded.
  const msDate = optionalNumber('milliseconds.date', note.millisecondsDate, note.localName) ?? date;
  const msEnd =
    optionalNumber('milliseconds.date.end', note.millisecondsDateEnd, note.localName) ??
    msDate + duration;

  return {
    id: note.id ?? note.xmlId,
    pitch: requiredNumber('midi.pitch', note.midiPitch, note.localName) as Midi7Bit,
    date: date as Ticks,
    duration: duration as Ticks,
    velocity: (optionalNumber('velocity', note.velocity, note.localName) ?? 100) as Midi7Bit,
    milliseconds: { date: msDate as Milliseconds, end: msEnd as Milliseconds },
    ornamented: ORNAMENT_MARKERS.some((key) => note[key] !== null),
    ornamentRef: note.ornamentRef,
    ornamentSource: note.ornamentSource,
    ornamentSlot: optionalNumber('ornament.slot', note.ornamentSlot, note.localName),
    ornamentPass: optionalNumber('ornament.pass', note.ornamentPass, note.localName),
    ornamentAnchor: note.ornamentAnchor,
  };
}

function readControlChangePoint(e: MsmEntryRecord): ControlChangePoint {
  const date = requiredNumber('date', e.date, e.localName);
  return {
    date: date as Ticks,
    milliseconds: (optionalNumber('milliseconds.date', e.millisecondsDate, e.localName) ??
      date) as Milliseconds,
    value: requiredNumber('value', e.value, e.localName) as Midi7Bit,
  };
}

/** `sustain` → 64, `soft` → 67, anything else → 0. Mirrors `Msm.parsePositionMap`. */
function ccNumberOf(controller: string | null): number {
  if (controller === 'sustain') return EventMaker.CC_Damper_Pedal;
  if (controller === 'soft') return EventMaker.CC_Soft_Pedal;
  return 0;
}

/**
 * The part's control-change streams: sub-note dynamics from the `channelVolumeMap`, movement
 * (pedalling) from the `positionMap`.
 *
 * Two readings the design leaves open, decided here. A `positionMap` may mix controllers while a
 * stream carries exactly one, so entries are grouped by their `controller` value in
 * first-appearance order. And a map with no entries yields no stream at all rather than an
 * empty one. The entries are reported as the MSM holds them, in document order: the
 * `CONTROL_CHANGE_DENSITY` thinning that `Msm.parseChannelVolumeMap` applies belongs to MIDI
 * event generation, not to the data.
 */
function readControlChanges(part: MsmPartRecord): ControlChangeStream[] {
  if (part.dated === null) return [];

  const streams: ControlChangeStream[] = [];

  const volumeMap = mapOf(part, 'channelVolumeMap');
  if (volumeMap !== null) {
    const points = entriesOf(volumeMap, 'volume').map(readControlChangePoint);
    if (points.length > 0)
      streams.push({
        kind: 'channelVolume',
        controller: null,
        ccNumber: EventMaker.CC_Channel_Volume,
        points,
      });
  }

  const positionMap = mapOf(part, 'positionMap');
  if (positionMap !== null) {
    // Read every position FIRST, in document order, and only then bucket by controller.
    // `readControlChangePoint` goes through `requiredNumber`, which THROWS a `ParseError`
    // naming the offending attribute; so on a `<positionMap>` with two malformed positions
    // under different controllers, the order the positions are read in decides which error the
    // caller sees, and RULE E2 makes that message part of the contract.
    //
    // Both orders `groupBy` guarantees are load-bearing here: points within a stream stay in
    // document order, and the streams come out in first-appearance order of their controller,
    // which is what the docstring above pins.
    const positions = entriesOf(positionMap, 'position').map((position) => ({
      controller: position.controller,
      point: readControlChangePoint(position),
    }));
    for (const [controller, group] of groupBy(positions, (entry) => entry.controller))
      streams.push({
        kind: 'position',
        controller,
        ccNumber: ccNumberOf(controller),
        points: group.map((entry) => entry.point),
      });
  }

  return streams;
}

function readPart(part: MsmPartRecord, index: number): PerformedPart {
  return {
    index,
    name: part.name,
    midiChannel: optionalNumber('midi.channel', part.midiChannel, 'part'),
    midiPort: optionalNumber('midi.port', part.midiPort, 'part'),
    notes: scoreNotes(part).map(readNote),
    controlChanges: readControlChanges(part),
  };
}

/** RULE E3's test: an MSM nobody performed has `milliseconds.date` on no note at all. */
/** Whether `msm` has notes and none of them carries `milliseconds.date`. */
function isUnperformed(msm: MsmRecord): boolean {
  const notes = msm.parts.flatMap(scoreNotes);
  return notes.length > 0 && notes.every((note) => note.millisecondsDate === null);
}

/**
 * The shared reader behind {@link extractPerformanceData} and {@link performMsmToData}, so
 * the two cannot drift: one goes through a serialize/re-parse round trip and the other does
 * not, and they must produce the same value.
 */
function readPerformanceData(msm: MsmRecord): PerformanceData {
  if (isUnperformed(msm))
    throw new EmptyDocumentError(
      'MSM: this MSM carries no performance attributes; call performMsm first',
    );

  return {
    // the facade's MSM has no file name for a title to fall back to, and a resolution meico
    // reads with `parseInt`, 0 where absent
    title: msm.title ?? '',
    ppq: (parsedInteger(msm.pulsesPerQuarter) ?? 0) as Ticks,
    parts: msm.parts.map(readPart),
  };
}

// ---------------------------------------------------------------------------
// The facade
// ---------------------------------------------------------------------------

/**
 * MEI ⇒ one MSM per `mdiv`, in the converter's movement order.
 *
 * The performance is not derived here: espressivo applies an MPM that comes from outside, and
 * a score's own markings are not one. See PARITY.md §9.
 *
 * @throws {ParseError} the text is not a well-formed `<mei>` document
 * @throws {EmptyDocumentError} the MEI holds no convertible movement
 * @throws {InvalidOptionError} `ppq` is not a positive integer, or `sourceName` is blank
 */
export function convertMeiToMsm(
  mei: XmlText,
  options?: ConvertOptions,
): readonly MovementDocuments[] {
  orInvalidOption(checkConvertOptions(options));

  const document = parseMei(mei);
  // `sourceName` is the file name the class API would have derived from a path. An MEI with no
  // `<title>` titles its movement from it, so it reaches `<msm title>` and is output-visible.
  if (options?.sourceName !== undefined) document.setFile(options.sourceName);

  const defaults = DEFAULT_MEI_CONVERSION;
  const movements = convertMei(document, {
    ppq: options?.ppq ?? defaults.ppq,
    dontUseChannel10: options?.dontUseChannel10 ?? defaults.dontUseChannel10,
    ignoreExpansions: options?.ignoreExpansions ?? defaults.ignoreExpansions,
    cleanup: options?.cleanup ?? defaults.cleanup,
  });

  if (movements.length === 0)
    throw new EmptyDocumentError('MEI: no convertible movement (mdiv) in this document');

  return movements.map(({ msm, graces }, index) => ({
    index,
    title: msm.getTitle(),
    msm: serialize(msm),
    graces: graces.map(toGraceGroup),
  }));
}

/**
 * The performances an MPM offers, so a caller can pick one by name.
 *
 * @throws {ParseError} the text is not a well-formed `<mpm>` document
 */
export function listPerformances(mpm: XmlText): readonly PerformanceInfo[] {
  return renderedPerformancesOf(parseMpm(mpm)).map((performance, index) => ({
    index,
    name: performance.name,
    ppq: pulsesPerQuarterOf(performance.performance),
  }));
}

/**
 * Apply an MPM performance to an MSM. Returns the augmented (performed) MSM as text.
 *
 * The MSM is read once, into its record and layout (`readMsm`), and the performed record written
 * once, through that layout as `performedLayout` orders it (`writeMsm`); the MPM is read once,
 * into its record, and rendered from it. The caller's values are strings (RULE I3(a)).
 *
 * @throws {ParseError} either input is not well-formed, or has the wrong root element
 * @throws {PerformanceNotFoundError} `options.performance` names/indexes nothing
 * @throws {InvalidOptionError} a non-finite `seed`, a non-positive `movementSampleMaxStep`,
 *   or a performance index that is not a non-negative integer
 */
export function performMsm(
  input: { readonly msm: XmlText; readonly mpm: XmlText },
  options?: PerformOptions,
): XmlText {
  const { record, layout } = parseMsmDocument(input.msm);
  const mpm = parseMpm(input.mpm);
  const renderOptions = toRenderOptions(options);
  const performance = selectPerformance(mpm, options?.performance);

  const performed = perform(performance.performance, record, renderOptions);
  return writeMsm(performed, performedLayout(layout, performed));
}

/**
 * Read the performance data out of an already-augmented MSM.
 *
 * @throws {ParseError} the text is not a well-formed `<msm>` document, or a note attribute is
 *   missing or not a number
 * @throws {EmptyDocumentError} the MSM has notes and none carries `milliseconds.date`, i.e. it
 *   was never performed (RULE E3)
 */
export function extractPerformanceData(augmentedMsm: XmlText): PerformanceData {
  return readPerformanceData(parseMsmRecord(augmentedMsm));
}

/**
 * The batch path: MSM+MPM in, plain per-note data out. One parse, no file I/O.
 *
 * Equivalent to `extractPerformanceData(performMsm(input, options))` and deliberately tested
 * as such — it just skips the serialize/re-parse in between.
 *
 * @throws {ParseError} either input is not well-formed, or has the wrong root element
 * @throws {PerformanceNotFoundError} `options.performance` names/indexes nothing
 * @throws {InvalidOptionError} see {@link performMsm}
 */
export function performMsmToData(
  input: { readonly msm: XmlText; readonly mpm: XmlText },
  options?: PerformOptions,
): PerformanceData {
  const msm = parseMsmRecord(input.msm);
  const mpm = parseMpm(input.mpm);
  const renderOptions = toRenderOptions(options);
  const performance = selectPerformance(mpm, options?.performance);

  return readPerformanceData(perform(performance.performance, msm, renderOptions));
}

/**
 * The score as written: symbolic timing, one tempo event, a fixed velocity of 100.
 *
 * @throws {ParseError} the text is not a well-formed `<msm>` document
 * @throws {InvalidOptionError} `bpm` is not a positive finite number
 */
export function renderMidi(
  input: { readonly msm: XmlText },
  options?: MidiOptions & { readonly bpm?: number },
): Uint8Array {
  orInvalidOption(
    options?.bpm === undefined || (Number.isFinite(options.bpm) && options.bpm > 0)
      ? accepted
      : rejected(`bpm must be a positive finite number, got ${String(options.bpm)}`),
  );

  const msm = parseMsmRecord(input.msm);
  return exportMidi(msm, {
    bpm: options?.bpm ?? 120,
    generateProgramChanges: options?.generateProgramChanges ?? true,
  }).exportMidi();
}

/**
 * The score as performed: millisecond timing, dynamics, articulation, CC streams.
 *
 * With `mpm` omitted the MSM is rendered as it stands and must already carry the performance
 * attributes — mirroring `Msm.exportExpressiveMidi`'s own no-performance path. Nothing is
 * performed on that path, so `PerformOptions` fields have nothing to act on and passing one
 * is an error rather than a silent no-op. `generateProgramChanges` is likewise inert there:
 * the interior hard-codes `true` when no performance is given (Java `Msm.java:667`), and
 * that behaviour is reproduced rather than corrected.
 *
 * @throws {ParseError} either input is not well-formed, or has the wrong root element
 * @throws {EmptyDocumentError} with `mpm` omitted, the MSM has notes and none carries
 *   `milliseconds.date` (RULE E3)
 * @throws {PerformanceNotFoundError} `options.performance` names/indexes nothing
 * @throws {InvalidOptionError} an out-of-domain option, or a `PerformOptions` field with
 *   `mpm` omitted
 */
export function renderExpressiveMidi(
  input: { readonly msm: XmlText; readonly mpm?: XmlText },
  options?: PerformOptions & MidiOptions,
): Uint8Array {
  const generateProgramChanges = options?.generateProgramChanges ?? true;
  if (input.mpm === undefined) {
    const msm = parseMsmRecord(input.msm);
    orInvalidOption(
      allOf(
        ...(['performance', 'seed', 'movementSampleMaxStep', 'expandOrnaments'] as const).map(
          (field) =>
            options?.[field] === undefined
              ? accepted
              : rejected(
                  `${field} has no effect without an MPM: with no performance to apply, the MSM is rendered as it stands`,
                ),
        ),
      ),
    );

    if (isUnperformed(msm))
      throw new EmptyDocumentError(
        'MSM: this MSM carries no performance attributes; pass an MPM or call performMsm first',
      );

    return exportExpressiveMidi(msm, { generateProgramChanges: true }).exportMidi();
  }

  const msm = parseMsmRecord(input.msm);
  const mpm = parseMpm(input.mpm);
  const renderOptions = toRenderOptions(options);
  const performance = selectPerformance(mpm, options?.performance);
  const performed = perform(performance.performance, msm, renderOptions);
  return exportExpressiveMidi(performed, { generateProgramChanges }).exportMidi();
}
