import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_CONNECTIONS_LIST as LIST } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_GITHUB_COPY, avalonGitHubRow } from "@t3tools/client-runtime/avalon/avalonGitHub";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { AvalonScrollView } from "../components/AvalonScrollView";
import { avalonClient } from "../state/avalonClient";
import { AvalonConnectionIcon } from "./AvalonConnectionIcon";
import { AvalonGitHubSection } from "./AvalonGitHubConnect";
import {
  decodeConnectionsTarget,
  AvalonConnectionsMissing,
  type AvalonConnectionsParams,
  type AvalonConnectionsTarget,
} from "./avalonConnectionTarget";

type AvalonConnectionService = "github";
export type AvalonConnectionServiceParams = AvalonConnectionsParams & {
  readonly service: AvalonConnectionService;
};

const TITLE = {
  github: AVALON_GITHUB_COPY.title,
} as const;

/** GitHub on a page of its own, opened from Connections. */
export function AvalonConnectionServiceScreen({
  route,
}: StaticScreenProps<AvalonConnectionServiceParams>) {
  const m = useMessages();
  const navigation = useNavigation();
  const target = decodeConnectionsTarget(route.params);
  const service = route.params.service;
  const title = TITLE[service] ?? m(LIST.otherConnections);
  if (target === null || TITLE[service] === undefined)
    return <AvalonConnectionsMissing title={title} />;
  const params = { environmentId: route.params.environmentId, orgId: route.params.orgId };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={title} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <AvalonGitHubSection params={params} target={target} />
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** One row for GitHub; its setup lives on its own page. */
export function AvalonOtherConnections(props: {
  readonly params: AvalonConnectionsParams;
  readonly target: AvalonConnectionsTarget;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const notConnected = { label: m(LIST.notConnected), attention: false } as const;
  const input = { environmentId: props.target.environmentId, input: { orgId: props.target.orgId } };
  // Each page reuses the read its row already made.
  const github = Option.getOrNull(AsyncResult.value(useAtomValue(avalonClient.github(input))));
  const githubRow = github === null ? null : avalonGitHubRow(github);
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
              : { leading: <AvalonConnectionIcon service={row.service} /> })}
            label={TITLE[row.service]}
            {...(row.line === null ? {} : { description: row.line.label })}
            onPress={() =>
              navigation.navigate("AvalonConnectionService", {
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
