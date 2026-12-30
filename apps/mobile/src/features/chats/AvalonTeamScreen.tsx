import { useMessages } from "gt-react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_TEAM_COPY,
  AVALON_TEAM_ADD,
  AVALON_TEAM_GROUPS as GROUPS,
  AVALON_TEAM_LIST,
  AVALON_TEAM_LOAD_FAILED,
  AVALON_TEAM_ONLY_OWNER,
  AVALON_TEAM_SEARCH_FROM,
  AVALON_TEAM_TITLE,
  avalonTeamEntrySummary,
  avalonTeamGroups,
  avalonTeamSearch,
  avalonTeamView,
  type AvalonTeammate,
} from "@t3tools/client-runtime/avalon/avalonTeam";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonListBanner } from "./components/AvalonListBanner";
import { refreshAvalonTeam, useAvalonTeam, type AvalonTeamTarget } from "./state/useAvalonTeam";
import { avalonReadDisplay } from "./state/avalonFormLatch";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonFoldSection,
  AvalonGateView,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { AvalonReachListSection } from "./AvalonReachSections";

export type AvalonTeamParams = { readonly environmentId: string; readonly orgId: string };

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** The way in from the chat list, for the owner only. Its second line counts who has joined. */
export function AvalonTeamEntry(target: AvalonTeamTarget) {
  const navigation = useNavigation();
  const team = useAvalonTeam(target);
  // A failure with nothing read: the host refused, or is away and the page couldn't load either.
  if (!team.allowed || team.failed) return null;
  const summary = avalonTeamEntrySummary(team.list, team.ownerPersonId);
  return (
    <>
      <AvalonListBanner
        title={AVALON_TEAM_TITLE}
        summary={summary}
        symbol="person.2"
        accessibilityLabel={`${AVALON_TEAM_TITLE}. ${summary}`}
        accessibilityHint="Opens your team and its invite links"
        onPress={() => navigation.navigate("AvalonTeam", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** Who is on the team, whether each has joined, and the way to add someone. */
export function AvalonTeamScreen({ route }: StaticScreenProps<AvalonTeamParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={AVALON_TEAM_TITLE} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Open Team from your Avalon Flow chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <AvalonTeamBody environmentId={environmentId} orgId={orgId} />;
}

function AvalonTeamBody(target: AvalonTeamTarget) {
  const navigation = useNavigation();
  const team = useAvalonTeam(target);
  const { list, allowed } = team;
  const display = avalonReadDisplay({
    hasData: list !== null,
    failed: team.readFailed,
    link: team.link,
  });
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = () => {
    if (!allowed || refreshing) return;
    setRefreshing(true);
    void refreshAvalonTeam(target).finally(() => setRefreshing(false));
  };
  const add = () => navigation.navigate("AvalonInvite", target);
  const [query, setQuery] = useState("");
  const { environmentId, orgId } = target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the team again when this screen comes back to the front, so "Joined" is current after a link was sent
  useEffect(() => {
    if (!allowed) return;
    return navigation.addListener("focus", () => void refreshAvalonTeam({ environmentId, orgId }));
  }, [allowed, navigation, environmentId, orgId]);
  const m = useMessages();
  const rows = list === null ? [] : avalonTeamView(list, team.edits, team.ownerPersonId, m);
  const grouped = avalonTeamGroups(rows);
  const alone = list !== null && rows.every((row) => row.state === "you");
  const [invitesOpen, setInvitesOpen] = useState(false);
  const open = (row: AvalonTeammate) => {
    // They may have joined since this was read; their page then opens as their own.
    if (row.personId === null) void refreshAvalonTeam(target);
    // Your own row is your profile; there is no access of yours to manage.
    if (row.state === "you" && row.personId !== null)
      navigation.navigate("AvalonProfile", { ...target, personId: row.personId });
    else navigation.navigate("AvalonTeammate", { ...target, teammate: row.key });
  };
  const teamRows = (list: ReadonlyArray<AvalonTeammate>) =>
    list.map((row, index) => (
      <View key={row.key} className={index === 0 ? undefined : "border-t border-border-subtle"}>
        <AvalonTeamRow row={row} onPress={() => open(row)} />
      </View>
    ));
  // A long team gets a search in the bar; the list is already all here, so it filters in place.
  const searchable =
    list !== null && (grouped.people.length > AVALON_TEAM_SEARCH_FROM || query.trim() !== "");
  const shown = searchable ? avalonTeamSearch(grouped.people, query) : grouped.people;
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={AVALON_TEAM_TITLE}
        onBack={() => navigation.goBack()}
        {...(list === null
          ? {}
          : { refresh: { accessibilityLabel: "Refresh", onPress: team.refresh } })}
        {...(team.allowed && !alone
          ? {
              actions: [
                { accessibilityLabel: AVALON_TEAM_ADD, icon: "person.badge.plus", onPress: add },
              ],
            }
          : {})}
        {...(searchable
          ? {
              search: {
                placement: "top",
                compactToolbar: false,
                value: query,
                onChangeText: setQuery,
                placeholder: AVALON_TEAM_LIST.search,
                closeAccessibilityLabel: "Close search",
                clearAccessibilityLabel: "Clear search",
              },
            }
          : {})}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={
            allowed ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined
          }
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {team.gate !== null ? (
            <AvalonGateView
              gate={team.gate}
              refused={AVALON_TEAM_ONLY_OWNER}
              label={AVALON_TEAM_TITLE}
            />
          ) : list === null ? (
            display.kind === "failed" ? (
              <AvalonLoadFailed
                title={AVALON_TEAM_LOAD_FAILED}
                cause={team.failureCause}
                onRetry={team.refresh}
              />
            ) : display.kind === "offline" ? (
              <AvalonGateView
                gate="offline"
                refused={AVALON_TEAM_ONLY_OWNER}
                label={AVALON_TEAM_TITLE}
              />
            ) : (
              <View
                className="items-center py-6"
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel={AVALON_TEAM_COPY.loading}
              >
                <AppActivityIndicator />
              </View>
            )
          ) : alone ? (
            <>
              {display.kind === "ready" && display.stale ? (
                <AvalonWorkStaleNotice environmentId={environmentId} onRetry={team.refresh} />
              ) : null}
              <EmptyState
                variant="plain"
                title={GROUPS.aloneTitle}
                detail={GROUPS.aloneDetail}
                action={
                  <Button
                    tone="primary"
                    icon="person.badge.plus"
                    label={AVALON_TEAM_ADD}
                    onPress={add}
                  />
                }
              />
            </>
          ) : (
            <>
              {display.kind === "ready" && display.stale ? (
                <AvalonWorkStaleNotice environmentId={environmentId} onRetry={team.refresh} />
              ) : null}
              {team.edits.problem === null ? null : <ErrorBanner message={m(team.edits.problem)} />}
              {grouped.invited.length === 0 ? null : (
                <AvalonFoldSection
                  title={`${GROUPS.invited} · ${grouped.invited.length}`}
                  summary={null}
                  open={invitesOpen}
                  onOpenChange={setInvitesOpen}
                >
                  {teamRows(grouped.invited)}
                  {grouped.invited.length > AVALON_TEAM_SEARCH_FROM ? (
                    <View className="border-t border-border-subtle">
                      <ListActionRow
                        tone="accent"
                        label={GROUPS.hideInvites}
                        onPress={() => setInvitesOpen(false)}
                      />
                    </View>
                  ) : null}
                </AvalonFoldSection>
              )}
              <ListSection
                title={AVALON_TEAM_LIST.heading(grouped.people.length)}
                {...(searchable && query.trim() !== ""
                  ? {
                      footer:
                        shown.length === 0
                          ? AVALON_TEAM_LIST.noMatch
                          : AVALON_TEAM_LIST.matching(shown.length, grouped.people.length),
                    }
                  : {})}
              >
                {teamRows(shown)}
              </ListSection>
              <AvalonReachListSection environmentId={environmentId} orgId={orgId} />
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonTeamRow(props: { readonly row: AvalonTeammate; readonly onPress: () => void }) {
  const { row } = props;
  return (
    <ListRow
      label={row.name}
      description={[
        // Who they are, written one way on every row; how they stand only when it isn't simply here.
        row.line === "" ? row.detail : row.line,
        row.line !== "" && (row.state === "no_access" || row.state === "invited") ? row.detail : "",
        row.load,
      ]
        .filter((part) => part !== "")
        .join(" · ")}
      leading={<AvalonAvatar avatar={row.avatar} size="small" />}
      onPress={props.onPress}
    />
  );
}
