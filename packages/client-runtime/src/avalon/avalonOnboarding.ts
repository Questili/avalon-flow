/** A teammate's first step: say something to the Chief of staff. Shared by web and phone. */

import type { AvalonAgentId, AvalonChatSummary, AvalonOrgId } from "@t3tools/contracts";
import { msg } from "gt-i18n";

import { avalonIsDirectChatWith } from "./avalonPeopleChat.ts";

export const AVALON_ONBOARDING_COPY = {
  chiefStarterPrompt: msg("Give me a quick overview of how you can help run our company here."),
  hideFromHome: msg("Hide"),
  teammateTitle: msg("Message Chief of staff"),
  teammateDetail: msg("Your company's assistant. Ask it anything."),
} as const;

/**
 * Whether the viewer's own chat with the Chief of staff holds a message. Read from the chat's
 * members, since a co-owner's chat is not the owner's `ownerChatId`.
 */
export function avalonChiefChatted(
  chats: ReadonlyArray<Pick<AvalonChatSummary, "orgId" | "kind" | "members" | "lastMessageAt">>,
  chief: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId | null;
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
        avalonIsDirectChatWith(chat, agentId) &&
        chat.members.some(
          ({ principal }) => principal._tag === "person" && me.has(principal.personId),
        ),
    )
  );
}

/** Per-person, per-company key so dismissing onboarding on one account never hides it on another. */
export function avalonOnboardingDismissKey(
  environmentId: string,
  orgId: string,
  personId: string,
): string {
  return `${environmentId}:${orgId}:${personId}`;
}

/** The same, for the one question a new owner is asked: their name (`avalonOwnerToName`). */
export const avalonOwnerNameAskedKey = (environmentId: string, orgId: string, personId: string) =>
  `${avalonOnboardingDismissKey(environmentId, orgId, personId)}:name`;
