/**
 * The plain-data boundary the facade's reports cross (RULE F1).
 */

/**
 * `value` with every `-0` in it, at any depth, as `+0`, and every array and object in it freshly
 * allocated.
 *
 * A report quotes a number by its value, and `-0` is the value of `0` spelled `-0.0` as often as
 * of a signed difference of equals, so `Object.is` and the JSON round trip would disagree on two
 * reports that say the same thing. The walk also discharges RULE I3(b) on the way past: a
 * consumer's `===` memoization sees a change when one occurred.
 *
 * Precondition: `value` is plain data: numbers, strings, booleans, null, arrays and plain
 * objects. O(size of `value`).
 */
export function normalizeZeros<T>(value: T): T {
  if (typeof value === 'number') return (value === 0 ? 0 : value) as T;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => normalizeZeros(item)) as T;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      normalizeZeros(item),
    ]),
  ) as T;
}
