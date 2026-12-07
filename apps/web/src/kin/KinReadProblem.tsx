import {
  KIN_READ_COPY,
  KIN_READ_SLOW_MS,
  KIN_READ_WORDS_MS,
  KIN_RETRY,
  kinReadView,
  type KinReadPhase,
  type KinReadState,
  type KinReadWords,
} from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { KinWorkRowSkeletons } from "./KinWorkParts";
import { useKinHostAt } from "./useKinHost";

/**
 * What a screen shows in place of a read it doesn't have: placeholders, then words once it takes a
 * moment, Try again once it is slow or failed, a refusal with who can change it, or offline.
 * Nothing once the read is in (`kinReadView`); the screen draws its rows then.
 */
export function KinReadProblem(props: {
  readonly environmentId: EnvironmentId;
  readonly state: KinReadState;
  readonly words: KinReadWords;
  /** Reads it again. */
  readonly onRetry: () => void;
  /** Shaped like what loads; rows by default. */
  readonly placeholder?: React.ReactNode;
  readonly className?: string;
}) {
  const offline = kinHostLink(useKinHostAt(props.environmentId)) === "offline";
  // Each Try again starts the loading words over.
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setAttempt(attempt + 1);
    props.onRetry();
  };
  if (props.state._tag === "ready") return null;
  if (props.state._tag === "loading" && !offline)
    return (
      <KinReadLoading
        key={attempt}
        words={props.words}
        placeholder={props.placeholder}
        onRetry={retry}
        className={props.className}
      />
    );
  return (
    <KinReadShown
      state={props.state}
      words={props.words}
      offline={offline}
      onRetry={retry}
      className={props.className}
    />
  );
}

function KinReadLoading(props: {
  readonly words: KinReadWords;
  readonly placeholder: React.ReactNode;
  readonly onRetry: () => void;
  readonly className: string | undefined;
}) {
  const m = useMessages();
  const [phase, setPhase] = useState<KinReadPhase>("quiet");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the clock says a read has been slow; nothing else announces it
  useEffect(() => {
    const words = setTimeout(() => setPhase("words"), KIN_READ_WORDS_MS);
    const slow = setTimeout(() => setPhase("slow"), KIN_READ_SLOW_MS);
    return () => {
      clearTimeout(words);
      clearTimeout(slow);
    };
  }, []);
  const view = kinReadView({ _tag: "loading" }, { words: props.words, phase, offline: false }, m);
  const text = view?.kind === "loading" ? view.text : null;
  return (
    <div
      role="status"
      aria-busy
      aria-label={text ?? props.words.loading ?? m(KIN_READ_COPY.loading)}
      className={cn("flex flex-col gap-2", props.className)}
    >
      {props.placeholder ?? <KinWorkRowSkeletons />}
      {text === null ? null : (
        <div className="flex flex-wrap items-center gap-2 px-2 text-xs text-muted-foreground">
          <span>{text}</span>
          {view?.retry ? (
            <Button size="xs" variant="outline" onClick={props.onRetry}>
              {KIN_RETRY}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function KinReadShown(props: {
  readonly state: KinReadState;
  readonly words: KinReadWords;
  readonly offline: boolean;
  readonly onRetry: () => void;
  readonly className: string | undefined;
}) {
  const m = useMessages();
  const view = kinReadView(
    props.state,
    { words: props.words, phase: "slow", offline: props.offline },
    m,
  );
  if (view === null) return null;
  if (view.kind === "failed" || view.kind === "loading")
    return (
      <Alert variant="error" size="compact" role="alert" className={props.className}>
        <AlertDescription>{view.text}</AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={props.onRetry}>
            {KIN_RETRY}
          </Button>
        </AlertAction>
      </Alert>
    );
  return (
    <div
      role="status"
      className={cn("flex flex-col gap-0.5 px-2 text-sm text-muted-foreground", props.className)}
    >
      {view.kind === "offline" ? (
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
  );
}

/**
 * A control's label while what it started is saving: a spinner beside the label it was pressed
 * with, so the person sees which action is pending, and a screen reader hears it.
 */
export function KinPendingLabel(props: {
  readonly pending: boolean;
  readonly children: React.ReactNode;
}) {
  const m = useMessages();
  if (!props.pending) return props.children;
  return (
    <>
      <Spinner aria-hidden role="presentation" />
      {props.children}
      <span className="sr-only" role="status">
        {m(KIN_READ_COPY.saving)}
      </span>
    </>
  );
}
