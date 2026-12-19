import { makeKinSpaceHooks } from "@t3tools/client-runtime/kin/react/kinSpaceHooks";

import { kinHookApp } from "./kinHookApp";

export const {
  useKinSpaceOptions,
  useKinSpaceDirectory,
  useKinSpaces,
  useKinProspectsShown,
  useKinProspectsHome,
  useKinSpace,
  useKinSpaceSend,
} = makeKinSpaceHooks(kinHookApp);
