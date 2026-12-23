import { makeKinOpenBadgeHooks } from "@t3tools/client-runtime/kin/react/kinOpenBadgeHooks";

import { kinHookApp } from "./kinHookApp";

export const { useKinOpen, useKinInboxShown } = makeKinOpenBadgeHooks(kinHookApp);
