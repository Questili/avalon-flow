import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { formatKinWhen, KIN_REPLAY_STATE_ROUTE, KinReplayState } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useLocale, Var } from "gt-react";
import { ArchiveIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

const decode = Schema.decodeUnknownOption(KinReplayState);

function KinReplayFrame({ children }: { children: ReactNode }) {
  const [replay, setReplay] = useState<KinReplayState | null>(null);
  const locale = useLocale();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the local server's seal and cookie-bound identity.
  useEffect(() => {
    if (!isLocalLoopbackHost(window.location.hostname)) return;
    const abort = new AbortController();
    void fetch(KIN_REPLAY_STATE_ROUTE, { signal: abort.signal, credentials: "same-origin" })
      .then(async (response) =>
        response.ok ? Option.getOrNull(decode(await response.json())) : null,
      )
      .then(setReplay)
      .catch(() => undefined);
    return () => abort.abort();
  }, []);
  if (replay === null) return children;

  const time = formatKinWhen(DateTime.toEpochMillis(replay.takenAt), "dateTimeYear", { locale });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <aside className="flex shrink-0 items-center justify-center gap-2 border-b border-border bg-muted px-3 py-1.5 text-center text-sm font-medium text-foreground [overflow-wrap:anywhere]">
        <ArchiveIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span>
          {replay.person ? (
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

const ReplayFramePresent = createContext(false);

export const withKinReplayFrame = <Props extends object>(Page: ComponentType<Props>) =>
  function ReplayPage(props: Props) {
    if (useContext(ReplayFramePresent)) return <Page {...props} />;
    return (
      <ReplayFramePresent value>
        <KinReplayFrame>
          <Page {...props} />
        </KinReplayFrame>
      </ReplayFramePresent>
    );
  };
