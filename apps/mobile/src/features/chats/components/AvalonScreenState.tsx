import { AVALON_HOST_OFFLINE, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_ONLY } from "../../../lib/avalonOnly";
import { useAtomValue } from "@effect/atom-react";
import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { useAvalonSlowRefresh } from "@t3tools/client-runtime/avalon/react/useAvalonSlowRefresh";
import { useGT, useMessages, type M } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { avalonOwnerLevel, type AvalonPersonAccess } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { connectionTone } from "../../connection/connectionTone";
import { useAvalonTimeStacks } from "./avalonTextGrows";
import { environmentPresentations } from "../../../state/presentation";
import {
  AVALON_USE_THIS_HOST,
  avalonHostSignedOut,
  avalonStandInLine,
  avalonStandInMessage,
  splitAvalonStandInMessage,
  type AvalonRouteHost,
} from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import * as Atom from "effect/reactivity/Atom";
import { connectionAtomRuntime } from "../../../connection/runtime";

const noAccessAtom = Atom.make<AvalonPersonAccess | null>(null);
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  formatAvalonTime,
  AVALON_DEAD_END,
  AVALON_SLOW_LOAD_COPY,
  AVALON_SLOW_LOAD_MS,
  avalonInboxNotice,
  avalonLoadPhase,
  type AvalonInboxScreenState,
  type AvalonReconnectStatus,
  type AvalonStaleNotice,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useAvalonAppShell, useAvalonSignedOut } from "../state/avalonChatOnly";
import { useAvalonHost, useAvalonHostChooser } from "../state/useAvalonHost";
import { avalonCachedOrgsAtom } from "../state/avalonClient";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAvalonReconnect } from "../state/useAvalonReconnect";
import { AvalonSkeletonStatus } from "./AvalonSkeletons";
import { avalonSignedOutView, type AvalonSignedOutReason } from "./avalonSignedOutState";

/** An Avalon chat or the chat list that can't open, in the words web uses too (`AVALON_DEAD_END`). */
export function avalonDeadEnd(tag: keyof typeof AVALON_DEAD_END, m: M) {
  const copy = AVALON_DEAD_END[tag];
  return {
    title: m(copy.title),
    detail: m(copy.detail),
    ...(copy.action === undefined ? {} : { actionLabel: m(copy.action) }),
  };
}

export type AvalonReadyState = Extract<AvalonInboxScreenState, { readonly _tag: "ready" }>;

export function AvalonSignedOutEmptyState(props: { readonly reason: AvalonSignedOutReason }) {
  const navigation = useNavigation();
  const m = useMessages();
  const view = avalonSignedOutView(props.reason, m);
  return (
    <EmptyState
      variant="plain"
      title={view.title}
      detail={view.detail}
      action={
        <View className="items-center gap-3">
          <Button
            tone="primary"
            label={view.primaryLabel}
            onPress={() => navigation.navigate(view.primaryRoute)}
          />
          {view.recoveryLabel !== null && view.recoveryRoute !== null ? (
            <Button
              tone="text"
              label={view.recoveryLabel}
              onPress={() => navigation.navigate(view.recoveryRoute!)}
            />
          ) : null}
        </View>
      }
    />
  );
}

/** The spec's state table for one Avalon screen. `loading` replaces the default spinner. */
export function AvalonScreenState(props: {
  readonly state: AvalonInboxScreenState;
  readonly host?: AvalonRouteHost;
  readonly onRetry: () => void;
  readonly loading?: ReactNode;
  readonly children: (ready: AvalonReadyState) => ReactNode;
}) {
  // A teammate has no computer to pair or environments to open, so each dead end says what they can do.
  const teammate = useAvalonAppShell() === "chatOnly";
  const defaultHost = useAvalonHost();
  const host = props.host ?? defaultHost;
  const signedOut = useAvalonSignedOut();
  const m = useMessages();
  const { state } = props;
  if (host._tag === "unpaired") {
    return <AvalonSignedOutEmptyState reason={{ kind: "unpaired", avalonOnly: AVALON_ONLY }} />;
  }
  // A teammate's ended access says so on Home; an owner's phone says it here, where it would
  // otherwise read as offline and offer a Reconnect that can't help.
  if (!teammate && avalonHostSignedOut(host, signedOut)) {
    return <AvalonSignedOutEmptyState reason={{ kind: "ownerSignedOut" }} />;
  }
  switch (state._tag) {
    case "loading":
      if (props.loading !== undefined) return props.loading;
      return <AvalonLoading label="Loading Avalon Flow" onRetry={props.onRetry} />;
    case "offline":
      return (
        <AvalonOfflineState
          environmentId={host._tag === "host" ? host.environmentId : null}
          resource="Chats load"
        />
      );
    case "noHost":
      return (
        <AvalonSignedOutEmptyState
          reason={{
            kind: "noHost",
            teammate,
            avalonOnly: AVALON_ONLY,
            unreachable: state.unreachable === true,
          }}
        />
      );
    case "unauthorized":
      return (
        <AvalonSignedOutEmptyState
          reason={{ kind: "unauthorized", teammate, avalonOnly: AVALON_ONLY }}
        />
      );
    case "noIdentity":
      return teammate ? (
        <EmptyState
          variant="plain"
          title="You're not on this team yet"
          detail="Ask your team to add you, then come back."
        />
      ) : (
        <EmptyState variant="plain" {...avalonDeadEnd("noIdentity", m)} />
      );
    case "error":
      return (
        <View className="items-center px-2 py-8">
          <View className="w-full max-w-[440px] items-center gap-4 rounded-2xl border border-danger-border bg-grouped-card px-5 py-6">
            <View className="size-10 items-center justify-center rounded-full bg-danger">
              <SymbolView
                name="exclamationmark.triangle"
                size={18}
                tintColorClassName="accent-danger-foreground"
              />
            </View>
            <AppText
              selectable
              textRole="footnote"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="text-center font-t3-medium text-foreground"
            >
              {state.message}
            </AppText>
            <Button tone="secondary" size="compact" label={AVALON_RETRY} onPress={props.onRetry} />
          </View>
        </View>
      );
    case "ready":
      return (
        <>
          <AvalonInboxNotice state={state} />
          {props.children(state)}
        </>
      );
  }
}

export function AvalonLoadingView(props: {
  readonly phase: "loading" | "slow";
  readonly label: string;
  readonly onRetry: () => void;
  readonly skeleton?: ReactNode;
}) {
  if (props.phase === "loading") {
    if (props.skeleton !== undefined) {
      return <AvalonSkeletonStatus label={props.label}>{props.skeleton}</AvalonSkeletonStatus>;
    }
    return (
      <View
        className="items-center py-12"
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={props.label}
      >
        <AppActivityIndicator />
      </View>
    );
  }
  return (
    <View className="items-center gap-3 py-12">
      <AppText
        textRole="body"
        accessibilityLiveRegion="polite"
        className="text-center text-foreground-muted"
      >
        {AVALON_SLOW_LOAD_COPY.line}
      </AppText>
      <Button
        tone="secondary"
        size="compact"
        label={AVALON_SLOW_LOAD_COPY.retry}
        onPress={props.onRetry}
      />
    </View>
  );
}

/**
 * Avalon's spinner. A load still going after about ten seconds stops spinning, says it's taking long,
 * and offers to try again, which starts the wait over.
 */
export function AvalonLoading(props: {
  readonly label: string;
  readonly onRetry: () => void;
  readonly skeleton?: ReactNode;
}) {
  const [startedAt, setStartedAt] = useState(avalonNowMs);
  const [phase, setPhase] = useState<"loading" | "slow">("loading");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer from mount (or Retry) to the slow line, cleared on unmount
  useEffect(() => {
    const timer = setTimeout(
      () => setPhase(avalonLoadPhase(startedAt, avalonNowMs())),
      Math.max(0, startedAt + AVALON_SLOW_LOAD_MS - avalonNowMs()),
    );
    return () => clearTimeout(timer);
  }, [startedAt]);
  return (
    <AvalonLoadingView
      phase={phase}
      label={props.label}
      skeleton={props.skeleton}
      onRetry={() => {
        setPhase("loading");
        setStartedAt(avalonNowMs());
        props.onRetry();
      }}
    />
  );
}

/** Offline with nothing cached: what loads once Avalon is back, and Reconnect. */
export function AvalonOfflineState(props: {
  readonly environmentId: EnvironmentId | null;
  /** "Chats load", finished as "… when the Avalon environment reconnects." */
  readonly resource: string;
}) {
  const m = useMessages();
  const { status, reconnect } = useAvalonReconnect(props.environmentId);
  const teammate = useAvalonAppShell() === "chatOnly";
  return (
    <EmptyState
      variant="plain"
      title={status === "failed" ? "Couldn't reconnect to Avalon Flow" : m(AVALON_HOST_OFFLINE)}
      detail={
        teammate
          ? `${props.resource} when you're back online.`
          : `${props.resource} when Avalon Flow reconnects.`
      }
      {...(reconnect === null
        ? {}
        : {
            actionLabel: status === "pending" ? "Reconnecting…" : "Reconnect",
            onAction: reconnect,
          })}
    />
  );
}

const noDirectoryAtom = Atom.make(AsyncResult.success(null));

/** The stand-in line for a screen, or null while the usual computer is the one showing. */
export function useAvalonStandIn(environmentId?: EnvironmentId) {
  const m = useMessages();
  const host = useAvalonHost();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const access = useAtomValue(
    host._tag === "host"
      ? avalonAccessAtom(connectionAtomRuntime, host.environmentId)
      : noAccessAtom,
  );
  const usualDirectory = useAtomValue(
    host._tag === "host" && host.standInFor !== undefined
      ? avalonCachedOrgsAtom(host.standInFor)
      : noDirectoryAtom,
  );
  const useHere = useAvalonHostChooser();
  const line = avalonStandInLine(
    host,
    (id) => presentations.get(id)?.entry.target.label ?? null,
    avalonOwnerLevel(access ?? undefined),
    AsyncResult.getOrElse(usualDirectory, () => null),
  );
  const { status, reconnect } = useAvalonReconnect(line?.usual ?? null);
  if (line === null || host._tag !== "host") return null;
  if (environmentId !== undefined && environmentId !== host.environmentId) return null;
  return {
    message: avalonStandInMessage(line.message, status === "failed"),
    action: reconnect === null ? null : status === "pending" ? "Trying…" : m(AVALON_RETRY),
    onPress: status === "pending" ? null : reconnect,
    onUseHere: () => useHere(line.shown),
  };
}

const noop = () => {};

/**
 * "Connected to Studio Mac. Office Mac is offline." while another computer's Avalon stands in: a
 * calm status card in the layout that retries the usual host or makes the current host default.
 */
export function AvalonStandInLine(props: {
  readonly line: NonNullable<ReturnType<typeof useAvalonStandIn>>;
}) {
  const { message, action, onPress, onUseHere } = props.line;
  const { primary, secondary } = splitAvalonStandInMessage(message);
  return (
    <View className="my-1.5 gap-3 rounded-2xl border border-border-subtle bg-grouped-card px-3.5 py-3">
      <View className="flex-row items-start gap-2.5">
        <View className="mt-0.5 size-7 shrink-0 items-center justify-center rounded-full bg-subtle">
          <SymbolView name="wifi.slash" size={14} tintColorClassName="accent-foreground-muted" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5" accessibilityLiveRegion="polite">
          <AppText
            textRole="footnote"
            maxFontSizeMultiplier={1.5}
            className="font-t3-semibold text-foreground"
          >
            {primary}
          </AppText>
          {secondary === null ? null : (
            <AppText
              textRole="caption"
              maxFontSizeMultiplier={1.5}
              className="text-foreground-muted"
            >
              {secondary}
            </AppText>
          )}
        </View>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {action === null ? null : (
          <Button
            size="compact"
            tone="secondary"
            label={action}
            disabled={onPress === null}
            onPress={onPress ?? noop}
          />
        )}
        <Button size="compact" tone="outline" label={AVALON_USE_THIS_HOST} onPress={onUseHere} />
      </View>
    </View>
  );
}

/** The stand-in line in a padded view, drawn only when there is one. */
export function AvalonStandInNotice(props: {
  readonly className?: string | undefined;
  readonly environmentId?: EnvironmentId;
}) {
  const line = useAvalonStandIn(props.environmentId);
  if (line === null) return null;
  return (
    <View className={props.className}>
      <AvalonStandInLine line={line} />
    </View>
  );
}

/** "Offline. Last updated 9:41." over a cached inbox, with Reconnect; nothing while it is live. */
export function AvalonInboxNotice(props: {
  readonly state: AvalonReadyState;
  /** Padding for the notice, so nothing pads the list when there is none. */
  readonly className?: string;
}) {
  const { status, reconnect } = useAvalonReconnect(props.state.environmentId);
  const slow = useAvalonSlowRefresh(props.state.connected && !props.state.inbox.live);
  const notice = avalonInboxNotice(props.state, slow, status, (date) => formatAvalonTime(date));
  if (notice === null) {
    return (
      <AvalonStandInNotice environmentId={props.state.environmentId} className={props.className} />
    );
  }
  return (
    <View className={props.className}>
      <AvalonStaleNoticeView notice={notice} status={status} reconnect={reconnect} />
    </View>
  );
}

/** A stale-data notice; offline ones carry Reconnect. */
export function AvalonStaleNoticeView(props: {
  readonly notice: AvalonStaleNotice;
  readonly status: AvalonReconnectStatus;
  readonly reconnect: (() => void) | null;
  readonly floating?: boolean;
}) {
  const { notice, reconnect } = props;
  const large = useAvalonTimeStacks();
  if (large && props.floating && notice.offline) {
    return (
      <AvalonOfflineBar message={notice.message} status={props.status} reconnect={reconnect} />
    );
  }
  return (
    <Notice
      {...(notice.offline ? { icon: "wifi.slash" as const } : {})}
      {...(props.status === "failed" ? { iconTone: "danger" as const } : {})}
      message={notice.message}
      {...(props.floating ? { floating: true } : {})}
      {...(notice.offline && reconnect !== null
        ? {
            action: {
              label: "Reconnect",
              onPress: reconnect,
              pending: props.status === "pending",
            },
          }
        : {})}
    />
  );
}

/** Over a chat opened on a message it no longer holds, such as one deleted since its alert. */
export function AvalonMessageMissing(props: { readonly onDismiss: () => void }) {
  const m = useMessages();
  return <Notice message={m(AVALON_CHAT_COPY.landMissing)} onDismiss={props.onDismiss} floating />;
}

/** While a chat reads back to a message it doesn't hold yet: a quoted one, or one from a link. */
export function AvalonMessageSeeking(props: {
  readonly state: "reading" | "failed" | "offline";
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  if (props.state === "reading") return <Notice message={gt`Finding that message…`} floating />;
  if (props.state === "offline")
    return (
      <Notice
        icon="wifi.slash"
        message={gt`That message opens once you're back online.`}
        onDismiss={props.onDismiss}
        floating
      />
    );
  return (
    <Notice
      message={AVALON_CHAT_COPY.earlierFailed}
      action={{ label: m(AVALON_RETRY), onPress: props.onRetry }}
      onDismiss={props.onDismiss}
      floating
    />
  );
}

/** Above the keyboard, keep the full timestamp available without pushing messages out of view. */
function AvalonOfflineBar(props: {
  readonly message: string;
  readonly status: AvalonReconnectStatus;
  readonly reconnect: (() => void) | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const pending = props.status === "pending";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announce the full notice when the connection changes
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);

  return (
    <View className="flex-row flex-wrap items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-grouped-card px-3 py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.message}
        onPress={() => Dialog.alert(gt`Connection`, props.message)}
        className="min-h-[44px] max-w-full flex-row items-center gap-2 px-1 active:opacity-70"
      >
        <SymbolView
          name="wifi.slash"
          size={15}
          tintColorClassName={
            props.status === "failed" ? "accent-danger-foreground" : "accent-foreground-muted"
          }
        />
        <AppText textRole="footnote" className="shrink font-t3-medium text-foreground">
          {connectionTone(props.status === "failed" ? "error" : "offline", false, resolve).label}
        </AppText>
        <SymbolView name="info.circle" size={16} tintColorClassName="accent-primary-text" />
      </Pressable>
      {props.reconnect === null ? null : (
        <Button
          size="compact"
          tone="secondary"
          label={pending ? connectionTone("reconnecting", false, resolve).label : gt`Reconnect`}
          onPress={props.reconnect}
          disabled={pending}
        />
      )}
    </View>
  );
}
