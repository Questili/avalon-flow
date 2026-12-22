import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { AVALON_THIS_PHONE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { avalonHomeTabs } from "@t3tools/client-runtime/avalon/avalonJoin";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonPersonSeed } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { AVALON_MY_MAILBOX_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { avalonLeadAccounts } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  AuthProvidersManageScope,
  PROVIDER_DISPLAY_NAMES,
  sessionGrantsScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  avalonPhoneSettingsRows,
  avalonPhoneSettingsSections,
  type AvalonPhoneSettingsRow,
  type AvalonSettingsSection,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { Atom } from "effect/reactivity";
import { Fragment } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { ListRow } from "../../components/ui/ListRow";
import { avalonScheduled } from "./state/avalonScheduled";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonLanguageRow } from "./components/AvalonLanguageRow";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentServerConfig } from "../../state/entities";
import { environmentSession } from "../../state/session";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useSettingsPageBack } from "../settings/useSettingsPageBack";
import { useAvalonTab, avalonTabFoot } from "./components/AvalonTab";
import { AvalonBriefsSection } from "./AvalonBriefs";
import { AvalonMailRulesSettingsRow } from "./connections/AvalonMailRules";
import { AvalonRulesSettingsRow } from "./AvalonRulesScreen";
import { AvalonGetHelp } from "./AvalonGetHelp";
import { AvalonChatsSettleRows } from "./AvalonChatsSettleRows";
import { avalonClient } from "./state/avalonClient";
import { AvalonQuietHoursRows } from "./AvalonQuietHoursRows";
import { useAvalonIsHome } from "./state/avalonHome";
import { AvalonStopRows } from "./AvalonStopRows";
import { useAvalonConnectionLabel } from "./AvalonThisPhoneScreen";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { useAvalonInbox } from "./state/useAvalonInbox";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import { useForgetReplacedComputers, useAvalonLeaving } from "./state/useAvalonReconnect";
import { useAvalonTaskMenus } from "./state/useAvalonTaskMenus";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

const noSessionAtom = Atom.make(null);

/**
 * Settings where Avalon is the whole app, in the four groups web uses. This phone holds the
 * computers, other teams and each team's way out. Drawn as a tab of the Avalon home, or as a pushed
 * page where there is no dock.
 */
const COMPANY_ROWS: Partial<
  Record<
    AvalonPhoneSettingsRow,
    {
      readonly icon: "person.2" | "robot" | "brain" | "doc.text" | "server.rack";
      readonly route:
        | "AvalonTeam"
        | "AvalonAgents"
        | "AvalonMemory"
        | "AvalonCompany"
        | "AvalonHost";
      readonly title: string;
    }
  >
> = {
  team: { icon: "person.2", route: "AvalonTeam", title: AVALON_SETTINGS_PAGE_TITLES.team },
  agents: { icon: "robot", route: "AvalonAgents", title: AVALON_SETTINGS_PAGE_TITLES.agents },
  memory: { icon: "brain", route: "AvalonMemory", title: AVALON_SETTINGS_PAGE_TITLES.memory },
  company: { icon: "doc.text", route: "AvalonCompany", title: AVALON_SETTINGS_PAGE_TITLES.company },
  host: { icon: "server.rack", route: "AvalonHost", title: AVALON_SETTINGS_PAGE_TITLES.host },
};

export function useAvalonSettingsOverride() {
  return useAvalonIsHome() ? <AvalonSettings /> : undefined;
}

function AvalonSettingsBar({
  target,
  ...bar
}: AppBarProps & { readonly target: AvalonWorkTarget }) {
  const menus = useAvalonTaskMenus(target, "settings");
  return <AppBar {...bar} menus={menus} />;
}

export function AvalonSettings(props: {
  /** The coding app's Settings already holds environments, sign-out and the app's own pages. */
  readonly inCodingApp?: boolean;
}) {
  const inCodingApp = props.inCodingApp === true;
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const pushed = useRoute().name !== "Home";
  const settingsBack = useSettingsPageBack();
  const bottomClearance = useAvalonTab()?.bottomClearance ?? 0;
  const inbox = useAvalonInbox();
  const { leaving } = useAvalonLeaving();
  const host: AvalonHost =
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
  const { held: profiles } = useAvalonProfiles(
    host._tag === "host" ? host.environmentId : null,
    orgId,
  );
  const mine = profiles?.profiles.find((profile) => profile.personId === myPersonId) ?? null;
  const ownerLevel = useAvalonOwnerLevel(host._tag === "host" ? host.environmentId : null, session);
  // The pages below belong to whoever runs this Avalon: the owner or a co-owner.
  const company =
    host._tag === "host" && orgId !== null && ownerLevel
      ? { environmentId: host.environmentId, orgId }
      : null;
  const environmentId = host._tag === "host" ? host.environmentId : null;
  // The owner level, or a teammate an owner handed that thing, as web's Settings gates its pages.
  const rules = useAtomValue(avalonClient.memorySaveRules.permissionAtom(environmentId));
  const team = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const agents = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const companyPages = useAtomValue(avalonClient.companyRead.permissionAtom(environmentId));
  const checkIns = useAtomValue(avalonClient.checkInSave.permissionAtom(environmentId));
  const scheduled = useAtomValue(avalonScheduled.listRead.permissionAtom(environmentId));
  const here =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const attention = useAvalonComputerAttention(avalonClient, here);
  const rows = avalonPhoneSettingsRows({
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
  const hostState = useAvalonConnectionLabel(hostComputer?.connection ?? null);
  useForgetReplacedComputers(!inCodingApp);

  const phoneRow = (
    <SettingsRow
      labelWholeWords
      icon="iphone"
      label={AVALON_THIS_PHONE_COPY.title}
      valuePosition="below"
      {...(hostComputer === null
        ? {}
        : {
            value: probe?.orgs.orgs[0]?.name ?? hostComputer.label,
            valueEnd: ` · ${hostState}`,
          })}
      onPress={() => navigation.navigate("AvalonThisPhone")}
    />
  );
  // Off the host, how this phone connects is the first thing to see.
  const phone = <SettingsSection>{phoneRow}</SettingsSection>;
  const disconnected = hostComputer?.connection.phase !== "connected";
  const showSpaces = here !== null && avalonHomeTabs(session, ownerLevel).includes("work");
  const spacesRow = showSpaces ? (
    <SettingsRow
      labelWholeWords
      icon="square.grid.2x2"
      label={gt`Spaces`}
      onPress={() => navigation.navigate("AvalonBarPlaces", here)}
    />
  ) : null;
  const row = (page: AvalonPhoneSettingsRow) => {
    switch (page) {
      case "profile":
        return host._tag !== "host" || orgId === null || mine === null ? null : (
          <ListRow
            key={page}
            labelWholeWords
            leading={
              <AvalonAvatar
                avatar={{ kind: "person", seed: avalonPersonSeed(mine.personId) }}
                size="small"
              />
            }
            label={mine.displayName}
            onPress={() =>
              navigation.navigate("AvalonProfile", {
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
            label={AVALON_SETTINGS_PAGE_TITLES.notifications}
            onPress={() =>
              navigation.dispatch(CommonActions.navigate({ name: "AvalonNotifications" }))
            }
          />
        );
      case "mailbox":
        return host._tag !== "host" || orgId === null ? null : (
          <SettingsRow
            labelWholeWords
            key={page}
            icon="envelope"
            label={m(AVALON_MY_MAILBOX_COPY.title)}
            onPress={() =>
              navigation.navigate("AvalonMyMailbox", {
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
                label={AVALON_SETTINGS_PAGE_TITLES.appearance}
                onPress={() => navigation.navigate("AvalonAppearance")}
              />
            )}
            {inCodingApp ? null : <AvalonLanguageRow />}
          </Fragment>
        );
      // Stop is folded under Advanced with its confirm.
      case "stop":
        return null;
      default: {
        if (here === null) return null;
        if (page === "mailRules") return <AvalonMailRulesSettingsRow key={page} {...here} />;
        if (page === "rules") return <AvalonRulesSettingsRow key={page} {...here} />;
        if (page === "aiAccounts")
          return <AvalonAiAccountsRow key={page} environmentId={here.environmentId} />;
        const shown = COMPANY_ROWS[page];
        if (shown === undefined) return null;
        return (
          <SettingsRow
            labelWholeWords
            key={page}
            icon={shown.icon}
            label={m(shown.title)}
            {...(page === "host" && attention
              ? { value: m(AVALON_HOST_STATUS_COPY.attention), valuePosition: "below" }
              : {})}
            onPress={() => navigation.navigate(shown.route, here)}
          />
        );
      }
    }
  };
  // The phone's rows in three groups (Account, Team & Agents, Workspace) with rarer controls
  // tucked under one collapsible Advanced section at the bottom.
  const sections = avalonPhoneSettingsSections(rows);
  const extras = (section: AvalonSettingsSection) => {
    if (section === "workspace" && here !== null) {
      return (
        <AvalonBriefsSection {...here} checkIns={!scheduled && checkIns} personalOnly={scheduled} />
      );
    }
    return null;
  };
  const hasAdvanced =
    (here !== null && profiles !== null && myPersonId !== null) ||
    (here !== null && rows.company.includes("stop")) ||
    host._tag === "host" ||
    !disconnected;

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
      {here === null ? <AppBar {...bar} /> : <AvalonSettingsBar {...bar} target={here} />}
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: avalonTabFoot(bottomClearance),
            gap: 14,
          }}
        >
          {disconnected ? phone : null}
          {sections.map((section) => {
            const items = section.items.filter((page) => page !== "stop");
            const onlyMailRules =
              section.id === "workspace" &&
              !showSpaces &&
              items.length === 1 &&
              items[0] === "mailRules";
            return (
              <Fragment key={section.id}>
                {onlyMailRules ? (
                  here === null ? null : (
                    <AvalonMailRulesSettingsRow {...here} sectionTitle={m(section.title)} />
                  )
                ) : items.length === 0 && !(section.id === "workspace" && showSpaces) ? null : (
                  <SettingsSection title={m(section.title)}>
                    {section.id === "workspace" ? spacesRow : null}
                    {items.map(row)}
                  </SettingsSection>
                )}
                {extras(section.id)}
              </Fragment>
            );
          })}
          {hasAdvanced ? (
            <AvalonPageFold title={gt`Advanced`} summary={null}>
              {here !== null && profiles !== null && myPersonId !== null ? (
                <>
                  <AvalonQuietHoursRows {...here} profiles={profiles} personId={myPersonId} />
                  <AvalonChatsSettleRows {...here} profiles={profiles} personId={myPersonId} />
                </>
              ) : null}
              {here !== null && rows.company.includes("stop") ? <AvalonStopRows {...here} /> : null}
              {host._tag === "host" ? (
                <AvalonGetHelp environmentId={host.environmentId} orgId={orgId} />
              ) : null}
              {disconnected ? null : phone}
            </AvalonPageFold>
          ) : null}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** The AI accounts agents run on, and whether one is signed in, as the first agent's form checks. */
function AvalonAiAccountsRow(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(props.environmentId);
  const providers = config?.providers ?? null;
  const { signedIn, checking } = avalonLeadAccounts(
    providers,
    config?.settings.avalonNonClaudeAgents === true,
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
      label={gt`Providers`}
      {...(value === undefined ? {} : { value, valuePosition: "below" as const })}
      onPress={() => navigation.navigate("SettingsProviderAccounts")}
    />
  );
}

/** Avalon's page in the coding app's Settings; where Avalon is the whole app, its own Settings. */
export function AvalonSettingsScreen() {
  return <AvalonSettings inCodingApp={!useAvalonIsHome()} />;
}
