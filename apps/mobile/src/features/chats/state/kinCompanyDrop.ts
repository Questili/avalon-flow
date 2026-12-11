import type { EnvironmentId } from "@t3tools/contracts";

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
    name: "outbox",
    run: (environmentId) =>
      import("./kinOutboxRemoval").then((kin) => kin.clearKinOutboxEnvironment(environmentId)),
  },
  {
    name: "waiting",
    run: (environmentId) =>
      import("./kinOutboxRemoval").then((kin) => kin.clearKinWaitingEnvironment(environmentId)),
  },
  {
    name: "cache",
    run: (environmentId) =>
      import("./kinOutboxRemoval").then((kin) => kin.clearKinCacheEnvironment(environmentId)),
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
 * Drops each company in turn, so two ending together are both cleared. A company's steps touch
 * separate stores and run together, each awaited, so one that stalls holds none of the others.
 */
export async function kinDropCompanies(
  environmentIds: ReadonlyArray<EnvironmentId>,
  steps: ReadonlyArray<KinDropStep> = KIN_DROP_STEPS,
): Promise<void> {
  for (const environmentId of environmentIds) {
    await Promise.all(
      steps.map((step) =>
        step.run(environmentId).catch((cause: unknown) => {
          console.warn(`[kin] couldn't drop ${step.name} for an ended company`, cause);
        }),
      ),
    );
  }
}
