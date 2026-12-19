import { makeKinSpaceHooks } from "@t3tools/client-runtime/kin/react/kinSpaceHooks";

import { kinHookApp } from "./kinHookApp";

export const {
  useKinProspectsHome,
  useKinProspectsShown,
  useKinSpaceOptions,
  useKinSpaceDirectory,
  useKinSpaces,
  useKinSpace,
  useKinSpaceSend,
} = makeKinSpaceHooks(kinHookApp);
