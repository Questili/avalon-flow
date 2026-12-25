import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_CONNECTIONS_COPY as COPY,
  AVALON_CONNECTIONS_LIST as LIST,
  AVALON_MAIL_COPY as MAIL,
  AVALON_MY_MAILBOX_COPY,
  avalonCompanyMail,
  avalonCompanyMailLine,
  avalonMailNeedingSignIn,
  avalonConnectionProvider,
  avalonIsMailConnection,
  avalonConnectionAttentionRank,
  avalonConnectionStatus,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonConnection } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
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
import { avalonReadDisplay } from "../state/avalonFormLatch";
import { useAvalonHostAt } from "../state/useAvalonHost";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";
import { AvalonVisualHosts } from "../AvalonVisualHosts";
import { avalonConnectionBrandKind } from "@t3tools/client-runtime/avalon/avalonConnectionBrand";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { AvalonOtherConnections } from "./AvalonConnectionServiceScreen";
import { AvalonTeammatesConnectionsSection } from "./AvalonOwnConnections";
import { useMessages } from "gt-react-native";

/** Settings → Connections: the owner's connections; one opens as its record. */
export function AvalonConnectionsScreen({ route }: StaticScreenProps<AvalonConnectionsParams>) {
  const m = useMessages();
  const target = decodeConnectionsTarget(route.params);
  return target === null ? (
    <AvalonConnectionsMissing title={m(COPY.title)} />
  ) : (
    <ConnectionsList params={route.params} target={target} />
  );
}

function ConnectionRow(props: {
  readonly connection: AvalonConnection;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const { connection } = props;
  const status = avalonConnectionStatus(connection, m);
  const brand = avalonConnectionBrandKind(connection.preset);
  const useBrandIcon =
    brand !== null && status.tone !== "error" && status.tone !== "attention" && !connection.paused;
  return (
    <ListRow
      {...(useBrandIcon
        ? { leading: <AvalonConnectionIcon service={brand} /> }
        : {
            icon:
              status.tone === "error"
                ? "exclamationmark.triangle"
                : status.tone === "attention"
                  ? "exclamationmark.circle"
                  : connection.paused
                    ? "pause"
                    : "link",
          })}
      label={connection.accountLabel ?? connection.label}
      description={
        avalonIsMailConnection(connection)
          ? avalonCompanyMailLine(connection, m).text
          : [avalonConnectionProvider(connection), status.detail].join(" · ")
      }
      detail={status.label}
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
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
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

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(COPY.title)} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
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
          <ListSection>
            <ListRow
              icon="envelope"
              label={m(AVALON_MY_MAILBOX_COPY.title)}
              onPress={() => navigation.navigate("AvalonMyMailbox", route.params)}
            />
          </ListSection>
          {display.kind === "ready" && display.stale ? (
            <AvalonWorkStaleNotice environmentId={target.environmentId} onRetry={reload} />
          ) : null}
          {view === null ? (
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
          ) : view.connections.length === 0 ? (
            <>
              <EmptyState variant="plain" title={m(COPY.emptyTitle)} detail={m(COPY.emptyDetail)} />
              <ListSection>
                <ListActionRow tone="accent" icon="plus" label={m(COPY.add)} onPress={add} />
              </ListSection>
            </>
          ) : (
            <>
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
          {view?.theirs === undefined ? null : (
            <AvalonTeammatesConnectionsSection target={target} connections={view.theirs} />
          )}
          <AvalonOtherConnections params={props.params} target={target} />
          <AvalonVisualHosts environmentId={target.environmentId} orgId={target.orgId} />
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
