// oxlint-disable effecttsgo/node-builtin-import -- the tests keep Files' stores in a fresh temp folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import {
  AvalonAgentId,
  type AvalonAttachment,
  type AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonDocReadersInput, AvalonDocSight } from "@t3tools/contracts/avalonDocs";
import type {
  AvalonFilesChangeResult,
  AvalonFilesUploadResult,
} from "@t3tools/contracts/avalonFiles";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import { type FilesActor, make } from "./AvalonFiles.ts";

// Invented company, people and files only; every store lives in a fresh temp folder.
export const orgId = AvalonOrgId.make("tidewater");
export const rhea = AvalonPersonId.make("rhea");
export const ravi = AvalonPersonId.make("ravi");
export const meera = AvalonPersonId.make("meera");
export const kai = AvalonPersonId.make("kai");
export const finance = AvalonAgentId.make("finance");
export const owner: FilesActor = { _tag: "person", personId: rhea, ownTap: true };
export const ownerByApiKey: FilesActor = { _tag: "person", personId: rhea, ownTap: false };
export const coOwner: FilesActor = { _tag: "person", personId: ravi, ownTap: true };
export const member: FilesActor = { _tag: "person", personId: meera, ownTap: true };
export const noPlace: FilesActor = { _tag: "person", personId: kai, ownTap: true };
export const agent: FilesActor = {
  _tag: "agent",
  agentId: "finance",
  people: [rhea],
  wakeupId: "turn-1",
};
export const teamAgent: FilesActor = {
  _tag: "agent",
  agentId: "growth",
  people: [meera],
  wakeupId: "turn-2",
};
export const key: FilesActor = { _tag: "key", personId: rhea, keyId: "key-laptop" };
export const system: FilesActor = { _tag: "system" };
export const DAY = 24 * 60 * 60 * 1000;

const temp = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-files-test-"));
let stored = 0;
/** Claims a pending upload by moving it into the store under a fresh Avalon id, as the real claim does. */
const fakeStore = (attachmentsDir: string, pendingDir: string) => {
  const from = new Map<string, string>();
  return Layer.mock(AvalonAttachmentStore)({
    claim: (attachments) =>
      Effect.sync(() => ({
        claimed: { attachments: [], claimedPaths: [], moved: [] },
        attachments: attachments.map((attachment) => {
          stored += 1;
          const id = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-${String(stored).padStart(12, "0")}-txt`;
          NodeFS.mkdirSync(attachmentsDir, { recursive: true });
          NodeFS.renameSync(
            NodePath.join(pendingDir, attachment.id),
            NodePath.join(attachmentsDir, `${id}.txt`),
          );
          from.set(id, attachment.id);
          return { ...attachment, id };
        }),
      })),
    release: ({ attachments }) =>
      Effect.sync(() => {
        for (const { id } of attachments)
          NodeFS.renameSync(
            NodePath.join(attachmentsDir, `${id}.txt`),
            NodePath.join(pendingDir, from.get(id)!),
          );
      }),
    remove: (ids) =>
      Effect.sync(() => {
        for (const id of ids)
          NodeFS.rmSync(NodePath.join(attachmentsDir, `${id}.txt`), { force: true });
      }),
  });
};

export const itemOf = (result: AvalonFilesChangeResult | AvalonFilesUploadResult) => {
  if (result._tag !== "changed") throw new Error(`expected a change, got ${result._tag}`);
  return result.items[0]!;
};
export const batchOf = (result: AvalonFilesChangeResult | AvalonFilesUploadResult) => {
  if (result._tag !== "changed") throw new Error(`expected a change, got ${result._tag}`);
  return result.batchId;
};
/** A widening as a client makes it: asked first, then the tap naming only the plan it was shown. */
export const confirm = <E, R>(
  tap: (plan?: string) => Effect.Effect<AvalonFilesChangeResult, E, R>,
) =>
  Effect.gen(function* () {
    const asked = yield* tap();
    if (asked._tag === "changed") return asked;
    return yield* tap(asked.planId);
  });
/** A change on a doc's own page as its person makes it: asked who gains by it, then their own tap. */
export const onPage = <E, R>(
  change: (
    asked: { readonly asks: true; readonly plan?: AvalonDocReadersInput["plan"] },
    tap: { readonly ownTap: true },
  ) => Effect.Effect<AvalonDocSight, E, R>,
) =>
  Effect.gen(function* () {
    const asked = yield* change({ asks: true }, { ownTap: true });
    return asked.wider === undefined
      ? asked
      : yield* change({ asks: true, plan: asked.wider.planId }, { ownTap: true });
  });
/** A `wider` answer as a sheet shows it: who would gain, without the plan's id. */
export const shown = (result: AvalonFilesChangeResult) =>
  result._tag === "wider" ? { _tag: result._tag, gains: result.gains } : result;
export const planOf = (result: AvalonFilesChangeResult) => {
  if (result._tag !== "wider") throw new Error(`expected a plan, got ${result._tag}`);
  return result.planId;
};
export const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(Effect.map((error) => error as unknown as AvalonChatError));

export const setup = Effect.gen(function* () {
  const stateDir = yield* Effect.acquireRelease(Effect.sync(temp), (dir) =>
    Effect.promise(() => NodeFS.promises.rm(dir, { recursive: true, force: true })),
  );
  const attachmentsDir = NodePath.join(stateDir, "attachments");
  const pendingDir = NodePath.join(stateDir, "pending");
  NodeFS.mkdirSync(pendingDir, { recursive: true });
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Tidewater Freight', 1)`;
  // Kai has left the company: the one person below the owner level who opens nothing.
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
      removed_at)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', '2026-11-01T00:00:00Z', 'owner', NULL),
      (${ravi}, ${orgId}, 'ravi', 'Ravi', '2026-11-01T00:00:00Z', 'co_owner', NULL),
      (${meera}, ${orgId}, 'meera', 'Meera', '2026-11-01T00:00:00Z', 'member', NULL),
      (${kai}, ${orgId}, 'kai', 'Kai', '2026-11-01T00:00:00Z', 'member', '2026-11-02T00:00:00Z')`;
  const blobs = BlobStore.layer(BlobStore.hostBlobsDir(stateDir));
  const attachments = yield* AvalonAttachmentStore.pipe(
    Effect.provide(fakeStore(attachmentsDir, pendingDir)),
  );
  const files = yield* make({ stateDir, attachmentsDir }).pipe(
    Effect.provide(Layer.merge(Layer.succeed(AvalonAttachmentStore, attachments), blobs)),
  );
  let n = 0;
  const pending = (name: string, text: string): AvalonAttachment => {
    n += 1;
    const id = `pending-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    NodeFS.writeFileSync(NodePath.join(pendingDir, id), text);
    return { type: "file", id, name, mimeType: "text/plain", sizeBytes: Math.max(1, text.length) };
  };
  const upload = (actor: FilesActor, parentId: string, name: string, text: string) =>
    files
      .upload(orgId, actor, parentId, [pending(name, text)], "session:test")
      .pipe(Effect.map(itemOf));
  const roleOf = Effect.fn("test.roleOf")(function* (role: string) {
    yield* files.list(orgId, owner, {});
    const [row] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
      WHERE org_id = ${orgId} AND role = ${role} AND trashed_at IS NULL`;
    return row!.id;
  });
  const widen = (actor: FilesActor, ids: ReadonlyArray<string>, toId: string) =>
    confirm((plan) =>
      plan === undefined
        ? files.move(orgId, actor, ids, toId)
        : files.move(orgId, actor, ids, toId, "widen", plan),
    );
  /** A file's bytes as Files serves them, as text. */
  const textOf = (id: string) =>
    files
      .bytesFor(orgId, owner, id)
      .pipe(
        Effect.map((stored) =>
          stored === undefined
            ? undefined
            : "data" in stored
              ? new TextDecoder().decode(stored.data)
              : NodeFS.readFileSync(stored.path, "utf8"),
        ),
      );
  /** The text of the live file at this path, as the owner opens it; undefined if none is there. */
  const textAt = (path: string) =>
    files.get(orgId, owner, { path }).pipe(
      Effect.flatMap(({ item }) => textOf(item.id)),
      Effect.catchTags({ AvalonChatError: () => Effect.undefined }),
    );
  return {
    sql,
    files,
    stateDir,
    attachments,
    pending,
    pendingDir,
    blobs,
    upload,
    roleOf,
    textOf,
    textAt,
    widen,
  };
});

export const makeFilesTestLayer = (storage: "file" | "memory" = "memory") =>
  AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer({ storage })));

/** A fresh migrated database per test; call it at the top of a test file. */
export const filesTest = (fresh = makeFilesTestLayer()) => {
  return <E>(name: string, body: () => Effect.Effect<void, E, SqlClient.SqlClient | Scope.Scope>) =>
    it.effect(name, () => body().pipe(Effect.provide(fresh)));
};
