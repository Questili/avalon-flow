import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Runs `effect` on the writer when the caller reads on a reader (a `readOnly` scope or a reader's
 * transaction). Inside the writer's own transaction it runs there, never waiting on its own lock.
 */
export const onWriter = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | SqlClient.SqlClient> =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    Effect.withFiber((fiber) => {
      const transaction = Context.getOrUndefined(fiber.context, sql.transactionService);
      if (transaction !== undefined && !NodeSqliteClient.readerConnections.has(transaction[0]))
        return effect;
      // The transaction is SqlClient's own service, never one `effect` asks for.
      return Effect.updateContext(effect, (context: Context.Context<R>) =>
        Context.add(
          Context.omit(sql.transactionService)(context) as Context.Context<R>,
          NodeSqliteClient.ReadOnly,
          undefined,
        ),
      );
    }),
  );
