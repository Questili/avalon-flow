import { useAtomValue } from "@effect/atom-react";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { AsyncResult, Atom } from "effect/reactivity";

import { avalonClient } from "./avalonClient";

const noListsRead = Atom.make(AsyncResult.initial<never, never>());

/** Whether a member without Money can reach any list at all. */
export function useAvalonListsReach(target: AvalonScreenTarget | null, hasMoney: boolean) {
  // Only a real company is read: a stand-in id fails the connection's own checks.
  const lists = useAtomValue(
    target === null || hasMoney
      ? noListsRead
      : avalonClient.workLists({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  return target !== null && (hasMoney || AsyncResult.isSuccess(lists));
}
