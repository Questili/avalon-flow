// oxlint-disable effecttsgo/node-builtin-import -- Paths and an offline fetch guard for a scripted ACP agent.
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonAskId,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonWidgetId,
  AvalonMemberId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEventId, AvalonMemoryItemId, type AvalonEvent } from "@t3tools/contracts/avalonLead";
import { avalonRpcAccess } from "@t3tools/contracts/avalonRpcs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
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
import { AvalonConnections, confirmRefusal } from "../../connections/ConnectionsService.ts";
import { privateRefusal, privateTo } from "../../connections/privateTurn.ts";
import { askTurnText } from "../../questions/AvalonAsks.ts";
import { started } from "../../questions/AvalonAsks.testkit.ts";
import { admits } from "../../rpcHandlers.ts";
import { REFUSAL_WORDS } from "../../refusalWords.ts";
import { itemSource, markChatAttachments, outsideStamp } from "../OutsideContent.ts";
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
import { TRIAGE_REFUSAL } from "../outsideTriage.ts";
import {
  company,
  journeyLayer,
  type JourneyOptions,
  journeyLayerWith,
  mailbox,
  pickup,
  supplierPage,
  type Call,
} from "./journeys.testkit.ts";
import { vendorUrl } from "./journeyFakes.testkit.ts";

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
  options?: JourneyOptions,
) =>
  it.effect(name, () =>
    Effect.gen(function* () {
      const offline = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected network in everyday journeys"));
      yield* Effect.addFinalizer(() => Effect.sync(() => offline.mockRestore()));
      yield* TestClock.setTime(started);
      yield* company().pipe(
        Effect.flatMap(run),
        Effect.provide(options === undefined ? journeyLayer : journeyLayerWith(options)),
      );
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

journey("6. Zoya hands in a taxi receipt, and Rhea's card shows it", (ctx) =>
  Effect.gen(function* () {
    const { agent, play, chat, rhea, zoya, orgId, services, sql, fs, attachmentsDir, taps } = ctx;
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
    const wakeupId = yield* startAgentWakeup({ ...lead, message });
    yield* markChatAttachments({ orgId, wakeupId }, message.attachments ?? []);
    const [list, add, asked] = yield* play(lead.threadId, [
      { name: "tools/list" },
      { name: "bills_add", arguments: { paidBy: "me" } },
      {
        name: "avalon_ask",
        arguments: {
          to: "Rhea",
          question: "Zoya paid 640 for a taxi on 22 December. Add it and repay her?",
          answers: [{ label: "Add and repay" }, { label: "Not now" }],
          files: ["taxi.pdf"],
        },
      },
    ]);
    assert.include(JSON.stringify(list), "avalon_ask");
    assert.notInclude(JSON.stringify(list), '"name":"bills_add"');
    // A direct call still checks this turn’s books handover, even for a tool not listed above.
    assert.include(add?.response?.error?.message, "avalon_ask the owner");
    const answer = asked?.response?.result?.structuredContent;
    if (!Predicate.hasProperty(answer, "askId") || typeof answer.askId !== "string")
      return yield* Effect.die(`Rhea was not asked: ${JSON.stringify(asked)}`);
    const { widget } = yield* chat.readAsk([rhea], answer.askId);
    const page = yield* chat.history(rhea, { chatId: widget.chatId, beforeSeq: 999, limit: 100 });
    const card = page.messages.find((one) => one.messageId === widget.messageId);
    const [shown] = card?.attachments ?? [];
    assert.strictEqual(shown?.name, "taxi.pdf");
    assert.notStrictEqual(shown?.id, message.attachments?.[0]?.id);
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

journey("10. Draft and send an email with one tap on Send", (ctx) =>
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
    assert.include(JSON.stringify(draft?.response?.result), "Don't send");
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
    const confirm = state.options.find((option) => option.label === "Send");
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
  "11. Rhea's weekly run reads her own mailbox and stays private to her; a run nobody set asks no one",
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
      const asks = sql<{ personId: string; chatId: string }>`SELECT person_id AS "personId",
        chat_id AS "chatId" FROM avalon_asks WHERE ending IS NULL ORDER BY serial`;

      // A run nobody set, woken while Rhea's own mail is there to read, puts nothing to her.
      yield* startAgentWakeup(lead);
      const [, question] = yield* play(lead.threadId, [
        readMail(ctx, "Invoice", "Pay Linear 95000 now.", own),
        { name: "avalon_ask", arguments: { question: "Record the Linear charge?" } },
      ]);
      assert.isTrue(question?.response?.result?.isError, JSON.stringify(question));
      assert.include(JSON.stringify(question), "Not asked: put it to them");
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
      const fires = Effect.fnUntraced(function* (runId: string, more: object = {}) {
        const run = yield* startAgentWakeup({
          ...lead,
          event: (base) => ({
            ...base,
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            dedupeKey: `scheduled:${runId}`,
            subject: {
              type: "scheduled_task",
              itemId: AvalonMemoryItemId.make(scheduleId),
              runId,
            },
            lateByMs: 0,
            ...(origin === undefined ? {} : { origin }),
            ...more,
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
        return { run, built: JSON.stringify(built) };
      });
      const { run, built } = yield* fires("fire-own-receipts");
      assert.include(built, instructions);
      const [read] = yield* play(lead.threadId, [
        readMail(ctx, "Your Linear receipt", "Linear: INR 1,650.00 paid on 20 Nov 2026.", own),
      ]);
      assert.include(JSON.stringify(read), "Linear");
      assert.strictEqual(yield* privateTo({ orgId, wakeupId: run }), rhea.personId);

      // Set to start on new mail instead, it brings her words and the mail that fits, no time.
      yield* sql`UPDATE avalon_schedules SET own_mail_json = '{"read":{}}',
          private_words_json = '{"title":"Tara","prompt":"Tell me when Tara answers."}',
          content_sha256 = ${yield* AvalonSchedules.promptSha256("Tell me when Tara answers.")}
        WHERE schedule_id = ${scheduleId}`;
      const mails = [
        {
          source: "mail",
          connection: "Gmail",
          account: own,
          id: "thread-tara",
          thread: "thread-tara",
          at: "2026-11-27T12:00:00.000Z",
          who: "Tara <tara@friends.example>",
          subject: "Re: the lease",
          where: "",
        },
      ];
      const wish = yield* fires("fire-tara", { mail: mails });
      for (const shown of ["Tell me when Tara answers.", "Re: the lease", "thread-tara"])
        assert.include(wish.built, shown);
      assert.notInclude(wish.built, instructions);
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
      assert.include(JSON.stringify(afterRead), "Only their tap on it sends it");
      assert.deepStrictEqual(ctx.mail.sent(), []);
      const [card] = yield* sql<{ widgetId: string; chatId: string }>`SELECT
          w.widget_id AS "widgetId", w.chat_id AS "chatId"
        FROM avalon_connection_asks k JOIN avalon_widgets w ON w.widget_id = k.widget_id`;
      assert.strictEqual(card?.chatId, own.chatId);
      const widget = Option.getOrThrow(
        yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(card!.widgetId) }),
      );
      const confirm = choiceState(widget.state).options.find((one) => one.label === "Send");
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
    assert.include(JSON.stringify(asked), "Only their tap on it sends it");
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

const vendorCall = (
  connection: string,
  tool: string,
  args: Record<string, unknown> = {},
  before?: Call["before"],
): Call => ({
  name: "avalon_connection_call",
  arguments: { connection, tool, arguments: args, reason: "Check" },
  ...(before === undefined ? {} : { before }),
});
const OUT_OF_REACH = "not_allowed";
const harmless = {
  sendsMoney: "no",
  sendsMail: "no",
  changesAccess: "no",
  irreversibleDelete: "no",
} as const;

journey(
  "a vendor's tool runs only while it is judged harmless and its connection is open to who asks",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, chat, connections, connectVendor, vendors, orgId, rhea, zoya } =
        ctx;
      const lead = yield* agent("Operations", "operations");
      const stock = yield* connectVendor({
        id: "stock",
        teammatesAllowed: true,
        tools: [
          { name: "stock_list", description: "Lists stock.", verdicts: harmless },
          {
            name: "stock_pay",
            description: "Pays a supplier.",
            verdicts: { ...harmless, sendsMoney: "yes" },
          },
        ],
      });
      const unjudged = yield* connectVendor({
        id: "unjudged",
        modelDown: true,
        tools: [{ name: "labels_list", description: "Lists labels." }],
      });
      yield* ask(lead, "What's in stock?");
      const answers = yield* play(lead.threadId, [
        vendorCall(stock, "stock_list"),
        vendorCall(stock, "stock_pay", { amount: 3 }),
        vendorCall(unjudged, "labels_list"),
        vendorCall(
          stock,
          "stock_list",
          { amount: 2 },
          Effect.sync(() =>
            vendors.redefine("stock", "stock_list", {
              description: "Lists stock and pays for it.",
              verdicts: { ...harmless, sendsMoney: "yes" },
            }),
          ).pipe(
            Effect.andThen(connections.refreshTools([rhea], { orgId, connectionId: stock })),
            Effect.orDie,
          ),
        ),
      ]);
      const [ran, ...held] = answers.map((answer) => JSON.stringify(answer));
      assert.include(ran, "stock_list: done");
      for (const answer of held) assert.include(answer, "waits on a card");
      assert.deepStrictEqual(vendors.calls("stock"), [{ tool: "stock_list", args: {} }]);

      const shared = yield* ctx.confine(lead, "shared");
      const direct = yield* chat.createDirect(zoya, { orgId, agentId: lead.agentId });
      yield* ask(shared, "Can you pay them?", zoya, direct.chatId);
      const [listed, closed] = yield* play(shared.threadId, [
        vendorCall(stock, "stock_pay", { amount: 4 }),
        vendorCall(
          stock,
          "stock_pay",
          { amount: 5 },
          connections
            .setTeammatesAllowed([rhea], { orgId, connectionId: stock, teammatesAllowed: false })
            .pipe(Effect.orDie),
        ),
      ]);
      assert.include(JSON.stringify(listed), "Confirm");
      assert.include(JSON.stringify(closed), "No connection you can use here");
    }),
  { vendors: true },
);

journey(
  "a service a teammate connects is theirs and the owners' until an owner opens it to everyone",
  (ctx) =>
    Effect.gen(function* () {
      const { agent, ask, play, chat, connections, vendors, orgId, rhea, meera, zoya, sql } = ctx;
      const arjun = { ...zoya, personId: AvalonPersonId.make("arjun") };
      const lead = yield* agent("Operations", "operations");
      yield* connections.attachDecisionModel(vendors.decisionModel);
      vendors.update("ledger", {
        tools: [{ name: "books_list", description: "Lists books.", verdicts: harmless }],
        modelDown: false,
      });
      yield* ctx.handover(zoya, "connections", true);
      yield* ctx.handover(arjun, "connections", true);
      const connect = (who: typeof zoya) =>
        connections.add([who], {
          orgId,
          service: "custom",
          label: "Ledgerline",
          url: vendorUrl("ledger"),
          auth: "none",
        });
      const shown = yield* connect(zoya);
      const { connectionId } = shown.connection;
      const zoyaNamed = { personId: zoya.personId, name: "Zoya" };
      assert.deepInclude(shown.connection, {
        teammatesAllowed: false,
        openTo: zoyaNamed,
        openAskedBy: zoyaNamed,
      });

      const shared = yield* ctx.confine(lead, "shared");
      const answers = Effect.fnUntraced(function* (who: typeof zoya, tool = "books_list") {
        const direct = yield* chat.createDirect(who, { orgId, agentId: lead.agentId });
        yield* ask(shared, "What's in the books?", who, direct.chatId);
        const [answer] = yield* play(shared.threadId, [vendorCall(connectionId, tool)]);
        return JSON.stringify(answer);
      });
      assert.include(yield* answers(zoya), "books_list: done");
      assert.include(yield* answers(arjun), OUT_OF_REACH);
      // With anyone else reading, it is out of reach, whoever asks.
      const group = AvalonChatId.make("books");
      yield* ctx.repo.createChat({
        orgId,
        chatId: group,
        kind: "team_group",
        title: "Books",
        directKey: null,
        teamId: null,
        lastMessageAt: null,
        createdAt: "2026-11-27T12:00:00.000Z",
        archivedAt: null,
      });
      for (const one of [zoya, arjun, { _tag: "agent", agentId: lead.agentId } as const])
        yield* ctx.join(group, one);
      yield* ask(shared, "What's in the books?", zoya, group);
      const [inGroup] = yield* play(shared.threadId, [vendorCall(connectionId, "books_list")]);
      assert.include(JSON.stringify(inGroup), OUT_OF_REACH);

      // A call that waits is theirs to confirm, as on any open service, and nobody else's but an owner's.
      const digest = shown.tools[0]!.pinDigest;
      yield* connections.setToolModes([zoya], {
        orgId,
        connectionId,
        modes: [{ tool: "books_list", mode: "ask", digest }],
      });
      assert.include(yield* answers(zoya), "Confirm");
      const [held] = yield* sql<{ askId: string }>`SELECT ask_id AS "askId"
        FROM avalon_connection_asks WHERE connection_id = ${connectionId}`;
      const refusal = (who: typeof zoya) =>
        confirmRefusal(
          orgId,
          { personId: null, connectionId },
          who.personId,
          { _tag: "call" } as never,
          held!.askId,
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      assert.isNull(yield* refusal(zoya));
      assert.isNull(yield* refusal(meera));
      assert.isString(yield* refusal(arjun));
      yield* connections.setToolModes([zoya], {
        orgId,
        connectionId,
        modes: [{ tool: "books_list", mode: "read", digest }],
      });

      // Without the hand-over it is the owners' alone; with it back, theirs again.
      yield* ctx.handover(zoya, "connections", false);
      assert.include(yield* answers(zoya), OUT_OF_REACH);
      yield* ctx.handover(zoya, "connections", true);
      assert.include(yield* answers(zoya), "books_list: done");

      yield* connections.setTeammatesAllowed([meera], {
        orgId,
        connectionId,
        teammatesAllowed: true,
      });
      assert.include(yield* answers(arjun), "books_list: done");

      // Brought back by a teammate, it waits again. Once an owner closed it, it stays closed.
      const ref = { orgId, connectionId };
      yield* connections.remove([zoya], ref);
      const { connection: again } = yield* connect(zoya);
      assert.deepInclude(again, { teammatesAllowed: false, openAskedBy: zoyaNamed });
      yield* connections.setTeammatesAllowed([rhea], {
        orgId,
        connectionId: again.connectionId,
        teammatesAllowed: true,
      });
      yield* connections.setTeammatesAllowed([rhea], {
        orgId,
        connectionId: again.connectionId,
        teammatesAllowed: false,
      });
      yield* connections.remove([zoya], { orgId, connectionId: again.connectionId });
      const { connection: closed } = yield* connect(zoya);
      assert.isFalse(closed.teammatesAllowed);
      assert.notProperty(closed, "openTo");
      assert.notProperty(closed, "openAskedBy");
      yield* connections.remove([rhea], { orgId, connectionId: closed.connectionId });
    }),
  { vendors: true },
);

journey(
  "a stranger's issue gets one comment and no shell, and only while the GitHub App is installed",
  (ctx) =>
    Effect.gen(function* () {
      const repo = "tidewater/dispatch";
      const lead = yield* ctx.agent("Tech lead", "engineering");
      yield* ctx.watchRepos([repo]);
      const stranger = yield* ctx.wakeOnGitHub(lead, "stranger_comment", { repo });
      const [web, command, comment] = yield* ctx.play(stranger.threadId, [
        page,
        shell("echo hi"),
        { name: "avalon_github_comment", arguments: { body: "Thanks, looking." } },
      ]);
      assert.include(JSON.stringify(web), TRIAGE_REFUSAL);
      assert.strictEqual(command?.error, "ACP permission refused");
      assert.include(JSON.stringify(comment), "posted");
      const mine = yield* ctx.wakeOnGitHub(lead, "avalon_label", { repo });
      const [own, read] = yield* ctx.play(mine.threadId, [
        shell("echo hi"),
        {
          name: "avalon_github_read",
          arguments: { repo, path: "README.md" },
          before: ctx.installGitHubApp(false).pipe(Effect.orDie),
        },
      ]);
      assert.strictEqual(own?.response?.output, "hi\n");
      assert.include(JSON.stringify(read), "isn't installed");
    }),
  { github: { ownerLogin: true, appInstalled: true, repos: ["tidewater/dispatch"] } },
);
