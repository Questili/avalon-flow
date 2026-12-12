import { makeKinSpaceHooks } from "@t3tools/client-runtime/kin/react/kinSpaceHooks";

import { kinHookApp } from "./kinHookApp";

export const { useKinProspectsShown, useKinSpaces, useKinSpace, useKinSpaceSend } =
  makeKinSpaceHooks(kinHookApp);
