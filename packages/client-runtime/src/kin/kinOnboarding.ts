/**
 * First-run onboarding models shared by web and phone:
 * - Owner live setup checklist derived from real workspace state.
 * - Teammate first step: say something to the Chief of staff.
 */

import type {
  KinAgentId,
  KinChatSummary,
  KinConnection,
  KinGitHubStatus,
  KinOrgId,
  KinPersonMailbox,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { kinIsDirectChatWith } from "./kinPeopleChat.ts";

export type KinSetupStepAction = "open:chief" | "settings:team" | "settings:connections";

export interface KinSetupStep {
  readonly title: string;
  readonly detail: string;
  readonly done: boolean;
  readonly action: KinSetupStepAction;
  readonly actionLabel: string;
}

export interface KinOwnerSetupChecklist {
  readonly steps: readonly KinSetupStep[];
  readonly completed: number;
  readonly total: number;
  readonly allDone: boolean;
}

export interface KinOwnerSetupSignals {
  readonly chiefChatted: boolean;
  readonly teammateInvited: boolean;
  readonly connectionAdded: boolean;
}

export const KIN_ONBOARDING_COPY = {
  ownerTitle: msg("Set up your workspace"),
  chiefWalkthroughPrompt: msg(
    "Let's do the 90-second company walkthrough: ask me about our company, what we sell, our team, and our tools like you're a new hire.",
  ),
  chiefStarterPrompt: msg("Give me a quick overview of how you can help run our company here."),
  hideFromHome: msg("Hide"),
  teammateTitle: msg("Message Chief of staff"),
  teammateDetail: msg("Your company's assistant. Ask it anything."),
  stepDoneLabel: msg("Done"),
  progress: (completed: number, total: number) => `${completed} / ${total}`,
} as const;

/**
 * Whether the viewer's own chat with the Chief of staff holds a message. Read from the chat's
 * members, since a co-owner's chat is not the owner's `ownerChatId`.
 */
export function kinChiefChatted(
  chats: ReadonlyArray<Pick<KinChatSummary, "orgId" | "kind" | "members" | "lastMessageAt">>,
  chief: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId | null;
    readonly me: ReadonlySet<string>;
  },
): boolean {
  const { orgId, agentId, me } = chief;
  return (
    agentId !== null &&
    chats.some(
      (chat) =>
        chat.orgId === orgId &&
        chat.lastMessageAt !== null &&
        kinIsDirectChatWith(chat, agentId) &&
        chat.members.some(
          ({ principal }) => principal._tag === "person" && me.has(principal.personId),
        ),
    )
  );
}

/**
 * Whether mail, GitHub or another company service works now. A connection waiting for a sign-in or
 * failing leaves the step open; `github` is null where the host doesn't answer for it.
 */
export function kinHasActiveConnection(
  connections: {
    readonly connections: ReadonlyArray<Pick<KinConnection, "state">>;
    readonly mailboxes?: ReadonlyArray<Pick<KinPersonMailbox, "state">> | undefined;
  } | null,
  github: Pick<KinGitHubStatus, "account"> | null,
): boolean {
  const active = (row: Pick<KinConnection, "state">) => row.state === "active";
  return (
    (github?.account != null && github.account.problem === null) ||
    connections?.connections.some(active) === true ||
    connections?.mailboxes?.some(active) === true
  );
}

export function kinOwnerSetupChecklist(signals: KinOwnerSetupSignals): KinOwnerSetupChecklist {
  const steps: KinSetupStep[] = [
    {
      title: msg("Message Chief of staff"),
      detail: msg("Tell me about your company like you'd tell a new hire"),
      done: signals.chiefChatted,
      action: "open:chief",
      actionLabel: msg("Start walkthrough"),
    },
    {
      title: msg("Invite a teammate"),
      detail: msg("Share chats and Spaces with only the access each person needs."),
      done: signals.teammateInvited,
      action: "settings:team",
      actionLabel: msg("Invite"),
    },
    {
      title: msg("Connect mail or GitHub"),
      detail: msg("Let agents read incoming mail, spot bills, and help in repos."),
      done: signals.connectionAdded,
      action: "settings:connections",
      actionLabel: msg("Connect"),
    },
  ];
  const completed = steps.filter((step) => step.done).length;
  return {
    steps,
    completed,
    total: steps.length,
    allDone: completed === steps.length,
  };
}

/** Per-person, per-company key so dismissing onboarding on one account never hides it on another. */
export function kinOnboardingDismissKey(
  environmentId: string,
  orgId: string,
  personId: string,
): string {
  return `${environmentId}:${orgId}:${personId}`;
}

/** The same, for the one question a new owner is asked: their name (`kinOwnerToName`). */
export const kinOwnerNameAskedKey = (environmentId: string, orgId: string, personId: string) =>
  `${kinOnboardingDismissKey(environmentId, orgId, personId)}:name`;
