import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { AvalonChatError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { numbersHandlers } from "../../numbers/mcp.ts";
import { turnAsker, turnChat } from "../../lead/Audience.ts";
import { LeadMemory, resolveLead } from "../../lead/LeadMemory.ts";
import { ownerLevelAsked } from "../../people/AvalonAccess.ts";
import { directChatWith } from "../../triggers/deferralOrigin.ts";
import { isCountryFirst } from "../companyProfile.ts";
import * as Clients from "../leadClients.ts";
import * as Money from "../leadMoney.ts";
import { moneyPropose } from "../moneyPropose.ts";
import { moneyInCheck } from "../statements/moneyInCheck.ts";
import * as Work from "../leadWork.ts";
import * as RecordReads from "../recordReads.ts";
import * as Comments from "../workComments.ts";
import { liftMarks } from "../pageMarks.ts";
import { proposeHandler } from "../../shell/mcp.ts";
import { handoverHandler } from "../../people/handoverTool.ts";
import { spaceHandlers } from "../../spaces/mcp.ts";
import { spaceEngineHandlers } from "../../spaceEngine/build/tools.ts";
import { spaceTriggerHandlers } from "../../spaceEngine/triggers/tools.ts";
import { watchHandler } from "../../numbers/watch.ts";
import { AvalonWorkToolkit } from "./tools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const RELATIONSHIP_ITEMS = 5;
const countryCardForRefusal = Effect.fn("AvalonWorkToolkit.countryCardForRefusal")(
  function* () {
    const lead = yield* resolveLead(yield* McpInvocationContext);
    if (!(yield* ownerLevelAsked(lead.orgId, lead.agentId, lead.wakeupId))) return;
    const chat = yield* turnChat(lead);
    const asker = yield* turnAsker(lead);
    if (chat?.asked !== true || asker === null) return;
    const sql = yield* SqlClient.SqlClient;
    const direct = yield* directChatWith(sql, lead.orgId, asker, lead.agentId);
    if (direct !== chat.chatId) return;
    const { postCountryAskIn } = yield* Effect.promise(() => import("../countryAsk.ts"));
    yield* postCountryAskIn(lead.orgId, direct);
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon could not post the country card", cause)),
);
const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const error = Option.getOrUndefined(Cause.findErrorOption(cause));
      if (!Cause.hasDies(cause) && !Cause.hasInterrupts(cause) && isAvalonChatError(error))
        return isCountryFirst(error)
          ? countryCardForRefusal().pipe(Effect.andThen(Effect.fail(error)))
          : Effect.fail(error);
      return Effect.logWarning("Avalon Work failed", cause).pipe(
        Effect.andThen(
          Effect.fail(
            new AvalonChatError({
              reason: "unavailable",
              message: "Work is unavailable right now.",
            }),
          ),
        ),
      );
    }),
  );

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonWorkToolkit, {
  ...numbersHandlers,
  records_query: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.query")(function* (input) {
      const result = yield* RecordReads.query(yield* McpInvocationContext, input);
      if ("note" in result && result.note !== undefined)
        return { asOf: result.asOf, total: result.total, records: [], textNote: result.note };
      const [records, marks] = liftMarks(result.records);
      return { ...result, records, ...marks };
    }, failure),
  ),
  record_get: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.get")(function* (input) {
      return yield* RecordReads.get(yield* McpInvocationContext, input);
    }, failure),
  ),
  client_read: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.clientRead")(function* (input) {
      const scope = yield* McpInvocationContext;
      const record = yield* Work.get(scope, input);
      const contact = yield* Clients.contact(scope, input);
      const memory = yield* LeadMemory;
      const items = yield* memory.search(scope, {
        kind: "relationship",
        linksTo: `client:${record.key}`,
        limit: RELATIONSHIP_ITEMS,
      });
      const relationship = yield* Effect.forEach(items, (item) =>
        memory.read(scope, { id: item.id }),
      );
      return { record, ...contact, relationship };
    }, failure),
  ),
  touch_log: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.touchLog")(function* (input) {
      return yield* Clients.logTouch(yield* McpInvocationContext, input);
    }, failure),
  ),
  record_create: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.create")(function* (input) {
      const result = yield* Work.create(yield* McpInvocationContext, input);
      const [records, marks] = liftMarks(result.records);
      return { ...result, records, ...marks };
    }, failure),
  ),
  record_update: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.update")(function* (input) {
      const scope = yield* McpInvocationContext;
      const { key, ...change } = input;
      return key === undefined || input.keys !== undefined
        ? yield* Work.updateMany(scope, input)
        : yield* Work.update(scope, { ...change, key });
    }, failure),
  ),
  record_assign: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.assign")(function* (input) {
      return yield* Work.assign(yield* McpInvocationContext, input);
    }, failure),
  ),
  record_hand_back: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.handBack")(function* (input) {
      return yield* Work.handBack(yield* McpInvocationContext, input);
    }, failure),
  ),
  record_comment: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.commentRemoved")(function* (input) {
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: `record_comment was removed. Use avalon_chat_post with task: "${input.key}" instead.`,
      });
    }, failure),
  ),
  record_link: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.link")(function* (input) {
      return yield* Comments.leadLink(yield* McpInvocationContext, input);
    }, failure),
  ),
  project_note: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.projectNote")(function* (input) {
      return yield* Comments.leadProjectNote(yield* McpInvocationContext, input);
    }, failure),
  ),
  list_define: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.define")(function* (input) {
      return yield* Money.define(yield* McpInvocationContext, input);
    }, failure),
  ),
  money_propose: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.moneyPropose")(function* (input) {
      return yield* moneyPropose(yield* McpInvocationContext, input);
    }, failure),
  ),
  payment_record: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.payment")(function* (input) {
      return yield* Money.payment(yield* McpInvocationContext, input);
    }, failure),
  ),
  deal_stages: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.dealStages")(function* (input) {
      return yield* Work.dealStages(yield* McpInvocationContext, input);
    }, failure),
  ),
  money_summary: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.money")(function* (input) {
      return yield* Money.money(yield* McpInvocationContext, input);
    }, failure),
  ),
  money_query: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.moneyQuery")(function* (input) {
      return yield* Money.moneyQuery(yield* McpInvocationContext, input);
    }, failure),
  ),
  money_in_check: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.moneyInCheck")(function* (input) {
      return yield* moneyInCheck(yield* McpInvocationContext, input);
    }, failure),
  ),
  budget_set: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.budget")(function* (input) {
      return yield* Money.budget(yield* McpInvocationContext, input);
    }, failure),
  ),
  dates_query: McpToolAccess.reads(
    Effect.fn("AvalonWorkToolkit.dates")(function* (input) {
      const result = yield* Money.datesQuery(yield* McpInvocationContext, input);
      const [dates, marks] = liftMarks(result.dates);
      return { ...result, dates, ...marks };
    }, failure),
  ),
  company_profile: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonWorkToolkit.profile")(function* (input) {
      return yield* Money.profile(yield* McpInvocationContext, input);
    }, failure),
  ),
  company_sections: proposeHandler,
  handover: handoverHandler,
  numbers_watch: watchHandler,
  ...spaceHandlers,
  ...spaceEngineHandlers,
  ...spaceTriggerHandlers,
});
