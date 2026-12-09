import { createOlderSettledShelfHooks } from "@t3tools/client-runtime/state/older-settled-shelf-hooks";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { olderSettledThreads, threadFamilies } from "./threads";

export const { useOlderSettledShelf, useOlderSettledShelfGrowth, readUnloadedThreadCount } =
  createOlderSettledShelfHooks({
    registry: appAtomRegistry,
    olderSettledThreads,
    threadFamilies,
  });
