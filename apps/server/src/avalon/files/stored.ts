import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import { type ContainedHandle, openContainedFile } from "../containedFile.ts";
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
export const blobCopyId = (orgId: AvalonOrgId, sha256: string) => `blob:${orgId}:${sha256}`;
export const isBlobCopy = (attachmentId: string) => attachmentId.startsWith("blob:");

const decodeDocFile = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonDocFile));

/** A doc version's bytes, from Docs' own row: its text, or the file Docs keeps for it. */
export const docStored = Effect.fn("AvalonFiles.docStored")(function* (
  attachmentsDir: string,
  orgId: AvalonOrgId,
  recordId: string,
  version: number,
  recover?: (file: AvalonDocFile) => Effect.Effect<Stored | undefined, SqlError.SqlError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ bodyKind: string; body: string; fileJson: string | null }>`SELECT
      body_kind AS "bodyKind", body, file_json AS "fileJson" FROM avalon_doc_versions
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

/** The download or ZIP entry owns this descriptor until it finishes or is interrupted. */
export const openStored = Effect.fn("AvalonFiles.openStored")(function* (file: Stored) {
  if ("data" in file) return Stream.make(file.data);
  const opened = yield* Effect.acquireRelease(
    Effect.promise(() =>
      openContainedFile(file.path, {
        allowedRoots: [{ kind: "server", path: file.root }],
        maxBytes: file.bytes,
        singleLink: false,
      }),
    ),
    (one) =>
      one._tag === "ok" ? Effect.promise(() => one.handle.close().catch(() => {})) : Effect.void,
  );
  if (opened._tag !== "ok" || opened.info.size !== BigInt(file.bytes)) return undefined;
  return bytesOf(opened.handle, file.bytes);
});

const CHUNK_BYTES = 64 * 1024;
/** The opened descriptor's bytes in order, read by position, never past what Files recorded. */
const bytesOf = (handle: ContainedHandle, size: number) =>
  Stream.unfold(0, (at) =>
    at >= size
      ? Effect.undefined
      : Effect.tryPromise({
          try: async () => {
            const chunk = new Uint8Array(Math.min(CHUNK_BYTES, size - at));
            const { bytesRead } = await handle.read(chunk, 0, chunk.byteLength, at);
            if (bytesRead === 0) throw new Error("The file ended before the bytes Files recorded.");
            return [chunk.subarray(0, bytesRead), at + bytesRead] as const;
          },
          catch: (cause) =>
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "read",
              cause,
            }),
        }),
  );
