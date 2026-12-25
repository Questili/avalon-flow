import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { Notice } from "../../../../components/ui/Notice";
import { AvalonLoadFailed } from "../../components/AvalonLoadFailed";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "../../components/AvalonSkeletons";
import { AvalonWorkFrame } from "../../components/AvalonWorkPieces";
import { useAvalonListPull } from "../../components/useAvalonListPull";
import { retryAvalonAccess } from "../../state/avalonClient";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { governGapKind, governQuietNotice } from "./governState";

export function EngineChangeNotice(props: {
  readonly review: () => void;
  readonly undo?: boolean;
  readonly message?: string;
  readonly busy?: boolean;
  readonly dismiss?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Notice
      icon="pencil"
      message={props.message ?? m(AVALON_ENGINE_CHANGE_COPY.waits)}
      action={{
        label: props.undo ? gt`Undo` : m(AVALON_ENGINE_CHANGE_COPY.review),
        onPress: props.review,
        pending: props.busy ?? false,
      }}
      {...(props.dismiss
        ? { onDismiss: props.dismiss, dismissLabel: m(AVALON_ENGINE_MANAGE_COPY.dismissNewer) }
        : {})}
    />
  );
}

/** One screen of running a Space. `children` gets what brings a problem at its top into view. */
export function GovernPage(props: {
  readonly title: string;
  /** The Space it is about, where the title doesn't say. */
  readonly spaceName?: string | null;
  /** It is about their own mail and payments, which nobody else sees. */
  readonly own?: boolean;
  readonly refresh: () => Promise<unknown>;
  readonly children: (onProblem: () => void) => ReactNode;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const [topTick, setTopTick] = useState(0);
  const pull = useAvalonListPull(false, props.refresh);
  return (
    <AvalonWorkFrame
      title={props.title}
      onBack={() => navigation.goBack()}
      pull={pull}
      showTop={topTick === 0 ? null : String(topTick)}
    >
      {props.spaceName === undefined ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {props.spaceName === null
            ? m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersSeeThis)
            : props.own === true
              ? m(AVALON_ENGINE_MAIL_COPY.onlyYouSeeSpace(props.spaceName))
              : m(AVALON_ENGINE_MANAGE_COPY.onlyOwnersSeeSpace(props.spaceName))}
        </Text>
      )}
      {props.children(() => setTopTick((count) => count + 1))}
    </AvalonWorkFrame>
  );
}

/** Why a govern section isn't ready yet: offline, loading, failed, or not this person's to see. */
export function GovernGap(props: {
  readonly target: AvalonWorkTarget;
  readonly state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const kind = governGapKind(props.state, props.online);
  if (kind === "offline")
    return <Notice icon="wifi.slash" message={m(AVALON_ENGINE_MANAGE_COPY.offlineOpensLater)} />;
  if (kind === "loading")
    return (
      <AvalonSkeletonStatus label={gt`Loading`}>
        <AvalonWorkRowSkeletons />
      </AvalonSkeletonStatus>
    );
  if (kind === "failed")
    return (
      <AvalonLoadFailed
        title={m(AVALON_ENGINE_MANAGE_COPY.loadFailed)}
        cause={props.state._tag === "failed" ? props.state.cause : null}
        onRetry={() => {
          retryAvalonAccess(props.target.environmentId);
          props.onRetry();
        }}
      />
    );
  return (
    <EmptyState
      variant="plain"
      title={
        kind === "device_refused"
          ? m(AVALON_ENGINE_MANAGE_COPY.deviceCantManage)
          : m(AVALON_ENGINE_PAGE_COPY.gone)
      }
      detail={
        kind === "device_refused"
          ? gt`Use a device where you signed in as an owner.`
          : gt`Only an owner can see this.`
      }
    />
  );
}

/** What blocks a change: offline, a read-only device, or the host's refusal/clash answer. */
export function GovernNotice(props: {
  readonly online: boolean;
  readonly may: boolean;
  readonly problem: string | null;
  readonly onDismiss?: () => void;
  readonly problemAction?: {
    readonly label: string;
    readonly onPress: () => void;
    readonly pending?: boolean;
  };
}) {
  const m = useMessages();
  const quiet = governQuietNotice(props.online, props.may);
  return (
    <>
      {quiet === null ? null : (
        <Notice
          icon={quiet === "offline" ? "wifi.slash" : "lock"}
          message={
            quiet === "offline"
              ? m(AVALON_ENGINE_MANAGE_COPY.offlineReadOnly)
              : m(AVALON_ENGINE_MANAGE_COPY.deviceReadOnly)
          }
        />
      )}
      {props.problem === null ? null : (
        <Notice
          tone="danger"
          icon="exclamationmark.triangle"
          message={props.problem}
          {...(props.onDismiss === undefined ? {} : { onDismiss: props.onDismiss })}
          {...(props.problemAction === undefined ? {} : { action: props.problemAction })}
        />
      )}
    </>
  );
}

/** Plain lines inside a grouped card, such as what a role lets someone see and do. */
export function GovernBullets(props: { readonly lines: ReadonlyArray<string> }) {
  if (props.lines.length === 0) return null;
  return (
    <View className="gap-1.5 px-4 py-3">
      {props.lines.map((line) => (
        <Text key={line} textRole="footnote" className="text-foreground-muted">
          {props.lines.length === 1 ? line : `• ${line}`}
        </Text>
      ))}
    </View>
  );
}
