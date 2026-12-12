import { KinDocFile, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";

/**
 * Bytes Files can read: a file in one of the server's own stores (the blob store, or a restore
 * copy kept in the attachment store before it), opened only under `root`, or a doc's text read
 * straight from its version.
 */
export type Stored =
  | { readonly bytes: number; readonly path: string; readonly root: string }
  | { readonly bytes: number; readonly data: Uint8Array };

/** A restore copy whose bytes are in the blob store; any other is a legacy attachment's id. */
export const blobCopyId = (orgId: KinOrgId, sha256: string) => `blob:${orgId}:${sha256}`;
export const isBlobCopy = (attachmentId: string) => attachmentId.startsWith("blob:");

const decodeDocFile = Schema.decodeUnknownOption(Schema.fromJsonString(KinDocFile));

/** A doc version's bytes, from Docs' own row: its text, or the file Docs keeps for it. */
export const docStored = Effect.fn("KinFiles.docStored")(function* (
  attachmentsDir: string,
  orgId: KinOrgId,
  recordId: string,
  version: number,
  recover?: (file: KinDocFile) => Effect.Effect<Stored | undefined, SqlError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ bodyKind: string; body: string; fileJson: string | null }>`SELECT
      body_kind AS "bodyKind", body, file_json AS "fileJson" FROM kin_doc_versions
    WHERE org_id = ${orgId} AND record_id = ${recordId} AND version = ${version}`;
  if (row === undefined) return undefined;
  if (row.bodyKind !== "file") {
    const data = new TextEncoder().encode(row.body);
    return { bytes: data.byteLength, data } satisfies Stored;
  }
  const file =
    row.fileJson === null ? undefined : Option.getOrUndefined(decodeDocFile(row.fileJson));
  if (file === undefined) return undefined;
  const path = resolveAttachmentPathById({ attachmentsDir, attachmentId: file.attachmentId });
  if (path === null) return recover === undefined ? undefined : yield* recover(file);
  return { bytes: file.bytes, path, root: attachmentsDir } satisfies Stored;
});
