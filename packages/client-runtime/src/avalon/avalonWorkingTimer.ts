import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { formatWholeSecondsDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { mSource, type M } from "gt-i18n";

import { toServerClock } from "../clock.ts";

/** How long work started at `startIso` has run, by the host's clock: "45s", "1m 5s". */
export function formatWorkingTimer(
  startIso: string,
  environmentId: EnvironmentId,
  clientNowMs: number,
  resolve: M = mSource,
): string {
  return formatWholeSecondsDuration(
    toServerClock(environmentId, clientNowMs) - Date.parse(startIso),
    resolve,
  );
}
