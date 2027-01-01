import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonChatMember,
  AvalonMessage,
  AvalonReaction,
  AvalonReactionEmoji,
  AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, type M } from "gt-i18n";

import { AVALON_CHAT_COPY, type AvalonFeedViewer } from "../avalonChatFeed.ts";
import {
  indexAvalonMembersById,
  indexAvalonReactionsByMessage,
  avalonReactionChipsForMessage,
  avalonReactionToggle,
  avalonViewerMemberId,
  type AvalonReactionChip,
} from "../avalonReactions.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";
import { makeAvalonTapHooks } from "./avalonTap.ts";

/** Cards the host takes reactions on; it still refuses the rest (approval and deferral cards). */
const REACTABLE_WIDGETS: ReadonlySet<string> = new Set(["choice", "task", "routine"]);

/** Whether a message takes a reaction here: posted, and plain or one of the reactable cards. */
export const avalonMessageReactable = (
  message: Pick<AvalonMessage, "status" | "widgetId">,
  widget: Pick<AvalonWidget, "type" | "state" | "closedAt"> | undefined,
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
      if (state.askId !== undefined || state.answer != null || state.send !== undefined)
        return false;
    }
  }
  return true;
};

/** A chat's reactions: who may react, each message's chips, and the toggle a chip or picker sends. */
export function makeAvalonChatReactionHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient } = app;
  const { useAvalonTap } = makeAvalonTapHooks(app);

  function useAvalonChatReactions(input: {
    readonly environmentId: EnvironmentId;
    readonly members: ReadonlyArray<AvalonChatMember>;
    readonly viewer: Pick<AvalonFeedViewer, "personId" | "agentNames" | "memberNames">;
    readonly reactions: ReadonlyArray<AvalonReaction>;
    readonly resolve: M;
  }) {
    const { environmentId, members, viewer, resolve } = input;
    const canReactHere = useAtomValue(avalonClient.react.permissionAtom(environmentId));
    const react = useAvalonTap(avalonClient.react, resolve);
    const viewerMemberId = avalonViewerMemberId(members, viewer.personId);
    // A guest reads the chat but never reacts in it.
    const canReact =
      canReactHere &&
      viewerMemberId !== null &&
      members.some((member) => member.memberId === viewerMemberId && member.role !== "guest");
    const membersById = indexAvalonMembersById(members);
    const reactorName = (memberId: string) => {
      const member = membersById.get(memberId);
      if (member === undefined) return null;
      return member.principal._tag === "agent"
        ? (viewer.agentNames.get(member.principal.agentId) ?? resolve(msg("Agent")))
        : (viewer.memberNames?.get(memberId) ?? resolve(msg("Member")));
    };
    const reactionsByMessage = indexAvalonReactionsByMessage(input.reactions);
    const chips = (messageId: AvalonMessage["messageId"]): ReadonlyArray<AvalonReactionChip> =>
      avalonReactionChipsForMessage(reactionsByMessage.get(messageId), viewerMemberId, reactorName);
    const toggleReaction = (
      current: ReadonlyArray<AvalonReactionChip>,
      messageId: AvalonMessage["messageId"],
      emoji: AvalonReactionEmoji,
    ) =>
      void react(
        { environmentId, input: avalonReactionToggle(current, messageId, emoji) },
        AVALON_CHAT_COPY.reactionFailed,
      );
    /** A message's chips and its toggle, null where this person may not react to it. */
    const forMessage = (
      message: Pick<AvalonMessage, "messageId" | "status" | "widgetId">,
      widget: Pick<AvalonWidget, "type" | "state" | "closedAt"> | undefined,
    ) => {
      const shown = chips(message.messageId);
      return {
        chips: shown,
        onReact:
          canReact && avalonMessageReactable(message, widget)
            ? (emoji: AvalonReactionEmoji) => toggleReaction(shown, message.messageId, emoji)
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

  return { useAvalonChatReactions };
}
