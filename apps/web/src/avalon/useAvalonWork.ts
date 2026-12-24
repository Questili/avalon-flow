import { makeAvalonPeopleHooks } from "@t3tools/client-runtime/avalon/react/avalonPeopleHooks";
import { makeAvalonSinceLookedHooks } from "@t3tools/client-runtime/avalon/react/avalonSinceLookedHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonHostAt } from "./useAvalonHost";

export type { AvalonScreenTarget as AvalonWorkTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
export {
  avalonSchedule,
  type AvalonWorkDirectory,
} from "@t3tools/client-runtime/avalon/react/avalonPeopleHooks";

export const {
  useAvalonProfileResult,
  useAvalonReinvited,
  useAvalonWorkDirectory,
  useAvalonPagedList,
  useAvalonWorkZone,
} = makeAvalonPeopleHooks(avalonHookApp, { useAvalonHostAt });

export const { useAvalonRecordLooked, useAvalonPinnedDocLook } =
  makeAvalonSinceLookedHooks(avalonHookApp);
