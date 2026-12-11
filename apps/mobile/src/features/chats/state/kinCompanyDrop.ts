import type { EnvironmentId } from "@t3tools/contracts";

/**
 * The unsent messages, then the cache. The cache remembers who was signed in, which is what makes
 * a different person's later join drop what is left in the outbox; so it goes only once the outbox
 * is gone. If the outbox can't be written, the cache stays and the drop runs again on next launch.
 */
export async function kinDropOutboxThenCache(
  environmentId: EnvironmentId,
  clear: {
    readonly outbox: (environmentId: EnvironmentId) => Promise<void>;
    readonly cache: (environmentId: EnvironmentId) => Promise<void>;
  },
): Promise<void> {
  await clear.outbox(environmentId);
  await clear.cache(environmentId);
}

/** One thing this phone holds of a company, and how it goes. */
export interface KinDropStep {
  readonly name: string;
  readonly run: (environmentId: EnvironmentId) => Promise<void>;
}

/**
 * Everything this phone holds of a company whose access ended: the next person to
 * join on this phone, who may be someone else, inherits none of it. Each step settles on its own,
 * so one failure never leaves the rest behind. Lazy imports: these reach the connection runtime.
 */
export const KIN_DROP_STEPS: ReadonlyArray<KinDropStep> = [
  {
    // A later join by someone else must never send or show what was queued here.
    name: "outbox then cache",
    run: (environmentId) =>
      import("./kinOutboxRemoval").then((kin) =>
        kinDropOutboxThenCache(environmentId, {
          outbox: kin.clearKinOutboxEnvironment,
          cache: kin.clearKinCacheEnvironment,
        }),
      ),
  },
  {
    name: "waiting",
    run: (environmentId) =>
      import("./kinOutboxRemoval").then((kin) => kin.clearKinWaitingEnvironment(environmentId)),
  },
  {
    // Kin's drafts and their attachment files, as when the host is removed from the phone.
    name: "drafts",
    run: (environmentId) =>
      import("../../../state/use-composer-drafts").then((drafts) =>
        drafts.clearComposerDraftsEnvironment(environmentId),
      ),
  },
  {
    // Opened and exported files and the picture cache are not kept per company: all of it goes.
    name: "files",
    run: async () => {
      const { Directory, Paths } = await import("expo-file-system");
      for (const folder of ["kin-files", "kin-exports"]) {
        const directory = new Directory(Paths.cache, folder);
        if (directory.exists) directory.delete();
      }
      const { Image } = await import("expo-image");
      await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
    },
  },
  {
    name: "notifications",
    run: (environmentId) =>
      import("../notifications/kinNotificationSync").then((sync) =>
        sync.forgetKinNotifications(environmentId),
      ),
  },
];

/**
 * Drops every ended company side by side, each step awaited on its own, so a step that fails or
 * stalls holds none of the others, for that company or any other. Each company's cache clear is
 * its own action, so two never interrupt each other.
 */
export async function kinDropCompanies(
  environmentIds: ReadonlyArray<EnvironmentId>,
  steps: ReadonlyArray<KinDropStep> = KIN_DROP_STEPS,
): Promise<void> {
  await Promise.all(
    environmentIds.flatMap((environmentId) =>
      steps.map((step) =>
        step.run(environmentId).catch((cause: unknown) => {
          console.warn(`[kin] couldn't drop ${step.name} for an ended company`, cause);
        }),
      ),
    ),
  );
}
