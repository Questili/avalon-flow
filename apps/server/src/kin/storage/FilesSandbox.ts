// @effect-diagnostics nodeBuiltinImport:off -- reads a restore copy's bytes once to take it into the blob store.
import * as NodeFS from "node:fs";

import type { KinOrgId, KinScopeId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { KinScopes } from "../access/KinScopes.ts";
import { type SandboxSkip, sandboxEntries } from "../files/sandboxEntries.ts";
import type { FilesActor } from "../files/visibility.ts";
import { recordBlobRef } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as SandboxMaterializer from "./SandboxMaterializer.ts";

// A turn's read-only view of the company's files: only those Files lets everyone behind the turn
// open and whose scope the turn is admitted to (`sandboxEntries`), copied out of the blob store
// into a fresh folder. A file not yet in the store is taken in from its restore copy, by hash.

export type FilesSandboxSkip = SandboxSkip | "hash_mismatch";

export interface FilesSandboxResult {
  readonly targetDir: string;
  readonly files: ReadonlyArray<{
    readonly fileId: string;
    readonly virtualPath: string;
    readonly sha256: string;
  }>;
  readonly skipped: ReadonlyArray<{ readonly fileId: string; readonly reason: FilesSandboxSkip }>;
}

export class FilesSandboxIngestError extends Schema.TaggedError<FilesSandboxIngestError>()(
  "FilesSandboxIngestError",
  { fileId: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Couldn't read the stored copy of file ${this.fileId}.`;
  }
}

export class FilesSandbox extends Context.Service<
  FilesSandbox,
  {
    readonly materializeForTurn: (input: {
      readonly orgId: KinOrgId;
      /** The turn: its agent and everyone behind it (`filesForTurn`). */
      readonly actor: Extract<FilesActor, { readonly _tag: "agent" }>;
      readonly chatScopeId?: KinScopeId | undefined;
      readonly targetDir: string;
    }) => Effect.Effect<
      FilesSandboxResult,
      | SqlError
      | FilesSandboxIngestError
      | BlobStore.BlobStoreError
      | SandboxMaterializer.SandboxInvalidPathError
      | SandboxMaterializer.SandboxPathCollisionError
      | SandboxMaterializer.SandboxMaterializeError
    >;
    readonly cleanup: (
      targetDir: string,
    ) => Effect.Effect<void, SandboxMaterializer.SandboxMaterializeError>;
  }
>()("t3/kin/storage/FilesSandbox") {}

const make = Effect.fn("FilesSandbox.make")(function* (attachmentsDir: string) {
  const sql = yield* SqlClient.SqlClient;
  const scopes = yield* KinScopes;
  const blobs = yield* BlobStore.BlobStore;
  const materializer = yield* SandboxMaterializer.SandboxMaterializer;

  /** The file's bytes in the store, taken in from its restore copy if they aren't yet. */
  const ingest = Effect.fn("FilesSandbox.ingest")(function* (
    orgId: KinOrgId,
    file: {
      readonly fileId: string;
      readonly sha256: string;
      readonly scopeId: string;
      readonly copyPath: string;
    },
  ) {
    if (!(yield* blobs.has(file.sha256))) {
      const bytes = yield* Effect.tryPromise({
        try: () => NodeFS.promises.readFile(file.copyPath),
        catch: (cause) => new FilesSandboxIngestError({ fileId: file.fileId, cause }),
      });
      const put = yield* blobs.put(bytes);
      if (put.sha256 !== file.sha256) return "hash_mismatch" as const;
    }
    const stat = yield* blobs.stat(file.sha256);
    yield* recordBlobRef({
      orgId,
      kind: "file",
      key: file.fileId,
      sha256: file.sha256,
      bytes: stat.bytes,
      scopeId: file.scopeId,
    });
    return undefined;
  });

  const run = Effect.fn("FilesSandbox.materializeForTurn")(function* (
    input: Parameters<FilesSandbox["Service"]["materializeForTurn"]>[0],
  ) {
    const admitted = yield* scopes.effectiveTurnScopes(input.orgId, {
      people: input.actor.people,
      chatScopeId: input.chatScopeId,
    });
    const found = yield* sandboxEntries(input.orgId, input.actor, admitted, attachmentsDir);
    const skipped: Array<{ fileId: string; reason: FilesSandboxSkip }> = [...found.skipped];
    const placed: Array<{ fileId: string; virtualPath: string; sha256: string }> = [];
    for (const entry of found.entries) {
      const problem = yield* ingest(input.orgId, { ...entry, copyPath: entry.copyPath! });
      if (problem !== undefined) {
        skipped.push({ fileId: entry.fileId, reason: problem });
        continue;
      }
      placed.push({ fileId: entry.fileId, virtualPath: entry.virtualPath, sha256: entry.sha256 });
    }
    const result = yield* materializer.materialize({
      targetDir: input.targetDir,
      entries: placed.map(({ virtualPath, sha256 }) => ({ virtualPath, sha256 })),
    });
    return { targetDir: result.targetDir, files: placed, skipped };
  });
  const materializeForTurn: FilesSandbox["Service"]["materializeForTurn"] = (input) =>
    run(input).pipe(Effect.provideService(SqlClient.SqlClient, sql));

  return FilesSandbox.of({ materializeForTurn, cleanup: materializer.cleanup });
});

/** Needs `KinScopes`, `BlobStore` and `SandboxMaterializer` over the same store. */
export const layer = (attachmentsDir: string) => Layer.effect(FilesSandbox, make(attachmentsDir));
