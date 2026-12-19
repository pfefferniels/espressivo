/**
 * The `accentuation` dimension: `accentuationPattern@scale`, the single site.
 *
 * The def triple `(@value, @transition.from, @transition.to)` is positively homogeneous of
 * degree 1 with `@scale`, so scaling both would apply `s²`. `@scale` is chosen because it is the
 * per-instruction lever, while one def is addressed from any number of instructions in any part.
 * The attribute is mandatory — absent, the renderer drops the whole instruction — so `s = 0` is
 * written `"0"`, never expressed by deleting it, and an absent `@scale` is never materialized.
 */
import { METRICAL_ACCENTUATION_MAP } from '../mpm/names.js';
import { presentNumber } from '../mpm/read/attributes.js';
import {
  NO_FINDINGS,
  PRESENT,
  REPORTS_VELOCITY,
  combine,
  contributed,
  counted,
  edited,
  noted,
  type Findings,
} from './findings.js';
import {
  ACCENTUATION_ANCHOR_ELEMENT,
  ACCENTUATION_DEF_ELEMENT,
  ACCENTUATION_STYLE_COLLECTION,
  LOOP_ATTRIBUTE,
  STICK_TO_MEASURES_ATTRIBUTE,
} from './registry.js';
import { instructionSiteRef, type SiteRef } from './siteRef.js';
import { findStyleDef } from '../mpm/read/styleScope.js';
import {
  findNamedDef,
  instructionsOf,
  planScalar,
  refusedSite,
  requireRow,
  type InstructionSite,
  type PlanContext,
} from './walk.js';

/** Plan the accentuation dimension over every `<accentuationPattern>` carrying `@scale`. */
export function planAccentuation(context: PlanContext): Findings {
  return combine(
    REPORTS_VELOCITY,
    ...instructionsOf(context.performance, METRICAL_ACCENTUATION_MAP, 'accentuationPattern').map(
      (site) => planPattern(context, site),
    ),
  );
}

function planPattern(context: PlanContext, instruction: InstructionSite): Findings {
  const { read, factor } = context;
  const row = requireRow('accentuationPattern', 'scale');
  const { environment, mapName, entry } = instruction;
  const element = entry.element;
  if (read(element, row.attribute) === null) return NO_FINDINGS;
  const site = instructionSiteRef(environment, mapName, entry, row.attribute);
  const planned = planScalar(read, row, element, factor);
  if (!planned.ok) return combine(PRESENT, refusedSite(row, planned.error, site));

  const scale = Math.abs(planned.value.value);
  const amplitude = accentuationAmplitude(context, instruction);
  const estimate = scale * amplitude;
  return combine(
    counted('transformed'),
    edited(planned.value.edit),
    spanNote(context, instruction, site),
    Number.isFinite(estimate)
      ? contributed(0, estimate)
      : noted(
          'non-finite-result',
          'accentuation',
          site,
          `the velocity estimate ${scale} × ${amplitude} overflows, so no coefficient is ` +
            'reported for this site — the written @scale is unaffected',
        ),
    noted(
      'accentuation-beats-unverifiable',
      'accentuation',
      site,
      'the velocity estimate is |scale| × the largest amplitude declared on the def’s own ' +
        '@beat anchors; the rendered beat argument needs the MSM’s timeSignatureMap',
    ),
  );
}

/**
 * The read-it obligation for `@loop` and `@stickToMeasures`, as a note. Together they decide
 * where an exaggerated accent lands, and their absent defaults differ.
 */
function spanNote(context: PlanContext, instruction: InstructionSite, site: SiteRef): Findings {
  const element = instruction.entry.element;
  const loop = context.read(element, LOOP_ATTRIBUTE);
  const stick = context.read(element, STICK_TO_MEASURES_ATTRIBUTE);
  if (loop === null && stick === null) return NO_FINDINGS;
  return noted(
    'span-flags',
    'accentuation',
    site,
    `@loop = ${loop ?? 'absent (defaults to false)'}, @stickToMeasures = ` +
      `${stick ?? 'absent (defaults to TRUE)'}: together these decide the span the scaled ` +
      `pattern covers and which beat number each anchor is evaluated at${
        stick === 'false'
          ? ''
          : ', and with stickToMeasures anchors beyond the measure are never reached'
      }`,
  );
}

/**
 * The largest accentuation amplitude a pattern's def declares over its own anchors, or 0 when
 * the pattern resolves to no def.
 *
 * The exact form needs the beat argument `1 + ((noteDate − tsDate) % measureTicks)/beatTicks`
 * and therefore the MSM. Each `<accentuation>` contributes its `@value` and its two transition
 * endpoints under the renderer's defaulting chain: an absent `@transition.from` is `@value`, an
 * absent `@transition.to` is `@transition.from`. Complexity: O(anchors of the def).
 */
function accentuationAmplitude(context: PlanContext, instruction: InstructionSite): number {
  const { read, performance } = context;
  const nameRef = read(instruction.entry.element, 'name.ref');
  if (nameRef === null) return 0;
  const style = findStyleDef(
    ACCENTUATION_STYLE_COLLECTION,
    instruction.styleName,
    instruction.environment,
    performance.global,
  );
  const def =
    style === null ? null : findNamedDef(style.styleDef, ACCENTUATION_DEF_ELEMENT, nameRef);
  if (def === null) return 0;
  const magnitudes = def
    .getChildElements(ACCENTUATION_ANCHOR_ELEMENT)
    .toArray()
    .flatMap((anchor) => {
      const value = presentNumber(read, anchor, 'value') ?? 0;
      const from = presentNumber(read, anchor, 'transition.from') ?? value;
      const to = presentNumber(read, anchor, 'transition.to') ?? from;
      return [value, from, to].filter(Number.isFinite).map(Math.abs);
    });
  return Math.max(0, ...magnitudes);
}
