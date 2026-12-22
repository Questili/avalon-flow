import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { M } from "gt-i18n";

import { avalonAccessAtom } from "../avalonAccess.ts";
import { avalonLimitsOffLines } from "../avalonLimitsOff.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

export function makeAvalonLimitsOffHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  /** What a limit's row says instead of its control while the host switches limits off. */
  function useAvalonLimitsOffLines(
    environmentId: EnvironmentId,
    resolve: M,
  ): ReadonlyArray<string> {
    const viewer = useAtomValue(avalonAccessAtom(app.runtime, environmentId));
    return avalonLimitsOffLines(viewer, resolve);
  }
  return { useAvalonLimitsOffLines };
}
