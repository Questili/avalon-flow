import { makeKinPeopleHooks } from "@t3tools/client-runtime/kin/react/kinPeopleHooks";
import { makeKinSinceLookedHooks } from "@t3tools/client-runtime/kin/react/kinSinceLookedHooks";

import { kinHookApp } from "./kinHookApp";
import { useKinHostAt } from "./useKinHost";

export type { KinScreenTarget as KinWorkTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
export {
  kinSchedule,
  type KinWorkDirectory,
} from "@t3tools/client-runtime/kin/react/kinPeopleHooks";

export const {
  useKinProfileResult,
  useKinReinvited,
  useKinWorkDirectory,
  useKinPagedList,
  useKinWorkZone,
} = makeKinPeopleHooks(kinHookApp, { useKinHostAt });

export const { useKinRecordLooked, useKinPinnedDocLook } = makeKinSinceLookedHooks(kinHookApp);
