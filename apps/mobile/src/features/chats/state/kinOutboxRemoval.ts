import type { EnvironmentId } from "@t3tools/contracts";

/**
 * Drops a removed environment's unsent Kin messages, then its device cache, which notices the next
 * person: if the outbox can't be written, the cache stays so the drop runs again. Lazy because the
 * outbox reaches the connection runtime, which imports `connection/platform.ts`, the caller.
 */
export const clearKinOutboxEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  import("./kinOutboxDelivery")
    .then((kin) => kin.clearKinOutboxEnvironment(environmentId))
    .then(() => import("./kinClient"))
    .then((kin) => kin.forgetKinCache(environmentId));

const switching = new Map<
  EnvironmentId,
  { readonly identity: string | null; readonly done: Promise<boolean> }
>();

/**
 * The host said who this session is. A change of person ends the previous one's session on this
 * phone (`kinEndSessions`); otherwise only what is not theirs goes. True once the previous
 * person's outbox is gone. Lazy for the same reason.
 */
export const syncKinOutboxIdentity = (
  environmentId: EnvironmentId,
  identity: string | null,
  changed: boolean,
): Promise<boolean> => {
  if (!changed) {
    return import("./kinOutboxDelivery")
      .then((kin) => kin.syncKinOutboxIdentity(environmentId, identity, false))
      .then(() => true);
  }
  // Every orgs read lands here; one switch's sweep is enough, or each would end the new session.
  const held = switching.get(environmentId);
  if (held?.identity === identity) return held.done;
  const done: Promise<boolean> = import("./kinCompanyDrop")
    .then((kin) => kin.kinEndSessions([environmentId], "sign_out", identity))
    .finally(() => {
      if (switching.get(environmentId)?.done === done) switching.delete(environmentId);
    });
  switching.set(environmentId, { identity, done });
  return done;
};

/**
 * Drops a removed environment's messages waiting for a reply and its notification answers not
 * sent yet; lazy for the same reason.
 */
export const clearKinWaitingEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  Promise.all([
    import("./kinWaiting").then((kin) => kin.kinWaiting.clearEnvironment(environmentId)),
    import("../notifications/kinAnswers").then((kin) =>
      kin.kinAnswers.clearEnvironment(environmentId),
    ),
  ]).then(() => undefined);
