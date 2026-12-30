import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonEvent, type MemoryTrust } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { typedSql } from "../chat/keySent.ts";
import { isOwnerLevelSql, ownerLevelSql, ownerSideSql } from "../people/AvalonAccess.ts";
import { keptToOwners } from "../docs/homes.ts";
import { recentChanges } from "../spaceEngine/history/recent.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { MEMORY_ITEM_FOLDERS as itemFolders } from "../storage/ScopedMarkdownMemory.ts";
import { parseFrontMatter } from "../memory/frontMatter.ts";
import { SHARED_THREAD_PREFIX } from "../lead/Audience.ts";
import { askedWhereOthersRead } from "../triggers/deferralOrigin.ts";
import { changedParts, draftEdits, editSide } from "./edits.ts";

/** One original the dream may cite. `saidBy` and `trust` come from server records, never the model. */
export interface MaterialEntry {
  readonly ref: string;
  readonly kind: "journal" | "chat" | "github" | "item" | "log" | "edit";
  readonly saidBy: string;
  readonly trust: MemoryTrust;
  readonly at: string;
  /** For an edit, the person's version of the agent's draft in `before`. */
  readonly text: string;
  /** An edit: what was edited, and the agent's draft as it was. */
  readonly about?: string;
  readonly before?: string;
  /** An edit: the words the person typed in place of the draft's (`changedParts`). */
  readonly changed?: ReadonlyArray<{ readonly was: string; readonly now: string }>;
  /** An edit's side cut at `EDIT_SIDE_MAX`: that side's whole length. */
  readonly cut?: { readonly before?: number; readonly text?: number };
  /** From something marked private: what is made of it stays the owner's (`keepLabels`). */
  readonly sensitive?: true;
  /** A reminder or scheduled task: what it says was never a statement, whoever asked for it. */
  readonly reminder?: true;
  /** An item nobody has said who may know: the dream labels it (`DreamRunner`). */
  readonly unlabelled?: true;
}

const decodeEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonEvent));
const decodeMarks = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      chats: Schema.Record(Schema.String, Schema.Finite),
      docs: Schema.Record(Schema.String, Schema.Finite),
    }),
  ),
);

/** A night's marks with no chat or doc in them: everything is after them. */
export const NO_MARKS = '{"chats":{},"docs":{}}';

/**
 * What a night's stored marks (`avalon_dream_runs.material_*_seqs`) hold, each as JSON: every chat's
 * `last_seq` and every doc's last version at its claim. A night from before docs were marked kept
 * chats alone, flat (`{chatId: seq}`), so its docs are null and fall back to time; null is none.
 */
const splitMarks = (marks: string | null) => {
  if (marks === null) return { chats: null, docs: null };
  const split = decodeMarks(marks);
  return Option.isSome(split)
    ? { chats: JSON.stringify(split.value.chats), docs: JSON.stringify(split.value.docs) }
    : { chats: marks, docs: null };
};

/**
 * The owner level made it and no one else was ever in it: anyone who was can have read or steered
 * it, and a group a teammate made is theirs whoever runs it now.
 */
const ownerOnlyChat = (sql: SqlClient.SqlClient, chatId: Statement.Fragment) =>
  sql`NOT EXISTS (SELECT 1 FROM avalon_chats tc WHERE tc.chat_id = ${chatId}
      AND tc.made_by_teammate_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM avalon_chat_members cm WHERE cm.chat_id = ${chatId}
      AND cm.principal_kind = 'person' AND NOT ${sql.literal(ownerSideSql("cm"))})`;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const ownerDate = (ms: number, timeZone: string) =>
  DateTime.formatIsoDate(DateTime.makeZonedUnsafe(ms, { timeZone }));

export const journalDate = (path: string) => {
  const match = /^journal\/(\d{4})\/(\d{2})-(\d{2})\.md$/.exec(path);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : undefined;
};

// `## HH:MM · wake-up <id> · <agentId> · <level>`, as memory/journal.ts writes each entry.
const ENTRY_HEADING = /^## \d{2}:\d{2} · wake-up (.+) · (.+) · L[0-3]$/;

/** A journal file's entries, each with the wake-up and lead its heading names. */
export const journalEntries = (text: string) => {
  const entries: Array<{
    wakeupId?: string | undefined;
    agentId?: string | undefined;
    text: string;
  }> = [];
  for (const line of text.split("\n")) {
    const heading = ENTRY_HEADING.exec(line);
    if (heading !== null) entries.push({ wakeupId: heading[1], agentId: heading[2], text: "" });
    else if (entries.length === 0) entries.push({ text: "" });
    const entry = entries[entries.length - 1]!;
    entry.text += `${line}\n`;
  }
  return entries.filter((entry) => entry.text.trim() !== "");
};

/**
 * What people and agents logged in the Spaces in `(from, until]`, oldest first: the records of a
 * kind that only takes additions, such as contact made. What an import, a mail or the app itself
 * wrote is nobody's statement, so it is left out.
 */
const loggedBetween = Effect.fn("AvalonDream.logged")(function* (
  orgId: AvalonOrgId,
  from: number,
  until: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const { items } = yield* recentChanges({
    orgId,
    who: systemWho(),
    from: from + 1,
    until: until + 1,
    limit: Number.MAX_SAFE_INTEGER,
  });
  const added = items.filter(
    ({ entry }) =>
      entry.op === "add" &&
      entry.who !== null &&
      c.kinds[entry.record.kind]?.d.posted === true &&
      (entry.via === undefined || entry.via.kind === "agent" || entry.via.kind === "coding_agent"),
  );
  if (added.length === 0) return [];
  const people = new Map(
    (yield* sql<{ id: string; handle: string; top: number }>`SELECT p.person_id AS id, p.handle,
        ${sql.literal(isOwnerLevelSql("p"))} AS top FROM avalon_people p WHERE p.org_id = ${orgId}`).map(
      (one) => [one.id, one] as const,
    ),
  );
  const kept = yield* keptToOwners(
    orgId,
    added.map(({ entry }) => entry.record.id),
  );
  const logged: Array<MaterialEntry> = [];
  for (const { entry, outside } of added.toReversed()) {
    const { record, via } = entry;
    const row = yield* store.record(orgId, systemWho(), record.id);
    const person = people.get(entry.who?.id ?? "");
    const said = entry.changes.flatMap(({ field, label, to }) => {
      const type = c.kinds[record.kind]?.fields[field];
      if (to === null || type?.d.auto === true) return [];
      const linked = type?.ty.t === "link" ? row?.cells[field] : undefined;
      return [`${label} ${to}${typeof linked === "string" ? ` (${linked})` : ""}`];
    });
    logged.push({
      ref: `${STORED_ID.prefix}record:${record.id}`,
      kind: "log",
      saidBy: via?.kind === "agent" ? (via.id ?? "avalon") : (person?.handle ?? "external"),
      trust:
        outside || via?.kind === "coding_agent"
          ? "external"
          : via?.kind === "agent"
            ? "agent"
            : person === undefined
              ? "external"
              : person.top === 1
                ? "owner"
                : "member",
      at: iso(entry.at),
      text: `${record.one}: ${said.join("; ")}`,
      ...(kept.has(record.id) ? { sensitive: true as const } : {}),
    });
  }
  return logged;
});

/**
 * Originals in `(from, until]`: journal files, chat messages and GitHub events.
 * Briefs, summaries and earlier dream output are never material. `full` adds every item, and
 * every night adds the items still unlabelled. What a chat other people read left in memory is
 * never material: it stays that person's claim, and no dream folds it into the owner's notes.
 */
export const collectMaterial = Effect.fn("DreamMaterial.collect")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly from: number;
    readonly until: number;
    readonly full: boolean;
    readonly timeZone: string;
    readonly files: ReadonlyMap<string, string>;
    /** Items the nightly pass has already labelled (`avalon_memory_labels`). */
    readonly classified?: ReadonlySet<string>;
    /**
     * The marks (`splitMarks`) of the last good night's claim and of this one's. Messages and doc
     * versions are windowed by these, not by their stamps: a wall clock that steps back stamps
     * one written after a claim before that claim's `until`. `from` is null before nights kept them.
     */
    readonly marks?: { readonly from: string | null; readonly until: string };
  }) {
    const sql = yield* SqlClient.SqlClient;
    const { orgId, from, until } = input;
    const fromMarks = splitMarks(input.marks?.from ?? null);
    const untilMarks = splitMarks(input.marks?.until ?? null);
    const createdMs = sql`CAST(unixepoch(m.created_at, 'subsec') * 1000 AS INTEGER)`;
    const afterFrom =
      fromMarks.chats === null
        ? sql`${createdMs} > ${from}`
        : sql`m.seq > COALESCE(from_seqs.value, 0)`;
    const untilEnd =
      untilMarks.chats === null
        ? sql`${createdMs} <= ${until}`
        : sql`m.seq <= COALESCE(until_seqs.value, 0)`;
    const entries: Array<MaterialEntry> = [];
    // A dream may edit journal files, so a heading names a lead only if it is one of this org's.
    const leads = new Set(
      (yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_leads
        WHERE org_id = ${orgId} ORDER BY agent_id`).map((row) => row.agentId),
    );
    // A turn someone besides the owner could read left no journal entry; older ones are skipped.
    const sharedWakeups = new Set(
      (yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
        WHERE org_id = ${orgId} AND (audience IS NOT 'owner_only' OR shared_since IS NOT NULL)
        ORDER BY wakeup_id`).map((row) => row.wakeupId),
    );
    // Journal entries only record the wake-up's start HH:MM (no per-entry timestamp), so any
    // wake-up that read outside text, or was private to one person, is skipped whole.
    const outsideWakeups = new Set(
      (yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
        FROM avalon_wakeup_outside_reads WHERE org_id = ${orgId}
        UNION SELECT wakeup_id FROM avalon_private_turns WHERE org_id = ${orgId}`).map(
        (row) => row.wakeupId,
      ),
    );
    const firstDay = from === 0 ? "" : ownerDate(from, input.timeZone);
    const lastDay = ownerDate(until, input.timeZone);
    for (const [path, text] of [...input.files].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      const day = journalDate(path);
      if (day === undefined || day < firstDay || day > lastDay) continue;
      const parts = journalEntries(text);
      for (const [index, part] of parts.entries()) {
        if (
          part.wakeupId !== undefined &&
          (sharedWakeups.has(part.wakeupId) || outsideWakeups.has(part.wakeupId))
        )
          continue;
        entries.push({
          ref:
            parts.length === 1
              ? `memory:${path}`
              : `memory:${path}#${part.wakeupId ?? `part-${index + 1}`}`,
          kind: "journal",
          saidBy:
            part.agentId !== undefined && leads.has(part.agentId) ? part.agentId : STORED_ID.self,
          trust: "agent",
          at: `${day}T00:00:00.000Z`,
          text: parts.length === 1 ? text : part.text,
        });
      }
    }
    const messages = yield* sql<{
      chatId: string;
      messageId: string;
      authorKind: "human" | "agent";
      role: "owner" | "member" | "guest";
      ownerLevel: number;
      handle: string | null;
      agentId: string | null;
      body: string;
      createdAt: string;
    }>`WITH from_seqs AS MATERIALIZED (SELECT key, value FROM json_each(${fromMarks.chats ?? "{}"})),
        until_seqs AS MATERIALIZED (SELECT key, value FROM json_each(${untilMarks.chats ?? "{}"}))
      SELECT m.chat_id AS "chatId", m.message_id AS "messageId", m.author_kind AS "authorKind",
        m.author_role AS role,
        ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))} AS "ownerLevel", p.handle, m.author_agent_id AS "agentId", m.body, m.created_at AS "createdAt"
      FROM avalon_messages m
      LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      LEFT JOIN from_seqs ON from_seqs.key = m.chat_id
      LEFT JOIN until_seqs ON until_seqs.key = m.chat_id
      WHERE m.org_id = ${orgId} AND m.status = 'posted' AND m.kind = 'text'
        AND (m.author_kind = 'agent' OR ${sql.literal(typedSql("m"))})
        AND ${afterFrom} AND ${untilEnd}
        AND ${ownerOnlyChat(sql, sql`m.chat_id`)}
        AND (m.author_kind = 'human' OR (m.author_thread_id NOT LIKE ${`${SHARED_THREAD_PREFIX}%`}
          AND NOT EXISTS (SELECT 1 FROM avalon_wakeups w
            WHERE w.org_id = m.org_id
              AND (w.audience IS NOT 'owner_only' OR w.shared_since IS NOT NULL)
              AND (w.wakeup_id = m.posting_wakeup_id OR (w.thread_id = m.author_thread_id
                AND CAST(unixepoch(m.created_at, 'subsec') * 1000 AS INTEGER)
                  BETWEEN w.started_at AND COALESCE(w.ended_at, ${until}))))
          AND NOT EXISTS (SELECT 1 FROM avalon_wakeup_outside_reads r
            WHERE r.org_id = m.org_id
              AND r.read_at <= ${createdMs}
              AND (r.wakeup_id = COALESCE(m.posting_wakeup_id, m.source_wakeup_id)
                OR (COALESCE(m.posting_wakeup_id, m.source_wakeup_id) IS NULL
                  AND EXISTS (SELECT 1 FROM avalon_wakeups w
                    WHERE w.org_id = r.org_id AND w.wakeup_id = r.wakeup_id
                      AND w.thread_id = m.author_thread_id
                      AND ${createdMs} BETWEEN w.started_at AND COALESCE(w.ended_at, ${until})))))
          -- Posted by a turn private to one person: theirs, never the dream's.
          AND NOT EXISTS (SELECT 1 FROM avalon_private_turns pt
            WHERE pt.org_id = m.org_id
              AND pt.wakeup_id = COALESCE(m.posting_wakeup_id, m.source_wakeup_id))))
      ORDER BY m.created_at, m.chat_id, m.seq`;
    for (const message of messages) {
      const human = message.authorKind === "human";
      entries.push({
        ref: `${STORED_ID.prefix}chat:${message.chatId}:message:${message.messageId}`,
        kind: "chat",
        saidBy: human ? (message.handle ?? "external") : (message.agentId ?? "external"),
        trust: !human
          ? "agent"
          : message.ownerLevel === 1
            ? "owner"
            : message.role === "member" || message.role === "owner"
              ? "member"
              : "external",
        at: message.createdAt,
        text: message.body,
      });
    }
    // Events and what is logged in a Space stay windowed by their stamps.
    const events = yield* sql<{
      json: string;
    }>`SELECT e.json FROM avalon_events e WHERE e.org_id = ${orgId} AND e.tag = 'github'
      AND e.received_at > ${from} AND e.received_at <= ${until}
      ORDER BY e.received_at, e.event_id`;
    for (const row of events) {
      const event = yield* decodeEvent(row.json);
      if (event._tag !== "github") continue;
      const who = event.provenance;
      entries.push({
        ref: `${STORED_ID.prefix}event:${event.eventId}`,
        kind: "github",
        saidBy: who._tag === "agent" ? who.agentId : "external",
        trust: who._tag === "agent" ? "agent" : "external",
        at: DateTime.formatIso(event.receivedAt),
        text: `${event.eventName} ${event.repo}: ${event.summary}`,
      });
    }
    entries.push(...(yield* loggedBetween(orgId, from, until)));
    // What an owner-level person changed in an agent's draft is their own word on how it reads.
    const edits = yield* draftEdits(orgId, from, until, {
      from: fromMarks.docs,
      until: untilMarks.docs,
    });
    for (const edit of edits) {
      const before = editSide(edit.before);
      const after = editSide(edit.after);
      entries.push({
        ref: edit.ref,
        kind: "edit",
        saidBy: edit.saidBy,
        trust: "owner",
        at: edit.at,
        about: edit.about,
        before: before.text,
        text: after.text,
        changed: changedParts(edit.before, edit.after),
        ...(before.length === undefined && after.length === undefined
          ? {}
          : {
              cut: {
                ...(before.length === undefined ? {} : { before: before.length }),
                ...(after.length === undefined ? {} : { text: after.length }),
              },
            }),
        ...(edit.sensitive ? { sensitive: true as const } : {}),
      });
    }
    // Items saved after reading outside text stay untouched in memory: a dream writes unstamped
    // items, so giving it stamped inputs would let it launder them into unstamped memory.
    const outsideItems = new Set(
      (yield* sql<{ itemId: string }>`SELECT item_id AS "itemId" FROM avalon_memory_labels
        WHERE org_id = ${orgId} AND outside_source IS NOT NULL`).map((row) => row.itemId),
    );
    for (const [path, text] of [...input.files].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      if (!itemFolders.some((folder) => path.startsWith(`${folder}/`))) continue;
      const parsed = yield* parseFrontMatter(orgId, path, text).pipe(Effect.option);
      if (parsed._tag === "None") continue;
      // One private to a person reaches only their own turns: never a dream's company output.
      if (
        outsideItems.has(parsed.value.frontMatter.id) ||
        parsed.value.frontMatter.private_to !== undefined
      )
        continue;
      const unlabelled =
        parsed.value.frontMatter.sensitive === undefined &&
        input.classified?.has(parsed.value.frontMatter.id) !== true;
      if (parsed.value.frontMatter.shared_from !== undefined || !(input.full || unlabelled))
        continue;
      // The owner's index leaves these out (`LeadPrompt`); so does a dream.
      if (yield* askedWhereOthersRead(sql, orgId, parsed.value.frontMatter)) continue;
      entries.push({
        ref: `memory:${path}`,
        kind: "item",
        saidBy: parsed.value.frontMatter.said_by,
        trust: parsed.value.frontMatter.trust,
        at: parsed.value.frontMatter.recorded_at,
        text,
        ...(parsed.value.frontMatter.kind === "deferral" ? { reminder: true as const } : {}),
        ...(unlabelled ? { unlabelled: true as const } : {}),
      });
    }
    return {
      from: from === 0 ? null : iso(from),
      until: iso(until),
      entries,
    };
  },
  Effect.mapError((cause) =>
    SqlError.isSqlError(cause) ? toPersistenceSqlError("DreamMaterial.collect")(cause) : cause,
  ),
);

export type DreamMaterial = Effect.Success<ReturnType<typeof collectMaterial>>;

/** Edits a dream reads with the rest of its material before the pointer to the others. */
const EDITS_FIRST_PAGE = 20;

/**
 * The night's `material.json`, one entry per line so a dream can page it with its Read tool,
 * and the prompt's guide to it: how many entries and edits, on which lines, and where the
 * edits past the first page start. Every entry is in the file; the guide stays a few lines.
 */
export const materialFile = (material: DreamMaterial) => {
  const { entries, ...head } = material;
  const lines = [
    `${JSON.stringify(head).slice(0, -1)},"entries":[`,
    ...entries.map((entry, n) => `${JSON.stringify(entry)}${n < entries.length - 1 ? "," : ""}`),
    "]}",
  ];
  // Entry n sits on line n + 2: the file's first line opens the object.
  const editLines = entries.flatMap((entry, n) => (entry.kind === "edit" ? [n + 2] : []));
  const first = editLines[0];
  const last = editLines.at(-1);
  const page = editLines[EDITS_FIRST_PAGE - 1];
  const next = editLines[EDITS_FIRST_PAGE];
  const guide = [
    `It holds ${entries.length} ${entries.length === 1 ? "entry" : "entries"}, one per line (lines 2 to ${entries.length + 1}): read it a page at a time with Read's offset and limit, never whole.`,
    ...(first === undefined || last === undefined
      ? []
      : next === undefined || page === undefined
        ? [
            `Its ${editLines.length} ${editLines.length === 1 ? "edit is" : "edits are"} on lines ${first} to ${last}, newest first.`,
          ]
        : [
            `Its ${editLines.length} edits are on lines ${first} to ${last}, newest first: read the first ${EDITS_FIRST_PAGE} (lines ${first} to ${page}) with the rest; ${editLines.length - EDITS_FIRST_PAGE} more edits follow on lines ${next} to ${last}. Read on through them a page at a time, as far as you can, before you write dream.json.`,
          ]),
  ].join(" ");
  return { text: `${lines.join("\n")}\n`, guide };
};
