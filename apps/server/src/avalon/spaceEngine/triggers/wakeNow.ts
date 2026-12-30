import { type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEvent } from "@t3tools/contracts/avalonLead";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { outsideSource, stampEvent, stampReads } from "../../lead/OutsideContent.ts";
import * as Reach from "../../lead/Reach.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { outlinesFor } from "../service/compose.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { peopleNames } from "../store/titles.ts";
import type { Company, SpaceStore } from "../types.ts";
import { EVERYTHING } from "../waits/query.ts";
import { contextFor } from "./happened.ts";
import { emptyChain, recordFire } from "./limits.ts";
import { chatMembers, type FireCandidate, outsideBehind, peopleIn, readAlike } from "./readers.ts";
import { figureNumber, formatAgentPrompt } from "./evaluate.ts";
import { decodeFacts, type Fact } from "./facts.ts";
import { readLate } from "./late.ts";
import { momentOf } from "./moment.ts";
import { makerNow, TRIGGER_WAKE } from "./wake.ts";

type Wake = Extract<AvalonEvent, { readonly _tag: "pulse" }>;

export const isTriggerWake = <E extends AvalonEvent>(event: E): event is E & Wake =>
  event._tag === "pulse" && event.dedupeKey?.startsWith(TRIGGER_WAKE) === true;

/** A fact as it is now: the number read again, and nothing that was taken from the agent since. */
const asItIs = Effect.fn("SpaceTriggers.asItIs")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  company: Company,
  maker: AvalonPersonId,
  agentId: string,
  fact: Fact,
  /** It was woken for something a person gave it, just now or once that was late. */
  gave: boolean,
) {
  if (fact._tag === "figure") {
    const who = yield* store.who(orgId, { id: maker, owner: yield* ownerLevel(orgId, maker) });
    const answer = yield* store.figure(orgId, who, fact.ask);
    const value =
      answer === undefined ? undefined : figureNumber(answer.value, fact.when.currency, fact.home);
    return value === undefined ? undefined : { ...fact, value };
  }
  const { when, given } = fact;
  if (when._tag === "late" && gave) {
    const { recordId, due } = fact;
    const now = yield* momentOf(orgId);
    const hits = yield* readLate({ ...when, orgId, who: EVERYTHING, now, recordId });
    return hits.some((hit) => hit.due === due && hit.holders.includes(agentId)) ? fact : undefined;
  }
  if (when._tag !== "given" || given?.to.includes(agentId) !== true) return fact;
  if (company.c.kinds[when.kind]?.fields[when.field] === undefined) return undefined;
  const row = yield* store.record(orgId, EVERYTHING, fact.recordId);
  return peopleIn(row?.cells[when.field]).includes(agentId) ? fact : undefined;
});

/**
 * A Space's wake as its turn starts. It waited with only its instruction: what happened is read
 * here, for everyone in the chat now. `undefined` when it is no longer wanted or theirs to read;
 * why goes in what the automation did.
 */
export const wakeNow = Effect.fn("SpaceTriggers.wakeNow")(function* <E extends Wake>(event: E) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, eventId, agentId, chatId, checkIn } = event;
  const maker = yield* makerNow(orgId, eventId);
  if (maker === undefined || chatId === undefined || checkIn === undefined) return undefined;
  const [row] = yield* sql<{ triggerId: string; space: string; facts: string; gave: 0 | 1 }>`
    SELECT w.trigger_id AS "triggerId", t.space, w.facts_json AS facts,
      json_extract(t.action_json, '$._tag') = 'tell_them' AS gave
    FROM avalon_engine_trigger_wakes w
    JOIN avalon_engine_triggers t ON t.org_id = w.org_id AND t.trigger_id = w.trigger_id
    WHERE w.org_id = ${orgId} AND w.event_id = ${eventId}`;
  if (row === undefined) return undefined;
  const drop = Effect.fnUntraced(function* (why: string) {
    yield* recordFire({
      orgId,
      triggerId: row.triggerId,
      fireKey: `dropped:${eventId}`,
      recordId: null,
      status: "skipped",
      summary: `The agent was not asked after all: ${why}.`,
      chain: emptyChain,
      at: yield* Clock.currentTimeMillis,
    });
    return undefined;
  });

  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const outline = outlinesFor(company).find((one) => one.space === row.space);
  if (outline === undefined) return yield* drop("its Space was put away");
  const readers = yield* chatMembers(orgId, chatId);
  if (readers === undefined) return yield* drop("that chat is no longer available");
  if (row.gave === 1 && !(yield* Reach.reaches(orgId, Reach.person(maker), Reach.agent(agentId))))
    return yield* drop("whoever gave it may no longer ask that agent");

  const facts: Array<FireCandidate> = [];
  for (const [at, was] of (yield* decodeFacts(row.facts)).entries()) {
    const fact = yield* asItIs(store, orgId, company, maker, agentId, was, row.gave === 1);
    if (fact !== undefined) facts.push({ fireKey: String(at), fact, chain: emptyChain });
  }
  if (facts.length === 0)
    return yield* drop(
      row.gave === 1 ? "it was done, moved or taken back" : "there is nothing left to read",
    );
  const moment = yield* momentOf(orgId);
  const alike = yield* readAlike(store, orgId, company, readers, facts, moment);
  if (typeof alike === "string") return yield* drop(`someone in that chat ${alike}`);
  const { open, seen } = alike;
  const giver =
    row.gave === 1 && facts[0]!.fact.when._tag === "given"
      ? ((yield* peopleNames(orgId, [maker])).get(maker) ?? "Someone")
      : undefined;
  const about = yield* contextFor(orgId, company, outline.name, open, seen, moment, giver);

  // The turn it starts holds other people's words, and is held to what such a turn may do.
  if (about.record !== undefined || about.records !== undefined) {
    const outside = yield* outsideBehind(store, orgId, maker, company, about);
    yield* sql`DELETE FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    yield* stampEvent(
      orgId,
      eventId,
      outsideSource("space", [{ k: "space", name: outline.name }, ...outside.flatMap(stampReads)]),
    );
  }
  return { ...event, checkIn: { ...checkIn, what: formatAgentPrompt(checkIn.what, about) } };
});
