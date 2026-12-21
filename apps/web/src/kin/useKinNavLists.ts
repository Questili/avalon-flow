import { useAtomValue } from "@effect/atom-react";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";

const noListsRead = Atom.make(AsyncResult.initial<never, never>());

/** Whether a member without Money can reach any list at all. */
export function useKinListsReach(target: KinScreenTarget | null, hasMoney: boolean) {
  // Only a real company is read: a stand-in id fails the connection's own checks.
  const lists = useAtomValue(
    target === null || hasMoney
      ? noListsRead
      : kinClient.workLists({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
  );
  return target !== null && (hasMoney || AsyncResult.isSuccess(lists));
}
