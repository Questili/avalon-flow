import {
  AvalonChatId,
  EnvironmentId,
  AVALON_MESSAGE_LINKS_CAP,
  type AvalonChatMember,
  type AvalonMessage,
  type AvalonMessageFileChip,
  type AvalonMessageLink,
  type AvalonMessageLinkTarget,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonTurnChanges,
} from "@t3tools/contracts";
import { type AvalonRefToken, avalonRefsIn, linkableText } from "@t3tools/shared/avalonMentions";
import {
  hasThreadLinks,
  parseThreadLinkHref,
  replaceThreadLinks,
  threadLinkRefs,
} from "@t3tools/shared/threadLinks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { cutLine, oneLine } from "../text.ts";
import { chatPeople } from "../files/chatFiles.ts";
import { chips as fileChips } from "../files/visibility.ts";
import { shortHash } from "../shortHash.ts";
import { turnChanges } from "../lead/turnChanges.ts";
import { attachOutsideMedia } from "../media/messageMedia.ts";
import { accessSql, isOwnerLevelSql, ownerLevel } from "../people/AvalonAccess.ts";
import { docSeenBy } from "../docs/access.ts";
import {
  recordsTitledIn,
  type TitledRecord,
  titlesFor,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import {
  asWritten,
  docLink,
  type NamedKey,
  QUOTE_MAX,
  namesOf,
  readersOf,
  recordLink,
  refsFor,
  type RefReaders,
  type Refs,
  whosOf,
  withCurrentKeys,
  writeRefs,
} from "./refNames.ts";

/** A name Avalon knows and where it goes. */
export interface LinkName {
  readonly name: string;
  readonly to: AvalonMessageLinkTarget;
  readonly note: string | null;
  /** An agent's name also links as "finance chat", in any case. */
  readonly chat?: boolean;
  /** Match regardless of letter case (safe for multi-word titles, never single common words). */
  readonly ignoreCase?: boolean;
}

const KEY = /(?<![\p{L}\p{N}-])([A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8})(?![\p{L}\p{N}-])/gu;
const SETTINGS = /(?<![\p{L}\p{N}])Settings(?![\p{L}\p{N}])/gu;
// Shorter names are ordinary words too often ("HR", "Ops" stay plain).
const MIN_NAME = 3;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The document numbers a message writes, such as INV-12 or W-3, in order. */
export const keysIn = (body: string): ReadonlyArray<string> => [
  ...new Set([...linkableText(body).matchAll(KEY)].map((match) => match[1]!)),
];

// A printed document number has a digit and a separator: INV/26-27/004, PO-2026-17.
const NUMBER = /(?<![\p{L}\p{N}/-])([\p{L}\p{N}]+(?:[/-][\p{L}\p{N}]+)+)(?![\p{L}\p{N}/-])/gu;

/** What in a message could be a printed number, for looking those up and no others. */
export const numbersIn = (body: string): ReadonlyArray<string> =>
  [...linkableText(body).matchAll(NUMBER)]
    .map((match) => match[1]!)
    .filter((token) => /\d/.test(token));

const around = (pattern: string, flags: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, flags);

/**
 * What a message names among `names` and `keys`, by exact spelling: keys (INV-1), ids and printed
 * numbers (INV/26-27/004) of records, and whole names of agents, people, records and docs,
 * case and all ("Finance", not "finance"), longest first, each once. An agent also matches as
 * "<name> chat" in any case. Built once for a batch; its patterns run only where a name appears.
 */
export function linkMatcher(
  names: ReadonlyArray<LinkName>,
  keys: ReadonlyMap<string, Omit<AvalonMessageLink, "text">>,
  settings: boolean,
) {
  const matching = (some: ReadonlyArray<LinkName>) =>
    some
      .filter((one) => one.name.trim().length >= MIN_NAME)
      .map((one) => ({
        name: one.name,
        lower: one.name.toLowerCase(),
        link: { to: one.to, note: one.note },
        ignoreCase: one.ignoreCase === true,
        exact: around(escape(one.name), one.ignoreCase === true ? "giu" : "gu"),
        chat: one.chat === true ? around(`${escape(one.name)}\\s+chat`, "giu") : null,
      }));
  const shared = matching(names);
  // `own` is what one message calls things: there its words go where it says, or nowhere (null).
  return (
    body: string,
    own: ReadonlyMap<string, LinkName | null> = new Map(),
  ): ReadonlyArray<AvalonMessageLink> => {
    const said = new Set([...own.keys()].map((name) => name.toLowerCase()));
    const usable = [
      ...matching([...own.values()].filter((one) => one !== null)),
      ...shared.filter((one) => !said.has(one.lower)),
    ].sort((a, b) => b.name.length - a.name.length);
    const text = linkableText(body);
    const lower = text.toLowerCase();
    const found: Array<AvalonMessageLink & { readonly at: number }> = [];
    const taken: Array<readonly [number, number]> = [];
    const free = (at: number, end: number) => taken.every(([from, to]) => end <= from || at >= to);
    const add = (at: number, written: string, link: Omit<AvalonMessageLink, "text">) => {
      const end = at + written.length;
      if (!free(at, end) || found.some((one) => one.text === written)) return false;
      taken.push([at, end]);
      found.push({ ...link, text: written, at });
      return true;
    };
    // The first place it is written that a longer name hasn't taken.
    const addFirst = (pattern: RegExp, link: Omit<AvalonMessageLink, "text">) => {
      for (const match of text.matchAll(pattern))
        if (add(match.index, body.slice(match.index, match.index + match[0].length), link)) return;
    };
    for (const one of usable) {
      if (!lower.includes(one.lower)) continue;
      if (one.chat !== null) addFirst(one.chat, one.link);
      if (one.ignoreCase || text.includes(one.name)) addFirst(one.exact, one.link);
    }
    for (const { at, token } of avalonRefsIn(body)) {
      const link = keys.get(token);
      if (link !== undefined) add(at, token, link);
    }
    if (settings) addFirst(SETTINGS, { to: { _tag: "settings" }, note: null });
    return found
      .sort((a, b) => a.at - b.at)
      .slice(0, AVALON_MESSAGE_LINKS_CAP)
      .map(({ at: _at, ...link }) => link);
  };
}

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

const targetId = (to: AvalonMessageLinkTarget) =>
  to._tag === "record"
    ? to.key
    : to._tag === "chat"
      ? to.chatId
      : to._tag === "person"
        ? to.personId
        : to._tag === "file"
          ? to.id
          : to._tag;

const directAgentChats = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, personId: AvalonPersonId) =>
  sql`FROM avalon_chats c
    JOIN avalon_chat_members me ON me.org_id = c.org_id AND me.chat_id = c.chat_id
      AND me.principal_kind = 'person' AND me.person_id = ${personId} AND me.left_at IS NULL
    JOIN avalon_chat_members am ON am.org_id = c.org_id AND am.chat_id = c.chat_id
      AND am.principal_kind = 'agent' AND am.left_at IS NULL
    JOIN avalon_agents a ON a.org_id = c.org_id AND a.agent_id = am.agent_id AND a.retired_at IS NULL
    WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL`;

export const linkAccessStamp = Effect.fn("AvalonMessageLinks.accessStamp")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const { definition } = yield* (yield* spaceStore()).company(orgId);
  const { roles } = yield* whoFor(orgId, personId);
  const [row] = yield* sql<{ grants: string }>`
    WITH reader AS (
      SELECT ${sql.literal(accessSql("p"))} AS access, ${sql.literal(isOwnerLevelSql("p"))} AS owner_level,
        sees_clients, sees_money, sees_docs
        FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
    ), openAgentChats AS (
      SELECT c.chat_id ${directAgentChats(sql, orgId, personId)}
    ), closedAgentChats AS (
      SELECT DISTINCT c.chat_id FROM avalon_chat_members me
        JOIN avalon_chats c ON c.org_id = me.org_id AND c.chat_id = me.chat_id
        WHERE me.org_id = ${orgId} AND me.person_id = ${personId} AND c.kind = 'direct'
          AND EXISTS (SELECT 1 FROM avalon_chat_members am WHERE am.org_id = c.org_id
            AND am.chat_id = c.chat_id AND am.principal_kind = 'agent')
          AND c.chat_id NOT IN (SELECT chat_id FROM openAgentChats)
    )
    SELECT json_array(
      access, sees_clients, sees_money, sees_docs,
      (SELECT json_group_array(chat_id ORDER BY chat_id) FROM closedAgentChats),
      CASE WHEN NOT owner_level THEN (
        SELECT json_group_array(json_array(kind, grant_id) ORDER BY kind, grant_id)
        FROM (
          SELECT 'docDraft' AS kind, r.record_id AS grant_id FROM avalon_docs r
            WHERE r.org_id = ${orgId}
              AND json_extract(r.fields_json, '$.draftFor') = ${personId}
          UNION ALL
          SELECT 'books', h.thing FROM avalon_handovers h
            WHERE h.org_id = ${orgId} AND h.person_id = ${personId} AND h.thing = 'books'
          UNION ALL
          SELECT 'files', COALESCE(MAX(seq), 0) FROM avalon_file_changes WHERE org_id = ${orgId}
          UNION ALL
          SELECT 'groupChat', json_array(me.chat_id, me.joined_seq) FROM avalon_chat_members me
            JOIN avalon_chats c ON c.org_id = me.org_id AND c.chat_id = me.chat_id
            WHERE me.org_id = ${orgId} AND me.person_id = ${personId}
              AND me.left_at IS NULL AND c.kind IN ('team_group', 'project_group')
        )
      ) END
    ) AS grants FROM reader`;
  return shortHash(encodeIds([row?.grants ?? "null", String(definition), ...roles]), 16);
});

const isNotice = (message: AvalonMessage) =>
  message.kind === "system" && message.author._tag === "system";
/** Whether Avalon may have written names in it: a person's own words stay as typed. */
const mayBeNamed = (message: AvalonMessage) => message.author._tag !== "human";
const linkedTexts = (messages: ReadonlyArray<AvalonMessage>) =>
  messages.filter(
    (message) => message.status !== "deleted" && (message.kind === "text" || isNotice(message)),
  );

/** What a batch of messages writes the title of, whoever may see it. */
export type LinkTitles = {
  readonly records: ReadonlyArray<TitledRecord>;
  readonly docs: ReadonlyArray<string>;
};

/**
 * The records and docs whose titles these messages write, whoever may see them: the one read that
 * goes through every title, so readers of the same messages share it. Never shown; `withLinks`
 * still asks for each whether its reader may see it. A doc's title of one word stays words.
 */
export const titlesIn = Effect.fn("AvalonMessageLinks.titlesIn")(function* (
  orgId: AvalonOrgId,
  messages: ReadonlyArray<AvalonMessage>,
) {
  const text = linkedTexts(messages)
    .map((message) => linkableText(message.body))
    .join("\n");
  if (text.trim() === "") return { records: [], docs: [] } satisfies LinkTitles;
  const sql = yield* SqlClient.SqlClient;
  const docs = yield* sql<{ id: string }>`SELECT r.record_id AS id FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.state <> 'dropped'
      AND instr(trim(r.title), ' ') > 0
      AND instr(${text.toLowerCase()}, lower(trim(r.title))) > 0`;
  return {
    records: yield* recordsTitledIn(orgId, text),
    docs: docs.map((row) => row.id),
  } satisfies LinkTitles;
});

/** What this viewer may open, read once for a batch of messages. */
const linkSources = Effect.fn("AvalonMessageLinks.sources")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  readers: RefReaders,
  tokens: ReadonlyArray<Pick<AvalonRefToken, "token" | "form">>,
  numbers: ReadonlyArray<string>,
  titles: LinkTitles,
) {
  const sql = yield* SqlClient.SqlClient;
  // Their own direct chats with agents: the chat a name like "Finance" opens.
  const agents = yield* sql<{ name: string; chatId: string }>`SELECT a.display_name AS name,
      c.chat_id AS "chatId" ${directAgentChats(sql, orgId, personId)} ORDER BY c.created_at`;
  const people = yield* sql<{ name: string; personId: string }>`SELECT display_name AS name,
      person_id AS "personId" FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL AND person_id <> ${personId}`;
  const titled =
    titles.records.length === 0
      ? []
      : yield* titlesFor(orgId, (yield* whosOf(orgId, readers))[0]!, titles.records);
  const refs = yield* refsFor(orgId, readers, tokens, numbers);
  // CROSS JOIN starts from the few titles written; left to choose, SQLite walks every doc.
  const titledDocs =
    titles.docs.length === 0
      ? []
      : yield* sql<{ key: string; title: string }>`SELECT r.key, r.title
          FROM json_each(${encodeIds(titles.docs)}) t
          CROSS JOIN avalon_docs r ON r.org_id = ${orgId} AND r.record_id = t.value
        WHERE r.state <> 'dropped' AND ${docSeenBy(sql, readers.viewer)} ORDER BY r.key`;
  const isToken = new Set(tokens.map((one) => one.token));
  const seenAgents = new Set<string>();
  const names: Array<LinkName> = [
    ...agents.flatMap((row) => {
      if (seenAgents.has(row.name)) return [];
      seenAgents.add(row.name);
      return [
        {
          name: row.name,
          to: { _tag: "chat" as const, chatId: row.chatId },
          note: null,
          chat: true,
        },
      ];
    }),
    ...people.map((row) => ({
      name: row.name,
      to: { _tag: "person" as const, personId: row.personId },
      note: null,
    })),
    ...titled.map((one) => ({
      name: one.title!,
      ignoreCase: one.title!.includes(" "),
      ...recordLink(one),
    })),
    ...[...refs.records].flatMap(([name, one]) =>
      isToken.has(name) ? [] : [{ name, ...recordLink(one) }],
    ),
    ...titledDocs.map((doc) => ({ name: doc.title.trim(), ignoreCase: true, ...docLink(doc) })),
  ];
  // Two things by one name would be a guess, so neither links. A record can be titled its number.
  const byName = new Map<string, Map<string, LinkName>>();
  for (const one of names) {
    const key = one.name.toLowerCase();
    const same = byName.get(key) ?? new Map<string, LinkName>();
    byName.set(key, same.set(targetId(one.to), one));
  }
  return {
    names: [...byName.values()].flatMap((same) => (same.size === 1 ? [...same.values()] : [])),
    keys: new Map(
      [...refs.named].flatMap(([token, { key, to, note }]) =>
        to === null ? [] : [token, key].map((said) => [said, { to, note }] as const),
      ),
    ),
    refs,
  };
});

// What an agent pastes without Markdown around it: a bare thread link, or a delegated task's id.
const BARE_THREAD =
  /t3-thread:\/\/v[12]\/[^\s<>()[\]`"']*[^\s<>()[\]`"'.,;:!?]|thread:delegated-task:[^\s<>()[\]`"']*[^\s<>()[\]`"'.,;:!?]/g;
// Only a link's thread id matters here; a v1 link names no environment.
const ANY_ENVIRONMENT = EnvironmentId.make("avalon");
const HELPER_TASK = "a helper task";
const bareThreadId = (token: string) =>
  token.startsWith("t3-thread:") ? (parseThreadLinkHref(token)?.threadId ?? null) : token;

/**
 * An agent's message for people with every T3 thread link (Markdown, bare or hosted) and every
 * pasted helper id written as words, since Avalon opens no thread: a helper's title from its card in
 * this chat, an agent's own thread as its name, else the link's words or "a helper task". Code is
 * left as written.
 */
export const nameThreads = Effect.fn("AvalonMessageLinks.nameThreads")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  body: string,
) {
  const bare = (text: string) => [...linkableText(text).matchAll(BARE_THREAD)];
  const ids = [
    ...new Set([
      ...threadLinkRefs(body, ANY_ENVIRONMENT).map((ref) => ref.threadId),
      ...bare(body).flatMap((match) => bareThreadId(match[0]) ?? []),
    ]),
  ];
  if (ids.length === 0 && !hasThreadLinks(body)) return body;
  const sql = yield* SqlClient.SqlClient;
  // A card's title only where its own chat reads it; elsewhere it could say more than the agent did.
  const cards =
    ids.length === 0
      ? []
      : yield* sql<{ threadId: string; title: string | null }>`SELECT
          json_extract(state_json, '$.threadId') AS "threadId",
          json_extract(state_json, '$.title') AS title
        FROM avalon_widgets
        WHERE org_id = ${orgId} AND chat_id = ${chatId} AND type = 'task'
          AND json_extract(state_json, '$.threadId') IN ${sql.in(ids)}
        ORDER BY updated_at, widget_id`;
  const agents =
    ids.length === 0
      ? []
      : yield* sql<{ threadId: string; title: string | null }>`SELECT t.thread_id AS "threadId",
          a.display_name AS title
        FROM avalon_agent_threads t
        JOIN avalon_agents a ON a.org_id = t.org_id AND a.agent_id = t.agent_id
        WHERE t.org_id = ${orgId} AND t.thread_id IN ${sql.in(ids)}
        ORDER BY t.thread_id`;
  const titles = new Map<string, string>();
  for (const row of [...agents, ...cards])
    if (row.title !== null && oneLine(row.title) !== "")
      titles.set(row.threadId, oneLine(row.title));
  const titleOf = (threadId: string) => {
    const title = titles.get(threadId);
    if (title !== undefined) return title;
    try {
      return titles.get(decodeURIComponent(threadId));
    } catch {
      return undefined;
    }
  };
  let out = replaceThreadLinks(
    body,
    (link, label) => titleOf(link.threadId) ?? (label?.trim() || HELPER_TASK),
  );
  // From the end, so earlier indexes stay put. An id nobody knows stays: it opens nothing.
  for (const match of bare(out).toReversed()) {
    const threadId = bareThreadId(match[0]);
    const title =
      (threadId === null ? undefined : titleOf(threadId)) ??
      (match[0].startsWith("t3-thread:") ? HELPER_TASK : undefined);
    if (title === undefined) continue;
    out = `${out.slice(0, match.index)}${title}${out.slice(match.index + match[0].length)}`;
  }
  return out;
});

/** What every person in the chat may see: owner level only when all of them are. */
export const chatReaders = Effect.fn("AvalonMessageLinks.chatReaders")(function* (
  orgId: AvalonOrgId,
  chatId: string,
) {
  return (yield* readersOf(orgId, yield* chatPeople(orgId, AvalonChatId.make(chatId)))).viewer;
});

/**
 * An agent's message with Avalon's ids and keys written as people name them, for what everyone in
 * the chat may see; `a record` for the rest. Every screen, push and digest reads this body. `names`
 * keeps what each stood for: a reader who sees more gets its name, an agent its own ids.
 */
export const nameKeys = Effect.fn("AvalonMessageLinks.nameKeys")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  body: string,
) {
  const tokens = avalonRefsIn(body);
  if (tokens.length === 0) return { body, names: [] as ReadonlyArray<NamedKey> };
  const readers = yield* readersOf(orgId, yield* chatPeople(orgId, AvalonChatId.make(chatId)));
  const written = writeRefs(body, yield* refsFor(orgId, readers, tokens), {
    owner: readers.viewer._tag === "ownerLevel",
  });
  return { body: written.body, names: yield* withCurrentKeys(orgId, written.names) };
});

/**
 * A message's words for these readers: what they may open by its name, what they may not as
 * `a record`, whichever it was written with first.
 */
const wordsFor = (
  message: { readonly body: string },
  own: ReadonlyArray<NamedKey>,
  refs: Refs,
  owner: boolean,
  /** For an agent, which reads what it may be told of by its id. */
  keepsIds = false,
) => {
  // A line of Avalon's own is written again only where it quotes an agent.
  const quotes = own.filter((one) => one.quote === true);
  if (quotes.length > 0) {
    const read = quotes.map((one) => {
      const words = writeRefs(one.key, refs, { owner, keepsIds });
      return { ...words, one, text: cutLine(words.body, QUOTE_MAX) };
    });
    const said = asWritten(
      message.body,
      read.map(({ one, text }) => ({ ...one, said: text })),
    );
    return { body: said, names: read.flatMap((each) => each.names) };
  }
  // The owner keeps the name of a record since deleted, where the message has it.
  const kept = own.filter((one) => !(owner && one.hidden !== true && !refs.named.has(one.key)));
  const now = writeRefs(asWritten(message.body, kept), refs, { owner, keepsIds });
  const body = own
    .filter((one) => one.at === undefined && !owner && !refs.named.has(one.key))
    .reduce((out, one) => withoutTitle(out, one.text), now.body);
  return { body, names: now.names };
};
const onMessage = (names: ReadonlyArray<NamedKey>) => names.filter((one) => one.card !== true);

/**
 * Agents' messages for an agent to read: with the ids it can use for whatever everyone its turn is
 * for may open now, and nothing of the rest, not even what its own message said of them once.
 * Unsettled readers (null) leave the words the chat reads.
 */
export const agentsWords = Effect.fn("AvalonMessageLinks.agentsWords")(function* <
  M extends {
    readonly messageId: string;
    readonly body: string;
    readonly author?: AvalonMessage["author"];
  },
>(orgId: AvalonOrgId, people: ReadonlyArray<AvalonPersonId> | null, messages: ReadonlyArray<M>) {
  if (people === null || people.length === 0 || messages.length === 0) return messages;
  const names = yield* namesOf(
    orgId,
    messages.map((message) => message.messageId),
  );
  const ownOf = (message: M) => onMessage(names.get(message.messageId) ?? []);
  const tokens = messages.flatMap((message) => {
    const own = ownOf(message);
    return [
      ...(message.author?._tag === "system" ? [] : avalonRefsIn(asWritten(message.body, own))),
      ...own.flatMap((one) => avalonRefsIn(one.key)),
    ];
  });
  if (tokens.length === 0) return messages;
  const readers = yield* readersOf(orgId, people);
  const refs = yield* refsFor(orgId, readers, tokens);
  const owner = readers.viewer._tag === "ownerLevel";
  return messages.map((message) => {
    const own = ownOf(message);
    return message.author?._tag === "system" && !own.some((one) => one.quote === true)
      ? message
      : { ...message, body: wordsFor(message, own, refs, owner, true).body };
  });
});

/** Whether the client asking opens `file` links; an older one can't read a message that has one. */
export const avalonFileLinks = Context.Reference<boolean>("t3/avalon/chat/avalonFileLinks", {
  defaultValue: () => false,
});

/**
 * What an agent's withdrawn message said, for the owner and co-owners only: every other reader
 * gets just its line (`messageForViewer` takes the words off for everyone first).
 */
const withdrawnSaid = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  messages: ReadonlyArray<AvalonMessage>,
  known?: boolean,
) {
  const taken = messages.filter((message) => message.withdrawn !== undefined);
  if (taken.length === 0 || !(known ?? (yield* ownerLevel(orgId, personId)))) return messages;
  const sql = yield* SqlClient.SqlClient;
  const said = new Map(
    (yield* sql<{ messageId: string; body: string }>`SELECT message_id AS "messageId", body
      FROM avalon_messages WHERE org_id = ${orgId}
        AND message_id IN ${sql.in(taken.map((message) => message.messageId))}
      ORDER BY message_id`).map((row) => [row.messageId, row.body] as const),
  );
  return messages.map((message) => {
    const body = said.get(message.messageId);
    return message.withdrawn === undefined || body === undefined || body === ""
      ? message
      : { ...message, withdrawn: { ...message.withdrawn, said: body } };
  });
});

/** The record an old message named, for a reader who may not be told of it: its title goes. */
const withoutTitle = (body: string, title: string) => {
  const text = linkableText(body);
  const places = [
    ...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(title)}(?![\\p{L}\\p{N}])`, "gu")),
  ];
  return places
    .toReversed()
    .reduce(
      (out, { index }) => `${out.slice(0, index)}a record${out.slice(index + title.length)}`,
      body,
    );
};

/**
 * Each message with its ids written as this reader names what they may open, and those names as
 * `links`: an entry they can't see, by name, number or id, reads the same as one that doesn't
 * exist. A person's own words stay as typed. Agents read each other's words as they were written.
 */
export const withLinks = Effect.fn("AvalonMessageLinks.withLinks")(function* (
  orgId: AvalonOrgId,
  reader: AvalonChatMember["principal"] | undefined,
  messages: ReadonlyArray<AvalonMessage>,
  // A chat list's preview has no use for what a turn changed. `titles` is `titlesIn` of the same
  // messages, when another reader's links already needed it.
  options: {
    readonly receipts?: boolean;
    readonly titles?: LinkTitles;
    /** Whoever an agent's turn is for (`turnReaders`); without it, everyone who reads the chat. */
    readonly turnReaders?: ReadonlyArray<AvalonPersonId> | null | undefined;
  } = {},
) {
  if (reader?._tag === "agent") {
    const theirs = linkedTexts(messages).filter(mayBeNamed);
    const read = new Map<AvalonMessage, AvalonMessage>();
    for (const [chatId, some] of Map.groupBy(theirs, (message) => message.chatId)) {
      const people =
        options.turnReaders === undefined ? yield* chatPeople(orgId, chatId) : options.turnReaders;
      const words = yield* agentsWords(orgId, people, some);
      some.forEach((message, index) => read.set(message, words[index]!));
    }
    return messages.map((message) => read.get(message) ?? message);
  }
  if (reader?._tag !== "person") return messages;
  const withFiles = drawFiles(orgId, reader.personId);
  const texts = linkedTexts(messages);
  if (texts.length === 0)
    return yield* withFiles(yield* withdrawnSaid(orgId, reader.personId, messages));
  const readers = yield* readersOf(orgId, [reader.personId]);
  const { viewer } = readers;
  const owner = viewer._tag === "ownerLevel";
  const agentTexts = texts.filter((message) => message.author._tag === "agent");
  const names = new Map(
    [
      ...(yield* namesOf(
        orgId,
        texts.filter(mayBeNamed).map((message) => message.messageId),
      )),
    ].map(([id, some]) => [id, onMessage(some)] as const),
  );
  const written = new Map(
    agentTexts.map((message) => [
      message,
      asWritten(message.body, names.get(message.messageId) ?? []),
    ]),
  );
  const wordsOf = (message: AvalonMessage) => written.get(message) ?? message.body;
  const named = [...names.values()].flat();
  const sources = yield* linkSources(
    orgId,
    reader.personId,
    readers,
    [
      ...texts.flatMap((message) => avalonRefsIn(wordsOf(message))),
      ...named.flatMap((one) => avalonRefsIn(one.key)),
    ],
    [...new Set(texts.flatMap((message) => numbersIn(wordsOf(message))))],
    options.titles ?? (yield* titlesIn(orgId, texts)),
  );
  // A name Avalon wrote for a key links where the key did, in the message it wrote it in. One name
  // for two things there links to neither: which is which would be a guess.
  const callsOf = (some: ReadonlyArray<NamedKey>) => {
    const calls = new Map<string, { readonly key: string; readonly link: LinkName }>();
    const unclear = new Set<string>();
    for (const { text, key, hidden } of some) {
      const to = hidden === true ? undefined : sources.keys.get(key);
      if (to === undefined) continue;
      if (calls.has(text) && calls.get(text)!.key !== key) unclear.add(text);
      calls.set(text, { key, link: { name: text, ...to } });
    }
    return new Map([...calls].map(([text, { link }]) => [text, unclear.has(text) ? null : link]));
  };
  const bodies = new Map<AvalonMessage, string>();
  const calls = new Map<AvalonMessage, ReadonlyMap<string, LinkName | null>>();
  for (const message of texts) {
    const own = names.get(message.messageId) ?? [];
    const older = own.filter((one) => one.at === undefined && one.quote !== true);
    if (message.author._tag !== "agent" && !own.some((one) => one.quote === true)) {
      calls.set(message, callsOf(own));
      continue;
    }
    const { body, names: now } = wordsFor(message, own, sources.refs, owner);
    bodies.set(message, body);
    calls.set(message, callsOf([...now, ...older]));
  }
  const match = linkMatcher(sources.names, sources.keys, owner);
  const opensFiles = yield* avalonFileLinks;
  const receipts =
    options.receipts !== false
      ? yield* turnChanges(
          viewer,
          orgId,
          agentTexts.map((message) => message.messageId),
        )
      : new Map<string, AvalonTurnChanges>();
  const said = yield* withdrawnSaid(orgId, reader.personId, messages, owner);
  return yield* attachOutsideMedia(
    orgId,
    yield* withFiles(
      said.map((message) => {
        if (message.status === "deleted") return message;
        const notice = isNotice(message);
        if (message.kind !== "text" && !notice) return message;
        const body = bodies.get(message) ?? message.body;
        const links = match(body, calls.get(message)).filter(
          // A notice is about what it names, not whoever did it.
          ({ to }) =>
            (to._tag !== "file" || opensFiles) &&
            (notice
              ? to._tag === "record" || to._tag === "file"
              : to._tag !== "chat" || to.chatId !== message.chatId),
        );
        const turn = receipts.get(message.messageId);
        return {
          ...message,
          ...(body === message.body ? {} : { body }),
          ...(links.length === 0 ? {} : { links }),
          ...(turn === undefined ? {} : { turnChanges: turn }),
        };
      }),
    ),
  );
});

/**
 * Each mentioned file as this reader may see it now: its current name and place, in Trash, or
 * locked with no name. Read from the index alone, so a slow disk never holds up a chat.
 */
const drawFiles =
  (orgId: AvalonOrgId, personId: AvalonPersonId) => (messages: ReadonlyArray<AvalonMessage>) =>
    Effect.gen(function* () {
      const ids = [
        ...new Set(messages.flatMap((message) => (message.fileRefs ?? []).map((ref) => ref.id))),
      ];
      if (ids.length === 0) return messages;
      const drawn = new Map(
        (yield* fileChips(orgId, { _tag: "person", personId, ownTap: false }, ids)).map(
          (chip) => [chip.id, chip] as const,
        ),
      );
      return messages.map((message) =>
        message.fileRefs === undefined || message.fileRefs.length === 0
          ? message
          : {
              ...message,
              files: message.fileRefs.map(
                (ref): AvalonMessageFileChip => drawn.get(ref.id) ?? { _tag: "locked", id: ref.id },
              ),
            },
      );
    });
