import { kinComputerNoticeId, kinNoticesOnlyChat } from "@t3tools/contracts";
import { KIN_MY_MAILBOX_COPY } from "@t3tools/client-runtime/kin/kinConnections";
import { KIN_WAITING_TITLE } from "@t3tools/client-runtime/kin/kinInboxModel";
import { KIN_RULES_COPY } from "@t3tools/client-runtime/kin/kinRules";
import { createNativeStackScreen } from "@react-navigation/native-stack";
import type { StaticScreenProps } from "@react-navigation/native";

import { pageRoute, sheetRoute } from "../layout/route-options";
import { KinEngineColumnScreen } from "./engine/KinEngineColumnScreen";
import { KinEngineFormScreen } from "./engine/KinEngineFormScreen";
import { KinEngineHistoryScreen } from "./engine/KinEngineHistoryScreen";
import { KinEngineManageScreen } from "./engine/govern/KinEngineManageScreen";
import { KinEngineImportToScreen } from "./engine/KinEngineImportToScreen";
import { useImportFromViewer } from "./engine/useImportFromViewer";
import { KinEngineImportScreen } from "./engine/KinEngineImportScreen";
import { KinEngineNewScreen, KinEngineStarterScreen } from "./engine/KinEngineNewScreen";
import { KinEngineScreen } from "./engine/KinEngineScreen";
import { KinAgentsScreen } from "./KinAgentsScreen";
import { KinAllSpacesScreen } from "./KinAllSpacesSheet";
import { KinRecordLandingScreen } from "./KinRecordLanding";
import { KinSearchScreen } from "./KinSearchScreen";
import { KinAppearanceScreen } from "./KinAppearanceScreen";
import { KinGuidesScreen } from "./KinGuidesScreen";
import { KinChatScreen } from "./KinChatScreen";
import { KinChatsScreen, KinCompanyChatsScreen } from "./KinChatsScreen";
import { KinBillSenderAddScreen } from "./KinBillSenders";
import { KinCompanyScreen } from "./KinCompanyScreen";
import { KinCompanyFormScreen } from "./KinCompanyForm";
import { KinWorkdaysFormScreen } from "./KinWorkdays";
import { KinHostScreen } from "./KinHostScreen";
import { KinScheduledItemScreen, KinScheduledScreen } from "./KinScheduledScreen";
import {
  KinConnectionAddScreen,
  KinConnectionEditScreen,
} from "./connections/KinConnectionFormScreens";
import { KinConnectionScreen } from "./connections/KinConnectionScreen";
import { KinConnectionServiceScreen } from "./connections/KinConnectionServiceScreen";
import { KinConnectionsScreen } from "./connections/KinConnectionsScreen";
import { KinMailRuleScreen, KinMailRulesScreen } from "./connections/KinMailRules";
import { KinMyMailboxScreen } from "./connections/KinMyMailboxScreen";
import {
  KinOwnConnectionAddScreen,
  KinOwnConnectionKeyScreen,
} from "./connections/KinOwnConnections";
import { KinGitHubConnectScreen } from "./connections/KinGitHubConnect";
import { KinFileMoveScreen, KinFileNameScreen } from "./KinFileSheets";
import { KinFilesScreen } from "./KinFilesScreen";
import { KinFileScreen } from "./KinFileScreen";
import { KinDocScreen } from "./KinDocScreen";
import { KinDocChangesScreen, KinDocHistoryScreen } from "./KinDocVersionScreens";
import { KinGroupFormScreen } from "./KinGroupFormScreen";
import { KinPeoplePickScreen } from "./KinPeoplePickScreen";
import { KinGroupScreen } from "./KinGroupScreen";
import { KinLeadFormScreen } from "./KinLeadFormScreen";
import { KinLeadScreen } from "./KinLeadScreen";
import { KinMemoryScreen } from "./KinMemoryScreen";
import { KinRulesScreen } from "./KinRulesScreen";
import { KinNotificationsScreen } from "./KinNotificationsScreen";
import { KinSettingsScreen } from "./KinSettings";
import { KinThisPhoneScreen } from "./KinThisPhoneScreen";
import { KinBriefFormScreen } from "./KinBriefs";
import { KinCheckInFormScreen } from "./KinCheckIns";
import { KinInviteScreen } from "./KinInviteScreen";
import { KinBillFixScreen } from "./KinBillFixScreen";
import { KinBillsAddScreen, KinBillsScreen } from "./KinBills";
import { KinSharedFileScreen } from "./KinSharedFileScreen";
import { KinJoinScreen } from "./KinJoinScreen";
import { KinRecoverScreen } from "./KinRecoverScreen";
import { KinTeamScreen } from "./KinTeamScreen";
import { KinBellScreen } from "./KinBellScreen";
import { KinDevicesScreen } from "./KinDevicesScreen";
import { KinProfileEditScreen, KinProfileScreen } from "./KinProfileScreen";
import { KinTeammateScreen } from "./KinTeammateScreen";
import { KinWaitingScreen } from "./KinWaitingScreen";
import { setKinViewerActions } from "../../lib/kinViewerActions";

setKinViewerActions(useImportFromViewer);

/** Previously delivered links can name the notices router, its former group sheet or a DM event. */
function ChatRoute(props: Parameters<typeof KinChatScreen>[0]) {
  const { params } = props.route;
  return kinNoticesOnlyChat(params) || kinComputerNoticeId(params.message) ? (
    <KinHostScreen route={props.route} />
  ) : (
    <KinChatScreen {...props} />
  );
}

function GroupRoute(props: Parameters<typeof KinGroupScreen>[0]) {
  return kinNoticesOnlyChat(props.route.params) ? (
    <KinHostScreen route={props.route} />
  ) : (
    <KinGroupScreen {...props} />
  );
}

function EngineDraftRoute(
  props: StaticScreenProps<{
    readonly environmentId: string;
    readonly orgId: string;
    readonly draft: string;
    readonly screen?: string;
    readonly record?: string;
  }>,
) {
  const { draft, ...rest } = props.route.params;
  return (
    <KinEngineScreen
      route={{ ...props.route, params: { ...rest, space: draft, draft } } as never}
    />
  );
}

/** Kin's root-stack routes, added by `lib/kinOnlyStackNavigator`. Kin files must never import `Stack.tsx`. */
export const KIN_SCREENS = {
  KinChats: createNativeStackScreen({
    screen: KinChatsScreen,
    linking: "kin",
    options: pageRoute({ title: "Avalon Flow" }),
  }),
  // A Settings page: the name puts it in the Settings tab, beside the list on wide layouts.
  SettingsKin: createNativeStackScreen({
    screen: KinSettingsScreen,
    linking: "settings/kin",
    options: pageRoute({ title: "Avalon Flow", itemStyle: "standard" }),
  }),
  KinThisPhone: createNativeStackScreen({
    screen: KinThisPhoneScreen,
    options: pageRoute({ title: "This phone" }),
  }),
  KinAppearance: createNativeStackScreen({
    screen: KinAppearanceScreen,
    options: pageRoute({ title: "Appearance" }),
  }),
  KinNotifications: createNativeStackScreen({
    screen: KinNotificationsScreen,
    options: pageRoute(),
  }),
  KinGuides: createNativeStackScreen({
    screen: KinGuidesScreen,
    options: pageRoute(),
  }),
  KinAllSpaces: createNativeStackScreen({
    screen: KinAllSpacesScreen,
    // The addresses the fixed screens had, which are Spaces now.
    linking: {
      path: "kin/:environmentId/:orgId/spaces",
      alias: [
        "kin/:environmentId/:orgId/work",
        "kin/:environmentId/:orgId/lists",
        "kin/:environmentId/:orgId/lists/:list",
        "kin/:environmentId/:orgId/dates",
        "kin/:environmentId/:orgId/subscriptions",
        "kin/:environmentId/:orgId/space/:space",
        "kin/:environmentId/:orgId/settings/bar",
        "kin/:environmentId/:orgId/settings/deals",
        "kin/:environmentId/:orgId/settings/sections",
        "kin/:environmentId/:orgId/numbers",
        "kin/:environmentId/:orgId/numbers/:number",
      ],
    },
    options: sheetRoute({ detent: 0.75 }),
  }),
  KinEngine: createNativeStackScreen({
    screen: KinEngineScreen,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:space",
      alias: ["kin/:environmentId/:orgId/app/:space"],
    },
    options: pageRoute(),
  }),
  // Its own route: a link followed from a record would turn that screen into the Space's page, and
  // iOS leaves the search field blank on a bar that opened without one.
  KinEngineRecord: createNativeStackScreen({
    screen: KinEngineScreen,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:space/records/:record",
      alias: ["kin/:environmentId/:orgId/app/:space/records/:record"],
    },
    options: pageRoute(),
  }),
  KinEngineDraft: createNativeStackScreen({
    screen: EngineDraftRoute,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:draft/draft",
      alias: ["kin/:environmentId/:orgId/app/:draft/draft"],
    },
    options: pageRoute(),
  }),
  // A link that names a record alone, by its number or the key it had before Spaces.
  KinRecordLanding: createNativeStackScreen({
    screen: KinRecordLandingScreen,
    linking: {
      path: "kin/:environmentId/:orgId/records/:key",
      alias: [
        "kin/:environmentId/:orgId/records/:kind/:key",
        "kin/:environmentId/:orgId/work/:key",
        "kin/:environmentId/:orgId/clients/:key",
        "kin/:environmentId/:orgId/projects/:key",
        "kin/:environmentId/:orgId/deals/:key",
      ],
    },
    options: pageRoute(),
  }),
  KinEngineNew: createNativeStackScreen({
    screen: KinEngineNewScreen,
    options: pageRoute(),
  }),
  KinEngineStarter: createNativeStackScreen({
    screen: KinEngineStarterScreen,
    options: pageRoute(),
  }),
  KinEngineImport: createNativeStackScreen({
    screen: KinEngineImportScreen,
    options: pageRoute(),
  }),
  KinEngineImportTo: createNativeStackScreen({
    screen: KinEngineImportToScreen,
    options: pageRoute(),
  }),
  KinEngineHistory: createNativeStackScreen({
    screen: KinEngineHistoryScreen,
    options: pageRoute(),
  }),
  KinEngineColumn: createNativeStackScreen({
    screen: KinEngineColumnScreen,
    options: pageRoute(),
  }),
  KinEngineForm: createNativeStackScreen({
    screen: KinEngineFormScreen,
    options: sheetRoute({ detent: 0.75, androidFit: true }),
  }),
  KinEngineManage: createNativeStackScreen({
    screen: KinEngineManageScreen,
    linking: "kin/:environmentId/:orgId/app/:space/manage",
    options: pageRoute(),
  }),
  KinWaiting: createNativeStackScreen({
    screen: KinWaitingScreen,
    linking: {
      path: "kin/:environmentId/:orgId/waiting",
      alias: ["kin/waiting"],
    },
    options: pageRoute({ title: KIN_WAITING_TITLE }),
  }),
  KinBell: createNativeStackScreen({
    screen: KinBellScreen,
    linking: "kin/:environmentId/:orgId/bell",
    options: pageRoute(),
  }),
  KinMemory: createNativeStackScreen({
    screen: KinMemoryScreen,
    linking: "kin/:environmentId/:orgId/memory",
    options: pageRoute({ title: "Memory" }),
  }),
  KinRules: createNativeStackScreen({
    screen: KinRulesScreen,
    linking: "kin/:environmentId/:orgId/rules",
    options: pageRoute({ title: KIN_RULES_COPY.title }),
  }),
  KinBillFix: createNativeStackScreen({
    screen: KinBillFixScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinBillsAdd: createNativeStackScreen({
    screen: KinBillsAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinSharedFile: createNativeStackScreen({
    screen: KinSharedFileScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinBills: createNativeStackScreen({
    screen: KinBillsScreen,
    linking: "kin/:environmentId/:orgId/bills",
    options: pageRoute({ title: "Bills added" }),
  }),
  KinCompany: createNativeStackScreen({
    screen: KinCompanyScreen,
    linking: "kin/:environmentId/:orgId/company",
    options: pageRoute({ title: "Company details" }),
  }),
  KinCompanyForm: createNativeStackScreen({
    screen: KinCompanyFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinWorkdaysForm: createNativeStackScreen({
    screen: KinWorkdaysFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinBillSenderAdd: createNativeStackScreen({
    screen: KinBillSenderAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinHost: createNativeStackScreen({
    screen: KinHostScreen,
    linking: "kin/:environmentId/:orgId/host",
    options: pageRoute({ title: "Avalon Flow's computer" }),
  }),
  KinConnections: createNativeStackScreen({
    screen: KinConnectionsScreen,
    linking: "kin/:environmentId/:orgId/connections",
    options: pageRoute({ title: "Connections" }),
  }),
  KinMyMailbox: createNativeStackScreen({
    screen: KinMyMailboxScreen,
    linking: "kin/:environmentId/:orgId/mailbox",
    options: pageRoute({ title: KIN_MY_MAILBOX_COPY.title }),
  }),
  KinConnection: createNativeStackScreen({
    screen: KinConnectionScreen,
    linking: "kin/:environmentId/:orgId/connections/:connectionId",
    options: pageRoute({ title: "Connection" }),
  }),
  KinConnectionService: createNativeStackScreen({
    screen: KinConnectionServiceScreen,
    options: pageRoute({ title: "Connection" }),
  }),
  KinMailRules: createNativeStackScreen({
    screen: KinMailRulesScreen,
    linking: "kin/:environmentId/:orgId/mail-rules",
    options: pageRoute({ title: "Mail rules" }),
  }),
  KinMailRule: createNativeStackScreen({
    screen: KinMailRuleScreen,
    linking: "kin/:environmentId/:orgId/connections/:connectionId/rules/:ruleId",
    options: pageRoute({ title: "Mail rule" }),
  }),
  // Full sheets, so the keyboard never covers the key being pasted.
  KinConnectionAdd: createNativeStackScreen({
    screen: KinConnectionAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinGitHubConnect: createNativeStackScreen({
    screen: KinGitHubConnectScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinConnectionEdit: createNativeStackScreen({
    screen: KinConnectionEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinOwnConnectionAdd: createNativeStackScreen({
    screen: KinOwnConnectionAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinOwnConnectionKey: createNativeStackScreen({
    screen: KinOwnConnectionKeyScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinDoc: createNativeStackScreen({
    screen: KinDocScreen,
    linking: "kin/:environmentId/:orgId/docs/:doc",
    options: pageRoute({ title: "Doc" }),
  }),
  // A sheet on the doc, so the changes close back to it.
  KinDocChanges: createNativeStackScreen({
    screen: KinDocChangesScreen,
    linking: "kin/:environmentId/:orgId/docs/:doc/changes",
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // One folder per page, so Back walks up the tree.
  KinFiles: createNativeStackScreen({
    screen: KinFilesScreen,
    // Docs became Files: its old address opens Files, and `?doc=` the doc.
    linking: { path: "kin/:environmentId/:orgId/files", alias: ["kin/:environmentId/:orgId/docs"] },
    options: pageRoute({ title: "Files" }),
  }),
  // A plain file, opened over its folder, so Back returns to it as it was left.
  KinFile: createNativeStackScreen({
    screen: KinFileScreen,
    linking: "kin/:environmentId/:orgId/files/:file",
    options: pageRoute(),
  }),
  KinScheduled: createNativeStackScreen({
    screen: KinScheduledScreen,
    linking: "kin/:environmentId/:orgId/scheduled",
    options: pageRoute({ title: "Scheduled" }),
  }),
  KinScheduledItem: createNativeStackScreen({
    screen: KinScheduledItemScreen,
    options: pageRoute({ title: "Scheduled" }),
  }),
  KinFileName: createNativeStackScreen({
    screen: KinFileNameScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinFileMove: createNativeStackScreen({
    screen: KinFileMoveScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinDocHistory: createNativeStackScreen({
    screen: KinDocHistoryScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  // A page: a form sheet would make every result above it a modal without native Back.
  KinSearch: createNativeStackScreen({
    screen: KinSearchScreen,
    linking: "kin/:environmentId/:orgId/search",
    options: pageRoute(),
  }),
  KinCheckInForm: createNativeStackScreen({
    screen: KinCheckInFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinBriefForm: createNativeStackScreen({
    screen: KinBriefFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinTeam: createNativeStackScreen({
    screen: KinTeamScreen,
    linking: "kin/:environmentId/:orgId/team",
    options: pageRoute({ title: "Team" }),
  }),
  KinTeammate: createNativeStackScreen({
    screen: KinTeammateScreen,
    options: pageRoute(),
  }),
  KinProfile: createNativeStackScreen({
    screen: KinProfileScreen,
    linking: "kin/:environmentId/:orgId/people/:personId",
    options: pageRoute(),
  }),
  KinDevices: createNativeStackScreen({
    screen: KinDevicesScreen,
    linking: "kin/:environmentId/:orgId/people/:personId/devices",
    options: pageRoute({ title: "Your devices" }),
  }),
  // A full sheet, so the keyboard never covers the field being typed in.
  KinProfileEdit: createNativeStackScreen({
    screen: KinProfileEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // A full sheet, so the keyboard never covers the name being typed.
  KinInvite: createNativeStackScreen({
    screen: KinInviteScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // A teammate's way in; the link arrives pasted, scanned, or in `kin/join?link=`.
  KinJoin: createNativeStackScreen({
    screen: KinJoinScreen,
    linking: "kin/join",
    options: pageRoute(),
  }),
  // Signing in with a recovery code; the credential it gets goes on to KinJoin or pairing.
  KinRecover: createNativeStackScreen({
    screen: KinRecoverScreen,
    options: pageRoute(),
  }),
  KinChat: createNativeStackScreen({
    screen: ChatRoute,
    // Every Kin host uses the same org id, so the environment names the chat's host.
    linking: "kin/:environmentId/:orgId/chats/:chatId",
    options: pageRoute({ duoMinimize: "onScrollUp" }),
  }),
  KinLead: createNativeStackScreen({
    screen: KinLeadScreen,
    linking: "kin/:environmentId/:orgId/leads/:agentId",
    options: sheetRoute({ detent: 0.75 }),
  }),
  KinAgents: createNativeStackScreen({
    screen: KinAgentsScreen,
    linking: "kin/:environmentId/:orgId/agents",
    options: pageRoute({ title: "Agents" }),
  }),
  // A full sheet, so the keyboard never covers the field being typed in.
  KinLeadForm: createNativeStackScreen({
    screen: KinLeadFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinGroup: createNativeStackScreen({
    screen: GroupRoute,
    linking: "kin/:environmentId/:orgId/groups/:chatId",
    options: sheetRoute({ detent: 0.75 }),
  }),
  KinPeoplePick: createNativeStackScreen({
    screen: KinPeoplePickScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  KinGroupForm: createNativeStackScreen({
    screen: KinGroupFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  KinCompanyChats: createNativeStackScreen({
    screen: KinCompanyChatsScreen,
    linking: "kin/:environmentId/:orgId/chats",
    options: pageRoute({ title: "Chats" }),
  }),
};
