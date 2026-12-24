import * as Effect from "effect/Effect";

/**
 * Long work that stops now and then. Only `inTurns` lets the server answer others where it stops;
 * `atOnce` runs it to the end.
 */
export type Turns<A> = Generator<undefined, A>;

export const atOnce = <A>(work: Turns<A>): A => {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
};
export const inTurns = Effect.fnUntraced(function* <A>(work: Turns<A>) {
  let step = work.next();
  while (!step.done) {
    yield* Effect.yieldNow;
    step = work.next();
  }
  return step.value;
});
