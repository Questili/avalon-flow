// oxlint-disable effecttsgo/node-builtin-import -- each test keeps its blob store in a temporary directory.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonScopeId,
  avalonPrivateScopeId,
} from "@t3tools/contracts";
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

it.effect("writes, reads, snapshots and indexes memory from SQLite and the blob store alone", () =>
  withStore((root) =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY, ODILE);
      yield* store.write(slot(AVALON_SCOPE_COMPANY, "MEMORY.md"), {
        content: "# Clients\nHarbor pays on the 5th.\n\n# Suppliers\nPaper from Fenwick.",
        by: "agent",
        admitted: all,
      });
      yield* store.write(slot(AVALON_SCOPE_COMPANY, "RULES.md"), {
        content: "Never email a client before 8am.",
        by: "person",
        admitted: all,
      });
      yield* store.write(slot(ODILE, "USER.md"), {
        content: "Prefers short replies.",
        by: "agent",
        admitted: all,
      });

      assert.strictEqual(
        yield* store.read(slot(AVALON_SCOPE_COMPANY, "RULES.md"), all),
        "Never email a client before 8am.",
      );
      assert.strictEqual(
        yield* store.promptSnapshot(ORG, all),
        [
          "<!-- scope: company | slot: RULES.md -->\nNever email a client before 8am.",
          "<!-- scope: company | slot: MEMORY.md -->\n# Clients\nHarbor pays on the 5th.\n\n# Suppliers\nPaper from Fenwick.",
          `<!-- scope: ${ODILE} | slot: USER.md -->\nPrefers short replies.`,
        ].join("\n\n"),
      );
      assert.deepStrictEqual(yield* store.index(ORG, all), [
        { scopeId: AVALON_SCOPE_COMPANY, path: "MEMORY.md", heading: "Clients" },
        { scopeId: AVALON_SCOPE_COMPANY, path: "MEMORY.md", heading: "Suppliers" },
      ]);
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
      yield* store.write(slot(ODILE, "USER.md"), {
        content: "Odile's own note.",
        by: "agent",
        admitted: admitted(ODILE),
      });
      yield* store.write(slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), {
        content: "# Payroll\nOwners only.",
        by: "agent",
        admitted: admitted(AVALON_SCOPE_OWNERS),
      });
      const ravi = admitted(AVALON_SCOPE_COMPANY, RAVI);

      const refused = yield* Effect.flip(store.read(slot(ODILE, "USER.md"), ravi));
      assert.strictEqual(refused._tag, "AvalonChatError");
      const unwritten = yield* Effect.flip(
        store.write(slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), {
          content: "overwritten",
          by: "agent",
          admitted: ravi,
        }),
      );
      assert.strictEqual(unwritten._tag, "AvalonChatError");
      assert.strictEqual(yield* store.promptSnapshot(ORG, ravi), "");
      assert.deepStrictEqual(yield* store.index(ORG, ravi), []);
      assert.deepStrictEqual(yield* store.list(ORG, ravi), []);
      assert.deepStrictEqual(yield* store.list(ORG, admitted()), []);
      assert.strictEqual(
        yield* store.read(slot(AVALON_SCOPE_OWNERS, "MEMORY.md"), admitted(AVALON_SCOPE_OWNERS)),
        "# Payroll\nOwners only.",
      );
    }),
  ),
);

it.effect("guards a stale write, and puts back an earlier version", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const first = yield* store.write(memory, {
        content: "v1",
        by: "agent",
        admitted: all,
        expectedSha256: null,
      });
      const second = yield* store.write(memory, {
        content: "v2",
        by: "agent",
        admitted: all,
        expectedSha256: first.sha256,
      });
      assert.strictEqual(second.previousSha256, first.sha256);
      const same = yield* store.write(memory, { content: "v2", by: "agent", admitted: all });
      assert.isFalse(same.changed);

      const stale = yield* Effect.flip(
        store.write(memory, {
          content: "v3",
          by: "agent",
          admitted: all,
          expectedSha256: first.sha256,
        }),
      );
      assert.strictEqual(stale._tag, "MemorySlotConflict");

      yield* store.restore(memory, { sha256: first.sha256, by: "person", admitted: all });
      assert.strictEqual(yield* store.read(memory, all), "v1");
      assert.deepStrictEqual(
        (yield* store.history(memory, all)).map((version) => version.byKind),
        ["agent", "agent", "person"],
      );
    }),
  ),
);

it.effect("erasing text removes it from the slot and its history, and the blobs go", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const blobs = yield* BlobStore.BlobStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const leaked = yield* store.write(memory, {
        content: "door code 4471",
        by: "agent",
        admitted: all,
      });
      yield* store.write(memory, {
        content: "door code 4471\nalarm at 9",
        by: "agent",
        admitted: all,
      });

      const result = yield* store.erase(memory, { pattern: " 4471", by: "person", admitted: all });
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

const shaOf = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

it.effect("an erase fails rather than undo a change made while it looked", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const first = yield* store.write(memory, {
        content: "alarm at 9",
        by: "agent",
        admitted: all,
      });
      const erase = store.erase(memory, { pattern: "4471", by: "person", admitted: all });

      // Nothing to erase, but a write lands meanwhile.
      onRead = {
        sha256: first.sha256,
        run: store.write(memory, { content: "door code 4471", by: "agent", admitted: all }),
      };
      assert.strictEqual((yield* Effect.flip(erase))._tag, "MemorySlotConflict");
      assert.strictEqual(yield* store.read(memory, all), "door code 4471");

      // The same text comes back (A, B, A) while it looks.
      const second = yield* store.write(memory, { content: "A 4471", by: "agent", admitted: all });
      onRead = {
        sha256: second.sha256,
        run: Effect.andThen(
          store.write(memory, { content: "B", by: "agent", admitted: all }),
          store.write(memory, { content: "A 4471", by: "agent", admitted: all }),
        ),
      };
      assert.strictEqual((yield* Effect.flip(erase))._tag, "MemorySlotConflict");

      // A restore lands meanwhile.
      onRead = {
        sha256: second.sha256,
        run: store.restore(memory, { sha256: first.sha256, by: "person", admitted: all }),
      };
      assert.strictEqual((yield* Effect.flip(erase))._tag, "MemorySlotConflict");
      assert.strictEqual(yield* store.read(memory, all), "alarm at 9");
    }),
  ),
);

it.effect("an erase counts every version it drops and stores no cleaned old text", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const blobs = yield* BlobStore.BlobStore;
      const sql = yield* SqlClient.SqlClient;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      yield* store.write(memory, { content: "safe code 4471", by: "agent", admitted: all });
      const leaked = yield* store.write(memory, {
        content: "door code 4471",
        by: "agent",
        admitted: all,
      });
      const kept = yield* store.write(memory, {
        content: "alarm at 9",
        by: "agent",
        admitted: all,
      });
      yield* store.restore(memory, { sha256: leaked.sha256, by: "person", admitted: all });

      const result = yield* store.erase(memory, { pattern: " 4471", by: "person", admitted: all });
      // Two rows held the current text, one an older one; the new version is the erase's own.
      assert.deepStrictEqual(result, { erasedNow: 1, droppedVersions: 3 });
      assert.isFalse(yield* blobs.has(shaOf("safe code")));
      assert.deepStrictEqual(
        (yield* store.history(memory, all)).map((one) => [one.sha256, one.previousSha256]),
        [
          [kept.sha256, null],
          [shaOf("door code"), null],
        ],
      );
      const left = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
        FROM avalon_memory_slot_versions WHERE sha256 = ${leaked.sha256}`;
      assert.strictEqual(left[0]?.n, 0);
    }),
  ),
);

it.effect("a restore needs the version still in history, and can guard the current text", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(AVALON_SCOPE_COMPANY);
      const memory = slot(AVALON_SCOPE_COMPANY, "MEMORY.md");
      const leaked = yield* store.write(memory, {
        content: "door code 4471",
        by: "agent",
        admitted: all,
      });
      const now = yield* store.write(memory, { content: "alarm at 9", by: "agent", admitted: all });
      assert.strictEqual(yield* store.readVersion(memory, leaked.sha256, all), "door code 4471");

      const stale = yield* Effect.flip(
        store.restore(memory, {
          sha256: leaked.sha256,
          by: "person",
          admitted: all,
          expectedSha256: leaked.sha256,
        }),
      );
      assert.strictEqual(stale._tag, "MemorySlotConflict");

      // The erase drops the version while the restore reads it.
      onRead = {
        sha256: leaked.sha256,
        run: store.erase(memory, { pattern: "4471", by: "person", admitted: all }),
      };
      const gone = yield* Effect.flip(
        store.restore(memory, {
          sha256: leaked.sha256,
          by: "person",
          admitted: all,
          expectedSha256: now.sha256,
        }),
      );
      assert.strictEqual(gone._tag, "AvalonChatError");
      assert.strictEqual(yield* store.read(memory, all), "alarm at 9");
      assert.strictEqual(
        (yield* Effect.flip(store.readVersion(memory, leaked.sha256, all)))._tag,
        "AvalonChatError",
      );
    }),
  ),
);

it.effect("deleting a leaver's scope removes their memory and nobody else's", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const sql = yield* SqlClient.SqlClient;
      const all = admitted(RAVI, ODILE);
      yield* store.write(slot(RAVI, "USER.md"), {
        content: "# Ravi\nv1",
        by: "agent",
        admitted: all,
      });
      yield* store.write(slot(RAVI, "USER.md"), {
        content: "# Ravi\nv2",
        by: "agent",
        admitted: all,
      });
      yield* store.write(slot(ODILE, "USER.md"), {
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
