import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { SQLITE_INTERRUPT } from "../settled.ts";

/**
 * Every company and T3's own chats read through the same four workers, and SQLite can't pause one
 * read for another. So the pages open on one screen hold at most two of them and one company three,
 * whatever its formulas cost: its other screens, and everyone else, find a worker free. What nobody
 * waits for, such as an export or an agent's reading, has no time limit, so it holds two together.
 */
const A_SCREEN = 2;
const THE_REST = 2;
const A_COMPANY = 3;
/** How long one question of a page may take while somebody waits for it. */
const SCREEN_LIMIT = Duration.seconds(3);

type Turn = { readonly lock: Semaphore.Semaphore; users: number };
/** One for the whole server, as its database and workers are. */
const Turns = Context.Reference<Map<string, Turn>>("t3/avalon/spaceEngine/store/readTurns/Turns", {
  defaultValue: () => new Map(),
});
const HasTurn = Context.Reference<boolean>("t3/avalon/spaceEngine/store/readTurns/HasTurn", {
  defaultValue: () => false,
});
const OnScreen = Context.Reference<{ readonly screen: string | undefined } | undefined>(
  "t3/avalon/spaceEngine/store/readTurns/OnScreen",
  { defaultValue: () => undefined },
);

/**
 * Somebody waits for this read to draw a screen, so each question in it is stopped at the limit.
 * Everything else, such as the move, a publish's check, an export or an agent's turn, takes as long
 * as it takes.
 */
export const onScreen =
  (at?: {
    readonly space: string;
    readonly screen?: string | undefined;
    readonly record?: string | undefined;
  }) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, OnScreen, {
      // Every record's page works out the same things, so they share a turn.
      screen: at && JSON.stringify([at.space, at.record === undefined ? at.screen : "record"]),
    });

const taking = <A, E, R>(key: string, most: number, effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Turns, (turns) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const turn = turns.get(key) ?? { lock: Semaphore.makeUnsafe(most), users: 0 };
        turn.users += 1;
        turns.set(key, turn);
        return turn;
      }),
      (turn) => turn.lock.withPermit(effect),
      (turn) =>
        Effect.sync(() => {
          turn.users -= 1;
          if (turn.users === 0) turns.delete(key);
        }),
    ),
  );

/**
 * Waits for the company's turn on a reader. What already has a turn, or a transaction of its own,
 * never waits for another: it would wait for itself. `awaited` is what a person waits for outside a
 * page, such as a save: it has no limit, yet never stands behind the exports.
 */
export const inTurn = <A, E, R>(
  sql: SqlClient.SqlClient,
  org: string,
  read: Effect.Effect<A, E, R>,
  awaited = false,
): Effect.Effect<A, E, R> =>
  Effect.withFiber((fiber) => {
    if (
      Context.get(fiber.context, HasTurn) ||
      Context.getOrUndefined(fiber.context, sql.transactionService) !== undefined
    )
      return read;
    const page = Context.get(fiber.context, OnScreen);
    const mine = Effect.provideService(read, HasTurn, true);
    const inCompany = taking(org, A_COMPANY, mine);
    // Its own turn first, so those who wait for it hold none of their company's.
    if (page?.screen !== undefined) return taking(`${org}${page.screen}`, A_SCREEN, inCompany);
    return page === undefined && !awaited ? taking(`${org}:rest`, THE_REST, inCompany) : inCompany;
  });

/** Reads one unmoving picture of the database on a reader, in the company's turn. */
export const readInTurn = <A, E, R>(
  sql: SqlClient.SqlClient,
  org: string,
  effect: Effect.Effect<A, E, R>,
  awaited = false,
): Effect.Effect<A, E | SqlError.SqlError, R> =>
  inTurn(sql, org, NodeSqliteClient.readOnly(sql.withTransaction(effect)), awaited);

const stopped = () =>
  new SqlError.SqlError({
    reason: SqlError.classifySqliteError(
      Object.assign(new Error("read stopped"), {
        errcode: SQLITE_INTERRUPT,
        errno: SQLITE_INTERRUPT,
      }),
      { message: "A Space read ran past its limit", operation: "execute" },
    ),
  });

/** One question a screen waits for. Only on a reader: nothing on the writer is ever cut off. */
export const withinLimit = <A, E, R>(
  sql: SqlClient.SqlClient,
  question: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | SqlError.SqlError, R> =>
  Effect.withFiber((fiber) => {
    const [connection] = Context.getOrUndefined(fiber.context, sql.transactionService) ?? [];
    if (
      Context.get(fiber.context, OnScreen) === undefined ||
      connection === undefined ||
      !NodeSqliteClient.readerConnections.has(connection)
    )
      return question;
    return Effect.timeoutOrElse(question, {
      duration: SCREEN_LIMIT,
      orElse: () => Effect.fail(stopped()),
    });
  });
