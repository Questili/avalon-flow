import { msg } from "gt-react";

/**
 * What the "+" offers, from the items this person's menu holds: never more than it holds, so a
 * member is never promised an agent or a teammate.
 */
export function kinNewChatLabel(offers: {
  readonly group: boolean;
  readonly agent: boolean;
  readonly teammate: boolean;
}) {
  if (offers.group && offers.agent && offers.teammate)
    return msg("New chat, group, agent or teammate");
  return offers.group ? msg("New chat or group") : msg("New chat");
}
