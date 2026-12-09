import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { formatKinWhen, KIN_REPLAY_STATE_ROUTE, KinReplayState } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useLocale, Var } from "gt-react";
import { ArchiveIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { unknownReplayStateCopy } from "./replayNoticeCopy";

const decode = Schema.decodeUnknownOption(KinReplayState);

export function KinReplayFrame({ children }: { children: ReactNode }) {
  const sealedBuild = import.meta.env.VITE_KIN_SEALED === "1";
  const [replay, setReplay] = useState<KinReplayState | "unknown" | null>(
    sealedBuild ? "unknown" : null,
  );
  const locale = useLocale();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the local server's seal and cookie-bound identity.
  useEffect(() => {
    if (!isLocalLoopbackHost(window.location.hostname)) return;
    let request: AbortController | undefined;
    let cancelRetry: (() => void) | undefined;
    let knownSealed = sealedBuild;
    const refresh = async () => {
      request?.abort();
      cancelRetry?.();
      cancelRetry = undefined;
      const next = new AbortController();
      request = next;
      const state = await fetch(KIN_REPLAY_STATE_ROUTE, {
        signal: next.signal,
        credentials: "same-origin",
      })
        .then(async (response) =>
          response.ok ? Option.getOrNull(decode(await response.json())) : null,
        )
        .catch(() => null);
      if (next.signal.aborted) return;
      if (state !== null) knownSealed = true;
      setReplay(state ?? (knownSealed ? "unknown" : null));
      if (state === null && knownSealed)
        cancelRetry = scheduleKinBounded({ delayMs: 3000, maxRuns: 1 }, () => void refresh());
    };
    void refresh();
    // An ordinary local build has no replay endpoint: ask once, not on every focus.
    const again = () => {
      if (knownSealed) void refresh();
    };
    window.addEventListener("online", again);
    window.addEventListener("focus", again);
    return () => {
      window.removeEventListener("online", again);
      window.removeEventListener("focus", again);
      request?.abort();
      cancelRetry?.();
    };
  }, [sealedBuild]);
  if (replay === null) return children;

  const time =
    replay === "unknown"
      ? null
      : formatKinWhen(DateTime.toEpochMillis(replay.takenAt), "dateTimeYear", { locale });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <aside className="flex shrink-0 items-center justify-center gap-2 border-b border-border bg-muted px-3 py-1.5 text-center text-sm font-medium text-foreground [overflow-wrap:anywhere]">
        <ArchiveIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="text-balance">
          {replay === "unknown" ? (
            unknownReplayStateCopy(locale)
          ) : replay.person ? (
            <T>
              Sealed copy · as <Var>{replay.person.displayName}</Var> · data from <Var>{time}</Var>
            </T>
          ) : (
            <T>
              Sealed copy · data from <Var>{time}</Var>
            </T>
          )}
        </span>
      </aside>
      <div className="relative min-h-0 flex-1 overflow-hidden [contain:layout] [&_.h-dvh]:h-full [&_.h-dvh\!]:h-full!">
        {children}
      </div>
    </div>
  );
}
