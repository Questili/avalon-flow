import type { KinOrgId, KinScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { fileOutsideStamps } from "../lead/outsideLabels.ts";
import { type FilesActor, trashedIn, viewerOf, visible } from "./visibility.ts";

export type SandboxSkip = "trashed" | "outside_text" | "no_copy";

/**
 * The files a turn may have copied into its sandbox: each must pass Files' own rule for everyone
 * behind the turn (`visible`) and sit in a scope the turn is admitted to, so the scopes only ever
 * narrow it. Text from outside the company is left out: reading it raw would skip its label.
 * Nothing it leaves out for sight is named, so the answer never tells what someone can't see.
 */
export const sandboxEntries = Effect.fn("KinFiles.sandboxEntries")(function* (
  orgId: KinOrgId,
  actor: FilesActor,
  scopes: ReadonlySet<KinScopeId>,
  attachmentsDir: string,
) {
  const entries: Array<{
    readonly fileId: string;
    readonly virtualPath: string;
    readonly sha256: string;
    readonly scopeId: KinScopeId;
    readonly copyPath: string | null;
  }> = [];
  const skipped: Array<{ readonly fileId: string; readonly reason: SandboxSkip }> = [];
  if (scopes.size === 0) return { entries, skipped };
  const sql = yield* SqlClient.SqlClient;
  const candidates = yield* sql<{
    fileId: string;
    sha256: string;
    scopeId: KinScopeId;
  }>`SELECT file_id AS "fileId", sha256, scope_id AS "scopeId" FROM kin_files
    WHERE org_id = ${orgId} AND kind = 'file' AND trashed_at IS NULL AND sha256 IS NOT NULL
      AND scope_id IN ${sql.in([...scopes])}
    ORDER BY serial`;
  if (candidates.length === 0) return { entries, skipped };
  const ids = candidates.map((one) => one.fileId);
  const shown = yield* visible(orgId, yield* viewerOf(orgId, actor), ids);
  const stamps = yield* fileOutsideStamps(orgId, ids);
  const copies = new Map(
    (yield* sql<{ sha256: string; attachmentId: string }>`SELECT sha256,
        attachment_id AS "attachmentId" FROM kin_file_copies
      WHERE org_id = ${orgId} AND sha256 IN ${sql.in([...new Set(candidates.map((one) => one.sha256))])}`).map(
      (row) => [row.sha256, row.attachmentId],
    ),
  );
  for (const one of candidates) {
    const chain = shown.get(one.fileId);
    if (chain === undefined) continue;
    const row = chain.at(-1)!;
    if (trashedIn(chain)) {
      skipped.push({ fileId: one.fileId, reason: "trashed" });
      continue;
    }
    if (row.untrusted === 1 || row.afterReading !== null || stamps.has(one.fileId)) {
      skipped.push({ fileId: one.fileId, reason: "outside_text" });
      continue;
    }
    const attachmentId = copies.get(one.sha256);
    const copyPath =
      attachmentId === undefined
        ? null
        : resolveAttachmentPathById({ attachmentsDir, attachmentId });
    if (copyPath === null) {
      skipped.push({ fileId: one.fileId, reason: "no_copy" });
      continue;
    }
    entries.push({
      fileId: one.fileId,
      virtualPath: chain
        .slice(1)
        .map((node) => node.diskName)
        .join("/"),
      sha256: one.sha256,
      scopeId: one.scopeId,
      copyPath,
    });
  }
  return { entries, skipped };
});
