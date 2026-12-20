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
export { AbstractXmlSubtree } from './xml/AbstractXmlSubtree.js';
export { MeicoError, MissingNodeError } from './xml/errors.js';

// MEI
export { Mei } from './mei/Mei.js';
export type { StaffProvenance } from './mei/Mei.js';
export { convertMei, DEFAULT_MEI_CONVERSION } from './mei/Mei2MsmConverter.js';
export type { ConvertedMovement, MeiConversionSettings } from './mei/Mei2MsmConverter.js';

// MSM
export { Msm } from './msm/Msm.js';
export { Goto } from './msm/Goto.js';
// Option types of the `Msm.add*` writing surface.
export type {
  AddNoteOptions,
  AddPartOptions,
  AddPedalOptions,
  AddProgramChangeOptions,
  AddRestOptions,
  AddSectionOptions,
  AddTimeSignatureOptions,
  MsmMapName,
  PedalState,
} from './msm/write.js';
// The MSM record: an MSM document as an immutable value. `readMsm` reads a text into the record
// and its layout, `writeMsm` writes a record back through the layout.
export { readMsm, writeMsm } from './msm/record/xml.js';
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
// What a definition and an ornament read as, which the object model's readings return too.
export type {
  AccentuationPattern,
  ArticulationModifiers,
  RubatoDefinition,
} from './mpm/record/definitions.js';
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
export { perform } from './mpm/render/perform.js';
export { performedLayout } from './mpm/render/msmTables.js';
export type { Performer } from './msm/Msm.js';
export type { RenderOptions } from './mpm/RenderOptions.js';
export type { Report } from './prelude/report.js';

// MPM
export { Mpm } from './mpm/Mpm.js';

// The MPM object model, for writing a document and for asking one instruction what the renderer
// makes of it (docs/reading.md): each reading reads the element as a record, through the
// renderer's readers. `new Mpm(text)` normalizes as it parses (sorts maps, fills defaults), so
// the tree is not byte-faithful to the input.

// `<performance>` → `<global>` / `<part>`, each with a `<header>` and a `<dated>`.
export { Performance } from './mpm/elements/Performance.js';
export { Global } from './mpm/elements/Global.js';
export { Part } from './mpm/elements/Part.js';
export { Header } from './mpm/elements/Header.js';
export { Dated } from './mpm/elements/Dated.js';
// `<metadata>` and its children.
export { Metadata } from './mpm/elements/metadata/Metadata.js';
export { Author } from './mpm/elements/metadata/Author.js';
export { Comment } from './mpm/elements/metadata/Comment.js';
export { RelatedResource } from './mpm/elements/metadata/RelatedResource.js';

// The instruction maps: `GenericMap` is the read surface of any map; each subclass adds
// `get*DataOf(index)`, which resolves one instruction into a record below.
export { GenericMap } from './mpm/elements/maps/GenericMap.js';
export { TempoMap, type AddTempoOptions } from './mpm/elements/maps/TempoMap.js';
export { DynamicsMap, type AddDynamicsOptions } from './mpm/elements/maps/DynamicsMap.js';
export {
  ArticulationMap,
  type AddArticulationOptions,
} from './mpm/elements/maps/ArticulationMap.js';
export { MovementMap, type AddMovementOptions } from './mpm/elements/maps/MovementMap.js';
export { RubatoMap, type AddRubatoOptions } from './mpm/elements/maps/RubatoMap.js';
export { OrnamentationMap, type AddOrnamentOptions } from './mpm/elements/maps/OrnamentationMap.js';
// The note pool type of `AddOrnamentOptions.notes`.
export { OrnamentNote } from './mpm/elements/maps/data/OrnamentNote.js';
export type { OrnamentPitchSpec } from './mpm/read/ornamentPool.js';
export {
  MetricalAccentuationMap,
  type AddAccentuationPatternOptions,
} from './mpm/elements/maps/MetricalAccentuationMap.js';
export { AsynchronyMap, type AddAsynchronyOptions } from './mpm/elements/maps/AsynchronyMap.js';
export {
  ImprecisionMap,
  type AddDistributionOptions,
  type DistributionPatch,
  type DistributionSpan,
} from './mpm/elements/maps/ImprecisionMap.js';

// Map kinds: `Dated.getMapOfKind` is typed through `MapOfKind`; `mapOfKind` is the checked
// narrowing of a map already held.
export { MAP_KINDS, isMapKind, mapOfKind } from './mpm/elements/maps/map.js';
export type { MapKind, MapOfKind } from './mpm/elements/maps/map.js';

// Style collections: symbolic levels (`volume="forte"`, `bpm="Allegro"`) resolve against a
// `<styleDef>`, local header first, global second.
export {
  Style,
  styleOfKind,
  styleKindOfCollection,
  collectionNameOfKind,
  numericBpmValue,
  numericDynamicsValue,
} from './mpm/elements/styles/style.js';
export type {
  StyleKind,
  DefOfStyleKind,
  AnyStyle,
  StyleOfKind,
  TempoStyle,
  DynamicsStyle,
  ArticulationStyle,
  MetricalAccentuationStyle,
  RubatoStyle,
  OrnamentationStyle,
} from './mpm/elements/styles/style.js';

// Style definitions.
export { TempoDef } from './mpm/elements/styles/defs/TempoDef.js';
export { DynamicsDef } from './mpm/elements/styles/defs/DynamicsDef.js';
export { ArticulationDef } from './mpm/elements/styles/defs/ArticulationDef.js';
export { RubatoDef } from './mpm/elements/styles/defs/RubatoDef.js';
export {
  AccentuationPatternDef,
  type AccentuationTuple,
} from './mpm/elements/styles/defs/AccentuationPatternDef.js';
export { OrnamentDef } from './mpm/elements/styles/defs/OrnamentDef.js';
// `TemporalSpread` and the vocabularies its signatures use.
export {
  TemporalSpread,
  FrameDomain,
  NoteOffShift,
  type OrnamentAlignment,
  type MpmSourceFormat,
} from './mpm/elements/styles/defs/TemporalSpread.js';
export type {
  TemporalValue,
  TemporalDomain,
  TemporalSuffix,
  TemporalText,
  WrittenSuffix,
} from './mpm/read/temporalValue.js';
export { DynamicsGradient } from './mpm/elements/styles/defs/DynamicsGradient.js';
export { matchDef } from './mpm/elements/styles/defs/def.js';
export type { Def, DefKind } from './mpm/elements/styles/defs/def.js';

// One instruction resolved as the renderer resolves it: readonly records of numbers and
// strings, with symbolic values looked up, absent attributes defaulted and spans closed
// against the next instruction (`Number.MAX_VALUE` where there is none). `tempoAt`,
// `dynamicsAt`, `positionAt` and `rubatoAt` evaluate a record at a date with the renderer's
// own arithmetic.
export { resolveTempo, tempoAt } from './mpm/elements/maps/data/tempo.js';
export type {
  Tempo,
  TempoSpan,
  TempoLevel,
  ConstantTempo,
  TransitioningTempo,
} from './mpm/elements/maps/data/tempo.js';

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
export type { WithEndDate, TempoWithEndDate } from './mpm/timing.js';
export { DEFAULT_PULSES_PER_QUARTER, pulsesPerWhole, beatLengthInTicks } from './mpm/ppq.js';

export {
  resolveDynamics,
  dynamicsAt,
  isConstantDynamics,
  subNoteDynamicsSegment,
} from './mpm/elements/maps/data/dynamics.js';
export type { Dynamics, DeclaredDynamics } from './mpm/elements/maps/data/dynamics.js';
export {
  resolveMovement,
  positionAt,
  movementSegment,
  DEFAULT_CONTROLLER,
} from './mpm/elements/maps/data/movement.js';
export type {
  Movement,
  ConstantMovement,
  TransitioningMovement,
  DeclaredMovement,
} from './mpm/elements/maps/data/movement.js';
// The rubato warp and its closed-form inverse.
export { resolveRubato, rubatoAt, dateBeforeRubato } from './mpm/elements/maps/data/rubato.js';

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
export type { Rubato, RubatoSpan, RubatoDeclaration } from './mpm/elements/maps/data/rubato.js';
export { articulateNote } from './mpm/elements/maps/data/articulation.js';
export { NEUTRAL_ARTICULATION_MODIFIERS } from './mpm/record/definitions.js';
export type { Articulation } from './mpm/elements/maps/data/articulation.js';
export type { MetricalAccentuation } from './mpm/elements/maps/data/metricalAccentuation.js';
export { principalNoteId } from './mpm/elements/maps/data/ornament.js';
export type { Ornament, OrnamentGeneration } from './mpm/elements/maps/data/ornament.js';
export {
  parseDistribution,
  minAndMaxOfDistributionList,
} from './mpm/elements/maps/data/distribution.js';
export type {
  Distribution,
  DistributionKind,
  UniformDistribution,
  GaussianDistribution,
  TriangularDistribution,
  BrownianNoiseDistribution,
  CompensatingTriangleDistribution,
  ListDistribution,
  MinAndMax,
} from './mpm/elements/maps/data/distribution.js';

// The cubic Bézier that shapes `<dynamics>` and `<movement>` transitions.
export {
  innerControlPointsXPositions,
  bezierPoint,
  sampleSegment,
  tForDate,
} from './mpm/elements/maps/data/bezier.js';
export type { CurvePoint } from './mpm/elements/maps/data/bezier.js';

// Element names of `<dated>` maps and `<header>` collections (RULE M3).
export * from './mpm/names.js';

// MIDI
export { Midi } from './midi/Midi.js';
export { EventMaker } from './midi/EventMaker.js';
export { InstrumentsDictionary } from './midi/InstrumentsDictionary.js';

// Supplementary
export type { KeyValue } from './supplementary/KeyValue.js';

// The result type of the `*Def` factories, `Performance.fromName`, `Part.fromValues` and
// `Style.parse`.
export type { Result, AnyResult, Ok, Err, OkOf, ErrOf } from './prelude/result.js';
export { ok, err, isOk, isErr, unwrapOr } from './prelude/result.js';

export { RandomNumberProvider } from './supplementary/RandomNumberProvider.js';

export { VERSION } from './version.js';
