import { makeKinEngineMany } from "@t3tools/client-runtime/kin/engine/many";

import { kinHookApp } from "../kinHookApp";

export const { manyCalls, stepNow, useMayChangeMany } = makeKinEngineMany(kinHookApp);
