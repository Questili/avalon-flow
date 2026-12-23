import {
  AvalonAgentId,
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

import {
  isRowDone,
  primaryHolder,
  recordTitle,
  resolveRecordForViewer,
  systemWho,
  type ViewedRecord,
} from "../spaceEngine/service/chatRefs.ts";
import { stageLabel } from "../spaceEngine/service/words.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";

/** What a chat about a record shows of it over the messages. */
export const chatRefOf = Effect.fn("AvalonRecordChat.ref")(function* (
  orgId: AvalonOrgId,
  rec: ViewedRecord,
  nowMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const done = isRowDone(rec.cKind, rec.row);
  const stage = rec.row.stage;
  const state: AvalonChatTaskRef["state"] = done
    ? "done"
    : stage === "doing" || stage === "waiting" || stage === "dropped"
      ? stage
      : "open";
  const waitBy = rec.cKind.waits[0]?.by;
  const byValue = waitBy === undefined ? undefined : rec.row.cells[waitBy];
  const dueText = typeof byValue === "string" && byValue.trim() !== "" ? byValue.trim() : null;
  const dueAllDay = dueText !== null && dueText.length <= 10;
  const zone = yield* ownerZone(orgId);
  const dueIso =
    dueText === null
      ? null
      : dueAllDay
        ? `${dueText}T00:00:00.000Z`
        : Option.match(DateTime.makeZoned(dueText, { timeZone: zone, adjustForTimeZone: true }), {
            onNone: () => null,
            onSome: DateTime.formatIso,
          });
  // Its own clock's words compare as text: due today is not late, nor is due later this hour.
  const late = !done && dueText !== null && dueText < timeIn(nowMs, zone).slice(0, dueText.length);
  const holderId = primaryHolder(rec.cKind, rec.row);
  let holder: AvalonChatTaskRef["holder"];
  let holderName: string | undefined;
  if (holderId !== null) {
    const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${holderId} LIMIT 1`;
    if (person !== undefined) {
      holder = { _tag: "person", personId: AvalonPersonId.make(holderId) };
      holderName = person.name;
    } else {
      const [agent] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_agents
        WHERE org_id = ${orgId} AND agent_id = ${holderId} LIMIT 1`;
      if (agent !== undefined) {
        holder = { _tag: "agent", agentId: AvalonAgentId.make(holderId) };
        holderName = agent.name;
      }
    }
  }
  return {
    key: rec.id,
    space: rec.space,
    title: recordTitle(rec.cKind, rec.row),
    state,
    stage: stage === null ? null : stageLabel(rec.cKind, stage),
    dueAt: dueIso,
    dueAllDay,
    late,
    closedAt: null,
    ...(holder === undefined ? {} : { holder }),
    ...(holderName === undefined ? {} : { holderName }),
  } satisfies AvalonChatTaskRef;
});

/** The records these chats are about, by the id each chat keeps. Only who may read a chat sees it. */
export const chatRefsFor = Effect.fn("AvalonRecordChat.refs")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const refs = new Map<string, AvalonChatTaskRef>();
  const nowMs = yield* Clock.currentTimeMillis;
  for (const id of new Set(ids)) {
    const record = yield* resolveRecordForViewer(orgId, systemWho(), id);
    if (record !== undefined) refs.set(id, yield* chatRefOf(orgId, record, nowMs));
  }
  return refs;
});

export const recordRefOf = ({ key, title, space }: AvalonChatTaskRef): AvalonChatRecordRef => ({
  key,
  title,
  space,
});
