import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { M } from "gt-i18n";

import { kinAccessAtom } from "../kinAccess.ts";
import { kinLimitsOffLines } from "../kinLimitsOff.ts";
import type { KinHookApp } from "./kinHookApp.ts";

export function makeKinLimitsOffHooks<R, ER>(app: KinHookApp<R, ER>) {
  /** What a limit's row says instead of its control while the host switches limits off. */
  function useKinLimitsOffLines(environmentId: EnvironmentId, resolve: M): ReadonlyArray<string> {
    const viewer = useAtomValue(kinAccessAtom(app.runtime, environmentId));
    return kinLimitsOffLines(viewer, resolve);
  }
  return { useKinLimitsOffLines };
}
