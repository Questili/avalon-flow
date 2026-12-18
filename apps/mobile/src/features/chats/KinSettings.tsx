import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { KIN_THIS_PHONE_COPY } from "@t3tools/client-runtime/kin/kinDevice";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, useRoute } from "@react-navigation/native";
import { kinHomeTabs } from "@t3tools/client-runtime/kin/kinJoin";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_PROFILE_COPY } from "@t3tools/client-runtime/kin/kinProfiles";
import { KIN_MY_MAILBOX_COPY } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_OWN_CONNECTIONS_COPY } from "@t3tools/client-runtime/kin/kinOwnConnections";
import { kinLeadAccounts } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import {
  AuthProvidersManageScope,
  PROVIDER_DISPLAY_NAMES,
  sessionGrantsScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import {
  KIN_NOTIFICATIONS_OPENS,
  KIN_SETTINGS_PAGE_TITLES,
  kinPhoneSettingsRows,
  type KinPhoneSettingsRow,
} from "@t3tools/client-runtime/kin/kinNavigation";
import { Atom } from "effect/reactivity";
import { Fragment } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { kinScheduled } from "./state/kinScheduled";
import { ScreenContent } from "../../components/ui/ScreenContent";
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
import { KinDeveloperSettings } from "./KinDeveloperScreen";
import { KinMailRulesSettingsRow } from "./connections/KinMailRules";
import { KinRulesSettingsRow } from "./KinRulesScreen";
import { KinDealsSettingsRow } from "./KinDealsSettings";
import { KinGetHelp } from "./KinGetHelp";
import { KinChatsSettleRows } from "./KinChatsSettleRows";
import { kinClient } from "./state/kinClient";
import { KinQuietHoursRows } from "./KinQuietHoursRows";
import { useKinIsHome } from "./state/kinHome";
import { openKinNotificationSettings } from "./notifications/installKinNotifications";
import { KIN_WATCH_HISTORY } from "./kinOnlyCopy";
import { KinStopRows } from "./KinStopRows";
import { useKinConnectionLabel } from "./KinThisPhoneScreen";
import { useKinOwnerLevel } from "./state/kinChatOnly";
import { useKinInbox } from "./state/useKinInbox";
import { useKinProfiles } from "./state/useKinProfiles";
import { useForgetReplacedComputers, useKinLeaving } from "./state/useKinReconnect";
import { useKinTaskMenus } from "./state/useKinTaskMenus";
import type { KinWorkTarget } from "./state/useKinWork";

const noSessionAtom = Atom.make(null);

/**
 * Settings where Kin is the whole app: what is used in the day. Set-up pages are on the computer,
 * and one line says so; This phone holds the computers, other teams and each team's way out.
 * Drawn as a tab of the Kin home, or as a pushed page where there is no dock.
 */
const COMPANY_ROWS: Partial<
  Record<
    KinPhoneSettingsRow,
    {
      readonly icon:
        | "person.2"
        | "robot"
        | "brain"
        | "doc.text"
        | "square.grid.2x2"
        | "eye"
        | "server.rack";
      readonly route:
        | "KinTeam"
        | "KinAgents"
        | "KinMemory"
        | "KinCompany"
        | "KinSections"
        | "KinWatchLog"
        | "KinHost";
      readonly title: string;
    }
  >
> = {
  team: { icon: "person.2", route: "KinTeam", title: KIN_SETTINGS_PAGE_TITLES.team },
  agents: { icon: "robot", route: "KinAgents", title: KIN_SETTINGS_PAGE_TITLES.agents },
  memory: { icon: "brain", route: "KinMemory", title: KIN_SETTINGS_PAGE_TITLES.memory },
  company: { icon: "doc.text", route: "KinCompany", title: KIN_SETTINGS_PAGE_TITLES.company },
  sections: {
    icon: "square.grid.2x2",
    route: "KinSections",
    title: KIN_SETTINGS_PAGE_TITLES.sections,
  },
  watches: { icon: "eye", route: "KinWatchLog", title: KIN_WATCH_HISTORY },
  host: { icon: "server.rack", route: "KinHost", title: KIN_SETTINGS_PAGE_TITLES.host },
};

export function useKinSettingsOverride() {
  return useKinIsHome() ? <KinSettings /> : undefined;
}

function KinSettingsBar({ target, ...bar }: AppBarProps & { readonly target: KinWorkTarget }) {
  const menus = useKinTaskMenus(target, "settings");
  return <AppBar {...bar} menus={menus} />;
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
  // What Kin checked is everyone's: a teammate's holds the watches on their own things.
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

  const phone = (
    <SettingsSection>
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
    </SettingsSection>
  );
  const disconnected = hostComputer?.connection.phase !== "connected";
  const companySection = (title: string, pages: ReadonlyArray<KinPhoneSettingsRow>) => {
    const shown = pages.filter((page) => rows.company.includes(page));
    if (here === null || shown.length === 0) return null;
    return (
      <SettingsSection title={title}>
        {shown.map((page) => {
          if (page === "mailRules") return <KinMailRulesSettingsRow key={page} {...here} />;
          if (page === "rules") return <KinRulesSettingsRow key={page} {...here} />;
          if (page === "deals") return <KinDealsSettingsRow key={page} {...here} />;
          if (page === "aiAccounts")
            return <KinAiAccountsRow key={page} environmentId={here.environmentId} />;
          const row = COMPANY_ROWS[page];
          if (row === undefined) return null;
          return (
            <SettingsRow
              labelWholeWords
              key={page}
              icon={row.icon}
              label={m(row.title)}
              {...(page === "host" && attention
                ? { value: m(KIN_HOST_STATUS_COPY.attention), valuePosition: "below" }
                : {})}
              onPress={() => navigation.navigate(row.route, here)}
            />
          );
        })}
      </SettingsSection>
    );
  };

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
      {here === null ? <AppBar {...bar} /> : <KinSettingsBar {...bar} target={here} />}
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
          <SettingsSection title={gt({ context: "settings section about the viewer" })`You`}>
            {rows.you.map((page) => {
              switch (page) {
                case "profile":
                  return host._tag !== "host" || orgId === null || mine === null ? null : (
                    <SettingsRow
                      key={page}
                      labelWholeWords
                      icon="person.crop.circle"
                      label={mine.displayName}
                      value={KIN_PROFILE_COPY.mine}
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
                      value={KIN_NOTIFICATIONS_OPENS}
                      valuePosition="below"
                      onPress={() => void openKinNotificationSettings()}
                    />
                  );
                case "mailbox":
                  return host._tag !== "host" || orgId === null ? null : (
                    <SettingsRow
                      labelWholeWords
                      key={page}
                      icon="envelope"
                      label={m(KIN_MY_MAILBOX_COPY.title)}
                      value={m(KIN_OWN_CONNECTIONS_COPY.title)}
                      valuePosition="below"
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
                      {here !== null && kinHomeTabs(session, ownerLevel).includes("work") ? (
                        <SettingsRow
                          labelWholeWords
                          icon="square.grid.2x2"
                          label={gt`Spaces`}
                          onPress={() => navigation.navigate("KinBarPlaces", here)}
                        />
                      ) : null}
                      {inCodingApp ? null : <KinLanguageRow />}
                    </Fragment>
                  );
                default:
                  return null;
              }
            })}
          </SettingsSection>
          {host._tag !== "host" ||
          orgId === null ||
          profiles === null ||
          myPersonId === null ? null : (
            <>
              <KinQuietHoursRows
                environmentId={host.environmentId}
                orgId={orgId}
                profiles={profiles}
                personId={myPersonId}
              />
              <KinChatsSettleRows
                environmentId={host.environmentId}
                orgId={orgId}
                profiles={profiles}
                personId={myPersonId}
              />
            </>
          )}
          {host._tag !== "host" || orgId === null ? null : (
            <KinBriefsSection
              environmentId={host.environmentId}
              orgId={orgId}
              checkIns={!scheduled && checkIns}
              personalOnly={scheduled}
            />
          )}
          {disconnected ? null : phone}
          {companySection(gt({ context: "settings section about the company" })`Company`, [
            "team",
            "company",
            "sections",
            "deals",
          ])}
          {companySection(gt`Agents & automation`, [
            "agents",
            "aiAccounts",
            "rules",
            "memory",
            "mailRules",
          ])}
          {companySection(gt`Activity`, ["watches", "host"])}
          {here !== null && rows.company.includes("stop") ? <KinStopRows {...here} /> : null}
          {host._tag === "host" ? (
            <KinGetHelp environmentId={host.environmentId} orgId={orgId} />
          ) : null}
          {company === null ? null : <KinDeveloperSettings {...company} />}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** The AI accounts agents run on, and whether one is signed in, as the first agent's form checks. */
function KinAiAccountsRow(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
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
      label={gt`Providers`}
      {...(value === undefined ? {} : { value, valuePosition: "below" as const })}
      onPress={() => navigation.navigate("SettingsProviderAccounts")}
    />
  );
}

/** Kin's page in the coding app's Settings; where Kin is the whole app, its own Settings. */
export function KinSettingsScreen() {
  return <KinSettings inCodingApp={!useKinIsHome()} />;
}
