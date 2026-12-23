import {
  AvalonAgentId,
  type AvalonChat,
  type AvalonChatRecordRef,
  type AvalonChatTaskRef,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { kindOfId } from "../spaceEngine/engine.ts";
import { currentRecordId, primaryHolder, whoFor } from "../spaceEngine/service/chatRefs.ts";
import { standing } from "../spaceEngine/service/shapes.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { stageLabel } from "../spaceEngine/service/words.ts";
import { peopleNames } from "../spaceEngine/store/titles.ts";
import { openViewer } from "../spaceEngine/store/viewer.ts";
import type { RawRow } from "../spaceEngine/types.ts";
import { cutLine } from "../text.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { chatRecordId, discussionRecordId } from "./memberAccess.ts";

/**
 * What a chat about a record is called where it is kept. The record's own name is only ever read
 * for the person being told it, so nothing that prints a stored name can give the record away.
 */
export const RECORD_CHAT_NAME = "Chat about a record";

/** A chat as kept: it says which record it is about, and nothing of what the record holds. */
export type StoredChat = Omit<AvalonChat, "task" | "recordRef"> & {
  readonly taskRecordId: string | null;
};

/**
 * What each of these records shows this person now, by the id the chat keeps. One they can't open
 * is left out. However many are asked for, each kind is read once.
 */
export const chatRefsFor = Effect.fn("AvalonRecordChat.refs")(function* (
  orgId: AvalonOrgId,
  personId: string,
  ids: ReadonlyArray<string>,
) {
  const refs = new Map<string, AvalonChatTaskRef>();
  if (ids.length === 0) return refs;
  const sql = yield* SqlClient.SqlClient;
  const current = new Map<string, string>();
  for (const id of new Set(ids)) {
    const now = yield* currentRecordId(orgId, id);
    if (now !== undefined) current.set(id, now);
  }
  const company = yield* (yield* spaceStore()).company(orgId);
  const { c } = company;
  const zone = yield* ownerZone(orgId);
  const now = timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
  const named = (some: ReadonlyArray<string>) =>
    Effect.provideService(peopleNames(orgId, some), SqlClient.SqlClient, sql);
  const viewer = yield* openViewer(
    {
      org: orgId,
      who: yield* whoFor(orgId, personId),
      today: now.slice(0, 10),
      now,
      people: named,
    },
    company,
  );
  const rows = new Map<string, RawRow>();
  for (const [kind, some] of Map.groupBy(new Set(current.values()), kindOfId))
    for (const { row } of yield* viewer.rows(kind, { ids: some })) rows.set(row.id, row);
  if (rows.size === 0) return refs;
  const titles = yield* viewer.titles(rows.keys());
  const holders = new Set(
    [...rows.values()].flatMap((row) => primaryHolder(c.kinds[row.kind]!, row) ?? []),
  );
  const names = yield* named([...holders]);
  const agents = new Set(
    (holders.size === 0
      ? []
      : yield* sql<{ id: string }>`SELECT agent_id AS id FROM avalon_agents
          WHERE org_id = ${orgId} AND agent_id IN ${sql.in([...holders])}`
    ).map(({ id }) => id),
  );
  for (const [id, currentId] of current) {
    const row = rows.get(currentId);
    if (row === undefined) continue;
    const kind = c.kinds[row.kind]!;
    const { stage } = row;
    const { done = false, late = false } = standing(c, row, viewer.who.id, now);
    const waitBy = kind.waits[0]?.by;
    const by = waitBy === undefined ? undefined : row.cells[waitBy];
    const due = typeof by === "string" && by.trim() !== "" ? by.trim() : null;
    const dueAllDay = due !== null && due.length <= 10;
    const holderId = primaryHolder(kind, row);
    const holderName = holderId === null ? undefined : names.get(holderId);
    refs.set(id, {
      key: row.id,
      space: kind.space as AvalonChatTaskRef["space"],
      title: titles.get(row.id)?.trim() || RECORD_CHAT_NAME,
      state: done
        ? "done"
        : stage === "doing" || stage === "waiting" || stage === "dropped"
          ? stage
          : "open",
      stage: stage === null ? null : stageLabel(kind, stage),
      dueAt:
        due === null
          ? null
          : dueAllDay
            ? `${due}T00:00:00.000Z`
            : Option.match(DateTime.makeZoned(due, { timeZone: zone, adjustForTimeZone: true }), {
                onNone: () => null,
                onSome: DateTime.formatIso,
              }),
      dueAllDay,
      late,
      closedAt: null,
      ...(holderId === null || holderName === undefined
        ? {}
        : {
            holderName,
            holder: agents.has(holderId)
              ? { _tag: "agent", agentId: AvalonAgentId.make(holderId) }
              : { _tag: "person", personId: AvalonPersonId.make(holderId) },
          }),
    });
  }
  return refs;
});

/** What a chat is called for whoever its record was read for. One named by hand keeps that name. */
export const recordChatName = <A extends string | null>(
  title: A,
  ref: Pick<AvalonChatTaskRef, "title"> | undefined,
) =>
  ref !== undefined && (title === null || title === RECORD_CHAT_NAME)
    ? cutLine(ref.title, 120)
    : title;

/** These chats as this person is shown them: each with what they may see now of its record. */
export const chatsShownTo = Effect.fn("AvalonRecordChat.shownTo")(function* (
  orgId: AvalonOrgId,
  personId: string,
  chats: ReadonlyArray<StoredChat>,
) {
  const about = ({ teamId, taskRecordId }: StoredChat) => chatRecordId(teamId, taskRecordId);
  const refs = yield* chatRefsFor(
    orgId,
    personId,
    chats.flatMap((chat) => about(chat) ?? []),
  );
  return chats.map((stored): AvalonChat => {
    const { taskRecordId, ...chat } = stored;
    const ref = refs.get(about(stored) ?? "");
    if (ref === undefined) return chat;
    const { key, title, space } = ref;
    const recordRef: AvalonChatRecordRef = { key, title, space };
    return {
      ...chat,
      title: recordChatName(chat.title, ref),
      ...(taskRecordId === null ? {} : { task: ref }),
      ...(discussionRecordId(chat.teamId) === null ? {} : { recordRef }),
    };
  });
});
