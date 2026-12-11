import { useAtomValue } from "@effect/atom-react";
import { makeKinSinceLookedHooks } from "@t3tools/client-runtime/kin/react/kinSinceLookedHooks";
import { makeKinWorkHooks } from "@t3tools/client-runtime/kin/react/kinWorkHooks";

import type { KinRecordKey } from "@t3tools/contracts";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";
import { environmentCatalog } from "../connection/catalog";
import { kinHookApp } from "./kinHookApp";
import { useKinHostAt } from "./useKinHost";

export type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
export {
  kinSchedule,
  type KinWorkChangesHandle,
  type KinWorkChoices,
  type KinWorkDirectory,
} from "@t3tools/client-runtime/kin/react/kinWorkHooks";

export const {
  kinWorkLiveAtom,
  useKinWork,
  useKinOpenCounts,
  useKinProfileResult,
  useKinReinvited,
  useKinWorkDirectory,
  useKinWorkItemWatch,
  useKinWorkPlace,
  useKinPagedList,
  useKinClientsList,
  useKinProjectsList,
  useKinWorkHistory,
  useKinClientAccountsForTax,
  useKinClientPage,
  useKinProjectPage,
  useKinProjectTasks,
  kinWorkChoicesAtom,
  useKinWorkChoices,
  useKinPickerSearch,
  useKinWorkForm,
  useKinWorkChanges,
  useKinTaskPinToggle,
  useKinWorkZone,
} = makeKinWorkHooks(kinHookApp, {
  useKinHostAt,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
});

export const {
  useKinRecordLooked,
  useKinPinnedEntryLook,
  useKinPinnedDocLook,
  useKinPinnedProjectLook,
} = makeKinSinceLookedHooks(kinHookApp);

const NO_ITEM: ReturnType<typeof kinClient.workItem> = Atom.make(AsyncResult.initial());

/** Whether the record open by key is a task or a list entry, once its read has answered. */
export function useKinOpenedKind(target: KinScreenTarget, key: KinRecordKey | null) {
  const { environmentId, orgId } = target;
  const result = useAtomValue(
    key === null ? NO_ITEM : kinClient.workItem({ environmentId, input: { orgId, key } }),
  );
  const item = Option.getOrNull(AsyncResult.value(result));
  return item === null ? "unknown" : item.list === undefined ? "task" : "entry";
}
