import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { KinAttachmentStore } from "../chat/KinAttachmentStore.ts";
import { BlobStore, hostBlobsDir } from "../storage/BlobStore.ts";
import { build } from "./core.ts";
import { withUpkeep } from "./upkeep.ts";

export { ASK_OWNER, OUTSIDE_FILES, OWNERS_ALWAYS } from "./core.ts";
export type { FilesActor } from "./visibility.ts";

/** Lists, opens and changes the company's files, deciding every item from stored rows. */
export class KinFiles extends Context.Service<KinFiles, ReturnType<typeof withUpkeep>>()(
  "t3/kin/files/KinFiles",
) {}

/** Files over the host's blob store at `hostBlobsDir(stateDir)`, which the caller provides. */
export const make = Effect.fn("KinFiles.make")(function* (roots: {
  readonly stateDir: string;
  readonly attachmentsDir: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Effect.serviceOption(KinAttachmentStore);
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
    ),
  );
});

export const layer = Layer.effect(
  KinFiles,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* make({ stateDir: config.stateDir, attachmentsDir: config.attachmentsDir });
  }),
);
