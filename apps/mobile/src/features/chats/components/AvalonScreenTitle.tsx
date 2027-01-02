import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
  AVALON_COMPANY_TEXT,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_BILL_SENDERS } from "@t3tools/client-runtime/avalon/avalonBillSenders";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonChatInbox } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import { AVALON_BRIEFS, AVALON_CHECK_INS } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { AVALON_COMPANY_CHANGES } from "@t3tools/client-runtime/avalon/avalonCompanyChanges";
import { AVALON_CONNECTIONS_COPY } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_THIS_PHONE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { AVALON_DEVICES_COPY } from "@t3tools/client-runtime/avalon/avalonDevices";
import { AVALON_DOCS, AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_GITHUB_COPY } from "@t3tools/client-runtime/avalon/avalonGitHub";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { AVALON_HOST_COPY } from "@t3tools/client-runtime/avalon/avalonHostCare";
import { AVALON_MAIL_RULE_DRAFT } from "@t3tools/client-runtime/avalon/avalonMailRuleDraft";
import { AVALON_MAIL_RULES } from "@t3tools/client-runtime/avalon/avalonMailRules";
import { AVALON_MEMORY_TITLE } from "@t3tools/client-runtime/avalon/avalonMemoryScreen";
import { AVALON_SETTINGS_PAGE_TITLES } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { AVALON_OWN_CONNECTIONS_COPY } from "@t3tools/client-runtime/avalon/avalonOwnConnections";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { AVALON_PROFILE_COPY } from "@t3tools/client-runtime/avalon/avalonProfiles";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import { AVALON_RULES_COPY } from "@t3tools/client-runtime/avalon/avalonRules";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { avalonChatTitle } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_TEAM_ADD_COPY, AVALON_TEAM_TITLE } from "@t3tools/client-runtime/avalon/avalonTeam";
import { AVALON_WORKDAYS } from "@t3tools/client-runtime/avalon/avalonWorkdays";
import { AVALON_IMPORT_FILE } from "@t3tools/client-runtime/avalon/engine/importFile";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useMessages, type Msg } from "gt-react-native";
import type { ReactNode } from "react";

import { RenderErrorBoundary } from "../../../components/RenderErrorBoundary";
import { AVALON_JOIN_TEAM } from "../avalonOnlyCopy";
import { useAvalonEngineSpaces } from "../engine/useAvalonEngine";
import type { AVALON_SCREENS } from "../routes";
import { AVALON_SHARED_FILE } from "../state/avalonSharedFile";
import { avalonClient } from "../state/avalonClient";
import { useAvalonHostAt } from "../state/useAvalonHost";

const SPACE = msg("Space");
const CHAT = msg("Chat");

/** What each page's own bar says before it has read anything. */
const TITLES: Record<keyof typeof AVALON_SCREENS | "SettingsProviderAccounts", string | Msg> = {
  AvalonChats: msg("Chats"),
  SettingsAvalon: msg({ context: "page title, app settings" })`Settings`,
  SettingsProviderAccounts: msg("AI accounts"),
  AvalonThisPhone: AVALON_THIS_PHONE_COPY.title,
  AvalonAppearance: msg("Appearance"),
  AvalonNotifications: AVALON_SETTINGS_PAGE_TITLES.notifications,
  AvalonGuides: AVALON_GUIDE_COPY.helpAndGuides,
  AvalonAllSpaces: AVALON_GUIDE_COPY.allSpaces,
  AvalonEngine: SPACE,
  AvalonEngineRecord: SPACE,
  AvalonEngineDraft: AVALON_READY_MADE_COPY.newSpace,
  AvalonRecordLanding: msg("Record"),
  AvalonEngineNew: AVALON_READY_MADE_COPY.newSpace,
  AvalonEngineStarter: AVALON_READY_MADE_COPY.newSpace,
  AvalonEngineImport: msg("Import"),
  AvalonEngineImportTo: AVALON_IMPORT_FILE.action,
  AvalonEngineColumn: SPACE,
  AvalonEngineForm: SPACE,
  AvalonEngineManage: SPACE,
  AvalonWaiting: AVALON_HOME.title,
  AvalonMemory: AVALON_MEMORY_TITLE,
  AvalonRules: AVALON_RULES_COPY.title,
  AvalonBillFix: AVALON_BILLS.fix.title,
  AvalonBillsAdd: AVALON_BILLS.title,
  AvalonSharedFile: AVALON_SHARED_FILE.title,
  AvalonBills: AVALON_BILLS.scanned,
  AvalonCompany: AVALON_COMPANY.title,
  AvalonCompanyForm: AVALON_COMPANY_SETTINGS.editTitle,
  AvalonCompanyChanges: AVALON_COMPANY_CHANGES.title,
  AvalonCompanyText: AVALON_COMPANY_TEXT.title,
  AvalonWorkdaysForm: AVALON_WORKDAYS.edit,
  AvalonBillSenderAdd: AVALON_BILL_SENDERS.addTitle,
  AvalonHost: AVALON_HOST_COPY.title,
  AvalonConnections: AVALON_CONNECTIONS_COPY.title,
  AvalonMyMailbox: AVALON_SETTINGS_PAGE_TITLES.connections,
  AvalonConnection: AVALON_CONNECTIONS_COPY.title,
  AvalonConnectionService: AVALON_GITHUB_COPY.title,
  AvalonMailRules: AVALON_MAIL_RULES.allTitle,
  AvalonMailRule: AVALON_MAIL_RULES.pageTitle,
  AvalonMailRuleForm: AVALON_MAIL_RULE_DRAFT.title,
  AvalonConnectionAdd: AVALON_CONNECTIONS_COPY.addTitle,
  AvalonGitHubConnect: AVALON_GITHUB_COPY.sheetTitle,
  AvalonConnectionEdit: AVALON_CONNECTIONS_COPY.noteTitle,
  AvalonOwnConnectionAdd: AVALON_OWN_CONNECTIONS_COPY.addTitle,
  AvalonOwnConnectionKey: AVALON_OWN_CONNECTIONS_COPY.replaceKey,
  AvalonDoc: msg("Doc"),
  AvalonDocChanges: "Changes",
  AvalonFiles: AVALON_FILES.title,
  AvalonFile: AVALON_FILES.title,
  AvalonScheduled: AVALON_SCHEDULED.title,
  AvalonScheduledItem: AVALON_SCHEDULED.title,
  AvalonFileName: AVALON_FILES.title,
  AvalonFileNote: AVALON_FILES.newNote,
  AvalonFileMove: AVALON_FILES.pickerTitle,
  AvalonDocHistory: AVALON_DOCS.history,
  AvalonSearch: AVALON_SEARCH.title,
  AvalonCheckInForm: AVALON_CHECK_INS.title,
  AvalonBriefForm: AVALON_BRIEFS.title,
  AvalonTeam: AVALON_TEAM_TITLE,
  AvalonTeammate: msg("Teammate"),
  AvalonProfile: AVALON_SETTINGS_PAGE_TITLES.profile,
  AvalonDevices: AVALON_DEVICES_COPY.title,
  AvalonProfileEdit: AVALON_PROFILE_COPY.edit,
  AvalonInvite: AVALON_TEAM_ADD_COPY.title,
  AvalonJoin: AVALON_JOIN_TEAM,
  AvalonRecover: AVALON_RECOVERY_COPY.entry,
  AvalonChat: CHAT,
  AvalonLead: "Agent details",
  AvalonAgents: msg("Agents"),
  AvalonLeadForm: "Agent",
  AvalonGroup: "Group details",
  AvalonPeoplePick: AVALON_PEOPLE_CHAT.pickTitle,
  AvalonGroupForm: "Group",
  AvalonCompanyChats: msg("Chats"),
};

export interface AvalonNamedRoute {
  readonly name: string;
  readonly params?: object;
}
type Draw = (title: string) => ReactNode;

const decodeAt = Schema.decodeUnknownOption(
  Schema.Struct({
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    space: Schema.optional(Schema.String),
    record: Schema.optional(Schema.String),
    chatId: Schema.optional(AvalonChatId),
  }),
);

/**
 * The name a broken page would have had: what its bar last drew, or, for one that broke before its
 * bar knew, a record's kind and a Space's or a chat's own from the lists that are already here.
 */
export function AvalonRouteTitle(props: {
  readonly route: AvalonNamedRoute;
  readonly drawn: string | undefined;
  readonly children: Draw;
}) {
  const { route, drawn, children } = props;
  const page = useMessages()((TITLES as Record<string, string | Msg>)[route.name] ?? "Avalon Flow");
  const at = Option.getOrNull(decodeAt(route.params));
  const named =
    at?.space !== undefined ? (
      <SpaceTitle
        at={at}
        space={at.space}
        record={at.record}
        {...{ drawn, page }}
        draw={children}
      />
    ) : at?.chatId !== undefined ? (
      <ChatTitle at={at} chatId={at.chatId} {...{ drawn, page }} draw={children} />
    ) : null;
  if (named === null) return children(drawn ?? page);
  // The list can be what broke the page.
  return (
    <RenderErrorBoundary renderFallback={() => children(drawn ?? page)}>
      {named}
    </RenderErrorBoundary>
  );
}

interface Named {
  readonly at: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId };
  readonly drawn: string | undefined;
  readonly page: string;
  readonly draw: Draw;
}

function SpaceTitle(
  props: Named & { readonly space: string; readonly record: string | undefined },
) {
  const spaces = useAvalonEngineSpaces(props.at);
  const card =
    spaces._tag === "ready"
      ? spaces.value.spaces.find((one) => one.space === props.space)
      : undefined;
  // A record's page is named for its kind, which its id starts with; until it is read, its Space.
  const kind = card?.kinds.find((one) => props.record?.startsWith(`${one.kind}:`));
  return props.draw(kind?.one ?? props.drawn ?? card?.name ?? props.page);
}

function ChatTitle(props: Named & { readonly chatId: AvalonChatId }) {
  const { environmentId, orgId } = props.at;
  const host = useAvalonHostAt(environmentId);
  const { summary } = useAtomValue(
    avalonChatInbox(avalonClient.inbox({ environmentId, input: {} }), props.chatId),
  );
  const { agentNames } = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  );
  return props.draw(
    summary === undefined ? (props.drawn ?? props.page) : avalonChatTitle(summary, agentNames),
  );
}
