/**
 * First-run onboarding models shared by web and phone:
 * - Owner live setup checklist derived from real workspace state.
 * - Teammate role-aware welcome card with three everyday starting points.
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

export type KinSetupStepId = "company" | "ai-account" | "chief-chat" | "teammate" | "connection";

export type KinSetupStepAction =
  | "settings:company"
  | "settings:providers"
  | "open:chief"
  | "settings:team"
  | "settings:connections";

export interface KinSetupStep {
  readonly id: KinSetupStepId;
  readonly title: string;
  readonly detail: string;
  /** What the step still needs before it can work, shown under it. */
  readonly note?: string;
  readonly done: boolean;
  readonly action: KinSetupStepAction;
  readonly actionLabel: string;
  /** True when the step can be reopened cleanly even after completion (e.g. walkthrough). */
  readonly resumable?: boolean;
  readonly resumeLabel?: string;
}

export interface KinOwnerSetupChecklist {
  readonly steps: readonly KinSetupStep[];
  readonly completed: number;
  readonly total: number;
  readonly allDone: boolean;
}

export interface KinOwnerSetupSignals {
  readonly companyReady: boolean;
  readonly aiSignedIn: boolean;
  /** The host hasn't said yet whether an account is signed in, so nothing claims none is. */
  readonly aiChecking?: boolean;
  readonly chiefChatted: boolean;
  readonly teammateInvited: boolean;
  readonly connectionAdded: boolean;
  /** False when no Chief of staff agent exists yet; never substitute a random specialist. */
  readonly hasChief?: boolean;
  /**
   * False on surfaces that cannot open host provider sign-in directly. The host tells a chat-only
   * session of no accounts at all, so there `aiSignedIn: false` means unknown, not signed out.
   */
  readonly canManageProviders?: boolean;
}

export interface KinTeammateWelcomeAction {
  readonly id: "chief" | "tasks" | "notifications";
  readonly title: string;
  readonly detail: string;
}

export const KIN_ONBOARDING_COPY = {
  ownerTitle: msg("Set up your workspace"),
  ownerSubtitle: msg("Finish these steps to get your team and agents running smoothly."),
  ownerAllDone: msg("Your workspace is all set up."),
  chiefWalkthroughPrompt: msg(
    "Let's do the 90-second company walkthrough: ask me about our company, what we sell, our team, and our tools like you're a new hire.",
  ),
  chiefStarterPrompt: msg("Give me a quick overview of how you can help run our company here."),
  hideFromHome: msg("Hide"),
  reopenInGuides: msg("You can reopen this anytime in Guides."),
  openGuides: msg("Open Guides"),
  teammateTitle: msg("Welcome to Avalon Flow"),
  teammateSubtitle: msg("Here are a few quick ways to get started with your team."),
  teammateDismiss: msg("Got it"),
  stepDoneLabel: msg("Done"),
  resumeLabel: msg("Resume"),
  connectAiFirst: msg("Your Chief of staff can't reply until an AI account is connected."),
  connectAi: msg("Connect AI account"),
  connectAiOnComputer: msg(
    "If your Chief of staff doesn't reply, sign in to an AI account on your computer, in Settings → Team & agents → AI accounts.",
  ),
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
  const hasChief = signals.hasChief !== false;
  const needsAi = !signals.aiSignedIn && signals.aiChecking !== true;
  const connectFirst = needsAi && signals.canManageProviders !== false;
  const chiefNote = connectFirst
    ? KIN_ONBOARDING_COPY.connectAiFirst
    : needsAi && !signals.chiefChatted
      ? KIN_ONBOARDING_COPY.connectAiOnComputer
      : null;
  const steps: KinSetupStep[] = [
    {
      id: "company",
      title: msg("Company name & country"),
      detail: msg("Sets your currency, timezone, and workspace identity."),
      done: signals.companyReady,
      action: "settings:company",
      actionLabel: msg("Set up"),
    },
    ...(signals.canManageProviders === false
      ? []
      : [
          {
            id: "ai-account" as const,
            title: msg("Sign in to an AI account"),
            detail: msg("Powers your Chief of staff and specialist agents."),
            done: signals.aiSignedIn,
            action: "settings:providers" as const,
            actionLabel: msg("Connect"),
          },
        ]),
    {
      id: "chief-chat",
      title: msg("90-second company walkthrough"),
      detail: msg("Tell me about your company like you'd tell a new hire"),
      ...(chiefNote === null ? {} : { note: chiefNote }),
      done: signals.chiefChatted,
      action: connectFirst ? "settings:providers" : "open:chief",
      actionLabel: connectFirst
        ? KIN_ONBOARDING_COPY.connectAi
        : hasChief
          ? msg("Start walkthrough")
          : msg("Create Chief of staff"),
      ...(hasChief
        ? {
            resumable: true,
            resumeLabel: connectFirst
              ? KIN_ONBOARDING_COPY.connectAi
              : KIN_ONBOARDING_COPY.resumeLabel,
          }
        : {}),
    },
    {
      id: "teammate",
      title: msg("Invite a teammate"),
      detail: msg("Share chats and Spaces with only the access each person needs."),
      done: signals.teammateInvited,
      action: "settings:team",
      actionLabel: msg("Invite"),
    },
    {
      id: "connection",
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

export function kinTeammateWelcomeActions(input: {
  readonly hasTasks: boolean;
  /** False when no Chief of staff chat is reachable for this teammate. */
  readonly hasChief?: boolean;
}): readonly KinTeammateWelcomeAction[] {
  return [
    ...(input.hasChief === false
      ? []
      : [
          {
            id: "chief" as const,
            title: msg("Message Chief of staff"),
            detail: msg("Ask a question, draft an update, or hand off a task."),
          },
        ]),
    ...(input.hasTasks
      ? [
          {
            id: "tasks" as const,
            title: msg("View your tasks"),
            detail: msg("See what is assigned to you and what is due soon."),
          },
        ]
      : []),
    {
      id: "notifications",
      title: msg("Notifications & quiet hours"),
      detail: msg("Choose when alerts reach you and when chats settle."),
    },
  ];
}

/** Per-person, per-company key so dismissing onboarding on one account never hides it on another. */
export function kinOnboardingDismissKey(
  environmentId: string,
  orgId: string,
  personId: string,
): string {
  return `${environmentId}:${orgId}:${personId}`;
}
