import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqliteClient from "./nodeSqliteClient.ts";

const makeTempDatabase = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-sqlite-transaction-" });
  const filename = path.join(directory, "state.sqlite");
  const other = yield* Effect.acquireRelease(
    Effect.sync(() => new NodeSqlite.DatabaseSync(filename)),
    (database) => Effect.sync(() => database.close()),
  );
  yield* Effect.sync(() => {
    other.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE counters(id INTEGER PRIMARY KEY, value INTEGER NOT NULL);
      INSERT INTO counters VALUES (1, 0);
    `);
  });
  return { filename, other };
});

it.effect.each([false, true])("binds boolean flags as SQLite integers (workers=%s)", (workers) =>
  Effect.gen(function* () {
    const { filename } = yield* makeTempDatabase;
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO counters VALUES (2, 2)`;
      yield* sql`UPDATE counters SET value = ${true} WHERE id = 1`;
      const rows = yield* sql`SELECT value, typeof(value) AS storage FROM counters
        WHERE ${false} OR id = 1`.pipe(SqliteClient.readOnly);
      assert.deepEqual(rows, [{ value: 1, storage: "integer" }]);
    }).pipe(
      Effect.provide(
        SqliteClient.layer({ filename, writerWorker: workers, readerWorker: workers }),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("loads initialBytes into isolated in-memory databases without mutating the source", () =>
  Effect.gen(function* () {
    const template = new NodeSqlite.DatabaseSync(":memory:") as NodeSqlite.DatabaseSync & {
      serialize(): Uint8Array;
    };
    template.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, label TEXT NOT NULL);");
    const bytes = template.serialize();
    template.close();

    const snapshot = Buffer.from(bytes);
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO items VALUES (1, 'first')`;
      assert.deepEqual(yield* sql`SELECT id, label FROM items`, [{ id: 1, label: "first" }]);
    }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", initialBytes: bytes })));

    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      assert.deepEqual(yield* sql`SELECT id, label FROM items`, []);
    }).pipe(Effect.provide(SqliteClient.layer({ filename: ":memory:", initialBytes: bytes })));

    assert.equal(Buffer.compare(snapshot, Buffer.from(bytes)), 0);
  }),
);

// A detached fiber can still read while a server stops; that read must not reopen the database.
it.effect("a read after the client closed fails and opens no new reader", () =>
  Effect.gen(function* () {
    const { filename } = yield* makeTempDatabase;
    const sql = yield* Effect.scoped(
      Effect.gen(function* () {
        const client = yield* Layer.build(
          SqliteClient.layer({ filename, writerWorker: true, readerWorker: true }),
        );
        const sql = Context.get(client, SqlClient.SqlClient);
        yield* sql`SELECT value FROM counters`.pipe(SqliteClient.readOnly);
        return sql;
      }),
    );
    const late = yield* Effect.exit(sql`SELECT value FROM counters`.pipe(SqliteClient.readOnly));
    assert.isTrue(Exit.isFailure(late));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// What is only in the WAL isn't synced, so a power cut could still take it.
it.effect("a write made under a long read reaches the database file once that read is over", () =>
  Effect.gen(function* () {
    const { filename, other } = yield* makeTempDatabase;
    const writer = yield* Effect.acquireRelease(
      Effect.sync(() => new NodeSqlite.DatabaseSync(filename)),
      (database) => Effect.sync(() => database.close()),
    );
    const checkpointer = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new NodeWorkerThreads.Worker(SqliteClient.checkpointWorkerSource, {
            eval: true,
            workerData: { filename, frames: 1000, idleMs: 10 },
          }),
      ),
      (worker) => Effect.promise(() => worker.terminate()),
    );
    const checked = (caughtUp: boolean) =>
      Effect.callback<void>((resume) => {
        const read = (seen: { type?: unknown; log?: unknown; checkpointed?: unknown }) => {
          if (seen.type !== "checked" || (seen.log === seen.checkpointed) !== caughtUp) return;
          checkpointer.off("message", read);
          resume(Effect.void);
        };
        checkpointer.on("message", read);
      });
    other.exec("BEGIN; SELECT * FROM counters;");
    writer.exec("UPDATE counters SET value = 1");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Node workers do not accept a target origin.
    checkpointer.postMessage(0);
    // The look after the write, the first try, and the second that finds the read still open.
    for (let look = 0; look < 3; look++) yield* checked(false);
    other.exec("COMMIT;");
    yield* checked(true);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("the writer looks after its own WAL again once the checkpoint worker is gone", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { filename } = yield* makeTempDatabase;
    const gone = yield* Deferred.make<void>();
    const warned = Logger.make(() => {
      Deferred.doneUnsafe(gone, Effect.void);
    });
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const every = sql`PRAGMA wal_autocheckpoint`;
      assert.deepEqual(yield* every, [{ wal_autocheckpoint: 10_000 }]);
      // The writer has its file open; the checkpoint worker opens it at its first look, and can't.
      yield* fs.rename(filename, `${filename}.moved`);
      yield* fs.makeDirectory(filename);
      yield* sql`SELECT 1`;
      yield* Deferred.await(gone);
      assert.deepEqual(yield* every, [{ wal_autocheckpoint: 1000 }]);
    }).pipe(
      Effect.provide(
        SqliteClient.layer({ filename, writerWorker: true }).pipe(
          Layer.provideMerge(Logger.layer([warned])),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
