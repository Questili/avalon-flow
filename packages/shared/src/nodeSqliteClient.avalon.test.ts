import * as NodeSqlite from "node:sqlite";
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
      assert.deepEqual(yield* every, [{ wal_autocheckpoint: 20_000 }]);
      // The writer has its file open; the checkpoint worker opens it at its first look, and can't.
      yield* fs.rename(filename, `${filename}.moved`);
      yield* fs.makeDirectory(filename);
      yield* sql`SELECT 1`;
      yield* Deferred.await(gone);
      assert.deepEqual(yield* every, [{ wal_autocheckpoint: 4000 }]);
    }).pipe(
      Effect.provide(
        SqliteClient.layer({ filename, writerWorker: true }).pipe(
          Layer.provideMerge(Logger.layer([warned])),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
