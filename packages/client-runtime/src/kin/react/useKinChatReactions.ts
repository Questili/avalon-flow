import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  KinChatMember,
  KinMessage,
  KinReaction,
  KinReactionEmoji,
  KinWidget,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";

import type { KinFeedViewer } from "../kinChatFeed.ts";
import {
  indexKinMembersById,
  indexKinReactionsByMessage,
  kinReactionChipsForMessage,
  kinReactionToggle,
  kinViewerMemberId,
  type KinReactionChip,
} from "../kinReactions.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** Cards the host takes reactions on; it still refuses the rest (approval and deferral cards). */
const REACTABLE_WIDGETS: ReadonlySet<string> = new Set(["choice", "task", "routine"]);

/** Whether a message takes a reaction here: posted, and plain or one of the reactable cards. */
export const kinMessageReactable = (
  message: Pick<KinMessage, "status" | "widgetId">,
  widget: Pick<KinWidget, "type" | "state" | "closedAt"> | undefined,
): boolean => {
  if (message.status !== "posted") return false;
  if (message.widgetId === null) return true;
  if (widget === undefined || !REACTABLE_WIDGETS.has(widget.type)) return false;
  if (widget.type === "choice") {
    if (widget.closedAt !== null) return false;
    if (typeof widget.state === "object" && widget.state !== null) {
      const state = widget.state as {
        readonly askId?: unknown;
        readonly answer?: unknown;
        readonly send?: unknown;
      };
      if (state.askId !== undefined || state.answer !== undefined || state.send !== undefined)
        return false;
    }
  }
  return true;
};

/** A chat's reactions: who may react, each message's chips, and the toggle a chip or picker sends. */
export function makeKinChatReactionHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient, useAtomCommand } = app;

  function useKinChatReactions(input: {
    readonly environmentId: EnvironmentId;
    readonly members: ReadonlyArray<KinChatMember>;
    readonly viewer: Pick<KinFeedViewer, "personId" | "agentNames" | "memberNames">;
    readonly reactions: ReadonlyArray<KinReaction>;
    readonly resolve: M;
  }) {
    const { environmentId, members, viewer, resolve } = input;
    const canReactHere = useAtomValue(kinClient.react.permissionAtom(environmentId));
    const react = useAtomCommand(kinClient.react, "react");
    const viewerMemberId = kinViewerMemberId(members, viewer.personId);
    // A guest reads the chat but never reacts in it.
    const canReact =
      canReactHere &&
      viewerMemberId !== null &&
      members.some((member) => member.memberId === viewerMemberId && member.role !== "guest");
    const membersById = indexKinMembersById(members);
    const reactorName = (memberId: string) => {
      const member = membersById.get(memberId);
      if (member === undefined) return null;
      return member.principal._tag === "agent"
        ? (viewer.agentNames.get(member.principal.agentId) ?? resolve(msg("Agent")))
        : (viewer.memberNames?.get(memberId) ?? resolve(msg("Member")));
    };
    const reactionsByMessage = indexKinReactionsByMessage(input.reactions);
    const chips = (messageId: KinMessage["messageId"]): ReadonlyArray<KinReactionChip> =>
      kinReactionChipsForMessage(reactionsByMessage.get(messageId), viewerMemberId, reactorName);
    const toggleReaction = (
      current: ReadonlyArray<KinReactionChip>,
      messageId: KinMessage["messageId"],
      emoji: KinReactionEmoji,
    ) => void react({ environmentId, input: kinReactionToggle(current, messageId, emoji) });
    /** A message's chips and its toggle, null where this person may not react to it. */
    const forMessage = (
      message: Pick<KinMessage, "messageId" | "status" | "widgetId">,
      widget: Pick<KinWidget, "type" | "state" | "closedAt"> | undefined,
    ) => {
      const shown = chips(message.messageId);
      return {
        chips: shown,
        onReact:
          canReact && kinMessageReactable(message, widget)
            ? (emoji: KinReactionEmoji) => toggleReaction(shown, message.messageId, emoji)
            : null,
      };
    };
    return {
      canReact,
      viewerMemberId,
      membersById,
      reactorName,
      reactionsByMessage,
      chips,
      toggleReaction,
      forMessage,
    };
  }

  return { useKinChatReactions };
}
