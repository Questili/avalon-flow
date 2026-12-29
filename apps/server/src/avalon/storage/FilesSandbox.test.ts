// oxlint-disable effecttsgo/node-builtin-import -- the test lays out restore copies and reads the materialized folder.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it, vi } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  type AvalonPersonId,
  type AvalonScopeId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentRelativePath } from "../../attachmentPaths.ts";
import { createAttachmentId, resolveAttachmentPathById } from "../../attachmentStore.ts";
import { scopesLayer, seedCompany, type PersonSeed } from "../access/AvalonScopes.testkit.ts";
import { make as makeFiles } from "../files/AvalonFiles.ts";
import { collectBlobGarbage, recordBlobRef, withBlobRefGuard } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as FilesSandbox from "./FilesSandbox.ts";
import * as SandboxMaterializer from "./SandboxMaterializer.ts";

// Invented company: Odile owns it, Ravi is a member, Gale's access was removed.
const PEOPLE: ReadonlyArray<PersonSeed> = [
  { id: "odile", access: "owner" },
  { id: "ravi", access: "member" },
  { id: "gale", access: "member", removed: true },
];

const sha = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const turn = (
  world: { readonly person: (id: string) => AvalonPersonId },
  ...people: ReadonlyArray<string>
) => ({
  _tag: "agent" as const,
  agentId: "lead",
  wakeupId: "W-1",
  people: people.map(world.person),
});

const withSandbox = <A, E, R>(
  body: (dirs: { readonly root: string; readonly attachments: string }) => Effect.Effect<A, E, R>,
  wrapBlobs: (store: BlobStore.BlobStore["Service"]) => BlobStore.BlobStore["Service"] = (store) =>
    store,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() =>
      NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "avalon-sandbox-")),
    ),
    (root) => {
      const attachments = NodePath.join(root, "attachments");
      const blobs = Layer.effect(
        BlobStore.BlobStore,
        Effect.map(Effect.service(BlobStore.BlobStore), wrapBlobs),
      ).pipe(Layer.provide(BlobStore.layer(BlobStore.hostBlobsDir(root))));
      const layer = FilesSandbox.layer(attachments).pipe(
        Layer.provideMerge(SandboxMaterializer.layer),
        Layer.provideMerge(blobs),
        Layer.provideMerge(scopesLayer),
      );
      return body({ root, attachments }).pipe(Effect.provide(layer));
    },
    (root) =>
      Effect.promise(async () => {
        // Materialized folders are read-only; make them writable again so they can go.
        await NodeFS.promises.chmod(root, 0o700);
        for (const entry of await NodeFS.promises.readdir(root, { recursive: true }))
          await NodeFS.promises.chmod(NodePath.join(root, entry), 0o700).catch(() => undefined);
        await NodeFS.promises.rm(root, { recursive: true, force: true });
      }),
  );

const company = (attachments: string) =>
  Effect.gen(function* () {
    const world = yield* seedCompany("sandbox", PEOPLE);
    yield* world.scopes.ensureOrgScopes(world.orgId);
    yield* world.scopes.syncMemberships(world.orgId);
    const { sql, orgId } = world;

    /** A file holding `text`, kept as a restore copy (`copy: false` keeps none). */
    const file = (
      id: string,
      parent: string,
      scope: AvalonScopeId,
      text: string,
      options: {
        readonly copy?: boolean;
        readonly copyText?: string;
        readonly untrusted?: boolean;
      } = {},
    ) =>
      Effect.gen(function* () {
        const fileId = yield* world.addFile({
          id,
          parent,
          kind: "file",
          untrusted: options.untrusted === true,
        });
        yield* sql`UPDATE avalon_files SET sha256 = ${sha(text)}, bytes = ${text.length},
            scope_id = ${scope}
          WHERE org_id = ${orgId} AND file_id = ${fileId}`;
        if (options.copy === false) return fileId;
        const attachmentId = createAttachmentId("avalon-chat", "txt")!;
        const path = resolveAttachmentRelativePath({
          attachmentsDir: attachments,
          relativePath: `${attachmentId}.txt`,
        })!;
        yield* Effect.promise(async () => {
          await NodeFS.promises.mkdir(attachments, { recursive: true });
          await NodeFS.promises.writeFile(path, options.copyText ?? text);
        });
        yield* sql`INSERT INTO avalon_file_copies (org_id, sha256, attachment_id, bytes, made_at)
          VALUES (${orgId}, ${sha(text)}, ${attachmentId}, ${text.length}, 0)
          ON CONFLICT (org_id, sha256) DO NOTHING`;
        return fileId;
      });

    const root = yield* world.addFile({ id: "root" });
    const clients = yield* world.addFile({ id: "Clients", parent: root });
    const money = yield* world.addFile({ id: "Money", parent: root });
    const old = yield* world.addFile({ id: "Old", parent: root, trashed: true });
    const ids = {
      brief: yield* file("brief.txt", clients, AVALON_SCOPE_COMPANY, "Harbor brief"),
      payroll: yield* file("payroll.csv", money, AVALON_SCOPE_OWNERS, "name,pay\nravi,100"),
      stale: yield* file("stale.txt", old, AVALON_SCOPE_COMPANY, "left behind"),
      lost: yield* file("lost.txt", clients, AVALON_SCOPE_COMPANY, "no copy", { copy: false }),
      bent: yield* file("bent.txt", clients, AVALON_SCOPE_COMPANY, "as filed", {
        copyText: "changed on disk",
      }),
      mail: yield* file("mail.eml", clients, AVALON_SCOPE_COMPANY, "From: someone outside", {
        untrusted: true,
      }),
      // Filed under the company's scope but in the owners' folder: Files' own rule still wins.
      locked: yield* file("ledger.csv", money, AVALON_SCOPE_COMPANY, "owners only by folder"),
    };
    yield* sql`UPDATE avalon_files SET audience = 'owners' WHERE org_id = ${orgId}
      AND file_id = ${money}`;
    const sandbox = yield* FilesSandbox.FilesSandbox;
    /** Where a file's restore copy sits on disk. */
    const copyPath = (text: string) =>
      Effect.gen(function* () {
        const [row] = yield* sql<{ attachmentId: string }>`SELECT attachment_id AS "attachmentId"
          FROM avalon_file_copies WHERE org_id = ${orgId} AND sha256 = ${sha(text)}`;
        return resolveAttachmentPathById({
          attachmentsDir: attachments,
          attachmentId: row!.attachmentId,
        })!;
      });
    return {
      ...world,
      ids,
      sandbox,
      turn: (...people: ReadonlyArray<string>) => turn(world, ...people),
      file,
      clients,
      copyPath,
    };
  });

it.effect("a turn gets only the files every person behind it may read, read-only", () =>
  withSandbox(({ root, attachments }) =>
    Effect.gen(function* () {
      const { sandbox, turn, orgId, ids, sql } = yield* company(attachments);

      const ravi = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("ravi"),
        chatScopeId: null,
        targetDir: NodePath.join(root, "ravi"),
      });
      assert.deepStrictEqual(
        ravi.files.map((one) => one.virtualPath),
        ["Clients/brief.txt"],
      );
      assert.deepStrictEqual(
        ravi.skipped.toSorted((a, b) => a.fileId.localeCompare(b.fileId)),
        [
          { fileId: ids.stale, reason: "trashed" },
          { fileId: ids.lost, reason: "no_copy" },
          { fileId: ids.bent, reason: "hash_mismatch" },
          { fileId: ids.mail, reason: "outside_text" },
        ].toSorted((a, b) => a.fileId.localeCompare(b.fileId)),
      );
      const brief = NodePath.join(root, "ravi", "Clients", "brief.txt");
      assert.strictEqual(NodeFS.readFileSync(brief, "utf8"), "Harbor brief");
      assert.strictEqual(NodeFS.statSync(brief).mode & 0o777, 0o444);
      assert.isFalse(NodeFS.existsSync(NodePath.join(root, "ravi", "Money")));

      const odile = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("odile"),
        chatScopeId: null,
        targetDir: NodePath.join(root, "odile"),
      });
      assert.deepStrictEqual(odile.files.map((one) => one.virtualPath).toSorted(), [
        "Clients/brief.txt",
        "Money/ledger.csv",
        "Money/payroll.csv",
      ]);

      // Together they read only what both may: never wider than either.
      const both = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("odile", "ravi"),
        chatScopeId: null,
        targetDir: NodePath.join(root, "both"),
      });
      assert.deepStrictEqual(
        both.files.map((one) => one.virtualPath),
        ["Clients/brief.txt"],
      );

      const gale = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("gale"),
        chatScopeId: null,
        targetDir: NodePath.join(root, "gale"),
      });
      assert.deepStrictEqual(gale.files, []);

      const refs = yield* sql<{ key: string; scopeId: string }>`SELECT ref_key AS key,
          scope_id AS "scopeId" FROM avalon_blob_refs WHERE org_id = ${orgId} ORDER BY ref_key`;
      assert.deepStrictEqual(
        refs,
        [
          { key: ids.brief, scopeId: AVALON_SCOPE_COMPANY },
          { key: ids.locked, scopeId: AVALON_SCOPE_COMPANY },
          { key: ids.payroll, scopeId: AVALON_SCOPE_OWNERS },
        ].toSorted((a, b) => a.key.localeCompare(b.key)),
      );

      yield* sandbox.cleanup(NodePath.join(root, "ravi"));
      assert.isFalse(NodeFS.existsSync(NodePath.join(root, "ravi")));
    }),
  ),
);

it.effect(
  "a turn reads what Files kept in the blob store, and a doc's text straight from Docs",
  () =>
    withSandbox(({ root, attachments }) =>
      Effect.gen(function* () {
        const world = yield* seedCompany("sandbox", PEOPLE);
        yield* world.scopes.ensureOrgScopes(world.orgId);
        yield* world.scopes.syncMemberships(world.orgId);
        const { sql, orgId } = world;
        const files = yield* makeFiles({ stateDir: root, attachmentsDir: attachments });
        const sandbox = yield* FilesSandbox.FilesSandbox;
        const odile = { _tag: "person" as const, personId: world.person("odile"), ownTap: true };
        yield* files.list(orgId, odile, {});
        const [company] = yield* sql<{ id: string }>`SELECT file_id AS id FROM avalon_files
        WHERE org_id = ${orgId} AND role = 'company'`;
        // An upload as Files keeps it: its bytes in the blob store, its source gone after.
        const source = NodePath.join(root, "Note.txt");
        NodeFS.writeFileSync(source, "Harbor note");
        const note = yield* files.own.lockedChange(
          orgId,
          files.own.addFile(
            orgId,
            { _tag: "system" },
            files.own.newBatch(),
            yield* files.own.chainOf(orgId, company!.id),
            "Note.txt",
            yield* files.own.keepStoreFile(orgId, source),
            { mimeType: "text/plain" },
          ),
        );
        NodeFS.rmSync(source);
        // A doc, filed with no copy anywhere: its text is its version's in Docs.
        yield* world.addDoc({
          id: "plan",
          shared: true,
          fields: { home: "company" },
        });
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title,
          kind, summary, operations_json, actor_kind, actor_id, via, origin_key, created_at)
        VALUES (${orgId}, ${"sandbox-plan"}, 1, 'markdown', '# Harbor plan', 'plan', 'created',
          'Wrote it', '[]', 'person', ${world.person("odile")}, 'owner', 'seed:plan:1', 1)`;
        assert.isTrue(yield* files.syncDoc(orgId, "sandbox-plan"));
        yield* sql`UPDATE avalon_files SET scope_id = ${AVALON_SCOPE_COMPANY}
        WHERE org_id = ${orgId} AND kind = 'file'`;
        assert.deepStrictEqual(
          (yield* sql<{ sha256: string }>`SELECT sha256 FROM avalon_file_copies
          WHERE org_id = ${orgId}`).map((one) => one.sha256),
          [sha("Harbor note")],
        );

        const result = yield* sandbox.materializeForTurn({
          orgId,
          actor: turn(world, "odile"),
          chatScopeId: null,
          targetDir: NodePath.join(root, "turn"),
        });
        assert.deepStrictEqual(result.skipped, []);
        assert.deepStrictEqual(result.files.map((one) => one.virtualPath).toSorted(), [
          "Company/Note.txt",
          "Company/plan.md",
        ]);
        const read = (name: string) =>
          NodeFS.readFileSync(NodePath.join(root, "turn", "Company", name), "utf8");
        assert.deepStrictEqual(
          [read("Note.txt"), read("plan.md")],
          ["Harbor note", "# Harbor plan"],
        );
        // The doc's text went into the store for the turn, kept while its file holds it.
        yield* collectBlobGarbage({ minAgeMs: 0 });
        const blobs = yield* BlobStore.BlobStore;
        assert.isTrue(yield* blobs.has(sha("# Harbor plan")));
        assert.isTrue(yield* blobs.has(sha("Harbor note")));
        void note;
      }),
    ),
);

it.effect("a file's blob stays while the file holds it and goes once nothing does", () =>
  withSandbox(({ root, attachments }) =>
    Effect.gen(function* () {
      const { sandbox, turn, orgId, ids, sql } = yield* company(attachments);
      const blobs = yield* BlobStore.BlobStore;
      yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("odile"),
        chatScopeId: null,
        targetDir: NodePath.join(root, "turn"),
      });
      const held = sha("Harbor brief");
      yield* collectBlobGarbage({ minAgeMs: 0 });
      assert.isTrue(yield* blobs.has(held));

      yield* sql`UPDATE avalon_files SET sha256 = NULL WHERE org_id = ${orgId}
        AND file_id = ${ids.brief}`;
      yield* sql`DELETE FROM avalon_file_copies WHERE org_id = ${orgId} AND sha256 = ${held}`;
      yield* collectBlobGarbage({ minAgeMs: 0 });
      assert.isFalse(yield* blobs.has(held));
      assert.isTrue(yield* blobs.has(sha("name,pay\nravi,100")));
    }),
  ),
);

it.effect("a turn in a shared chat reads only what everyone in that chat may", () =>
  withSandbox(({ root, attachments }) =>
    Effect.gen(function* () {
      const { sandbox, turn, orgId } = yield* company(attachments);
      // Odile alone may read the owners' folder, but Ravi reads the company's chat too.
      const shared = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("odile"),
        chatScopeId: AVALON_SCOPE_COMPANY,
        targetDir: NodePath.join(root, "shared"),
      });
      assert.deepStrictEqual(
        shared.files.map((one) => one.virtualPath),
        ["Clients/brief.txt"],
      );
    }),
  ),
);

it.effect("a bad copy or a folded name leaves one file out, not the turn", () => {
  let vanish: string | undefined;
  return withSandbox(
    ({ root, attachments }) =>
      Effect.gen(function* () {
        const { sandbox, turn, orgId, ids, file, clients, copyPath } = yield* company(attachments);
        const blobs = yield* BlobStore.BlobStore;
        const street = yield* file("Straße.txt", clients, AVALON_SCOPE_COMPANY, "first street");
        const shouted = yield* file("STRASSE.txt", clients, AVALON_SCOPE_COMPANY, "second street");
        vanish = yield* copyPath("Harbor brief");

        const ravi = yield* sandbox.materializeForTurn({
          orgId,
          actor: turn("ravi"),
          chatScopeId: null,
          targetDir: NodePath.join(root, "ravi"),
        });
        const reasons = new Map(ravi.skipped.map((one) => [one.fileId, one.reason]));
        // A copy that changed on disk never reaches the store.
        assert.strictEqual(reasons.get(ids.bent), "hash_mismatch");
        assert.isFalse(yield* blobs.has(sha("changed on disk")));
        assert.strictEqual(reasons.get(ids.brief), "no_copy");
        assert.strictEqual(reasons.get(shouted), "path_collision");
        assert.isFalse(reasons.has(street));
        assert.deepStrictEqual(
          ravi.files.map((one) => one.virtualPath),
          ["Clients/Straße.txt"],
        );
      }),
    (store) => ({
      ...store,
      // The copy goes after the turn listed it and before it reads it.
      has: (sha256) =>
        Effect.gen(function* () {
          const found = yield* store.has(sha256);
          if (sha256 === sha("Harbor brief") && vanish !== undefined) {
            const path = vanish;
            vanish = undefined;
            yield* Effect.promise(() => NodeFS.promises.unlink(path));
          }
          return found;
        }),
    }),
  );
});

it.effect("collecting garbage while a turn takes in a file keeps that file's blob", () => {
  let collect: Effect.Effect<unknown> | undefined;
  let gc: Fiber.Fiber<unknown> | undefined;
  const held = sha("Harbor brief");
  return withSandbox(
    ({ root, attachments }) =>
      Effect.gen(function* () {
        const { sandbox, turn, orgId, sql } = yield* company(attachments);
        const blobs = yield* BlobStore.BlobStore;
        // Already in the store from long ago, and named by no row yet.
        yield* blobs.put(new TextEncoder().encode("Harbor brief"));
        const path = yield* blobs.pathFor(held);
        yield* Effect.promise(() => NodeFS.promises.utimes(path, 0, 0));
        collect = collectBlobGarbage({ minAgeMs: 0 }).pipe(
          Effect.provideService(BlobStore.BlobStore, blobs),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.orDie,
        );

        const ravi = yield* sandbox.materializeForTurn({
          orgId,
          actor: turn("ravi"),
          chatScopeId: null,
          targetDir: NodePath.join(root, "ravi"),
        });
        assert.isDefined(gc);
        yield* Fiber.join(gc!);
        assert.deepStrictEqual(
          ravi.files.map((one) => one.virtualPath),
          ["Clients/brief.txt"],
        );
        assert.isTrue(yield* blobs.has(held));
      }),
    (store) => ({
      ...store,
      // The collection starts just as the turn finds the blob already there.
      has: (sha256) =>
        Effect.gen(function* () {
          const found = yield* store.has(sha256);
          if (sha256 === held && collect !== undefined) {
            const run = collect;
            collect = undefined;
            gc = yield* Effect.forkDetach(run);
          }
          return found;
        }),
    }),
  );
});

it.effect("fails closed when a turn has no people even with a non-null chatScopeId", () =>
  withSandbox(({ root, attachments }) =>
    Effect.gen(function* () {
      const { sandbox, turn, orgId } = yield* company(attachments);
      const result = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn(),
        chatScopeId: AVALON_SCOPE_OWNERS,
        targetDir: NodePath.join(root, "nobody"),
      });
      assert.deepStrictEqual(result.files, []);
      assert.deepStrictEqual(result.skipped, []);
      assert.isFalse(result.truncated);
    }),
  ),
);

it.effect(
  "interrupting collectBlobGarbage holds the unlink gate until the async unlink loop settles",
  () =>
    withSandbox(({ attachments }) =>
      Effect.gen(function* () {
        const { orgId, sql } = yield* company(attachments);
        const blobs = yield* BlobStore.BlobStore;

        const first = yield* blobs.put(new TextEncoder().encode("interrupt-gc-blob-one"));
        const second = yield* blobs.put(new TextEncoder().encode("interrupt-gc-blob-two"));
        const firstPath = yield* blobs.pathFor(first.sha256);
        const secondPath = yield* blobs.pathFor(second.sha256);
        yield* Effect.promise(() =>
          Promise.all([
            NodeFS.promises.utimes(firstPath, 0, 0),
            NodeFS.promises.utimes(secondPath, 0, 0),
          ]),
        );

        const realLstat = NodeFS.promises.lstat.bind(NodeFS.promises);
        const targetPaths = new Set([firstPath, secondPath]);
        const lstatCounts = new Map<string, number>();
        const enteredUnlinkLstat = yield* Deferred.make<void>();
        let releaseLstat!: () => void;
        const holdLstat = new Promise<void>((resolve) => {
          releaseLstat = resolve;
        });

        const spy = vi.spyOn(NodeFS.promises, "lstat").mockImplementation(((
          target: NodeFS.PathLike,
          options?: Parameters<typeof NodeFS.promises.lstat>[1],
        ) => {
          const filePath = String(target);
          if (targetPaths.has(filePath)) {
            const seen = (lstatCounts.get(filePath) ?? 0) + 1;
            lstatCounts.set(filePath, seen);
            // Call 1 per blob is Phase 1 scan; call 2 is inside unlinkBatch while holding the gate.
            if (seen === 2) {
              Deferred.doneUnsafe(enteredUnlinkLstat, Exit.void);
              return holdLstat.then(() => realLstat(target, options as never));
            }
          }
          return realLstat(target, options as never);
        }) as typeof NodeFS.promises.lstat);

        return yield* Effect.gen(function* () {
          const gcFiber = yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
            Effect.provideService(BlobStore.BlobStore, blobs),
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.forkChild,
          );

          yield* Deferred.await(enteredUnlinkLstat);

          // Interrupt GC while unlinkBatch is mid-lstat, and concurrently attempt to commit refs.
          const interruptFiber = yield* Fiber.interrupt(gcFiber).pipe(Effect.forkChild);
          let guardEntered = false;
          const commitFiber = yield* withBlobRefGuard(
            Effect.gen(function* () {
              guardEntered = true;
              yield* recordBlobRef({
                orgId,
                kind: "attachment",
                key: "k-first",
                sha256: first.sha256,
                bytes: first.bytes,
                scopeId: null,
              });
              yield* recordBlobRef({
                orgId,
                kind: "attachment",
                key: "k-second",
                sha256: second.sha256,
                bytes: second.bytes,
                scopeId: null,
              });
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          ).pipe(Effect.forkChild);

          // Gate must stay closed while the interrupted unlinkBatch's in-flight fs call is pending.
          for (let i = 0; i < 5; i += 1) yield* Effect.yieldNow;
          assert.isFalse(guardEntered);

          // Once the in-flight lstat settles, unlinkBatch exits without unlinking and releases the gate.
          releaseLstat();
          yield* Fiber.join(interruptFiber);
          yield* Fiber.join(commitFiber);

          assert.isTrue(guardEntered);
          assert.isTrue(yield* blobs.has(first.sha256));
          assert.isTrue(yield* blobs.has(second.sha256));
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              releaseLstat();
              spy.mockRestore();
            }),
          ),
        );
      }),
    ),
);

it.effect(
  "atomic activeGuards check and unlink-gate acquisition never admits a writer across a yield window",
  () =>
    withSandbox(({ attachments }) =>
      Effect.gen(function* () {
        const { orgId, sql } = yield* company(attachments);
        const blobs = yield* BlobStore.BlobStore;

        // Repeat across both periodic (deferIfBusy) and explicit (minAgeMs: 0) GC paths so any
        // yield window between checking activeGuards === 0 and closing unlinkingNow is exposed.
        for (const [round, minAgeMs] of [0, 60_000, 0, 60_000, 0, 60_000].entries()) {
          const placed = yield* blobs.put(new TextEncoder().encode(`yield-race-blob-${round}`));
          const blobPath = yield* blobs.pathFor(placed.sha256);
          yield* Effect.promise(() => NodeFS.promises.utimes(blobPath, 0, 0));

          const committed: Array<string> = [];
          const gcFiber = yield* collectBlobGarbage({ minAgeMs }).pipe(
            Effect.provideService(BlobStore.BlobStore, blobs),
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.forkChild,
          );
          const writers = yield* Effect.forEach([0, 1, 2, 3, 4], (yields) =>
            Effect.gen(function* () {
              for (let i = 0; i < yields; i += 1) yield* Effect.yieldNow;
              yield* withBlobRefGuard(
                Effect.gen(function* () {
                  const exists = yield* blobs.has(placed.sha256);
                  if (!exists) return;
                  // Yield between `has` and `recordBlobRef`: if GC closed the gate while this
                  // guard was active, GC would unlink the blob before this reference commits.
                  yield* Effect.yieldNow;
                  yield* recordBlobRef({
                    orgId,
                    kind: "attachment",
                    key: `yield-race-${round}-${yields}`,
                    sha256: placed.sha256,
                    bytes: placed.bytes,
                    scopeId: null,
                  });
                  committed.push(placed.sha256);
                }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
              );
            }).pipe(Effect.forkChild),
          );

          yield* Fiber.join(gcFiber);
          for (const writer of writers) yield* Fiber.join(writer);

          if (committed.length > 0) {
            assert.isTrue(
              yield* blobs.has(placed.sha256),
              `round ${round} (minAgeMs=${minAgeMs}): committed ref lost its blob`,
            );
          }
        }
      }),
    ),
);

it.effect(
  "interrupting explicit collectBlobGarbage while waiting for an active guard exits immediately",
  () =>
    withSandbox(({ attachments }) =>
      Effect.gen(function* () {
        const { sql } = yield* company(attachments);
        const blobs = yield* BlobStore.BlobStore;

        const placed = yield* blobs.put(new TextEncoder().encode("interrupt-while-waiting"));
        const blobPath = yield* blobs.pathFor(placed.sha256);
        yield* Effect.promise(() => NodeFS.promises.utimes(blobPath, 0, 0));

        const guardEntered = Deferred.makeUnsafe<void>();
        const releaseGuard = Deferred.makeUnsafe<void>();
        const guardFiber = yield* withBlobRefGuard(
          Effect.gen(function* () {
            Deferred.doneUnsafe(guardEntered, Exit.void);
            yield* Deferred.await(releaseGuard);
          }),
        ).pipe(Effect.forkChild);

        yield* Deferred.await(guardEntered);

        const gcFiber = yield* collectBlobGarbage({ minAgeMs: 0 }).pipe(
          Effect.provideService(BlobStore.BlobStore, blobs),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.forkChild,
        );

        // Give GC a few turns to enter `awaitGuardDrain` while `guardFiber` still holds the guard.
        for (let i = 0; i < 6; i += 1) yield* Effect.yieldNow;

        // Interrupt GC *before* releasing the guard: this must complete immediately rather than
        // blocking until `releaseGuard` resolves.
        yield* Fiber.interrupt(gcFiber);

        Deferred.doneUnsafe(releaseGuard, Exit.void);
        yield* Fiber.join(guardFiber);
      }),
    ),
);
