import {
  AvalonChoiceCardState,
  type AvalonChatId,
  type AvalonMessageId,
  type AvalonOrgId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { oneLine } from "../text.ts";
import { STILL_OPEN } from "../questions/openQuestions.ts";
import { shortHash } from "../shortHash.ts";
import { askedTitle } from "./cardWords.ts";
import type { AvalonDecision } from "./MemoryWriter.ts";

/**
 * Decisions saved to memory by code, with no model in the path: the chosen answer as the owner's,
 * and the card's question and explanation as the asking agent's (`cardWords.ts`). Each id comes
 * from the card, so the same decision is saved once however often it is seen.
 */

const TITLE_MAX = 240;
const decodeChoice = Schema.decodeUnknownOption(AvalonChoiceCardState);
const idOf = (orgId: AvalonOrgId, what: string) =>
  AvalonMemoryItemId.make(`decision-${shortHash(`${orgId}\u0000${what}`, 16)}`);
const chatSource = (chatId: AvalonChatId, messageId: AvalonMessageId) =>
  `${STORED_ID.prefix}chat:${chatId}:message:${messageId}`;

/**
 * The owner level's answer on an agent's choice card: what they chose, and what was asked. None
 * for a card that sends something out (its send is the record) or whose state isn't a choice.
 */
export const cardDecision = (input: {
  readonly orgId: AvalonOrgId;
  readonly widget: AvalonWidget;
  readonly label: string;
  /** The answerer's handle, as memory names who said a thing. */
  readonly by: string;
  /** Outside-read stamp of the turn that wrote the card, if any. */
  readonly outsideSource?: string;
}): AvalonDecision | undefined => {
  const card = Option.getOrUndefined(decodeChoice(input.widget.state));
  if (card === undefined || card.send !== undefined) return undefined;
  const others = card.options
    .map((option) => option.label)
    .filter((label) => label !== input.label);
  const detail = card.detail?.trim() ?? "";
  return {
    itemId: idOf(input.orgId, `card:${input.widget.widgetId}`),
    title: askedTitle(
      oneLine(
        card.question.startsWith(STILL_OPEN)
          ? card.question.slice(STILL_OPEN.length)
          : card.question,
      ).slice(0, TITLE_MAX),
    ),
    body: `Chose “${oneLine(input.label)}”${others.length === 0 ? "" : ` over ${others.map((label) => `“${oneLine(label)}”`).join(", ")}`}.`,
    ...(detail === "" ? {} : { askerWrote: detail }),
    saidBy: input.by,
    trust: "owner",
    source: chatSource(input.widget.chatId, input.widget.messageId),
    chat: input.widget.chatId,
    link: `card:${input.widget.widgetId}`,
    ...(input.outsideSource === undefined ? {} : { outsideSource: input.outsideSource }),
  };
};
