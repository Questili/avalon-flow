import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import { KinAttachmentStore } from "../chat/KinAttachmentStore.ts";
import { build, diskSettled, type FilesRoots } from "./core.ts";
import { KinDocMirror } from "./docMirror.ts";
import { withUpkeep } from "./upkeep.ts";

export { ASK_OWNER, diskMessage, OUTSIDE_FILES, OWNERS_ALWAYS } from "./core.ts";
export type { FilesActor } from "./visibility.ts";

/** Lists, opens and changes the company's files, deciding every item from stored rows. */
export class KinFiles extends Context.Service<KinFiles, ReturnType<typeof withUpkeep>>()(
  "t3/kin/files/KinFiles",
) {}

export const make = Effect.fn("KinFiles.make")(function* (roots: FilesRoots) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* Effect.serviceOption(KinAttachmentStore);
  const lock = yield* Semaphore.make(1);
  const started = {
    wall: yield* Clock.currentTimeMillis,
    monotonic: yield* Clock.monotonicTimeNanos,
  };
  return withUpkeep(build(roots, sql, store, lock, started));
});

/** How long a doc's write waits for its file to follow, before it lets the rest finish later. */
const MIRROR_WAIT = Duration.seconds(5);

/** The service, and the Docs mirror it gives every doc write on this host. */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const files = yield* make({ stateDir: config.stateDir, attachmentsDir: config.attachmentsDir });
    const sql = yield* SqlClient.SqlClient;
    // Stopped steps still finish on disk: wait for them before the folders can go.
    yield* Effect.addFinalizer(() => diskSettled);
    const scope = yield* Effect.scope;
    // After the doc's write commits, inside this layer's life. The write waits for its file a
    // moment, so whoever made it opens it at once; past that the file follows in the background.
    const mirror = {
      written: Effect.fn("KinDocMirror.written")((orgId: KinOrgId, recordId: string) =>
        sql.afterCommit(
          files.syncDoc(orgId, recordId, undefined, true).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Kin couldn't mirror a doc into Files.", cause),
            ),
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.forkIn(scope),
            Effect.flatMap((fiber) => Fiber.await(fiber).pipe(Effect.timeoutOption(MIRROR_WAIT))),
            Effect.asVoid,
          ),
        ),
      ),
    };
    return Context.make(KinFiles, files).pipe(Context.add(KinDocMirror, mirror));
  }),
);
