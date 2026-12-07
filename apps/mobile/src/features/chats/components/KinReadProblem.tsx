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
import { useMessages } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useKinHostAt } from "../state/useKinHost";

/**
 * What a phone screen shows in place of a read it doesn't have, in the words web uses
 * (`kinReadView`): a spinner, then words once it takes a moment, Try again once it is slow or
 * failed, a refusal with who can change it, or offline. Nothing once the read is in.
 */
export function KinReadProblem(props: {
  readonly environmentId: EnvironmentId;
  readonly state: KinReadState;
  readonly words: KinReadWords;
  readonly onRetry: () => void;
  /** Shaped like what loads; a spinner by default. */
  readonly placeholder?: ReactNode;
}) {
  const offline = kinHostLink(useKinHostAt(props.environmentId)) === "offline";
  if (props.state._tag === "ready") return null;
  if (props.state._tag === "loading" && !offline)
    return (
      <KinReadLoading words={props.words} placeholder={props.placeholder} onRetry={props.onRetry} />
    );
  return (
    <KinReadShown
      state={props.state}
      words={props.words}
      offline={offline}
      onRetry={props.onRetry}
    />
  );
}

/**
 * A read on its way: the spinner alone for a moment, so a quick read never flashes words, then
 * what is loading, then that it is slow with Try again, which starts the wait over.
 */
export function KinReadLoading(props: {
  readonly words: KinReadWords;
  readonly placeholder?: ReactNode;
  readonly onRetry: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <KinReadLoadingOnce
      key={attempt}
      {...props}
      onRetry={() => {
        setAttempt(attempt + 1);
        props.onRetry();
      }}
    />
  );
}

function KinReadLoadingOnce(props: {
  readonly words: KinReadWords;
  readonly placeholder?: ReactNode;
  readonly onRetry: () => void;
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
  const slow = view?.kind === "loading" && view.retry;
  return (
    <View
      className="items-center gap-3 py-12"
      accessible={text === null}
      accessibilityRole="progressbar"
      accessibilityLabel={text ?? props.words.loading ?? m(KIN_READ_COPY.loading)}
    >
      {slow ? null : (props.placeholder ?? <AppActivityIndicator />)}
      {text === null ? null : (
        <Text
          textRole="body"
          accessibilityLiveRegion="polite"
          className="text-center text-foreground-muted"
        >
          {text}
        </Text>
      )}
      {slow ? (
        <Button tone="secondary" size="compact" label={KIN_RETRY} onPress={props.onRetry} />
      ) : null}
    </View>
  );
}

function KinReadShown(props: {
  readonly state: KinReadState;
  readonly words: KinReadWords;
  readonly offline: boolean;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  const view = kinReadView(
    props.state,
    { words: props.words, phase: "slow", offline: props.offline },
    m,
  );
  if (view === null) return null;
  return (
    <View className="gap-3 px-4 py-8" accessibilityRole={view.retry ? "alert" : undefined}>
      {view.kind === "offline" ? (
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {view.title}
        </Text>
      ) : null}
      <Text textRole="body" className={view.retry ? "text-foreground" : "text-foreground-muted"}>
        {view.text}
      </Text>
      {view.kind === "refused" && view.help !== null ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {view.help}
        </Text>
      ) : null}
      {view.retry ? (
        <View className="self-start">
          <Button tone="secondary" label={KIN_RETRY} onPress={props.onRetry} />
        </View>
      ) : null}
    </View>
  );
}
