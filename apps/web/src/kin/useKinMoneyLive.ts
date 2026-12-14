import { makeKinLiveHooks } from "@t3tools/client-runtime/kin/react/kinHookApp";

import { kinHookApp } from "./kinHookApp";

export const { useKinMoneyLive } = makeKinLiveHooks(kinHookApp);
