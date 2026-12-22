/**
 * The `asynchrony` dimension: `@milliseconds.offset`, exactly linear in the document. The floors
 * that bound it are all render-side.
 */
import { ASYNCHRONY_MAP } from '../mpm/names.js';
import { NO_FINDINGS, combineAll, type Findings } from './findings.js';
import { instructionSiteRef } from './siteRef.js';
import {
  instructionsOf,
  isPresent,
  planScalar,
  requireRow,
  scalarSiteFindings,
  type PlanContext,
} from './walk.js';

/** Plan the asynchrony dimension over every `<asynchrony>` carrying an offset. */
export function planAsynchrony(context: PlanContext): Findings {
  const { sites, factor } = context;
  const row = requireRow('asynchrony', 'milliseconds.offset');
  return combineAll(
    instructionsOf(context.performance, ASYNCHRONY_MAP, 'asynchrony').map(
      ({ environment, mapName, entry, instruction }) =>
        !isPresent(instruction, row.attribute)
          ? NO_FINDINGS
          : scalarSiteFindings(
              row,
              planScalar(row, instruction, factor),
              instructionSiteRef(sites, environment, mapName, entry, row.attribute),
            ),
    ),
  );
}
