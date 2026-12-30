import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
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
import { adoptFiles } from "../spaceEngine/files/adopt.ts";
import { BlobStore, hostBlobsDir } from "../storage/BlobStore.ts";
import { build } from "./core.ts";
import { AvalonDocFiling, filedByCaller } from "./docFiling.ts";
import { makeDocumentReader } from "./readContents.ts";
import { withUpkeep } from "./upkeep.ts";
import type { FilesActor } from "./visibility.ts";

export { ASK_OWNER, OWNERS_ALWAYS } from "./core.ts";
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

const notInFiles = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that file.",
});

/** How long a write waits for its file to follow, before it lets the rest finish later. */
const FILING_WAIT = Duration.seconds(5);

/** The service, and the filing it gives every doc write on this host. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const files = yield* make({ stateDir: config.stateDir, attachmentsDir: config.attachmentsDir });
    const sql = yield* SqlClient.SqlClient;
    const scope = yield* Effect.scope;
    // After the write commits: the write waits for its row in Files, so whoever reads it next
    // reads it where it now is; past the wait the filing finishes in the background.
    const following = <E>(filed: Effect.Effect<unknown, E, SqlClient.SqlClient>, what: string) =>
      sql.afterCommit(
        filed.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning(`Avalon couldn't file ${what} in Files.`, cause),
          ),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.forkIn(scope),
          Effect.flatMap((fiber) => Fiber.await(fiber).pipe(Effect.timeoutOption(FILING_WAIT))),
          Effect.asVoid,
        ),
      );
    const filing = {
      attached: Effect.fn("AvalonDocFiling.attached")((orgId: AvalonOrgId) =>
        following(adoptFiles(files.own, orgId), "a record's file"),
      ),
      written: Effect.fn("AvalonDocFiling.written")((orgId: AvalonOrgId, recordId: string) =>
        following(files.syncDoc(orgId, recordId, undefined, true), "a doc"),
      ),
      ownOwnersLabel: Effect.fn("AvalonDocFiling.ownOwnersLabel")(
        (orgId: AvalonOrgId, recordId: string) =>
          files.docHasOwnOwnersLabel(orgId, recordId).pipe(
            Effect.catchCause(() => Effect.succeed(false)),
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
      ),
      open: Effect.fn("AvalonDocFiling.open")(function* <E, R>(
        orgId: AvalonOrgId,
        actor: FilesActor,
        recordId: string,
        change: (personId: AvalonPersonId) => Effect.Effect<unknown, E, R>,
        plan: string | undefined,
        how: { readonly by: "files" | "doc"; readonly ask: "open" | "team" | "label" },
      ) {
        // The doc's change stands if this fails: the sweep files it later.
        const follow = files.syncDoc(orgId, recordId, undefined, true).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't file an opened doc in Files.", cause),
          ),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const file = files.own.rowsBy(sql`f.org_id = ${orgId} AND f.record_id = ${recordId}`);
        // A doc just written may not be in Files yet.
        const [row] = yield* Effect.filterOrElse(
          file,
          (rows) => rows.length > 0,
          () => Effect.andThen(follow, file),
        );
        if (row === undefined) return yield* notInFiles;
        const opened = yield* files.openOwnersDoc(
          orgId,
          actor,
          row.fileId,
          (personId) => filedByCaller(change(personId)),
          plan,
          how,
        );
        if (opened._tag === "changed") yield* follow;
        return opened;
      }),
    };
    return Context.make(AvalonFiles, files).pipe(Context.add(AvalonDocFiling, filing));
  }),
);
