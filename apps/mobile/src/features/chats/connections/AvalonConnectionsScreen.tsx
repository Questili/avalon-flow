import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_CONNECTION_SEGMENTS,
  AVALON_CONNECTION_SEGMENTS_COPY as SEGMENTS,
  avalonBrokenSegments,
  avalonConnectionDot,
  type AvalonConnectionSegment,
} from "@t3tools/client-runtime/avalon/avalonConnectionSegments";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_CONNECTIONS_LIST as LIST,
  AVALON_MAIL_COPY as MAIL,
  avalonCompanyMail,
  avalonMailNeedingSignIn,
  avalonConnectionProvider,
  avalonIsMailConnection,
  avalonConnectionAttentionRank,
  avalonConnectionStatus,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonConnection } from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { AvalonLoadFailed } from "../components/AvalonLoadFailed";
import { AvalonWorkStaleNotice } from "../components/AvalonWorkPieces";
import { avalonClient } from "../state/avalonClient";
import { avalonOwnerLevelAtom } from "../state/avalonChatOnly";
import { avalonReadDisplay } from "../state/avalonFormLatch";
import { useAvalonConnectionSecrets } from "../state/useAvalonConnectionSecrets";
import { useAvalonHostAt } from "../state/useAvalonHost";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import { AvalonVisualHosts } from "../AvalonVisualHosts";
import { AvalonSegmentedControl } from "../components/AvalonSegmentedControl";
import { AvalonConnectionMark } from "./AvalonConnectionItem";
import { AvalonMyConnections, AvalonMyMailboxPage } from "./AvalonMyMailboxScreen";
import { AvalonOtherConnections } from "./AvalonConnectionServiceScreen";
import { AvalonTeammatesConnectionsSection } from "./AvalonOwnConnections";
import { useMessages } from "gt-react-native";

/** Settings → Connections: the company's, the reader's own and teammates', a segment each. */
export function AvalonConnectionsScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={m(COPY.title)} />
  ) : (
    <Connections params={route.params} target={target} />
  );
}

/** A link opens this route for anyone, so it asks again what Settings asks before it leads here. */
function Connections(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const { environmentId } = props.target;
  // The owner level, or a teammate handed `connections`, as the host gates `avalon.connections.add`.
  const manages = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
  const ownerLevel = useAtomValue(avalonOwnerLevelAtom(environmentId));
  return manages || ownerLevel ? (
    <ConnectionsList {...props} />
  ) : (
    <AvalonMyMailboxPage {...props} />
  );
}

function ConnectionRow(props: {
  readonly connection: AvalonConnection;
  readonly replacesKey: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const { connection } = props;
  const status = avalonConnectionStatus(connection, m, props.replacesKey);
  return (
    <ListRow
      leading={
        <AvalonConnectionMark
          service={connection.preset}
          label={connection.label}
          dot={avalonConnectionDot(connection)}
        />
      }
      label={connection.accountLabel ?? connection.label}
      description={
        avalonIsMailConnection(connection)
          ? avalonConnectionProvider(connection)
          : [avalonConnectionProvider(connection), status.detail].join(" · ")
      }
      {...(status.tone === "ok" ? {} : { detail: status.label })}
      onPress={props.onPress}
    />
  );
}

function ConnectionsList(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const { target } = props;
  const route = { params: props.params };
  const listAtom = avalonClient.connections({
    environmentId: target.environmentId,
    input: { orgId: target.orgId },
  });
  const result = useAtomValue(listAtom);
  const reload = useAtomRefresh(listAtom);
  const view = Option.getOrNull(AsyncResult.value(result));
  const may = useAvalonConnectionSecrets(target.environmentId);
  const host = useAvalonHostAt(target.environmentId);
  const link = avalonHostLink(host);
  const display = avalonReadDisplay({
    hasData: view !== null,
    failed: AsyncResult.isFailure(result),
    link,
  });
  const add = () => navigation.navigate("AvalonConnectionAdd", route.params);
  // Mail leads, as on the web, and within each group whatever needs you comes first.
  const sorted = [...(view?.connections ?? [])].sort(
    (a, b) =>
      avalonConnectionAttentionRank(a) - avalonConnectionAttentionRank(b) ||
      a.label.localeCompare(b.label),
  );
  const mail = avalonCompanyMail(sorted);
  const stopped = avalonMailNeedingSignIn(mail);
  const firstStopped = stopped[0];
  const others = sorted.filter((connection) => !avalonIsMailConnection(connection));
  const openConnection = (connection: AvalonConnection) =>
    navigation.navigate("AvalonConnection", {
      ...route.params,
      connectionId: connection.connectionId,
    });

  const [segment, setSegment] = useState<AvalonConnectionSegment>("company");
  const mine = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        avalonClient.myMailbox({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
      ),
    ),
  );
  const me = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    target.orgId,
  ).personId;
  const broken = avalonBrokenSegments(view, mine, me);
  const team =
    view === null ? null : (
      <AvalonTeammatesConnectionsSection
        target={target}
        mailboxes={view.mailboxes ?? []}
        connections={view.theirs ?? []}
        me={me}
      />
    );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(COPY.title)} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <AvalonSegmentedControl
            options={AVALON_CONNECTION_SEGMENTS.map((one) => {
              const label = m(one.label);
              return broken.has(one.segment)
                ? {
                    value: one.segment,
                    label: `${label} •`,
                    accessibilityLabel: SEGMENTS.needsAttention(label, m),
                  }
                : { value: one.segment, label };
            })}
            selected={segment}
            onSelect={setSegment}
          />
          {display.kind === "ready" && display.stale ? (
            <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={reload} />
          ) : null}
          {segment === "mine" ? (
            <AvalonMyConnections params={props.params} target={target} />
          ) : view === null ? (
            display.kind === "failed" ? (
              <AvalonLoadFailed title={m(COPY.loadFailed)} cause={result} onRetry={reload} />
            ) : display.kind === "offline" ? (
              <EmptyState
                variant="plain"
                title={m(AVALON_OFFLINE_PAGE.title)}
                detail={m(AVALON_OFFLINE_PAGE.detail)}
              />
            ) : (
              <AppActivityIndicator />
            )
          ) : segment === "team" ? (
            team
          ) : view.connections.length === 0 ? (
            <>
              <EmptyState variant="plain" title={m(COPY.emptyTitle)} detail={m(COPY.emptyDetail)} />
              <ListSection>
                <ListActionRow tone="accent" icon="plus" label={m(COPY.add)} onPress={add} />
              </ListSection>
            </>
          ) : (
            <>
              {firstStopped === undefined ? null : (
                <Notice
                  tone="danger"
                  message={
                    stopped.length === 1
                      ? `${LIST.stopped(firstStopped.accountLabel ?? firstStopped.label, m)}. ${m(LIST.stoppedDetail)}`
                      : `${LIST.stoppedSeveral(stopped.length, m)}. ${m(LIST.stoppedSeveralDetail)}`
                  }
                  {...(stopped.length === 1
                    ? {
                        action: {
                          label: m(COPY.signInAgain),
                          onPress: () => openConnection(firstStopped),
                        },
                      }
                    : {})}
                />
              )}
              {[
                { key: "mail", title: m(LIST.companyMail), list: mail },
                { key: "other", title: m(MAIL.otherServices), list: others },
              ].map((group) =>
                group.list.length === 0 ? null : (
                  <ListSection key={group.key} title={group.title}>
                    {group.list.map((connection, index) => (
                      <View
                        key={connection.connectionId}
                        className={index === 0 ? undefined : "border-t border-border-subtle"}
                      >
                        <ConnectionRow
                          connection={connection}
                          replacesKey={may.key}
                          onPress={() => openConnection(connection)}
                        />
                      </View>
                    ))}
                  </ListSection>
                ),
              )}
              <ListSection footer={m(COPY.intro)}>
                <ListActionRow tone="accent" icon="plus" label={m(COPY.add)} onPress={add} />
              </ListSection>
            </>
          )}
          {segment !== "company" ? null : (
            <>
              <AvalonOtherConnections params={props.params} target={target} />
              <AvalonVisualHosts environmentId={target.environmentId} orgId={target.orgId} />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
