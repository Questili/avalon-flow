import {
  KinAgentId,
  type KinChatId,
  KinChatError,
  KinEvent,
  KinEventId,
  KinMemoryItemId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../../dayText.ts";
import type { KinEventQueue } from "../../lead/KinEventQueue.ts";
import { teammatesLimited } from "../../lead/KinBudget.ts";
import * as LeadAccess from "../../lead/LeadAccess.ts";
import { outsideSource, stampEvent, stampReads } from "../../lead/OutsideContent.ts";
import * as Reach from "../../lead/Reach.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { holderChat } from "../../pulse/holderNotice.ts";
import { shortHash } from "../../shortHash.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import type { FireContext } from "./evaluate.ts";
import type { DecodedTrigger } from "./schema.ts";
import { TRIGGER_WAKE } from "./wake.ts";

const decodeEvent = Schema.decodeUnknownEffect(KinEvent);

/** The agents among these ids that can be woken now. */
export const agentsAmong = Effect.fn("SpaceTriggers.agentsAmong")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`SELECT l.agent_id AS id FROM kin_leads l
    JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND l.agent_id IN ${sql.in(ids)}
      AND a.role = 'lead' AND a.retired_at IS NULL AND a.paused_at IS NULL`;
  return new Set(rows.map((row) => row.id));
});

/** The agent whose own turn wrote this, by what the change keeps as its `via`. */
export const writerAgent = Effect.fn("SpaceTriggers.writerAgent")(function* (
  orgId: KinOrgId,
  via: string | undefined,
) {
  const wakeupId = /^turn:([^:]+)/.exec(via ?? "")?.[1];
  if (wakeupId === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM kin_wakeups
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
  return row?.agentId;
});

/**
 * Where a person's giving something to an agent asks it: their own chat with it, opened if needed,
 * on the terms of a message from them there. Else why it can't.
 */
export const askedIn = Effect.fn("SpaceTriggers.askedIn")(function* (
  orgId: KinOrgId,
  person: { readonly id: KinPersonId; readonly name: string },
  agentId: KinAgentId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const reaches = yield* Reach.reaches(orgId, Reach.person(person.id), Reach.agent(agentId));
  const chatId = reaches
    ? ((yield* directChatWith(sql, orgId, person.id, agentId)) ??
      (yield* holderChat(orgId, person.id, agentId)))
    : undefined;
  if (chatId === undefined) return { why: `has no chat with ${person.name}` };
  if (!(yield* ownerLevel(orgId, person.id)) && (yield* teammatesLimited(orgId))) {
    const { turns } = yield* LeadAccess.recentTurns({ orgId, personId: person.id, now });
    if (turns >= (yield* LeadAccess.dailyTurns))
      return { why: `has done all it can for ${person.name} today` };
  }
  return { chatId };
});

/** Queues one agent's turn in one person's chat. It reads Spaces as that person (`triggerMaker`). */
export const queueWake = Effect.fn("SpaceTriggers.queueWake")(function* (input: {
  readonly queue: Option.Option<KinEventQueue["Service"]>;
  readonly orgId: KinOrgId;
  readonly trigger: DecodedTrigger;
  readonly fireKey: string;
  readonly agentId: KinAgentId;
  readonly chatId: KinChatId;
  readonly personId: KinPersonId;
  readonly what: string;
  readonly about: FireContext;
  readonly spaceName: string;
  readonly outside: ReadonlyArray<string>;
  readonly at: number;
}) {
  const { orgId, trigger, fireKey, agentId, chatId } = input;
  if (Option.isNone(input.queue))
    return yield* new KinChatError({ reason: "unavailable", message: "Agents are unavailable." });
  const dedupeKey = `${TRIGGER_WAKE}${trigger.triggerId}:${fireKey}`;
  const eventId = KinEventId.make(`space-trig-${shortHash(`${orgId}\0${dedupeKey}`, 32)}`);
  const event = yield* decodeEvent({
    _tag: "pulse",
    orgId,
    eventId,
    agentId,
    receivedAt: iso(input.at),
    dedupeKey,
    provenance: { _tag: "system" },
    factKeys: [dedupeKey],
    chatId,
    // Pins the turn's asker and audience to them: `triggerMaker` reads who that is again.
    origin: { agentId, chatId, personId: input.personId },
    checkIn: {
      scheduleId: KinMemoryItemId.make(`space-trig-${trigger.triggerId}`),
      title: trigger.name.slice(0, 200),
      what: input.what,
      slot: fireKey.slice(0, 200),
    },
  });
  yield* input.queue.value.enqueue(event);
  // The turn it starts holds other people's words, and is held to what such a turn may do.
  if (input.about.record !== undefined || input.about.records !== undefined)
    yield* stampEvent(
      orgId,
      eventId,
      outsideSource("space", [
        { k: "space", name: input.spaceName },
        ...input.outside.flatMap(stampReads),
      ]),
    );
  return eventId;
});
