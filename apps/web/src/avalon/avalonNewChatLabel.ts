import { msg } from "gt-react";

/**
 * What the "+" offers, from the items this person's menu holds: every one of them and never more,
 * so a member is never promised an agent or a teammate.
 */
export function avalonNewChatLabel(offers: {
  readonly group: boolean;
  readonly agent: boolean;
  readonly teammate: boolean;
}) {
  const { group, agent, teammate } = offers;
  if (group && agent && teammate) return msg("New chat, group, agent or teammate");
  if (group && agent) return msg("New chat, group or agent");
  if (group && teammate) return msg("New chat, group or teammate");
  if (agent && teammate) return msg("New chat, agent or teammate");
  if (group) return msg("New chat or group");
  if (agent) return msg("New chat or agent");
  if (teammate) return msg("New chat or teammate");
  return msg("New chat");
}
