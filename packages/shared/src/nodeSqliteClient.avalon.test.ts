import * as NodeSqlite from "node:sqlite";
import * as NodeWorkerThreads from "node:worker_threads";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it, vi } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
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

it.effect.each([false, true])("divides a product past 64 bits exactly (workers=%s)", (workers) =>
  Effect.gen(function* () {
    const { filename } = yield* makeTempDatabase;
    const big = Number.MAX_SAFE_INTEGER;
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const over = (a: number | null, b: number, c: number, up = 1, down = 1) =>
        sql<{ readonly v: number | null; readonly storage: string }>`SELECT v, typeof(v) AS storage
          FROM (SELECT avalon_product_over(${a === null ? null : BigInt(a)}, ${BigInt(b)}, ${BigInt(c)}, ${BigInt(up)}, ${BigInt(down)}, ${BigInt(big)}) AS v)`.pipe(
          SqliteClient.readOnly,
          Effect.map(([row]) => (row!.storage === "integer" ? row!.v : row!.storage)),
        );
      assert.equal(yield* over(big, big, big), big);
      assert.equal(yield* over(big, -big, big - 1), "null");
      assert.equal(yield* over(-big, 999_999_999_999, 1_000_000_000_000), -9_007_199_254_731_984);
      assert.equal(yield* over(-5, 1, 2), -3);
      assert.equal(yield* over(1, 1, 3, 10_000), 3_333);
      assert.equal(yield* over(25, 1, 1, 1, 10), 3);
      assert.equal(yield* over(1, 1, 0), "null");
      assert.equal(yield* over(null, 1, 1), "null");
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

// SQLite can't be interrupted, and ending its worker waits for the statement too. A read nobody
// waits for any more must still let go: at its next question, or else by leaving its worker behind.
it.effect.each([
  { asks: true, workers: 1 },
  { asks: false, workers: 2 },
])("a stopped read never holds up the next one (asks=$asks)", ({ asks, workers }) =>
  Effect.gen(function* () {
    const { filename } = yield* makeTempDatabase;
    const begun = yield* Deferred.make<void>();
    const readers = new Set<unknown>();
    const { emit } = NodeWorkerThreads.Worker.prototype;
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.spyOn(NodeWorkerThreads.Worker.prototype, "emit").mockImplementation(function (
          this: NodeWorkerThreads.Worker,
          name,
          ...rest
        ) {
          const [said] = rest as ReadonlyArray<{ type?: string; more?: boolean }>;
          if (name === "message" && said?.type === "ready") readers.add(this);
          if (name === "message" && said?.more) Deferred.doneUnsafe(begun, Effect.void);
          return Reflect.apply(emit, this, [name, ...rest]);
        }),
      ),
      (spy) => Effect.sync(() => spy.mockRestore()),
    );
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Its first rows arrive, so SQLite is inside the long part when it is stopped.
      const long = asks
        ? `SELECT SUM((SELECT COUNT(*) FROM many b WHERE avalon_go_on(a.n) AND b.n > a.n)) FROM many a`
        : `SELECT SUM(a.n * b.n) FROM many a, many b WHERE b.n <= 1000`;
      const slow = yield* sql
        .unsafe(
          `WITH RECURSIVE many(n) AS MATERIALIZED (SELECT 1 UNION ALL SELECT n + 1 FROM many WHERE n < 40000)
           SELECT n FROM many WHERE n <= 16385 UNION ALL ${long}`,
        )
        .pipe(SqliteClient.readOnly, Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(begun);
      const stopping = yield* Effect.forkChild(Fiber.interrupt(slow), { startImmediately: true });
      if (!asks) yield* TestClock.adjust("250 millis");
      yield* Fiber.join(stopping);
      const quick = yield* sql`SELECT value FROM counters`.pipe(SqliteClient.readOnly);
      assert.deepEqual(quick, [{ value: 0 }]);
      assert.equal(readers.size, workers);
    }).pipe(Effect.provide(SqliteClient.layer({ filename, readerWorker: true })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("a stopped read never takes another of its transaction with it", () =>
  Effect.gen(function* () {
    const { filename } = yield* makeTempDatabase;
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Too long for the grace, though somebody waits for it, and it never asks whether to go on.
      const wanted = sql.unsafe(`WITH RECURSIVE many(n) AS MATERIALIZED
        (SELECT 1 UNION ALL SELECT n + 1 FROM many WHERE n < 8000)
        SELECT SUM(a.n * b.n) AS total FROM many a, many b`);
      const read = Effect.gen(function* () {
        const first = yield* Effect.forkChild(wanted, { startImmediately: true });
        const queued = yield* Effect.forkChild(sql`SELECT value FROM counters`, {
          startImmediately: true,
        });
        const stopping = yield* Effect.forkChild(Fiber.interrupt(queued), {
          startImmediately: true,
        });
        yield* TestClock.adjust("250 millis");
        const found = yield* Fiber.join(first);
        yield* Fiber.join(stopping);
        return found;
      });
      const found = yield* sql.withTransaction(read).pipe(SqliteClient.readOnly);
      assert.deepEqual(found, [{ total: 32_004_000 ** 2 }]);
    }).pipe(Effect.provide(SqliteClient.layer({ filename, readerWorker: true })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
