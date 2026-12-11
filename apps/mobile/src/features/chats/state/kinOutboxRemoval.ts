import type { EnvironmentId } from "@t3tools/contracts";

/**
 * Drops a removed environment's unsent Kin messages. Lazy because the outbox reaches the
 * connection runtime, which imports `connection/platform.ts`, the caller.
 */
export const clearKinOutboxEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  import("./kinOutboxDelivery").then((kin) => kin.clearKinOutboxEnvironment(environmentId));

/**
 * The host said who this session is. A change of person ends the previous one's session on this
 * phone (`kinEndSessions`); otherwise only what is not theirs goes. Lazy for the same reason.
 */
export const syncKinOutboxIdentity = (
  environmentId: EnvironmentId,
  identity: string | null,
  changed: boolean,
): Promise<void> =>
  changed
    ? import("./kinCompanyDrop").then((kin) =>
        kin.kinEndSessions([environmentId], "sign_out", identity),
      )
    : import("./kinOutboxDelivery").then((kin) =>
        kin.syncKinOutboxIdentity(environmentId, identity, false),
      );

/** Drops a removed environment's messages waiting for a reply; lazy for the same reason. */
export const clearKinWaitingEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  import("./kinWaiting").then((kin) => kin.kinWaiting.clearEnvironment(environmentId));

/** Drops a removed environment's Kin device cache, from storage and from memory. */
export const clearKinCacheEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  import("./kinClient").then((kin) => kin.forgetKinCache(environmentId));
