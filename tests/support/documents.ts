import { readMsmFacts, type MsmFacts } from '../../src/mpm/read/msmFacts.js';
import { readMsm } from '../../src/msm/record/xml.js';
import type { DefRecord } from '../../src/mpm/record/document.js';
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
