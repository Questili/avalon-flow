import {
  AVALON_READ_COPY,
  AVALON_READ_SLOW_MS,
  AVALON_READ_WORDS_MS,
  avalonReadView,
  type AvalonReadPhase,
  type AvalonReadState,
  type AvalonReadWords,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAvalonDeviceOffline } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { useAvalonHostAt } from "./useAvalonHost";

/**
 * What a screen shows in place of a read it doesn't have (`avalonReadView`): placeholders, then words
 * once it takes a moment, Try again once it is slow or failed, a refusal with who can change it,
 * or offline. Once the read is in it shows `children`, in the same frame, so focus that Try again
 * left there stays on what replaced the failure.
 */
export function AvalonReadProblem(props: {
  readonly environmentId: EnvironmentId;
  readonly state: AvalonReadState;
  readonly words: AvalonReadWords;
  /** Reads it again: refresh the same atom or read the rows come from. */
  readonly onRetry: () => void;
  /** Shaped like what loads; task-like rows by default. */
  readonly placeholder?: React.ReactNode;
  readonly className?: string;
  /** What the read shows once it is in. */
  readonly children?: React.ReactNode;
}) {
  const m = useMessages();
  const offline = avalonHostLink(useAvalonHostAt(props.environmentId)) === "offline";
  const loading = props.state._tag === "loading" && !offline;
  const [phase, setPhase] = useState<AvalonReadPhase>("quiet");
  const [attempt, setAttempt] = useState(0);
  // A new load starts quiet again.
  const [wasLoading, setWasLoading] = useState(loading);
  if (wasLoading !== loading) {
    setWasLoading(loading);
    setPhase("quiet");
  }
  // Which load the clock is timing: each Try again starts it over; null while not loading.
  const timing = loading ? attempt : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the clock says a read has been slow; nothing else announces it
  useEffect(() => {
    if (timing === null) return;
    const words = scheduleAvalonBounded({ delayMs: AVALON_READ_WORDS_MS, maxRuns: 1 }, () =>
      setPhase((now) => (now === "quiet" ? "words" : now)),
    );
    const slow = scheduleAvalonBounded({ delayMs: AVALON_READ_SLOW_MS, maxRuns: 1 }, () =>
      setPhase("slow"),
    );
    return () => {
      words();
      slow();
    };
  }, [timing]);
  const frame = useRef<HTMLDivElement>(null);
  const deviceOffline = useAvalonDeviceOffline();
  const view = avalonReadView(
    props.state,
    { words: props.words, phase, offline, deviceOffline },
    m,
  );
  // With nothing to show the frame goes, unless Try again put focus in it: then it stays, empty,
  // so focus doesn't drop to the page.
  if (view === null && props.children === undefined && attempt === 0) return null;
  const retry = () => {
    setAttempt(attempt + 1);
    setPhase("quiet");
    props.onRetry();
    // Try again leaves with the failure it answered; focus stays on the frame, which keeps it
    // through loading and holds the rows once they come.
    frame.current?.focus();
  };
  const retryButton = (
    <Button size="xs" variant="outline" onClick={retry}>
      {m(AVALON_READ_COPY.retry)}
    </Button>
  );
  return (
    <div
      ref={frame}
      tabIndex={-1}
      className={cn("flex flex-col gap-2 outline-none", props.className)}
    >
      {view === null ? (
        props.children
      ) : (
        <>
          {view.kind === "loading" && !view.slow ? (
            <div aria-hidden aria-busy>
              {props.placeholder ?? <AvalonWorkRowSkeletons />}
            </div>
          ) : null}
          {view.kind === "failed" ? (
            // Only the sentence is live; Try again sits outside it so it isn't read out twice.
            <Alert variant="error" size="compact" role="group">
              <AlertDescription role="alert">{view.text}</AlertDescription>
              <AlertAction>{retryButton}</AlertAction>
            </Alert>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2">
              <div
                role="status"
                className="flex min-w-0 flex-col gap-0.5 text-sm text-muted-foreground"
              >
                {view.kind === "loading" ? (
                  <span className={cn("text-xs", view.text === null && "sr-only")}>
                    {view.text ?? props.words.loading ?? m(AVALON_READ_COPY.loading)}
                  </span>
                ) : view.kind === "offline" ? (
                  <>
                    <span className="text-foreground">{view.title}</span>
                    <span className="text-xs">{view.text}</span>
                  </>
                ) : (
                  <>
                    <span>{view.text}</span>
                    {view.kind === "refused" && view.help !== null ? (
                      <span className="text-xs">{view.help}</span>
                    ) : null}
                  </>
                )}
              </div>
              {view.retry ? retryButton : null}
            </div>
          )}
        </>
      )}
    </div>
  );
}
