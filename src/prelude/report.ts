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

/**
 * A value and the reports its reading made, in order: a reading done once and reported where
 * it is used, as often as it is used.
 */
export interface Reported<T> {
  readonly value: T;
  readonly reports: readonly string[];
}

/** What `read` answers, and what it reports to its sink, in order. O(read). */
export function reporting<T>(read: (report: Report) => T): Reported<T> {
  const reports: string[] = [];
  const value = read(collectInto(reports));
  return { value, reports };
}

/** Send the reports of `reported` to `report`, in order, and answer its value. O(reports). */
export function replay<T>(reported: Reported<T>, report: Report): T {
  for (const message of reported.reports) report(message);
  return reported.value;
}
