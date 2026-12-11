// @effect-diagnostics nodeBuiltinImport:off -- the test lays out restore copies and reads the materialized folder.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { KIN_SCOPE_COMPANY, KIN_SCOPE_OWNERS, type KinScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { resolveAttachmentRelativePath } from "../../attachmentPaths.ts";
import { createAttachmentId } from "../../attachmentStore.ts";
import { scopesLayer, seedCompany, type PersonSeed } from "../access/KinScopes.testkit.ts";
import { collectBlobGarbage } from "./BlobRefs.ts";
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

const withSandbox = <A, E, R>(
  body: (dirs: { readonly root: string; readonly attachments: string }) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() => NodeFS.promises.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kin-sandbox-"))),
    (root) => {
      const attachments = NodePath.join(root, "attachments");
      const blobs = BlobStore.layer(NodePath.join(root, "blobs"));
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
      scope: KinScopeId,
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
        yield* sql`UPDATE kin_files SET sha256 = ${sha(text)}, bytes = ${text.length},
            scope_id = ${scope}
          WHERE org_id = ${orgId} AND file_id = ${fileId}`;
        if (options.copy === false) return fileId;
        const attachmentId = createAttachmentId("kin-chat", "txt")!;
        const path = resolveAttachmentRelativePath({
          attachmentsDir: attachments,
          relativePath: `${attachmentId}.txt`,
        })!;
        yield* Effect.promise(async () => {
          await NodeFS.promises.mkdir(attachments, { recursive: true });
          await NodeFS.promises.writeFile(path, options.copyText ?? text);
        });
        yield* sql`INSERT INTO kin_file_copies (org_id, sha256, attachment_id, bytes, made_at)
          VALUES (${orgId}, ${sha(text)}, ${attachmentId}, ${text.length}, 0)
          ON CONFLICT (org_id, sha256) DO NOTHING`;
        return fileId;
      });

    const root = yield* world.addFile({ id: "root" });
    const clients = yield* world.addFile({ id: "Clients", parent: root });
    const money = yield* world.addFile({ id: "Money", parent: root });
    const old = yield* world.addFile({ id: "Old", parent: root, trashed: true });
    const ids = {
      brief: yield* file("brief.txt", clients, KIN_SCOPE_COMPANY, "Harbor brief"),
      payroll: yield* file("payroll.csv", money, KIN_SCOPE_OWNERS, "name,pay\nravi,100"),
      stale: yield* file("stale.txt", old, KIN_SCOPE_COMPANY, "left behind"),
      lost: yield* file("lost.txt", clients, KIN_SCOPE_COMPANY, "no copy", { copy: false }),
      bent: yield* file("bent.txt", clients, KIN_SCOPE_COMPANY, "as filed", {
        copyText: "changed on disk",
      }),
      mail: yield* file("mail.eml", clients, KIN_SCOPE_COMPANY, "From: someone outside", {
        untrusted: true,
      }),
      // Filed under the company's scope but in the owners' folder: Files' own rule still wins.
      locked: yield* file("ledger.csv", money, KIN_SCOPE_COMPANY, "owners only by folder"),
    };
    yield* sql`UPDATE kin_files SET audience = 'owners' WHERE org_id = ${orgId}
      AND file_id = ${money}`;
    const sandbox = yield* FilesSandbox.FilesSandbox;
    const turn = (...people: ReadonlyArray<string>) => ({
      _tag: "agent" as const,
      agentId: "lead",
      wakeupId: "W-1",
      people: people.map(world.person),
    });
    return { ...world, ids, sandbox, turn };
  });

it.effect("a turn gets only the files every person behind it may read, read-only", () =>
  withSandbox(({ root, attachments }) =>
    Effect.gen(function* () {
      const { sandbox, turn, orgId, ids, sql } = yield* company(attachments);

      const ravi = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("ravi"),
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
        targetDir: NodePath.join(root, "both"),
      });
      assert.deepStrictEqual(
        both.files.map((one) => one.virtualPath),
        ["Clients/brief.txt"],
      );

      const gale = yield* sandbox.materializeForTurn({
        orgId,
        actor: turn("gale"),
        targetDir: NodePath.join(root, "gale"),
      });
      assert.deepStrictEqual(gale.files, []);

      const refs = yield* sql<{ key: string; scopeId: string }>`SELECT ref_key AS key,
          scope_id AS "scopeId" FROM kin_blob_refs WHERE org_id = ${orgId} ORDER BY ref_key`;
      assert.deepStrictEqual(
        refs,
        [
          { key: ids.brief, scopeId: KIN_SCOPE_COMPANY },
          { key: ids.locked, scopeId: KIN_SCOPE_COMPANY },
          { key: ids.payroll, scopeId: KIN_SCOPE_OWNERS },
        ].toSorted((a, b) => a.key.localeCompare(b.key)),
      );

      yield* sandbox.cleanup(NodePath.join(root, "ravi"));
      assert.isFalse(NodeFS.existsSync(NodePath.join(root, "ravi")));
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
        targetDir: NodePath.join(root, "turn"),
      });
      const held = sha("Harbor brief");
      yield* collectBlobGarbage({ minAgeMs: 0 });
      assert.isTrue(yield* blobs.has(held));

      yield* sql`UPDATE kin_files SET sha256 = NULL WHERE org_id = ${orgId}
        AND file_id = ${ids.brief}`;
      yield* sql`DELETE FROM kin_file_copies WHERE org_id = ${orgId} AND sha256 = ${held}`;
      yield* collectBlobGarbage({ minAgeMs: 0 });
      assert.isFalse(yield* blobs.has(held));
      assert.isTrue(yield* blobs.has(sha("name,pay\nravi,100")));
    }),
  ),
);
