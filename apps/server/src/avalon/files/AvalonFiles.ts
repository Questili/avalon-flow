import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { BlobStore, hostBlobsDir } from "../storage/BlobStore.ts";
import { build } from "./core.ts";
import { AvalonDocFiling } from "./docFiling.ts";
import { makeDocumentReader } from "./readContents.ts";
import { withUpkeep } from "./upkeep.ts";

export { ASK_OWNER, OUTSIDE_FILES, OWNERS_ALWAYS } from "./core.ts";
export type { FilesActor } from "./visibility.ts";

/** Lists, opens and changes the company's files, deciding every item from stored rows. */
export class AvalonFiles extends Context.Service<AvalonFiles, ReturnType<typeof withUpkeep>>()(
  "t3/avalon/files/AvalonFiles",
) {}

/** Files over the host's blob store at `hostBlobsDir(stateDir)`, which the caller provides. */
export const make = Effect.fn("AvalonFiles.make")(function* (roots: {
  readonly stateDir: string;
  readonly attachmentsDir: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const blobs = yield* BlobStore;
  const lock = yield* Semaphore.make(1);
  const started = {
    wall: yield* Clock.currentTimeMillis,
    monotonic: yield* Clock.monotonicTimeNanos,
  };
  return withUpkeep(
    build(
      { attachmentsDir: roots.attachmentsDir, blobsDir: hostBlobsDir(roots.stateDir) },
      sql,
      store,
      blobs,
      lock,
      started,
      yield* makeDocumentReader,
    ),
  );
});

/** How long a doc's write waits for its file to follow, before it lets the rest finish later. */
const FILING_WAIT = Duration.seconds(5);

/** The service, and the filing it gives every doc write on this host. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const files = yield* make({ stateDir: config.stateDir, attachmentsDir: config.attachmentsDir });
    const sql = yield* SqlClient.SqlClient;
    const scope = yield* Effect.scope;
    // After the doc's write commits: the write waits for its row in Files, so whoever reads the
    // doc next reads it where it now is; past the wait the filing finishes in the background.
    const filing = {
      written: Effect.fn("AvalonDocFiling.written")((orgId: AvalonOrgId, recordId: string) =>
        sql.afterCommit(
          files.syncDoc(orgId, recordId, undefined, true).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't file a doc in Files.", cause),
            ),
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.forkIn(scope),
            Effect.flatMap((fiber) => Fiber.await(fiber).pipe(Effect.timeoutOption(FILING_WAIT))),
            Effect.asVoid,
          ),
        ),
      ),
      ownOwnersLabel: Effect.fn("AvalonDocFiling.ownOwnersLabel")(
        (orgId: AvalonOrgId, recordId: string) =>
          files.docHasOwnOwnersLabel(orgId, recordId).pipe(
            Effect.catchCause(() => Effect.succeed(false)),
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
      ),
      clearOwnersLabel: Effect.fn("AvalonDocFiling.clearOwnersLabel")(
        (orgId: AvalonOrgId, personId: AvalonPersonId, recordId: string) =>
          files.clearDocOwnersLabel(orgId, personId, recordId).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't clear a doc's owners-only label in Files.", cause),
            ),
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
      ),
    };
    return Context.make(AvalonFiles, files).pipe(Context.add(AvalonDocFiling, filing));
  }),
);
