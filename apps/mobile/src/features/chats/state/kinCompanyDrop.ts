import {
  kinSessionEndProblems,
  kinSessionEnds,
  kinSessionStoreAdapters,
  type KinSessionAdapter,
  type SessionEndReason,
} from "@t3tools/client-runtime/kin/kinSessionEnd";
import type { EnvironmentId } from "@t3tools/contracts";

// Lazy imports throughout: these reach the connection runtime, which imports this file's callers.
const outbox = () => import("./kinOutboxDelivery").then((kin) => kin.kinOutbox);
const waiting = () => import("./kinWaiting").then((kin) => kin.kinWaiting);

/**
 * What any end but a lapse takes. None of it is kept per person, so an identity switch takes it
 * too: the next person never sees the last one's drafts, files or alerts.
 */
const onDeparture = (
  name: string,
  run: (environmentId: EnvironmentId) => Promise<void>,
): KinSessionAdapter => ({
  name,
  evict: ({ orgId, reason }) => (reason === "session_lapsed" ? undefined : run(orgId)),
});

/**
 * Everything this phone holds of a company whose session ended, so the next person inherits none
 * of it. The cache, which notices a different person joining, goes only once the outbox is gone;
 * if the outbox can't be written, it stays and the drop runs again on next launch.
 */
export const KIN_PHONE_SESSION_ADAPTERS: ReadonlyArray<KinSessionAdapter> = [
  ...kinSessionStoreAdapters({
    outbox: {
      clearEnvironment: (environmentId) => outbox().then((o) => o.clearEnvironment(environmentId)),
      syncIdentity: (environmentId, identity, changed) =>
        outbox().then((o) => o.syncIdentity(environmentId, identity, changed)),
    },
    waiting: {
      clearEnvironment: (environmentId) => waiting().then((w) => w.clearEnvironment(environmentId)),
      keepPerson: (environmentId, personId) =>
        waiting().then((w) => w.keepPerson(environmentId, personId)),
    },
    afterOutbox: (environmentId) =>
      import("./kinClient").then((kin) => kin.forgetKinCache(environmentId)),
  }),
  // Kin's drafts and their attachment files, as when the host is removed from the phone.
  onDeparture("drafts", (environmentId) =>
    import("../../../state/use-composer-drafts").then((drafts) =>
      drafts.clearComposerDraftsEnvironment(environmentId),
    ),
  ),
  // Opened and exported files and the picture cache are not kept per company: all of it goes.
  onDeparture("files", async () => {
    const { Directory, Paths } = await import("expo-file-system");
    for (const folder of ["kin-files", "kin-exports"]) {
      const directory = new Directory(Paths.cache, folder);
      if (directory.exists) directory.delete();
    }
    const { Image } = await import("expo-image");
    await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
  }),
  onDeparture("notifications", (environmentId) =>
    import("../notifications/kinNotificationSync").then((sync) =>
      sync.forgetKinNotifications(environmentId),
    ),
  ),
];

// Registered on first import, so an end that runs before the app's install still sweeps it all.
for (const adapter of KIN_PHONE_SESSION_ADAPTERS) kinSessionEnds.register(adapter);

/**
 * Ends each company's session on this phone side by side; one failing or stalled step holds none
 * of the others, for that company or any other (`SessionEvictor`). True when every outbox went.
 */
export async function kinEndSessions(
  environmentIds: ReadonlyArray<EnvironmentId>,
  reason: SessionEndReason,
  successor?: string | null,
): Promise<boolean> {
  const swept = await Promise.all(
    environmentIds.map(async (environmentId) => {
      const problems = kinSessionEndProblems(
        await kinSessionEnds.end(environmentId, reason, successor),
      );
      if (problems.length > 0) {
        console.warn(`[kin] couldn't drop ${problems.join(", ")} for an ended company`);
      }
      return !problems.includes("outbox");
    }),
  );
  return swept.every(Boolean);
}
