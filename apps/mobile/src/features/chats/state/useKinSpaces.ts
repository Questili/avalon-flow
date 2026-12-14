import { makeKinSpaceHooks } from "@t3tools/client-runtime/kin/react/kinSpaceHooks";

import { kinHookApp } from "./kinHookApp";

export const {
  useKinProspectsHome,
  useKinProspectsShown,
  useKinSpaceDirectory,
  useKinSpaces,
  useKinSpace,
  useKinWorkProcesses,
  useKinSpaceSend,
} = makeKinSpaceHooks(kinHookApp);
