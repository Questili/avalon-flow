import { avalonComputerNoticeId, avalonNoticesOnlyChat } from "@t3tools/contracts/avalonHostCare";
import { AVALON_MY_MAILBOX_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_RULES_COPY } from "@t3tools/client-runtime/avalon/avalonRules";
import { createNativeStackScreen } from "@react-navigation/native-stack";
import type { StaticScreenProps } from "@react-navigation/native";

import { AVALON_ONLY } from "../../lib/avalonOnly";
import { pageRoute, sheetRoute } from "../layout/route-options";
import { AvalonEngineColumnScreen } from "./engine/AvalonEngineColumnScreen";
import { AvalonEngineFormScreen } from "./engine/AvalonEngineFormScreen";
import { AvalonEngineManageScreen } from "./engine/govern/AvalonEngineManageScreen";
import { AvalonEngineImportToScreen } from "./engine/AvalonEngineImportToScreen";
import { useImportFromViewer } from "./engine/useImportFromViewer";
import { AvalonEngineImportScreen } from "./engine/AvalonEngineImportScreen";
import { AvalonEngineNewScreen, AvalonEngineStarterScreen } from "./engine/AvalonEngineNewScreen";
import { AvalonEngineScreen } from "./engine/AvalonEngineScreen";
import { AvalonAgentsScreen } from "./AvalonAgentsScreen";
import { AvalonAllSpacesScreen } from "./AvalonAllSpacesSheet";
import { AvalonRecordLandingScreen } from "./AvalonRecordLanding";
import { AvalonSearchScreen } from "./AvalonSearchScreen";
import { AvalonAppearanceScreen } from "./AvalonAppearanceScreen";
import { AvalonGuidesScreen } from "./AvalonGuidesScreen";
import { AvalonChatScreen } from "./AvalonChatScreen";
import { AvalonChatsScreen, AvalonCompanyChatsScreen } from "./AvalonChatsScreen";
import { AvalonBillSenderAddScreen } from "./AvalonBillSenders";
import { AvalonCompanyScreen } from "./AvalonCompanyScreen";
import { AvalonCompanyChangesScreen } from "./AvalonCompanyChanges";
import { AvalonCompanyTextScreen } from "./AvalonCompanyText";
import { AvalonCompanyFormScreen } from "./AvalonCompanyForm";
import { AvalonWorkdaysFormScreen } from "./AvalonWorkdays";
import { AvalonHostScreen } from "./AvalonHostScreen";
import { AvalonScheduledItemScreen, AvalonScheduledScreen } from "./AvalonScheduledScreen";
import {
  AvalonConnectionAddScreen,
  AvalonConnectionEditScreen,
} from "./connections/AvalonConnectionFormScreens";
import { AvalonConnectionScreen } from "./connections/AvalonConnectionScreen";
import { AvalonConnectionServiceScreen } from "./connections/AvalonConnectionServiceScreen";
import { AvalonConnectionsScreen } from "./connections/AvalonConnectionsScreen";
import { AvalonMailRuleFormScreen } from "./connections/AvalonMailRuleForm";
import { AvalonMailRuleScreen } from "./connections/AvalonMailRulePage";
import { AvalonMailRulesScreen } from "./connections/AvalonMailRules";
import { AvalonMyMailboxScreen } from "./connections/AvalonMyMailboxScreen";
import {
  AvalonOwnConnectionAddScreen,
  AvalonOwnConnectionKeyScreen,
} from "./connections/AvalonOwnConnections";
import { AvalonGitHubConnectScreen } from "./connections/AvalonGitHubConnect";
import { AvalonFileMoveScreen, AvalonFileNameScreen } from "./AvalonFileSheets";
import { AvalonFileNoteScreen } from "./AvalonFileNoteScreen";
import { AvalonFilesScreen } from "./AvalonFilesScreen";
import { AvalonFileScreen } from "./AvalonFileScreen";
import { AvalonDocScreen } from "./AvalonDocScreen";
import { avalonDocRouteId } from "./avalonDocEditGuard";
import { AvalonDocChangesScreen, AvalonDocHistoryScreen } from "./AvalonDocVersionScreens";
import { AvalonGroupFormScreen } from "./AvalonGroupFormScreen";
import { AvalonPeoplePickScreen } from "./AvalonPeoplePickScreen";
import { AvalonGroupScreen } from "./AvalonGroupScreen";
import { AvalonLeadFormScreen } from "./AvalonLeadFormScreen";
import { AvalonLeadScreen } from "./AvalonLeadScreen";
import { AvalonMemoryScreen } from "./AvalonMemoryScreen";
import { AvalonRulesScreen } from "./AvalonRulesScreen";
import { AvalonNotificationsScreen } from "./AvalonNotificationsScreen";
import { AvalonSettingsScreen } from "./AvalonSettings";
import { AvalonThisPhoneScreen } from "./AvalonThisPhoneScreen";
import { AvalonBriefFormScreen } from "./AvalonBriefs";
import { AvalonCheckInFormScreen } from "./AvalonCheckIns";
import { AvalonInviteScreen } from "./AvalonInviteScreen";
import { AvalonBillFixScreen } from "./AvalonBillFixScreen";
import { AvalonBillsAddScreen, AvalonBillsScreen } from "./AvalonBills";
import { AvalonSharedFileScreen } from "./AvalonSharedFileScreen";
import { AvalonJoinScreen } from "./AvalonJoinScreen";
import { AvalonRecoverScreen } from "./AvalonRecoverScreen";
import { AvalonTeamScreen } from "./AvalonTeamScreen";
import { AvalonDevicesScreen } from "./AvalonDevicesScreen";
import { AvalonProfileEditScreen, AvalonProfileScreen } from "./AvalonProfileScreen";
import { AvalonTeammateScreen } from "./AvalonTeammateScreen";
import { AvalonWaitingScreen } from "./AvalonWaitingScreen";
import { setAvalonViewerActions } from "./state/avalonViewerActions";

setAvalonViewerActions(useImportFromViewer);

/** Previously delivered links can name the notices router, its former group sheet or a DM event. */
function ChatRoute(props: Parameters<typeof AvalonChatScreen>[0]) {
  const { params } = props.route;
  return avalonNoticesOnlyChat(params) || avalonComputerNoticeId(params.message) ? (
    <AvalonHostScreen route={props.route} />
  ) : (
    <AvalonChatScreen {...props} />
  );
}

function GroupRoute(props: Parameters<typeof AvalonGroupScreen>[0]) {
  return avalonNoticesOnlyChat(props.route.params) ? (
    <AvalonHostScreen route={props.route} />
  ) : (
    <AvalonGroupScreen {...props} />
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
    <AvalonEngineScreen
      route={{ ...props.route, params: { ...rest, space: draft, draft } } as never}
    />
  );
}

/** Avalon's root-stack routes, added by `lib/avalonOnlyStackNavigator`. Avalon files must never import `Stack.tsx`. */
export const AVALON_SCREENS = {
  AvalonChats: createNativeStackScreen({
    screen: AvalonChatsScreen,
    linking: "kin",
    options: pageRoute({ title: "Avalon Flow" }),
  }),
  // A Settings page: the name puts it in the Settings tab, beside the list on wide layouts.
  SettingsAvalon: createNativeStackScreen({
    screen: AvalonSettingsScreen,
    linking: AVALON_ONLY ? { path: "settings/kin", alias: ["settings"] } : "settings/kin",
    options: pageRoute({ title: "Avalon Flow", itemStyle: "standard" }),
  }),
  AvalonThisPhone: createNativeStackScreen({
    screen: AvalonThisPhoneScreen,
    options: pageRoute({ title: "This phone" }),
  }),
  AvalonAppearance: createNativeStackScreen({
    screen: AvalonAppearanceScreen,
    ...(AVALON_ONLY ? { linking: "settings/appearance" } : {}),
    options: pageRoute({ title: "Appearance" }),
  }),
  AvalonNotifications: createNativeStackScreen({
    screen: AvalonNotificationsScreen,
    options: pageRoute(),
  }),
  AvalonGuides: createNativeStackScreen({
    screen: AvalonGuidesScreen,
    options: pageRoute(),
  }),
  AvalonAllSpaces: createNativeStackScreen({
    screen: AvalonAllSpacesScreen,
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
  AvalonEngine: createNativeStackScreen({
    screen: AvalonEngineScreen,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:space",
      alias: ["kin/:environmentId/:orgId/app/:space"],
    },
    options: pageRoute(),
  }),
  // Its own route: a link followed from a record would turn that screen into the Space's page, and
  // iOS leaves the search field blank on a bar that opened without one.
  AvalonEngineRecord: createNativeStackScreen({
    screen: AvalonEngineScreen,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:space/records/:record",
      alias: ["kin/:environmentId/:orgId/app/:space/records/:record"],
    },
    options: pageRoute(),
  }),
  AvalonEngineDraft: createNativeStackScreen({
    screen: EngineDraftRoute,
    linking: {
      path: "kin/:environmentId/:orgId/engine/:draft/draft",
      alias: ["kin/:environmentId/:orgId/app/:draft/draft"],
    },
    options: pageRoute(),
  }),
  // A link that names a record alone, by its number or the key it had before Spaces.
  AvalonRecordLanding: createNativeStackScreen({
    screen: AvalonRecordLandingScreen,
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
  AvalonEngineNew: createNativeStackScreen({
    screen: AvalonEngineNewScreen,
    options: pageRoute(),
  }),
  AvalonEngineStarter: createNativeStackScreen({
    screen: AvalonEngineStarterScreen,
    options: pageRoute(),
  }),
  AvalonEngineImport: createNativeStackScreen({
    screen: AvalonEngineImportScreen,
    options: pageRoute(),
  }),
  AvalonEngineImportTo: createNativeStackScreen({
    screen: AvalonEngineImportToScreen,
    options: pageRoute(),
  }),
  AvalonEngineColumn: createNativeStackScreen({
    screen: AvalonEngineColumnScreen,
    options: pageRoute(),
  }),
  AvalonEngineForm: createNativeStackScreen({
    screen: AvalonEngineFormScreen,
    options: sheetRoute({ detent: 0.75, androidFit: true }),
  }),
  AvalonEngineManage: createNativeStackScreen({
    screen: AvalonEngineManageScreen,
    linking: "kin/:environmentId/:orgId/app/:space/manage",
    options: pageRoute(),
  }),
  AvalonWaiting: createNativeStackScreen({
    screen: AvalonWaitingScreen,
    linking: {
      path: "kin/:environmentId/:orgId/waiting",
      // Where a push and an old link lead.
      alias: ["kin/waiting", "kin/:environmentId/:orgId/bell"],
    },
    options: pageRoute(),
  }),
  AvalonMemory: createNativeStackScreen({
    screen: AvalonMemoryScreen,
    linking: "kin/:environmentId/:orgId/memory",
    options: pageRoute({ title: "Memory" }),
  }),
  AvalonRules: createNativeStackScreen({
    screen: AvalonRulesScreen,
    linking: "kin/:environmentId/:orgId/rules",
    options: pageRoute({ title: AVALON_RULES_COPY.title }),
  }),
  AvalonBillFix: createNativeStackScreen({
    screen: AvalonBillFixScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBillsAdd: createNativeStackScreen({
    screen: AvalonBillsAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonSharedFile: createNativeStackScreen({
    screen: AvalonSharedFileScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBills: createNativeStackScreen({
    screen: AvalonBillsScreen,
    linking: "kin/:environmentId/:orgId/bills",
    options: pageRoute({ title: "Bills added" }),
  }),
  AvalonCompany: createNativeStackScreen({
    screen: AvalonCompanyScreen,
    linking: "kin/:environmentId/:orgId/company",
    options: pageRoute({ title: "Company details" }),
  }),
  AvalonCompanyForm: createNativeStackScreen({
    screen: AvalonCompanyFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonCompanyChanges: createNativeStackScreen({
    screen: AvalonCompanyChangesScreen,
    options: pageRoute(),
  }),
  AvalonCompanyText: createNativeStackScreen({
    screen: AvalonCompanyTextScreen,
    options: pageRoute(),
  }),
  AvalonWorkdaysForm: createNativeStackScreen({
    screen: AvalonWorkdaysFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBillSenderAdd: createNativeStackScreen({
    screen: AvalonBillSenderAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonHost: createNativeStackScreen({
    screen: AvalonHostScreen,
    linking: "kin/:environmentId/:orgId/host",
    options: pageRoute({ title: "Avalon Flow's computer" }),
  }),
  AvalonConnections: createNativeStackScreen({
    screen: AvalonConnectionsScreen,
    linking: "kin/:environmentId/:orgId/connections",
    options: pageRoute({ title: "Connections" }),
  }),
  AvalonMyMailbox: createNativeStackScreen({
    screen: AvalonMyMailboxScreen,
    linking: "kin/:environmentId/:orgId/mailbox",
    options: pageRoute({ title: AVALON_MY_MAILBOX_COPY.title }),
  }),
  AvalonConnection: createNativeStackScreen({
    screen: AvalonConnectionScreen,
    linking: "kin/:environmentId/:orgId/connections/:connectionId",
    options: pageRoute({ title: "Connection" }),
  }),
  AvalonConnectionService: createNativeStackScreen({
    screen: AvalonConnectionServiceScreen,
    options: pageRoute({ title: "Connection" }),
  }),
  AvalonMailRules: createNativeStackScreen({
    screen: AvalonMailRulesScreen,
    linking: "kin/:environmentId/:orgId/mail-rules",
    options: pageRoute({ title: "Mail rules" }),
  }),
  AvalonMailRule: createNativeStackScreen({
    screen: AvalonMailRuleScreen,
    linking: "kin/:environmentId/:orgId/connections/:connectionId/rules/:ruleId",
    options: pageRoute({ title: "Mail rule" }),
  }),
  AvalonMailRuleForm: createNativeStackScreen({
    screen: AvalonMailRuleFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // Full sheets, so the keyboard never covers the key being pasted.
  AvalonConnectionAdd: createNativeStackScreen({
    screen: AvalonConnectionAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonGitHubConnect: createNativeStackScreen({
    screen: AvalonGitHubConnectScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonConnectionEdit: createNativeStackScreen({
    screen: AvalonConnectionEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonOwnConnectionAdd: createNativeStackScreen({
    screen: AvalonOwnConnectionAddScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonOwnConnectionKey: createNativeStackScreen({
    screen: AvalonOwnConnectionKeyScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonDoc: createNativeStackScreen({
    screen: AvalonDocScreen,
    getId: ({ params }) => avalonDocRouteId(params),
    linking: "kin/:environmentId/:orgId/docs/:doc",
    options: pageRoute({ title: "Doc" }),
  }),
  // A sheet on the doc, so the changes close back to it.
  AvalonDocChanges: createNativeStackScreen({
    screen: AvalonDocChangesScreen,
    linking: "kin/:environmentId/:orgId/docs/:doc/changes",
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // One folder per page, so Back walks up the tree.
  AvalonFiles: createNativeStackScreen({
    screen: AvalonFilesScreen,
    // Docs became Files: its old address opens Files, and `?doc=` the doc.
    linking: {
      path: "kin/:environmentId/:orgId/files",
      alias: ["kin/:environmentId/:orgId/docs"],
    },
    options: pageRoute({ title: "Files" }),
  }),
  // A plain file, opened over its folder, so Back returns to it as it was left.
  AvalonFile: createNativeStackScreen({
    screen: AvalonFileScreen,
    linking: "kin/:environmentId/:orgId/files/:file",
    options: pageRoute(),
  }),
  AvalonScheduled: createNativeStackScreen({
    screen: AvalonScheduledScreen,
    linking: "kin/:environmentId/:orgId/scheduled",
    options: pageRoute({ title: "Scheduled" }),
  }),
  AvalonScheduledItem: createNativeStackScreen({
    screen: AvalonScheduledItemScreen,
    options: pageRoute({ title: "Scheduled" }),
  }),
  AvalonFileName: createNativeStackScreen({
    screen: AvalonFileNameScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonFileNote: createNativeStackScreen({
    screen: AvalonFileNoteScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonFileMove: createNativeStackScreen({
    screen: AvalonFileMoveScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonDocHistory: createNativeStackScreen({
    screen: AvalonDocHistoryScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  // A page: a form sheet would make every result above it a modal without native Back.
  AvalonSearch: createNativeStackScreen({
    screen: AvalonSearchScreen,
    linking: "kin/:environmentId/:orgId/search",
    options: pageRoute(),
  }),
  AvalonCheckInForm: createNativeStackScreen({
    screen: AvalonCheckInFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBriefForm: createNativeStackScreen({
    screen: AvalonBriefFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonTeam: createNativeStackScreen({
    screen: AvalonTeamScreen,
    linking: "kin/:environmentId/:orgId/team",
    options: pageRoute({ title: "Team" }),
  }),
  AvalonTeammate: createNativeStackScreen({
    screen: AvalonTeammateScreen,
    options: pageRoute(),
  }),
  AvalonProfile: createNativeStackScreen({
    screen: AvalonProfileScreen,
    linking: "kin/:environmentId/:orgId/people/:personId",
    options: pageRoute(),
  }),
  AvalonDevices: createNativeStackScreen({
    screen: AvalonDevicesScreen,
    linking: "kin/:environmentId/:orgId/people/:personId/devices",
    options: pageRoute({ title: "Your devices" }),
  }),
  // A full sheet, so the keyboard never covers the field being typed in.
  AvalonProfileEdit: createNativeStackScreen({
    screen: AvalonProfileEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // A full sheet, so the keyboard never covers the name being typed.
  AvalonInvite: createNativeStackScreen({
    screen: AvalonInviteScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  // A teammate's way in; the link arrives pasted, scanned, or in `kin/join?link=`.
  AvalonJoin: createNativeStackScreen({
    screen: AvalonJoinScreen,
    linking: "kin/join",
    options: pageRoute(),
  }),
  // Signing in with a recovery code; the credential it gets goes on to AvalonJoin or pairing.
  AvalonRecover: createNativeStackScreen({
    screen: AvalonRecoverScreen,
    options: pageRoute(),
  }),
  AvalonChat: createNativeStackScreen({
    screen: ChatRoute,
    // Every Avalon host uses the same org id, so the environment names the chat's host.
    linking: "kin/:environmentId/:orgId/chats/:chatId",
    options: pageRoute({ duoMinimize: "onScrollUp" }),
  }),
  AvalonLead: createNativeStackScreen({
    screen: AvalonLeadScreen,
    linking: "kin/:environmentId/:orgId/leads/:agentId",
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonAgents: createNativeStackScreen({
    screen: AvalonAgentsScreen,
    linking: "kin/:environmentId/:orgId/agents",
    options: pageRoute({ title: "Agents" }),
  }),
  // A full sheet, so the keyboard never covers the field being typed in.
  AvalonLeadForm: createNativeStackScreen({
    screen: AvalonLeadFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonGroup: createNativeStackScreen({
    screen: GroupRoute,
    linking: "kin/:environmentId/:orgId/groups/:chatId",
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonPeoplePick: createNativeStackScreen({
    screen: AvalonPeoplePickScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonGroupForm: createNativeStackScreen({
    screen: AvalonGroupFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonCompanyChats: createNativeStackScreen({
    screen: AvalonCompanyChatsScreen,
    linking: "kin/:environmentId/:orgId/chats",
    options: pageRoute({ title: "Chats" }),
  }),
};
