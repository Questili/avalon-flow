// oxlint-disable effecttsgo/node-builtin-import -- reads a legacy restore copy or a doc's file once, without following links, to take it into the blob store.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import type { AvalonOrgId, AvalonScopeId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { AvalonScopes } from "../access/AvalonScopes.ts";
import {
  SANDBOX_MAX_BYTES,
  type SandboxEntry,
  type SandboxSkip,
  sandboxEntries,
} from "../files/sandboxEntries.ts";
import type { FilesActor } from "../files/visibility.ts";
import { recordBlobRef, withBlobRefGuard } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as SandboxMaterializer from "./SandboxMaterializer.ts";

// A turn's read-only view of the company's files: only those Files lets everyone behind the turn
// and everyone reading its chat open, and whose scope the turn is admitted to (`sandboxEntries`),
// copied out of the blob store into a fresh folder. A file not yet in the store (a doc, or a file
// kept before the store) is taken in from Docs or its legacy restore copy, by hash.

export type FilesSandboxSkip = SandboxSkip | "hash_mismatch" | "path_collision";

export interface FilesSandboxResult {
  readonly targetDir: string;
  readonly files: ReadonlyArray<{
    readonly fileId: string;
    readonly virtualPath: string;
    readonly sha256: string;
  }>;
  readonly skipped: ReadonlyArray<{ readonly fileId: string; readonly reason: FilesSandboxSkip }>;
  /** More files were readable than one sandbox holds; the rest were left out unnamed. */
  readonly truncated: boolean;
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
      readonly orgId: AvalonOrgId;
      /** The turn: its agent and everyone behind it (`filesForTurn`). */
      readonly actor: Extract<FilesActor, { readonly _tag: "agent" }>;
      /** The scope of the chat the turn answers, whose readers all see the reply; `null` if none. */
      readonly chatScopeId: AvalonScopeId | null;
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
>()("t3/avalon/storage/FilesSandbox") {}

const { O_NOFOLLOW, O_RDONLY } = NodeFS.constants;

const errnoCode = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;

/** A stored file's bytes, or why it can't stand in for the file. Never follows a link. */
const readCopy = async (
  path: string,
  entry: SandboxEntry,
): Promise<Uint8Array | "no_copy" | "hash_mismatch" | "over_limit"> => {
  let handle: NodeFS.promises.FileHandle;
  try {
    handle = await NodeFS.promises.open(path, O_RDONLY | O_NOFOLLOW);
  } catch (cause) {
    const code = errnoCode(cause);
    if (code === "ENOENT") return "no_copy";
    // macOS/BSD may report EMLINK instead of ELOOP for a link.
    if (code === "ELOOP" || code === "EMLINK") return "hash_mismatch";
    throw cause;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return "hash_mismatch";
    if (entry.bytes !== null && stat.size !== entry.bytes) return "hash_mismatch";
    if (stat.size > SANDBOX_MAX_BYTES) return "over_limit";
    return await handle.readFile();
  } finally {
    await handle.close().catch(() => undefined);
  }
};

/** Needs `AvalonScopes`, `BlobStore` and `SandboxMaterializer` over the same store. */
export const layer = (attachmentsDir: string) =>
  Layer.effect(
    FilesSandbox,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const scopes = yield* AvalonScopes;
      const blobs = yield* BlobStore.BlobStore;
      const materializer = yield* SandboxMaterializer.SandboxMaterializer;

      /**
       * The file's bytes in the store, taken in from Docs or a legacy copy if they aren't yet, and
       * the row that keeps them. Runs under the caller's `withBlobRefGuard`, so a collection can't fall
       * between finding the blob and naming it.
       */
      const ingest = Effect.fn("FilesSandbox.ingest")(function* (
        orgId: AvalonOrgId,
        entry: SandboxEntry,
      ) {
        if (!(yield* blobs.has(entry.sha256))) {
          const source = entry.source;
          if (source === null) return "no_copy" as const;
          const bytes =
            "data" in source
              ? source.data
              : yield* Effect.tryPromise({
                  try: () => readCopy(source.path, entry),
                  catch: (cause) => new FilesSandboxIngestError({ fileId: entry.fileId, cause }),
                });
          if (typeof bytes === "string") return bytes;
          // Checked before the store sees them, so a changed copy never leaves a blob behind.
          const digest = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
          if (digest !== entry.sha256) return "hash_mismatch" as const;
          yield* blobs.put(bytes);
        }
        const stat = yield* blobs.stat(entry.sha256);
        yield* recordBlobRef({
          orgId,
          kind: "file",
          key: entry.fileId,
          sha256: entry.sha256,
          bytes: stat.bytes,
          scopeId: entry.scopeId,
        });
        return undefined;
      });

      const run = Effect.fn("FilesSandbox.materializeForTurn")(function* (
        input: Parameters<FilesSandbox["Service"]["materializeForTurn"]>[0],
      ) {
        const empty = { targetDir: input.targetDir, files: [], skipped: [], truncated: false };
        // Everyone who reads the chat sees what the turn writes there, so Files' rule must pass for
        // them too, not just the people behind the turn. A chat with no readers gets nothing.
        let people = input.actor.people;
        if (people.length === 0) {
          const result = yield* materializer.materialize({
            targetDir: input.targetDir,
            entries: [],
          });
          return { ...empty, targetDir: result.targetDir };
        }
        if (input.chatScopeId !== null) {
          const readers = yield* scopes.scopeReaders(input.orgId, input.chatScopeId);
          if (readers.size === 0) {
            const result = yield* materializer.materialize({
              targetDir: input.targetDir,
              entries: [],
            });
            return { ...empty, targetDir: result.targetDir };
          }
          people = [...new Set([...people, ...readers])];
        }
        const admitted = yield* scopes.effectiveTurnScopes(input.orgId, {
          people,
          chatScopeId: input.chatScopeId ?? undefined,
        });
        const found = yield* sandboxEntries(
          input.orgId,
          { ...input.actor, people },
          admitted,
          attachmentsDir,
        );
        const skipped: Array<{ fileId: string; reason: FilesSandboxSkip }> = [...found.skipped];
        const ingested: Array<SandboxEntry> = [];
        for (const entry of found.entries) {
          const problem = yield* ingest(input.orgId, entry);
          if (problem === undefined) ingested.push(entry);
          else skipped.push({ fileId: entry.fileId, reason: problem });
        }
        // Two names Files tells apart can fold to one on disk (`Straße.txt`, `STRASSE.txt`): the
        // first keeps it, the rest are left out rather than failing the turn.
        const { kept, colliding } = SandboxMaterializer.withoutCollisions(ingested);
        for (const entry of colliding)
          skipped.push({ fileId: entry.fileId, reason: "path_collision" });
        const result = yield* materializer.materialize({
          targetDir: input.targetDir,
          entries: kept.map(({ virtualPath, sha256 }) => ({ virtualPath, sha256 })),
        });
        return {
          targetDir: result.targetDir,
          files: kept.map(({ fileId, virtualPath, sha256 }) => ({ fileId, virtualPath, sha256 })),
          skipped,
          truncated: found.truncated,
        };
      });
      const materializeForTurn: FilesSandbox["Service"]["materializeForTurn"] = (input) =>
        withBlobRefGuard(run(input)).pipe(Effect.provideService(SqlClient.SqlClient, sql));

      return FilesSandbox.of({ materializeForTurn, cleanup: materializer.cleanup });
    }),
  );
