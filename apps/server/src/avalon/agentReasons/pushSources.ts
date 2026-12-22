import type { WhyWindow } from "./AvalonWhy.ts";

export function pushSources({
  sql,
  input,
  orgId,
  chatId,
  messageId,
  wakeupId,
  match,
  source,
}: WhyWindow) {
  return [
    source(
      "push",
      {
        id: sql`CAST(p.seq AS TEXT)`,
        at: sql`p.at`,
        chatId: sql`p.chat_id`,
        personId: sql`p.person_id`,
        messageId: sql`p.message_id`,
        wakeupId: sql`m.source_wakeup_id`,
        code: sql`p.reason`,
        platform: sql`p.platform`,
        pushOutcome: sql`p.outcome`,
        httpStatus: sql`p.http_status`,
      },
      sql`avalon_push_outcomes p LEFT JOIN avalon_messages m ON m.org_id = p.org_id
    AND m.chat_id = p.chat_id AND m.message_id = p.message_id`,
      sql`AND p.org_id = ${orgId} ${match(sql`p.chat_id`, chatId)}
    ${match(sql`p.person_id`, input.personId)} ${match(sql`m.source_wakeup_id`, wakeupId)}
    ${messageId === undefined ? sql`` : sql`AND (p.message_id = ${messageId} OR m.reply_to = ${messageId})`}`,
    ),
  ];
}
