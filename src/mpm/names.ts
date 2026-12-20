/**
 * The MPM vocabulary: the namespace URI, the six `styleDef` collection names that live in
 * a `<header>`, and the thirteen map names that live in a `<dated>`.
 *
 * This module imports nothing, and that is its entire reason to exist. Every element module
 * under `elements/` needs these names; while they lived on the `Mpm` class, reading one meant
 * importing `Mpm`, and `Mpm` imports the element modules back — the cycle that made
 * deep-importing an element module throw (ARCHITECTURE.md RULE M3). Keep this file a leaf:
 * adding any import here re-opens the cycle for all 31 element modules at once.
 *
 * `Mpm` re-exports every name below as a static member of the same name and value, so
 * `Mpm.TEMPO_MAP` and friends stay valid for callers outside `src/mpm/`.
 *
 * Values are Java's, from `meico.mpm.Mpm`'s static fields.
 */

export const MPM_NAMESPACE = 'http://www.cemfi.de/mpm/ns/1.0';

// type constants of style definitions in the header environment
export const ARTICULATION_STYLE = 'articulationStyles';
export const ORNAMENTATION_STYLE = 'ornamentationStyles';
export const DYNAMICS_STYLE = 'dynamicsStyles';
export const METRICAL_ACCENTUATION_STYLE = 'metricalAccentuationStyles';
export const TEMPO_STYLE = 'tempoStyles';
export const RUBATO_STYLE = 'rubatoStyles';

// map type constants that occur in the dated environment
export const ARTICULATION_MAP = 'articulationMap';
export const ORNAMENTATION_MAP = 'ornamentationMap';
export const DYNAMICS_MAP = 'dynamicsMap';
export const MOVEMENT_MAP = 'movementMap';
export const METRICAL_ACCENTUATION_MAP = 'metricalAccentuationMap';
export const TEMPO_MAP = 'tempoMap';
export const RUBATO_MAP = 'rubatoMap';
export const ASYNCHRONY_MAP = 'asynchronyMap';
export const IMPRECISION_MAP = 'imprecisionMap';
export const IMPRECISION_MAP_TIMING = 'imprecisionMap.timing';
export const IMPRECISION_MAP_DYNAMICS = 'imprecisionMap.dynamics';
export const IMPRECISION_MAP_TONEDURATION = 'imprecisionMap.toneduration';
export const IMPRECISION_MAP_TUNING = 'imprecisionMap.tuning';

/**
 * Membership by name shape rather than by the lists above: a `<dated>` holds any element whose
 * local name contains `Map`, plus `score`; a `<header>` any that contains `Styles`. That shape
 * is what carries a vendor's `gestureMap` through a round trip instead of dropping it as
 * unknown.
 *
 * Four readers ask this question — `Dated.parseData`, `Header.parseData`,
 * `GenericMap.sourceElement`'s validation and the expression tree's environment reader — and
 * they have to agree, so the rule lives with the vocabulary rather than at each site.
 */
export function isMapName(localName: string): boolean {
  return localName.includes('Map') || localName === 'score';
}

export function isStyleCollectionName(localName: string): boolean {
  return localName.includes('Styles');
}

/**
 * Whether `elementName` is a local name of the MPM vocabulary.
 *
 * Mirrors `Mpm.java:193-255` case for case and in the same order, with three additions, so the
 * table is a superset of the reference's and rejects nothing the reference accepts:
 *
 * - `'accentuation'` and `'dynamicsGradient'`, the correct spellings of two names the reference
 *   misspells (Mpm.java:214, :218). The misspellings stay alongside them, since a document
 *   written by Java meico may legitimately carry them (PARITY.md TD2).
 * - `note`, the pool child an MPM v3 `<ornament>` may carry, which the spec puts in the MPM
 *   namespace. No v2 document has an `<ornament>` with children at all, so no previous answer
 *   changes.
 *
 * Every case is empty and falls through to the single `return true`: the switch is a membership
 * table, not a dispatch.
 *
 * Postcondition: true for exactly the names of the switch; the name is compared as is, so a
 * near-miss such as `'accentuation  '` is false.
 */
export function isMpmElementName(elementName: string): boolean {
  switch (elementName) {
    case 'mpm':

    // falls through — metadata environment
    case 'metadata':
    case 'author':
    case 'comment':
    case 'relatedResources':
    case 'resource':

    // falls through — performance, global/part and header environment
    case 'performance':
    case 'global':
    case 'part':
    case 'header':
    case 'styleDef':
    case ARTICULATION_STYLE:
    case 'articulationDef':
    case DYNAMICS_STYLE:
    case 'dynamicsDef':
    case METRICAL_ACCENTUATION_STYLE:
    case 'accentuationPatternDef':
    case 'accentuation ': // Mpm.java:214's trailing space, kept for Java-written files
    case 'accentuation':
    case ORNAMENTATION_STYLE:
    case 'ornamentDef':
    case 'temporalSpread':
    case 'dynamcisGradient': // Mpm.java:218's misspelling, kept for Java-written files
    case 'dynamicsGradient':
    case RUBATO_STYLE:
    case 'rubatoDef':
    case TEMPO_STYLE:
    case 'tempoDef':

    // falls through — dated environment
    case 'dated':
    case 'style':
    case ARTICULATION_MAP:
    case 'articulation':
    case ASYNCHRONY_MAP:
    case 'asynchrony':
    case DYNAMICS_MAP:
    case 'dynamics':
    case IMPRECISION_MAP:
    case IMPRECISION_MAP_DYNAMICS:
    case IMPRECISION_MAP_TIMING:
    case IMPRECISION_MAP_TONEDURATION:
    case IMPRECISION_MAP_TUNING:
    case 'distribution.uniform':
    case 'distribution.gaussian':
    case 'distribution.triangular':
    case 'distribution.correlated.brownianNoise':
    case 'distribution.correlated.compensatingTriangle':
    case 'distribution.list':
    case 'measurement':
    case METRICAL_ACCENTUATION_MAP:
    case 'accentuationPattern':
    case ORNAMENTATION_MAP:
    case 'ornament':
    case 'note':
    case RUBATO_MAP:
    case 'rubato':
    case TEMPO_MAP:
    case 'tempo':
      return true;
  }
  return false;
}
