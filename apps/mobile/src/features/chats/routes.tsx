import { avalonComputerNoticeId, avalonNoticesOnlyChat } from "@t3tools/contracts";
import { AvalonSpacesScreen } from "./AvalonSpacesScreen";
import { AVALON_MY_MAILBOX_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_WAITING_TITLE } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_RULES_COPY } from "@t3tools/client-runtime/avalon/avalonRules";
import { createNativeStackScreen } from "@react-navigation/native-stack";
import type { StaticScreenProps } from "@react-navigation/native";

import { pageRoute, sheetRoute } from "../layout/route-options";
import { AvalonEngineFormScreen } from "./engine/AvalonEngineFormScreen";
import { AvalonEngineHistoryScreen } from "./engine/AvalonEngineHistoryScreen";
import { AvalonEngineManageScreen } from "./engine/govern/AvalonEngineManageScreen";
import { AvalonEngineScreen } from "./engine/AvalonEngineScreen";
import { AvalonAgentsScreen } from "./AvalonAgentsScreen";
import { AvalonAllSpacesScreen } from "./AvalonAllSpacesSheet";
import { AvalonAppearanceScreen } from "./AvalonAppearanceScreen";
import { AvalonBarPlacesScreen } from "./AvalonBarPlacesScreen";
import { AvalonBarScreen } from "./AvalonBarScreen";
import { AvalonGuidesScreen } from "./AvalonGuidesScreen";
import { AvalonChatScreen } from "./AvalonChatScreen";
import { AvalonChatsScreen, AvalonCompanyChatsScreen } from "./AvalonChatsScreen";
import { AvalonClientScreen } from "./AvalonClientScreen";
import { AvalonBankSenderAddScreen } from "./AvalonBankSenders";
import { AvalonBillSenderAddScreen } from "./AvalonBillSenders";
import { AvalonCompanyScreen } from "./AvalonCompanyScreen";
import { AvalonHostScreen } from "./AvalonHostScreen";
import { AvalonDealEditScreen } from "./AvalonDealEditScreen";
import { AvalonDealNewScreen } from "./AvalonDealNewScreen";
import { AvalonDealScreen } from "./AvalonDealScreen";
import { AvalonRecordLandingScreen } from "./AvalonRecordLanding";
import { AvalonDealsConcernScreen } from "./AvalonDealsConcernScreen";
import { AvalonDealStagesScreen } from "./AvalonDealsSettings";
import { AvalonScheduledItemScreen, AvalonScheduledScreen } from "./AvalonScheduledScreen";
import { AvalonSectionsScreen } from "./AvalonSectionsScreen";
import { AvalonImportScreen } from "./AvalonImportScreen";
import {
  AvalonConnectionAddScreen,
  AvalonConnectionEditScreen,
} from "./connections/AvalonConnectionFormScreens";
import { AvalonConnectionScreen } from "./connections/AvalonConnectionScreen";
import { AvalonConnectionServiceScreen } from "./connections/AvalonConnectionServiceScreen";
import { AvalonConnectionsScreen } from "./connections/AvalonConnectionsScreen";
import { AvalonMailRuleScreen, AvalonMailRulesScreen } from "./connections/AvalonMailRules";
import { AvalonMyMailboxScreen } from "./connections/AvalonMyMailboxScreen";
import {
  AvalonOwnConnectionAddScreen,
  AvalonOwnConnectionKeyScreen,
} from "./connections/AvalonOwnConnections";
import { AvalonGitHubConnectScreen } from "./connections/AvalonGitHubConnect";
import { AvalonFileMoveScreen, AvalonFileNameScreen } from "./AvalonFileSheets";
import { AvalonFilesScreen } from "./AvalonFilesScreen";
import { AvalonFileScreen } from "./AvalonFileScreen";
import { AvalonListsScreen } from "./AvalonListsScreen";
import { AvalonDocScreen } from "./AvalonDocScreen";
import {
  AvalonDocChangesScreen,
  AvalonDocHistoryScreen,
  AvalonSearchScreen,
} from "./AvalonDocVersionScreens";
import { AvalonGroupFormScreen } from "./AvalonGroupFormScreen";
import { AvalonListNewScreen } from "./AvalonListNewScreen";
import { AvalonPeoplePickScreen } from "./AvalonPeoplePickScreen";
import { AvalonGroupScreen } from "./AvalonGroupScreen";
import { AvalonLeadFormScreen } from "./AvalonLeadFormScreen";
import { AvalonListSettingsScreen, AvalonPaymentScreen } from "./AvalonListEntry";
import { AvalonEntryEditScreen } from "./AvalonListEntryEdit";
import { AvalonListEntryNewScreen } from "./AvalonListEntryNew";
import { AvalonDatesScreen, AvalonListScreen } from "./AvalonListScreen";
import { AvalonLeadScreen } from "./AvalonLeadScreen";
import { AvalonMemoryScreen } from "./AvalonMemoryScreen";
import { AvalonRulesScreen } from "./AvalonRulesScreen";
import { AvalonRatesScreen } from "./AvalonMoneyEstimate";
import { AvalonSubscriptionsScreen } from "./AvalonSubscriptions";
import { AvalonProjectLeadScreen } from "./AvalonProjectLeadScreen";
import { AvalonProjectPeopleScreen } from "./AvalonProjectPeopleScreen";
import { AvalonProjectScreen } from "./AvalonProjectScreen";
import { AvalonNotificationsScreen } from "./AvalonNotificationsScreen";
import { AvalonSettingsScreen } from "./AvalonSettings";
import { AvalonThisPhoneScreen } from "./AvalonThisPhoneScreen";
import { AvalonBriefFormScreen } from "./AvalonBriefs";
import { AvalonCheckInFormScreen } from "./AvalonCheckIns";
import { AvalonGoalFormScreen } from "./AvalonGoals";
import { AvalonInviteScreen } from "./AvalonInviteScreen";
import { AvalonReceiptApplyScreen, AvalonReceiptNewScreen } from "./AvalonInvoice";
import {
  AvalonBillFixScreen,
  AvalonExpenseNewScreen,
  AvalonInvoiceNewScreen,
} from "./AvalonMoneyForms";
import { AvalonBillsAddScreen, AvalonBillsScreen } from "./AvalonBills";
import { AvalonSharedFileScreen } from "./AvalonSharedFileScreen";
import { AvalonJoinScreen } from "./AvalonJoinScreen";
import { AvalonRecoverScreen } from "./AvalonRecoverScreen";
import { AvalonBudgetScreen } from "./AvalonMoneyAnswers";
import { AvalonMoneyPageScreen } from "./AvalonMoneyPages";
import { AvalonTeamScreen } from "./AvalonTeamScreen";
import { AvalonDevicesScreen } from "./AvalonDevicesScreen";
import { AvalonProfileEditScreen, AvalonProfileScreen } from "./AvalonProfileScreen";
import { AvalonTeammateScreen } from "./AvalonTeammateScreen";
import { AvalonWaitingScreen } from "./AvalonWaitingScreen";
import { AvalonWorkAssignScreen } from "./AvalonWorkAssignScreen";
import { AvalonWorkHandBackScreen } from "./AvalonWorkHandBackScreen";
import {
  AvalonClientFormScreen,
  AvalonContactFormScreen,
  AvalonMilestoneFormScreen,
  AvalonProjectFormScreen,
} from "./AvalonWorkFormScreens";
import { AvalonTouchFormScreen } from "./AvalonTouchFormScreen";
import { AvalonWorkItemScreen } from "./AvalonWorkItemScreen";
import { AvalonWorkNewScreen } from "./AvalonWorkNewScreen";
import { AvalonWorkScreen } from "./AvalonWorkScreen";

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
    // Numbers left the app: its old links, a number's too, open Chats.
    linking: {
      path: "kin",
      alias: ["kin/:environmentId/:orgId/numbers", "kin/:environmentId/:orgId/numbers/:number"],
    },
    options: pageRoute({ title: "Avalon Flow" }),
  }),
  // A Settings page: the name puts it in the Settings tab, beside the list on wide layouts.
  SettingsAvalon: createNativeStackScreen({
    screen: AvalonSettingsScreen,
    linking: "settings/kin",
    options: pageRoute({ title: "Avalon Flow", itemStyle: "standard" }),
  }),
  AvalonThisPhone: createNativeStackScreen({
    screen: AvalonThisPhoneScreen,
    options: pageRoute({ title: "This phone" }),
  }),
  AvalonAppearance: createNativeStackScreen({
    screen: AvalonAppearanceScreen,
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
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonBar: createNativeStackScreen({
    screen: AvalonBarScreen,
    linking: "kin/:environmentId/:orgId/settings/bar",
    options: pageRoute({ itemStyle: "standard" }),
  }),
  AvalonBarPlaces: createNativeStackScreen({
    screen: AvalonBarPlacesScreen,
    options: pageRoute(),
  }),
  AvalonSpace: createNativeStackScreen({
    screen: AvalonSpacesScreen,
    linking: "kin/:environmentId/:orgId/space/:space",
    options: pageRoute(),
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
  AvalonEngineHistory: createNativeStackScreen({
    screen: AvalonEngineHistoryScreen,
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
      alias: ["kin/waiting"],
    },
    options: pageRoute({ title: AVALON_WAITING_TITLE }),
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
  AvalonWork: createNativeStackScreen({
    screen: AvalonWorkScreen,
    linking: "kin/:environmentId/:orgId/work",
    options: pageRoute({ title: "Tasks" }),
  }),
  AvalonWorkItem: createNativeStackScreen({
    screen: AvalonWorkItemScreen,
    linking: "kin/:environmentId/:orgId/work/:task",
    options: pageRoute({ title: "Task" }),
  }),
  AvalonLists: createNativeStackScreen({
    screen: AvalonListsScreen,
    linking: "kin/:environmentId/:orgId/lists",
    options: pageRoute({ title: AVALON_LISTS.title }),
  }),
  AvalonList: createNativeStackScreen({
    screen: AvalonListScreen,
    linking: "kin/:environmentId/:orgId/lists/:list",
    options: pageRoute({ title: "List" }),
  }),
  // In the bank, the month, the next 30 days, To look at and set-up: Money's home opens each.
  AvalonMoneyPage: createNativeStackScreen({
    screen: AvalonMoneyPageScreen,
    options: pageRoute({ title: "Money" }),
  }),
  AvalonDates: createNativeStackScreen({
    screen: AvalonDatesScreen,
    linking: "kin/:environmentId/:orgId/dates",
    options: pageRoute({ title: "All dates" }),
  }),
  // Full sheets, so the keyboard never covers what is being typed.
  AvalonPayment: createNativeStackScreen({
    screen: AvalonPaymentScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBudget: createNativeStackScreen({
    screen: AvalonBudgetScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonReceiptNew: createNativeStackScreen({
    screen: AvalonReceiptNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonListEntryNew: createNativeStackScreen({
    screen: AvalonListEntryNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonInvoiceNew: createNativeStackScreen({
    screen: AvalonInvoiceNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonExpenseNew: createNativeStackScreen({
    screen: AvalonExpenseNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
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
  AvalonReceiptApply: createNativeStackScreen({
    screen: AvalonReceiptApplyScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonEntryEdit: createNativeStackScreen({
    screen: AvalonEntryEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonListSettings: createNativeStackScreen({
    screen: AvalonListSettingsScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonSubscriptions: createNativeStackScreen({
    screen: AvalonSubscriptionsScreen,
    linking: "kin/:environmentId/:orgId/subscriptions",
    options: pageRoute({ title: "Subscriptions" }),
  }),
  // A full sheet, so the keyboard never covers the rate being typed.
  AvalonRates: createNativeStackScreen({
    screen: AvalonRatesScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonCompany: createNativeStackScreen({
    screen: AvalonCompanyScreen,
    linking: "kin/:environmentId/:orgId/company",
    options: pageRoute({ title: "Company details" }),
  }),
  AvalonBankSenderAdd: createNativeStackScreen({
    screen: AvalonBankSenderAddScreen,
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
  AvalonWorkAssign: createNativeStackScreen({
    screen: AvalonWorkAssignScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonWorkHandBack: createNativeStackScreen({
    screen: AvalonWorkHandBackScreen,
    options: sheetRoute({ detent: 0.6 }),
  }),
  AvalonWorkNew: createNativeStackScreen({
    screen: AvalonWorkNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonClient: createNativeStackScreen({
    screen: AvalonClientScreen,
    linking: "kin/:environmentId/:orgId/clients/:party",
    options: pageRoute({ title: "Client" }),
  }),
  AvalonProject: createNativeStackScreen({
    screen: AvalonProjectScreen,
    linking: "kin/:environmentId/:orgId/projects/:project",
    options: pageRoute({ title: "Project" }),
  }),
  AvalonRecordLanding: createNativeStackScreen({
    screen: AvalonRecordLandingScreen,
    linking: "kin/:environmentId/:orgId/records/:kind/:key",
    options: pageRoute(),
  }),
  AvalonDeal: createNativeStackScreen({
    screen: AvalonDealScreen,
    linking: "kin/:environmentId/:orgId/deals/:deal",
    options: pageRoute({ title: "Deal" }),
  }),
  AvalonDealNew: createNativeStackScreen({
    screen: AvalonDealNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonDealEdit: createNativeStackScreen({
    screen: AvalonDealEditScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonDealsConcern: createNativeStackScreen({
    screen: AvalonDealsConcernScreen,
    options: pageRoute(),
  }),
  AvalonDealStages: createNativeStackScreen({
    screen: AvalonDealStagesScreen,
    linking: "kin/:environmentId/:orgId/settings/deals",
    options: pageRoute({ title: "Deals" }),
  }),
  AvalonSections: createNativeStackScreen({
    screen: AvalonSectionsScreen,
    linking: "kin/:environmentId/:orgId/settings/sections",
    options: pageRoute({ title: "Sections" }),
  }),
  AvalonImport: createNativeStackScreen({
    screen: AvalonImportScreen,
    options: pageRoute({ title: "Import a file" }),
  }),
  AvalonDoc: createNativeStackScreen({
    screen: AvalonDocScreen,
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
  AvalonGoalForm: createNativeStackScreen({
    screen: AvalonGoalFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonCheckInForm: createNativeStackScreen({
    screen: AvalonCheckInFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonBriefForm: createNativeStackScreen({
    screen: AvalonBriefFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonClientForm: createNativeStackScreen({
    screen: AvalonClientFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonContactForm: createNativeStackScreen({
    screen: AvalonContactFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonTouchForm: createNativeStackScreen({
    screen: AvalonTouchFormScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonProjectForm: createNativeStackScreen({
    screen: AvalonProjectFormScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonMilestoneForm: createNativeStackScreen({
    screen: AvalonMilestoneFormScreen,
    options: sheetRoute({ detent: 0.6 }),
  }),
  AvalonTeam: createNativeStackScreen({
    screen: AvalonTeamScreen,
    linking: "kin/:environmentId/:orgId/team",
    options: pageRoute({ title: "Team" }),
  }),
  AvalonProjectLead: createNativeStackScreen({
    screen: AvalonProjectLeadScreen,
    options: sheetRoute({ detent: 0.75 }),
  }),
  AvalonProjectPeople: createNativeStackScreen({
    screen: AvalonProjectPeopleScreen,
    options: sheetRoute({ detent: 0.75 }),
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
  AvalonListNew: createNativeStackScreen({
    screen: AvalonListNewScreen,
    options: sheetRoute({ detent: "full", android: "fullScreen" }),
  }),
  AvalonCompanyChats: createNativeStackScreen({
    screen: AvalonCompanyChatsScreen,
    linking: "kin/:environmentId/:orgId/chats",
    options: pageRoute({ title: "Chats" }),
  }),
};
