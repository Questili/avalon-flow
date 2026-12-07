import type { KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * Docs tells this while writing a version or a new home. When Files is on, the transaction
 * completes its mirror after commit and before the writer returns. If the disk step fails,
 * Docs remains intact and the sweep retries. A no-op where Files isn't running.
 */
export class KinDocMirror extends Context.Reference<{
  readonly written: (orgId: KinOrgId, recordId: string) => Effect.Effect<void>;
}>("t3/kin/files/KinDocMirror", { defaultValue: () => ({ written: () => Effect.void }) }) {}
