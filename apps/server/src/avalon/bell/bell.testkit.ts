import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

const rows = Effect.fnUntraced(function* (replaced: number) {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<{ personId: string; title: string; line: string }>`SELECT
      person_id AS "personId", title, line FROM avalon_bell WHERE replaced <= ${replaced} ORDER BY seq`;
  return all.map((row) => `${row.personId}: ${row.title} · ${row.line}`);
});

/** Everything any bell was told, oldest first, as "who: title · line", whether or not it stands. */
export const allTold = rows(1);

/** The same, without what a newer row about the same thing took the place of. */
export const lastTold = rows(0);

/** Runs `test` with an effect that waits until a bell is told something, for work done apart. */
export const withNextTold = <A, E, R>(
  test: (nextTold: Effect.Effect<void>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const told = yield* Queue.unbounded<void>();
    // The test's own next read waits for the transaction this statement is part of.
    const watch: Statement.Transformer = (statement) =>
      Effect.sync(() => {
        if (statement.compile()[0].includes("INSERT INTO avalon_bell"))
          Queue.offerUnsafe(told, undefined);
        return statement;
      });
    return yield* test(Queue.take(told)).pipe(
      Effect.provideService(Statement.CurrentTransformer, watch),
    );
  });
