import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { avalonActiveDevices } from "@t3tools/client-runtime/avalon/avalonDevices";
import { AVALON_THIS_PHONE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonPersonSeed } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { avalonLeadAccounts } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AuthProvidersManageScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { useGT, useMessages } from "gt-react-native";
import {
  AVALON_APPEARANCE_MODES,
  AVALON_SET_UP_ON_COMPUTER,
  AVALON_SETTINGS_PAGE_TITLES,
  avalonPhoneSettingsRows,
  type AvalonPhoneSettingsRow,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Fragment } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { avalonScheduled } from "./state/avalonScheduled";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonLanguageRow } from "./components/AvalonLanguageRow";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentServerConfig } from "../../state/entities";
import { environmentSession } from "../../state/session";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { useSettingsPageBack } from "../settings/useSettingsPageBack";
import { useAvalonTab, avalonTabFoot } from "./components/AvalonTab";
import { AvalonRulesSettingsRow } from "./AvalonRulesScreen";
import { avalonConnectionsRoute } from "./avalonGuideRoutes";
import { avalonPhoneSettingsGroups, type AvalonPhoneSettingsItem } from "./avalonPhoneSettings";
import { avalonClient } from "./state/avalonClient";
import { useAvalonIsHome } from "./state/avalonHome";
import { AvalonStopRows } from "./AvalonStopRows";
import { useAvalonConnectionLabel } from "./AvalonThisPhoneScreen";
import { useAvalonOwnerLevel } from "./state/avalonChatOnly";
import { useAvalonInbox } from "./state/useAvalonInbox";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import { useForgetReplacedComputers, useAvalonLeaving } from "./state/useAvalonReconnect";

const noSessionAtom = Atom.make(null);
const noDevicesAtom = Atom.make(AsyncResult.initial<never, never>());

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
  const managesConnections = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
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
  const { themeMode } = useAppearancePreferences();
  const mode = AVALON_APPEARANCE_MODES.find((one) => one.mode === themeMode);
  const devices = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        here === null || myPersonId === null
          ? noDevicesAtom
          : avalonClient.devices({
              environmentId: here.environmentId,
              input: { orgId: here.orgId, personId: myPersonId },
            }),
      ),
    ),
  );
  const nowMs = useNowMinuteMs();
  const deviceCount = devices === null ? null : avalonActiveDevices(devices.devices, nowMs).length;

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
  const disconnected = hostComputer?.connection.phase !== "connected";
  const row = (page: AvalonPhoneSettingsItem) => {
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
      case "devices":
        return here === null || myPersonId === null ? null : (
          <SettingsRow
            key={page}
            labelWholeWords
            icon="laptopcomputer"
            label={m(AVALON_SETTINGS_PAGE_TITLES.devices)}
            {...(deviceCount === null
              ? {}
              : { value: String(deviceCount), valuePosition: "trailing" })}
            onPress={() => navigation.navigate("AvalonDevices", { ...here, personId: myPersonId })}
          />
        );
      case "thisPhone":
        return <Fragment key={page}>{phoneRow}</Fragment>;
      case "notifications":
        return (
          <SettingsRow
            labelWholeWords
            key={page}
            icon="calendar.badge.clock"
            label={m(AVALON_SETTINGS_PAGE_TITLES.notifications)}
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
            icon="cable.connector"
            label={m(AVALON_SETTINGS_PAGE_TITLES.connections)}
            onPress={() =>
              navigation.navigate(avalonConnectionsRoute(ownerLevel || managesConnections), {
                environmentId: host.environmentId,
                orgId,
              })
            }
          />
        );
      case "spacesAndBar":
        return here === null ? null : (
          <SettingsRow
            key={page}
            labelWholeWords
            icon="square.grid.2x2"
            label={m(AVALON_GUIDE_COPY.spacesAndBar)}
            onPress={() => navigation.navigate("AvalonAllSpaces", here)}
          />
        );
      case "scheduled":
        return here === null || !scheduled ? null : (
          <SettingsRow
            key={page}
            labelWholeWords
            icon="calendar.badge.clock"
            label={m(AVALON_SCHEDULED.title)}
            onPress={() => navigation.navigate("AvalonScheduled", here)}
          />
        );
      case "guides":
        return (
          <SettingsRow
            key={page}
            labelWholeWords
            icon="questionmark.bubble"
            label={m(AVALON_GUIDE_COPY.helpAndGuides)}
            onPress={() =>
              navigation.navigate("AvalonGuides", {
                ...(here === null ? {} : here),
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
                label={gt`Appearance`}
                {...(mode === undefined ? {} : { value: m(mode.label), valuePosition: "trailing" })}
                onPress={() => navigation.navigate("AvalonAppearance")}
              />
            )}
            {inCodingApp ? null : <AvalonLanguageRow />}
          </Fragment>
        );
      default: {
        if (here === null) return null;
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
  // Align mobile Settings with Web's four groups (You, Company, Agents, System),
  // with rarer system controls tucked under Advanced.
  const groups = avalonPhoneSettingsGroups({
    rows,
    hasHost: here !== null,
    hasProfile: mine !== null,
    hasAppearance: !inCodingApp,
    hasScheduled: scheduled,
    connected: !disconnected,
  });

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
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: avalonTabFoot(bottomClearance),
            gap: 14,
          }}
        >
          {/* Off the host, how this phone connects is the first thing to see. */}
          {disconnected ? <SettingsSection>{phoneRow}</SettingsSection> : null}
          {groups.map((group) => (
            <Fragment key={group.id}>
              <SettingsSection title={m(group.title)}>{group.items.map(row)}</SettingsSection>
              {group.id === "agents" && company !== null ? (
                <Text textRole="footnote" className="px-4 text-foreground-muted">
                  {m(AVALON_SET_UP_ON_COMPUTER.line)}
                </Text>
              ) : null}
            </Fragment>
          ))}
          {here !== null && rows.company.includes("stop") ? (
            <AvalonPageFold title={gt`Advanced`} summary={null}>
              <AvalonStopRows {...here} />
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
  const m = useMessages();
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
      label={m(AVALON_GUIDE_COPY.aiAccounts)}
      {...(value === undefined ? {} : { value, valuePosition: "below" as const })}
      onPress={() => navigation.navigate("SettingsProviderAccounts")}
    />
  );
}

/** Avalon's page in the coding app's Settings; where Avalon is the whole app, its own Settings. */
export function AvalonSettingsScreen() {
  return <AvalonSettings inCodingApp={!useAvalonIsHome()} />;
}
