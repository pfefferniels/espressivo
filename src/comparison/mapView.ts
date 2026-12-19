/**
 * A map as the comparison reads it: its entries in the renderer's order, the style in scope at
 * each, and its span law. Built once per map element when a document is prepared
 * (`parts.ts`'s `readScopes`) and read by every dimension reader after that.
 */
import { elementAt } from '../prelude/seq.js';
import type { Element } from '../xml/XomTypes.js';
import { orderedEntries, styleNamesOf, type DatedEntry } from '../mpm/read/datedView.js';
import type { MpmEnvironment } from '../mpm/read/mpmTree.js';
import { spanEndRuleOf, type SpanEndRule } from './spanEnds.js';

/**
 * One map, ordered the way the renderer reads it, with its span law attached.
 *
 * `entries` is `datedView`'s date-stable view, NOT document order: `GenericMap.parseData`
 * indexes by a backwards insertion scan and then rewrites the document to match, so the renderer
 * sees this order and a comparison using document order would integrate the wrong curve over the
 * wrong interval. The view is computed in memory and the tree is left exactly as parsed.
 *
 * `styleNames[i]` is the style in scope at view position `i` by the POSITIONAL rule
 * (`GenericMap.findStyleSwitchAt`), which is what `TempoMap`/`DynamicsMap` call — not the public
 * `getStyleAt(date)`. The two disagree whenever an instruction precedes a `<style>` at the same
 * date, and the disagreement changes a rendered value rather than a lookup path.
 */
export interface OrderedMapView {
  readonly mapName: string;
  readonly element: Element;
  readonly entries: readonly DatedEntry[];
  /** Index-aligned with `entries`; null before the map's first `<style>` switch. */
  readonly styleNames: readonly (string | null)[];
  /** Null for a map name the MPM model does not define (e.g. a corpus `gestureMap`). */
  readonly spanEndRule: SpanEndRule | null;
  /**
   * Per-entry resolution, for a view whose entries come from TWO documents (the edit states).
   *
   * ABSENT on every view {@link mapViewOf} builds, where one document's tick grid and one style
   * environment govern the whole map and the reader's own arguments say so. The edit path is the
   * one caller that needs otherwise: an intermediate state is A's map with some of B's
   * instructions in it, and each instruction keeps the resolution it PERFORMS (see
   * `editState.ts`).
   *
   * Two things vary per entry and nothing else does: the tick `scaleFactor` onto the common grid
   * (the documents may declare different `@pulsesPerQuarter`, and tick-VALUED attributes such as
   * `@frameLength` are scaled with it, not only dates) and the pair of environments a symbolic
   * level or a `@name.ref` resolves against. `styleNames` is already per entry.
   */
  readonly entryResolutions?: readonly EntryResolution[];
}

/** What one entry of a mixed view resolves against; see {@link OrderedMapView.entryResolutions}. */
export interface EntryResolution {
  readonly scaleFactor: number;
  readonly environment: MpmEnvironment;
  readonly globalEnvironment: MpmEnvironment;
}

/**
 * The view of the map `element`, filed under `mapName`. O(n²) worst case in the map's n entries,
 * `orderedEntries`' insertion scan.
 */
export function mapViewOf(mapName: string, element: Element): OrderedMapView {
  const entries = orderedEntries(element);
  return {
    mapName,
    element,
    entries,
    styleNames: styleNamesOf(entries),
    spanEndRule: spanEndRuleOf(mapName),
  };
}

/**
 * The resolution governing entry `index`: the view's own where it has one, else the caller's.
 *
 * Every reader goes through this rather than closing over its `scaleFactor` argument, so a
 * mixed view is read correctly by construction instead of by each reader remembering to ask.
 */
export function resolutionAt(
  view: OrderedMapView,
  index: number,
  scaleFactor: number,
  environment: MpmEnvironment,
  globalEnvironment: MpmEnvironment,
): EntryResolution {
  return (
    view.entryResolutions?.[index] ?? {
      scaleFactor,
      environment,
      globalEnvironment,
    }
  );
}

/** The common-tick date of entry `index`, which is the one quantity every reader needs. */
export function entryTicksAt(view: OrderedMapView, index: number, scaleFactor: number): number {
  return (
    elementAt(view.entries, index, 'an ordered map view entry list').date *
    (view.entryResolutions?.[index]?.scaleFactor ?? scaleFactor)
  );
}
