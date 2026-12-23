import * as TestClock from "effect/testing/TestClock";
import { withWorkLimitsForTest } from "../agentWorkLimits.testkit.ts";
import * as Chat from "../chat/AvalonChatService.ts";

import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonEventId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonWidgetId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { Scheduler } from "../../scheduling/Scheduler.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonFloor } from "../floor/AvalonFloor.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as TaskCard from "../widgets/taskCard.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import * as Delivery from "./LeadDelivery.ts";

const layer = Delivery.layer.pipe(
  Layer.provideMerge(
    Chat.layer.pipe(
      Layer.provide(Layer.mock(AvalonFloor)({})),
      Layer.provide(TaskCard.layer),
      Layer.provideMerge(Hub.layer),
      Layer.provideMerge(Repository.layer),
    ),
  ),
  Layer.provide(Layer.mock(AvalonEventQueue)({})),
  Layer.provide(Layer.mock(Scheduler)({ register: () => Effect.void })),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const deliveryCases = [
  "reminder",
  "scheduled_task",
  "card_tap",
  "card_tap_retry",
  "card_tap_retry_twice",
  "card_tap_refused_retry",
  "deadline_enabled",
  "deadline_disabled",
] as const;

it.effect.each(deliveryCases)(
  "settles a %s delivery against the appropriate reply or earlier failure notices",
  (kind) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const delivery = yield* Delivery.AvalonLeadDelivery;
      const at = "1970-01-01T00:00:00.000Z";
      const orgId = AvalonOrgId.make("company");
      const chatId = AvalonChatId.make("chat");
      const eventId = AvalonEventId.make("event");
      const agentId = AvalonAgentId.make("lead");
      const widgetId = AvalonWidgetId.make("report");
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Tidewater Freight', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('owner', ${orgId}, 'rhea', 'Rhea', ${at}), ('co-owner', ${orgId}, 'meera', 'Meera', ${at})`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agentId}, ${orgId}, 'Lead', 'lead', 'owner', ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
        VALUES (${chatId}, ${orgId}, 'direct', 3, ${at}, 'owner:lead')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('owner-member', ${orgId}, ${chatId}, 'person', 'owner', NULL, 'owner', ${at}),
          ('lead-member', ${orgId}, ${chatId}, 'agent', NULL, ${agentId}, 'member', ${at})`;
      yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES (${orgId}, ${agentId}, 'Lead', 0, '{}', '[]', ${chatId})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, ended_at, status, event_ids)
        VALUES ('wake', ${orgId}, ${agentId}, 'thread', 'test', 0, 0, 'completed', '["event"]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'deferral.due', 'P1', '{}', 0, 0, 'done', 'wake')`;
      if (kind === "deadline_enabled" || kind === "deadline_disabled") {
        const limited = kind === "deadline_enabled";
        yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL WHERE event_id = ${eventId}`;
        yield* delivery.track({
          orgId,
          eventId,
          kind: "reminder",
          agentId,
          chatId,
          widget: {
            widgetId,
            type: "avalon_reminder",
            state: { itemId: "report", title: "Daily report", dueAt: at, status: "due" },
          },
          fallbackBody: "The report is due.",
          deadlineAt: 60_000,
        });
        yield* TestClock.setTime(60_001);
        yield* delivery.settle(orgId).pipe(withWorkLimitsForTest(limited));
        assert.deepStrictEqual(
          yield* sql`SELECT state FROM avalon_events WHERE event_id = ${eventId}`,
          [{ state: "expired" }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT body FROM avalon_messages WHERE chat_id = ${chatId} AND widget_id = ${widgetId}`,
          [{ body: "The report is due." }],
        );
        return;
      }
      if (kind !== "reminder" && kind !== "scheduled_task") {
        yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('co-owner-member', ${orgId}, ${chatId}, 'person', 'co-owner', 'member', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
          VALUES ('notice-card', ${orgId}, ${chatId}, 1, 'system', 'member', 'system', '', '[]', 'posted', ${at})`;
        const answeredBy = (personId: string) =>
          JSON.stringify({
            question: "Send the report?",
            detail: null,
            options: [
              { optionId: "option-1", label: "Wait" },
              { optionId: "option-2", label: "Send" },
            ],
            answer: { optionId: "option-2", personId, via: "tap", emoji: null, answeredAt: at },
          });
        const hub = yield* Hub.AvalonChatHub;
        const events = yield* hub.subscribeAll;
        const failCount = kind === "card_tap_retry_twice" ? 2 : kind === "card_tap" ? 0 : 1;
        const failIds = Array.from({ length: failCount }, (_, index) =>
          AvalonEventId.make(`failed-${index}`),
        );
        let revision = 2;
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at, closed_at)
          VALUES (${widgetId}, ${orgId}, ${chatId}, 'notice-card', 'native', 'choice', ${revision},
            ${answeredBy("owner")}, '[]', ${at}, ${at})`;
        const attempt = (eventId: AvalonEventId, personId: string, revision: number) =>
          ({
            orgId,
            eventId,
            kind: "card_tap",
            agentId,
            chatId,
            widget: {
              widgetId,
              type: "choice",
              state: { personId, revision, optionId: "option-2", label: "Send", agentName: "Lead" },
            },
            fallbackBody: "",
            deadlineAt: 60_000,
          }) satisfies Delivery.Delivery;
        const failureMessages = sql`SELECT message_id AS id, status FROM avalon_messages
          WHERE chat_id = ${chatId} AND message_id LIKE ${`${STORED_ID.cardTapFailed}%`} ORDER BY seq`;
        for (const [index, failedId] of failIds.entries()) {
          const failed = attempt(failedId, "owner", revision);
          if (kind === "card_tap_refused_retry") yield* delivery.fallback(failed);
          else {
            yield* delivery.track(failed);
            yield* delivery.settleCardTaps(orgId, [failedId]);
          }
          assert.deepStrictEqual(
            yield* sql`SELECT status FROM avalon_lead_deliveries WHERE event_id = ${failedId}`,
            [{ status: "fallback" }],
          );
          assert.deepStrictEqual(
            yield* failureMessages,
            failIds.slice(0, index + 1).map((id) => ({
              id: `${STORED_ID.cardTapFailed}${id}`,
              status: "posted",
            })),
          );
          assert.deepStrictEqual(
            yield* sql`SELECT revision, closed_at FROM avalon_widgets WHERE widget_id = ${widgetId}`,
            [{ revision: revision + 1, closed_at: null }],
          );
          revision += 2;
          yield* sql`UPDATE avalon_widgets SET revision = ${revision},
            state_json = ${answeredBy(index + 1 === failCount ? "co-owner" : "owner")},
            closed_at = ${at} WHERE widget_id = ${widgetId}`;
        }
        const finalPerson = failCount === 0 ? "owner" : "co-owner";
        yield* delivery.track(attempt(eventId, finalPerson, revision));
        yield* delivery.settle(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT status, message_id AS id FROM avalon_lead_deliveries
          WHERE event_id = ${eventId}`,
          [{ status: "delivered", id: null }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT revision, state_json, closed_at FROM avalon_widgets
          WHERE widget_id = ${widgetId}`,
          [{ revision, state_json: answeredBy(finalPerson), closed_at: at }],
        );
        assert.deepStrictEqual(
          yield* failureMessages,
          failIds.map((id) => ({ id: `${STORED_ID.cardTapFailed}${id}`, status: "dismissed" })),
        );
        yield* delivery.settle(orgId);
        const notice = Option.getOrThrow(
          yield* (yield* Repository.AvalonChatRepository).getMessage({
            orgId,
            messageId: AvalonMessageId.make("notice-card"),
          }),
        );
        yield* hub.publish({ type: "message.posted", orgId, message: notice });
        const observed = yield* events.pipe(
          Stream.takeUntil(
            (event) =>
              event.type === "message.posted" && event.message.messageId === notice.messageId,
          ),
          Stream.runCollect,
        );
        assert.deepStrictEqual(
          observed
            .flatMap((event) => (event.type === "message.changed" ? [event.message.messageId] : []))
            .sort(),
          failIds.map((id) => `${STORED_ID.cardTapFailed}${id}`),
        );
        return;
      }
      const baseKey = kind === "reminder" ? `send:${STORED_ID.send}wake` : "send:reply:answer";
      for (const [index, body] of [
        "The answer.",
        "The background.",
        "The last detail.",
      ].entries()) {
        const key = index === 0 ? baseKey : `${baseKey}~b${index + 1}`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
          author_owner_person_id, author_member_id, author_thread_id, author_role, kind, body,
          mentions_json, status, created_at, source_wakeup_id, posting_wakeup_id, silent, client_message_id)
          VALUES (${`bubble-${index + 1}`}, ${orgId}, ${chatId}, ${index + 1}, 'agent', ${agentId},
            'owner', 'lead-member', 'thread', 'member', 'text', ${body}, '[]', 'posted', ${at}, 'wake',
            'wake', ${index === 0 ? 0 : 1}, ${key})`;
      }
      const state =
        kind === "reminder"
          ? { itemId: "report", title: "Daily report", dueAt: at, status: "due" }
          : {
              itemId: "report",
              title: "Daily report",
              every: { at: "09:00", days: [1, 2, 3, 4, 5] },
              timeZone: "UTC",
              status: "active",
              nextRunAt: null,
              lastRun: null,
            };
      if (kind === "scheduled_task") {
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
          VALUES ('schedule-card', ${orgId}, ${chatId}, 4, 'system', 'member', 'system', '', '[]', 'posted', ${at})`;
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
          VALUES (${widgetId}, ${orgId}, ${chatId}, 'schedule-card', 'native', 'scheduled_task', 1,
            ${JSON.stringify(state)}, '[]', ${at})`;
      }
      yield* delivery.track({
        orgId,
        eventId,
        kind,
        agentId,
        chatId,
        widget: { widgetId, type: kind === "reminder" ? "avalon_reminder" : kind, state },
        fallbackBody: "The report is due.",
        deadlineAt: 60_000,
      });
      yield* delivery.settle(orgId);
      assert.deepStrictEqual(
        yield* sql`SELECT message_id AS id FROM avalon_lead_deliveries WHERE event_id = ${eventId}`,
        [{ id: kind === "reminder" ? "bubble-3" : "bubble-1" }],
      );
      if (kind === "scheduled_task")
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(state_json, '$.lastRun.note') AS note FROM avalon_widgets
            WHERE org_id = ${orgId} AND widget_id = ${widgetId}`,
          [{ note: "The answer." }],
        );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["reminder", "scheduled_task"] as const)(
  "a %s whose turn posted nothing takes no line another turn posted beside it",
  (kind) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const delivery = yield* Delivery.AvalonLeadDelivery;
      const at = "1970-01-01T00:00:00.000Z";
      const orgId = AvalonOrgId.make("company");
      const chatId = AvalonChatId.make("chat");
      const eventId = AvalonEventId.make("event");
      const agentId = AvalonAgentId.make("lead");
      const widgetId = AvalonWidgetId.make("report");
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Tidewater Freight', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('owner', ${orgId}, 'rhea', 'Rhea', ${at})`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES (${agentId}, ${orgId}, 'Lead', 'lead', 'owner', ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at, direct_key)
        VALUES (${chatId}, ${orgId}, 'direct', 1, ${at}, 'owner:lead')`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, agent_id, role, joined_at)
        VALUES ('owner-member', ${orgId}, ${chatId}, 'person', 'owner', NULL, 'owner', ${at}),
          ('lead-member', ${orgId}, ${chatId}, 'agent', NULL, ${agentId}, 'member', ${at})`;
      yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES (${orgId}, ${agentId}, 'Lead', 0, '{}', '[]', ${chatId})`;
      // The reminder's turn ran 0 to 10 s and said nothing; a teammate's turn ran beside it.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, ended_at, status, event_ids)
        VALUES ('wake', ${orgId}, ${agentId}, 'thread', 'test', 0, 10000, 'completed', '["event"]'),
          ('mate', ${orgId}, ${agentId}, 'mate-thread', 'test', 0, NULL, 'running', '[]')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'deferral.due', 'P1', '{}', 0, 0, 'done', 'wake')`;
      // That turn's relay landed here at 5 s.
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
          author_owner_person_id, author_member_id, author_thread_id, author_role, kind, body,
          mentions_json, status, created_at, posting_wakeup_id)
        VALUES ('relay', ${orgId}, ${chatId}, 1, 'agent', ${agentId}, 'owner', 'lead-member',
          'mate-thread', 'member', 'text', 'Zoya asks: can I take Friday off?', '[]', 'posted',
          '1970-01-01T00:00:05.000Z', 'mate')`;
      const state =
        kind === "reminder"
          ? { itemId: "report", title: "Daily report", dueAt: at, status: "due" }
          : {
              itemId: "report",
              title: "Daily report",
              every: { at: "09:00", days: [1, 2, 3, 4, 5] },
              timeZone: "UTC",
              status: "active",
              nextRunAt: null,
              lastRun: null,
            };
      if (kind === "scheduled_task") {
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_role, kind, body, mentions_json, status, created_at)
          VALUES ('schedule-card', ${orgId}, ${chatId}, 2, 'system', 'member', 'system', '', '[]', 'posted', ${at})`;
        yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
          VALUES (${widgetId}, ${orgId}, ${chatId}, 'schedule-card', 'native', 'scheduled_task', 1,
            ${JSON.stringify(state)}, '[]', ${at})`;
        yield* sql`UPDATE avalon_chats SET last_seq = 2 WHERE chat_id = ${chatId}`;
      }
      yield* delivery.track({
        orgId,
        eventId,
        kind,
        agentId,
        chatId,
        widget: { widgetId, type: kind === "reminder" ? "avalon_reminder" : kind, state },
        fallbackBody: "The report is due.",
        deadlineAt: 60_000,
      });
      yield* delivery.settle(orgId);
      assert.deepStrictEqual(
        yield* sql`SELECT status, message_id AS id FROM avalon_lead_deliveries WHERE event_id = ${eventId}`,
        [{ status: kind === "reminder" ? "fallback" : "delivered", id: null }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT widget_id AS "widgetId" FROM avalon_messages WHERE message_id = 'relay'`,
        [{ widgetId: null }],
      );
      if (kind === "scheduled_task")
        assert.deepStrictEqual(
          yield* sql`SELECT json_extract(state_json, '$.lastRun.status') AS status FROM avalon_widgets
            WHERE org_id = ${orgId} AND widget_id = ${widgetId}`,
          [{ status: "skipped" }],
        );
    }).pipe(Effect.provide(layer)),
);
