import { useAtomValue } from "@effect/atom-react";
import type { KinRecordKey } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";
import type { KinWorkTarget } from "./useKinWork";

const NO_ITEM: ReturnType<typeof kinClient.workItem> = Atom.make(AsyncResult.initial());

/** Whether the record open by key is a task or a list entry, once its read has answered. */
export function useKinOpenedKind(target: KinWorkTarget, key: KinRecordKey | null) {
  const { environmentId, orgId } = target;
  const result = useAtomValue(
    key === null ? NO_ITEM : kinClient.workItem({ environmentId, input: { orgId, key } }),
  );
  const item = Option.getOrNull(AsyncResult.value(result));
  return item === null ? "unknown" : item.list === undefined ? "task" : "entry";
}
