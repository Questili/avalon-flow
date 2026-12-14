import { makeKinSpaceHooks } from "@t3tools/client-runtime/kin/react/kinSpaceHooks";

import { kinHookApp } from "./kinHookApp";

export const {
  useKinSpaceDirectory,
  useKinSpaces,
  useKinProspectsShown,
  useKinProspectsHome,
  useKinSpace,
  useKinWorkProcesses,
  useKinSpaceSend,
} = makeKinSpaceHooks(kinHookApp);
