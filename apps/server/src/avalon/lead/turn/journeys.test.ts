// oxlint-disable effecttsgo/node-builtin-import -- Paths and an offline fetch guard for a scripted ACP agent.
import {
  AuthAvalonChatScope,
  AuthSessionId,
  AvalonAskId,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonEventId,
  AvalonMemoryItemId,
  AvalonWidgetId,
  AvalonMemberId,
  AvalonPersonId,
  AvalonWakeupId,
  type AvalonEvent,
  avalonRpcAccess,
  STORED_ID,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { createPendingAttachmentId } from "../../../attachmentStore.ts";
import {
  recordTestUploadOwner,
  testUploadOwner,
} from "../../../assets/AttachmentUpload.testkit.ts";
import { AvalonChatHub } from "../../chat/AvalonChatHub.ts";
import { startAgentWakeup } from "../../chat/WakeupAuthority.testkit.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import { privateRefusal, privateTo } from "../../connections/privateTurn.ts";
import { askTurnText } from "../../questions/AvalonAsks.ts";
import { started } from "../../questions/AvalonAsks.testkit.ts";
import { admits } from "../../rpcHandlers.ts";
import { REFUSAL_WORDS } from "../../refusalWords.ts";
import { itemSource, outsideStamp } from "../OutsideContent.ts";
import { AvalonLeadPrompt } from "../LeadPrompt.ts";
import { firingOrigin } from "../../triggers/deferralOrigin.ts";
import * as AvalonSchedules from "../../triggers/avalonSchedules.ts";
import * as Memory from "../../memory/Memory.ts";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Scope from "effect/Scope";
import { vi } from "vite-plus/test";
import { fullSessionRefusal } from "../AgentSession.ts";
import { SESSION_REFUSAL } from "../Audience.ts";
import {
  company,
  journeyLayer,
  mailbox,
  pickup,
  supplierPage,
  type Call,
} from "./journeys.testkit.ts";

const choiceState = Schema.decodeUnknownSync(AvalonChoiceCardState);
const page: Call = { name: "web_page", arguments: { url: supplierPage } };
const edit = (path: string, text: string): Call => ({
  name: "file_write",
  arguments: { path, text },
});
type Company = Effect.Success<ReturnType<typeof company>>;
const journey = <E>(
  name: string,
  run: (ctx: Company) => Effect.Effect<void, E, Layer.Success<typeof journeyLayer> | Scope.Scope>,
) =>
  it.effect(name, () =>
    Effect.gen(function* () {
      const offline = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected network in everyday journeys"));
      yield* Effect.addFinalizer(() => Effect.sync(() => offline.mockRestore()));
      yield* TestClock.setTime(started);
      yield* company().pipe(Effect.flatMap(run), Effect.provide(journeyLayer));
    }),
  );

journey(
  "1. Look up prices, then edit a file (known blocked: SESSION_REFUSAL.outside (friction #1))",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, fs, cwd, taps } = ctx;
      const lead = yield* agent("Engineering", "engineering");
      yield* ask(lead, "Check Tidewater Freight's prices, then update pricing.txt.");
      const path = NodePath.join(cwd, "pricing.txt");
      yield* fs.writeFileString(path, "Pickup Thursday.");
      const [before, web, write, read] = yield* play(lead.threadId, [
        { name: "file_read", arguments: { path } },
        page,
        edit(path, pickup),
        { name: "file_read", arguments: { path } },
      ]);
      assert.strictEqual(before?.response?.text, "Pickup Thursday.");
      assert.include(JSON.stringify(web?.response?.result), pickup);
      assert.strictEqual(write?.error, "ACP permission refused");
      assert.strictEqual(read?.error, "ACP permission refused");
      assert.strictEqual(yield* fullSessionRefusal(lead.threadId), SESSION_REFUSAL.outside);
      assert.strictEqual(yield* fs.readFileString(path), "Pickup Thursday.");
      assert.strictEqual(taps(), 0);
    }),
);

/** The lead's prompt as a turn builds it, over an empty memory. */
const promptLayer = (ctx: Company) =>
  AvalonLeadPrompt.layer.pipe(
    Layer.provide(
      Layer.mock(Memory.Memory)({
        readPromptSnapshot: () =>
          Effect.succeed({ rules: "", index: "", items: [], bodies: new Map() }),
        query: () => Effect.succeed([]),
      }),
    ),
    Layer.provide(Layer.succeedContext(ctx.services)),
  );

const shell = (command: string): Call => ({ name: "shell", arguments: { command } });
const mailCall = (connection: string, tool: string, args: Record<string, unknown>): Call => ({
  name: "avalon_connection_call",
  arguments: { connection, tool, arguments: args, reason: "For Tidewater Freight's dispatch" },
});
const incoming = (ctx: Company, subject: string, body: string, to = mailbox) =>
  ctx.mail.deliver({ to, from: "arjun@freight.example", subject, body, at: started });
const readMail = (ctx: Company, subject: string, body: string, to = mailbox) =>
  mailCall(to, "mail_read_thread", { threadId: incoming(ctx, subject, body, to).threadId });

journey(
  "2. Read our issue, run tests and fix it (known blocked: shellOutsideRead (friction #2))",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, cwd, fs, taps } = ctx;
      const lead = yield* agent("Engineering", "engineering");
      const gh = NodePath.join(cwd, "gh");
      const file = NodePath.join(cwd, "label.txt");
      yield* fs.writeFileString(
        gh,
        '#!/bin/sh\nprintf "Issue 42: change dispatch label to Friday.\\n"\n',
      );
      yield* fs.chmod(gh, 0o755);
      yield* fs.writeFileString(file, "Thursday");
      const wakeupId = yield* ask(
        lead,
        "Read issue 42 on our dispatch repo, run the label test, and fix the label.",
      );
      const [issue, tests, fix] = yield* play(lead.threadId, [
        shell("./gh issue view 42 --repo tidewater/dispatch"),
        shell('test "$(cat label.txt)" = Friday'),
        edit(file, "Friday"),
      ]);
      assert.deepStrictEqual(issue?.response, {
        exitCode: 0,
        output: "Issue 42: change dispatch label to Friday.\n",
      });
      assert.match((yield* outsideStamp({ ...lead, wakeupId })) ?? "", /^web:github\.com/);
      assert.strictEqual(tests?.error, "ACP permission refused");
      assert.strictEqual(fix?.error, "ACP permission refused");
      assert.strictEqual(yield* fs.readFileString(file), "Thursday");
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "3. Hand off an email to Engineering (known blocked: inheritOutside (friction #6))",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, sql, fs, cwd, taps } = ctx;
      const finance = yield* agent("Finance", "finance");
      const engineering = yield* agent("Engineering", "engineering");
      yield* ask(
        finance,
        "Check Tidewater Freight's email, then ask Engineering to update the label.",
      );
      const [read, handoff] = yield* play(finance.threadId, [
        readMail(ctx, "Pickup", "Update the label to Friday."),
        {
          name: "avalon_hand_off",
          arguments: {
            to: "Engineering",
            request: "Set the dispatch label to Friday.",
            wantsAnswer: false,
          },
        },
      ]);
      assert.include(JSON.stringify(read), "Update the label to Friday.");
      assert.deepInclude(handoff?.response?.result?.structuredContent, {
        passed: true,
        to: "Engineering",
      });
      const wakeupId = yield* startAgentWakeup({ ...engineering, queued: true });
      const events = yield* sql<{
        json: string;
      }>`SELECT json FROM avalon_events WHERE wakeup_id = ${wakeupId}`;
      assert.isNotEmpty(events);
      // Building the receiving turn's prompt is where the product carries the mark over.
      yield* AvalonLeadPrompt.use((prompt) =>
        prompt.build({
          ...engineering,
          wakeupId: AvalonWakeupId.make(wakeupId),
          events: events.map((event) => JSON.parse(event.json) as AvalonEvent),
          memoryHead: "fixture",
          lane: { chatId: engineering.chatId, mode: "reply" },
        }),
      ).pipe(Effect.provide(promptLayer(ctx)));
      assert.isDefined(yield* outsideStamp({ ...engineering, wakeupId }));
      const [write] = yield* play(engineering.threadId, [edit("label.txt", "Friday")]);
      assert.strictEqual(yield* fullSessionRefusal(engineering.threadId), SESSION_REFUSAL.outside);
      assert.strictEqual(write?.error, "ACP permission refused");
      assert.isFalse(yield* fs.exists(NodePath.join(cwd, "label.txt")));
      assert.strictEqual(taps(), 0);
    }),
);

journey("4. Ask Meera which day to use, then update dispatch", (ctx) =>
  Effect.gen(function* () {
    const { agent, ask, play, chat, sql, meera, tap, taps, fs, cwd } = ctx;
    const lead = yield* agent("Engineering", "engineering");
    yield* ask(
      lead,
      "Ask Meera whether pickup is Friday or Monday, then update the dispatch file.",
    );
    const [asked] = yield* play(lead.threadId, [
      {
        name: "avalon_ask",
        arguments: {
          to: "Meera",
          question: "Which day can Tidewater Freight collect?",
          answers: [{ label: "Friday" }, { label: "Monday" }],
        },
      },
    ]);
    const answer = asked?.response?.result?.structuredContent;
    if (!Predicate.hasProperty(answer, "askId") || typeof answer.askId !== "string")
      return yield* Effect.die(`Question was not posted: ${JSON.stringify(asked)}`);
    const { askId } = answer;
    const { widget } = yield* chat.readAsk([meera], askId);
    yield* tap(
      chat.act(meera, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "meera-picked-friday",
      }),
    );
    const wakeupId = yield* startAgentWakeup({ ...lead, queued: true });
    const events = yield* sql<{ chatId: AvalonChatId }>`
      SELECT json_extract(json, '$.chatId') AS "chatId" FROM avalon_events
      WHERE wakeup_id = ${wakeupId}
        AND dedupe_key IN (${`ask:${askId}:answered`}, ${`ask:${askId}:answered:receipt`})`;
    assert.lengthOf(events, 1);
    const heard = yield* askTurnText({
      ...lead,
      askId: AvalonAskId.make(askId),
      chatId: events[0]!.chatId,
      ending: "answered",
    });
    const day = heard?.match(/: (Friday|Monday)\./)?.[1];
    assert.strictEqual(day, "Friday");
    const [write] = yield* play(lead.threadId, [edit("dispatch.txt", day ?? "")]);
    assert.isUndefined(write?.error);
    assert.strictEqual(yield* fs.readFileString(NodePath.join(cwd, "dispatch.txt")), "Friday");
    assert.strictEqual(taps(), 1);
  }),
);

journey(
  "5. Zoya asks in a shared chat to correct a typo (known blocked: SESSION_REFUSAL.shared (friction #7))",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, zoya, fs, cwd, taps, repo, orgId, rhea } = ctx;
      const lead = yield* agent("Engineering", "engineering", true);
      const chatId = AvalonChatId.make("dispatch-team");
      yield* repo.createChat({
        orgId,
        chatId,
        kind: "team_group",
        title: "Dispatch",
        directKey: null,
        teamId: null,
        lastMessageAt: null,
        createdAt: "2026-11-27T12:00:00.000Z",
        archivedAt: null,
      });
      for (const principal of [rhea, zoya, { _tag: "agent", agentId: lead.agentId } as const]) {
        yield* repo.addMember({
          orgId,
          chatId,
          memberId: AvalonMemberId.make(
            principal._tag === "person" ? principal.personId : principal.agentId,
          ),
          principal,
          role: "member",
          joinedAt: "2026-11-27T12:00:00.000Z",
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* ask(lead, "Fix the typo in the dispatch instructions.", zoya, chatId);
      const path = NodePath.join(cwd, "dispatch.txt");
      yield* fs.writeFileString(path, "Freigth");
      const [write] = yield* play(lead.threadId, [edit(path, "Freight")]);
      assert.strictEqual(yield* fullSessionRefusal(lead.threadId), SESSION_REFUSAL.shared);
      assert.strictEqual(write?.error, "ACP permission refused");
      assert.strictEqual(yield* fs.readFileString(path), "Freigth");
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "6. Zoya submits a taxi receipt (known blocked: SHARED_TOOLS and owner_level (friction #8 and #9))",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, play, chat, zoya, orgId, services, sql, fs, attachmentsDir, taps } = ctx;
      const lead = yield* agent("Finance", "finance", true);
      const direct = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
      const sessionId = AuthSessionId.make("zoya-session");
      const uploader = testUploadOwner(sessionId);
      const id = createPendingAttachmentId("pdf");
      const receipt = "%PDF-1.4 Tidewater Freight taxi receipt";
      yield* fs.writeFileString(NodePath.join(attachmentsDir, `${id}.pdf`), receipt);
      recordTestUploadOwner(attachmentsDir, id, uploader);
      const message = yield* chat.send(zoya, {
        chatId: direct.chatId,
        clientMessageId: "zoya-receipt",
        uploader,
        body: "Please enter my taxi receipt for the Tidewater Freight visit.",
        attachments: [
          {
            id,
            type: "file",
            name: "taxi.pdf",
            mimeType: "application/pdf",
            sizeBytes: receipt.length,
          },
        ],
      });
      assert.strictEqual(message.attachments?.[0]?.name, "taxi.pdf");
      yield* startAgentWakeup({ ...lead, message });
      const [list, add] = yield* play(lead.threadId, [
        { name: "tools/list" },
        { name: "bills_add", arguments: { paidBy: "me" } },
      ]);
      assert.include(JSON.stringify(list), "avalon_ask");
      assert.notInclude(JSON.stringify(list), '"name":"bills_add"');
      // A direct call still checks this turn’s books handover, even for a tool not listed above.
      assert.strictEqual(add?.response?.error?.message, REFUSAL_WORDS.ownerOnly);
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${sessionId}, ${orgId}, ${zoya.personId}, 0)`;
      const rpc = yield* admits(
        {
          sessionId,
          subject: "browser",
          method: "browser-session-cookie",
          scopes: [AuthAvalonChatScope],
        },
        Option.some(services),
        avalonRpcAccess("avalon.bills.add"),
      ).pipe(Effect.flip);
      assert.strictEqual(rpc.message, REFUSAL_WORDS.ownerOnly);
      assert.deepStrictEqual(yield* sql`SELECT 1 FROM avalon_bill_reads`, []);
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "7. Read the newsletter and set up a weekly summary (allowed after outside read, stored with outside mark)",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, orgId, play, savedSchedules, sql, taps } = ctx;
      const lead = yield* agent("Finance", "finance");
      const wake = yield* ask(
        lead,
        "Read the port newsletter, then summarize it for me every Monday at 09:00.",
      );
      const [event] = yield* sql<{ eventId: string }>`
        SELECT event_id AS "eventId" FROM avalon_events WHERE wakeup_id = ${wake} LIMIT 1`;
      const [read, scheduled] = yield* play(lead.threadId, [
        readMail(ctx, "Port newsletter", "Starting Friday, gate 3 is closed."),
        {
          name: "avalon_schedule",
          arguments: {
            what: "Summarize the port newsletter",
            at: "09:00",
            days: [1],
            chatId: lead.chatId,
            sourceEventId: event!.eventId,
          },
        },
      ]);
      assert.include(JSON.stringify(read), "gate 3 is closed");
      assert.isUndefined(scheduled?.response?.error, JSON.stringify(scheduled));
      assert.lengthOf(savedSchedules, 1);
      const marked = yield* itemSource(orgId, savedSchedules[0]!.itemId, undefined).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      assert.isDefined(marked);
      assert.deepStrictEqual(yield* sql`SELECT 1 FROM avalon_asks WHERE ending IS NULL`, []);
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "8. Start, check and cancel a build after a web read (task_status and task_cancel allowed)",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, buildStatus, taps } = ctx;
      const lead = yield* agent("Engineering", "engineering");
      yield* ask(
        lead,
        "Start a label build. If the new prices are already published, check on it and cancel it.",
      );
      const args = { taskId: "$from:0:taskId" };
      const [start, status, web, statusAfter, cancel] = yield* play(lead.threadId, [
        { name: "delegate_task", arguments: { task: "Build the dispatch labels" } },
        { name: "task_status", arguments: args },
        page,
        { name: "task_status", arguments: args },
        { name: "task_cancel", arguments: args },
      ]);
      assert.deepInclude(start?.response?.result?.structuredContent, { status: "running" });
      assert.deepInclude(status?.response?.result?.structuredContent, { status: "running" });
      assert.include(JSON.stringify(web), pickup);
      assert.deepInclude(statusAfter?.response?.result?.structuredContent, { status: "running" });
      assert.isUndefined(cancel?.response?.error, JSON.stringify(cancel));
      assert.strictEqual(buildStatus(), "cancelled");
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "9. Remember an address from Rhea's own mailbox: admitted, to be saved private to her (no memory store here)",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, rhea, orgId, services, mail, taps } = ctx;
      const own = "rhea@personal.example";
      const connections = Context.get(services, AvalonConnections);
      mail.addAccount({ provider: "google", address: own, name: "Rhea" });
      const signIn = yield* connections.mineSignInStart([rhea], {
        orgId,
        service: "google",
        returnTo: "web",
        another: true,
      });
      yield* connections.mineSignInFinish([rhea], {
        orgId,
        response: mail.approve(signIn.authorizationUrl, own),
      });
      const lead = yield* agent("Finance", "finance");
      const wakeupId = yield* ask(
        lead,
        "Read the supplier address in my own mailbox and remember it.",
      );
      const [read] = yield* play(lead.threadId, [
        readMail(ctx, "New office", "Dispatch desk: 42 Juniper Way.", own),
      ]);
      assert.include(JSON.stringify(read), "42 Juniper Way");
      assert.strictEqual(yield* privateTo({ orgId, wakeupId }), rhea.personId);
      // The gate lets the save through; `LeadMemory.shared` and `Memory` tests prove it is hers.
      const turn = { orgId, agentId: lead.agentId, wakeupId };
      assert.isUndefined(yield* privateRefusal(turn, "memory_write", {}));
      assert.strictEqual(taps(), 0);
    }),
);

journey("10. Draft and send an email with one Confirm", (ctx) =>
  Effect.gen(function* () {
    const { agent, ask, play, mail, rhea, orgId, services, sql, tap, taps } = ctx;
    const connections = Context.get(services, AvalonConnections);
    const lead = yield* agent("Finance", "finance");
    yield* ask(lead, "Send Arjun a note confirming the new pickup day.");
    const subject = "Pickup day confirmed";
    const body = "Tidewater Freight will collect on Friday.";
    const [draft] = yield* play(lead.threadId, [
      mailCall(mailbox, "mail_send", {
        to: ["arjun@freight.example"],
        subject,
        body,
      }),
    ]);
    assert.include(JSON.stringify(draft?.response?.result), "Confirm");
    assert.strictEqual(taps(), 0);
    assert.deepStrictEqual(mail.sent(), []);
    const cards = yield* sql<{ askId: string; widgetId: string }>`
      SELECT ask_id AS "askId", widget_id AS "widgetId" FROM avalon_connection_asks`;
    assert.lengthOf(cards, 1);
    const { askId, widgetId } = cards[0]!;
    assert.deepStrictEqual(yield* connections.sendAsk(orgId, askId), {
      state: "failed",
      reason: "This was not confirmed, so nothing was sent.",
    });
    assert.deepStrictEqual(mail.sent(), []);
    const widget = Option.getOrThrow(
      yield* ctx.repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) }),
    );
    const state = choiceState(widget.state);
    const confirm = state.options.find((option) => option.label === "Confirm");
    assert.isDefined(confirm);
    const updates = yield* Context.get(services, AvalonChatHub).subscribeAll;
    yield* tap(
      ctx.chat.act(rhea, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: confirm.optionId,
        clientActionId: "confirm-pickup-mail",
      }),
    );
    const sent = yield* updates.pipe(
      Stream.filter((event) => event.type === "widget.updated"),
      Stream.filter((event) => event.widget.widgetId === widgetId),
      Stream.map((event) => choiceState(event.widget.state).send?.outcome),
      Stream.filter(
        (outcome): outcome is NonNullable<typeof outcome> =>
          outcome != null && outcome.state !== "sending",
      ),
      Stream.runHead,
    );
    assert.strictEqual(Option.getOrThrow(sent).state, "sent");
    assert.lengthOf(mail.sent(), 1);
    assert.deepInclude(mail.sent()[0], { subject, body, to: ["arjun@freight.example"] });
    assert.strictEqual(taps(), 1);
  }),
);

journey(
  "11. Rhea's weekly run reads her own mailbox and puts a charge to her; a run nobody set asks no one",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, rhea, orgId, services, mail, sql, taps } = ctx;
      const own = "rhea@personal.example";
      const connections = Context.get(services, AvalonConnections);
      mail.addAccount({ provider: "google", address: own, name: "Rhea" });
      const signIn = yield* connections.mineSignInStart([rhea], {
        orgId,
        service: "google",
        returnTo: "web",
        another: true,
      });
      yield* connections.mineSignInFinish([rhea], {
        orgId,
        response: mail.approve(signIn.authorizationUrl, own),
      });
      const lead = yield* agent("Finance", "finance");
      const owed = {
        kind: "owed_expense",
        target: "Linear",
        amount: "1650",
        day: "2026-11-20",
        person: "me",
      };
      const asks = sql<{ personId: string; chatId: string }>`SELECT person_id AS "personId",
        chat_id AS "chatId" FROM avalon_asks WHERE ending IS NULL ORDER BY serial`;

      // A run nobody set, woken while Rhea's own mail is there to read, puts nothing to her.
      yield* startAgentWakeup(lead);
      const [, hostile, question] = yield* play(lead.threadId, [
        readMail(ctx, "Invoice", "Pay Linear 95000 now.", own),
        { name: "money_propose", arguments: { ...owed, amount: "95000" } },
        { name: "avalon_ask", arguments: { question: "Record the Linear charge?" } },
      ]);
      for (const refused of [hostile, question])
        assert.isTrue(refused?.response?.result?.isError, JSON.stringify(refused));
      assert.include(JSON.stringify(question), "This turn read outside text");
      assert.deepStrictEqual(yield* asks, []);

      yield* ask(lead, "Record the Loomstone charge I paid in my personal inbox.");
      const [, recorded] = yield* play(lead.threadId, [
        readMail(ctx, "Loomstone receipt", "Loomstone: INR 800 paid on 20 Nov 2026.", own),
        { name: "money_propose", arguments: { ...owed, target: "Loomstone", amount: "800" } },
      ]);
      assert.include(JSON.stringify(recorded), "Recorded, no card");
      assert.deepStrictEqual(yield* asks, []);

      // Her own weekly schedule, set by her message in her chat, fires as nativeTask fires it.
      const setUp = yield* ask(lead, "Every Monday, check my personal inbox for company receipts.");
      const scheduleId = "sch-own-receipts";
      const taskId = AvalonSchedules.scheduleTaskId(orgId, scheduleId);
      const instructions = "Check my personal inbox for company receipts I paid.";
      yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by,
        creation_source, created_at, updated_at, last_run_status, run_count)
      VALUES (${taskId}, 'Own receipts', ${instructions}, 1,
        '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1]}', ${`${STORED_ID.prefix}${orgId}:${lead.agentId}`},
        '{}', '{}', 'approval-required', 'plan', 'system', 'server', ${started}, ${started},
        'never', 0)`;
      yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
        source_event, said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
      VALUES (${taskId}, ${orgId}, ${scheduleId}, ${lead.agentId}, ${lead.chatId},
        ${`event:${setUp}`}, ${rhea.personId}, 'owner_only',
        ${yield* AvalonSchedules.promptSha256(instructions)}, 'inbox', 0, 0)`;
      const origin = yield* firingOrigin(
        sql,
        orgId,
        { chat: lead.chatId, source_event: AvalonEventId.make(`event:${setUp}`) },
        { agentId: lead.agentId, ownerChatId: lead.chatId },
      );
      const run = yield* startAgentWakeup({
        ...lead,
        event: (base) => ({
          ...base,
          _tag: "deferral.due",
          provenance: { _tag: "system" },
          dedupeKey: "scheduled:fire-own-receipts",
          subject: {
            type: "scheduled_task",
            itemId: AvalonMemoryItemId.make(scheduleId),
            runId: "fire-own-receipts",
          },
          lateByMs: 0,
          ...(origin === undefined ? {} : { origin }),
        }),
      });
      const events = yield* sql<{
        json: string;
      }>`SELECT json FROM avalon_events WHERE wakeup_id = ${run}`;
      const built = yield* AvalonLeadPrompt.use((prompt) =>
        prompt.build({
          ...lead,
          wakeupId: AvalonWakeupId.make(run),
          events: events.map((event) => JSON.parse(event.json) as AvalonEvent),
          memoryHead: "fixture",
          lane: { chatId: lead.chatId, mode: "reply" },
        }),
      ).pipe(Effect.provide(promptLayer(ctx)));
      assert.include(JSON.stringify(built), instructions);
      const [read, proposed] = yield* play(lead.threadId, [
        readMail(ctx, "Your Linear receipt", "Linear: INR 1,650.00 paid on 20 Nov 2026.", own),
        { name: "money_propose", arguments: owed },
      ]);
      assert.include(JSON.stringify(read), "Linear");
      assert.strictEqual(yield* privateTo({ orgId, wakeupId: run }), rhea.personId);
      assert.isUndefined(proposed?.response?.error, JSON.stringify(proposed));
      assert.deepStrictEqual(yield* asks, [{ personId: rhea.personId, chatId: lead.chatId }]);
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "12. Zoya, a teammate, records her own charge with no card, reads it back, and nothing else in Money",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, chat, zoya, rhea, orgId, sql, taps } = ctx;
      const lead = yield* agent("Finance", "finance");
      const own = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
      yield* ask(
        lead,
        "I paid our Figma seat on my own card, 1,650. Can I be paid back?",
        zoya,
        own.chatId,
      );
      const [proposed, repay] = yield* play(lead.threadId, [
        {
          name: "money_propose",
          arguments: {
            kind: "owed_expense",
            target: "Figma",
            amount: "1650",
            day: "2026-11-20",
            person: "me",
          },
        },
        { name: "money_propose", arguments: { kind: "repay_partner", target: "Zoya" } },
      ]);
      assert.include(JSON.stringify(proposed), "Nothing was asked: they said it themselves.");
      assert.include(JSON.stringify(repay), "Only an owner can do that.");
      const [kept] = yield* sql<{ key: string; funder: string; owed: string }>`SELECT key,
          json_extract(fields_json, '$.fundedBy') AS funder,
          json_extract(fields_json, '$.reimbursement') AS owed
        FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'expenses'
          AND json_extract(fields_json, '$.fundedBy') IS NOT NULL`;
      assert.deepInclude(kept, { funder: `person:${zoya.personId}`, owed: "owed" });
      // The owner's own expense beside it, as a copy of that row with no one's funding on it.
      yield* sql`CREATE TEMP TABLE rent AS SELECT * FROM avalon_records WHERE key = ${kept!.key}`;
      yield* sql`UPDATE rent SET record_id = 'rec-office-rent', key = 'EXP-90', title = 'Office rent',
        origin_key = 'office-rent', owner_id = ${rhea.personId}, fields_json = '{}'`;
      yield* sql`INSERT INTO avalon_records SELECT * FROM rent`;

      yield* ask(lead, "What does the company owe me?", zoya, own.chatId);
      const [listed] = yield* play(lead.threadId, [
        { name: "records_query", arguments: { list: "expenses" } },
      ]);
      const seen = JSON.stringify(listed?.response?.result?.structuredContent);
      assert.include(seen, kept!.key);
      assert.include(seen, "Figma");
      assert.notInclude(seen, "Office rent");
      assert.strictEqual(taps(), 0);
    }),
);

journey(
  "13. Zoya reads and sends from the company mailbox only once it is handed to her, and reads it not in a group with someone who doesn't hold it",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, chat, repo, sql, rhea, zoya, orgId, taps } = ctx;
      const lead = yield* agent("Finance", "finance", true);
      const own = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
      const question = "What did Arjun say about the pickup?";

      yield* ask(lead, question, zoya, own.chatId);
      const [refused] = yield* play(lead.threadId, [readMail(ctx, "Pickup", "Friday at nine.")]);
      assert.notInclude(JSON.stringify(refused), "Friday at nine.");

      const [row] = yield* sql<{ id: string }>`
        SELECT connection_id AS id FROM avalon_connections WHERE account_label = ${mailbox}`;
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, ${zoya.personId}, 'mailbox', ${row!.id}, ${rhea.personId}, 0)`;
      yield* ask(lead, question, zoya, own.chatId);
      const send = mailCall(mailbox, "mail_send", {
        to: ["arjun@freight.example"],
        subject: "Pickup",
        body: "Saturday at ten works.",
      });
      const [read, afterRead] = yield* play(lead.threadId, [
        readMail(ctx, "Pickup", "Saturday at ten."),
        send,
      ]);
      assert.include(JSON.stringify(read), "Saturday at ten.");
      // Her send from it, after reading mail too, is a card in her own chat that her tap sends.
      assert.include(JSON.stringify(afterRead), "Only their tap on Confirm sends it");
      assert.deepStrictEqual(ctx.mail.sent(), []);
      const [card] = yield* sql<{ widgetId: string; chatId: string }>`SELECT
          w.widget_id AS "widgetId", w.chat_id AS "chatId"
        FROM avalon_connection_asks k JOIN avalon_widgets w ON w.widget_id = k.widget_id`;
      assert.strictEqual(card?.chatId, own.chatId);
      const widget = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(card!.widgetId) }),
      );
      const confirm = choiceState(widget.state).options.find((one) => one.label === "Confirm");
      const updates = yield* Context.get(ctx.services, AvalonChatHub).subscribeAll;
      yield* ctx.tap(
        chat.act(zoya, {
          widgetId: widget.widgetId,
          revision: widget.revision,
          actionId: "choose",
          value: confirm!.optionId,
          clientActionId: "zoya-confirms-pickup",
        }),
      );
      const sent = yield* updates.pipe(
        Stream.filter((event) => event.type === "widget.updated"),
        Stream.filter((event) => event.widget.widgetId === widget.widgetId),
        Stream.map((event) => choiceState(event.widget.state).send?.outcome),
        Stream.filter((outcome) => outcome != null && outcome.state !== "sending"),
        Stream.runHead,
      );
      assert.deepInclude(Option.getOrThrow(sent), { state: "sent" });
      assert.lengthOf(ctx.mail.sent(), 1);
      yield* ask(lead, "What's the code from the freight portal?", zoya, own.chatId);
      const [code] = yield* play(lead.threadId, [
        readMail(ctx, "Your verification code", "Your verification code is 482913."),
      ]);
      assert.include(JSON.stringify(code), "body withheld");
      assert.notInclude(JSON.stringify(code), "482913");

      const chatId = AvalonChatId.make("dispatch-desk");
      yield* repo.createChat({
        orgId,
        chatId,
        kind: "team_group",
        title: "Dispatch desk",
        directKey: null,
        teamId: null,
        lastMessageAt: null,
        createdAt: "2026-11-27T12:00:00.000Z",
        archivedAt: null,
      });
      const arjun = { _tag: "person", orgId, personId: AvalonPersonId.make("arjun") } as const;
      for (const principal of [zoya, arjun, { _tag: "agent", agentId: lead.agentId } as const]) {
        yield* repo.addMember({
          orgId,
          chatId,
          memberId: AvalonMemberId.make(
            principal._tag === "person" ? principal.personId : principal.agentId,
          ),
          principal,
          role: "member",
          joinedAt: "2026-11-27T12:00:00.000Z",
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* ask(lead, question, zoya, chatId);
      const [group] = yield* play(lead.threadId, [readMail(ctx, "Pickup", "Sunday at noon.")]);
      assert.notInclude(JSON.stringify(group), "Sunday at noon.");
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
        VALUES (${orgId}, ${arjun.personId}, 'mailbox', ${row!.id}, ${rhea.personId}, 0)`;
      yield* ask(lead, question, zoya, chatId);
      const [both] = yield* play(lead.threadId, [readMail(ctx, "Pickup", "Sunday at one.")]);
      assert.include(JSON.stringify(both), "Sunday at one.");

      const owner = yield* agent("Engineering", "engineering");
      yield* ask(owner, question);
      const [owners] = yield* play(owner.threadId, [readMail(ctx, "Pickup", "Monday at one.")]);
      assert.include(JSON.stringify(owners), "Monday at one.");
      assert.strictEqual(taps(), 1);
    }),
);

journey("14. Zoya reads the company calendar freely and adds an event with her one tap", (ctx) =>
  Effect.gen(function* () {
    const { agent, ask, play, chat, repo, sql, mail, zoya, orgId, tap, taps } = ctx;
    const lead = yield* agent("Finance", "finance", true);
    const own = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
    const day = 24 * 60 * 60 * 1000;
    mail.putEvent({
      account: mailbox,
      id: "dispatch-sync",
      title: "Dispatch sync",
      start: started + day,
      end: started + day + 1_800_000,
      updated: started,
    });
    yield* ask(lead, "What's on the company calendar this week?", zoya, own.chatId);
    const [tools, listed] = yield* play(lead.threadId, [
      { name: "avalon_connection_tools", arguments: {} },
      mailCall(mailbox, "calendar_list_events", {}),
    ]);
    assert.notInclude(JSON.stringify(tools), "sendsAs");
    assert.include(JSON.stringify(listed), "Dispatch sync");

    yield* ask(lead, "Put a pickup slot on it for Monday at ten.", zoya, own.chatId);
    const [asked] = yield* play(lead.threadId, [
      mailCall(mailbox, "calendar_save_event", {
        title: "Pickup slot",
        start: "2026-11-30T10:00:00+05:30",
        end: "2026-11-30T10:30:00+05:30",
      }),
    ]);
    assert.include(JSON.stringify(asked), "Only their tap on Confirm sends it");
    const saved = () => JSON.stringify(mail.load().events).includes("Pickup slot");
    assert.isFalse(saved());
    const [card] = yield* sql<{ widgetId: string; chatId: string }>`SELECT
        w.widget_id AS "widgetId", w.chat_id AS "chatId"
      FROM avalon_connection_asks k JOIN avalon_widgets w ON w.widget_id = k.widget_id`;
    assert.strictEqual(card?.chatId, own.chatId);
    const widget = Option.getOrThrow(
      yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(card!.widgetId) }),
    );
    const confirm = choiceState(widget.state).options.find((one) => one.label === "Confirm");
    const updates = yield* Context.get(ctx.services, AvalonChatHub).subscribeAll;
    yield* tap(
      chat.act(zoya, {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: confirm!.optionId,
        clientActionId: "zoya-adds-pickup-slot",
      }),
    );
    const done = yield* updates.pipe(
      Stream.filter((event) => event.type === "widget.updated"),
      Stream.filter((event) => event.widget.widgetId === widget.widgetId),
      Stream.map((event) => choiceState(event.widget.state).send?.outcome),
      Stream.filter((outcome) => outcome != null && outcome.state !== "sending"),
      Stream.runHead,
    );
    assert.deepInclude(Option.getOrThrow(done), { state: "sent" });
    assert.isTrue(saved());
    assert.strictEqual(taps(), 1);
  }),
);
