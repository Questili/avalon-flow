import type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { makeAvalonSinceLookedHooks } from "@t3tools/client-runtime/avalon/react/avalonSinceLookedHooks";
import { makeAvalonWorkHooks } from "@t3tools/client-runtime/avalon/react/avalonWorkHooks";
import { AsyncResult } from "effect/reactivity";

import { environmentCatalog } from "../../../connection/catalog";
import { appAtomRegistry } from "../../../state/atom-registry";
import { retryAvalonWorkLive } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonHostAt } from "./useAvalonHost";

export type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
export {
  avalonSchedule,
  type AvalonWorkChoices,
  type AvalonWorkDirectory,
} from "@t3tools/client-runtime/avalon/react/avalonWorkHooks";

export const {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonOpenCounts,
  useAvalonProfileResult,
  useAvalonReinvited,
  useAvalonWorkDirectory,
  useAvalonWorkItemWatch,
  useAvalonWorkPlace,
  useAvalonPagedList,
  useAvalonClientsList,
  useAvalonProjectsList,
  useAvalonWorkHistory,
  useAvalonClientAccountsForTax,
  useAvalonClientPage,
  useAvalonProjectPage,
  useAvalonProjectTasks,
  avalonWorkChoicesAtom,
  useAvalonWorkChoices,
  useAvalonPickerSearch,
  useAvalonWorkForm,
  useAvalonWorkZone,
  avalonWorkAnswersOf,
  useAvalonWorkAnswer,
  useAvalonWorkChanges,
  useAvalonTaskPinToggle,
  useAvalonMilestoneSetting,
  useAvalonMilestoneLinks,
} = makeAvalonWorkHooks(avalonHookApp, {
  useAvalonHostAt,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  keepAnswers: true,
});

export const {
  useAvalonRecordLooked,
  useAvalonPinnedEntryLook,
  useAvalonPinnedDocLook,
  useAvalonPinnedProjectLook,
} = makeAvalonSinceLookedHooks(avalonHookApp);

/**
 * Reads Work's counts again inside the running stream, keeping what is on screen. A stream that
 * already ended with an error has nothing to retry in, so it starts over.
 */
export const refreshAvalonWorkLive = (target: AvalonWorkTarget) => {
  const live = avalonWorkLiveAtom(target);
  if (AsyncResult.isFailure(appAtomRegistry.get(live))) appAtomRegistry.refresh(live);
  else retryAvalonWorkLive(target.environmentId, target.orgId);
};
