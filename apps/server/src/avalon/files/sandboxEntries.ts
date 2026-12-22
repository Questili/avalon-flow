import type { AvalonOrgId, AvalonScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { fileOutsideStamps } from "../lead/outsideLabels.ts";
import { docStored, isBlobCopy } from "./stored.ts";
import { type FilesActor, trashedIn, viewerOf, visible } from "./visibility.ts";

export type SandboxSkip = "trashed" | "outside_text" | "no_copy" | "over_limit";

/** At most this many files go into one turn's sandbox; past it the rest are left out unnamed. */
const SANDBOX_MAX_FILES = 2_000;
/** And at most this many bytes, all files together; a file that would pass it is left out. */
export const SANDBOX_MAX_BYTES = 512 * 1024 * 1024;
/** Files read at a time, matching Files' own page. */
const PAGE = 200;

export interface SandboxEntry {
  readonly fileId: string;
  readonly virtualPath: string;
  readonly sha256: string;
  readonly bytes: number | null;
  readonly scopeId: AvalonScopeId;
  /** Where its bytes are when the blob store doesn't have them yet; `null` when it should. */
  readonly source: { readonly path: string } | { readonly data: Uint8Array } | null;
}

/**
 * The files a turn may have copied into its sandbox: each must pass Files' own rule for everyone
 * behind the turn (`visible`) and sit in a scope the turn is admitted to, so the scopes only ever
 * narrow it. Text from outside the company is left out: reading it raw would skip its label.
 * Nothing it leaves out for sight is named, so the answer never tells what someone can't see.
 */
export const sandboxEntries = Effect.fn("AvalonFiles.sandboxEntries")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  scopes: ReadonlySet<AvalonScopeId>,
  attachmentsDir: string,
) {
  const entries: Array<SandboxEntry> = [];
  const skipped: Array<{ readonly fileId: string; readonly reason: SandboxSkip }> = [];
  let truncated = false;
  if (scopes.size === 0) return { entries, skipped, truncated };
  const sql = yield* SqlClient.SqlClient;
  const viewer = yield* viewerOf(orgId, actor);
  let totalBytes = 0;
  let after = -1;
  while (!truncated) {
    const candidates = yield* sql<{
      fileId: string;
      sha256: string;
      bytes: number | null;
      scopeId: AvalonScopeId;
      serial: number;
    }>`SELECT file_id AS "fileId", sha256, bytes, scope_id AS "scopeId", serial FROM avalon_files
      WHERE org_id = ${orgId} AND kind = 'file' AND trashed_at IS NULL AND sha256 IS NOT NULL
        AND scope_id IN ${sql.in([...scopes])} AND serial > ${after}
      ORDER BY serial LIMIT ${PAGE}`;
    if (candidates.length === 0) break;
    after = candidates.at(-1)!.serial;
    const ids = candidates.map((one) => one.fileId);
    const shown = yield* visible(orgId, viewer, ids);
    const stamps = yield* fileOutsideStamps(orgId, ids);
    const copies = new Map(
      (yield* sql<{ sha256: string; attachmentId: string }>`SELECT sha256,
          attachment_id AS "attachmentId" FROM avalon_file_copies
        WHERE org_id = ${orgId}
          AND sha256 IN ${sql.in([...new Set(candidates.map((one) => one.sha256))])}`).map(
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
      // A doc's bytes are its version's in Docs; any other file's, its restore copy's.
      const attachmentId = copies.get(one.sha256);
      const doc =
        row.recordId !== null && row.docVersion !== null
          ? yield* docStored(attachmentsDir, orgId, row.recordId, row.docVersion)
          : undefined;
      const legacy =
        attachmentId === undefined || isBlobCopy(attachmentId)
          ? null
          : resolveAttachmentPathById({ attachmentsDir, attachmentId });
      const source =
        doc !== undefined
          ? "data" in doc
            ? { data: doc.data }
            : { path: doc.path }
          : attachmentId !== undefined && isBlobCopy(attachmentId)
            ? null
            : legacy === null
              ? undefined
              : { path: legacy };
      if (source === undefined) {
        skipped.push({ fileId: one.fileId, reason: "no_copy" });
        continue;
      }
      if (entries.length >= SANDBOX_MAX_FILES) {
        truncated = true;
        break;
      }
      if (totalBytes + (one.bytes ?? 0) > SANDBOX_MAX_BYTES) {
        skipped.push({ fileId: one.fileId, reason: "over_limit" });
        continue;
      }
      totalBytes += one.bytes ?? 0;
      entries.push({
        fileId: one.fileId,
        virtualPath: chain
          .slice(1)
          .map((node) => node.diskName)
          .join("/"),
        sha256: one.sha256,
        bytes: one.bytes,
        scopeId: one.scopeId,
        source,
      });
    }
  }
  return { entries, skipped, truncated };
});
