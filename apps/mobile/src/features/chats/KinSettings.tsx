import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { KIN_THIS_PHONE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { kinPersonSeed } from "@t3tools/client-runtime/kin/kinProfiles";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { kinLeadAccounts } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import {
  AuthProvidersManageScope,
  PROVIDER_DISPLAY_NAMES,
  sessionGrantsScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { useGT, useMessages } from "gt-react-native";
import {
  KIN_SET_UP_ON_COMPUTER,
  KIN_SETTINGS_PAGE_TITLES,
  KIN_SETTINGS_SECTIONS,
  KIN_SETTINGS_SECTION_TITLES,
  kinPhoneSettingsRows,
  kinPhoneSettingsSections,
  type KinPhoneSettingsRow,
  type KinSettingsSection,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { Atom } from "effect/reactivity";
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { kinScheduled } from "./state/kinScheduled";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinAvatar } from "./components/KinAvatar";
import { KinPageFold } from "./components/KinPageFold";
import { KinScrollView } from "./components/KinScrollView";
import { KinLanguageRow } from "./components/KinLanguageRow";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentServerConfig } from "../../state/entities";
import { environmentSession } from "../../state/session";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useSettingsPageBack } from "../settings/useSettingsPageBack";
import { useKinTab, kinTabFoot } from "./components/KinTab";
import { KinBriefsSection } from "./KinBriefs";
import { KinRulesSettingsRow } from "./KinRulesScreen";
import { kinClient } from "./state/kinClient";
import { useKinIsHome } from "./state/kinHome";
import { KinStopRows } from "./KinStopRows";
import { useKinConnectionLabel } from "./KinThisPhoneScreen";
import { useKinOwnerLevel } from "./state/kinChatOnly";
import { useKinInbox } from "./state/useKinInbox";
import { useKinProfiles } from "./state/useKinProfiles";
import { useForgetReplacedComputers, useKinLeaving } from "./state/useKinReconnect";

const noSessionAtom = Atom.make(null);

/**
 * Settings where Kin is the whole app, in the four groups web uses. This phone holds the
 * computers, other teams and each team's way out. Drawn as a tab of the Kin home, or as a pushed
 * page where there is no dock.
 */
const COMPANY_ROWS: Partial<
  Record<
    KinPhoneSettingsRow,
    {
      readonly icon: "person.2" | "robot" | "brain" | "doc.text" | "server.rack";
      readonly route: "KinTeam" | "KinAgents" | "KinMemory" | "KinCompany" | "KinHost";
      readonly title: string;
    }
  >
> = {
  team: { icon: "person.2", route: "KinTeam", title: KIN_SETTINGS_PAGE_TITLES.team },
  agents: { icon: "robot", route: "KinAgents", title: KIN_SETTINGS_PAGE_TITLES.agents },
  memory: { icon: "brain", route: "KinMemory", title: KIN_SETTINGS_PAGE_TITLES.memory },
  company: { icon: "doc.text", route: "KinCompany", title: KIN_SETTINGS_PAGE_TITLES.company },
  host: { icon: "server.rack", route: "KinHost", title: KIN_SETTINGS_PAGE_TITLES.host },
};

export function useKinSettingsOverride() {
  return useKinIsHome() ? <KinSettings /> : undefined;
}

export function KinSettings(props: {
  /** The coding app's Settings already holds environments, sign-out and the app's own pages. */
  readonly inCodingApp?: boolean;
}) {
  const inCodingApp = props.inCodingApp === true;
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const pushed = useRoute().name !== "Home";
  const settingsBack = useSettingsPageBack();
  const bottomClearance = useKinTab()?.bottomClearance ?? 0;
  const inbox = useKinInbox();
  const { leaving } = useKinLeaving();
  const host: KinHost =
    inbox.host._tag === "host" && leaving.includes(inbox.host.environmentId)
      ? { _tag: "none" }
      : inbox.host;
  const session = useAtomValue(
    host._tag === "host"
      ? environmentSession.sessionStateValueAtom(host.environmentId)
      : noSessionAtom,
  );
  const probe = host._tag === "host" && host.probe._tag === "ready" ? host.probe : null;
  const orgId = probe?.orgs.me[0]?.orgId ?? null;
  const myPersonId = probe?.orgs.me[0]?.personId ?? null;
  const { held: profiles } = useKinProfiles(
    host._tag === "host" ? host.environmentId : null,
    orgId,
  );
  const mine = profiles?.profiles.find((profile) => profile.personId === myPersonId) ?? null;
  const ownerLevel = useKinOwnerLevel(host._tag === "host" ? host.environmentId : null, session);
  // The pages below belong to whoever runs this Kin: the owner or a co-owner.
  const company =
    host._tag === "host" && orgId !== null && ownerLevel
      ? { environmentId: host.environmentId, orgId }
      : null;
  const environmentId = host._tag === "host" ? host.environmentId : null;
  // The owner level, or a teammate an owner handed that thing, as web's Settings gates its pages.
  const rules = useAtomValue(kinClient.memorySaveRules.permissionAtom(environmentId));
  const team = useAtomValue(kinClient.inviteCreate.permissionAtom(environmentId));
  const agents = useAtomValue(kinClient.leadCreate.permissionAtom(environmentId));
  const companyPages = useAtomValue(kinClient.companyRead.permissionAtom(environmentId));
  const checkIns = useAtomValue(kinClient.checkInSave.permissionAtom(environmentId));
  const scheduled = useAtomValue(kinScheduled.listRead.permissionAtom(environmentId));
  const here =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const attention = useKinComputerAttention(kinClient, here);
  const rows = kinPhoneSettingsRows({
    ownerLevel: company !== null,
    rules,
    team,
    agents,
    company: companyPages,
    // The coding app's own Settings already lists Providers.
    aiAccounts:
      !inCodingApp && session !== null && sessionGrantsScope(session, AuthProvidersManageScope),
  });
  const { environments } = useEnvironments();
  const hostComputer =
    host._tag === "host"
      ? (environments.find((one) => one.environmentId === host.environmentId) ?? null)
      : null;
  const hostState = useKinConnectionLabel(hostComputer?.connection ?? null);
  useForgetReplacedComputers(!inCodingApp);

  const phoneRow = (
    <SettingsRow
      labelWholeWords
      icon="iphone"
      label={KIN_THIS_PHONE_COPY.title}
      valuePosition="below"
      {...(hostComputer === null
        ? {}
        : {
            value: probe?.orgs.orgs[0]?.name ?? hostComputer.label,
            valueEnd: ` · ${hostState}`,
          })}
      onPress={() => navigation.navigate("KinThisPhone")}
    />
  );
  // Off the host, how this phone connects is the first thing to see.
  const phone = <SettingsSection>{phoneRow}</SettingsSection>;
  const disconnected = hostComputer?.connection.phase !== "connected";
  /** What a group opens with besides its own pages. */
  const first: Partial<Record<KinSettingsSection, ReactNode>> =
    here === null
      ? {}
      : {
          workspace: (
            <SettingsRow
              labelWholeWords
              icon="square.grid.2x2"
              label={m(KIN_GUIDE_COPY.allSpaces)}
              onPress={() => navigation.navigate("KinAllSpaces", here)}
            />
          ),
          ...(scheduled
            ? {
                teamAgents: (
                  <SettingsRow
                    labelWholeWords
                    icon="calendar.badge.clock"
                    label={m(KIN_SCHEDULED.title)}
                    onPress={() => navigation.navigate("KinScheduled", here)}
                  />
                ),
              }
            : {}),
        };
  const row = (page: KinPhoneSettingsRow) => {
    switch (page) {
      case "profile":
        return host._tag !== "host" || orgId === null || mine === null ? null : (
          <ListRow
            key={page}
            labelWholeWords
            leading={
              <KinAvatar
                avatar={{ kind: "person", seed: kinPersonSeed(mine.personId) }}
                size="small"
              />
            }
            label={mine.displayName}
            onPress={() =>
              navigation.navigate("KinProfile", {
                environmentId: host.environmentId,
                orgId,
                personId: mine.personId,
              })
            }
          />
        );
      case "notifications":
        return (
          <SettingsRow
            labelWholeWords
            key={page}
            icon="bell.badge"
            label={KIN_SETTINGS_PAGE_TITLES.notifications}
            onPress={() =>
              navigation.dispatch(CommonActions.navigate({ name: "KinNotifications" }))
            }
          />
        );
      case "mailbox":
        return host._tag !== "host" || orgId === null ? null : (
          <SettingsRow
            labelWholeWords
            key={page}
            icon="cable.connector"
            label={m(KIN_SETTINGS_PAGE_TITLES.connections)}
            onPress={() =>
              navigation.navigate("KinMyMailbox", {
                environmentId: host.environmentId,
                orgId,
              })
            }
          />
        );
      case "appearance":
        return (
          <Fragment key={page}>
            {inCodingApp ? null : (
              <SettingsRow
                labelWholeWords
                icon="paintbrush"
                label={KIN_SETTINGS_PAGE_TITLES.appearance}
                onPress={() => navigation.navigate("KinAppearance")}
              />
            )}
            {inCodingApp ? null : <KinLanguageRow />}
          </Fragment>
        );
      // Stop is folded under Advanced with its confirm.
      case "stop":
        return null;
      default: {
        if (here === null) return null;
        if (page === "rules") return <KinRulesSettingsRow key={page} {...here} />;
        if (page === "aiAccounts")
          return <KinAiAccountsRow key={page} environmentId={here.environmentId} />;
        const shown = COMPANY_ROWS[page];
        if (shown === undefined) return null;
        return (
          <SettingsRow
            labelWholeWords
            key={page}
            icon={shown.icon}
            label={m(shown.title)}
            {...(page === "host" && attention
              ? { value: m(KIN_HOST_STATUS_COPY.attention), valuePosition: "below" }
              : {})}
            onPress={() => navigation.navigate(shown.route, here)}
          />
        );
      }
    }
  };
  // The phone's rows in three groups (Account, Team & Agents, Workspace), top-level Help & guides,
  // and rarer system controls tucked under Advanced.
  const sections = kinPhoneSettingsSections(rows);
  const extras = (section: KinSettingsSection) => {
    if (section === "teamAgents" && here !== null) {
      return (
        <KinBriefsSection {...here} checkIns={!scheduled && checkIns} personalOnly={scheduled} />
      );
    }
    if (section === "workspace" && company !== null) {
      return (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {m(KIN_SET_UP_ON_COMPUTER.line)}
        </Text>
      );
    }
    return null;
  };
  const hasAdvanced = (here !== null && rows.company.includes("stop")) || !disconnected;

  const bar = {
    title: inCodingApp ? "Avalon Flow" : gt({ context: "page title, app settings" })`Settings`,
    ...(inCodingApp
      ? settingsBack === undefined
        ? {}
        : { onBack: settingsBack }
      : pushed
        ? { onBack: () => navigation.goBack() }
        : {}),
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar {...bar} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: kinTabFoot(bottomClearance),
            gap: 14,
          }}
        >
          {disconnected ? phone : null}
          {KIN_SETTINGS_SECTIONS.map((id) => {
            const section = sections.find((one) => one.id === id);
            const items = section?.items.filter((page) => page !== "stop") ?? [];
            return (
              <Fragment key={id}>
                {items.length === 0 && first[id] === undefined ? null : (
                  <SettingsSection title={m(KIN_SETTINGS_SECTION_TITLES[id])}>
                    {first[id]}
                    {items.map(row)}
                  </SettingsSection>
                )}
                {section === undefined ? null : extras(id)}
              </Fragment>
            );
          })}
          <SettingsSection>
            <SettingsRow
              labelWholeWords
              icon="questionmark.bubble"
              label={m(KIN_GUIDE_COPY.helpAndGuides)}
              onPress={() =>
                navigation.navigate("KinGuides", {
                  ...(here === null ? {} : here),
                })
              }
            />
          </SettingsSection>
          {hasAdvanced ? (
            <KinPageFold title={gt`Advanced`} summary={null}>
              {here !== null && rows.company.includes("stop") ? <KinStopRows {...here} /> : null}
              {disconnected ? null : phone}
            </KinPageFold>
          ) : null}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** The AI accounts agents run on, and whether one is signed in, as the first agent's form checks. */
function KinAiAccountsRow(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(props.environmentId);
  const providers = config?.providers ?? null;
  const { signedIn, checking } = kinLeadAccounts(
    providers,
    config?.settings.kinNonClaudeAgents === true,
  );
  const names = (providers ?? [])
    .filter((provider) => signedIn.has(provider.instanceId))
    .map(
      (provider) =>
        provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver,
    )
    .join(", ");
  const value =
    names !== "" ? gt`${{ names }} signed in` : checking ? undefined : gt`Not signed in`;
  return (
    <SettingsRow
      labelWholeWords
      icon="person.crop.circle"
      label={m(KIN_GUIDE_COPY.aiAccounts)}
      {...(value === undefined ? {} : { value, valuePosition: "below" as const })}
      onPress={() => navigation.navigate("SettingsProviderAccounts")}
    />
  );
}

/** Kin's page in the coding app's Settings; where Kin is the whole app, its own Settings. */
export function KinSettingsScreen() {
  return <KinSettings inCodingApp={!useKinIsHome()} />;
}
