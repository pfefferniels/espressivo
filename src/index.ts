// espressivo: MEI -> MSM, MSM + MPM -> expressive MIDI, and MPM transforms and comparison.

// The facade: plain data in, plain data out (RULE F1, F2). Listed by name because
// `./api/index.js` re-exports the error classes this file also exports.
export {
  convertMeiToMsm,
  listPerformances,
  performMsm,
  extractPerformanceData,
  performMsmToData,
  renderMidi,
  renderExpressiveMidi,
} from './api/pipeline.js';
export {
  exaggerateMpm,
  spotlightMpm,
  exaggerateMpmRecord,
  spotlightMpmRecord,
  canonicalMpm,
  weightedFactors,
  EXPRESSION_DIMENSIONS,
  PROTOTYPE_WEIGHTS,
} from './api/expression.js';
export {
  ParseError,
  EmptyDocumentError,
  PerformanceNotFoundError,
  InvalidOptionError,
  SelectionNotFoundError,
  EngineInvariantError,
  ComparisonEngineError,
} from './api/errors.js';
// The comparison facade.
export {
  compareMpm,
  compareMpmCorpus,
  diffMpm,
  neutralMpm,
  scapeIndex,
  SCAPE_MAX_BINS,
  COMPARISON_DIMENSIONS,
  COMPARISON_JND_KEYS,
  EXPRESSION_DIMENSION_CORRESPONDENCE,
} from './api/comparison.js';
export type {
  CompareMpmOptions,
  CompareCorpusOptions,
  DiffMpmOptions,
  ComparisonSettings,
  ComparisonDimension,
  ComparisonJndKey,
  ComparisonUnit,
  InvarianceMode,
  MetricGuarantee,
  WindowRule,
  AttributionTable,
  ComparisonInputs,
  ComparisonNote,
  ComparisonNoteKind,
  ComparisonProfile,
  ComparisonReport,
  ComparisonResult,
  ComparisonSegment,
  ComparisonSiteRef,
  CorpusReport,
  CorpusResult,
  Decomposition,
  DiffReport,
  DiffResult,
  DimensionComparison,
  DimensionState,
  EditOp,
  EditOpAttribute,
  EditScript,
  EpsilonFamily,
  MeasureEntry,
  MeasurePosition,
  ResolvedComparisonSettings,
  TimeSignatureSource,
} from './api/comparison.js';
export type {
  XmlText,
  ConvertOptions,
  MovementDocuments,
  GraceGroup,
  GraceNote,
  PerformanceInfo,
  PerformOptions,
  MidiOptions,
  PerformedNote,
  ControlChangeKind,
  ControlChangePoint,
  ControlChangeStream,
  PerformedPart,
  PerformanceData,
  ExaggerateOptions,
  ExaggerationResult,
  SpotlightOptions,
  SpotlightResult,
  ExaggerateOptionsBase,
  ExaggerateRecordOptions,
  RecordExaggerationResult,
  RecordSpotlightResult,
  SpotlightSelection,
  ExaggerationFactors,
  ExaggerationWeights,
  ExpressionDimension,
  ExaggerationScope,
  CenterOverrides,
  VelocityRange,
  ExaggerationReport,
  PerformanceReport,
  PerformanceBounds,
  DimensionReport,
  MsmDependentEstimates,
  VelocityCoefficients,
  ReportNote,
  ReportNoteKind,
  SiteRef,
  SiteState,
} from './api/types.js';

// Compile-time unit brands of the facade's output types (RULE U1); erased at runtime.
export type { Ticks, Milliseconds, Normalized, Midi7Bit, Bpm } from './units.js';

// Core XML types
export {
  Element,
  Document,
  Attribute,
  Nodes,
  Elements,
  Text,
  Builder,
  ParsingException,
  ValidityException,
} from './xml/XomTypes.js';
export { MeicoError, MissingNodeError } from './xml/errors.js';

// MEI
export { Mei } from './mei/Mei.js';
export type { StaffProvenance } from './mei/Mei.js';
export { convertMei, DEFAULT_MEI_CONVERSION } from './mei/Mei2MsmConverter.js';
export type { ConvertedMovement, MeiConversionSettings } from './mei/Mei2MsmConverter.js';

// MSM
// The MSM record: an MSM document as an immutable value. `readMsm` reads a text into the record
// and its layout, `writeMsm` writes a record back through the layout.
export { readMsm, writeMsm, msmEntry } from './msm/record/xml.js';
export type { MsmRead, MsmReadError, MsmLayout } from './msm/record/xml.js';
export type * from './msm/record/document.js';
// The passes over an MSM record: its repeats played out, its empty maps and its rests removed, its
// resolution changed, and the two measures of its notes.
export { resolveSequencingMaps } from './msm/record/sequencing.js';
export type { ResolvedSequencing } from './msm/record/sequencing.js';
export { deleteEmptyMaps, removeRests } from './msm/record/prune.js';
export { convertPulsesPerQuarter, endDate, minimalPulsesPerQuarter } from './msm/record/time.js';
// The MIDI export of an MSM record, plain and expressive.
export { exportMidi, exportExpressiveMidi, fitVelocities } from './msm/midi.js';
export type { MidiExportOptions } from './msm/midi.js';

// The MPM record: a document as an immutable value, the one reading the renderer, the comparison
// and the expression transform take (docs/reading.md). `readMpm` reads a text into the record and
// its layout, `writeMpm` writes a record back through the layout, `applyEdits` changes values of a
// record by path copy, and `perform` renders a performance record into an MSM.
export { readMpm, writeMpm } from './mpm/record/xml.js';
export type { MpmRead, MpmReadError, MpmLayout } from './mpm/record/xml.js';
export type * from './mpm/record/document.js';
export { isMalformed } from './fields/fields.js';
export type { Field, Malformed, NodeRef } from './fields/fields.js';
// What a definition and an ornament read as, and the accent a pattern gives a beat.
export { accentuationAt } from './mpm/record/definitions.js';
export type {
  AccentuationPattern,
  AccentuationTuple,
  ArticulationModifiers,
  RubatoDefinition,
} from './mpm/record/definitions.js';
export {
  ornamentDefinitionOf,
  performedFrameOf,
  poolOf,
  ornamentScaleOf,
  gradientEndpointsOf,
} from './mpm/record/ornament.js';
export type {
  OrnamentDefinition,
  OrnamentPoolNote,
  OrnamentSpread,
} from './mpm/record/ornament.js';
export type { GradientEndpoints } from './mpm/read/ornament.js';
export type { PerformedFrame } from './mpm/read/frame.js';
export {
  performancesOf,
  renderedPerformancesOf,
  globalEnvironmentOf,
  partEnvironmentsOf,
  environmentsOf,
  pulsesPerQuarterOf,
  orderedEntriesOf,
  findStyleDef,
  resolveLevel,
  partIdentityOf,
  isRenderablePart,
  midiPlacementOf,
} from './mpm/record/view.js';
export type {
  PerformanceView,
  EnvironmentView,
  EnvironmentScope,
  OrderedEntry,
  LevelDomain,
  LevelReading,
  ResolvedStyleDef,
  MidiPlacement,
} from './mpm/record/view.js';
export type { PartIdentity } from './mpm/read/parts.js';
export { applyEdits, editTo } from './expression/edits.js';
export type { Edit, EditValue, EngineFault } from './expression/edits.js';
// Authoring a record: performances, parts, instructions and definitions added, replaced and
// removed, and the metadata replaced, each by a pure function from a record to a new one
// (docs/authoring.md).
export {
  emptyMpm,
  addPerformance,
  addPart,
  updatePart,
  insertInstruction,
  removeInstruction,
  replaceInstruction,
  findInstruction,
  withoutMaps,
  insertDef,
  replaceDef,
  removeDef,
  setMetadata,
  mpmNode,
} from './mpm/record/author.js';
export type {
  Place,
  PartPlace,
  PartValues,
  PartChanges,
  AuthoringFault,
  NamedDefRecord,
  FoundInstruction,
  InstructionKey,
  MpmNodeRecords,
  MpmNodeKind,
  MpmNodeFields,
} from './mpm/record/author.js';
export { perform } from './mpm/render/perform.js';
export { performedLayout } from './mpm/render/msmTables.js';
export type { RenderOptions } from './mpm/RenderOptions.js';
export type { Report } from './prelude/report.js';

// What the renderer makes of each instruction of one map, read off the record: one reading per
// entry of `orderedEntriesOf(map)`, null where the renderer's pass skips it (docs/reading.md).
export {
  tempoReadingsOf,
  dynamicsReadingsOf,
  movementReadingsOf,
  rubatoReadingsOf,
  articulationReadingsOf,
  accentuationReadingsOf,
} from './mpm/render/readings.js';
// The pitch of an `OrnamentPoolNote`, and the vocabulary of an `OrnamentSpread`: how it shifts
// note-offs, where it aligns, and which format its frame attributes were written in.
export type { OrnamentPitchSpec } from './mpm/read/ornamentPool.js';
export { NoteOffShift } from './mpm/read/frame.js';
export type { FrameFormat, OrnamentAlignment } from './mpm/read/frame.js';
export type {
  TemporalValue,
  TemporalDomain,
  TemporalSuffix,
  TemporalText,
  WrittenSuffix,
} from './mpm/read/temporalValue.js';

// One instruction resolved as the renderer resolves it: readonly records of numbers and
// strings, with symbolic values looked up, absent attributes defaulted and spans closed
// against the next instruction (`Number.MAX_VALUE` where there is none). `tempoAt`,
// `dynamicsAt`, `positionAt` and `rubatoAt` evaluate a record at a date with the renderer's
// own arithmetic.
export { resolveTempo, tempoAt } from './mpm/data/tempo.js';
export type {
  Tempo,
  TempoSpan,
  TempoLevel,
  ConstantTempo,
  TransitioningTempo,
} from './mpm/data/tempo.js';

// Ticks ⇄ milliseconds under one `<tempo>`. `millisecondsAt` is the renderer's forward map,
// extended to be total; `dateAtMilliseconds` inverts it numerically. Both take the document's
// `@pulsesPerQuarter`.
export {
  resolveSpan,
  millisecondsAt,
  computeMillisecondsAt,
  computeElapsedMs,
  ticksForConstantTempo,
  dateAtMilliseconds,
  getTempoAt,
} from './mpm/timing.js';
export type { TempoAttributes, WithEndDate, TempoWithEndDate } from './mpm/timing.js';
export { DEFAULT_PULSES_PER_QUARTER, pulsesPerWhole, beatLengthInTicks } from './mpm/ppq.js';

export {
  resolveDynamics,
  dynamicsAt,
  isConstantDynamics,
  subNoteDynamicsSegment,
} from './mpm/data/dynamics.js';
export type { Dynamics, DeclaredDynamics } from './mpm/data/dynamics.js';
export {
  resolveMovement,
  positionAt,
  movementSegment,
  DEFAULT_CONTROLLER,
} from './mpm/data/movement.js';
export type {
  Movement,
  ConstantMovement,
  TransitioningMovement,
  DeclaredMovement,
} from './mpm/data/movement.js';
// The rubato warp and its closed-form inverse.
export { resolveRubato, rubatoAt, dateBeforeRubato } from './mpm/data/rubato.js';

// Fitting: which transition shape (`fitTransitionCurve`) or `@meanTempoAt` (`fitMeanTempoAt`,
// `meanTempoAtForElapsedTime`) explains observed values. No meico counterpart.
export { fitTransitionCurve, transitionValueAt } from './mpm/curveFit.js';
export type {
  CurveSample,
  FitTransitionOptions,
  FittedTransition,
  TransitionShape,
  TransitionSpan,
} from './mpm/curveFit.js';

export { fitMeanTempoAt, meanTempoAtForElapsedTime } from './mpm/tempoFit.js';
export type {
  FitMeanTempoOptions,
  FittedMeanTempo,
  MeanTempoForElapsedOptions,
  TempoSample,
  TempoTransitionSpan,
  TimedTempoTransitionSpan,
} from './mpm/tempoFit.js';
export type { Rubato, RubatoSpan, RubatoDeclaration } from './mpm/data/rubato.js';
export { NEUTRAL_ARTICULATION_MODIFIERS } from './mpm/record/definitions.js';
export type { Articulation } from './mpm/data/articulation.js';
export type { MetricalAccentuation } from './mpm/data/metricalAccentuation.js';
export { principalNoteId } from './mpm/data/ornament.js';
export type { Ornament } from './mpm/data/ornament.js';
export { distributionOf, minAndMaxOfDistributionList } from './mpm/data/distribution.js';
export type {
  UnknownDistributionFamily,
  Distribution,
  DistributionKind,
  UniformDistribution,
  GaussianDistribution,
  TriangularDistribution,
  BrownianNoiseDistribution,
  CompensatingTriangleDistribution,
  ListDistribution,
  MinAndMax,
} from './mpm/data/distribution.js';

// The cubic Bézier that shapes `<dynamics>` and `<movement>` transitions.
export {
  innerControlPointsXPositions,
  bezierPoint,
  sampleSegment,
  tForDate,
} from './mpm/read/bezier.js';
export type { CurvePoint } from './mpm/read/bezier.js';

// Element names of `<dated>` maps and `<header>` collections (RULE M3).
export * from './mpm/names.js';

// MIDI
export { Midi } from './midi/Midi.js';
export { EventMaker } from './midi/EventMaker.js';
export { InstrumentsDictionary } from './midi/InstrumentsDictionary.js';

// Supplementary
export type { KeyValue } from './supplementary/KeyValue.js';

// The result type of `readMpm`, `readMsm` and `distributionOf`.
export type { Result, AnyResult, Ok, Err, OkOf, ErrOf } from './prelude/result.js';
export { ok, err, isOk, isErr, unwrapOr } from './prelude/result.js';

// The sequence vocabulary: a consumer holding this package's arrays makes the same indexed reads
// under `noUncheckedIndexedAccess`, and `elementAt` and `numberAt` name what was looked for when a
// lookup comes back empty. Exported whole: the module admits a helper only by its call sites, so a
// subset would invite a consumer to write a second copy of the rest.
export type { NonEmptyArray } from './prelude/seq.js';
export {
  isNonEmpty,
  head,
  last,
  elementAt,
  elementAtOrNull,
  optionAt,
  numberAt,
  find,
  findLast,
  removeAt,
  filterMap,
  partitionWith,
  groupBy,
  foldl,
  scanl,
  zipWith,
  pairwise,
  withNext,
  partitionPoint,
  lowerBoundBy,
  upperBoundBy,
  insertionIndexBy,
} from './prelude/seq.js';

// The tree helpers that walk an `Element`, and the pretty printer, for consumers that hold one.
export * from './xml/tree.js';
export { prettyXml } from './xml/prettyPrint.js';

export { RandomNumberProvider } from './supplementary/RandomNumberProvider.js';

export { VERSION } from './version.js';
