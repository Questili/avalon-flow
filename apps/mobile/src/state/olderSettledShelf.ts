import { useAtomValue } from "@effect/atom-react";
import { createOlderSettledShelfHooks } from "@t3tools/client-runtime/state/older-settled-shelf-hooks";
import type { OlderSettled } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "./atom-registry";
import { olderSettledThreads, threadFamilies } from "./threads";

const NO_OLDER_SETTLED: Atom.Atom<OlderSettled | null> = Atom.make(null);

export const { useOlderSettledShelf, useOlderSettledShelfGrowth, readUnloadedThreadCount } =
  createOlderSettledShelfHooks({
    registry: appAtomRegistry,
    olderSettledThreads,
    threadFamilies,
  });

/** A failed page was already counted when it was first asked for, so retrying it shows no more. */
export function showMoreOlderSettled(
  shelf: { readonly failed: boolean; readonly retry: () => void },
  showMore: () => void,
) {
  const { failed } = shelf;
  shelf.retry();
  if (!failed) showMore();
}

/** How many older settled threads one project has, loaded or not, kept current for render. */
export function useOlderSettledCount(
  project: { readonly environmentId: EnvironmentId; readonly id: ProjectId } | null,
): number {
  const older = useAtomValue(
    project === null
      ? NO_OLDER_SETTLED
      : olderSettledThreads.olderSettledAtom(project.environmentId),
  );
  return project === null ? 0 : (older?.counts.get(project.id) ?? 0);
}
