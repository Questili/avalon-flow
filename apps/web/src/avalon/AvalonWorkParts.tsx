import { useMessages } from "gt-react";
import { AvalonWait } from "./AvalonWait";
import { AVALON_RETRY, avalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_WORK_PRIVATE } from "@t3tools/client-runtime/avalon/avalonWork";
import { LockIcon } from "lucide-react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/utils";
import { AVALON_GATE_FAILED, type AvalonGate } from "@t3tools/client-runtime/avalon/avalonAccess";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { retryAvalonAccess } from "./avalonClient";
import { useAvalonHost } from "./useAvalonHost";

/** A small lock beside whatever only the owner sees. */
export function AvalonWorkPrivateMark() {
  return (
    <span className="inline-flex shrink-0 items-center text-muted-foreground">
      <LockIcon aria-hidden className="size-3.5" />
      <span className="sr-only">{AVALON_WORK_PRIVATE}</span>
    </span>
  );
}

/** A screen-wide word about why there is nothing to show, with one thing to do about it. */
export function AvalonWorkNotice(props: {
  readonly title: string;
  readonly detail?: string;
  readonly action?: React.ReactNode;
}) {
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{props.title}</EmptyTitle>
        {props.detail === undefined ? null : <EmptyDescription>{props.detail}</EmptyDescription>}
      </EmptyHeader>
      {props.action === undefined ? null : <EmptyContent>{props.action}</EmptyContent>}
    </Empty>
  );
}

/**
 * A read that failed, said as `avalonFailure` says it: a Retry only when the request got no answer
 * or Avalon is busy, else the host's reason with nothing to retry.
 */
export function AvalonLoadFailed(props: {
  /** What failed, as a heading: "Couldn't load this list". */
  readonly what: string;
  /** The failure: an error, a Cause or a failed AsyncResult; unknown reads as the connection. */
  readonly cause: unknown;
  readonly onRetry: () => void;
  readonly className?: string;
}) {
  const m = useMessages();
  const failure = avalonFailure(props.cause, `${props.what}.`, undefined, m);
  return (
    <div className={cn("flex flex-col items-start gap-3", props.className)}>
      <Alert variant={failure.kind === "gone" ? "info" : "error"}>
        <AlertDescription>{failure.text}</AlertDescription>
      </Alert>
      {failure.retry ? (
        <Button size="sm" variant="outline" onClick={props.onRetry}>
          {m(AVALON_RETRY)}
        </Button>
      ) : null}
    </div>
  );
}

/** The same under a screen-wide heading: what failed as the title, why and what to do below. */
export function AvalonWorkFailed(props: {
  readonly title: string;
  readonly cause: unknown;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  const failure = avalonFailure(props.cause, "", undefined, m);
  return (
    <AvalonWorkNotice
      title={props.title}
      detail={failure.text.trim()}
      {...(failure.retry
        ? {
            action: (
              <Button size="sm" variant="outline" onClick={props.onRetry}>
                {m(AVALON_RETRY)}
              </Button>
            ),
          }
        : {})}
    />
  );
}

/** A gated page before its reads: skeleton rows, offline, or the page's own refusal. */
export function AvalonGateView(props: {
  readonly gate: Exclude<AvalonGate, null>;
  readonly refused: { readonly title: string; readonly detail: string };
  readonly offline?: { readonly title: string; readonly detail: string };
  /** What is loading, for screen readers. */
  readonly label: string;
}) {
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  if (props.gate === "refused") return <AvalonWorkNotice {...props.refused} />;
  if (props.gate === "offline")
    return props.offline ? (
      <AvalonWorkNotice {...props.offline} />
    ) : (
      <AvalonWorkNotice title={m(offlinePage.title)} detail={m(offlinePage.detail)} />
    );
  if (props.gate === "failed") return <AvalonGateFailed />;
  return (
    <div
      className="mx-auto w-full max-w-3xl p-4"
      role="status"
      aria-label={`Loading ${props.label}`}
    >
      <AvalonWorkRowSkeletons />
    </div>
  );
}

/** A gate whose read of what this person may open failed, with a Retry of that read. */
export function AvalonGateFailed(props: { readonly className?: string }) {
  const host = useAvalonHost();
  return (
    <AvalonLoadFailed
      what={AVALON_GATE_FAILED}
      cause={null}
      onRetry={() => {
        if (host._tag === "host") retryAvalonAccess(host.environmentId);
      }}
      className={cn("mx-auto w-full max-w-3xl p-4", props.className)}
    />
  );
}

export function AvalonWorkRowSkeletons() {
  return (
    <AvalonWait className="flex flex-col gap-4 py-2">
      {[0, 1, 2, 3].map((index) => (
        <div key={index} className="flex items-start gap-3 px-2">
          <Skeleton className="size-4" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </AvalonWait>
  );
}
