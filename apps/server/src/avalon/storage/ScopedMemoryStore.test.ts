// oxlint-disable effecttsgo/node-builtin-import -- each test keeps its blob store in a temporary directory.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  type AvalonScopeId,
  avalonPrivateScopeId,
} from "@t3tools/contracts/avalonScopes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { collectBlobGarbage } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as ScopedMarkdownMemory from "./ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "./ScopedMemoryStore.ts";

const ORG = AvalonOrgId.make("org-larkspur");
const ODILE = avalonPrivateScopeId(AvalonPersonId.make("larkspur-odile"));
const RAVI = avalonPrivateScopeId(AvalonPersonId.make("larkspur-ravi"));
const admitted = (...scopes: ReadonlyArray<AvalonScopeId>) => new Set(scopes);

/** Runs once when the store next reads the blob `sha256`: another call landing mid-way. */
let onRead:
  | {
      readonly sha256: string;
      readonly run: Effect.Effect<unknown, BlobStore.BlobStoreError | Error>;
    }
  | undefined;

const withStore = <A, E>(
  body: (
    root: string,
  ) => Effect.Effect<
    A,
    E,
    ScopedMemoryStore.ScopedMemoryStore | BlobStore.BlobStore | SqlClient.SqlClient
  >,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() =>
      NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-memstore-")),
    ),
    (root) => {
      onRead = undefined;
      const blobs = Layer.effect(
        BlobStore.BlobStore,
        Effect.map(Effect.service(BlobStore.BlobStore), (store) => ({
          ...store,
          get: (sha256: string, options?: { readonly verify?: boolean }) =>
            Effect.gen(function* () {
              const bytes = yield* store.get(sha256, options);
              if (onRead !== undefined && onRead.sha256 === sha256) {
                const { run } = onRead;
                onRead = undefined;
                yield* Effect.orDie(run);
              }
              return bytes;
            }),
        })),
      ).pipe(Layer.provide(BlobStore.layer(root)));
      const layer = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobs),
        Layer.provideMerge(makeMigratedSqliteLayer()),
      );
      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${ORG}, 'Larkspur Studio', '2027-01-15T00:00:00.000Z')`;
        return yield* body(root);
      }).pipe(Effect.provide(layer));
    },
    (root) => Effect.promise(() => NodeFS.promises.rm(root, { recursive: true, force: true })),
  );

const slot = (scopeId: AvalonScopeId, path: string) => ({ orgId: ORG, scopeId, path });

const writeOne = (
  store: ScopedMemoryStore.ScopedMemoryStore["Service"],
  target: ScopedMemoryStore.MemorySlotRef,
  input: {
    readonly content: string;
    readonly by: ScopedMemoryStore.MemoryWriterKind;
    readonly admitted: ReadonlySet<AvalonScopeId>;
    readonly expectedSha256?: string | null;
  },
) =>
  store
    .writeBatch(
      [
        {
          slot: target,
          content: input.content,
          by: input.by,
          ...(input.expectedSha256 === undefined ? {} : { expectedSha256: input.expectedSha256 }),
        },
      ],
      { admitted: input.admitted },
    )
    .pipe(Effect.map(({ results }) => results[0]!.result));

it.effect("writes and reads memory from SQLite and the blob store alone", () =>
  withStore((root) =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY, ODILE);
      yield* store.writeBatch(
        [
          {
            slot: slot(AVALON_SCOPE_COMPANY, "MEMORY.md"),
            content: "# Clients\nHarbor pays on the 5th.",
            by: "agent",
          },
          {
            slot: slot(AVALON_SCOPE_COMPANY, "RULES.md"),
            content: "Never email a client before 8am.",
            by: "person",
          },
          {
            slot: slot(ODILE, "USER.md"),
            content: "Prefers short replies.",
            by: "agent",
          },
        ],
        { admitted: all },
      );

      assert.strictEqual(
        yield* store.read(slot(AVALON_SCOPE_COMPANY, "RULES.md"), all),
        "Never email a client before 8am.",
      );
      // No repository anywhere: the store's root holds only blob shards.
      const entries = yield* Effect.promise(() => NodeFS.promises.readdir(root));
      assert.isTrue(
        entries.every((name) => /^[0-9a-f]{2}$/.test(name)),
        entries.join(","),
      );
    }),
  ),
);

it.effect("a scope the caller isn't admitted to reads as missing and can't be written", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      yield* writeOne(store, slot(ODILE, "USER.md"), {
        content: "Odile's own note.",
        by: "agent",
        admitted: admitted(ODILE),
      });
      yield* writeOne(store, slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), {
        content: "# Payroll\nOwners only.",
        by: "agent",
        admitted: admitted(AVALON_SCOPE_OWNERS),
      });
      const ravi = admitted(AVALON_SCOPE_COMPANY, RAVI);

      const refused = yield* Effect.flip(store.read(slot(ODILE, "USER.md"), ravi));
      assert.strictEqual(refused._tag, "AvalonChatError");
      const unwritten = yield* Effect.flip(
        writeOne(store, slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), {
          content: "overwritten",
          by: "agent",
          admitted: ravi,
        }),
      );
      assert.strictEqual(unwritten._tag, "AvalonChatError");
      assert.strictEqual(
        yield* store.read(slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), admitted(AVALON_SCOPE_OWNERS)),
        "# Payroll\nOwners only.",
      );
    }),
  ),
);

it.effect("guards a stale write and records version history", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const first = yield* writeOne(store, memory, {
        content: "v1",
        by: "agent",
        admitted: all,
        expectedSha256: null,
      });
      const second = yield* writeOne(store, memory, {
        content: "v2",
        by: "agent",
        admitted: all,
        expectedSha256: first.sha256,
      });
      assert.strictEqual(second.previousSha256, first.sha256);
      const same = yield* writeOne(store, memory, { content: "v2", by: "agent", admitted: all });
      assert.isFalse(same.changed);

      const stale = yield* Effect.flip(
        writeOne(store, memory, {
          content: "v3",
          by: "agent",
          admitted: all,
          expectedSha256: first.sha256,
        }),
      );
      assert.strictEqual(stale._tag, "MemorySlotConflict");
      assert.strictEqual(yield* store.readVersion(memory, first.sha256, all), "v1");
      assert.deepStrictEqual(
        (yield* store.history(memory, all)).map((version) => version.byKind),
        ["agent", "agent"],
      );
    }),
  ),
);

it.effect("eraseTransform removes matching versions and collects their blobs", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const blobs = yield* BlobStore.BlobStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const leaked = yield* writeOne(store, memory, {
        content: "door code 4471",
        by: "agent",
        admitted: all,
      });
      yield* writeOne(store, memory, {
        content: "door code 4471\nalarm at 9",
        by: "agent",
        admitted: all,
      });

      const result = yield* store.eraseTransform(memory, {
        transform: (content) =>
          content.includes(" 4471")
            ? { changed: true, nextContent: content.replaceAll(" 4471", "") }
            : { changed: false, nextContent: content },
        by: "person",
        admitted: all,
      });
      assert.deepStrictEqual(result, { erasedNow: 1, droppedVersions: 2 });
      assert.strictEqual(yield* store.read(memory, all), "door code\nalarm at 9");
      const history = yield* store.history(memory, all);
      assert.lengthOf(history, 1);
      assert.strictEqual(history[0]!.byKind, "person");

      yield* collectBlobGarbage({ minAgeMs: 0 });
      assert.isFalse(yield* blobs.has(leaked.sha256));
      assert.isTrue(yield* blobs.has(history[0]!.sha256));
    }),
  ),
);

it.effect("eraseTransform fails rather than undo a change made while it looked", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const first = yield* writeOne(store, memory, {
        content: "A 4471",
        by: "agent",
        admitted: all,
      });
      const erase = store.eraseTransform(memory, {
        transform: (content) =>
          content.includes("4471")
            ? { changed: true, nextContent: content.replaceAll("4471", "") }
            : { changed: false, nextContent: content },
        by: "person",
        admitted: all,
      });

      onRead = {
        sha256: first.sha256,
        run: Effect.andThen(
          writeOne(store, memory, { content: "B", by: "agent", admitted: all }),
          writeOne(store, memory, { content: "A 4471", by: "agent", admitted: all }),
        ),
      };
      assert.strictEqual((yield* Effect.flip(erase))._tag, "MemorySlotConflict");
    }),
  ),
);

it.effect("deleting a leaver's scope removes their memory and nobody else's", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const sql = yield* SqlClient.SqlClient;
      const all = admitted(RAVI, ODILE);
      yield* writeOne(store, slot(RAVI, "USER.md"), {
        content: "# Ravi\nv1",
        by: "agent",
        admitted: all,
      });
      yield* writeOne(store, slot(RAVI, "USER.md"), {
        content: "# Ravi\nv2",
        by: "agent",
        admitted: all,
      });
      yield* writeOne(store, slot(ODILE, "USER.md"), {
        content: "# Odile",
        by: "agent",
        admitted: all,
      });

      assert.deepStrictEqual(yield* store.deleteScope(ORG, RAVI), { slots: 1, versions: 2 });
      for (const table of [
        "avalon_memory_slots",
        "avalon_memory_slot_versions",
        "avalon_memory_chunks",
      ]) {
        const left = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql(table)}
          WHERE scope_id = ${RAVI}`;
        assert.strictEqual(left[0]?.n, 0, table);
      }
      assert.strictEqual(yield* store.read(slot(ODILE, "USER.md"), all), "# Odile");
    }),
  ),
);

it.effect(
  "rewriting a slot clears any pre-existing legacy avalon_memory_chunks for that slot",
  () =>
    withStore(() =>
      Effect.gen(function* () {
        const store = yield* ScopedMemoryStore.ScopedMemoryStore;
        const sql = yield* SqlClient.SqlClient;
        const all = admitted(AVALON_SCOPE_COMPANY);
        const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
        const rules = slot(AVALON_SCOPE_COMPANY, "RULES.md");
        yield* writeOne(store, memory, { content: "STALE-COMPANY", by: "agent", admitted: all });
        yield* writeOne(store, rules, { content: "KEEP-RULES", by: "agent", admitted: all });
        yield* sql`INSERT INTO avalon_memory_chunks (org_id, scope_id, path, ordinal, heading, text, chunk_hash)
        VALUES (${ORG}, ${AVALON_SCOPE_COMPANY}, 'MEMORY.md', 0, 'Mem', 'STALE-COMPANY', 'h-mem'),
               (${ORG}, ${AVALON_SCOPE_COMPANY}, 'RULES.md', 0, 'Rules', 'KEEP-RULES', 'h-rules')`;

        yield* store.writeBatch([{ slot: memory, content: "CLEAN", by: "agent" }], {
          admitted: all,
        });

        const remaining = yield* sql<{ path: string; text: string }>`SELECT path, text
        FROM avalon_memory_chunks WHERE org_id = ${ORG} ORDER BY path`;
        assert.deepStrictEqual(remaining, [{ path: "RULES.md", text: "KEEP-RULES" }]);
      }),
    ),
);
