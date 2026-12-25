import type { AnyResult, ErrOf, OkOf } from '../../src/prelude/index.js';

/**
 * Assertions for the `Result`-returning factories.
 *
 * Stronger than the `!` they replace, which silences a failure without testing it: a factory
 * that quietly started failing surfaces three lines later as `Cannot read properties of null`,
 * in a test whose name has nothing to do with it. {@link okValue} fails at the call and says
 * what the factory said.
 *
 * They take the whole result as one type parameter and project the arms with `OkOf` / `ErrOf`
 * for the reason `src/prelude/result.ts` gives: TypeScript cannot infer type arguments through
 * a union target, so `okValue<A, E>(r: Result<A, E>): A` would hand every call site an
 * `unknown`.
 */

/** The value of a result that must have succeeded, or a failure naming the reason it did not. */
export function okValue<R extends AnyResult>(r: R): OkOf<R> {
  if (!r.ok) throw new Error(`expected a value, got the error ${JSON.stringify(r.error)}`);
  return r.value as OkOf<R>;
}

/** The reason of a result that must have failed. */
export function errOf<R extends AnyResult>(r: R): ErrOf<R> {
  if (r.ok) throw new Error(`expected an error, got the value ${String(r.value)}`);
  return r.error as ErrOf<R>;
}
