/**
 * Where a map the renderer reads finds its styles: the environment it belongs to, the global
 * environment behind it, and the definitions of each style read so far in the render.
 */
import { mapPresent, type Report } from '../../prelude/index.js';
import {
  ARTICULATION_STYLE,
  METRICAL_ACCENTUATION_STYLE,
  ORNAMENTATION_STYLE,
  RUBATO_STYLE,
} from '../names.js';
import type { StyleDefRecord } from '../record/document.js';
import {
  accentuationPatternOf,
  articulationDefinitionOf,
  definitionsIn,
  rubatoDefinitionOf,
  type AccentuationPattern,
  type ArticulationModifiers,
  type RubatoDefinition,
} from '../record/definitions.js';
import { ornamentDefinitionOf, type OrnamentDefinition } from '../record/ornament.js';
import { findStyleDef, type EnvironmentView } from '../record/view.js';

/** The definition each kind of style holds, by the kind's name. */
export interface DefinitionOfKind {
  readonly articulation: ArticulationModifiers;
  readonly rubato: RubatoDefinition;
  readonly metricalAccentuation: AccentuationPattern;
  readonly ornamentation: OrnamentDefinition;
}

/** A kind of style whose definitions the renderer reads beyond a level's value. */
export type DefinitionKind = keyof DefinitionOfKind;

/** The definitions of one style, by name. */
export type Definitions<K extends DefinitionKind> = ReadonlyMap<string, DefinitionOfKind[K]>;

/** How each kind's style is found and its definitions read. */
const DEFINITION_KINDS: {
  readonly [K in DefinitionKind]: {
    readonly styleKind: string;
    readonly read: (styleDef: StyleDefRecord, report: Report) => Definitions<K>;
  };
} = {
  articulation: {
    styleKind: ARTICULATION_STYLE,
    read: (styleDef, report) =>
      definitionsIn(styleDef, 'articulationDef', articulationDefinitionOf, report),
  },
  rubato: {
    styleKind: RUBATO_STYLE,
    read: (styleDef, report) => definitionsIn(styleDef, 'rubatoDef', rubatoDefinitionOf, report),
  },
  metricalAccentuation: {
    styleKind: METRICAL_ACCENTUATION_STYLE,
    read: (styleDef, report) =>
      definitionsIn(styleDef, 'accentuationPatternDef', accentuationPatternOf, report),
  },
  ornamentation: {
    styleKind: ORNAMENTATION_STYLE,
    read: (styleDef, report) =>
      definitionsIn(
        styleDef,
        'ornamentDef',
        (def, sink) =>
          mapPresent(ornamentDefinitionOf(def, sink), (definition) => ({
            name: definition.name,
            definition,
          })),
        report,
      ),
  },
};

/**
 * The definitions of the styles one render has read, each style's read once: its repairs and
 * refusals are reported the first time a map looks it up, and never again.
 */
export class StyleDefinitions {
  private readonly read = new Map<StyleDefRecord, ReadonlyMap<string, unknown>>();

  /** The definitions of kind `kind` that `styleDef` holds. O(definitions) the first time. */
  of<K extends DefinitionKind>(kind: K, styleDef: StyleDefRecord, report: Report): Definitions<K> {
    const known = this.read.get(styleDef);
    // Sound: a style is read under the one kind whose collection holds it, the kind it is
    // looked up by, and stored under itself.
    if (known !== undefined) return known as Definitions<K>;
    const definitions = DEFINITION_KINDS[kind].read(styleDef, report);
    this.read.set(styleDef, definitions);
    return definitions;
  }
}

/** Where one map finds its styles. */
export interface RenderScope {
  /** The environment the map belongs to. */
  readonly environment: EnvironmentView;
  /** The performance's global environment, which a part's style falls back to. */
  readonly global: EnvironmentView;
  /** The render's definitions read so far. */
  readonly definitions: StyleDefinitions;
}

/**
 * The definitions of the style named `styleName` in kind `kind`, found as `findStyleDef` finds
 * it: null where there is no such style, which differs from a style that holds none. O(styles),
 * and O(definitions) the first time a style is read.
 */
export function styleDefinitions<K extends DefinitionKind>(
  scope: RenderScope,
  kind: K,
  styleName: string | null,
  report: Report,
): Definitions<K> | null {
  const found = findStyleDef(
    DEFINITION_KINDS[kind].styleKind,
    styleName,
    scope.environment,
    scope.global,
  );
  return found === null ? null : scope.definitions.of(kind, found.styleDef, report);
}
