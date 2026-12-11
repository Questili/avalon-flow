// @effect-diagnostics nodeBuiltinImport:off -- each test keeps its blob store in a temporary directory.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinOrgId,
  KinPersonId,
  type KinScopeId,
  kinPrivateScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { collectBlobGarbage } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as ScopedMarkdownMemory from "./ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "./ScopedMemoryStore.ts";

const ORG = KinOrgId.make("org-larkspur");
const ODILE = kinPrivateScopeId(KinPersonId.make("larkspur-odile"));
const RAVI = kinPrivateScopeId(KinPersonId.make("larkspur-ravi"));
const admitted = (...scopes: ReadonlyArray<KinScopeId>) => new Set(scopes);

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
    Effect.promise(() => NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kin-memstore-"))),
    (root) => {
      const blobs = BlobStore.layer(root);
      const layer = ScopedMemoryStore.layer.pipe(
        Layer.provideMerge(ScopedMarkdownMemory.layer),
        Layer.provideMerge(blobs),
        Layer.provideMerge(makeMigratedSqliteLayer()),
      );
      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
          VALUES (${ORG}, 'Larkspur Studio', '2027-01-15T00:00:00.000Z')`;
        return yield* body(root);
      }).pipe(Effect.provide(layer));
    },
    (root) => Effect.promise(() => NodeFS.promises.rm(root, { recursive: true, force: true })),
  );

const slot = (scopeId: KinScopeId, path: string) => ({ orgId: ORG, scopeId, path });

it.effect("writes, reads, snapshots and indexes memory from SQLite and the blob store alone", () =>
  withStore((root) =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(KIN_SCOPE_COMPANY, ODILE);
      yield* store.write(slot(KIN_SCOPE_COMPANY, "MEMORY.md"), {
        content: "# Clients\nHarbor pays on the 5th.\n\n# Suppliers\nPaper from Fenwick.",
        by: "agent",
        admitted: all,
      });
      yield* store.write(slot(KIN_SCOPE_COMPANY, "RULES.md"), {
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
        yield* store.read(slot(KIN_SCOPE_COMPANY, "RULES.md"), all),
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
        { scopeId: KIN_SCOPE_COMPANY, path: "MEMORY.md", heading: "Clients" },
        { scopeId: KIN_SCOPE_COMPANY, path: "MEMORY.md", heading: "Suppliers" },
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
      yield* store.write(slot(KIN_SCOPE_OWNERS, "MEMORY.md"), {
        content: "# Payroll\nOwners only.",
        by: "agent",
        admitted: admitted(KIN_SCOPE_OWNERS),
      });
      const ravi = admitted(KIN_SCOPE_COMPANY, RAVI);

      const refused = yield* Effect.flip(store.read(slot(ODILE, "USER.md"), ravi));
      assert.strictEqual(refused._tag, "KinChatError");
      const unwritten = yield* Effect.flip(
        store.write(slot(KIN_SCOPE_OWNERS, "MEMORY.md"), {
          content: "overwritten",
          by: "agent",
          admitted: ravi,
        }),
      );
      assert.strictEqual(unwritten._tag, "KinChatError");
      assert.strictEqual(yield* store.promptSnapshot(ORG, ravi), "");
      assert.deepStrictEqual(yield* store.index(ORG, ravi), []);
      assert.deepStrictEqual(yield* store.list(ORG, ravi), []);
      assert.deepStrictEqual(yield* store.list(ORG, admitted()), []);
      assert.strictEqual(
        yield* store.read(slot(KIN_SCOPE_OWNERS, "MEMORY.md"), admitted(KIN_SCOPE_OWNERS)),
        "# Payroll\nOwners only.",
      );
    }),
  ),
);

it.effect("guards a stale write, and puts back an earlier version", () =>
  withStore(() =>
    Effect.gen(function* () {
      const store = yield* ScopedMemoryStore.ScopedMemoryStore;
      const all = admitted(KIN_SCOPE_COMPANY);
      const memory = slot(KIN_SCOPE_COMPANY, "MEMORY.md");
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
      const all = admitted(KIN_SCOPE_COMPANY);
      const memory = slot(KIN_SCOPE_COMPANY, "MEMORY.md");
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
