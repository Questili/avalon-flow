import { makeKinPeopleHooks } from "@t3tools/client-runtime/kin/react/kinPeopleHooks";
import { makeKinSinceLookedHooks } from "@t3tools/client-runtime/kin/react/kinSinceLookedHooks";
import { makeKinWorkHooks } from "@t3tools/client-runtime/kin/react/kinWorkHooks";

import { environmentCatalog } from "../../../connection/catalog";
import { kinHookApp } from "./kinHookApp";
import { useKinHostAt } from "./useKinHost";

export type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
export { kinSchedule } from "@t3tools/client-runtime/kin/react/kinPeopleHooks";

/** Only the attention list still asks for it, on a host that does not stream what is open. */
export const { kinWorkLiveAtom } = makeKinWorkHooks(kinHookApp, {
  useKinHostAt,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  keepAnswers: true,
});

export const {
  useKinProfileResult,
  useKinReinvited,
  useKinWorkDirectory,
  useKinPagedList,
  useKinWorkZone,
} = makeKinPeopleHooks(kinHookApp, { useKinHostAt });

export const { useKinRecordLooked, useKinPinnedDocLook } = makeKinSinceLookedHooks(kinHookApp);
