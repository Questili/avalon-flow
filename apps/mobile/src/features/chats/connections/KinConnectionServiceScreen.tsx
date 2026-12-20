import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_CONNECTIONS_LIST as LIST } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_GITHUB_COPY, kinGitHubRow } from "@t3tools/client-runtime/kin/kinGitHub";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { KinScrollView } from "../components/KinScrollView";
import { kinClient } from "../state/kinClient";
import { KinConnectionIcon } from "./KinConnectionIcon";
import { KinGitHubSection } from "./KinGitHubConnect";
import {
  decodeConnectionsTarget,
  KinConnectionsMissing,
  type KinConnectionsParams,
  type KinConnectionsTarget,
} from "./kinConnectionTarget";

type KinConnectionService = "github";
export type KinConnectionServiceParams = KinConnectionsParams & {
  readonly service: KinConnectionService;
};

const TITLE = {
  github: KIN_GITHUB_COPY.title,
} as const;

/** GitHub on a page of its own, opened from Connections. */
export function KinConnectionServiceScreen({
  route,
}: StaticScreenProps<KinConnectionServiceParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const target = decodeConnectionsTarget(route.params);
  const service = route.params.service;
  const title = TITLE[service] ?? m(LIST.otherConnections);
  if (target === null || TITLE[service] === undefined)
    return <KinConnectionsMissing title={title} />;
  const params = { environmentId: route.params.environmentId, orgId: route.params.orgId };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={title} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <KinGitHubSection params={params} target={target} />
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** One row for GitHub; its setup lives on its own page. */
export function KinOtherConnections(props: {
  readonly params: KinConnectionsParams;
  readonly target: KinConnectionsTarget;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const notConnected = { label: m(LIST.notConnected), attention: false } as const;
  const input = { environmentId: props.target.environmentId, input: { orgId: props.target.orgId } };
  // Each page reuses the read its row already made.
  const github = Option.getOrNull(AsyncResult.value(useAtomValue(kinClient.github(input))));
  const githubRow = github === null ? null : kinGitHubRow(github);
  const rows = [
    {
      service: "github",
      line:
        githubRow === null
          ? null
          : githubRow.action === "connect"
            ? notConnected
            : {
                label:
                  githubRow.tone === "ok"
                    ? `${githubRow.title} · ${githubRow.label}`
                    : githubRow.label,
                attention: githubRow.tone === "error" || githubRow.tone === "attention",
              },
    },
  ] as const;
  return (
    <ListSection title={m(LIST.otherConnections)}>
      {rows.map((row, index) => (
        <View
          key={row.service}
          className={index === 0 ? undefined : "border-t border-border-subtle"}
        >
          <ListRow
            {...(row.line?.attention === true
              ? { icon: "exclamationmark.triangle" }
              : { leading: <KinConnectionIcon service={row.service} /> })}
            label={TITLE[row.service]}
            {...(row.line === null ? {} : { description: row.line.label })}
            onPress={() =>
              navigation.navigate("KinConnectionService", {
                ...props.params,
                service: row.service,
              })
            }
          />
        </View>
      ))}
    </ListSection>
  );
}
