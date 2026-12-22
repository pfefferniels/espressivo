/**
 * The input guards every facade parse goes through (RULE E2), and the MPM and MSM readers built on
 * them.
 *
 * They live apart from {@link module:api/pipeline} because several entry points share them, and
 * the whole value of {@link parseOrThrow} is that *every* construction of a document goes
 * through it. Two copies would make that sentence false the moment one of them was fixed.
 */
import { readMpm, readMpmRecord, type MpmRead, type MpmReadError } from '../mpm/record/xml.js';
import type { MpmRecord } from '../mpm/record/document.js';
import type { MsmRecord } from '../msm/record/document.js';
import { readMsm, readMsmRecord, type MsmRead, type MsmReadError } from '../msm/record/xml.js';
import type { Result } from '../prelude/index.js';
import { ParseError } from './errors.js';
import type { XmlText } from './types.js';

/** Which of the three formats a message is about. */
export type DocumentKind = 'MEI' | 'MSM' | 'MPM';

/**
 * Reject anything that is not non-blank XML text, before it reaches a parser.
 *
 * The one place the facade tests a type rather than a domain (RULE E4), and it is the parse
 * boundary that earns it: the document arrives as text from a file, a socket or a form, so
 * whether it is text at all is a fact about the input rather than about the caller's spelling.
 * `null` and `undefined` are what a failed read hands over, and naming them beats a `TypeError`
 * raised three frames inside the parser.
 */
export function requireXmlText(kind: DocumentKind, text: XmlText): void {
  if (typeof text !== 'string' || text.trim() === '')
    throw new ParseError(`${kind}: expected XML text, got ${describe(text)}`);
}

/** What arrived, in one word a message can carry: a type, or "nothing" / "an empty string". */
function describe(value: unknown): string {
  if (value === undefined || value === null) return 'nothing';
  if (typeof value === 'string') return 'an empty string';
  if (Array.isArray(value)) return 'an array';
  return `a ${typeof value}`;
}

/**
 * Run `parse` and re-raise whatever it throws as this package's own {@link ParseError}, with
 * the document kind and the underlying message.
 *
 * A fatal parser error escapes the XML layer as `@xmldom/xmldom`'s `ParseError` — a foreign
 * class that happens to share its name with this package's, so a consumer catching
 * `ParseError` by identity would miss it entirely. Every construction of a document therefore
 * goes through here.
 */
export function parseOrThrow<T>(kind: DocumentKind, parse: () => T): T {
  try {
    return parse();
  } catch (cause) {
    throw new ParseError(
      `${kind}: ${cause instanceof Error ? cause.message : String(cause)}`.replace(/\s+/g, ' '),
      { cause },
    );
  }
}

/**
 * An MPM document read into its record and layout, with `role` (`'MPM'`, `'MPM a'`, …) naming
 * the document in every message: the text guard of {@link requireXmlText}, the parser's own
 * message as {@link parseOrThrow} words it, and a root other than `<mpm>` refused.
 *
 * @throws {ParseError} the text is not XML text, is not well-formed, or has another root
 */
export function readMpmText(role: string, text: XmlText): MpmRead {
  return checkedMpm(role, text, readMpm, (read) => read.record);
}

/**
 * An MPM document read into its record alone, with the messages of {@link readMpmText}: for a
 * facade that never writes the document back.
 *
 * @throws {ParseError} as {@link readMpmText}
 */
export function readMpmRecordText(role: string, text: XmlText): MpmRecord {
  return checkedMpm(role, text, readMpmRecord, (record) => record);
}

/** What `reader` reads `text` as, the text checked as {@link readMpmText} checks it. */
function checkedMpm<T>(
  role: string,
  text: XmlText,
  reader: (text: string) => Result<T, MpmReadError>,
  recordOf: (value: T) => MpmRecord,
): T {
  requireXmlText(role as DocumentKind, text);
  const read = reader(text);
  if (!read.ok)
    throw new ParseError(`${role}: ${read.error.message}`.replace(/\s+/g, ' '), {
      cause: read.error,
    });
  const rootName = recordOf(read.value).localName;
  if (rootName !== 'mpm')
    throw new ParseError(`${role}: expected a <mpm> root element, found <${rootName}>`);
  return read.value;
}

/**
 * An MSM document read into its record, with the messages of {@link readMpmText}: the text guard,
 * the parser's own message, and a root other than `<msm>` refused. No facade writes an MSM
 * record back, so none needs its layout.
 *
 * @throws {ParseError} the text is not XML text, is not well-formed, or has another root
 */
export function readMsmText(text: XmlText): MsmRecord {
  return checkedMsm(text, readMsmRecord, (record) => record);
}

/**
 * MSM text read once into its record and its layout (`readMsm`), for a facade that writes the
 * document back.
 * @throws {ParseError} as {@link readMsmText}
 */
export function readMsmDocument(text: XmlText): MsmRead {
  return checkedMsm(text, readMsm, (read) => read.record);
}

/** What `reader` reads `text` as, the text checked as {@link readMsmText} checks it. */
function checkedMsm<T>(
  text: XmlText,
  reader: (text: string) => Result<T, MsmReadError>,
  recordOf: (value: T) => MsmRecord,
): T {
  requireXmlText('MSM', text);
  const read = reader(text);
  if (!read.ok)
    throw new ParseError(`MSM: ${read.error.message}`.replace(/\s+/g, ' '), {
      cause: read.error,
    });
  const rootName = recordOf(read.value).localName;
  if (rootName !== 'msm')
    throw new ParseError(`MSM: expected a <msm> root element, found <${rootName}>`);
  return read.value;
}
