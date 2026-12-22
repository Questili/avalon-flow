import { AVALON_CHOICE_CARD_TTL_MS } from "@t3tools/contracts";

import { iso } from "../dayText.ts";
import type { WhyWindow } from "./AvalonWhy.ts";

export function heldSources({
  sql,
  orgId,
  chatId,
  messageId,
  wakeupId,
  now,
  match,
  source,
}: WhyWindow) {
  const pendingPerson = sql`CASE WHEN json_array_length(CASE WHEN json_valid(w.awaiting_json) THEN w.awaiting_json END) = 1 THEN
    (SELECT p.person_id FROM avalon_people p WHERE p.org_id = w.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(CASE WHEN json_valid(w.awaiting_json) THEN w.awaiting_json END, '$[0]')) END`;
  const awaiting = sql`AND w.closed_at IS NULL AND json_array_length(CASE WHEN json_valid(w.awaiting_json) THEN w.awaiting_json END) > 0`;
  const openChoice = sql`${awaiting} AND (w.type <> 'choice' OR w.updated_at > ${iso(now - AVALON_CHOICE_CARD_TTL_MS)}
    OR json_type(CASE WHEN json_valid(w.state_json) THEN w.state_json END, '$.untilAnswered') = 'true')`;
  const posts = source(
    "held_post",
    {
      id: sql`h.hold_id`,
      at: sql`h.held_at`,
      chatId: sql`h.chat_id`,
      agentId: sql`h.agent_id`,
      personId: sql`h.person_id`,
      until: sql`h.deliver_at`,
      wakeupId: sql`h.why_wakeup_id`,
      code: sql`COALESCE(h.why_code, 'post_held')`,
    },
    sql`avalon_held_posts h`,
    sql`AND h.org_id = ${orgId} AND h.delivered_at IS NULL
    ${match(sql`h.chat_id`, chatId)} ${match(sql`h.why_wakeup_id`, wakeupId)}`,
  );
  const routes = source(
    "handoff",
    {
      id: sql`h.message_id`,
      at: sql`h.created_at`,
      chatId: sql`w.chat_id`,
      messageId: sql`m.message_id`,
      agentId: sql`h.from_agent_id`,
      targetAgentId: sql`h.to_agent_id`,
      personId: pendingPerson,
      code: sql`'route_approval'`,
      wakeupId: sql`anchor.source_wakeup_id`,
    },
    sql`avalon_handoffs h JOIN avalon_widgets w ON w.org_id = h.org_id AND w.widget_id = h.route_widget_id
    JOIN avalon_messages m ON m.org_id = h.org_id AND m.message_id = h.message_id
    JOIN avalon_messages anchor ON anchor.org_id = w.org_id AND anchor.message_id = w.message_id`,
    sql`AND h.org_id = ${orgId} AND h.route_state IN ('pending', 'waited') ${openChoice}
    ${chatId === undefined ? sql`` : sql`AND (w.chat_id = ${chatId} OR m.chat_id = ${chatId})`}
    ${match(sql`m.message_id`, messageId)} ${match(sql`anchor.source_wakeup_id`, wakeupId)}`,
  );
  const connections = source(
    "connection_ask",
    {
      id: sql`a.ask_id`,
      at: sql`a.proposed_at`,
      chatId: sql`w.chat_id`,
      messageId: sql`w.message_id`,
      agentId: sql`a.agent_id`,
      personId: pendingPerson,
      wakeupId: sql`a.wakeup_id`,
      code: sql`'awaiting_confirmation'`,
    },
    sql`avalon_connection_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
    JOIN avalon_connections c ON c.org_id = a.org_id AND c.connection_id = a.connection_id`,
    sql`AND a.org_id = ${orgId} AND a.state = 'open' AND c.person_id IS NULL ${openChoice}
    ${match(sql`w.chat_id`, chatId)} ${match(sql`w.message_id`, messageId)} ${match(sql`a.wakeup_id`, wakeupId)}`,
  );
  const asks = source(
    "ask",
    {
      id: sql`a.ask_id`,
      at: sql`a.asked_at`,
      chatId: sql`w.chat_id`,
      messageId: sql`w.message_id`,
      agentId: sql`a.agent_id`,
      personId: pendingPerson,
      wakeupId: sql`m.source_wakeup_id`,
      code: sql`'awaiting_answer'`,
    },
    sql`avalon_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id`,
    sql`AND a.org_id = ${orgId} AND a.ending IS NULL AND a.expires_at > ${now} ${awaiting}
    ${chatId === undefined ? sql`` : sql`AND (w.chat_id = ${chatId} OR a.asker_chat_id = ${chatId})`}
    ${match(sql`w.message_id`, messageId)} ${match(sql`m.source_wakeup_id`, wakeupId)}`,
  );
  const changes = source(
    "profile_change",
    {
      id: sql`p.change_id`,
      at: sql`p.proposed_at`,
      chatId: sql`w.chat_id`,
      messageId: sql`w.message_id`,
      agentId: sql`p.agent_id`,
      personId: pendingPerson,
      wakeupId: sql`p.wakeup_id`,
      code: sql`'awaiting_confirmation'`,
    },
    sql`avalon_profile_changes p JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id`,
    sql`AND p.org_id = ${orgId} AND p.applied_at IS NULL AND p.declined_at IS NULL ${openChoice}
    ${match(sql`w.chat_id`, chatId)} ${match(sql`w.message_id`, messageId)} ${match(sql`p.wakeup_id`, wakeupId)}`,
  );
  return [...(messageId === undefined ? [posts] : []), routes, connections, asks, changes];
}
