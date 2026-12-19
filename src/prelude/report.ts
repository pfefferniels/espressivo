/**
 * Where a reader or a render pass sends a note about input it repaired or skipped.
 *
 * The library never prints. A caller who wants the notes passes a sink; everyone else gets
 * {@link discard}. A report never changes what is produced: the same elements are repaired
 * or skipped whichever sink is passed (ARCHITECTURE.md RULE E1).
 */
export type Report = (message: string) => void;

/** The sink that drops every report. */
export const discard: Report = () => undefined;

/** A sink that collects into `into`, for callers that want the reports as a list. */
export function collectInto(into: string[]): Report {
  return (message) => {
    into.push(message);
  };
}
