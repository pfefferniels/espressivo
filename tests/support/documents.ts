import { readMsmFacts, type MsmFacts } from '../../src/mpm/read/msmFacts.js';
import { readMsm } from '../../src/msm/record/xml.js';
import type { DefRecord, MapRecord } from '../../src/mpm/record/document.js';
import { globalEnvironmentOf } from '../../src/mpm/record/view.js';
import { StyleDefinitions, type RenderScope } from '../../src/mpm/render/scope.js';
import { readMpm, type MpmRead } from '../../src/mpm/record/xml.js';
import { MPM_NAMESPACE } from '../../src/mpm/names.js';
import { elementAt } from '../../src/prelude/index.js';
import { okValue } from './result.js';

/**
 * Documents as the comparison takes them, from text a test writes: the MPM read into its record,
 * the MSM into its facts. Each fails the test where the text is not well-formed XML.
 */

/** `text` read by `readMpm`. */
export function mpmReadOf(text: string): MpmRead {
  return okValue(readMpm(text));
}

/** `text` parsed and read into the facts the comparison reads. */
export function msmFactsOf(text: string): MsmFacts {
  const read = readMsm(text);
  if (!read.ok) throw new Error(read.error.message);
  return readMsmFacts(read.value.record);
}

/**
 * The record of one definition, `defXml`, read where a document holds it: in the global
 * header's style collection `collection`, in a `<styleDef name="S">`.
 */
export function defRecordOf(collection: string, defXml: string): DefRecord {
  const { record } = mpmReadOf(
    `<mpm xmlns="${MPM_NAMESPACE}"><performance name="p" pulsesPerQuarter="720"><global><header>` +
      `<${collection}><styleDef name="S">${defXml}</styleDef></${collection}>` +
      '</header></global></performance></mpm>',
  );
  const global = elementAt(record.performances, 0, 'performance').global;
  const header = global?.header ?? null;
  if (header === null) throw new Error('the wrapper document has no global header');
  const styleDef = elementAt(
    elementAt(header.styleCollections, 0, 'style collection').styleDefs,
    0,
    'styleDef',
  );
  return elementAt(styleDef.defs, 0, 'definition');
}

/**
 * One map, `mapXml`, read where a document holds it: the global `<dated>`'s map, under a global
 * header holding `header`, with the scope the renderer resolves its styles in. Fails where it
 * does not read as a map.
 */
export function mapReadingOf(
  mapXml: string,
  header = '',
): { readonly map: MapRecord; readonly scope: RenderScope } {
  const { record } = mpmReadOf(
    `<mpm xmlns="${MPM_NAMESPACE}"><performance name="p" pulsesPerQuarter="720"><global>` +
      `<header>${header}</header><dated>${mapXml}</dated></global></performance></mpm>`,
  );
  const global = globalEnvironmentOf(elementAt(record.performances, 0, 'performance'));
  const map = [...global.maps.values()][0];
  if (map === undefined) throw new Error('the wrapper document has no map');
  return { map, scope: { environment: global, global, definitions: new StyleDefinitions() } };
}

/** The record of one map, `mapXml`, as {@link mapReadingOf} reads it. */
export function mapRecordOf(mapXml: string, header = ''): MapRecord {
  return mapReadingOf(mapXml, header).map;
}
