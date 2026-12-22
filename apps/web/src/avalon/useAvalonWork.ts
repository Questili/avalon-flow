import { makeAvalonSinceLookedHooks } from "@t3tools/client-runtime/avalon/react/avalonSinceLookedHooks";
import { makeAvalonWorkHooks } from "@t3tools/client-runtime/avalon/react/avalonWorkHooks";

import { environmentCatalog } from "../connection/catalog";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonHostAt } from "./useAvalonHost";

export type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
export {
  avalonSchedule,
  type AvalonWorkChangesHandle,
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
  useAvalonWorkChanges,
  useAvalonTaskPinToggle,
  useAvalonMilestoneSetting,
  useAvalonMilestoneLinks,
  useAvalonWorkZone,
} = makeAvalonWorkHooks(avalonHookApp, {
  useAvalonHostAt,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
});

export const {
  useAvalonRecordLooked,
  useAvalonPinnedEntryLook,
  useAvalonPinnedDocLook,
  useAvalonPinnedProjectLook,
} = makeAvalonSinceLookedHooks(avalonHookApp);
