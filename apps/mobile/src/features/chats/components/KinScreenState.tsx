import { KIN_HOST_OFFLINE, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_ONLY } from "../../../lib/kinOnly";
import {
  KIN_ONLY_NO_HOST,
  KIN_ONLY_UNAUTHORIZED,
  KIN_ONLY_UNREACHABLE,
  KIN_SIGNED_OUT,
  KIN_TEAMMATE_NO_HOST,
  KIN_TEAMMATE_UNREACHABLE,
} from "../kinOnlyCopy";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages, type M } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { connectionTone } from "../../connection/connectionTone";
import { KinScrollView } from "./KinScrollView";
import { useKinTimeStacks } from "./kinTextGrows";
import { environmentPresentations } from "../../../state/presentation";
import {
  KIN_USE_THIS_HOST,
  kinHostSignedOut,
  kinStandInLine,
  splitKinStandInMessage,
} from "@t3tools/client-runtime/kin/kinHost";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinOwnerLevel, type KinPersonAccess } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../../../connection/runtime";

const noAccessAtom = Atom.make<KinPersonAccess | null>(null);
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";
import {
  formatKinTime,
  KIN_DEAD_END,
  KIN_SLOW_LOAD_COPY,
  KIN_SLOW_LOAD_MS,
  kinInboxNotice,
  kinLoadPhase,
  type KinInboxScreenState,
  type KinReconnectStatus,
  type KinStaleNotice,
} from "@t3tools/client-runtime/kin/kinScreenState";
import { useKinAppShell, useKinSignedOut } from "../state/kinChatOnly";
import { useKinHost, useKinHostChooser } from "../state/useKinHost";
import { kinCachedOrgsAtom } from "../state/kinClient";
import { AsyncResult } from "effect/reactivity";
import { useKinReconnect } from "../state/useKinReconnect";
import { KinSkeletonStatus } from "./KinSkeletons";
import { kinAccessEndedCopy } from "@t3tools/client-runtime/kin/kinJoin";

const ACCESS_ENDED = kinAccessEndedCopy("phone");

/** A Kin chat or the chat list that can't open, in the words web uses too (`KIN_DEAD_END`). */
export function kinDeadEnd(tag: keyof typeof KIN_DEAD_END, m: M) {
  const copy = KIN_DEAD_END[tag];
  return {
    title: m(copy.title),
    detail: m(copy.detail),
    ...(copy.action === undefined ? {} : { actionLabel: m(copy.action) }),
  };
}

export type KinReadyState = Extract<KinInboxScreenState, { readonly _tag: "ready" }>;

/** A Kin page: its bar, then the inbox's state, with `children` drawing the ready inbox. */
export function KinInboxPage(props: {
  readonly title: string;
  readonly state: KinInboxScreenState;
  readonly onRetry: () => void;
  readonly children: (ready: KinReadyState) => ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={props.title} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 12 }}
        >
          <KinScreenState {...props} />
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** The spec's state table for one Kin screen. `loading` replaces the default spinner. */
export function KinScreenState(props: {
  readonly state: KinInboxScreenState;
  readonly onRetry: () => void;
  readonly loading?: ReactNode;
  readonly children: (ready: KinReadyState) => ReactNode;
}) {
  const navigation = useNavigation();
  // A teammate has no computer to pair or environments to open, so each dead end says what they can do.
  const teammate = useKinAppShell() === "chatOnly";
  const host = useKinHost();
  const signedOut = useKinSignedOut();
  const m = useMessages();
  const { state } = props;
  // A teammate's ended access says so on Home; an owner's phone says it here, where it would
  // otherwise read as offline and offer a Reconnect that can't help.
  if (!teammate && kinHostSignedOut(host, signedOut)) {
    return (
      <EmptyState
        variant="plain"
        title={m(KIN_SIGNED_OUT.title)}
        detail={m(KIN_SIGNED_OUT.detail)}
        actionLabel={m(KIN_SIGNED_OUT.action)}
        onAction={() => navigation.navigate("SettingsEnvironmentNew")}
      />
    );
  }
  switch (state._tag) {
    case "loading":
      if (props.loading !== undefined) return props.loading;
      return <KinLoading label="Loading Avalon Flow" onRetry={props.onRetry} />;
    case "offline":
      return <KinInboxOfflineState />;
    case "noHost":
      return teammate ? (
        <EmptyState
          variant="plain"
          {...(state.unreachable === true
            ? { ...KIN_TEAMMATE_UNREACHABLE, onAction: () => navigation.navigate("KinJoin") }
            : KIN_TEAMMATE_NO_HOST)}
        />
      ) : (
        <EmptyState
          variant="plain"
          {...(KIN_ONLY
            ? {
                ...(state.unreachable === true ? KIN_ONLY_UNREACHABLE : KIN_ONLY_NO_HOST),
                onAction: () => navigation.navigate("SettingsEnvironmentNew"),
              }
            : {
                ...kinDeadEnd("noHost", m),
                onAction: () => navigation.navigate("SettingsEnvironments"),
              })}
        />
      );
    case "unauthorized":
      return teammate ? (
        <EmptyState
          variant="plain"
          title={m(ACCESS_ENDED.title)}
          detail={m(ACCESS_ENDED.detail)}
          actionLabel={m(ACCESS_ENDED.action)}
          onAction={() => navigation.navigate("KinJoin")}
        />
      ) : (
        <EmptyState
          variant="plain"
          {...(KIN_ONLY ? KIN_ONLY_UNAUTHORIZED : kinDeadEnd("unauthorized", m))}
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
        <EmptyState variant="plain" {...kinDeadEnd("noIdentity", m)} />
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
            <Button tone="secondary" size="compact" label={KIN_RETRY} onPress={props.onRetry} />
          </View>
        </View>
      );
    case "ready":
      return (
        <>
          <KinInboxNotice state={state} />
          {props.children(state)}
        </>
      );
  }
}

export function KinLoadingView(props: {
  readonly phase: "loading" | "slow";
  readonly label: string;
  readonly onRetry: () => void;
  readonly skeleton?: ReactNode;
}) {
  if (props.phase === "loading") {
    if (props.skeleton !== undefined) {
      return <KinSkeletonStatus label={props.label}>{props.skeleton}</KinSkeletonStatus>;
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
        {KIN_SLOW_LOAD_COPY.line}
      </AppText>
      <Button
        tone="secondary"
        size="compact"
        label={KIN_SLOW_LOAD_COPY.retry}
        onPress={props.onRetry}
      />
    </View>
  );
}

/**
 * Kin's spinner. A load still going after about ten seconds stops spinning, says it's taking long,
 * and offers to try again, which starts the wait over.
 */
export function KinLoading(props: {
  readonly label: string;
  readonly onRetry: () => void;
  readonly skeleton?: ReactNode;
}) {
  const [startedAt, setStartedAt] = useState(kinNowMs);
  const [phase, setPhase] = useState<"loading" | "slow">("loading");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer from mount (or Retry) to the slow line, cleared on unmount
  useEffect(() => {
    const timer = setTimeout(
      () => setPhase(kinLoadPhase(startedAt, kinNowMs())),
      Math.max(0, startedAt + KIN_SLOW_LOAD_MS - kinNowMs()),
    );
    return () => clearTimeout(timer);
  }, [startedAt]);
  return (
    <KinLoadingView
      phase={phase}
      label={props.label}
      skeleton={props.skeleton}
      onRetry={() => {
        setPhase("loading");
        setStartedAt(kinNowMs());
        props.onRetry();
      }}
    />
  );
}

function KinInboxOfflineState() {
  const host = useKinHost();
  return (
    <KinOfflineState
      environmentId={host._tag === "host" ? host.environmentId : null}
      resource="Chats load"
    />
  );
}

/** Offline with nothing cached: what loads once Kin is back, and Reconnect. */
export function KinOfflineState(props: {
  readonly environmentId: EnvironmentId | null;
  /** "Chats load", finished as "… when the Kin environment reconnects." */
  readonly resource: string;
}) {
  const m = useMessages();
  const { status, reconnect } = useKinReconnect(props.environmentId);
  const teammate = useKinAppShell() === "chatOnly";
  return (
    <EmptyState
      variant="plain"
      title={status === "failed" ? "Couldn't reconnect to Avalon Flow" : m(KIN_HOST_OFFLINE)}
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
export function useKinStandIn(environmentId?: EnvironmentId) {
  const m = useMessages();
  const host = useKinHost();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const access = useAtomValue(
    host._tag === "host" ? kinAccessAtom(connectionAtomRuntime, host.environmentId) : noAccessAtom,
  );
  const usualDirectory = useAtomValue(
    host._tag === "host" && host.standInFor !== undefined
      ? kinCachedOrgsAtom(host.standInFor)
      : noDirectoryAtom,
  );
  const useHere = useKinHostChooser();
  const line = kinStandInLine(
    host,
    (id) => presentations.get(id)?.entry.target.label ?? null,
    kinOwnerLevel(access ?? undefined),
    AsyncResult.getOrElse(usualDirectory, () => null),
  );
  const { status, reconnect } = useKinReconnect(line?.usual ?? null);
  if (line === null || host._tag !== "host") return null;
  if (environmentId !== undefined && environmentId !== host.environmentId) return null;
  return {
    message: status === "failed" ? `${line.message} Still no answer.` : line.message,
    action: reconnect === null ? null : status === "pending" ? "Trying…" : m(KIN_RETRY),
    onPress: status === "pending" ? null : reconnect,
    onUseHere: () => useHere(line.shown),
  };
}

const noop = () => {};

/**
 * "Connected to Studio Mac. Office Mac is offline." while another computer's Kin stands in: a
 * calm status card in the layout that retries the usual host or makes the current host default.
 */
export function KinStandInLine(props: {
  readonly line: NonNullable<ReturnType<typeof useKinStandIn>>;
}) {
  const { message, action, onPress, onUseHere } = props.line;
  const { primary, secondary } = splitKinStandInMessage(message);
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
        <Button size="compact" tone="outline" label={KIN_USE_THIS_HOST} onPress={onUseHere} />
      </View>
    </View>
  );
}

/** The stand-in line in a padded view, drawn only when there is one. */
export function KinStandInNotice(props: { readonly className?: string | undefined }) {
  const line = useKinStandIn();
  if (line === null) return null;
  return (
    <View className={props.className}>
      <KinStandInLine line={line} />
    </View>
  );
}

/** "Offline. Last updated 9:41." over a cached inbox, with Reconnect; nothing while it is live. */
export function KinInboxNotice(props: {
  readonly state: KinReadyState;
  /** Padding for the notice, so nothing pads the list when there is none. */
  readonly className?: string;
}) {
  const { status, reconnect } = useKinReconnect(props.state.environmentId);
  const notice = kinInboxNotice(props.state, status, (date) => formatKinTime(date));
  if (notice === null) return <KinStandInNotice className={props.className} />;
  return (
    <View className={props.className}>
      <KinStaleNoticeView notice={notice} status={status} reconnect={reconnect} />
    </View>
  );
}

/** A stale-data notice; offline ones carry Reconnect. */
export function KinStaleNoticeView(props: {
  readonly notice: KinStaleNotice;
  readonly status: KinReconnectStatus;
  readonly reconnect: (() => void) | null;
  readonly floating?: boolean;
}) {
  const { notice, reconnect } = props;
  const large = useKinTimeStacks();
  if (large && props.floating && notice.offline) {
    return <KinOfflineBar message={notice.message} status={props.status} reconnect={reconnect} />;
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

/** Above the keyboard, keep the full timestamp available without pushing messages out of view. */
function KinOfflineBar(props: {
  readonly message: string;
  readonly status: KinReconnectStatus;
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
