import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_CONNECTIONS_LIST as LIST } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_GITHUB_COPY, kinGitHubRow } from "@t3tools/client-runtime/kin/kinGitHub";
import { KIN_PICTURES_COPY, kinPicturesRows } from "@t3tools/client-runtime/kin/kinPictures";
import { KIN_SOCIAL_COPY, kinSocialRows } from "@t3tools/client-runtime/kin/kinSocial";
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
import { KinGitHubSection } from "./KinGitHubConnect";
import { KinPicturesSection } from "./KinPicturesConnect";
import { KinSocialSection } from "./KinSocialConnect";
import {
  decodeConnectionsTarget,
  KinConnectionsMissing,
  type KinConnectionsParams,
  type KinConnectionsTarget,
} from "./kinConnectionTarget";

type KinConnectionService = "github" | "social" | "pictures";
export type KinConnectionServiceParams = KinConnectionsParams & {
  readonly service: KinConnectionService;
};

const TITLE = {
  github: KIN_GITHUB_COPY.title,
  social: KIN_SOCIAL_COPY.title,
  pictures: KIN_PICTURES_COPY.title,
} as const;

/** GitHub, Social accounts or Pictures on a page of its own, opened from Connections. */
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
          {service === "github" ? (
            <KinGitHubSection params={params} target={target} />
          ) : service === "social" ? (
            <KinSocialSection params={params} target={target} />
          ) : (
            <KinPicturesSection target={target} />
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** One row each for GitHub, Social accounts and Pictures; their setup lives on their own pages. */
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
  const social = Option.getOrNull(AsyncResult.value(useAtomValue(kinClient.social(input))));
  const pictures = Option.getOrNull(AsyncResult.value(useAtomValue(kinClient.pictures(input))));
  const githubRow = github === null ? null : kinGitHubRow(github);
  const socialRows = social === null ? null : kinSocialRows(social);
  const picturesRows = pictures === null ? null : kinPicturesRows(pictures);
  const rows = [
    {
      service: "github",
      icon: "chevron.left.forwardslash.chevron.right",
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
    {
      service: "social",
      icon: "person.2",
      line:
        socialRows === null
          ? null
          : socialRows.length === 0
            ? notConnected
            : {
                label: socialRows.map((row) => row.title).join(", "),
                attention: socialRows.some((row) => row.tone === "error"),
              },
    },
    {
      service: "pictures",
      icon: "photo",
      line:
        picturesRows === null
          ? null
          : picturesRows.connected
            ? { label: picturesRows.usage, attention: false }
            : notConnected,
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
            icon={row.line?.attention === true ? "exclamationmark.triangle" : row.icon}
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
