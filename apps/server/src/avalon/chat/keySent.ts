import type { AvalonMessageId } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

/**
 * Words a person's coding agent sent through its key (`tasksKey/chat.ts`). The send's client id
 * starts `key:`, and the repository stores it as `send:key:…` (`storedClientId`). Whatever decides
 * that a person said, asked, answered or approved something themselves reads this, and only this.
 */
export const KEY_SENT = "key:";
/** How the repository stores a key's send id (`AvalonChatRepository.storedClientId("send", …)`). */
export const KEY_SENT_STORED = `send:${KEY_SENT}`;
const KEY_ACT_STORED = `act:${KEY_SENT}`;

/** Whether a stored request or origin id carries a key's request id (`…key:<session>:…`). */
export const isKeyRequest = (stored: string) =>
  stored.startsWith(KEY_SENT) || stored.includes(`:${KEY_SENT}`) || stored.includes(`"${KEY_SENT}`);
/** SQL over a trusted column name, for `sql.literal`: that row was written through a key. */
export const keyRequestSql = (column: string) =>
  `(substr(${column}, 1, ${KEY_SENT.length}) = '${KEY_SENT}' OR instr(${column}, ':${KEY_SENT}') > 0
    OR instr(${column}, '"${KEY_SENT}') > 0)`;

/** The client id a key's send carries: one per key and request. */
export const keySentClientId = (sessionId: string, request: string) =>
  `${KEY_SENT}${sessionId}:${request}`;

/** Whether a stored client id is a key's send. */
export const isKeySent = (stored: string | null | undefined) =>
  stored?.startsWith(KEY_SENT_STORED) === true || stored?.startsWith(KEY_ACT_STORED) === true;

/** SQL over a trusted column name, for `sql.literal`: that message was sent through a key. */
export const keySentSql = (column: string) =>
  `(substr(COALESCE(${column}, ''), 1, ${KEY_SENT_STORED.length}) = '${KEY_SENT_STORED}'
    OR substr(COALESCE(${column}, ''), 1, ${KEY_ACT_STORED.length}) = '${KEY_ACT_STORED}')`;

/** The client id of the copy "take private" posts as a person's words (`AvalonHandoff.takePrivate`). */
export const takenPrivateClientId = (messageId: string) => `private:${messageId}`;
const TAKEN_PRIVATE_STORED = "send:private:";

/**
 * SQL over a trusted alias, for `sql.literal`: message `m` is words its author typed where it
 * stands, not Avalon's "take private" copy, not sent through a key, not carried from elsewhere. The
 * one test of a person's own word; `ownWords.guard.test.ts` keeps every reader on it.
 */
export const typedSql = (m: string) =>
  `(${m}.author_kind = 'human' AND ${m}.origin_json IS NULL AND NOT ${takenPrivateSql(m)}
    AND NOT ${keySentSql(`${m}.client_message_id`)})`;

/** SQL over a trusted alias, for `sql.literal`: message `m` is Avalon's "take private" copy. */
export const takenPrivateSql = (m: string) =>
  `(substr(COALESCE(${m}.client_message_id, ''), 1, ${TAKEN_PRIVATE_STORED.length}) = '${TAKEN_PRIVATE_STORED}')`;

/** `typedSql`, by `person` in chat `chat`: whatever trusts their own words in a chat asks this. */
export const typedBy = (
  sql: SqlClient.SqlClient,
  m: string,
  person: Fragment | string,
  chat: Fragment | string,
) =>
  sql`(${sql.literal(typedSql(m))}
    AND ${sql.literal(`${m}.author_person_id`)} = ${person} AND ${sql.literal(`${m}.chat_id`)} = ${chat})`;

/**
 * SQL over a trusted alias, for `sql.literal`: wake event `e` carries what a key did, its message
 * or a task change or comment written through it (`coding_agent_key`).
 */
export const keyEventSql = (e: string) =>
  `(EXISTS (SELECT 1 FROM avalon_messages km WHERE km.org_id = ${e}.org_id
      AND km.message_id = json_extract(${e}.json, '$.messageId')
      AND ${keySentSql("km.client_message_id")})
    OR (${e}.tag = 'record.changed'
      AND EXISTS (SELECT 1 FROM avalon_record_changes kc WHERE kc.org_id = ${e}.org_id
        AND kc.record_id = json_extract(${e}.json, '$.recordId')
        AND kc.seq = json_extract(${e}.json, '$.seq') AND kc.coding_agent_key IS NOT NULL)))`;

export const KEY_MESSAGE_SOURCE_PREFIX = "key-message:";
export const keyMessageSourceKey = (messageId: AvalonMessageId) =>
  `${KEY_MESSAGE_SOURCE_PREFIX}${messageId}`;
