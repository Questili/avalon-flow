import { useAtomValue } from "@effect/atom-react";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import type { KinListDefinition, KinListsResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient, kinReads } from "./kinClient";

const noListsAtom: Atom.Atom<AsyncResult.AsyncResult<KinListsResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noListsRead = Atom.make(AsyncResult.initial<never, never>());

/** Sidebar list definitions without pulling Money's screen hooks or list-entry helpers. */
export function useKinNavLists(
  target: KinScreenTarget,
  enabled: boolean,
): {
  readonly lists: ReadonlyArray<KinListDefinition>;
  readonly stateTag: "loading" | "ready" | "failed";
} {
  const read = kinReads.chosen(null, kinReads.lists(target, false), enabled);
  const result = useAtomValue(read.atom ?? noListsAtom);
  const lists = Option.getOrNull(AsyncResult.value(result))?.lists ?? [];
  const stateTag = AsyncResult.isSuccess(result)
    ? "ready"
    : AsyncResult.isFailure(result)
      ? "failed"
      : "loading";
  return { lists, stateTag };
}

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
