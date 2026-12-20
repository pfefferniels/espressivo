/**
 * Parts, map resolution and part matching — where the *two* shadowing rules
 * live.
 *
 * ## Maps shadow wholesale; style defs do not
 *
 * the design keeps these apart; conflating them is a bug with audible consequences:
 *
 * - Maps. `Performance.resolvePartMaps` is `dated.getMap(TYPE) ?? global`, per type. A
 *   part-local `tempoMap` replaces the global one entirely, including for dates it does not
 *   cover, and an empty `<dynamicsMap/>` is non-null and therefore shadows too. A part with no
 *   MPM counterpart inherits the global set wholesale.
 * - Style defs. `GenericMap.getStyle` falls back local → global per style name, so a
 *   part header declaring `styleDef name="A"` hides the global `"A"` entirely, defs and all,
 *   with no per-def merge, while leaving the global `"B"` visible.
 *
 * Only the first rule is implemented here. The second is `findStyleDef`'s (`mpm/record/view`)
 * and must stay so — the design says resolution "must go through the style scope, never through
 * a direct header scan" — so
 * this module carries the environments a level resolution needs and never resolves one itself.
 *
 * ## Which parts exist at all
 *
 * `Part.readFrom` refuses a `<part>` whose `@number`, `@midi.channel` or `@midi.port` is missing
 * or empty, `Part.fromXml` returns that refusal, and `Performance.readFrom` reports it and skips
 * past the part. Such a `<part>` is never performed, and charging a document for material the
 * renderer discards is what the design rules out in the neighbouring case: a
 * global-vs-part-local encoding difference with identical resolved curves "is distance 0 plus a
 * structural note — which is correct: it is not performed". A non-renderable part is therefore
 * excluded from matching and flagged, not compared against neutral.
 */
import { elementAt, filterMap, partitionWith } from '../prelude/index.js';
import type { MapRecord, PartRecord } from '../mpm/record/document.js';
import { isMalformed } from '../mpm/record/fields.js';
import type { EnvironmentView, PerformanceView } from '../mpm/record/view.js';
import { mapViewOf, type OrderedMapView } from './mapView.js';

/**
 * One evaluation scope: the global environment, or one `<part>` with the global one behind
 * it.
 *
 * `maps` is already resolved — part-local first, global second, wholesale. Every downstream
 * reader takes the map from here and never repeats the fallback, which keeps the
 * empty-map-shadows rule in one place instead of at each call site.
 */
export interface ComparisonScope {
  readonly scope: 'global' | 'part';
  /** Position among the performance's `<part>` children; null for the global scope. */
  readonly partIndex: number | null;
  /** `@number` as an integer, or null when absent, empty or unparseable. */
  readonly number: number | null;
  /** `@name`, or null when absent. Note the raw read: the renderer would write `""`. */
  readonly name: string | null;
  /**
   * Whether `Part.fromXml` would have produced a part at all.
   *
   * Always true for the global scope. False means the renderer drops this `<part>` whole,
   * and it is reported as a structural note rather than compared.
   */
  readonly renderable: boolean;
  /** The environment this scope reads its own maps and style collections from. */
  readonly environment: EnvironmentView;
  /** Map local name → map, after wholesale part-over-global resolution. */
  readonly maps: ReadonlyMap<string, MapRecord>;
  /** Map local name → the view of that map, one per entry of {@link maps}. */
  readonly views: ReadonlyMap<string, OrderedMapView>;
}

/** `@number` the way `Part.parseData:108` reads it, with its rejection rule applied first. */
function readPartNumber(part: PartRecord): number | null {
  const number = part.number;
  if (number === null) return null;
  const parsed = isMalformed(number) ? parseInt(number.malformed) : number;
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Whether the renderer renders `part`: it carries `@number`, `@midi.channel` and `@midi.port`,
 * none of them empty (`isRenderableMpmPart`'s rule). O(1).
 */
function isRenderablePart(part: PartRecord): boolean {
  return [part.number, part.midiChannel, part.midiPort].every(
    (field) => field !== null && !(isMalformed(field) && field.malformed === ''),
  );
}

/**
 * Part-over-global map resolution, wholesale.
 *
 * The union of both environments' map names rather than the renderer's fixed twelve fields: on
 * those twelve this is exactly `resolvePartMaps`, and on a map name the model does not define —
 * the surveyed corpus has a `gestureMap` — it keeps the map visible for reporting.
 * `spanEndRuleOf` later decides that such a map has no law to apply.
 *
 * `part.maps.has(name)` rather than a truthiness test on the map: that *is* the
 * empty-map-shadows rule, since an empty `<dynamicsMap/>` is a good map and must win over
 * the global one.
 */
export function resolveScopeMaps(
  part: EnvironmentView,
  global: EnvironmentView,
): ReadonlyMap<string, MapRecord> {
  const resolved = new Map<string, MapRecord>();
  for (const [name, element] of global.maps) resolved.set(name, element);
  for (const [name, element] of part.maps) resolved.set(name, element);
  return resolved;
}

/**
 * The scopes one performance is evaluated over, each with the view of every map it resolves.
 *
 * *"Documents that are global-only on both sides evaluate once, not per part."* That
 * decision needs both documents, so it is not taken here — this returns the global scope and
 * every part scope, and {@link matchScopes} is where a pair with no parts on either side
 * collapses to the single global evaluation.
 *
 * A global map that several scopes resolve is viewed once and its view shared: a view depends
 * on its element alone. O(maps) views, each {@link mapViewOf}'s cost.
 */
export function readScopes(performance: PerformanceView): readonly ComparisonScope[] {
  const viewed = new Map<MapRecord, OrderedMapView>();
  const viewsOf = (maps: ReadonlyMap<string, MapRecord>): ReadonlyMap<string, OrderedMapView> =>
    new Map(
      [...maps].map(([name, element]) => {
        const view = viewed.get(element) ?? mapViewOf(name, element);
        viewed.set(element, view);
        return [name, view] as const;
      }),
    );

  const globalMaps = new Map(performance.global.maps);
  const global: ComparisonScope = {
    scope: 'global',
    partIndex: null,
    number: null,
    name: performance.performance.name,
    renderable: true,
    environment: performance.global,
    maps: globalMaps,
    views: viewsOf(globalMaps),
  };

  const parts = performance.parts.map((environment, partIndex): ComparisonScope => {
    const part = elementAt(performance.performance.parts, partIndex, 'the performance part list');
    const maps = resolveScopeMaps(environment, performance.global);
    return {
      scope: 'part',
      partIndex,
      number: readPartNumber(part),
      name: part.name,
      renderable: isRenderablePart(part),
      environment,
      maps,
      views: viewsOf(maps),
    };
  });

  return [global, ...parts];
}

/**
 * One row of the `parts` array: a matched pair, or one side against neutral.
 *
 * `matched` false with a non-null `numberA` and null `numberB` is "A has this part and B does
 * not", which is compared against the neutral curve and reported as a structural note — not an
 * error and not an exclusion, since a pair-dependent part set would break the metric the same way a
 * pair-dependent dimension set would.
 */
export interface ScopePairing {
  readonly scope: 'global' | 'part';
  readonly numberA: number | null;
  readonly numberB: number | null;
  readonly nameA: string | null;
  readonly nameB: string | null;
  readonly matched: boolean;
  /** True when both sides are present and their `@name` disagrees (the design reports it). */
  readonly nameDisagreement: boolean;
  /** Null on the side that has no scope here. */
  readonly a: ComparisonScope | null;
  readonly b: ComparisonScope | null;
}

/**
 * Match two performances' scopes: global to global, parts by `@number`.
 *
 * The union, in a deterministic order — the design requires that `compare(a,b)` and `compare(b,a)`
 * agree bit for bit, so the row order may not depend on which document is `a`. Numbered
 * parts sort by number; parts with no usable `@number` cannot be matched at all and follow
 * in document order, each against neutral.
 *
 * Non-renderable parts are dropped before matching, for the reason in the module header.
 */
export function matchScopes(
  a: readonly ComparisonScope[],
  b: readonly ComparisonScope[],
): readonly ScopePairing[] {
  const globalA = a.find((scope) => scope.scope === 'global') ?? null;
  const globalB = b.find((scope) => scope.scope === 'global') ?? null;

  const pairings: ScopePairing[] = [
    {
      scope: 'global',
      numberA: null,
      numberB: null,
      nameA: globalA?.name ?? null,
      nameB: globalB?.name ?? null,
      matched: globalA !== null && globalB !== null,
      nameDisagreement: false,
      a: globalA,
      b: globalB,
    },
  ];

  // The renderable parts of one side, split into the ones a `@number` can match and the ones it
  // cannot. `partitionWith` makes the two halves complementary by construction and preserves
  // document order in each, which is what the tail block depends on.
  const renderableParts = (scopes: readonly ComparisonScope[]) =>
    partitionWith(
      scopes.filter((scope) => scope.scope === 'part' && scope.renderable),
      (part) => part.number !== null,
    );
  const partsA = renderableParts(a);
  const partsB = renderableParts(b);

  // `partitionWith`'s predicate is not a type guard, so `yes` still declares `number | null`;
  // the `=== null` test narrows it where the entry is built. It cannot fire — the alternative is
  // an `as number` asserting what the split already established.
  const numbered = (scopes: readonly ComparisonScope[]) =>
    new Map(
      filterMap(scopes, (scope) =>
        scope.number === null ? null : ([scope.number, scope] as const),
      ),
    );
  const byNumberA = numbered(partsA.yes);
  const byNumberB = numbered(partsB.yes);

  const numbers = [...new Set([...byNumberA.keys(), ...byNumberB.keys()])].sort((x, y) => x - y);
  for (const number of numbers) {
    const scopeA = byNumberA.get(number) ?? null;
    const scopeB = byNumberB.get(number) ?? null;
    pairings.push({
      scope: 'part',
      numberA: scopeA === null ? null : number,
      numberB: scopeB === null ? null : number,
      nameA: scopeA?.name ?? null,
      nameB: scopeB?.name ?? null,
      matched: scopeA !== null && scopeB !== null,
      nameDisagreement:
        scopeA !== null && scopeB !== null && (scopeA.name ?? '') !== (scopeB.name ?? ''),
      a: scopeA,
      b: scopeB,
    });
  }

  // Parts with no usable @number, each against neutral. They keep document order, which is
  // symmetric because the A-side block always precedes the B-side block regardless of which
  // document was passed first.
  for (const scope of partsA.no)
    pairings.push({
      scope: 'part',
      numberA: null,
      numberB: null,
      nameA: scope.name,
      nameB: null,
      matched: false,
      nameDisagreement: false,
      a: scope,
      b: null,
    });
  for (const scope of partsB.no)
    pairings.push({
      scope: 'part',
      numberA: null,
      numberB: null,
      nameA: null,
      nameB: scope.name,
      matched: false,
      nameDisagreement: false,
      a: null,
      b: scope,
    });

  return pairings;
}
