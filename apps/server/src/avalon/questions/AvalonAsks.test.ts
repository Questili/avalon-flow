import { OUTSIDE_WORDS_REFUSAL } from "./answerFromWords.ts";
import { readQuestion, recordTextQuestion } from "./openQuestions.ts";
import { dismissAllQuestions, dismissedLately } from "./dismissed.ts";
import { dismissChoice } from "../work/cardAnswers.ts";
import { markPrivate, privateTo } from "../connections/privateTurn.ts";
import {
  flagTextQuestion,
  openQuestionsSection,
  planAsk,
  recentDismissals,
} from "./openQuestions.ts";
import { askQuestion, askRequest, inAskTurn } from "./askTool.ts";
import { hashedEventId } from "../lead/eventIds.ts";
import {
  markChatAttachments,
  markOutside,
  outsideSource,
  outsideStamp,
  stampEvent,
  stampReads,
  storedStamp,
} from "../lead/OutsideContent.ts";
import { holdRelay } from "../lead/relayCard.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AVALON_ASK_SUBMIT_ACTION, decodeAvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import {
  AVALON_CHOICE_DISMISS_ACTION,
  AVALON_CHOICE_UNDISMISS_ACTION,
  AvalonChoiceCardState,
  AvalonAgentId,
  AvalonAskId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonWakeupId,
  type AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMailRuleCardState } from "@t3tools/contracts/avalonMailRules";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import { type McpCapability, McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import { turnAsker, turnAudience } from "../lead/Audience.ts";
import { turnWords } from "../chat/turnWords.ts";
import { waitingFor } from "../chat/AvalonChatService.ts";
import { canChatAudienceReadWidget, canPersonReadChoiceWidget } from "../chat/privateCards.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { cardText } from "../tasksKey/cardText.ts";
import { wakeEvent } from "../lead/ChatWake.ts";
import { keySentClientId } from "../chat/keySent.ts";
import { DAY_MS } from "../durations.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { closeAboutDone } from "../open/followDone.ts";
import * as BillSenders from "../bills/billMail/billSenders.ts";
import { laneFor } from "../reply/replyLane.ts";
import type { DuplicateBillPlan } from "../widgets/cardPlans.ts";
import {
  answerLine,
  askTurnText,
  inheritAskPrivacy,
  type AvalonAsks,
  newAskId,
  openAskLines,
} from "./AvalonAsks.ts";

import {
  agentId,
  arjun,
  at,
  askTurn,
  groupId,
  drawnFor,
  layer,
  markDone,
  meera,
  orgId,
  rhea,
  seed,
  started,
  taskStage,
  threadId,
  wakeupId,
  zoya,
} from "./AvalonAsks.testkit.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { addClients, addTask, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { prepareActCard } from "../spaceEngine/build/actCard.ts";
import { cardRef, openCardLines } from "../spaceEngine/build/ownCards.ts";
import { sealPlans } from "../widgets/cardPlans.ts";
import { tappedBuilds } from "../work/ownRequest.ts";
import { runChange } from "../people/handoverTool.ts";

const decode = Schema.decodeUnknownSync(AvalonChoiceCardState);
const tap = (widget: AvalonWidget, revision = widget.revision) => ({
  widgetId: widget.widgetId,
  revision,
  actionId: "choose",
  value: "option-1",
  clientActionId: `tap:${widget.widgetId}:${revision}`,
});
/** A second bill, waiting for whoever keeps the books: protected, and for the owners. */
const payment: DuplicateBillPlan = {
  kind: "bill_duplicate",
  hash: "bill-hash",
  signature: "bill-signature",
  keep: "both",
};
/** A card Avalon asks for itself: made by the host, from no asking chat. */
const avalonCard = (
  asks: AvalonAsks["Service"],
  opts: {
    readonly to?: Parameters<AvalonAsks["Service"]["open"]>[0]["to"];
    readonly about?: ReadonlyArray<string>;
    readonly clientId?: string;
    readonly question?: string;
  } = {},
) =>
  asks.open({
    source: "host",
    orgId,
    agentId,
    to: opts.to ?? zoya.personId,
    about: opts.about ?? ["P-9"],
    clientId: opts.clientId ?? "avalon-card",
    render: () => ({
      question: opts.question ?? "Is P-9 still on track?",
      options: [{ label: "Yes" }, { label: "No" }],
    }),
  });

/** As `/avalon/mcp` runs a tool: inside the call of the turn on the lead's thread. */
const inToolCall = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, McpInvocationContext, {
    environmentId: EnvironmentId.make("fixture"),
    requestNamespace: "fixture",
    issuedAt: 0,
    capabilities: new Set<McpCapability>(),
    client: undefined,
    thread: {
      threadId,
      providerSessionId: "fixture",
      providerInstanceId: ProviderInstanceId.make("claude"),
    },
  });
/** The turn runs on the lead's thread, as the runner records it. */
const onLeadThread = Effect.fn("test.onLeadThread")(function* (wakeup: AvalonWakeupId) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId}
    WHERE org_id = ${orgId} AND wakeup_id = ${wakeup}`;
});
const decodeMailRule = Schema.decodeUnknownSync(AvalonMailRuleCardState);
const mailRule = (sender: string) =>
  decodeMailRule({
    mailbox: { connectionId: "studio-mail", label: "Studio mail" },
    lead: { agentId, name: "Finance" },
    match: { from: [{ domain: sender }], subjectHas: [], withFile: null, classes: null },
    fromAscii: [sender],
    what: "File the bill under Bills.",
    monthlyCap: 20,
    contentSha256: "0".repeat(64),
    expiresAt: started + DAY_MS,
    decision: { status: "proposed" },
  });

it("redraws a numeric-only ask ID and keeps a letter in any position", () => {
  const samples = [Uint8Array.of(0, 1, 2, 3, 4), Uint8Array.of(0, 1, 2, 3, 10)];
  assert.strictEqual(
    newAskId(() => samples.shift()!),
    "ASK-0123A",
  );
  assert.lengthOf(samples, 0);
});

it.effect(
  "avalon_ask takes a long question, a long detail and as many answers as the agent gives",
  () =>
    Effect.gen(function* () {
      const { chat, direct } = yield* seed();
      const lead = yield* askTurn("Which supplier?", direct.chatId, rhea);
      const input = {
        to: "Zoya",
        // Past the 240 characters, 2,000 of detail and four answers once refused.
        question:
          `Which invented supplier should take the spring order? ${"They all quoted. ".repeat(20)}`.trim(),
        detail: "Invented quotes and terms from each supplier. ".repeat(60).trim(),
        answers: Array.from({ length: 9 }, (_, at) => ({ label: `Invented supplier ${at + 1}` })),
      };
      const opened = yield* inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
        askQuestion(turn, chatId, input),
      );
      assert.lengthOf(opened.buttons, 9);
      const card = yield* chat.readAsk([zoya], opened.askId);
      const state = card.widget.state as { question: string; detail: string; options: unknown[] };
      assert.strictEqual(state.question, input.question);
      assert.include(state.detail, input.detail);
      assert.lengthOf(state.options, 9);
    }).pipe(Effect.provide(layer)),
);

it.effect("an agent takes back its own words waiting for a Send tap, and can't tap for them", () =>
  Effect.gen(function* () {
    const { chat, direct } = yield* seed();
    const lead = yield* askTurn("Ask Zoya about the shipment", direct.chatId, rhea);
    const call = (input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
    yield* holdRelay(lead, {
      asker: rhea.personId,
      to: { personId: zoya.personId, name: "Zoya" },
      chatId: direct.chatId,
      messageId: AvalonMessageId.make("held-words"),
      body: "Which shipment moves?",
      relay: {},
    });
    const close = "Send this to Zoya?";
    assert.match(
      (yield* call({ close, answer: "Send" }).pipe(Effect.flip)).message,
      /^Only a tap answers that card/,
    );
    const closed = yield* call({ close });
    assert.isNotNull((yield* chat.readAsk([rhea], closed.askId)).widget.closedAt);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "the ask tool directs the card, closes only its own ask and retries without opening it again",
  () =>
    Effect.gen(function* () {
      const { chat, sql, direct, queue } = yield* seed();
      const lead = yield* askTurn("Move a shipment?", direct.chatId, rhea);
      const call = (input: Parameters<typeof askQuestion>[2]) =>
        inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
      const question = "Which shipment should we move to the next available day?";
      const answers = [{ label: "Juniper" }, { label: "Neither" }];
      const args = { to: "Zoya", question, answers };
      const withKey = { ...args, about: ["JUNIPER-1"] };
      const opened = yield* call(withKey);
      assert.deepInclude(opened, {
        to: "Zoya",
        where: "Zoya's chat with you",
        buttons: ["Juniper", "Neither"],
      });
      const card = yield* chat.readAsk([zoya], opened.askId);
      assert.notStrictEqual(card.chatId, direct.chatId);
      const foreign = yield* askQuestion(
        { ...lead, agentId: AvalonAgentId.make("other-agent") },
        direct.chatId,
        { close: "JUNIPER-1" },
      ).pipe(Effect.flip);
      assert.notInclude(foreign.message, opened.askId);
      assert.isNull((yield* chat.readAsk([zoya], opened.askId)).widget.closedAt);
      assert.strictEqual((yield* call({ close: "JUNIPER-1" })).askId, opened.askId);
      const retried = yield* call(withKey);
      assert.strictEqual(retried.askId, opened.askId);
      assert.match(retried.note, /^Already asked, unchanged:/);
      assert.isNotNull((yield* chat.readAsk([zoya], opened.askId)).widget.closedAt);
      const another = yield* call(args);
      assert.notStrictEqual(another.askId, opened.askId);
      assert.strictEqual((yield* call({ close: question })).askId, another.askId);
      assert.strictEqual(
        (yield* call({ ...args, action: { kind: "done", target: "tasks:1" } }).pipe(Effect.flip))
          .message,
        "An answer changes nothing on its own: change a record with space_do.",
      );
      assert.match(
        (yield* call({ ...args, default: "Juniper" }).pipe(Effect.flip)).message,
        /^There's no default:/,
      );
      const sameQuestion = {
        ...args,
        to: "Rhea",
        other: true as const,
        answers: [...answers, { label: "The first" }, { label: "The second" }],
      };
      yield* markOutside(lead, "mail:test");
      yield* markPrivate(lead, rhea.personId);
      assert.strictEqual(
        (yield* call({ ...args, question: "Another question?" }).pipe(Effect.flip)).message,
        "Not asked yet. Send it with avalon_relay instead: Rhea gets a card here with your words, and one tap sends them.",
      );
      const here = yield* call(sameQuestion);
      assert.lengthOf(here.buttons, 5);
      const hereCard = yield* chat.readAsk([rhea], here.askId);
      assert.strictEqual(hereCard.chatId, direct.chatId);
      const stamp = yield* outsideStamp(lead);
      assert.isDefined(stamp);
      yield* chat.act(rhea, tap(hereCard.widget));
      const [event] = yield* sql<{
        id: string;
      }>`SELECT event_id AS id FROM avalon_events WHERE dedupe_key = ${"ask:" + here.askId + ":answered"}`;
      assert.strictEqual(yield* storedStamp(orgId, event!.id), stamp);
      const next = { orgId, wakeupId: AvalonWakeupId.make("after-ask") };
      yield* inheritAskPrivacy(next, [event!.id]);
      assert.strictEqual(yield* privateTo(next), rhea.personId);

      const fill = yield* call({
        question: "Fill in the shipment code?",
        fill: [{ label: "Shipment code" }],
      });
      const fillCard = decode((yield* chat.readAsk([rhea], fill.askId)).widget.state);
      assert.deepInclude(fillCard.options[0], { label: "Answer" });
      const noValues = yield* chat
        .act(rhea, tap((yield* chat.readAsk([rhea], fill.askId)).widget))
        .pipe(Effect.flip);
      assert.strictEqual(noValues.message, "Fill in the fields, or reply in this chat.");
      const close = { close: fill.askId, answer: "Juniper morning" };
      // Her words answer it in a turn of hers, never in this one that read outside text.
      assert.strictEqual((yield* call(close).pipe(Effect.flip)).message, OUTSIDE_WORDS_REFUSAL);
      assert.isNull((yield* chat.readAsk([rhea], fill.askId)).widget.closedAt);
      yield* queue.finish({ orgId, wakeupId: lead.wakeupId, status: "completed" });
      const herTurn = yield* askTurn(close.answer, direct.chatId, rhea);
      const closeInHers = inAskTurn(herTurn, "avalon_ask", close, (turn, chatId) =>
        askQuestion(turn, chatId, close),
      );
      const say = (body: string, extra: { replyTo?: AvalonMessageId; clientMessageId?: string }) =>
        chat.send(rhea, { chatId: direct.chatId, body, clientMessageId: body, ...extra });
      // Her latest line replies to another card: no older line of hers stands in for it.
      yield* say("Thanks for the move.", { replyTo: hereCard.widget.messageId });
      assert.strictEqual((yield* closeInHers.pipe(Effect.flip)).reason, "not_allowed");
      // Her coding agent's send under her name is never her answer.
      yield* say(close.answer, { clientMessageId: keySentClientId("rhea-session", "r1") });
      assert.strictEqual((yield* closeInHers.pipe(Effect.flip)).reason, "not_allowed");
      assert.isNull((yield* chat.readAsk([rhea], fill.askId)).widget.closedAt);
      // The agent puts her answer its own way; the card shows what she wrote, not that.
      const hers = "Let's go with juniper morning, and book the van.";
      yield* say(hers, { clientMessageId: "answer-in-words" });
      yield* say("Is Meera in tomorrow?", {});
      assert.strictEqual((yield* closeInHers).askId, fill.askId);
      const { widget } = yield* chat.readAsk([rhea], fill.askId);
      assert.isNotNull(widget.closedAt);
      assert.strictEqual(decode(widget.state).answerWords, hers);
    }).pipe(Effect.provide(layer)),
);

it.effect("a card reads by names all through, and the agent gets its own ids back", () =>
  Effect.gen(function* () {
    const { chat, sql, direct } = yield* seed();
    const task = yield* addTask(orgId, rhea.personId, { title: "Pack the Juniper van" });
    const lead = yield* askTurn("Which one first?", direct.chatId, rhea);
    const call = (input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
    const fill = yield* call({
      question: `Start with ${task}?`,
      detail: "It follows tasks:999.",
      fill: [
        { label: `Before ${task}`, value: task },
        { label: "Van", value: "Ford F-150" },
        { label: "After", value: "tasks:999" },
      ],
    });
    const { widget } = yield* chat.readAsk([rhea], fill.askId);
    const shown = JSON.stringify(widget.state);
    assert.notMatch(shown, /tasks:\d/);
    const { question, blocks } = decode(widget.state) as unknown as {
      question: string;
      blocks: { ask: ReadonlyArray<Record<string, string>> };
    };
    assert.strictEqual(question, "Start with Pack the Juniper van?");
    assert.deepStrictEqual(
      blocks.ask.map(({ id, label, value }) => [id, label, value]),
      [
        ["value-1", "Before Pack the Juniper van", "Pack the Juniper van"],
        ["value-2", "Van", "Ford F-150"],
        ["value-3", "After", "A record"],
      ],
    );
    // What later checks judge, and the agent is told, stays as it asked.
    assert.deepStrictEqual(
      yield* sql`SELECT question FROM avalon_asks WHERE ask_id = ${fill.askId}`,
      [{ question: `Start with ${task}?` }],
    );
    yield* chat.act([rhea], {
      ...tap(widget),
      actionId: AVALON_ASK_SUBMIT_ACTION,
      value: {
        button: "option-1",
        values: { "value-1": "Pack the Juniper van", "value-2": "A bike", "value-3": "A record" },
      },
    });
    const [stored] = yield* sql<{ answer: string }>`SELECT answer_json AS answer FROM avalon_asks
      WHERE ask_id = ${fill.askId}`;
    assert.deepStrictEqual(JSON.parse(stored!.answer).values, {
      "value-1": task,
      "value-2": "A bike",
      "value-3": "tasks:999",
    });
    const settled = decode((yield* chat.readAsk([rhea], fill.askId)).widget.state);
    assert.strictEqual(
      settled.answerWords,
      "Before Pack the Juniper van: Pack the Juniper van · Van: A bike · After: A record",
    );

    // Two buttons for things nobody can be told of still differ, and each answers as itself.
    const pick = yield* call({
      question: "Which goes first?",
      answers: [{ label: "tasks:998" }, { label: "tasks:999" }],
    });
    const { widget: picked } = yield* chat.readAsk([rhea], pick.askId);
    assert.deepStrictEqual(
      decode(picked.state).options.map((one) => one.label),
      ["A record", "A record (2)"],
    );
    yield* chat.act(rhea, { ...tap(picked), value: "option-2" });
    const [answered] = yield* sql<{ answer: string }>`SELECT answer_json AS answer FROM avalon_asks
      WHERE ask_id = ${pick.askId}`;
    assert.strictEqual(JSON.parse(answered!.answer).button, "tasks:999");
  }).pipe(Effect.provide(layer)),
);

it.effect("a card that named a client is closed to someone who can no longer open it", () =>
  Effect.gen(function* () {
    const { chat, direct } = yield* seed();
    yield* addClients(orgId, rhea.personId, ["Harbourline Hotels"], [zoya.personId]);
    const lead = yield* askTurn("Ask Zoya", direct.chatId, rhea);
    const input = {
      to: "Zoya",
      question: "Did clients:1 sign?",
      answers: [{ label: "Yes" }, { label: "No" }],
    };
    const asked = yield* inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
      askQuestion(turn, chatId, input),
    );
    const { widget } = yield* chat.readAsk([zoya], asked.askId);
    assert.strictEqual(decode(widget.state).question, "Did Harbourline Hotels sign?");
    const reads = canPersonReadChoiceWidget(orgId, zoya.personId, widget.widgetId);
    assert.isTrue(yield* reads);
    yield* writeAs(orgId, rhea.personId, [
      { do: "edit", id: "clients:1", with: { private: "yes" } },
    ]);
    assert.isFalse(yield* reads);
  }).pipe(Effect.provide(layer)),
);

it.effect("a question about a record leaves every list of someone who can no longer open it", () =>
  Effect.gen(function* () {
    const { open, hosted, chat, sql, direct } = yield* seed();
    yield* addClients(orgId, rhea.personId, ["Harbourline Hotels"], [zoya.personId]);
    const lead = yield* askTurn("Ask Zoya", direct.chatId, rhea);
    const ask = (question: string, about?: ReadonlyArray<string>) => {
      const answers = [{ label: "Yes" }, { label: "No" }];
      const input = { to: "Zoya", question, answers, ...(about === undefined ? {} : { about }) };
      return inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
        askQuestion(turn, chatId, input),
      );
    };
    const asked = yield* ask("Are the terms signed?", ["clients:1"]);
    yield* ask("Did clients:1 pay?");
    const { chatId } = yield* chat.readAsk([zoya], asked.askId);
    yield* open({ clientId: "other", question: "Is the van ready?", about: ["clients:999"] });
    const waiting = waitingFor(zoya).pipe(
      Effect.map((items) => items.map((item) => item.question)),
    );
    const due = askTurnText({ orgId, agentId, chatId, askId: asked.askId, ending: "due" });
    assert.sameMembers(
      [...(yield* waiting)],
      ["Are the terms signed?", "Did Harbourline Hotels pay?", "Is the van ready?"],
    );
    assert.include(yield* due, "Are the terms signed?");

    yield* (yield* spaceStore()).setRoles(orgId, {
      space: "clients",
      person: zoya.personId,
      roles: [],
      by: rhea.personId,
    });
    assert.deepStrictEqual(yield* waiting, ["Is the van ready?"]);
    assert.notInclude(yield* due, "Are the terms signed?");
    assert.deepStrictEqual(yield* dismissAllQuestions(zoya, chat), { dismissed: 1, skipped: 0 });

    // The owner's bill question reaches whoever keeps the books, who isn't in the owner's chat.
    yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
      VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
    yield* hosted({
      clientId: "bill",
      to: { holders: "books" },
      askerChatId: direct.chatId,
      question: "Are these two bills the same?",
      options: [{ label: "Keep both" }, { label: "Not now" }],
      plans: [{ plan: payment, label: "Keep both", line: "Keep both bills" }],
    });
    assert.deepStrictEqual(
      (yield* waitingFor(zoya, { others: true })).map((item) => item.question),
      ["Are these two bills the same?"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a stored ask gives a turn back only the ids everyone behind it may open now", () =>
  Effect.gen(function* () {
    const { chat, sql, direct } = yield* seed();
    yield* addClients(orgId, rhea.personId, ["Harbourline Hotels"], [zoya.personId]);
    const lead = yield* askTurn("Ask Zoya", direct.chatId, rhea);
    const ask = (question: string) => {
      const input = {
        to: "Zoya",
        question,
        fill: [
          { label: "Client", value: "clients:1" },
          { label: "Instead of", value: "clients:999" },
        ],
      };
      return inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
        askQuestion(turn, chatId, input),
      );
    };
    const waits = yield* ask("Did clients:1 sign before clients:999?");
    const answered = yield* ask("Which of clients:1 and clients:999 pays?");
    const { widget, chatId } = yield* chat.readAsk([zoya], answered.askId);
    yield* chat.act([zoya], {
      ...tap(widget),
      actionId: AVALON_ASK_SUBMIT_ACTION,
      value: {
        button: "option-1",
        values: { "value-1": "Harbourline Hotels", "value-2": "A record" },
      },
    });
    // Zoya's own turn with the agent, and what it is told of both.
    const hers = yield* askTurn("Where are we?", chatId, zoya);
    const told = Effect.gen(function* () {
      const turn = { orgId, agentId, chatId, wakeupId: hers.wakeupId };
      const lines = yield* openAskLines(turn);
      const due = yield* askTurnText({ ...turn, askId: waits.askId, ending: "due" });
      const done = yield* askTurnText({ ...turn, askId: answered.askId, ending: "answered" });
      const words = yield* turnWords(turn, chatId, [
        "Did clients:1 sign?",
        "Did clients:999 sign?",
      ]);
      return { all: [...lines, due, done, ...words].join("\n"), words };
    });
    const open = yield* told;
    assert.include(open.all, "Did clients:1 sign before a record?");
    assert.include(open.all, "value-1: clients:1");
    assert.include(open.all, "value-2: A record");
    assert.notInclude(open.all, "clients:999");

    yield* writeAs(orgId, rhea.personId, [
      { do: "edit", id: "clients:1", with: { private: "yes" } },
    ]);
    const shut = yield* told;
    assert.notMatch(shut.all, /clients:|Harbourline/);
    assert.strictEqual(shut.words[0], shut.words[1]);
    // The ask keeps its own words, and the owner's own turn still gets the id.
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_asks WHERE instr(question, 'clients:1') > 0`,
      2,
    );
    assert.deepStrictEqual(
      yield* turnWords({ orgId, agentId, wakeupId: lead.wakeupId }, direct.chatId, ["clients:1"]),
      ["clients:1"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("in a task's turn, asking Rhea leaves Meera's separate ask open", () =>
  Effect.gen(function* () {
    const { chat, sql, repo, direct } = yield* seed();
    const lead = yield* askTurn("Plan the Juniper move", direct.chatId, rhea);
    yield* onLeadThread(lead.wakeupId);
    const task = yield* addTask(orgId, rhea.personId, {
      title: "Plan the Juniper move",
      ownerId: agentId,
    });
    const call = (input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
    const toMeera = yield* call({
      to: "Meera",
      question: "Which day can the Juniper van load?",
      answers: [{ label: "Monday" }, { label: "Tuesday" }],
    });
    const toRhea = yield* call({
      question: "Is the cold room free on Monday?",
      answers: [{ label: "Yes" }, { label: "No" }],
      about: [task],
    });
    // The turn's reply still posts as its own message rather than joining the card.
    assert.isNull(yield* repo.replyCard({ ...lead, chatId: direct.chatId }));
    const toZoya = yield* call({
      to: "Zoya",
      question: "When does the loading bay open?",
      answers: [{ label: "Morning" }, { label: "Afternoon" }],
    });
    assert.isNull((yield* chat.readAsk([zoya], toZoya.askId)).widget.closedAt);
    assert.deepStrictEqual(
      yield* sql`SELECT about_json AS about FROM avalon_asks
        WHERE org_id = ${orgId} AND ask_id = ${toRhea.askId}`,
      [{ about: JSON.stringify([task]) }],
    );
    const meeraCard = decode((yield* chat.readAsk([meera], toMeera.askId)).widget.state);
    assert.isUndefined(meeraCard.outcome, JSON.stringify(meeraCard.outcome));
    // The card in the turn's own chat is that turn's, so clients draw it below the turn's words.
    assert.deepStrictEqual(
      yield* sql`SELECT a.ask_id AS "askId", m.source_wakeup_id AS "wakeupId"
        FROM avalon_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
        JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
        WHERE a.org_id = ${orgId} AND a.ask_id IN (${toRhea.askId}, ${toMeera.askId})
        ORDER BY a.serial`,
      [
        { askId: toMeera.askId, wakeupId: null },
        { askId: toRhea.askId, wakeupId: lead.wakeupId },
      ],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a card a turn's tool posts is that turn's without capping card count; Avalon's own is no turn's",
  () =>
    Effect.gen(function* () {
      const { asks, chat, sql, direct } = yield* seed();
      const lead = yield* askTurn("File the vendor bills", direct.chatId, rhea);
      yield* onLeadThread(lead.wakeupId);
      // The company mailbox's send card, as `openSendCard` raises it inside the turn's call.
      const send = yield* inToolCall(
        avalonCard(asks, { to: rhea.personId, clientId: `${STORED_ID.connectionAsk}probe` }),
      );
      const avalon = yield* avalonCard(asks, { to: rhea.personId, clientId: "avalon-beside-turn" });
      // `mail_rule` posts on the thread a turn in the person's chat would use, not the caller's.
      const host = {
        _tag: "agent",
        hostPosted: true,
        orgId,
        agentId: AvalonAgentId.make(agentId),
        ownerPersonId: rhea.personId,
        threadId: ThreadId.make(`${STORED_ID.host}${agentId}`),
      } as const;
      const propose = (sender: string) =>
        inToolCall(chat.showMailRule(host, { chatId: direct.chatId, state: mailRule(sender) }));
      const rules = yield* Effect.forEach(
        Array.from({ length: 12 }, (_, i) => i + 1),
        (n) => propose(`vendor-${n}.example`),
      );
      assert.lengthOf(rules, 12);
      assert.deepStrictEqual(
        yield* sql`SELECT a.ask_id AS "askId", m.posting_wakeup_id AS "postedBy",
            m.source_wakeup_id AS "drawnBelow"
          FROM avalon_asks a JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
          JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
          WHERE a.org_id = ${orgId} AND a.ask_id IN (${send.askId}, ${avalon.askId}) ORDER BY a.serial`,
        [
          { askId: send.askId, postedBy: lead.wakeupId, drawnBelow: lead.wakeupId },
          { askId: avalon.askId, postedBy: null, drawnBelow: null },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT DISTINCT m.posting_wakeup_id AS "postedBy" FROM avalon_widgets w
          JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
          WHERE w.org_id = ${orgId} AND w.widget_id IN ${sql.in(rules.map((rule) => rule.widgetId))}`,
        [{ postedBy: lead.wakeupId }],
      );
      // `avalon_ask` to Meera, in her own chat: her card and the line in Rhea's chat saying where it
      // went are both the turn's, though neither names it.
      const ask = {
        to: "Meera",
        question: "Which bills are hers?",
        answers: [{ label: "All" }, { label: "None" }],
      };
      const toMeera = yield* inToolCall(
        inAskTurn(lead, "avalon_ask", ask, (turn, chatId) => askQuestion(turn, chatId, ask)),
      );
      assert.deepStrictEqual(
        yield* sql`SELECT m.posting_wakeup_id AS "postedBy" FROM avalon_asks a
          JOIN avalon_messages m ON m.org_id = a.org_id AND m.widget_id = a.widget_id
          WHERE a.org_id = ${orgId} AND a.ask_id = ${toMeera.askId}`,
        [{ postedBy: lead.wakeupId }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT posting_wakeup_id AS "postedBy" FROM avalon_messages
          WHERE org_id = ${orgId} AND message_id = ${`${STORED_ID.askRef}${orgId}:${toMeera.askId}`}`,
        [{ postedBy: lead.wakeupId }],
      );
    }).pipe(
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({ AVALON_AGENT_WORK_LIMITS: true }),
      ),
      Effect.provide(layer),
    ),
);

it.effect("an owner's turn asks a teammate in her own chat, and writes nothing else there", () =>
  Effect.gen(function* () {
    const { chat, sql, direct } = yield* seed();
    const lead = yield* askTurn("When does the loading bay open?", direct.chatId, rhea);
    yield* onLeadThread(lead.wakeupId);
    const ask = {
      to: "Zoya",
      question: "When does the loading bay open?",
      answers: [{ label: "Morning" }, { label: "Afternoon" }],
    };
    const toZoya = yield* inAskTurn(lead, "avalon_ask", ask, (turn, chatId) =>
      askQuestion(turn, chatId, ask),
    );
    const theirs = yield* chat.createDirect(zoya, { orgId, agentId: AvalonAgentId.make(agentId) });
    const shown = yield* chat.readAsk([zoya], toZoya.askId);
    assert.strictEqual(shown.widget.chatId, theirs.chatId);
    assert.strictEqual(decode(shown.widget.state).question, ask.question);
    // The owner's turn still says nothing else in her chat: only the question it asked.
    const said = yield* Effect.flip(
      chat.send(
        {
          _tag: "agent",
          orgId,
          agentId: AvalonAgentId.make(agentId),
          threadId,
          ownerPersonId: rhea.personId,
        },
        { chatId: theirs.chatId, body: "Rhea's margin is 40%.", clientMessageId: "owner-words" },
      ),
    );
    assert.include(said, { reason: "not_allowed" });
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${theirs.chatId}
        AND author_kind = 'agent' AND body <> ''`,
      [],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a confined ask replaces only a card in its own chat, as if no other existed", () =>
  Effect.gen(function* () {
    const { chat, direct } = yield* seed();
    const lead = yield* askTurn("Plan the Juniper move", direct.chatId, rhea);
    const call = (input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
    const answers = [{ label: "Yes" }, { label: "No" }];
    const away = yield* call({
      to: "Meera",
      question: "Is the van ready?",
      answers,
      about: ["JUNIPER-1"],
    });
    const here = yield* call({
      question: "Is the loading bay ready?",
      answers,
      about: ["JUNIPER-2"],
    });
    yield* markOutside(lead, "connection:mail");
    // Closing it by key or by its exact question gets what an unknown ask gets, and changes nothing.
    const unknown = yield* Effect.flip(call({ close: "NOPE-9" }));
    for (const close of ["JUNIPER-1", "Is the van ready?"]) {
      const refused = yield* Effect.flip(call({ close }));
      assert.deepStrictEqual([refused.reason, refused.message], [unknown.reason, unknown.message]);
    }
    assert.isNull((yield* chat.readAsk([meera], away.askId)).widget.closedAt);
    // Meera's card about JUNIPER-1 is in a chat this turn can't read: it neither refuses the ask
    // nor is replaced. The card here about JUNIPER-2 is.
    const confirmed = yield* call({
      question: "Is the Juniper move confirmed?",
      answers,
      about: ["JUNIPER-1", "JUNIPER-2"],
    });
    assert.isNull((yield* chat.readAsk([meera], away.askId)).widget.closedAt);
    const oldCard = decode((yield* chat.readAsk([rhea], here.askId)).widget.state);
    assert.strictEqual(
      oldCard.replacedBy?.widgetId,
      (yield* chat.readAsk([rhea], confirmed.askId)).widget.widgetId,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "posts in Zoya's own chat when she is outside the group, only references it in the asking chat and refuses other members",
  () =>
    Effect.gen(function* () {
      const { chat, asks, open, queue, sql } = yield* seed();
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at}
        WHERE org_id = ${orgId} AND chat_id = ${groupId} AND person_id = ${zoya.personId}`;
      const live = yield* Stream.toQueue(chat.subscribe([arjun], { chatId: groupId }), {
        capacity: "unbounded",
      });
      assert.strictEqual((yield* Queue.take(live))._tag, "backlog");
      const result = yield* open({
        options: [{ label: "Juniper" }],
        blocks: {
          v: 1,
          show: [],
          ask: [{ type: "words", id: "notes", label: "Notes", fallback: "Notes" }],
          buttons: [{ id: "submit", label: "Juniper", does: "submit" }],
        },
      });
      const { widget, chatId } = yield* chat.readAsk([zoya], result.askId);
      assert.notStrictEqual(chatId, groupId);
      const state = decode(widget.state);
      assert.deepStrictEqual(state.addressedTo, { kind: "person", personId: zoya.personId });
      assert.deepStrictEqual(result.buttons, ["Juniper", "Reply in words"]);
      assert.deepStrictEqual(
        (yield* asks.waiting(zoya)).map((one) => [one.askId, one.widgetId, one.reason]),
        [[result.askId, widget.widgetId, "question"]],
      );
      const history = yield* chat.history([arjun], { chatId: groupId, beforeSeq: 100, limit: 20 });
      assert.lengthOf(history.messages, 1);
      const [line] = history.messages;
      assert.deepStrictEqual(line?.askRef, { askId: result.askId, personId: zoya.personId });
      assert.strictEqual(
        line?.body,
        "Finance asked Zoya a question. The card is in Zoya's chat with Finance.",
      );
      assert.lengthOf(history.widgets, 0);
      const posted = yield* Queue.take(live);
      assert.strictEqual(posted._tag, "message");
      if (posted._tag !== "message") return;
      assert.deepStrictEqual(posted.message, line);
      const groupRead = yield* chat.read(
        { _tag: "agent", orgId, agentId, threadId, ownerPersonId: rhea.personId, hostPosted: true },
        { chatId: groupId },
      );
      assert.deepStrictEqual(
        groupRead.map((msg) => msg.body),
        [line?.body],
      );
      for (const viewer of [arjun, rhea])
        assert.propertyVal(
          yield* Effect.flip(chat.readAsk([viewer], result.askId)),
          "reason",
          "not_found",
        );
      assert.propertyVal(yield* Effect.flip(chat.act([arjun], tap(widget))), "reason", "not_found");
      const answer = {
        ...tap(widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "submit", words: "Keep the west bay free." },
      };
      // A new confined open cannot cross lanes; fixture the durable stamps to check both deliveries.
      const stamp = "connection:mail";
      yield* stampEvent(orgId, `ask-source:${result.askId}`, stamp);
      yield* stampEvent(orgId, `ask-private:${result.askId}`, zoya.personId);
      const first = yield* chat.act([zoya], answer);
      assert.propertyVal(JSON.parse(first.body), "answer", "Keep the west bay free.");
      // Zoya's card says who hears of it and keeps her words; the group's line says only that.
      const settled = decode((yield* chat.readAsk([zoya], result.askId)).widget.state);
      assert.strictEqual(settled.toldTo, "Team chat");
      assert.strictEqual(settled.answerWords, "Keep the west bay free.");
      const ended = { ending: "answered" as const, at };
      const changed = yield* Queue.take(live);
      assert.deepStrictEqual(changed._tag === "message" && changed.message.askRef, {
        askId: result.askId,
        personId: zoya.personId,
        ended,
      });
      assert.strictEqual(changed._tag === "message" && changed.message.body, line?.body);
      const outcome = yield* askTurnText({
        orgId,
        agentId,
        askId: result.askId,
        chatId,
        ending: "answered",
      });
      assert.strictEqual(
        outcome,
        `Raised from: Team chat.\nZoya answered "${state.question}": Juniper.\nKeep the west bay free.`,
      );
      const receipt = yield* askTurnText({
        orgId,
        agentId,
        askId: result.askId,
        chatId: groupId,
        ending: "answered",
      });
      assert.strictEqual(receipt, `${result.askId}: the private ask is answered.`);
      assert.isNotNull((yield* chat.readAsk([zoya], result.askId)).widget.closedAt);
      assert.deepStrictEqual(yield* chat.act([zoya], answer), first);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_messages WHERE kind = 'widget_action'`, 1);
      yield* queue.finish({ orgId, wakeupId, status: "completed" });
      const [ready] = yield* queue.readyLeads(orgId);
      assert.isDefined(ready);
      yield* TestClock.setTime(ready!.readyAt);
      const homeWake = AvalonWakeupId.make("private-answer");
      const claimed = yield* queue
        .claim({ orgId, agentId, wakeupId: homeWake, model: "test" })
        .pipe(Effect.scoped);
      assert.lengthOf(claimed, 1);
      assert.include(claimed[0], { agentId, chatId, dedupeKey: `ask:${result.askId}:answered` });
      assert.strictEqual(
        Option.getOrThrow(yield* laneFor({ orgId, agentId, wakeupId: homeWake })).chatId,
        chatId,
      );
      assert.isEmpty(yield* queue.readyLeads(orgId));
      const [queued] = yield* sql<{ eventId: string; chatId: AvalonChatId; receipt: number }>`SELECT
        event_id AS eventId, json_extract(json, '$.chatId') AS chatId,
        json_extract(json, '$.subject.receipt') AS receipt
        FROM avalon_events WHERE state = 'queued' AND tag = 'deferral.due'`;
      assert.include(queued, { chatId: groupId, receipt: 1 });
      for (const [id, event] of [
        [homeWake, claimed[0]!.eventId],
        [AvalonWakeupId.make("after-receipt"), queued!.eventId],
      ] as const) {
        // Both the answer and its passive receipt must be accepted by MemoryWriter.session.
        assert.match(event, /^[a-zA-Z0-9_-]+$/);
        assert.strictEqual(yield* storedStamp(orgId, event), stamp);
        const turn = { orgId, wakeupId: id };
        yield* inheritAskPrivacy(turn, [event]);
        assert.strictEqual(yield* privateTo(turn), zoya.personId);
      }
      const after = yield* chat.read(
        {
          _tag: "agent",
          orgId,
          agentId,
          threadId,
          ownerPersonId: rhea.personId,
          hostPosted: true,
        },
        { chatId: groupId },
      );
      assert.deepStrictEqual(
        after.map((msg) => [msg.body, msg.askRef]),
        groupRead.map((msg) => [msg.body, msg.askRef && { ...msg.askRef, ended }]),
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a plain ask answered in Zoya's own chat wakes the group that asked, with who answered and her readable words",
  () =>
    Effect.gen(function* () {
      const { chat, open, sql } = yield* seed();
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at}
        WHERE org_id = ${orgId} AND chat_id = ${groupId} AND person_id = ${zoya.personId}`;
      const result = yield* open({
        options: [{ label: "Juniper" }],
        blocks: {
          v: 1,
          show: [],
          ask: [{ type: "words", id: "notes", label: "Notes", fallback: "Notes" }],
          buttons: [{ id: "submit", label: "Juniper", does: "submit" }],
        },
      });
      const { widget } = yield* chat.readAsk([zoya], result.askId);
      yield* chat.act([zoya], {
        ...tap(widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "submit", words: "Keep the west bay free." },
      });
      const told = yield* askTurnText({
        orgId,
        agentId,
        askId: result.askId,
        chatId: groupId,
        ending: "answered",
      });
      assert.strictEqual(told, `${result.askId}: Zoya answered: Juniper.\nKeep the west bay free.`);
      // The asking group's event starts a turn rather than waiting as a receipt.
      const queued = yield* sql<{ receipt: number | null }>`SELECT
        json_extract(json, '$.subject.receipt') AS receipt
        FROM avalon_events WHERE tag = 'deferral.due' AND json_extract(json, '$.chatId') = ${groupId}`;
      assert.deepStrictEqual(queued, [{ receipt: null }]);
      // That turn carries on Zoya's answer, so it is her request avalon_relay may pass on.
      yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, status, event_ids)
        VALUES (${orgId}, 'group-wake', ${agentId}, 'test', 0, 'completed', '[]')`;
      yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = 'group-wake'
        WHERE tag = 'deferral.due' AND json_extract(json, '$.chatId') = ${groupId}`;
      assert.strictEqual(
        yield* turnAsker({ orgId, agentId, wakeupId: "group-wake" }),
        zoya.personId,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "retries a request in any state without making another card and caps the sixth open ask",
  () =>
    Effect.gen(function* () {
      const { open, asks, sql } = yield* seed();
      const first = yield* open();
      assert.deepStrictEqual(yield* open(), { ...first, retry: true });
      assert.strictEqual(yield* asks.withdraw({ orgId, agentId, askId: first.askId }), 1);
      assert.deepStrictEqual(yield* open(), { ...first, retry: true });
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_widgets`, 1);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_asks`, 1);
      const changedQuestion = yield* open({ question: "Which invoice is open?" });
      const changedRecipient = yield* open({ to: arjun.personId });
      assert.strictEqual(
        new Set([first.askId, changedQuestion.askId, changedRecipient.askId]).size,
        3,
      );
      const told = (detail: string) => open({ clientId: "detail", to: arjun.personId, detail });
      assert.notStrictEqual((yield* told("Juniper first")).askId, (yield* told("Neither")).askId);
      for (const clientId of ["a", "b", "c", "d"]) yield* open({ clientId });
      assert.match(
        (yield* Effect.flip(open({ clientId: "sixth" }))).message,
        /Zoya already has 5 open questions/,
      );
      assert.lengthOf(yield* asks.waiting(zoya), 5);
    }).pipe(Effect.provide(layer)),
);

it.effect("an ask to Rhea at 23:00 posts its card now, and says she is off with no time", () =>
  Effect.gen(function* () {
    const { open, asks, chat, direct, sql } = yield* seed();
    // Rhea keeps the company's clock, and her quiet hours are 21:00 to 08:00.
    yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief,
          evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check,
          quiet_hours_json)
        VALUES (${orgId}, 'Etc/UTC', '08:00', '18:00', '03:00', 0, 1, '09:00',
          '{"from":"22:00","to":"07:00"}')`;
    yield* sql`UPDATE avalon_people SET quiet_hours_json = '{"from":"21:00","to":"08:00"}'
        WHERE org_id = ${orgId} AND person_id = ${rhea.personId}`;
    const night = Date.parse("2026-11-27T23:00:00.000Z");
    yield* TestClock.setTime(night);
    const result = yield* open({ to: rhea.personId, askerChatId: direct.chatId });
    // Posted quiet while she is off; nothing rings for it later. No time, to anyone.
    assert.strictEqual(result.state, "posted_while_off");
    assert.notProperty(result, "toldAt");
    assert.notProperty(result, "told");
    // The card is in her chat now, open, saying nothing of when; nothing rings her for it later.
    const { widget, chatId } = yield* chat.readAsk([rhea], result.askId);
    assert.strictEqual(chatId, direct.chatId);
    assert.isNull(widget.closedAt);
    assert.notNestedProperty(widget.state, "blocks.status");
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_held_posts`, 0);
    const [row] = yield* asks.waiting(rhea);
    assert.include(row, { askId: result.askId });
    assert.notProperty(row, "status");
    assert.notProperty(row, "toldAt");
    // A retry reads the same, marked as one; an ask in her day is simply posted and holds no ring.
    assert.deepStrictEqual(yield* open({ to: rhea.personId, askerChatId: direct.chatId }), {
      ...result,
      retry: true,
    });
    yield* TestClock.setTime(Date.parse("2026-11-28T12:00:00.000Z"));
    const day = yield* open({ to: rhea.personId, askerChatId: direct.chatId, clientId: "daytime" });
    assert.strictEqual(day.state, "posted");
    // Zoya, away until the 10th: her ask's day and end count from when it was asked, as any.
    yield* sql`UPDATE avalon_people SET away_until = '2026-12-10'
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
    const asked = Date.parse("2026-11-28T12:00:00.000Z");
    const away = yield* open({ clientId: "away" });
    assert.strictEqual(away.state, "posted_while_off");
    const [days] = yield* sql<{ dueAt: number; expiresAt: number }>`SELECT due_at AS "dueAt",
          expires_at AS "expiresAt" FROM avalon_asks WHERE ask_id = ${away.askId}`;
    assert.isBelow(days!.dueAt, asked + 4 * DAY_MS);
    assert.strictEqual(days!.expiresAt, days!.dueAt + 7 * DAY_MS);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "an answer that arrives while the asker's agent is at its turn limit is kept, and wakes it once when it can run",
  () =>
    Effect.gen(function* () {
      const { open, chat, queue, sql } = yield* seed();
      const result = yield* open();
      const { widget, chatId } = yield* chat.readAsk([zoya], result.askId);
      // Zoya answers while the asking turn still runs: Finance can't take another turn yet.
      const tapped = yield* chat.act([zoya], tap(widget));
      // The tap carries the chosen label, so the chat list's preview reads her answer.
      assert.propertyVal(JSON.parse(tapped.body), "answer", "Juniper");
      assert.notProperty(JSON.parse(tapped.body), "text");
      const outcome = sql<{ state: string; wakeupId: string | null }>`SELECT state,
          wakeup_id AS "wakeupId" FROM avalon_events
        WHERE org_id = ${orgId} AND dedupe_key = ${`ask:${result.askId}:answered`}`;
      assert.deepStrictEqual(yield* outcome, [{ state: "queued", wakeupId: null }]);
      assert.isEmpty(
        yield* queue
          .steer({ orgId, agentId, wakeupId })
          .pipe(Effect.map((events) => events.filter((one) => one.dedupeKey !== null))),
      );
      // Kept, it wakes Finance once the turn ends, in the card's chat, and only once.
      yield* queue.finish({ orgId, wakeupId, status: "completed" });
      const [ready] = yield* queue.readyLeads(orgId);
      yield* TestClock.setTime(ready!.readyAt);
      const woke = AvalonWakeupId.make("after-the-limit");
      const claimed = yield* queue
        .claim({ orgId, agentId, wakeupId: woke, model: "test" })
        .pipe(Effect.scoped);
      assert.deepStrictEqual(
        claimed.map((one) => [one.dedupeKey, one._tag === "deferral.due" ? one.chatId : null]),
        [[`ask:${result.askId}:answered`, chatId]],
      );
      yield* queue.finish({ orgId, wakeupId: woke, status: "completed" });
      assert.deepStrictEqual(
        (yield* outcome).map((one) => one.state),
        ["done"],
      );
      assert.isEmpty(yield* queue.readyLeads(orgId));
    }).pipe(Effect.provide(layer)),
);

const filesLayer = layer.pipe(
  Layer.provideMerge(
    AttachmentStore.layer.pipe(
      Layer.provideMerge(DocumentText.layer),
      Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-ask-files-" })),
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
);
it.effect("asks an owner with the files its asker sent, and with nobody else's words", () =>
  Effect.gen(function* () {
    const { chat, sql, direct, queue } = yield* seed();
    const store = yield* AttachmentStore.AvalonAttachmentStore;
    const hers = yield* chat.createDirect(zoya, { orgId, agentId });
    // A phone calls every photo the same.
    const photo = (fill: number) =>
      store.storeUpload({
        bytes: new Uint8Array([137, 80, 78, 71, fill]),
        name: "image.png",
        mimeType: "image/png",
      });
    const photos = [yield* photo(1), yield* photo(2), yield* photo(3)];
    const lead = yield* askTurn("Paid these myself, please add", hers.chatId, zoya, photos);
    yield* markChatAttachments(lead, photos);
    const stamp = yield* outsideStamp(lead);
    assert.deepStrictEqual(stampReads(stamp!), [{ k: "attachment", own: "zoya" }]);
    const call = (turn: typeof lead, input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(turn, "avalon_ask", input, (one, chatId) => askQuestion(one, chatId, input));
    const input = {
      to: "Rhea",
      question: "Repay Zoya for fuel 40, tape 5 and food 12?",
      answers: [{ label: "Yes" }, { label: "No" }],
      files: ["Image.png"],
    };
    const opened = yield* call(lead, input);
    assert.include(opened.note, "with their 3 files");
    const card = yield* chat.readAsk([rhea], opened.askId);
    assert.strictEqual(card.chatId, direct.chatId);
    const [shown] = yield* sql<{ files: string }>`SELECT attachments_json AS files
      FROM avalon_messages WHERE message_id = ${card.widget.messageId}`;
    const copies = (JSON.parse(shown!.files) as ReadonlyArray<{ id: string }>).map(({ id }) => id);
    assert.lengthOf(yield* store.stored(copies), 3);
    assert.isEmpty(copies.filter((id) => photos.some((one) => one.id === id)));
    assert.strictEqual((yield* call(lead, input)).askId, opened.askId);
    // Another photo since, called the same: the same words ask about it too.
    yield* chat.send(zoya, {
      chatId: hers.chatId,
      body: "And this",
      clientMessageId: "one-more",
      preStoredAttachments: [yield* photo(5)],
    });
    assert.notStrictEqual((yield* call(lead, input)).askId, opened.askId);
    // Whatever answers it still knows the words came from files, and none of them the owner's.
    yield* chat.act(rhea, tap(card.widget));
    const [event] = yield* sql<{ id: string }>`SELECT event_id AS id FROM avalon_events
      WHERE dedupe_key = ${`ask:${opened.askId}:answered`}`;
    assert.strictEqual(yield* storedStamp(orgId, event!.id), stamp);

    // Named a turn later, they are as much from outside as when they were sent.
    yield* sql`DELETE FROM avalon_events WHERE event_id = ${event!.id}`;
    yield* queue.finish({ orgId, wakeupId: lead.wakeupId, status: "completed" });
    const later = yield* askTurn("Yes, ask Rhea", hers.chatId, zoya);
    assert.isUndefined(yield* outsideStamp(later));
    yield* call(later, { ...input, question: "And next week's?" });
    assert.strictEqual(yield* outsideStamp(later), stamp);
    const noSuch = yield* call(later, {
      ...input,
      question: "This?",
      files: ["contract.pdf"],
    }).pipe(Effect.flip);
    assert.include(noSuch.message, "They sent no file “contract.pdf”");
    // A file sent more than 50 attachment messages ago is still found by name.
    const oldest = yield* store.storeUpload({
      bytes: new Uint8Array([37, 80, 68, 70, 45]),
      name: "oldest-contract.pdf",
      mimeType: "application/pdf",
    });
    yield* chat.send(zoya, {
      chatId: hers.chatId,
      body: "Oldest contract",
      clientMessageId: "oldest-contract",
      preStoredAttachments: [oldest],
    });
    const filler = yield* photo(6);
    for (let i = 1; i <= 50; i += 1) {
      yield* chat.send(zoya, {
        chatId: hers.chatId,
        body: `Attachment ${i}`,
        clientMessageId: `filler-${i}`,
        preStoredAttachments: [{ ...filler, id: `${filler.id}-${i}`, name: `file-${i}.png` }],
      });
    }
    const older = yield* call(later, {
      ...input,
      question: "Approve the older contract?",
      files: ["oldest-contract.pdf"],
    });
    assert.include(older.note, "with their file");
    // One mail read as well, and it asks nobody but her.
    const asked = sql`SELECT 1 FROM avalon_asks`;
    const before = (yield* asked).length;
    yield* markOutside(later, "mail:test", [{ k: "mail", id: "mail:test" }]);
    const refused = yield* call(later, { ...input, question: "With the mail?" }).pipe(Effect.flip);
    assert.include(refused.message, "Send it with avalon_relay instead");

    // Forwarded by her, or sent by someone else, a file is not her own.
    for (const change of [
      sql`UPDATE avalon_messages SET origin_json = '{}' WHERE body = 'Forwarded'`,
      sql`UPDATE avalon_messages SET origin_json = NULL, author_person_id = 'arjun'
        WHERE body = 'Forwarded'`,
    ]) {
      yield* sql`DELETE FROM avalon_wakeup_outside_reads`;
      const file = yield* photo(4);
      yield* chat.send(zoya, {
        chatId: hers.chatId,
        body: "Forwarded",
        clientMessageId: file.id,
        preStoredAttachments: [file],
      });
      yield* change;
      yield* markChatAttachments(later, [file]);
      const not = yield* call(later, { to: "Rhea", question: "This one?" }).pipe(Effect.flip);
      assert.include(not.message, "Send it with avalon_relay instead");
    }
    assert.lengthOf(yield* asked, before);
  }).pipe(Effect.provide(filesLayer)),
);

it.effect("refuses an agent turn after it reads outside text, even on a retry", () =>
  Effect.gen(function* () {
    const { open, sql, asks } = yield* seed();
    const request = askRequest(
      {
        orgId,
        agentId,
        wakeupId,
        ownerPersonId: rhea.personId,
        threadId,
        startedAt: started,
        _tag: "agent",
      },
      groupId,
      zoya.personId,
      "avalon_ask",
      { question: "Which shipment should we move?" },
    );
    const opened = yield* open(request);
    assert.strictEqual((yield* asks.retry(request))?.askId, opened.askId);
    yield* markOutside({ orgId, wakeupId }, "connection:mail");
    assert.match((yield* Effect.flip(asks.retry(request))).message, /outside the company/);
    for (const input of [request, { question: "Outside text arrived here." }])
      assert.match((yield* Effect.flip(open(input))).message, /outside the company/);
    const missingTurn = {
      source: "agent" as const,
      orgId,
      agentId,
      askerChatId: groupId,
      to: zoya.personId,
      clientId: "no-turn",
      about: [],
      question: "Outside text arrived here.",
      options: [{ label: "Yes" }],
    };
    // @ts-expect-error An agent caller must identify the turn whose stamp is checked.
    const refused = asks.open(missingTurn);
    assert.propertyVal(yield* Effect.flip(refused), "reason", "not_allowed");
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_asks`, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("a check-in that read outside text asks whose chat it runs in, and nobody else", () =>
  Effect.gen(function* () {
    const { chat, direct } = yield* seed();
    const lead = yield* askTurn("check-in", direct.chatId);
    yield* markOutside(lead, "mail:test");
    const call = (to: string) => {
      const ask = {
        to,
        question: "Is the van booked?",
        answers: [{ label: "Yes" }, { label: "No" }],
      };
      return inAskTurn(lead, "avalon_ask", ask, (turn, chatId) => askQuestion(turn, chatId, ask));
    };
    assert.match((yield* Effect.flip(call("Zoya"))).message, /^Not asked yet\. Send it with/);
    const asked = yield* call("Rhea");
    assert.strictEqual((yield* chat.readAsk([rhea], asked.askId)).chatId, direct.chatId);
  }).pipe(Effect.provide(layer)),
);

it.effect("clearing the asking chat preserves the private ask until the home chat is cleared", () =>
  Effect.gen(function* () {
    const { open, asks, chat, sql } = yield* seed();
    yield* sql`UPDATE avalon_chat_members SET left_at = ${at}
      WHERE org_id = ${orgId} AND chat_id = ${groupId} AND person_id = ${zoya.personId}`;
    const ask = yield* open();
    const { chatId } = yield* asks.read(ask.askId, [zoya]);
    assert.notStrictEqual(chatId, groupId);
    yield* chat.clear(rhea, { chatId: groupId });
    assert.isNull((yield* asks.read(ask.askId, [zoya])).widget.closedAt);
    yield* chat.clear(zoya, { chatId });
    assert.deepStrictEqual(yield* sql`SELECT ending FROM avalon_asks WHERE ask_id = ${ask.askId}`, [
      { ending: "moot" },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("retirement moots the ask and removes all its unclaimed outcome rows", () =>
  Effect.gen(function* () {
    const { open, asks, chat, sql } = yield* seed();
    const finished = yield* open();
    const { widget } = yield* asks.read(finished.askId, [zoya]);
    yield* chat.act(zoya, tap(widget));
    const waiting = yield* open({ clientId: "waiting" });
    yield* sql`UPDATE avalon_agents SET retired_at = ${at} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
    assert.strictEqual(yield* asks.moot({ orgId, reason: { kind: "agent_retired", agentId } }), 1);
    assert.isEmpty(yield* sql`SELECT 1 FROM avalon_events WHERE dedupe_key LIKE 'ask:%'`);
    assert.deepStrictEqual(
      yield* sql`SELECT ending FROM avalon_asks WHERE ask_id = ${waiting.askId}`,
      [{ ending: "moot" }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "replaces an overlapping ask and records one passive outcome per replacement or withdrawal",
  () =>
    Effect.gen(function* () {
      const { open, asks, chat, events, queue, sql } = yield* seed();
      const first = yield* open({ about: ["W-4"] });
      const newer = yield* open({ about: ["W-4"], question: "Is shipment W-4 ready?" });
      const gone = yield* asks.read(first.askId, [zoya]);
      const live = yield* asks.read(newer.askId, [zoya]);
      assert.strictEqual(decode(gone.widget.state).replacedBy?.widgetId, live.widget.widgetId);
      assert.strictEqual(yield* asks.withdraw({ orgId, agentId, about: "W-4" }), 1);
      assert.lengthOf(yield* asks.waiting(zoya), 0);
      assert.deepStrictEqual(yield* events, [
        { key: `ask:${first.askId}:replaced`, agent: agentId },
        { key: `ask:${newer.askId}:withdrawn`, agent: agentId },
      ]);
      assert.deepStrictEqual(yield* queue.readyLeads(orgId), []);
      yield* queue.finish({ orgId, wakeupId, status: "completed" });
      const message = yield* chat.send(arjun, {
        chatId: groupId,
        body: "What is ready?",
        clientMessageId: "same-lane",
      });
      yield* queue.enqueue(wakeEvent(message, agentId, undefined));
      const [ready] = yield* queue.readyLeads(orgId);
      yield* TestClock.setTime(ready!.readyAt);
      const firstWake = AvalonWakeupId.make("before-restart");
      const claimed = yield* queue
        .claim({ orgId, agentId, wakeupId: firstWake, model: "test" })
        .pipe(Effect.scoped);
      assert.lengthOf(claimed, 3);
      assert.strictEqual(yield* queue.requeueUnfinished(orgId, firstWake), 3);
      const afterRestart = AvalonWakeupId.make("after-restart");
      const again = yield* queue
        .claim({ orgId, agentId, wakeupId: afterRestart, model: "test" })
        .pipe(Effect.scoped);
      assert.deepStrictEqual(
        again.map((event) => event.eventId),
        claimed.map((event) => event.eventId),
      );
      yield* queue.finish({ orgId, wakeupId: afterRestart, status: "completed" });
      assert.deepStrictEqual(
        yield* sql`SELECT DISTINCT state FROM avalon_events WHERE dedupe_key LIKE 'ask:%'`,
        [{ state: "done" }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "wakes once in the card chat at the next working day and expires once seven days later",
  () =>
    Effect.gen(function* () {
      const { open, asks, sql } = yield* seed();
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at}
        WHERE org_id = ${orgId} AND chat_id = ${groupId} AND person_id = ${zoya.personId}`;
      const first = yield* open();
      const { chatId } = yield* asks.read(first.askId, [zoya]);
      const [saved] = yield* sql<{
        due: number;
        expires: number;
      }>`SELECT due_at AS due, expires_at AS expires FROM avalon_asks WHERE ask_id = ${first.askId}`;
      assert.strictEqual(saved?.due, Date.parse("2026-11-30T09:00:00.000Z"));
      assert.strictEqual(saved?.expires, saved!.due + 7 * DAY_MS);
      assert.strictEqual(yield* asks.due(orgId, saved!.due), 1);
      assert.strictEqual(yield* asks.due(orgId, saved!.due + 1), 0);
      assert.isNull((yield* asks.read(first.askId, [zoya])).widget.closedAt);
      const text = (lane: AvalonChatId, ending: "due" | "expired") =>
        askTurnText({ orgId, agentId, askId: first.askId, chatId: lane, ending });
      assert.match(
        (yield* text(chatId, "due")) ?? "",
        /^Raised from: Team chat\.\nZoya hasn't answered "Which shipment should we move\?".*Decide: wait.*ask again.*or close/,
      );
      assert.strictEqual(
        yield* text(groupId, "due"),
        `${first.askId}: the private ask is still waiting.`,
      );
      assert.strictEqual(yield* asks.expire(orgId, saved!.expires), 1);
      assert.strictEqual(yield* asks.expire(orgId, saved!.expires + 1), 0);
      assert.isNotNull((yield* asks.read(first.askId, [zoya])).widget.closedAt);
      assert.include(
        yield* text(chatId, "expired"),
        '"Which shipment should we move?" ended: expired. Decide: ask again in other words, or leave it closed.',
      );
      assert.strictEqual(
        yield* text(groupId, "expired"),
        `${first.askId}: the private ask is expired.`,
      );
      assert.deepStrictEqual(
        yield* sql`SELECT dedupe_key AS key, json_extract(json, '$.chatId') AS chatId,
        agent_id AS agent FROM avalon_events WHERE org_id = ${orgId} ORDER BY rowid`,
        ["due", "expired"].flatMap((ending) => [
          { key: `ask:${first.askId}:${ending}`, chatId, agent: agentId },
          { key: `ask:${first.askId}:${ending}:receipt`, chatId: groupId, agent: agentId },
        ]),
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a record close moots its ask, but a Done tap answers its own ask atomically", () =>
  Effect.gen(function* () {
    const { open, asks, chat, direct, events, sql } = yield* seed();
    const hand = yield* addTask(orgId, rhea.personId, {
      title: "Close by hand",
      ownerId: zoya.personId,
    });
    const other = yield* addTask(orgId, rhea.personId, { title: "Still going" });
    const first = yield* open({ about: [hand] });
    const kept = yield* open({ clientId: "kept", to: rhea.personId, about: [other] });
    yield* TestClock.adjust("1 minute");
    yield* writeAs(orgId, rhea.personId, [{ do: "move", id: hand, by: "finish" }]);
    yield* closeAboutDone(orgId, chat);
    assert.isNull((yield* asks.read(kept.askId, [rhea])).widget.closedAt);
    assert.strictEqual(
      decode((yield* asks.read(first.askId, [zoya])).widget.state).outcome?.title,
      "No longer needed",
    );
    // Asked once it was done, so the asker knew: nothing closes it.
    yield* TestClock.adjust("1 minute");
    const after = yield* open({ clientId: "after", to: meera.personId, about: [hand] });
    yield* closeAboutDone(orgId, chat);
    assert.isNull((yield* asks.read(after.askId, [meera])).widget.closedAt);
    const target = yield* addTask(orgId, rhea.personId, { title: "Close on card" });
    const done = yield* markDone(target);
    // Host-made, so the host may revise it: a tap on the earlier revision does nothing.
    const taskCard = () => ({
      question: "Which shipment should we move?",
      options: [{ label: "Juniper" }, { label: "Neither" }],
      plans: [done],
    });
    const next = yield* asks.open({
      source: "host",
      orgId,
      agentId,
      askerChatId: direct.chatId,
      to: rhea.personId,
      about: [target],
      clientId: "task",
      render: taskCard,
    });
    const { widget: before } = yield* asks.read(next.askId, [rhea]);
    yield* asks.revise({
      orgId,
      askId: next.askId,
      expectedRevision: before.revision,
      render: () => ({ ...taskCard(), detail: "This card has been updated." }),
    });
    const { widget } = yield* asks.read(next.askId, [rhea]);
    assert.propertyVal(yield* Effect.flip(chat.act(rhea, tap(before))), "reason", "widget_changed");
    assert.deepStrictEqual(yield* events, [{ key: `ask:${first.askId}:moot`, agent: agentId }]);
    yield* sql`CREATE TEMP TRIGGER refuse_ask_end BEFORE UPDATE OF ending ON avalon_asks
      WHEN NEW.ending = 'answered' BEGIN SELECT RAISE(IGNORE); END`;
    const refused = yield* Effect.flip(chat.act(rhea, tap(widget)));
    assert.propertyVal(refused, "reason", "widget_changed");
    assert.strictEqual(refused.message, "This card changed or was answered. Look at it again.");
    assert.isNull((yield* asks.read(next.askId, [rhea])).widget.closedAt);
    assert.deepStrictEqual(yield* events, [{ key: `ask:${first.askId}:moot`, agent: agentId }]);
    yield* sql`DROP TRIGGER refuse_ask_end`;
    yield* chat.act(rhea, tap(widget));
    assert.strictEqual(yield* taskStage(target), "done");
    assert.deepStrictEqual(yield* events, [
      { key: `ask:${first.askId}:moot`, agent: agentId },
      { key: `ask:${next.askId}:answered`, agent: agentId },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "owner-level offers require a live owner tap; a demoted tapper and words cannot answer",
  () =>
    Effect.gen(function* () {
      const { chat, hosted, asks, sql } = yield* seed();
      const teammate = yield* chat.createDirect(zoya, { orgId, agentId });
      const result = yield* hosted({
        to: { level: "owner" },
        askerChatId: teammate.chatId,
        plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
      });
      const { widget } = yield* asks.read(result.askId, [meera]);
      assert.deepStrictEqual(decode(widget.state).addressedTo, { kind: "owner_level" });
      assert.propertyVal(
        yield* Effect.flip(
          chat.history([meera], { chatId: widget.chatId, beforeSeq: 99, limit: 10 }),
        ),
        "reason",
        "not_found",
      );
      assert.propertyVal(
        yield* Effect.flip(chat.readAsk([zoya], result.askId)),
        "reason",
        "not_found",
      );
      assert.propertyVal(yield* Effect.flip(chat.act([zoya], tap(widget))), "reason", "not_found");
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera.personId}`;
      assert.propertyVal(yield* Effect.flip(chat.act([meera], tap(widget))), "reason", "not_found");
      assert.propertyVal(
        yield* Effect.flip(
          asks.answer({
            orgId,
            agentId,
            askId: result.askId,
            personId: rhea.personId,
            button: "option-1",
            via: "words",
            wakeupId: "no-turn",
            words: "Yes",
          }),
        ),
        "reason",
        "not_allowed",
      );
      const outcomeRows = sql<{ key: string; chatId: string; agent: string }>`SELECT
        dedupe_key AS key, json_extract(json, '$.chatId') AS chatId, agent_id AS agent
        FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE 'ask:%' ORDER BY rowid`;
      const laneRows = (askId: string, ending: string) => [
        { key: `ask:${askId}:${ending}`, chatId: widget.chatId, agent: agentId },
        { key: `ask:${askId}:${ending}:receipt`, chatId: teammate.chatId, agent: agentId },
      ];
      assert.isEmpty(yield* outcomeRows);
      assert.deepStrictEqual(
        (yield* chat.history([zoya], {
          chatId: teammate.chatId,
          beforeSeq: 99,
          limit: 10,
        })).messages.map((message) => message.body),
        ["Finance asked the owners to decide a payment."],
      );
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = ${meera.personId}`;
      // The underlying records are intentionally absent here. This checks the tap boundary,
      // not whether a valid payment can be recorded (covered by the card action's tests).
      assert.propertyVal(
        yield* Effect.flip(chat.act([meera], tap(widget))),
        "reason",
        "widget_changed",
      );
      assert.deepStrictEqual(yield* outcomeRows, laneRows(result.askId, "stale"));
      const second = yield* hosted({
        clientId: "next-payment",
        to: { level: "owner" },
        askerChatId: teammate.chatId,
        plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
      });
      const next = (yield* asks.read(second.askId, [meera])).widget;
      assert.include(
        (yield* asks.waiting(meera)).map((row) => row.askId),
        second.askId,
      );
      yield* chat.attachChoiceAnswers(() =>
        Effect.succeed({ title: "Payment recorded", text: "Recorded." }),
      );
      const before = yield* sql`SELECT count(*) AS total FROM avalon_chats`;
      const answer = yield* chat.act([meera], tap(next));
      assert.deepStrictEqual(yield* chat.act([meera], tap(next)), answer);
      assert.deepStrictEqual(yield* sql`SELECT count(*) AS total FROM avalon_chats`, before);
      assert.isEmpty(yield* sql`SELECT 1 FROM avalon_messages WHERE kind = 'widget_action'`);
      assert.deepStrictEqual(
        decode((yield* asks.read(second.askId, [rhea])).widget.state).decidedBy,
        { personId: meera.personId, name: "Meera" },
      );
      assert.propertyVal(
        yield* Effect.flip(chat.act([rhea], tap(next))),
        "reason",
        "widget_changed",
      );
      const turnText = (chatId: AvalonChatId) =>
        askTurnText({
          orgId,
          agentId,
          askId: second.askId,
          chatId,
          ending: "answered",
        });
      assert.strictEqual(
        yield* turnText(teammate.chatId),
        `${second.askId}: the private ask is answered.`,
      );
      assert.strictEqual(
        yield* turnText(widget.chatId),
        // Raised from Zoya's own chat: the line never names one person's private chat to another.
        `Raised from: another chat.\nMeera answered "Which shipment should we move?": Record payment.\nRecorded.`,
      );
      assert.deepStrictEqual(yield* outcomeRows, [
        ...laneRows(result.askId, "stale"),
        ...laneRows(second.askId, "answered"),
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a co-owner's answer to an owner-level ask wakes the agent in its owner's chat as the owner",
  () =>
    Effect.gen(function* () {
      const { chat, asks, sql, queue, direct, hosted } = yield* seed();
      const teammate = yield* chat.createDirect(zoya, { orgId, agentId });
      const asked = yield* hosted({
        to: { level: "owner" },
        askerChatId: teammate.chatId,
        plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
      });
      const { widget } = yield* asks.read(asked.askId, [meera]);
      assert.strictEqual(widget.chatId, direct.chatId);
      // Hers to answer, so it sits in her own Waiting on you, and leaves it once answered.
      const list = yield* Stream.toQueue(
        chat
          .subscribeChats([meera], { orgId, acceptWaitsFor: true })
          .pipe(
            Stream.filter(
              (event) =>
                event._tag === "snapshot" ||
                (event._tag === "waiting" && event.item.widgetId === widget.widgetId),
            ),
          ),
        { capacity: "unbounded" },
      );
      const first = yield* Queue.take(list);
      const row =
        first._tag === "snapshot"
          ? first.waiting.find((item) => item.widgetId === widget.widgetId)
          : undefined;
      assert.strictEqual(row?.askId, asked.askId);
      assert.isUndefined(row?.waitsFor);
      yield* chat.attachChoiceAnswers(() =>
        Effect.succeed({ title: "Payment recorded", text: "Recorded." }),
      );
      yield* chat.act([meera], tap(widget));
      const left = yield* Queue.take(list);
      assert.isTrue(left._tag === "waiting" && left.item.resolvedAt !== null);
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = ${wakeupId}`;
      const [ready] = yield* queue.readyLeads(orgId);
      yield* TestClock.setTime(ready!.readyAt);
      const turn = { orgId, agentId, wakeupId: AvalonWakeupId.make("answered-turn") };
      const claimed = yield* Effect.scoped(queue.claim({ ...turn, model: "test" }));
      assert.deepStrictEqual(
        claimed.map((event) => ("chatId" in event ? event.chatId : undefined)),
        [direct.chatId],
      );
      assert.strictEqual(yield* turnAudience(turn), "owner_only");
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

const taskTurn = Effect.fn("test.taskTurn")(function* (id: string) {
  const { chat, sql, direct } = yield* seed();
  const lead = yield* askTurn(id, direct.chatId, rhea);
  const task = yield* addTask(orgId, rhea.personId, { title: id, ownerId: agentId });
  const call = (input: Parameters<typeof askQuestion>[2]) =>
    inAskTurn(lead, "avalon_ask", input, (turn, chatId) => askQuestion(turn, chatId, input));
  return { chat, sql, lead, task, call };
});

it.effect("a confined task turn can still ask its own person", () =>
  Effect.gen(function* () {
    const answers = [{ label: "Yes" }, { label: "No" }];
    const { chat, sql, lead, task, call } = yield* taskTurn("probe-a");
    // Rhea dismissed an ask about the van in another agent's chat with her.
    const elsewhere = yield* call({ question: "Is the van booked?", answers, about: ["VAN-2"] });
    yield* chat.act([rhea], {
      ...tap((yield* chat.readAsk([rhea], elsewhere.askId)).widget),
      actionId: AVALON_CHOICE_DISMISS_ACTION,
    });
    yield* sql`UPDATE avalon_asks SET agent_id = 'another-agent', chat_id = 'another-agents-chat'
      WHERE ask_id = ${elsewhere.askId}`;
    const meeras = yield* call({
      to: "Meera",
      question: "Is the van ready?",
      answers,
      about: [task],
    });
    yield* markOutside(lead, "connection:mail");
    const result = yield* call({
      question: "Can we load today?",
      answers,
      about: [task],
    }).pipe(Effect.result);
    assert.strictEqual(
      result._tag,
      "Success",
      result._tag === "Failure" ? result.failure.message : "",
    );
    const own = result._tag === "Success" ? result.success.askId : "";
    // Confined, it learns nothing of asks in chats it can't read: Meera's open one about the task
    // neither refuses nor is replaced by its written link, and the dismissal elsewhere gives no date.
    const written = yield* call({ question: "Can we load tomorrow?", answers, about: [task] });
    const van = yield* call({
      question: "Is the van booked yet?",
      answers,
      about: [task, "VAN-2"],
    });
    assert.isNull((yield* chat.readAsk([meera], meeras.askId)).widget.closedAt);
    // Each of Rhea's replaced the one before it here, as the task's key is on all three.
    for (const [old, next] of [
      [own, written.askId],
      [written.askId, van.askId],
    ] as const)
      assert.strictEqual(
        decode((yield* chat.readAsk([rhea], old)).widget.state).replacedBy?.widgetId,
        (yield* chat.readAsk([rhea], next)).widget.widgetId,
      );
  }).pipe(Effect.provide(layer)),
);

it.effect("dismissing closes the ask without waking its agent or allowing an immediate reask", () =>
  Effect.gen(function* () {
    const { open, asks, chat, events } = yield* seed();
    const first = yield* open({ about: ["W-4"] });
    const { widget } = yield* asks.read(first.askId, [zoya]);
    yield* chat.act([zoya], { ...tap(widget), actionId: AVALON_CHOICE_DISMISS_ACTION });
    assert.strictEqual(
      decode((yield* asks.read(first.askId, [zoya])).widget.state).outcome?.text,
      "Dismissed",
    );
    assert.lengthOf(yield* asks.waiting(zoya), 0);
    assert.deepStrictEqual(yield* events, []);
    assert.match(
      (yield* Effect.flip(open({ clientId: "asked-again", about: ["W-4"] }))).message,
      /dismissed/,
    );
    yield* TestClock.adjust("7 days");
    assert.notStrictEqual(
      (yield* open({ clientId: "asked-again", about: ["W-4"] })).askId,
      first.askId,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a dismissed ask opens again for whoever dismissed it, and can still be answered", () =>
  Effect.gen(function* () {
    const { open, asks, chat, events, sql, hosted, direct } = yield* seed();
    const { askId } = yield* open({ askerChatId: direct.chatId });
    const card = () => Effect.map(asks.read(askId, [zoya]), ({ widget }) => widget);
    const act = (who: typeof zoya, actionId: string, revision: number, id: string) =>
      Effect.flatMap(card(), ({ widgetId }) =>
        chat.act([who], { widgetId, revision, actionId, clientActionId: id }),
      );
    const askersLine = sql<{ ended: string | null }>`SELECT
      json_extract(ask_ref_json, '$.ended.ending') AS ended FROM avalon_messages
      WHERE chat_id = ${direct.chatId} AND ask_ref_json IS NOT NULL`;
    const asked = yield* card();
    yield* act(zoya, AVALON_CHOICE_DISMISS_ACTION, asked.revision, "dismiss");
    assert.deepStrictEqual(yield* askersLine, [{ ended: "answered" }]);
    const [listed, ...more] = yield* dismissedLately(orgId, zoya.personId);
    assert.deepStrictEqual(more, []);
    assert.deepInclude(listed, {
      widgetId: asked.widgetId,
      question: "Which shipment should we move?",
      from: "Finance",
    });
    assert.deepStrictEqual(yield* dismissedLately(orgId, rhea.personId), []);

    const undo = (who: typeof zoya, id: string) =>
      act(who, AVALON_CHOICE_UNDISMISS_ACTION, listed!.revision, id);
    yield* Effect.flip(undo(meera, "not-hers"));
    assert.isNotNull((yield* card()).closedAt);
    yield* undo(zoya, "undo");
    // A second tap, and the dismissal arriving again late, change nothing.
    yield* undo(zoya, "undo-again");
    yield* Effect.flip(act(zoya, AVALON_CHOICE_DISMISS_ACTION, asked.revision, "dismiss"));
    const back = yield* card();
    assert.deepStrictEqual(
      { ...back, revision: asked.revision },
      asked,
      "the card is as it was asked",
    );
    assert.lengthOf(yield* asks.waiting(zoya), 1);
    assert.deepStrictEqual(yield* askersLine, [{ ended: null }]);
    assert.deepStrictEqual(yield* dismissedLately(orgId, zoya.personId), []);
    assert.deepStrictEqual(yield* events, []);
    yield* chat.act([zoya], tap(back));
    assert.deepStrictEqual(
      (yield* events).map(({ key }) => key),
      [`ask:${askId}:answered`],
    );

    // An owner-level ask opens again for the co-owner who dismissed it, on whoever it waited.
    const shared = yield* hosted({ clientId: "shared", to: { level: "owner" } });
    const before = (yield* asks.read(shared.askId, [meera])).widget;
    yield* chat.act([meera], { ...tap(before), actionId: AVALON_CHOICE_DISMISS_ACTION });
    const [hers] = yield* dismissedLately(orgId, meera.personId);
    const undoShared = {
      widgetId: before.widgetId,
      revision: hers!.revision,
      actionId: AVALON_CHOICE_UNDISMISS_ACTION,
    };
    yield* Effect.flip(chat.act([rhea], { ...undoShared, clientActionId: "rheas" }));
    yield* chat.act([meera], { ...undoShared, clientActionId: "meeras" });
    assert.deepStrictEqual(
      (yield* asks.read(shared.askId, [meera])).widget.awaiting,
      before.awaiting,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a dismissed ask stays closed once its agent may ask again", () =>
  Effect.gen(function* () {
    const { open, asks, chat } = yield* seed();
    const { askId } = yield* open();
    const { widget } = yield* asks.read(askId, [zoya]);
    yield* chat.act([zoya], { ...tap(widget), actionId: AVALON_CHOICE_DISMISS_ACTION });
    const [listed] = yield* dismissedLately(orgId, zoya.personId);
    yield* TestClock.adjust("8 days");
    assert.deepStrictEqual(yield* dismissedLately(orgId, zoya.personId), []);
    const refused = yield* Effect.flip(
      chat.act([zoya], {
        widgetId: widget.widgetId,
        revision: listed!.revision,
        actionId: AVALON_CHOICE_UNDISMISS_ACTION,
        clientActionId: "late",
      }),
    );
    assert.match(refused.message, /expired/);
  }).pipe(Effect.provide(layer)),
);

it.effect("a dismissed ask settled since stays closed for an old page's Undo", () =>
  Effect.gen(function* () {
    const { open, asks, chat, events, hosted, sql } = yield* seed();
    const openAsks = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_asks
      WHERE org_id = ${orgId} AND ending IS NULL`.pipe(Effect.map((rows) => rows[0]!.n));
    const dismissAs = Effect.fn("test.dismissAs")(function* (who: typeof zoya, askId: AvalonAskId) {
      const { widget } = yield* asks.read(askId, [who]);
      yield* chat.act([who], { ...tap(widget), actionId: AVALON_CHOICE_DISMISS_ACTION });
      const [listed] = yield* dismissedLately(orgId, who.personId);
      return (clientActionId: string) =>
        chat
          .act([who], {
            widgetId: widget.widgetId,
            revision: listed!.revision,
            actionId: AVALON_CHOICE_UNDISMISS_ACTION,
            clientActionId,
          })
          .pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
    });

    // The task it is about is finished: refused at once, before the sweep has closed anything.
    const task = yield* addTask(orgId, rhea.personId, {
      title: "Move the shipment",
      ownerId: zoya.personId,
    });
    const undoTask = yield* dismissAs(zoya, (yield* open({ about: [task] })).askId);
    yield* TestClock.adjust("1 minute");
    yield* writeAs(orgId, rhea.personId, [{ do: "move", id: task, by: "finish" }]);
    assert.match(yield* undoTask("unswept"), /settled another way/);
    yield* closeAboutDone(orgId, chat);
    assert.deepStrictEqual(yield* dismissedLately(orgId, zoya.personId), []);
    assert.match(yield* undoTask("swept"), /settled another way/);

    // The sender is declined in Settings.
    const address = "bills@inkspot.example";
    const sender = yield* hosted({
      clientId: "sender",
      to: { level: "owner" },
      about: [address],
      question: `Read bills from ${address}?`,
    });
    yield* sql`INSERT INTO avalon_bill_senders (org_id, address, state, widget_id, created_at)
      VALUES (${orgId}, ${address}, 'candidate',
        ${(yield* asks.read(sender.askId, [meera])).widget.widgetId}, ${started})`;
    const undoSender = yield* dismissAs(meera, sender.askId);
    // Whoever else it asked reads what became of it, not that it was answered.
    const { widget } = yield* asks.read(sender.askId, [rhea]);
    assert.match(
      (yield* Effect.flip(chat.act([rhea], tap(widget)))).message,
      /^Meera.* dismissed this\.$/,
    );
    yield* BillSenders.decide(orgId, rhea.personId, address, "declined");
    assert.deepStrictEqual(yield* dismissedLately(orgId, meera.personId), []);
    assert.match(yield* undoSender("declined"), /settled another way/);

    assert.strictEqual(yield* openAsks, 0);
    assert.deepStrictEqual(yield* events, []);

    // Its agent asked the same again: only the newer card waits.
    const undoFirst = yield* dismissAs(zoya, (yield* open({ clientId: "first" })).askId);
    yield* TestClock.adjust("1 minute");
    yield* open({ clientId: "again" });
    assert.deepStrictEqual(yield* dismissedLately(orgId, zoya.personId), []);
    assert.match(yield* undoFirst("again"), /asked again since/);
    assert.strictEqual(yield* openAsks, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("dismiss all closes only the caller's ordinary asks and leaves mail and money open", () =>
  Effect.gen(function* () {
    const { open, asks, chat, direct, hosted } = yield* seed();
    const mine = (name: string, personId: typeof rhea.personId) =>
      open({ clientId: name, to: personId, question: name });
    const owner = yield* mine("Owner question", rhea.personId);
    const plain = yield* recordTextQuestion({
      orgId,
      agentId,
      chatId: direct.chatId,
      wakeupId: "review-question",
      question: "When is the review?",
      now: started,
    });
    const coOwner = yield* mine("Co-owner question", meera.personId);
    const member = yield* mine("Member question", zoya.personId);
    const other = yield* mine("Another member's question", arjun.personId);
    const money = yield* hosted({
      clientId: "money",
      to: { level: "owner" },
      options: [{ label: "Record payment" }, { label: "Not now" }],
      plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
    });
    const mail = yield* asks.open({
      source: "host",
      orgId,
      agentId,
      to: { level: "owner" },
      about: [],
      clientId: "mail",
      askerChatId: direct.chatId,
      render: () => ({
        question: "Send the review schedule?",
        options: [{ label: "Confirm" }, { label: "Cancel" }],
        plans: [
          {
            plan: { kind: "mail_send", connectionAskId: "mail-proposal" },
            label: "Confirm",
            line: "Send the review schedule",
          },
        ],
      }),
    });
    const closed = (askId: AvalonAskId, person: typeof rhea) =>
      asks.read(askId, [person]).pipe(Effect.map(({ widget }) => widget.closedAt !== null));
    assert.deepStrictEqual(yield* dismissAllQuestions(zoya, chat), { dismissed: 1, skipped: 0 });
    assert.isTrue(yield* closed(member.askId, zoya));
    assert.isFalse(yield* closed(other.askId, arjun));
    assert.isFalse(yield* closed(owner.askId, rhea));
    assert.deepStrictEqual(yield* dismissAllQuestions(meera, chat), { dismissed: 1, skipped: 0 });
    assert.isTrue(yield* closed(coOwner.askId, meera));
    assert.isFalse(yield* closed(money.askId, rhea));
    assert.isFalse(yield* closed(mail.askId, rhea));
    assert.deepStrictEqual(yield* dismissAllQuestions(rhea, chat), { dismissed: 2, skipped: 2 });
    // The one with a card can be brought back; the one asked in words is still in the chat.
    assert.deepStrictEqual(
      (yield* dismissedLately(orgId, rhea.personId)).map((item) => item.question),
      ["Owner question"],
    );
    assert.isTrue(yield* closed(owner.askId, rhea));
    assert.strictEqual((yield* readQuestion(orgId, plain!))?.state, "dismissed");
    assert.isFalse(yield* closed(other.askId, arjun));
    assert.isFalse(yield* closed(money.askId, rhea));
    assert.isFalse(yield* closed(mail.askId, rhea));
    assert.deepStrictEqual(yield* dismissAllQuestions(rhea, chat), { dismissed: 0, skipped: 2 });
  }).pipe(Effect.provide(layer)),
);

it.effect("dismiss all settles two asks at the same revision in one chat", () =>
  Effect.gen(function* () {
    const { open, asks, chat, direct } = yield* seed();
    const card = (question: string) =>
      open({
        clientId: question,
        askerChatId: direct.chatId,
        to: rhea.personId,
        question,
      });
    const first = yield* card("Which day should we review?");
    const second = yield* card("Who should join the review?");
    const widget = (id: AvalonAskId) =>
      asks.read(id, [rhea]).pipe(Effect.map((result) => result.widget));
    assert.strictEqual(
      (yield* widget(first.askId)).revision,
      (yield* widget(second.askId)).revision,
    );
    assert.deepStrictEqual(yield* dismissAllQuestions(rhea, chat), { dismissed: 2, skipped: 0 });
    assert.isNotNull((yield* widget(first.askId)).closedAt);
    assert.isNotNull((yield* widget(second.askId)).closedAt);
  }).pipe(Effect.provide(layer)),
);

it.effect("dismiss all keeps a host's invoice setup card open", () =>
  Effect.gen(function* () {
    const { chat, direct, repo } = yield* seed();
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof dismissChoice>>>();
    yield* chat.attachChoiceAnswers(
      () => Effect.undefined,
      undefined,
      (input) => dismissChoice(input).pipe(Effect.provide(services)),
    );
    const setup = yield* chat.ask(
      { _tag: "agent", agentId, orgId, threadId, ownerPersonId: rhea.personId, hostPosted: true },
      {
        chatId: direct.chatId,
        clientMessageId: "invoice-setup",
        question: "Add details for your invoices?",
        options: [
          { label: "I'll add them", kind: "yes" },
          { label: "Draft without them", kind: "no" },
        ],
      },
    );
    assert.deepStrictEqual(yield* dismissAllQuestions(rhea, chat), { dismissed: 0, skipped: 1 });
    const found = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: setup.widgetId }));
    assert.isNull(found.closedAt);
  }).pipe(Effect.provide(layer)),
);

it.effect("dismiss all keeps a shared card open for everyone it asks", () =>
  Effect.gen(function* () {
    const { chat, repo } = yield* seed();
    const services = yield* Effect.context<Effect.Services<ReturnType<typeof dismissChoice>>>();
    yield* chat.attachChoiceAnswers(
      () => Effect.undefined,
      undefined,
      (input) => dismissChoice(input).pipe(Effect.provide(services)),
    );
    const shared = yield* chat.ask(
      { _tag: "agent", agentId, orgId, threadId, ownerPersonId: rhea.personId, hostPosted: true },
      {
        chatId: groupId,
        clientMessageId: "review-group-choice",
        question: "Should we move the joint review?",
        options: [
          { label: "Keep", kind: "no" },
          { label: "Move", kind: "yes" },
        ],
      },
    );
    assert.sameMembers(
      [...shared.awaiting],
      [rhea.personId, meera.personId, arjun.personId, zoya.personId],
    );
    assert.deepStrictEqual(yield* dismissAllQuestions(rhea, chat), { dismissed: 0, skipped: 1 });
    const found = Option.getOrThrow(yield* repo.getWidget({ orgId, widgetId: shared.widgetId }));
    assert.isNull(found.closedAt);
    assert.deepStrictEqual(found.awaiting, shared.awaiting);
    assert.isTrue(
      (yield* repo.listOpenWaiting(meera)).some((row) => row.widgetId === shared.widgetId),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("submit stores only fields the card actually solicits", () =>
  Effect.gen(function* () {
    const { chat, open, asks, direct } = yield* seed();
    const first = yield* open({
      askerChatId: direct.chatId,
      to: rhea.personId,
      options: [{ label: "Submit" }],
      blocks: {
        v: 1,
        show: [],
        ask: [{ type: "value", id: "date", label: "Date", fallback: "Date" }],
        buttons: [{ id: "submit", label: "Submit", does: "submit" }],
      },
    });
    const { widget } = yield* asks.read(first.askId, [rhea]);
    const submit = { ...tap(widget), actionId: AVALON_ASK_SUBMIT_ACTION };
    assert.propertyVal(
      yield* Effect.flip(
        chat.act([rhea], {
          ...submit,
          value: { button: "submit", values: { injected: "unknown" } },
        }),
      ),
      "reason",
      "invalid_state",
    );
    const filled = yield* chat.act([rhea], {
      ...submit,
      value: { button: "submit", values: { date: "Monday" } },
    });
    assert.propertyVal(JSON.parse(filled.body), "answer", "Monday");
    // The settled card keeps what was filled in, so it reads "You answered: “Monday”".
    assert.strictEqual(
      decode((yield* asks.read(first.askId, [rhea])).widget.state).answerWords,
      "Monday",
    );
    assert.match(
      (yield* askTurnText({
        orgId,
        agentId,
        askId: first.askId,
        chatId: direct.chatId,
        ending: "answered",
      })) ?? "",
      /date: Monday/,
    );
    assert.isUndefined(
      yield* askTurnText({
        orgId,
        agentId,
        askId: first.askId,
        chatId: groupId,
        ending: "answered",
      }),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a card with several fields settles as each field's label and value", () =>
  Effect.gen(function* () {
    const { chat, open, asks, direct } = yield* seed();
    const first = yield* open({
      askerChatId: direct.chatId,
      to: rhea.personId,
      options: [{ label: "Record it" }],
      blocks: {
        v: 1,
        show: [],
        ask: [
          { type: "value", id: "value-1", label: "Amount received", fallback: "Amount" },
          { type: "value", id: "value-2", label: "Payment terms", fallback: "Terms" },
        ],
        buttons: [{ id: "submit", label: "Record it", does: "submit" }],
      },
    });
    const { widget } = yield* asks.read(first.askId, [rhea]);
    const filled = yield* chat.act([rhea], {
      ...tap(widget),
      actionId: AVALON_ASK_SUBMIT_ACTION,
      value: { button: "submit", values: { "value-2": "30 days", "value-1": "1,18,000" } },
    });
    assert.strictEqual(
      decode((yield* asks.read(first.askId, [rhea])).widget.state).answerWords,
      "Amount received: 1,18,000 · Payment terms: 30 days",
    );
    // The tap's line in the chat, which the chat list previews, reads as the card does.
    assert.propertyVal(
      JSON.parse(filled.body),
      "answer",
      "Amount received: 1,18,000 · Payment terms: 30 days",
    );
    // What the agent is told is unchanged: each field by its id, with the value as given.
    const told =
      (yield* askTurnText({
        orgId,
        agentId,
        askId: first.askId,
        chatId: direct.chatId,
        ending: "answered",
      })) ?? "";
    assert.match(told, /value-1: 1,18,000/);
    assert.match(told, /value-2: 30 days/);
    assert.notInclude(told, "Amount received:");
  }).pipe(Effect.provide(layer)),
);

const field = (id: string, label: string) =>
  ({ type: "value", id, label, fallback: label }) as const;
/** A card asked in the group to Zoya, answered by her on the card in the group. */
const fieldCards = Effect.fn("test.fieldCards")(function* () {
  const { chat, open, asks, sql } = yield* seed();
  const answer = Effect.fn("test.answerCard")(function* (
    clientId: string,
    fields: ReadonlyArray<ReturnType<typeof field>>,
    values: Record<string, string>,
  ) {
    const opened = yield* open({
      clientId,
      question: `Confirm the details? (${clientId})`,
      options: [{ label: "Send" }],
      blocks: {
        v: 1,
        show: [],
        ask: fields,
        buttons: [{ id: "submit", label: "Send", does: "submit" }],
      },
    });
    const { widget, chatId } = yield* asks.read(opened.askId, [zoya]);
    // Asked in the group, an ordinary card is in the group, where every member reads it.
    assert.strictEqual(chatId, groupId);
    const tapped = yield* chat.act([zoya], {
      ...tap(widget),
      actionId: AVALON_ASK_SUBMIT_ACTION,
      value: { button: "submit", values },
    });
    const settled = (yield* asks.read(opened.askId, [zoya])).widget;
    return { settled, line: decode(settled.state).answerWords, tap: JSON.parse(tapped.body) };
  });
  return { answer, sql };
});

it.effect("a long typed answer stays whole on the settled card, up to a message's wire bound", () =>
  Effect.gen(function* () {
    const { chat, open, asks } = yield* seed();
    const opened = yield* open({
      clientId: "long-words",
      question: "What should the crew know about the west bay?",
      options: [{ label: "Send" }],
      blocks: {
        v: 1,
        show: [],
        ask: [{ type: "words", id: "words", label: "Your answer", fallback: "Your answer" }],
        buttons: [{ id: "submit", label: "Send", does: "submit" }],
      },
    });
    const { widget } = yield* asks.read(opened.askId, [zoya]);
    // Past the 2,000 characters the settled card used to keep.
    const words = "Keep the invented west bay free until the van leaves. ".repeat(80).trim();
    const over = yield* Effect.flip(
      chat.act([zoya], {
        ...tap(widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "submit", words: "x".repeat(1_000_001) },
      }),
    );
    assert.propertyVal(over, "_tag", "AvalonChatError");
    assert.strictEqual(over.message, "Too long to send: 1,000,001 of 1,000,000 characters.");
    yield* chat.act([zoya], {
      ...tap(widget),
      actionId: AVALON_ASK_SUBMIT_ACTION,
      value: { button: "submit", words },
    });
    const settled = decode((yield* asks.read(opened.askId, [zoya])).widget.state);
    assert.strictEqual(settled.answerWords, words);
  }).pipe(Effect.provide(layer)),
);

it.effect("an ordinary card shows every answer as typed, to everyone in the chat it is in", () =>
  Effect.gen(function* () {
    const { answer, sql } = yield* fieldCards();
    // No label is guessed at: a private value is the agent's to ask through request_secret.
    for (const [n, label] of ["Statement password", "Bank login", "API_KEY", "Notes"].entries()) {
      const typed = `Invented-${n}-7731`;
      const { settled, line, tap } = yield* answer(`label-${n}`, [field("value-1", label)], {
        "value-1": typed,
      });
      assert.strictEqual(line, typed, label);
      // The tap's record, which the chat list previews, says what the card says.
      assert.strictEqual(tap.answer, typed, label);
      assert.include(cardText(settled).text, typed, label);
    }
    // The group is where the card is, so its record of the tap shows the answer, as the card does.
    const group = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
      WHERE org_id = ${orgId} AND chat_id = ${groupId} AND kind = 'widget_action'`;
    assert.isTrue(group.some(({ body }) => body.includes("Invented-0-7731")));
  }).pipe(Effect.provide(layer)),
);

it.effect("a two-field card names its fields even when the optional one is left blank", () =>
  Effect.gen(function* () {
    const { answer } = yield* fieldCards();
    const { line, tap } = yield* answer(
      "optional",
      [field("value-1", "Account"), field("value-2", "Notes")],
      { "value-1": "NW-2231", "value-2": "" },
    );
    assert.strictEqual(line, "Account: NW-2231");
    assert.strictEqual(tap.answer, "Account: NW-2231");
  }).pipe(Effect.provide(layer)),
);

it("a filled card whose fields can't be named reads as its button, then as what was typed", () => {
  const values = { "value-1": "NW-2231" };
  // Blocks that don't read (an older or newer card) leave no field to name.
  assert.strictEqual(answerLine({ values, button: "Send" }, null), "Send");
  assert.strictEqual(answerLine({ values }, null), "NW-2231");
  assert.strictEqual(
    answerLine({ words: "Use the west bay.", values, button: "Send" }, null),
    "Use the west bay.",
  );
  const blocks = {
    v: 1,
    show: [],
    ask: [field("value-1", "Account")],
    buttons: [{ id: "submit", label: "Send", does: "submit" }],
  } as const;
  assert.strictEqual(answerLine({ values, button: "Send" }, blocks), "NW-2231");
});

it.effect("a card submitted with every field blank reads as its button, not a stray comma", () =>
  Effect.gen(function* () {
    const { answer } = yield* fieldCards();
    const { line, tap } = yield* answer(
      "blank",
      [field("value-1", "Account"), field("value-2", "Notes")],
      { "value-1": " ", "value-2": "" },
    );
    assert.isUndefined(line);
    assert.strictEqual(tap.answer, "Send");
  }).pipe(Effect.provide(layer)),
);

it.effect("a button whose stored action no longer exists does nothing and says so", () =>
  Effect.gen(function* () {
    const { chat, direct, sql } = yield* seed();
    const itemId = "deferral-lumen";
    const dueAt = started - 60_000;
    const legacy = yield* chat.ask(
      { _tag: "agent", orgId, agentId, threadId, ownerPersonId: rhea.personId, hostPosted: true },
      {
        chatId: direct.chatId,
        clientMessageId: "legacy-start",
        question: "Start the Lumen follow-up?",
        options: [{ label: "Start" }, { label: "Wait" }],
      },
    );
    yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json, updated_at)
      VALUES (${orgId}, ${itemId}, 'heads_up', ${dueAt}, 'start', '{}', ${started})`;
    const plan = {
      kind: "start",
      itemId,
      dueAt,
      title: "Lumen follow-up",
      chat: null,
      sourceEvent: null,
      draw: drawnFor(),
    };
    yield* sql`INSERT INTO avalon_card_plans (org_id, chat_id, widget_id, option_id, plan_json, created_at)
      VALUES (${orgId}, ${direct.chatId}, ${legacy.widgetId}, 'option-1', ${JSON.stringify(plan)}, ${started})`;
    assert.include(yield* Effect.flip(chat.act(rhea, tap(legacy))), {
      message: "This button's action is no longer offered, so nothing was done. Dismiss the card.",
    });
    assert.deepStrictEqual(
      yield* sql`SELECT state FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId}`,
      [{ state: "heads_up" }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a card Avalon asks for itself wakes no agent, and no agent route finds, replaces, closes or answers it",
  () =>
    Effect.gen(function* () {
      const { asks, chat, sql } = yield* seed();
      const told = (askIds: ReadonlyArray<string>) =>
        sql<{ key: string }>`SELECT dedupe_key AS key FROM avalon_events
          WHERE org_id = ${orgId} AND dedupe_key LIKE 'ask:%' ORDER BY rowid`.pipe(
          Effect.map((rows) => rows.filter(({ key }) => askIds.includes(key.split(":")[1]!))),
        );
      const card = yield* avalonCard(asks);
      const { chatId, widget } = yield* asks.read(card.askId, [zoya]);

      // Finance's turn in Zoya's chat, through avalon_ask: by id, key or words the card isn't its own.
      const lead = yield* askTurn("Is P-9 on track?", chatId, zoya);
      const call = (input: Parameters<typeof askQuestion>[2]) =>
        inAskTurn(lead, "avalon_ask", input, (turn, here) => askQuestion(turn, here, input));
      for (const close of [card.askId, "P-9", "Is P-9 still on track?"]) {
        assert.strictEqual(
          (yield* call({ close }).pipe(Effect.flip)).message,
          "No open ask of yours matches; use an id from Waiting.",
        );
        assert.strictEqual(
          (yield* call({ close, answer: "Is P-9 on track?" }).pipe(Effect.flip)).message,
          "No open ask of yours matches; use an id from Waiting.",
        );
      }
      // Its own ask on the same key stands beside Avalon's card and replaces nothing.
      const own = yield* call({
        to: "Zoya",
        question: "Which day does P-9 ship?",
        answers: [{ label: "Monday" }, { label: "Tuesday" }],
        about: ["P-9"],
      });
      assert.isNull((yield* asks.read(card.askId, [zoya])).widget.closedAt);
      const lines = yield* openAskLines({ orgId, agentId, chatId });
      assert.deepStrictEqual(
        lines.map((line) => line.split(":")[0]),
        [own.askId],
      );

      // Avalon's own card waits without ringing; an agent's ask, and the host's for an agent, ring.
      const forAgent = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: chatId,
        to: zoya.personId,
        about: [],
        clientId: "host-for-agent",
        render: () => ({
          question: "Is the P-9 brief still right?",
          options: [{ label: "Yes" }, { label: "No" }],
        }),
      });
      const silentOf = (askId: AvalonAskId) =>
        Effect.gen(function* () {
          const { widget: posted } = yield* asks.read(askId, [zoya]);
          const [row] = yield* sql<{ silent: number }>`SELECT silent FROM avalon_messages
            WHERE org_id = ${orgId} AND message_id = ${posted.messageId}`;
          return row?.silent;
        });
      assert.deepStrictEqual(
        [yield* silentOf(card.askId), yield* silentOf(own.askId), yield* silentOf(forAgent.askId)],
        [1, 0, 0],
      );

      // Due, a tap, a record moot and an expiry: none of them wakes an agent.
      const moot = yield* avalonCard(asks, { about: ["P-10"], clientId: "avalon-moot" });
      const late = yield* avalonCard(asks, { about: ["P-11"], clientId: "avalon-late" });
      const [times] = yield* sql<{ due: number; expires: number }>`SELECT due_at AS due,
          expires_at AS expires FROM avalon_asks WHERE ask_id = ${late.askId}`;
      assert.isAtLeast(yield* asks.due(orgId, times!.due), 3);
      yield* chat.act(zoya, tap(widget));
      yield* asks.moot({ orgId, reason: { kind: "record", key: "P-10", state: "done" } });
      yield* asks.expire(orgId, times!.expires);
      assert.deepStrictEqual(
        yield* sql<{ id: string; ending: string | null }>`SELECT ask_id AS id, ending
          FROM avalon_asks WHERE ask_id IN (${card.askId}, ${moot.askId}, ${late.askId})
          ORDER BY serial`,
        [
          { id: card.askId, ending: "answered" },
          { id: moot.askId, ending: "moot" },
          { id: late.askId, ending: "expired" },
        ],
      );
      assert.deepStrictEqual(yield* told([card.askId, moot.askId, late.askId]), []);
      assert.isNotEmpty(yield* told([own.askId]));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a host-made ask may go to the owners with no money plan: Meera answers as herself, Zoya finds nothing, words never answer",
  () =>
    Effect.gen(function* () {
      const { asks, chat, sql } = yield* seed();
      const teammate = yield* chat.createDirect(zoya, { orgId, agentId });
      // Avalon's own card to the owners, and one an agent asked from Zoya's chat (a draft review).
      const avalon = yield* avalonCard(asks, {
        to: { level: "owner" },
        question: "Keep the P-9 quote?",
      });
      const review = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: teammate.chatId,
        to: { level: "owner" },
        about: [],
        clientId: "review",
        render: () => ({
          question: "Approve Zoya's Tidewater Freight proposal?",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Two shoots, net 30." },
        }),
      });
      for (const askId of [avalon.askId, review.askId]) {
        const { widget } = yield* asks.read(askId, [meera]);
        assert.deepStrictEqual(decode(widget.state).addressedTo, { kind: "owner_level" });
        assert.propertyVal(yield* Effect.flip(chat.readAsk([zoya], askId)), "reason", "not_found");
        assert.propertyVal(
          yield* Effect.flip(chat.act([zoya], tap(widget))),
          "reason",
          "not_found",
        );
        assert.propertyVal(
          yield* Effect.flip(
            asks.answer({
              orgId,
              agentId,
              askId,
              personId: rhea.personId,
              button: "words",
              via: "words",
              wakeupId: "no-turn",
              words: "Yes",
            }),
          ),
          "reason",
          "not_allowed",
        );
      }
      assert.deepStrictEqual(
        yield* sql`SELECT ask_id AS "askId", protected FROM avalon_asks ORDER BY serial`,
        [
          { askId: avalon.askId, protected: 1 },
          { askId: review.askId, protected: 1 },
        ],
      );
      // The asking agent's own words route doesn't find it, in Rhea's own chat with her reply.
      const lead = yield* askTurn(
        "Approve it.",
        (yield* asks.read(review.askId, [rhea])).chatId,
        rhea,
      );
      assert.strictEqual(
        (yield* inAskTurn(lead, "avalon_ask", {}, (turn, here) =>
          askQuestion(turn, here, { close: review.askId, answer: "Approve it." }),
        ).pipe(Effect.flip)).message,
        "No open ask of yours matches; use an id from Waiting.",
      );
      const { widget } = yield* asks.read(review.askId, [meera]);
      yield* chat.act([meera], tap(widget));
      const settled = decode((yield* asks.read(review.askId, [rhea])).widget.state);
      assert.deepStrictEqual(settled.decidedBy, { personId: meera.personId, name: "Meera" });
      assert.strictEqual(settled.answer?.personId, meera.personId);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a host-made card is revised in place: what it shows and what its tap does change together, and a tap on the earlier revision does nothing",
  () =>
    Effect.gen(function* () {
      const { asks, chat, open, direct, sql } = yield* seed();
      const task = Effect.fnUntraced(function* (title: string) {
        const id = yield* addTask(orgId, rhea.personId, { title });
        return { id, title, done: yield* markDone(id) };
      });
      const first = yield* task("Book the Juniper truck");
      const second = yield* task("Book the Tidewater truck");
      const card = (row: typeof first) => () => ({
        question: `Done with ${row.title}?`,
        options: [{ label: "Done" }, { label: "Not yet" }],
        plans: [row.done],
      });
      const asked = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        about: [],
        clientId: "truck",
        render: card(first),
      });
      const before = (yield* asks.read(asked.askId, [rhea])).widget;
      const rows = yield* (yield* AvalonChatHub).subscribeWaiting(orgId);
      const revised = yield* asks.revise({
        orgId,
        askId: asked.askId,
        expectedRevision: before.revision,
        render: card(second),
      });
      // Its row on Notifications says the new words too.
      assert.propertyVal(
        Option.getOrThrow(yield* Stream.runHead(rows)),
        "question",
        `Done with ${second.title}?`,
      );
      const after = (yield* asks.read(asked.askId, [rhea])).widget;
      assert.strictEqual(after.widgetId, before.widgetId);
      assert.strictEqual(revised.revision, after.revision);
      assert.strictEqual(decode(after.state).question, `Done with ${second.title}?`);
      assert.strictEqual(decode(after.state).askId, asked.askId);
      assert.deepStrictEqual(
        (yield* sql<{ plan: string }>`SELECT plan_json AS plan FROM avalon_card_plans
          WHERE widget_id = ${after.widgetId}`).map(({ plan }) => JSON.parse(plan).commands[0].id),
        [second.id],
      );
      // A revise from the earlier revision, and a tap on it, change nothing.
      assert.propertyVal(
        yield* Effect.flip(
          asks.revise({
            orgId,
            askId: asked.askId,
            expectedRevision: before.revision,
            render: card(first),
          }),
        ),
        "message",
        "This card changed. Look again.",
      );
      const stale = yield* Effect.flip(chat.act(rhea, tap(before)));
      assert.deepInclude(stale, {
        reason: "widget_changed",
        message: "This card changed. Look again.",
      });
      assert.notStrictEqual(yield* taskStage(first.id), "done");
      assert.notStrictEqual(yield* taskStage(second.id), "done");
      // Who may answer stays: a revise that would make it a draft review is refused.
      assert.propertyVal(
        yield* Effect.flip(
          asks.revise({
            orgId,
            askId: asked.askId,
            render: () => ({ ...card(second)(), extras: { draft: "Two shoots." } }),
          }),
        ),
        "reason",
        "invalid_state",
      );
      // An ask's card changes only through its ask.
      assert.propertyVal(
        yield* Effect.flip(
          chat.reviseChoice({
            orgId,
            widgetId: after.widgetId,
            expectedRevision: after.revision,
            state: {
              question: "Done with everything?",
              detail: "Changed behind the ask.",
              options: decode(after.state).options,
            },
            rebind: () => Effect.void,
          }),
        ),
        "reason",
        "invalid_state",
      );
      yield* chat.act(rhea, tap(after));
      assert.strictEqual(yield* taskStage(second.id), "done");
      assert.notStrictEqual(yield* taskStage(first.id), "done");
      // An ended card is not revised; an agent's ask never is.
      assert.propertyVal(
        yield* Effect.flip(asks.revise({ orgId, askId: asked.askId, render: card(first) })),
        "reason",
        "widget_changed",
      );
      const agents = yield* open({ clientId: "agents-own" });
      assert.propertyVal(
        yield* Effect.flip(asks.revise({ orgId, askId: agents.askId, render: card(first) })),
        "reason",
        "not_allowed",
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "a tap's checked value reaches its card's action, and only a card with an action takes one",
  () =>
    Effect.gen(function* () {
      const { asks, chat, direct } = yield* seed();
      const done = yield* markDone(
        yield* addTask(orgId, rhea.personId, { title: "Send the Juniper quote" }),
      );
      const seen: Array<unknown> = [];
      yield* chat.attachChoiceAnswers((input) =>
        Effect.sync(() => {
          seen.push(input.checkedSent);
          return { title: "Done", text: "Marked done." };
        }),
      );
      const checkedSent = { tryId: "try-1", at: "2026-11-27T11:00:00.000Z" };
      const withAction = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        about: [],
        clientId: "with-action",
        render: () => ({
          question: "Done with the Juniper quote?",
          options: [{ label: "Done" }, { label: "Not yet" }],
          plans: [done],
        }),
      });
      const plain = yield* avalonCard(asks, { to: rhea.personId, clientId: "plain" });
      const plainCard = (yield* asks.read(plain.askId, [rhea])).widget;
      assert.propertyVal(
        yield* Effect.flip(chat.act(rhea, { ...tap(plainCard), checkedSent })),
        "reason",
        "invalid_state",
      );
      assert.isNull((yield* asks.read(plain.askId, [rhea])).widget.closedAt);
      const card = (yield* asks.read(withAction.askId, [rhea])).widget;
      yield* chat.act(rhea, { ...tap(card), checkedSent });
      assert.deepStrictEqual(seen, [checkedSent]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "no avalon_ask input reaches a host door, and a turn that read outside text replaces, closes or answers no host-made card",
  () =>
    Effect.gen(function* () {
      const { asks, sql, direct } = yield* seed();
      const hostCard = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        about: ["P-12"],
        clientId: "host-card",
        render: () => ({
          question: "Keep the P-12 slot?",
          options: [{ label: "Keep" }, { label: "Let go" }],
        }),
      });
      const lead = yield* askTurn("Keep P-12?", direct.chatId, rhea);
      const call = (input: Parameters<typeof askQuestion>[2]) =>
        inAskTurn(lead, "avalon_ask", input, (turn, here) => askQuestion(turn, here, input));
      yield* markOutside(lead, "mail:test");
      // Asking Rhea here on the same key stands beside the host's card.
      const own = yield* call({
        question: "Which day for P-12?",
        answers: [{ label: "Monday" }, { label: "Tuesday" }],
        about: ["P-12"],
      });
      assert.isNull((yield* asks.read(hostCard.askId, [rhea])).widget.closedAt);
      assert.strictEqual(
        (yield* call({ close: hostCard.askId }).pipe(Effect.flip)).message,
        "No open ask of yours matches; use an id from Waiting.",
      );
      assert.strictEqual(
        (yield* call({ close: hostCard.askId, answer: "Keep" }).pipe(Effect.flip)).reason,
        "not_allowed",
      );
      assert.isNull((yield* asks.read(hostCard.askId, [rhea])).widget.closedAt);
      // Whatever avalon_ask is given, it opens an agent's ask to one person, never an owners' card
      // without a money plan, and never one with no asking chat.
      assert.deepStrictEqual(
        yield* sql`SELECT ask_id AS "askId", json_extract(request_key, '$[0]') AS source,
            recipient, asker_chat_id AS "askerChatId" FROM avalon_asks WHERE ask_id = ${own.askId}`,
        [{ askId: own.askId, source: "agent", recipient: "person", askerChatId: direct.chatId }],
      );
      assert.propertyVal(
        yield* Effect.flip(
          asks.revise({
            orgId,
            askId: own.askId,
            render: () => ({ question: "?", options: [{ label: "A" }, { label: "B" }] }),
          }),
        ),
        "reason",
        "not_allowed",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a tap that fails after its write leaves nothing behind", () =>
  Effect.gen(function* () {
    const { chat, hosted, direct, sql } = yield* seed();
    const task = yield* addTask(orgId, rhea.personId, { title: "Finish the Lumen follow-up" });
    const { askId } = yield* hosted({
      askerChatId: direct.chatId,
      to: rhea.personId,
      about: [task],
      question: "Is the follow-up done?",
      options: [{ label: "Done" }, { label: "Not yet" }],
      plans: [yield* markDone(task)],
    });
    const { widget } = yield* chat.readAsk([rhea], askId);
    const snapshot = Effect.all([
      sql`SELECT COUNT(*) AS n FROM avalon_engine_changes WHERE org_id = ${orgId}`,
      sql`SELECT ending FROM avalon_asks WHERE org_id = ${orgId} AND ask_id = ${askId}`,
      sql`SELECT option_id, ran_message_id FROM avalon_card_plans WHERE widget_id = ${widget.widgetId}`,
      sql`SELECT revision, closed_at FROM avalon_widgets WHERE widget_id = ${widget.widgetId}`,
      sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId} ORDER BY message_id`,
    ]);
    const before = yield* snapshot;
    yield* sql`CREATE TRIGGER refuse_close BEFORE UPDATE OF closed_at ON avalon_widgets
      WHEN NEW.closed_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'forced failure'); END`;
    yield* Effect.exit(chat.act([rhea], { ...tap(widget), clientActionId: "fails" }));
    assert.deepStrictEqual(yield* snapshot, before);
    assert.strictEqual(yield* taskStage(task), "open");
    yield* sql`DROP TRIGGER refuse_close`;
    yield* chat.act([rhea], { ...tap(widget), clientActionId: "works" });
    assert.strictEqual(yield* taskStage(task), "done");
  }).pipe(Effect.provide(layer)),
);

it.effect("a host card's tap acts once from two windows, and does nothing once ended", () =>
  Effect.gen(function* () {
    const { asks, chat, direct, sql } = yield* seed();
    const ran: Array<string> = [];
    yield* chat.attachChoiceAnswers((input) =>
      Effect.sync(() => {
        ran.push(input.plan?.kind ?? "none");
        return { title: "Done", text: "Marked done." };
      }),
    );
    const task = Effect.fnUntraced(function* (title: string) {
      return { title, done: yield* markDone(yield* addTask(orgId, rhea.personId, { title })) };
    });
    const doneCard = (row: Effect.Success<ReturnType<typeof task>>, clientId: string) =>
      asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        about: [],
        clientId,
        render: () => ({
          question: `Done with ${row.title}?`,
          options: [{ label: "Done" }, { label: "Not yet" }],
          plans: [row.done],
        }),
      });
    const first = yield* task("Call Tidewater Freight");
    const once = yield* doneCard(first, "once");
    const card = (yield* asks.read(once.askId, [rhea])).widget;
    yield* chat.act(rhea, { ...tap(card), clientActionId: "window-1" });
    assert.propertyVal(
      yield* Effect.flip(chat.act(rhea, { ...tap(card), clientActionId: "window-2" })),
      "reason",
      "widget_changed",
    );
    assert.deepStrictEqual(ran, ["space_act"]);
    const second = yield* task("Call Juniper");
    const late = yield* doneCard(second, "late");
    const lateCard = (yield* asks.read(late.askId, [rhea])).widget;
    const [times] = yield* sql<{ expires: number }>`SELECT expires_at AS expires FROM avalon_asks
      WHERE ask_id = ${late.askId}`;
    yield* asks.expire(orgId, times!.expires);
    assert.propertyVal(
      yield* Effect.flip(chat.act(rhea, tap(lateCard))),
      "reason",
      "widget_changed",
    );
    assert.deepStrictEqual(ran, ["space_act"]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a host-made card carries any catalogue action with no draw; an agent's ask keeps today's kinds and its draw",
  () =>
    Effect.gen(function* () {
      const { asks, chat, open, sql } = yield* seed();
      const done = yield* markDone(yield* addTask(orgId, rhea.personId, { title: "Pack" }));
      // Avalon's own card on a bank's mail: sealed by the host, no draw, protected, to the owners.
      const alertCard = () => ({
        question: "Record this from Juniper Bank?",
        options: [{ label: "Record" }, { label: "Keep it" }],
        plans: [{ plan: payment, label: "Record", line: "Record 2.00 USD received" }],
      });
      const hosted = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        to: { level: "owner" },
        about: [],
        clientId: "alert",
        render: alertCard,
      });
      const { widget } = yield* asks.read(hosted.askId, [meera]);
      assert.deepStrictEqual(
        decode(widget.state).options.map(({ label, action }) => ({ label, action })),
        [
          { label: "Record", action: { line: "Record 2.00 USD received" } },
          { label: "Keep it", action: undefined },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT protected FROM avalon_asks WHERE ask_id = ${hosted.askId}`,
        [{ protected: 1 }],
      );
      // Its default buttons state what the tap will do, as explicit ones do, on every client.
      assert.deepStrictEqual(
        (decode(widget.state).blocks as { buttons: ReadonlyArray<unknown> }).buttons,
        [
          {
            id: "option-1",
            label: "Record",
            does: { action: "bills.duplicate" },
            line: "Record 2.00 USD received",
            protected: true,
          },
          { id: "option-2", label: "Keep it", does: "answer" },
        ],
      );
      // Zoya can't tap it; Meera's tap reaches the catalogue's own check, which finds no such mail
      // waiting: nothing is recorded, and the card closes saying so.
      assert.propertyVal(yield* Effect.flip(chat.act([zoya], tap(widget))), "reason", "not_found");
      assert.propertyVal(
        yield* Effect.flip(chat.act([meera], tap(widget))),
        "reason",
        "widget_changed",
      );
      assert.isNotNull((yield* asks.read(hosted.askId, [meera])).widget.closedAt);
      // The same plan from an agent's ask: refused, as today.
      assert.propertyVal(
        yield* Effect.flip(
          open({
            clientId: "agent-alert",
            to: rhea.personId,
            question: "Record this from Juniper Bank?",
            options: [{ label: "Record" }, { label: "Keep it" }],
            plans: [{ plan: payment, label: "Record", line: "Record it" }],
          }),
        ),
        "message",
        "This action can't run from an ask.",
      );
      // A host plan drawn by another agent, or a kind the catalogue doesn't hold, is refused.
      // The mail-rule card stays its own card type, so its plan is never an ask's.
      const mailRule = {
        kind: "mail_rule" as const,
        personId: rhea.personId,
        shown: {
          mailbox: { connectionId: "mail-1", label: "Tidewater Freight billing" },
          lead: { agentId, name: "Finance" },
          contentSha256: "0".repeat(64),
          monthlyCap: 20,
          expiresAt: 1,
        },
      };
      for (const plan of [
        { ...done.plan, draw: { ...done.plan.draw, agentId: "someone-else" } },
        mailRule,
      ])
        assert.propertyVal(
          yield* Effect.flip(
            asks.open({
              source: "host",
              orgId,
              agentId,
              to: rhea.personId,
              about: [],
              clientId: `refused-${plan.kind}`,
              render: () => ({
                question: "Go ahead?",
                options: [{ label: "Yes" }, { label: "No" }],
                plans: [{ plan, label: "Yes", line: "Do it" }],
              }),
            }),
          ),
          "message",
          "This action can't run from an ask.",
        );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "an ended owners' ask is only a receipt to a co-owner outside its chat: who answered and when, never the words",
  () =>
    Effect.gen(function* () {
      const { chat, asks, hosted } = yield* seed();
      const teammate = yield* chat.createDirect(zoya, { orgId, agentId });
      const asked = yield* hosted({
        to: { level: "owner" },
        askerChatId: teammate.chatId,
        options: [{ label: "Record payment" }, { label: "Send a note" }],
        plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
        blocks: {
          v: 1,
          show: [],
          ask: [{ type: "words", id: "words", label: "Note", fallback: "Note" }],
          buttons: [
            {
              id: "option-1",
              label: "Record payment",
              does: { action: "bills.duplicate" },
            },
            { id: "option-2", label: "Send a note", does: "submit" },
          ],
        },
      });
      // Meera, a co-owner not in Rhea's chat, may see the open card.
      const { widget } = yield* asks.read(asked.askId, [meera]);
      assert.isNull(widget.closedAt);
      const note = "Hold it: Juniper owes us for March too.";
      yield* chat.act([rhea], {
        ...tap(widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "option-2", words: note },
      });
      assert.strictEqual(
        decode((yield* asks.read(asked.askId, [rhea])).widget.state).answerWords,
        note,
      );
      const seen = yield* asks.read(asked.askId, [meera]);
      const state = decode(seen.widget.state);
      assert.isNotNull(seen.widget.closedAt);
      assert.notInclude(JSON.stringify(seen.widget.state), "Juniper owes us");
      assert.isUndefined(state.answerWords);
      assert.isNull(state.answer);
      assert.deepStrictEqual(state.decidedBy, { personId: rhea.personId, name: "Rhea" });
      assert.deepStrictEqual(state.outcome, { title: "Answered", text: "Rhea answered it." });
      // Whoever answered it is never told about themselves by name.
      const hers = yield* hosted({
        question: "Which note goes to Juniper?",
        about: [],
        to: { level: "owner" },
        askerChatId: teammate.chatId,
        options: [{ label: "Record payment" }, { label: "Send a note" }],
        plans: [{ plan: payment, label: "Record payment", line: "Record this receipt" }],
        blocks: {
          v: 1,
          show: [],
          ask: [{ type: "words", id: "words", label: "Note", fallback: "Note" }],
          buttons: [
            {
              id: "option-1",
              label: "Record payment",
              does: { action: "bills.duplicate" },
            },
            { id: "option-2", label: "Send a note", does: "submit" },
          ],
        },
      });
      yield* chat.act([meera], {
        ...tap((yield* asks.read(hers.askId, [meera])).widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "option-2", words: "Hold it." },
      });
      assert.deepStrictEqual(decode((yield* asks.read(hers.askId, [meera])).widget.state).outcome, {
        title: "Answered",
        text: "You answered it.",
      });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a host card raised from a turn that read outside text carries its stamp, and reaches no one new",
  () =>
    Effect.gen(function* () {
      const { asks, chat, sql } = yield* seed();
      const stamp = "mail:tidewater";
      const raised = (to: Parameters<AvalonAsks["Service"]["open"]>[0]["to"], clientId: string) =>
        asks.open({
          source: "host",
          orgId,
          agentId,
          askerChatId: groupId,
          to,
          about: [],
          clientId,
          outside: stamp,
          render: () => ({
            question: "Net 30 or net 60 for Tidewater Freight?",
            options: [{ label: "Net 30" }, { label: "Net 60" }],
          }),
        });
      // Zoya is in the team chat it came from: her card carries the stamp to its answer's wake.
      const kept = yield* raised(zoya.personId, "in-chat");
      yield* chat.act(zoya, tap((yield* asks.read(kept.askId, [zoya])).widget));
      assert.strictEqual(
        yield* storedStamp(orgId, hashedEventId("ask", `${orgId}\0ask:${kept.askId}:answered`)),
        stamp,
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${groupId}
          AND person_id = ${rhea.personId} AND left_at IS NULL`,
        1,
      );
      assert.propertyVal(
        yield* Effect.flip(raised({ level: "owner" }, "refused-owners")),
        "message",
        "No question was sent. Send the owner what is asked with avalon_relay instead: it goes on the tap of whoever asked you.",
      );
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE chat_id = ${groupId}
        AND person_id = ${arjun.personId}`;
      assert.propertyVal(
        yield* Effect.flip(raised(arjun.personId, "refused-left")),
        "message",
        "No question was sent: they aren't in this chat. Send them what is asked with avalon_relay instead: it goes on the tap of whoever asked you.",
      );
      // Avalon's own card comes from no turn and no chat: a stamp on one is refused, not unchecked.
      assert.propertyVal(
        yield* Effect.flip(
          asks.open({
            source: "host",
            orgId,
            agentId,
            to: zoya.personId,
            about: [],
            clientId: "avalon-stamped",
            outside: stamp,
            render: () => ({
              question: "Net 30 or net 60 for Tidewater Freight?",
              options: [{ label: "Net 30" }, { label: "Net 60" }],
            }),
          }),
        ),
        "message",
        "No question was sent: no chat asked for this, so there is nobody to ask back. Don't retry it.",
      );
      assert.deepStrictEqual(
        yield* sql`SELECT ask_id AS "askId" FROM avalon_asks ORDER BY serial`,
        [{ askId: kept.askId }],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a Done on a card Avalon asked wakes no agent, not even the one holding the task", () =>
  Effect.gen(function* () {
    const { asks, chat, sql } = yield* seed();
    const id = yield* addTask(orgId, rhea.personId, {
      title: "Chase the Meridian Reefers deposit",
      ownerId: agentId,
    });
    const done = yield* markDone(id);
    const before = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_events
        WHERE org_id = ${orgId}`;
    const asked = yield* asks.open({
      source: "host",
      orgId,
      agentId,
      to: rhea.personId,
      about: [id],
      clientId: "avalon-done",
      render: () => ({
        question: "Is the private Meridian Reefers deposit chase done?",
        options: [{ label: "Done" }, { label: "Not yet" }],
        plans: [done],
      }),
    });
    yield* chat.act(rhea, tap((yield* asks.read(asked.askId, [rhea])).widget));
    const woken = yield* sql<{ tag: string; agent: string; json: string }>`SELECT tag,
          agent_id AS agent, json FROM avalon_events WHERE org_id = ${orgId}
        ORDER BY rowid LIMIT -1 OFFSET ${before[0]!.n}`;
    assert.deepStrictEqual(
      woken.map(({ tag, agent }) => ({ tag, agent })),
      [],
    );
    assert.strictEqual(yield* taskStage(id), "done");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "ask ids reveal no count, and a hidden card's dismissal answers no agent as if it existed",
  () =>
    Effect.gen(function* () {
      const { asks, chat, open, sql } = yield* seed();
      const first = yield* open({ clientId: "first" });
      const hidden = yield* avalonCard(asks, { about: ["P-20"], clientId: "hidden" });
      const second = yield* open({ clientId: "second" });
      for (const { askId } of [first, hidden, second]) {
        assert.match(askId, /^ASK-[0-9A-Z]{5}$/);
        assert.notMatch(askId, /^ASK-\d+$/);
      }
      assert.strictEqual(new Set([first.askId, hidden.askId, second.askId]).size, 3);
      // Zoya dismisses Avalon's own card about P-20: an agent's ask about P-20 is asked as usual.
      const { widget } = yield* asks.read(hidden.askId, [zoya]);
      yield* chat.act(zoya, { ...tap(widget), actionId: AVALON_CHOICE_DISMISS_ACTION });
      assert.deepStrictEqual(
        yield* sql`SELECT ending FROM avalon_asks WHERE ask_id = ${hidden.askId}`,
        [{ ending: "answered" }],
      );
      const after = yield* open({ clientId: "after", about: ["P-20"] });
      assert.notStrictEqual(after.askId, hidden.askId);
      // Existing ids keep working: an old sequential id still reads.
      yield* sql`UPDATE avalon_asks SET ask_id = 'ASK-1' WHERE ask_id = ${first.askId}`;
      yield* sql`UPDATE avalon_widgets SET state_json = json_set(state_json, '$.askId', 'ASK-1')
        WHERE widget_id = (SELECT widget_id FROM avalon_asks WHERE ask_id = 'ASK-1')`;
      assert.strictEqual((yield* asks.read("ASK-1", [zoya])).askId, "ASK-1");
    }).pipe(Effect.provide(layer)),
);

it.effect("a host-made ask may state its own expiry, however far ahead; an agent's may not", () =>
  Effect.gen(function* () {
    const { asks, open, sql } = yield* seed();
    const lasting = (expiresAt: number, clientId: string) =>
      asks.open({
        source: "host",
        orgId,
        agentId,
        to: zoya.personId,
        about: [],
        clientId,
        expiresAt,
        render: () => ({
          question: "Is the Juniper invoice still owed?",
          options: [{ label: "Yes" }, { label: "No" }],
        }),
      });
    const expiry = (askId: string) =>
      sql<{ expires: number }>`SELECT expires_at AS expires FROM avalon_asks
          WHERE ask_id = ${askId}`.pipe(Effect.map((rows) => rows[0]!.expires));
    // Shorter than due + 7 days, and longer, both hold as stated.
    const short = yield* lasting(started + 2 * DAY_MS, "short");
    const long = yield* lasting(started + 30 * DAY_MS, "long");
    assert.strictEqual(yield* expiry(short.askId), started + 2 * DAY_MS);
    assert.strictEqual(yield* expiry(long.askId), started + 30 * DAY_MS);
    assert.strictEqual(yield* asks.expire(orgId, started + 2 * DAY_MS), 1);
    assert.isNotNull((yield* asks.read(short.askId, [zoya])).widget.closedAt);
    assert.isNull((yield* asks.read(long.askId, [zoya])).widget.closedAt);
    // Past the 30 days once refused, it holds as stated too.
    const longer = yield* lasting(started + 90 * DAY_MS, "longer");
    assert.strictEqual(yield* expiry(longer.askId), started + 90 * DAY_MS);
    // Already over: refused, nothing asked.
    assert.propertyVal(yield* Effect.flip(lasting(started, "over")), "reason", "invalid_state");
    // An agent's ask keeps its own life: a stated expiry is refused.
    assert.propertyVal(
      yield* Effect.flip(open({ clientId: "agent-life", expiresAt: started + DAY_MS } as never)),
      "reason",
      "invalid_state",
    );
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_asks`, 3);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a tap refused because its record changed ends the ask as nothing done, never as no longer needed",
  () =>
    Effect.gen(function* () {
      const { asks, chat, sql } = yield* seed();
      const task = Effect.fnUntraced(function* (title: string) {
        const id = yield* addTask(orgId, rhea.personId, { title });
        return { id, title, done: yield* markDone(id) };
      });
      const harbor = yield* task("Book the Harbor Ice Works pickup");
      const juniper = yield* task("Book the Juniper pickup");
      // Asked from Zoya's chat for Rhea, so the asking chat has a line and the agent a lane.
      const askingChat = yield* chat.createDirect(zoya, { orgId, agentId });
      const card = (row: typeof harbor, about: ReadonlyArray<string>, clientId: string) =>
        asks.open({
          source: "host",
          orgId,
          agentId,
          askerChatId: askingChat.chatId,
          to: rhea.personId,
          about,
          clientId,
          render: () => ({
            question: `Done with ${row.title}?`,
            options: [{ label: "Done" }, { label: "Not yet" }],
            plans: [row.done],
          }),
        });
      const stale = yield* card(harbor, [], "stale");
      const mooted = yield* card(juniper, [juniper.id], "mooted");
      yield* writeAs(orgId, rhea.personId, [
        { do: "edit", id: harbor.id, with: { what: "Book the Harbor Ice Works pickup early" } },
      ]);
      const refused = yield* Effect.flip(
        chat.act(rhea, tap((yield* asks.read(stale.askId, [rhea])).widget)),
      );
      assert.propertyVal(refused, "reason", "widget_changed");
      yield* asks.moot({ orgId, reason: { kind: "record", key: juniper.id, state: "done" } });
      // The card.
      const outcome = decode((yield* asks.read(stale.askId, [rhea])).widget.state).outcome;
      assert.strictEqual(outcome?.title, "Nothing was done");
      assert.strictEqual(outcome?.refused, true);
      assert.strictEqual(yield* taskStage(harbor.id), "open");
      // The asking chat's line: a stale tap is marked as such; a moot is not.
      const ended = (askId: string) =>
        sql<{ ended: string | null }>`SELECT json_extract(ask_ref_json, '$.ended') AS ended
          FROM avalon_messages WHERE chat_id = ${askingChat.chatId}
            AND message_id = ${`${STORED_ID.askRef}${orgId}:${askId}`}`.pipe(
          Effect.map((rows) => JSON.parse(rows[0]!.ended!) as Record<string, unknown>),
        );
      assert.include(yield* ended(stale.askId), { ending: "moot", stale: true });
      assert.notProperty(yield* ended(mooted.askId), "stale");
      // The asking agent: its own event, in its home lane and the asking chat's, and its own words.
      const told = yield* sql<{ key: string }>`SELECT dedupe_key AS key FROM avalon_events
        WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${stale.askId}:%`} ORDER BY rowid`;
      assert.deepStrictEqual(
        told.map(({ key }) => key),
        [`ask:${stale.askId}:stale`, `ask:${stale.askId}:stale:receipt`],
      );
      const home = (yield* asks.read(stale.askId, [rhea])).chatId;
      const words = (askId: string, chatId: typeof home, ending: "stale" | "moot") =>
        askTurnText({ orgId, agentId, askId, chatId, ending }).pipe(
          Effect.map((text) => text?.replace(askId, "ASK-?")),
        );
      assert.notStrictEqual(
        yield* words(stale.askId, home, "stale"),
        yield* words(mooted.askId, home, "moot"),
      );
      assert.notStrictEqual(
        yield* words(stale.askId, askingChat.chatId, "stale"),
        yield* words(mooted.askId, askingChat.chatId, "moot"),
      );
      assert.include(
        (yield* words(stale.askId, home, "stale")) ?? "",
        "nothing was done: it changed before the tap",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "an agent's own ask with a Done on a task a person closes ends moot, and its agent is told",
  () =>
    Effect.gen(function* () {
      const { open, chat, sql } = yield* seed();
      const id = yield* addTask(orgId, rhea.personId, { title: "Chase the deposit" });
      const done = yield* markDone(id);
      const asked = yield* open({
        to: rhea.personId,
        about: [id],
        question: "Is the deposit chase done?",
        options: [{ label: "Done" }, { label: "Not yet" }],
        plans: [done],
      });
      yield* writeAs(orgId, rhea.personId, [{ do: "move", id, by: "finish" }]);
      yield* closeAboutDone(orgId, chat);
      const [ask] = yield* sql<{ ending: string | null }>`SELECT ending FROM avalon_asks
      WHERE ask_id = ${asked.askId}`;
      const told = yield* sql<{ key: string }>`SELECT dedupe_key AS key FROM avalon_events
      WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${asked.askId}:%`} ORDER BY rowid`;
      assert.deepStrictEqual(
        { ending: ask?.ending, told: told.map((one) => one.key.split(":").slice(2).join(":")) },
        { ending: "moot", told: ["moot", "moot:receipt"] },
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("a hold-the-merge relay waits for attention but does not open an agent question", () =>
  Effect.gen(function* () {
    const { chat, direct, repo, sql } = yield* seed();
    yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, thread_id, model, started_at, status, event_ids)
      VALUES (${orgId}, ${agentId}, ${wakeupId}, ${threadId}, 'test', ${started}, 'running', '[]')`;
    const wake = {
      orgId,
      agentId,
      chatId: direct.chatId,
      startedAt: started,
      threadId,
      wakeupId,
    };
    for (const [id, body] of [
      ["hold-merge", "Hold the merge until the build is green."],
      ["hold-merge-request", "Can you hold the merge until the build is green?"],
    ] as const) {
      yield* chat.notice({
        messageId: AvalonMessageId.make(id),
        orgId,
        chatId: direct.chatId,
        from: agentId,
        audience: "chat",
        waitingFor: rhea.personId,
        relay: { kind: "sent_by", agentId, personId: zoya.personId },
        body,
      });
      assert.isUndefined(yield* flagTextQuestion(wake));
    }
    assert.lengthOf(yield* repo.listOpenWaiting(rhea), 2);
    const section = openQuestionsSection({ ...wake, ownerOnly: true, now: started });
    assert.isUndefined(yield* section);
    yield* chat.notice({
      messageId: AvalonMessageId.make("review-when"),
      orgId,
      chatId: direct.chatId,
      from: agentId,
      audience: "chat",
      body: "When should the review begin?",
      sourceWakeupId: wake.wakeupId,
    });
    assert.isDefined(yield* flagTextQuestion(wake));
    assert.include((yield* section)?.body, "When should the review begin?");
  }).pipe(Effect.provide(layer)),
);

it.effect("an ask without choices can be answered in the person's own words", () =>
  Effect.gen(function* () {
    const { chat, direct, asks } = yield* seed();
    const lead = yield* askTurn("Set the review date", direct.chatId, rhea);
    const input = { question: "When should the review happen?" };
    const opened = yield* inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
      askQuestion(turn, chatId, input),
    );
    assert.deepStrictEqual(opened.buttons, ["Reply"]);
    const { widget } = yield* asks.read(opened.askId, [rhea]);
    const card = decode(widget.state);
    assert.deepStrictEqual(decodeAvalonAskBlocks(card.blocks)?.ask, [
      { type: "words", id: "words", label: "Your answer", fallback: "Reply in your own words." },
    ]);
    const submit = (words?: string) =>
      chat.act([rhea], {
        ...tap(widget),
        actionId: AVALON_ASK_SUBMIT_ACTION,
        value: { button: "option-1", ...(words === undefined ? {} : { words }) },
      });
    assert.propertyVal(yield* submit().pipe(Effect.flip), "reason", "invalid_state");
    assert.isNull((yield* asks.read(opened.askId, [rhea])).widget.closedAt);
    yield* submit("Thursday morning.");
    assert.propertyVal(
      decode((yield* asks.read(opened.askId, [rhea])).widget.state),
      "answerWords",
      "Thursday morning.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "work approval from a group posts in the group, accepts only the named person, and rejects words for actions",
  () =>
    Effect.gen(function* () {
      const { chat, asks, open, queue } = yield* seed();
      // 1. Plain work approval via avalon_ask with `to` omitted defaults to the asker (Zoya) and lands in the group.
      const lead = yield* askTurn("Can we ship this banner?", groupId, zoya);
      const input = {
        question: "Approve launch banner?",
        answers: [{ label: "Approve" }, { label: "Request changes" }],
      };
      const opened = yield* inAskTurn(lead, "avalon_ask", input, (turn, chatId) =>
        askQuestion(turn, chatId, input),
      );
      assert.strictEqual(opened.to, "Zoya");
      assert.strictEqual(opened.where, "Team chat");
      assert.include(opened.note, "posted in Team chat");
      const history = yield* chat.history([arjun], { chatId: groupId, beforeSeq: 100, limit: 20 });
      const groupWidget = history.widgets.find((w) => decode(w.state).askId === opened.askId);
      assert.isDefined(groupWidget);
      assert.strictEqual(groupWidget!.chatId, groupId);
      assert.deepStrictEqual(decode(groupWidget!.state).addressedTo, {
        kind: "person",
        personId: zoya.personId,
      });
      // openAskLines shows the group card's question in the group.
      const openLines = yield* openAskLines({ orgId, agentId, chatId: groupId });
      assert.isTrue(
        openLines.some(
          (line) => line.includes(opened.askId) && line.includes("Approve launch banner"),
        ),
      );
      // Another member in the group cannot tap Zoya's card.
      assert.propertyVal(
        yield* Effect.flip(chat.act([arjun], tap(groupWidget!))),
        "reason",
        "not_allowed",
      );
      // Zoya's tap succeeds and wakes the agent in the group with her answer.
      yield* chat.act([zoya], tap(groupWidget!));
      const text = yield* askTurnText({
        orgId,
        agentId,
        askId: opened.askId,
        chatId: groupId,
        ending: "answered",
      });
      assert.include(text ?? "", 'Zoya answered "Approve launch banner?": Approve.');
      yield* queue.finish({ orgId, wakeupId: lead.wakeupId, status: "completed" });

      // 2. A Done on a shared task from the group also lands in the group,
      // executes on tap, and refuses words.
      const task = yield* addTask(orgId, rhea.personId, {
        title: "Ship launch banner",
        also: { shared: "yes" },
      });
      const done = yield* markDone(task);
      const doneAsk = yield* open({
        clientId: "s12-group-done",
        askerChatId: groupId,
        to: rhea.personId,
        about: [task],
        question: "Mark Ship launch banner done?",
        options: [{ label: "Done" }, { label: "Not yet" }],
        plans: [done],
      });
      const doneCard = yield* asks.read(doneAsk.askId, [rhea]);
      assert.strictEqual(doneCard.chatId, groupId);
      assert.propertyVal(
        yield* Effect.flip(chat.act([arjun], tap(doneCard.widget))),
        "reason",
        "not_allowed",
      );
      assert.propertyVal(
        yield* Effect.flip(
          asks.answer({
            orgId,
            agentId,
            askId: doneAsk.askId,
            personId: rhea.personId,
            button: "option-1",
            via: "words",
            wakeupId,
            words: "Done",
          }),
        ),
        "reason",
        "not_allowed",
      );
      yield* chat.act([rhea], tap(doneCard.widget));
      assert.strictEqual(yield* taskStage(task), "done");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "two owners on a group owners card: posts in an owners-only group, first tap wins and the second sees Already answered by <name>",
  () =>
    Effect.gen(function* () {
      const { chat, asks, repo } = yield* seed();
      const ownersGroup = AvalonChatId.make("owners-only-group");
      yield* repo.createChat({
        orgId,
        chatId: ownersGroup,
        kind: "team_group",
        title: "Owners room",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const principal of [rhea, meera, { _tag: "agent", agentId } as const]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: ownersGroup,
          memberId: AvalonMemberId.make(`owners:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const opened = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: ownersGroup,
        to: { level: "owner" },
        about: [],
        clientId: "s12-owners-group",
        render: () => ({
          question: "Approve the Q4 release checklist?",
          options: [{ label: "Approve" }, { label: "Needs work" }],
        }),
      });
      const history = yield* chat.history([rhea], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      const widget = history.widgets.find((w) => decode(w.state).askId === opened.askId);
      assert.isDefined(widget);
      assert.strictEqual(widget!.chatId, ownersGroup);
      assert.deepStrictEqual(decode(widget!.state).addressedTo, { kind: "owner_level" });
      // Teammate outside the owners group cannot tap an owners card.
      assert.propertyVal(
        yield* Effect.flip(chat.act([arjun], tap(widget!))),
        "reason",
        "not_found",
      );
      // Meera taps first and wins.
      yield* chat.act([meera], tap(widget!));
      assert.deepStrictEqual(
        decode((yield* asks.read(opened.askId, [rhea])).widget.state).decidedBy,
        {
          personId: meera.personId,
          name: "Meera",
        },
      );
      // Rhea taps second on the stale revision and sees who answered.
      const second = yield* Effect.flip(chat.act([rhea], tap(widget!)));
      assert.propertyVal(second, "reason", "widget_changed");
      assert.propertyVal(second, "message", "Already answered by Meera.");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a payment card from group work goes to the owner's private chat and the group line carries no amount",
  () =>
    Effect.gen(function* () {
      const { chat, asks, direct, hosted } = yield* seed();
      const opened = yield* hosted({
        clientId: "s12-group-payment",
        askerChatId: groupId,
        to: { level: "owner" },
        question: "Record 400 USD payment to Juniper?",
        plans: [
          {
            plan: payment,
            label: "Record payment",
            line: "Record 400.00 USD",
          },
        ],
      });
      const { chatId, widget } = yield* asks.read(opened.askId, [rhea]);
      assert.strictEqual(chatId, direct.chatId);
      assert.notStrictEqual(chatId, groupId);
      // Group has no payment widget — only a reference line naming the decision with no amount.
      const history = yield* chat.history([arjun], { chatId: groupId, beforeSeq: 100, limit: 20 });
      assert.isEmpty(history.widgets);
      assert.deepStrictEqual(
        history.messages.map((m) => m.body),
        ["Finance asked the owners to decide a payment."],
      );
      for (const secret of ["400", "40000", "USD", "Juniper"])
        assert.notInclude(JSON.stringify(history.messages), secret);
      // Words never answer a payment card.
      assert.propertyVal(
        yield* Effect.flip(
          asks.answer({
            orgId,
            agentId,
            askId: opened.askId,
            personId: rhea.personId,
            button: "option-1",
            via: "words",
            wakeupId,
            words: "Record payment",
          }),
        ),
        "reason",
        "not_allowed",
      );
      assert.isNull(widget.closedAt);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a draft quote card with a price asked from group work stays posted once in the group and is withheld as a figure-free system notice from the no-money member",
  () =>
    Effect.gen(function* () {
      const { chat, asks } = yield* seed();
      const opened = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: { level: "owner" },
        about: [],
        clientId: "group-draft-quote-price",
        render: () => ({
          question: "Approve quote for Juniper ($18,500)?",
          detail: "Two refrigerated shipments, $18,500 total, net 30.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Quote for Juniper: $18,500, net 30." },
        }),
      });
      const { chatId, widget } = yield* asks.read(opened.askId, [rhea]);
      assert.strictEqual(chatId, groupId);
      const rheaHistory = yield* chat.history([rhea], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isTrue(rheaHistory.widgets.some((w) => decode(w.state).askId === opened.askId));

      const arjunHistory = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isEmpty(arjunHistory.widgets);
      assert.deepStrictEqual(
        arjunHistory.messages.map((m) => ({
          author: m.author._tag,
          kind: m.kind,
          body: m.body,
          widgetId: m.widgetId,
        })),
        [
          {
            author: "system",
            kind: "system",
            body: "Finance asked the owners a question.",
            widgetId: null,
          },
        ],
      );
      for (const secret of ["18,500", "Juniper", "net 30", "Approve", "Changes first"]) {
        assert.notInclude(JSON.stringify(arjunHistory), secret);
      }
      assert.isNull(widget.closedAt);

      // Chat-list preview and Waiting on you carry none of the withheld draft card.
      const inbox = yield* Stream.runHead(chat.subscribeChats([arjun], {}));
      assert.isTrue(Option.isSome(inbox) && inbox.value._tag === "snapshot");
      if (Option.isSome(inbox) && inbox.value._tag === "snapshot") {
        const row = inbox.value.chats.find((c) => c.chatId === groupId);
        assert.strictEqual(row?.lastMessage?.body, "Finance asked the owners a question.");
        for (const secret of ["18,500", "Juniper", "net 30", "Approve"]) {
          assert.notInclude(JSON.stringify(inbox.value), secret);
        }
      }
      assert.isEmpty(yield* asks.waiting(arjun));

      // Even after Rhea taps Approve, Arjun's history and inbox preview still hide the tap and figure.
      yield* chat.act([rhea], tap(widget));
      const arjunAfterTap = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isEmpty(arjunAfterTap.widgets);
      assert.isEmpty(arjunAfterTap.messages.filter((m) => m.kind === "widget_action"));
      for (const secret of ["18,500", "Juniper", "net 30", "Approve"]) {
        assert.notInclude(JSON.stringify(arjunAfterTap), secret);
      }
      const inboxAfterTap = yield* Stream.runHead(chat.subscribeChats([arjun], {}));
      if (Option.isSome(inboxAfterTap) && inboxAfterTap.value._tag === "snapshot") {
        const row = inboxAfterTap.value.chats.find((c) => c.chatId === groupId);
        assert.strictEqual(row?.lastMessage?.body, "Finance asked the owners a question.");
        assert.notInclude(JSON.stringify(inboxAfterTap.value), "18,500");
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "enforces read-time card visibility across draftDoc, owner_level, priced plain asks, private tasks, and revise",
  () =>
    Effect.gen(function* () {
      const { chat, asks, open } = yield* seed();

      // 1. draftDoc card from mixed group stays posted once in group, withheld from Arjun.
      const draftDocAsk = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: { level: "owner" },
        about: [],
        clientId: "group-draft-doc",
        render: () => ({
          question: "Approve terms doc for Beacon Logistics?",
          detail: "Retainer $24,000/month, 60-day notice.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draftDoc: { recordId: "doc-77", key: "D-77", version: 1 } },
        }),
      });
      assert.strictEqual((yield* asks.read(draftDocAsk.askId, [rhea])).chatId, groupId);

      // 2. Plain owner_level ask in mixed group stays posted once in group, withheld from Arjun.
      const ownerPlain = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: { level: "owner" },
        about: [],
        clientId: "mixed-owner-plain",
        render: () => ({
          question: "Raise annual retainer to $96,000?",
          options: [{ label: "Yes" }, { label: "No" }],
        }),
      });
      assert.strictEqual((yield* asks.read(ownerPlain.askId, [rhea])).chatId, groupId);

      // 3. Unprotected asks carrying a price or a private task stay posted once in
      // group and are withheld at read time from Arjun.
      const pricedPlain = yield* open({
        clientId: "mixed-priced-plain",
        askerChatId: groupId,
        to: rhea.personId,
        question: "Confirm $14,200 quote for Beacon?",
        options: [{ label: "Yes" }, { label: "No" }],
      });
      assert.strictEqual((yield* asks.read(pricedPlain.askId, [rhea])).chatId, groupId);

      const privateTask = yield* addTask(orgId, rhea.personId, {
        title: "Board compensation review",
        also: { private: "yes" },
      });
      const privateTaskAsk = yield* open({
        clientId: "mixed-private-task",
        askerChatId: groupId,
        to: rhea.personId,
        about: [privateTask],
        question: `Close ${privateTask}?`,
        options: [{ label: "Done" }, { label: "Keep open" }],
        plans: [yield* markDone(privateTask)],
      });
      assert.strictEqual((yield* asks.read(privateTaskAsk.askId, [rhea])).chatId, groupId);

      // 4. Revising a safe group card to add a price immediately withholds it from Arjun at read time.
      const safeGroupAsk = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: rhea.personId,
        about: [],
        clientId: "revise-read-time",
        render: () => ({
          question: "Ready for Tuesday dispatch?",
          options: [{ label: "Yes" }, { label: "No" }],
        }),
      });
      const beforeRevise = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 50,
      });
      assert.isTrue(beforeRevise.widgets.some((w) => decode(w.state).askId === safeGroupAsk.askId));
      yield* asks.revise({
        orgId,
        askId: safeGroupAsk.askId,
        render: () => ({
          question: "Approve $9,900 dispatch fee?",
          options: [{ label: "Yes" }, { label: "No" }],
        }),
      });

      // Arjun's group history has zero widgets and zero leaked figures or private task ids.
      const arjunGroup = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 50,
      });
      assert.isEmpty(arjunGroup.widgets);
      for (const secret of [
        "24,000",
        "96,000",
        "14,200",
        "9,900",
        privateTask,
        "Board compensation",
      ]) {
        assert.notInclude(JSON.stringify(arjunGroup), secret);
      }
      // Rhea (owner) sees all 5 cards in the group.
      const rheaGroup = yield* chat.history([rhea], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 50,
      });
      assert.lengthOf(rheaGroup.widgets, 5);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a non-owner who joins an owners-only group later with showEarlier sees only a figure-free system notice and gets no live widget leaks",
  () =>
    Effect.gen(function* () {
      const { chat, asks, repo } = yield* seed();
      const ownersGroup = AvalonChatId.make("owners-then-member");
      yield* repo.createChat({
        orgId,
        chatId: ownersGroup,
        kind: "team_group",
        title: "Pricing desk",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const principal of [rhea, meera, { _tag: "agent", agentId } as const]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: ownersGroup,
          memberId: AvalonMemberId.make(`otm:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const quote = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: ownersGroup,
        to: { level: "owner" },
        about: [],
        clientId: "owners-group-quote",
        render: () => ({
          question: "Approve $44,000 annual contract?",
          detail: "Rate: $44,000/yr, net 15.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Contract price: $44,000/yr." },
        }),
      });
      assert.strictEqual((yield* asks.read(quote.askId, [rhea])).chatId, ownersGroup);

      // Arjun (no-money member) joins later with showEarlier: true.
      yield* repo.addMember({
        orgId,
        chatId: ownersGroup,
        memberId: AvalonMemberId.make("otm:arjun"),
        principal: { _tag: "person", personId: arjun.personId },
        role: "member",
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
        showEarlier: true,
      });
      const arjunHistory = yield* chat.history([arjun], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isEmpty(arjunHistory.widgets);
      assert.notInclude(JSON.stringify(arjunHistory), "44,000");

      // Even if the older card closes while Arjun is subscribed, the live stream drops the widget.
      const live = yield* Stream.toQueue(chat.subscribe([arjun], { chatId: ownersGroup }), {
        capacity: "unbounded",
      });
      const backlog = yield* Queue.take(live);
      assert.strictEqual(backlog._tag, "backlog");
      if (backlog._tag === "backlog") {
        assert.isEmpty(backlog.widgets);
        assert.notInclude(JSON.stringify(backlog), "44,000");
      }
      yield* asks.endWithCard({
        orgId,
        askId: quote.askId,
        outcome: { title: "Closed", text: "Closed before sharing." },
      });
      yield* chat.send(rhea, {
        chatId: ownersGroup,
        body: "Welcome Arjun",
        clientMessageId: "welcome-arjun",
      });
      let sawWelcome = false;
      for (let i = 0; i < 10 && !sawWelcome; i++) {
        const event = yield* Queue.take(live);
        assert.notStrictEqual(event._tag, "widget");
        assert.notInclude(JSON.stringify(event), "44,000");
        if (event._tag === "message" && event.message.body === "Welcome Arjun") {
          sawWelcome = true;
        }
      }
      assert.isTrue(sawWelcome);

      // A second non-owner joining later with showEarlier sees Welcome Arjun and never the quote.
      yield* repo.addMember({
        orgId,
        chatId: ownersGroup,
        memberId: AvalonMemberId.make("otm:zoya"),
        principal: { _tag: "person", personId: zoya.personId },
        role: "member",
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
        showEarlier: true,
      });
      const zoyaHistory = yield* chat.history([zoya], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      assert.include(
        zoyaHistory.messages.map((m) => m.body),
        "Welcome Arjun",
      );
      assert.isEmpty(zoyaHistory.widgets);
      assert.notInclude(JSON.stringify(zoyaHistory), "44,000");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "an owner's agent asking a non-owner-level person in their own chat posts for that chat (directly and cross-chat)",
  () =>
    Effect.gen(function* () {
      const { asks, chat, repo } = yield* seed();
      const arjunDirect = yield* chat.createDirect(arjun, { orgId, agentId });
      const directAsk = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: arjunDirect.chatId,
        to: arjun.personId,
        about: [],
        clientId: "direct-to-arjun",
        render: () => ({
          question: "Which warehouse bay is free tomorrow?",
          options: [{ label: "West bay" }, { label: "East bay" }],
        }),
      });
      assert.strictEqual((yield* asks.read(directAsk.askId, [arjun])).chatId, arjunDirect.chatId);

      // Cross-chat ask from a group Arjun isn't in posts to Arjun's own chat with forChat.
      const otherGroup = AvalonChatId.make("forchat-other-group");
      yield* repo.createChat({
        orgId,
        chatId: otherGroup,
        kind: "team_group",
        title: "Dispatch desk",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, principal, role] of [
        ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
        ["agent", { _tag: "agent" as const, agentId }, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: otherGroup,
          memberId: AvalonMemberId.make(`fc:${id}`),
          principal,
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const crossChat = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: otherGroup,
        to: arjun.personId,
        about: [],
        clientId: "cross-chat-to-arjun",
        render: () => ({
          question: "Confirm Tuesday pallet count?",
          options: [{ label: "Confirmed" }, { label: "Need more" }],
        }),
      });
      assert.strictEqual((yield* asks.read(crossChat.askId, [arjun])).chatId, arjunDirect.chatId);
      const arjunHistory = yield* chat.history([arjun], {
        chatId: arjunDirect.chatId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isAtLeast(arjunHistory.widgets.length, 2);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "harm 1: when a member joins while an owners-only card is open, its answer wakes the owner-only lane and leaks no figure into the shared room",
  () =>
    Effect.gen(function* () {
      const { asks, chat, direct, repo, sql } = yield* seed();
      const ownersGroup = AvalonChatId.make("harm1-owners-group");
      yield* repo.createChat({
        orgId,
        chatId: ownersGroup,
        kind: "team_group",
        title: "Executive desk",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, principal, role] of [
        ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
        ["meera", { _tag: "person" as const, personId: meera.personId }, "member" as const],
        ["agent", { _tag: "agent" as const, agentId }, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: ownersGroup,
          memberId: AvalonMemberId.make(`h1:${id}`),
          principal,
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const quote = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: ownersGroup,
        to: { level: "owner" },
        about: [],
        clientId: "harm1-quote",
        render: () => ({
          question: "Approve $44,000 cold-chain contract?",
          detail: "Rate: $44,000/yr, net 15.",
          options: [{ label: "Approve" }, { label: "Decline" }],
          extras: { draft: "Contract price: $44,000/yr." },
        }),
      });
      const { widget } = yield* asks.read(quote.askId, [rhea]);
      // Arjun (no-money member) joins while the card is still open.
      yield* repo.addMember({
        orgId,
        chatId: ownersGroup,
        memberId: AvalonMemberId.make("h1:arjun"),
        principal: { _tag: "person", personId: arjun.personId },
        role: "member",
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
      });
      // While open, openAskLines for the now-shared group must not include the figure.
      const lines = yield* openAskLines({ orgId, agentId, chatId: ownersGroup });
      assert.notInclude(lines.join("\n"), "44,000");

      // Rhea answers the card.
      yield* chat.act([rhea], tap(widget));
      // The full answer event must route to Rhea's owner-only direct chat, not the shared group.
      const events = yield* sql<{ key: string; chatId: AvalonChatId }>`
        SELECT dedupe_key AS key, json_extract(json, '$.chatId') AS "chatId"
        FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE ${`ask:${quote.askId}:%`}
        ORDER BY rowid`;
      const fullEvent = events.find((e) => e.key === `ask:${quote.askId}:answered`);
      assert.strictEqual(fullEvent?.chatId, direct.chatId);
      const ownerTurn = yield* askTurnText({
        orgId,
        agentId,
        askId: quote.askId,
        chatId: direct.chatId,
        ending: "answered",
      });
      assert.include(ownerTurn ?? "", "44,000");
      // The shared group's askTurnText must never carry the figure or question text.
      const groupTurn = yield* askTurnText({
        orgId,
        agentId,
        askId: quote.askId,
        chatId: ownersGroup,
        ending: "answered",
      });
      assert.isDefined(groupTurn);
      assert.notInclude(groupTurn!, "44,000");
      assert.notInclude(groupTurn!, "cold-chain");
      assert.include(groupTurn!, "approved");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "harm 2: a demoted co-owner immediately loses sight of owners-only cards on current role, and regains it if promoted back",
  () =>
    Effect.gen(function* () {
      const { asks, chat, repo, sql } = yield* seed();
      const ownersGroup = AvalonChatId.make("harm2-demote-group");
      yield* repo.createChat({
        orgId,
        chatId: ownersGroup,
        kind: "team_group",
        title: "Finance circle",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, principal, role] of [
        ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
        ["meera", { _tag: "person" as const, personId: meera.personId }, "member" as const],
        ["agent", { _tag: "agent" as const, agentId }, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: ownersGroup,
          memberId: AvalonMemberId.make(`h2:${id}`),
          principal,
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      const quote = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: ownersGroup,
        to: { level: "owner" },
        about: [],
        clientId: "harm2-quote",
        render: () => ({
          question: "Approve $52,000 warehouse lease?",
          detail: "Lease rate: $52,000/yr.",
          options: [{ label: "Approve" }, { label: "Decline" }],
          extras: { draft: "Lease terms: $52,000/yr." },
        }),
      });
      // As co-owner, Meera sees the full card.
      const before = yield* chat.history([meera], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isTrue(before.widgets.some((w) => decode(w.state).askId === quote.askId));

      // Demote Meera to member: she immediately cannot read the card on history or asks.read.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
      const after = yield* chat.history([meera], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isEmpty(after.widgets);
      assert.notInclude(JSON.stringify(after), "52,000");
      assert.strictEqual(after.messages[0]?.author._tag, "system");
      assert.strictEqual(after.messages[0]?.kind, "system");
      assert.propertyVal(
        yield* Effect.flip(asks.read(quote.askId, [meera])),
        "reason",
        "not_found",
      );

      // Promote Meera back to co-owner: she reads the card again.
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
      const restored = yield* chat.history([meera], {
        chatId: ownersGroup,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isTrue(restored.widgets.some((w) => decode(w.state).askId === quote.askId));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "harm 3: showEarlier keeps earlier shared messages above an old protected card while withholding only the card",
  () =>
    Effect.gen(function* () {
      const { asks, chat, repo } = yield* seed();
      const sharedGroup = AvalonChatId.make("harm3-shared-group");
      yield* repo.createChat({
        orgId,
        chatId: sharedGroup,
        kind: "team_group",
        title: "Dispatch ops",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const [id, principal, role] of [
        ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
        ["arjun", { _tag: "person" as const, personId: arjun.personId }, "member" as const],
        ["agent", { _tag: "agent" as const, agentId }, "member" as const],
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: sharedGroup,
          memberId: AvalonMemberId.make(`h3:${id}`),
          principal,
          role,
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* chat.send(rhea, {
        chatId: sharedGroup,
        body: "Kickoff notes for everyone",
        clientMessageId: "h3-before",
      });
      yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: sharedGroup,
        to: { level: "owner" },
        about: [],
        clientId: "h3-protected-card",
        render: () => ({
          question: "Approve $61,000 carrier rate?",
          detail: "Rate: $61,000/yr.",
          options: [{ label: "Approve" }, { label: "Decline" }],
          extras: { draft: "Carrier rate: $61,000/yr." },
        }),
      });
      yield* chat.send(rhea, {
        chatId: sharedGroup,
        body: "Shipping window opens Monday",
        clientMessageId: "h3-after",
      });

      // Zoya joins later with showEarlier: true — she sees BOTH earlier and later messages,
      // and sees the protected card only as a figure-free system notice.
      yield* repo.addMember({
        orgId,
        chatId: sharedGroup,
        memberId: AvalonMemberId.make("h3:zoya"),
        principal: { _tag: "person", personId: zoya.personId },
        role: "member",
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
        showEarlier: true,
      });
      const zoyaHistory = yield* chat.history([zoya], {
        chatId: sharedGroup,
        beforeSeq: 100,
        limit: 20,
      });
      const bodies = zoyaHistory.messages.map((m) => m.body);
      assert.include(bodies, "Kickoff notes for everyone");
      assert.include(bodies, "Shipping window opens Monday");
      assert.isEmpty(zoyaHistory.widgets);
      assert.notInclude(JSON.stringify(zoyaHistory), "61,000");
    }).pipe(Effect.provide(layer)),
);

it.effect("harm 4: group ask reference notices are system notices, never agent messages", () =>
  Effect.gen(function* () {
    const { chat, open, repo } = yield* seed();
    const crossGroup = AvalonChatId.make("harm4-cross-group");
    yield* repo.createChat({
      orgId,
      chatId: crossGroup,
      kind: "team_group",
      title: "Warehouse floor",
      teamId: null,
      directKey: null,
      lastMessageAt: null,
      createdAt: at,
      archivedAt: null,
    });
    for (const [id, principal, role] of [
      ["rhea", { _tag: "person" as const, personId: rhea.personId }, "owner" as const],
      ["arjun", { _tag: "person" as const, personId: arjun.personId }, "member" as const],
      ["agent", { _tag: "agent" as const, agentId }, "member" as const],
    ] as const) {
      yield* repo.addMember({
        orgId,
        chatId: crossGroup,
        memberId: AvalonMemberId.make(`h4:${id}`),
        principal,
        role,
        joinedAt: at,
        leftAt: null,
        mutedUntil: null,
      });
    }
    // Zoya is not in crossGroup, so asking Zoya posts a cross-chat reference line in crossGroup.
    yield* open({
      to: zoya.personId,
      askerChatId: crossGroup,
      clientId: "h4-ref",
      question: "Which dock is ready?",
      options: [{ label: "North" }, { label: "South" }],
    });
    const history = yield* chat.history([arjun], {
      chatId: crossGroup,
      beforeSeq: 100,
      limit: 20,
    });
    assert.lengthOf(history.messages, 1);
    assert.strictEqual(history.messages[0]?.author._tag, "system");
    assert.strictEqual(history.messages[0]?.kind, "system");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "harm 5: pre-existing choice cards stored before the fix are withheld at read time for non-owners without data rewrite",
  () =>
    Effect.gen(function* () {
      const { chat, sql } = yield* seed();
      // Insert a legacy choice card directly into avalon_messages + avalon_widgets (no avalon_asks row).
      const msgId = AvalonMessageId.make("legacy-priced-card-msg");
      const widId = AvalonWidgetId.make("choice:legacy-priced-card-msg");
      const legacyState = {
        question: "Approve legacy $73,000 vendor quote?",
        detail: "Annual rate $73,000 net 30.",
        options: [
          { optionId: "yes", label: "Approve", kind: "yes" },
          { optionId: "no", label: "Decline", kind: "no" },
        ],
        answer: null,
        draft: "Legacy quote: $73,000 net 30.",
      };
      yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1 WHERE org_id = ${orgId} AND chat_id = ${groupId}`;
      const [c] = yield* sql<{ seq: number }>`SELECT last_seq AS seq FROM avalon_chats
        WHERE org_id = ${orgId} AND chat_id = ${groupId}`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
          author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
          mentions_json, widget_id, status, created_at)
        VALUES (${msgId}, ${orgId}, ${groupId}, ${c!.seq}, 'agent', ${agentId}, ${rhea.personId},
          ${threadId}, 'group:finance', 'member', 'text', '', '[]', ${widId}, 'posted', ${at})`;
      yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
          revision, state_json, awaiting_json, updated_at)
        VALUES (${widId}, ${orgId}, ${groupId}, ${msgId}, 'native', 'choice', 1,
          ${JSON.stringify(legacyState)}, ${JSON.stringify([rhea.personId])}, ${at})`;

      const arjunView = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isEmpty(arjunView.widgets);
      assert.notInclude(JSON.stringify(arjunView), "73,000");
      assert.strictEqual(arjunView.messages[0]?.author._tag, "system");
      assert.strictEqual(arjunView.messages[0]?.kind, "system");

      const rheaView = yield* chat.history([rhea], { chatId: groupId, beforeSeq: 100, limit: 20 });
      assert.lengthOf(rheaView.widgets, 1);
      assert.include(JSON.stringify(rheaView.widgets[0]?.state), "73,000");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "removal 1: a plain draft with no figure stays posted in a mixed group and remains readable",
  () =>
    Effect.gen(function* () {
      const { asks, chat } = yield* seed();
      const plainDraft = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        askerChatId: groupId,
        to: rhea.personId,
        about: [],
        clientId: "rem1-plain-draft",
        render: () => ({
          question: "Approve the spring release blog post?",
          detail: "Short post about faster startup.",
          options: [{ label: "Approve" }, { label: "Changes first" }],
          extras: { draft: "Spring release: faster startup and cleaner layout." },
        }),
      });
      assert.strictEqual((yield* asks.read(plainDraft.askId, [rhea])).chatId, groupId);

      // Arjun can read the plain card in the group, though tapping still requires owner-level.
      const arjunView = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.lengthOf(arjunView.widgets, 1);
      assert.propertyVal(
        yield* Effect.flip(chat.act([arjun], tap(arjunView.widgets[0]!))),
        "reason",
        "not_allowed",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "removal 2: when a group's protected card is answered privately, the group's agent turn receives the plain outcome (approved/declined/changes requested) without figures",
  () =>
    Effect.gen(function* () {
      const { asks, chat, direct, sql } = yield* seed();
      for (const [label, expectedOutcome] of [
        ["Approve", "approved"],
        ["Changes first", "changes requested"],
        ["Decline", "declined"],
      ] as const) {
        const quote = yield* asks.open({
          source: "host",
          orgId,
          agentId,
          askerChatId: groupId,
          to: { level: "owner" },
          about: [],
          clientId: `rem2-${expectedOutcome}`,
          render: () => ({
            question: `Approve $88,000 ${expectedOutcome} test quote?`,
            detail: "Rate: $88,000 net 30.",
            options: [{ label: "Approve" }, { label: "Changes first" }, { label: "Decline" }],
            extras: { draft: "Quote: $88,000 net 30." },
          }),
        });
        const { widget } = yield* asks.read(quote.askId, [rhea]);
        const idx = ["Approve", "Changes first", "Decline"].indexOf(label);
        yield* chat.act([rhea], {
          ...tap(widget),
          value: `option-${idx + 1}`,
        });
        // Full answer wakes Rhea's direct chat; group gets a waking event with the plain outcome only.
        const [groupEv] = yield* sql<{ receipt: number | null }>`
          SELECT json_extract(json, '$.subject.receipt') AS receipt FROM avalon_events
          WHERE org_id = ${orgId} AND dedupe_key = ${`ask:${quote.askId}:answered:receipt`}`;
        assert.isNotNull(groupEv);
        assert.isNull(groupEv!.receipt);
        const groupText = yield* askTurnText({
          orgId,
          agentId,
          askId: quote.askId,
          chatId: groupId,
          ending: "answered",
        });
        assert.include(groupText ?? "", expectedOutcome);
        assert.notInclude(groupText ?? "", "88,000");
        const ownerText = yield* askTurnText({
          orgId,
          agentId,
          askId: quote.askId,
          chatId: direct.chatId,
          ending: "answered",
        });
        assert.include(ownerText ?? "", "88,000");
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "refuses asks.open for a person-recipient ask the asked person cannot read, and enforces the same rule on legacy rows at asks.read and chat.act",
  () =>
    Effect.gen(function* () {
      const { open, asks, chat, sql } = yield* seed();
      // 1. Opening a priced card for a member with no money access is refused at asks.open.
      const openRefused = yield* Effect.flip(
        open({
          to: zoya.personId,
          question: "Approve invoice for Harbor ($12,500)?",
          options: [{ label: "Approve" }, { label: "Hold" }],
          clientId: "unreadable-open-refused",
        }),
      );
      assert.include(openRefused, {
        reason: "not_allowed",
        message: REFUSAL_WORDS.askUnreadable,
      });

      // 2. Legacy row already stored in that state (open a plain card then inject a price into state_json):
      //    asks.read, chat.act, and chat.history all enforce the same rule.
      const legacy = yield* open({
        to: zoya.personId,
        question: "Which dock should we use?",
        options: [{ label: "North" }, { label: "South" }],
        clientId: "unreadable-legacy-row",
      });
      const { widget: beforeMutate } = yield* asks.read(legacy.askId, [zoya]);
      yield* sql`UPDATE avalon_widgets
      SET state_json = json_set(state_json, '$.question', 'Approve invoice for Harbor ($12,500)?')
      WHERE org_id = ${orgId} AND widget_id = ${beforeMutate.widgetId}`;

      const readRefused = yield* Effect.flip(asks.read(legacy.askId, [zoya]));
      assert.include(readRefused, { reason: "not_found" });
      const tapRefused = yield* Effect.flip(
        chat.act([zoya], { ...tap(beforeMutate), clientActionId: "legacy-tap" }),
      );
      assert.include(tapRefused, { reason: "not_allowed" });

      const zoyaView = yield* chat.history([zoya], { chatId: groupId, beforeSeq: 100, limit: 20 });
      const arjunView = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.strictEqual(zoyaView.widgets.length, 0);
      assert.strictEqual(arjunView.widgets.length, 0);
      const zoyaMsg = zoyaView.messages.find((m) => m.body.includes("asked Zoya a question."));
      const arjunMsg = arjunView.messages.find((m) => m.body.includes("asked Zoya a question."));
      assert.isDefined(zoyaMsg);
      assert.isDefined(arjunMsg);
      assert.strictEqual(zoyaMsg!.kind, "system");
      assert.isUndefined(zoyaMsg!.askRef);
      assert.strictEqual(arjunMsg!.kind, "system");
      assert.strictEqual(arjunMsg!.askRef?.askId, legacy.askId);
      assert.isFalse("ownerLevel" in (arjunMsg!.askRef ?? {}));

      // 3. Control: a person who CAN read the card (plain card, or her own task) is asked, sees it, and answers.
      const zoyaTask = yield* addTask(orgId, rhea.personId, {
        title: "Zoya dock check",
        ownerId: zoya.personId,
      });
      const readable = yield* open({
        to: zoya.personId,
        about: [zoyaTask],
        question: "Which bay for Zoya dock check?",
        options: [{ label: "Bay A" }, { label: "Bay B" }],
        clientId: "readable-control",
      });
      const shown = yield* asks.read(readable.askId, [zoya]);
      assert.strictEqual(decode(shown.widget.state).question, "Which bay for Zoya dock check?");
      const zoyaHistory = yield* chat.history([zoya], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isTrue(zoyaHistory.widgets.some((w) => w.widgetId === shown.widget.widgetId));
      yield* chat.act([zoya], { ...tap(shown.widget), clientActionId: "readable-control-tap" });
      const afterTap = yield* asks.read(readable.askId, [zoya]);
      assert.isNotNull(afterTap.widget.closedAt);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "canPersonReadChoiceWidget and canChatAudienceReadWidget fail closed on missing or undecodable choice widgets while owner level still sees them",
  () =>
    Effect.gen(function* () {
      const { open, asks, repo, sql } = yield* seed();
      const ownersChatId = AvalonChatId.make("owners-fail-closed-chat");
      yield* repo.createChat({
        orgId,
        chatId: ownersChatId,
        kind: "team_group",
        title: "Owners room",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: at,
        archivedAt: null,
      });
      for (const principal of [rhea, meera, { _tag: "agent", agentId } as const]) {
        const id = principal._tag === "person" ? principal.personId : principal.agentId;
        yield* repo.addMember({
          orgId,
          chatId: ownersChatId,
          memberId: AvalonMemberId.make(`fc:${id}`),
          principal,
          role: id === "rhea" ? "owner" : "member",
          joinedAt: at,
          leftAt: null,
          mutedUntil: null,
        });
      }

      const missingId = AvalonWidgetId.make("missing-choice-widget");
      assert.isFalse(yield* canPersonReadChoiceWidget(orgId, arjun.personId, missingId));
      assert.isTrue(yield* canPersonReadChoiceWidget(orgId, rhea.personId, missingId));
      assert.isFalse(
        yield* canChatAudienceReadWidget({ orgId, chatId: groupId, widgetId: missingId }),
      );
      assert.isTrue(
        yield* canChatAudienceReadWidget({ orgId, chatId: ownersChatId, widgetId: missingId }),
      );

      const opened = yield* open({
        to: zoya.personId,
        question: "Which dock should we use?",
        options: [{ label: "North" }, { label: "South" }],
        clientId: "fail-closed-corrupt",
      });
      const { widget } = yield* asks.read(opened.askId, [zoya]);
      yield* sql`UPDATE avalon_widgets SET state_json = '{"corrupt":true}'
      WHERE org_id = ${orgId} AND widget_id = ${widget.widgetId}`;

      assert.isFalse(yield* canPersonReadChoiceWidget(orgId, arjun.personId, widget.widgetId));
      assert.isTrue(yield* canPersonReadChoiceWidget(orgId, rhea.personId, widget.widgetId));
      assert.isFalse(
        yield* canChatAudienceReadWidget({ orgId, chatId: groupId, widgetId: widget.widgetId }),
      );
      assert.isTrue(
        yield* canChatAudienceReadWidget({
          orgId,
          chatId: ownersChatId,
          widgetId: widget.widgetId,
        }),
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("two concurrent answers that create a missing direct chat create exactly one chat", () =>
  Effect.gen(function* () {
    const { open, asks, chat, sql } = yield* seed();
    // Two tasks owned by Zoya: Zoya can read both cards, while Arjun (also in groupId) cannot,
    // so answering both concurrently creates Zoya's missing direct chat once.
    const t1 = yield* addTask(orgId, rhea.personId, {
      title: "Zoya private dispatch A",
      ownerId: zoya.personId,
    });
    const t2 = yield* addTask(orgId, rhea.personId, {
      title: "Zoya private dispatch B",
      ownerId: zoya.personId,
    });
    const first = yield* open({
      to: zoya.personId,
      about: [t1],
      question: "Confirm dispatch slot A?",
      options: [{ label: "Approve" }, { label: "Hold" }],
      clientId: "concurrent-direct-1",
    });
    const second = yield* open({
      to: zoya.personId,
      about: [t2],
      question: "Confirm dispatch slot B?",
      options: [{ label: "Approve" }, { label: "Hold" }],
      clientId: "concurrent-direct-2",
    });
    const before = yield* sql<{ chatId: string }>`
        SELECT c.chat_id AS "chatId" FROM avalon_chats c
        JOIN avalon_chat_members mp ON mp.org_id = c.org_id AND mp.chat_id = c.chat_id
          AND mp.principal_kind = 'person' AND mp.person_id = ${zoya.personId}
        WHERE c.org_id = ${orgId} AND c.kind = 'direct'`;
    assert.strictEqual(before.length, 0);

    const { widget: w1 } = yield* asks.read(first.askId, [zoya]);
    const { widget: w2 } = yield* asks.read(second.askId, [zoya]);
    yield* Effect.all(
      [
        chat.act([zoya], { ...tap(w1), clientActionId: "concurrent-a1" }),
        chat.act([zoya], { ...tap(w2), clientActionId: "concurrent-a2" }),
      ],
      { concurrency: "unbounded" },
    );

    const directChats = yield* sql<{ chatId: string }>`
        SELECT c.chat_id AS "chatId" FROM avalon_chats c
        JOIN avalon_chat_members mp ON mp.org_id = c.org_id AND mp.chat_id = c.chat_id
          AND mp.principal_kind = 'person' AND mp.person_id = ${zoya.personId}
          AND mp.left_at IS NULL
        WHERE c.org_id = ${orgId} AND c.kind = 'direct'`;
    assert.strictEqual(directChats.length, 1);
    const createdChatId = directChats[0]!.chatId;

    const members = yield* sql<{ kind: string }>`
        SELECT principal_kind AS kind FROM avalon_chat_members
        WHERE org_id = ${orgId} AND chat_id = ${createdChatId} AND left_at IS NULL
        ORDER BY principal_kind`;
    assert.deepStrictEqual(
      members.map((m) => m.kind),
      ["agent", "person"],
    );

    const routed = yield* sql<{ key: string; chatId: string }>`
        SELECT dedupe_key AS key, json_extract(json, '$.chatId') AS "chatId"
        FROM avalon_events
        WHERE org_id = ${orgId}
          AND dedupe_key IN (${`ask:${first.askId}:answered`}, ${`ask:${second.askId}:answered`})
        ORDER BY dedupe_key`;
    assert.strictEqual(routed.length, 2);
    for (const row of routed) assert.strictEqual(row.chatId, createdChatId);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "an unreadable person's tap on an avalon-source card with a plan never invokes input.run, while a readable person's stale tap still closes the card",
  () =>
    Effect.gen(function* () {
      const { asks, sql } = yield* seed();
      const task = yield* addTask(orgId, rhea.personId, {
        title: "Zoya dock task",
        ownerId: zoya.personId,
      });
      const done = yield* markDone(task);
      const avalonAsk = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        to: zoya.personId,
        about: [task],
        clientId: "avalon-spy-unreadable",
        render: () => ({
          question: "Mark dock task done?",
          options: [{ label: "Done" }, { label: "Keep open" }],
          plans: [done],
        }),
      });
      const { widget } = yield* asks.read(avalonAsk.askId, [zoya]);
      // Card becomes unreadable to Zoya (e.g. carries a money figure).
      yield* sql`UPDATE avalon_widgets
        SET state_json = json_set(state_json, '$.question', 'Mark dock task ($44,000) done?')
        WHERE org_id = ${orgId} AND widget_id = ${widget.widgetId}`;

      let spyCalls = 0;
      const refused = yield* Effect.flip(
        asks.answer({
          orgId,
          askId: avalonAsk.askId,
          personId: zoya.personId,
          via: "tap",
          revision: widget.revision,
          clientActionId: "spy-tap-unreadable",
          button: "option-1",
          run: () =>
            Effect.sync(() => {
              spyCalls += 1;
              return { title: "Done", text: "Marked done." };
            }),
        }),
      );
      assert.include(refused, { reason: "not_allowed" });
      assert.strictEqual(spyCalls, 0);

      // Control: a readable person's stale tap runs the stale check and closes the card.
      const task2 = yield* addTask(orgId, rhea.personId, {
        title: "Zoya readable task",
        ownerId: zoya.personId,
      });
      const done2 = yield* markDone(task2);
      const readableAsk = yield* asks.open({
        source: "host",
        orgId,
        agentId,
        to: zoya.personId,
        about: [task2],
        clientId: "avalon-spy-readable-stale",
        render: () => ({
          question: "Mark readable task done?",
          options: [{ label: "Done" }, { label: "Keep open" }],
          plans: [done2],
        }),
      });
      const { widget: w2 } = yield* asks.read(readableAsk.askId, [zoya]);
      let staleSpyCalls = 0;
      const staleRes = yield* asks.answer({
        orgId,
        askId: readableAsk.askId,
        personId: zoya.personId,
        via: "tap",
        revision: w2.revision,
        clientActionId: "spy-tap-readable-stale",
        button: "option-1",
        run: () =>
          Effect.sync(() => {
            staleSpyCalls += 1;
            return { title: "Nothing was done", text: "It changed first.", refused: true };
          }),
      });
      assert.strictEqual(staleSpyCalls, 1);
      assert.include(staleRes, { reason: "widget_changed" });
      const closed = yield* asks.read(readableAsk.askId, [zoya]);
      assert.isNotNull(closed.widget.closedAt);
      assert.strictEqual(decode(closed.widget.state).outcome?.title, "Nothing was done");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "owner level can read a teammate's email-approval card in a shared chat, cannot tap it, and other teammates still see only a withheld notice",
  () =>
    Effect.gen(function* () {
      const { open, asks, chat, sql } = yield* seed();
      const opened = yield* open({
        to: zoya.personId,
        question: "Send reply to client@invented.example?",
        options: [{ label: "Confirm" }, { label: "Cancel" }],
        clientId: "teammate-mail-owner-read",
      });
      const { widget } = yield* asks.read(opened.askId, [zoya]);
      const sendCard = {
        service: "Gmail",
        action: "email",
        from: "zoya@invented.example",
        to: ["client@invented.example"],
        cc: [],
        subject: "Shipment ETA for Friday",
        body: "Hello, your shipment arrives Friday afternoon.",
        attachments: [],
        outcome: null,
      };
      yield* sql`UPDATE avalon_widgets
        SET state_json = json_set(state_json, '$.send', json(${JSON.stringify(sendCard)}))
        WHERE org_id = ${orgId} AND widget_id = ${widget.widgetId}`;

      // Owner (Rhea) and co-owner (Meera) in the shared chat CAN read the card (what will be sent, to whom).
      for (const ownerViewer of [rhea, meera]) {
        const view = yield* chat.history([ownerViewer], {
          chatId: groupId,
          beforeSeq: 100,
          limit: 20,
        });
        const shown = view.widgets.find((w) => w.widgetId === widget.widgetId);
        assert.isDefined(shown, `${ownerViewer.personId} should read teammate's mail card`);
        const state = decode(shown!.state);
        assert.deepStrictEqual(state.send?.to, ["client@invented.example"]);
        assert.strictEqual(state.send?.subject, "Shipment ETA for Friday");
        assert.deepStrictEqual(state.addressedTo, { kind: "person", personId: zoya.personId });
        // The tap stays with Zoya: owner level cannot tap it.
        const tapRefused = yield* Effect.flip(
          chat.act([ownerViewer], {
            ...tap(shown!),
            clientActionId: `owner-tap-${ownerViewer.personId}`,
          }),
        );
        assert.include(tapRefused, { reason: "not_allowed" });
      }

      // Another teammate (Arjun) still sees only a figure-free withheld notice, never the email details.
      const arjunView = yield* chat.history([arjun], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      assert.isFalse(arjunView.widgets.some((w) => w.widgetId === widget.widgetId));
      const arjunNotice = arjunView.messages.find((m) =>
        m.body.includes("asked Zoya to approve an email."),
      );
      assert.isDefined(arjunNotice);
      assert.notInclude(JSON.stringify(arjunView), "Shipment ETA for Friday");

      // Zoya (whose mail it is) can read and tap it.
      const zoyaView = yield* chat.history([zoya], {
        chatId: groupId,
        beforeSeq: 100,
        limit: 20,
      });
      const zoyaCard = zoyaView.widgets.find((w) => w.widgetId === widget.widgetId);
      assert.isDefined(zoyaCard);
      yield* chat.act([zoya], { ...tap(zoyaCard!), clientActionId: "zoya-confirms-own-mail" });
      const after = yield* asks.read(opened.askId, [zoya]);
      assert.isNotNull(after.widget.closedAt);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "passes the ask's outside stamp to decided on owner tap, and leaves clean asks unmarked",
  () =>
    Effect.gen(function* () {
      const { sql, asks, direct } = yield* seed();
      const mailStamp = 'conn-mail\t{"r":[{"k":"mail","id":"conn-mail","subject":"Note"}]}';

      const markedLead = yield* askTurn("outside-decided-turn", direct.chatId, rhea);
      yield* markOutside(markedLead, mailStamp);
      const markedOpened = yield* asks.open({
        source: "agent",
        wakeupId: markedLead.wakeupId,
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        clientId: "outside-decided-card",
        question: "Approve INVENTED-ASK-311?",
        options: [{ label: "Yes INVENTED-ASK-311" }, { label: "No" }],
        about: [],
      });
      const markedCard = yield* asks.read(markedOpened.askId, [rhea]);
      const seen: Array<{ readonly label: string; readonly outsideSource?: string }> = [];
      yield* asks.answer({
        orgId,
        askId: markedOpened.askId,
        personId: rhea.personId,
        via: "tap",
        button: "option-1",
        revision: markedCard.widget.revision,
        clientActionId: "tap-outside-decided",
        run: () => Effect.die("plain ask has no plan"),
        decided: (option) =>
          Effect.sync(() => {
            seen.push(option);
          }),
      });
      assert.deepStrictEqual(seen, [{ label: "Yes INVENTED-ASK-311", outsideSource: mailStamp }]);

      yield* sql`UPDATE avalon_wakeups SET status = 'completed'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedLead.wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedLead.wakeupId}`;
      const cleanLead = yield* askTurn("clean-decided-turn", direct.chatId, rhea);
      const cleanOpened = yield* asks.open({
        source: "agent",
        wakeupId: cleanLead.wakeupId,
        orgId,
        agentId,
        askerChatId: direct.chatId,
        to: rhea.personId,
        clientId: "clean-decided-card",
        question: "Keep Friday review?",
        options: [{ label: "Keep Friday" }, { label: "Move to Monday" }],
        about: [],
      });
      const cleanCard = yield* asks.read(cleanOpened.askId, [rhea]);
      yield* asks.answer({
        orgId,
        askId: cleanOpened.askId,
        personId: rhea.personId,
        via: "tap",
        button: "option-1",
        revision: cleanCard.widget.revision,
        clientActionId: "tap-clean-decided",
        run: () => Effect.die("plain ask has no plan"),
        decided: (option) =>
          Effect.sync(() => {
            seen.push(option);
          }),
      });
      assert.deepStrictEqual(seen[1], { label: "Keep Friday" });
      assert.isUndefined(seen[1]?.outsideSource);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "hides a closing text question raised in an outside-read turn in openQuestionsSection while leaving clean turns and stored text unchanged",
  () =>
    Effect.gen(function* () {
      const { sql, chat, direct } = yield* seed();
      const mailStamp = outsideSource("conn-mail", [
        {
          k: "mail",
          id: "conn-mail",
          from: "Nadia Vance <nadia@northport.example>",
          subject: "INVENTED-SUBJ-801",
        },
      ]);
      const markedTurn = yield* askTurn("text-q-marked", direct.chatId, rhea);
      yield* markOutside(markedTurn, mailStamp);
      yield* chat.notice({
        messageId: AvalonMessageId.make("msg-marked-q"),
        orgId,
        chatId: direct.chatId,
        from: agentId,
        audience: "chat",
        body: "Should we adopt INVENTED-CLOSING-Q-801 right away?",
        sourceWakeupId: markedTurn.wakeupId,
      });
      const markedId = yield* flagTextQuestion({ ...markedTurn, chatId: direct.chatId });
      assert.isDefined(markedId);
      // The person's stored question text stays unchanged.
      const stored = yield* readQuestion(orgId, markedId!);
      assert.strictEqual(stored?.question, "Should we adopt INVENTED-CLOSING-Q-801 right away?");
      // The prompt section hides both the closing question words and the mail sender/subject.
      const section = yield* openQuestionsSection({
        orgId,
        chatId: direct.chatId,
        ownerOnly: true,
        now: started,
      });
      assert.isDefined(section);
      assert.notInclude(section!.body, "INVENTED-CLOSING-Q-801");
      assert.notInclude(section!.body, "INVENTED-SUBJ-801");
      assert.notInclude(section!.body, "Nadia Vance");
      assert.include(section!.body, "[asked after reading a mail; wording hidden");

      // A clean turn's closing question still appears verbatim.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedTurn.wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedTurn.wakeupId}`;
      const cleanTurn = yield* askTurn("text-q-clean", direct.chatId, rhea);
      yield* chat.notice({
        messageId: AvalonMessageId.make("msg-clean-q"),
        orgId,
        chatId: direct.chatId,
        from: agentId,
        audience: "chat",
        body: "When should the quarterly review begin?",
        sourceWakeupId: cleanTurn.wakeupId,
      });
      const cleanId = yield* flagTextQuestion({ ...cleanTurn, chatId: direct.chatId });
      assert.isDefined(cleanId);
      const cleanSection = yield* openQuestionsSection({
        orgId,
        chatId: direct.chatId,
        ownerOnly: true,
        now: started,
      });
      assert.include(cleanSection!.body, "When should the quarterly review begin?");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "hides stamped open questions in alreadyAsked refusals and recentDismissals while keeping clean ones verbatim",
  () =>
    Effect.gen(function* () {
      const { sql, chat, asks, direct } = yield* seed();
      const mailStamp = outsideSource("conn-mail", [
        {
          k: "mail",
          id: "conn-mail",
          from: "Nadia Vance <nadia@northport.example>",
          subject: "INVENTED-SUBJ-805",
        },
      ]);
      const markedTurn = yield* askTurn("repeat-marked", direct.chatId, rhea);
      yield* markOutside(markedTurn, mailStamp);

      // Seed a stamped open card question with a safe default.
      yield* chat.notice({
        messageId: AvalonMessageId.make("msg-repeat-marked"),
        orgId,
        chatId: direct.chatId,
        from: agentId,
        audience: "chat",
        body: "Card placeholder",
        sourceWakeupId: markedTurn.wakeupId,
      });
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          message_id, question, options_json, default_label, safe, about, intent, asked_at, due_at,
          act_at, state)
        VALUES ('q-repeat-marked', ${orgId}, ${agentId}, ${rhea.personId}, ${direct.chatId}, 'card',
          'msg-repeat-marked', 'Approve INVENTED-REPEAT-802 wire?', '["INVENTED-DEF-802","No"]',
          'INVENTED-DEF-802', 1, 'C-9', 'approval wire', ${started}, ${started + 86_400_000},
          ${started + 86_400_000}, 'open')`;
      yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
        VALUES (${orgId}, 'q-repeat-marked', ${mailStamp})`;

      // planAsk repeat refusal (`alreadyAsked`) hides both wording and defaultLabel.
      const refusal = yield* Effect.flip(
        planAsk({
          orgId,
          agentId,
          chatId: direct.chatId,
          key: "different-key",
          question: "Check wire for C-9?",
          labels: ["Yes", "No"],
          default: "none",
          about: ["C-9"],
          intent: "wire approval",
          now: started + 1_000,
        }),
      );
      assert.notInclude(refusal.message, "INVENTED-REPEAT-802");
      assert.notInclude(refusal.message, "INVENTED-DEF-802");
      assert.notInclude(refusal.message, "INVENTED-SUBJ-805");
      assert.include(refusal.message, "[asked after reading a mail; wording hidden");
      assert.include(refusal.message, "It waits for their answer.");

      // Dismiss that stamped avalon_questions row AND raise + dismiss a stamped avalon_asks card.
      yield* sql`UPDATE avalon_questions SET state = 'dismissed', closed_at = ${started + 2_000}
        WHERE org_id = ${orgId} AND question_id = 'q-repeat-marked'`;
      const openedMarkedAsk = yield* askQuestion(markedTurn, direct.chatId, {
        question: "Confirm INVENTED-DISMISSED-ASK-803?",
        answers: [{ label: "Yes" }, { label: "No" }],
      });
      const askCard = yield* asks.read(openedMarkedAsk.askId, [rhea]);
      yield* chat.act([rhea], {
        ...tap(askCard.widget),
        actionId: AVALON_CHOICE_DISMISS_ACTION,
      });

      // Also raise + dismiss a clean avalon_asks card.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedTurn.wakeupId}`;
      yield* sql`UPDATE avalon_events SET state = 'done'
        WHERE org_id = ${orgId} AND wakeup_id = ${markedTurn.wakeupId}`;
      const cleanTurn = yield* askTurn("dismiss-clean", direct.chatId, rhea);
      const openedCleanAsk = yield* askQuestion(cleanTurn, direct.chatId, {
        question: "Keep Friday lunch schedule?",
        answers: [{ label: "Yes" }, { label: "No" }],
      });
      const cleanCard = yield* asks.read(openedCleanAsk.askId, [rhea]);
      yield* chat.act([rhea], {
        ...tap(cleanCard.widget),
        actionId: AVALON_CHOICE_DISMISS_ACTION,
      });

      const dismissed = yield* recentDismissals({
        orgId,
        agentId,
        chatId: direct.chatId,
        now: started + 5_000,
        ownerOnly: true,
      });
      const lines = dismissed.map((d) => d.question);
      assert.include(lines, "Keep Friday lunch schedule?");
      assert.isFalse(lines.some((line) => line.includes("INVENTED-REPEAT-802")));
      assert.isFalse(lines.some((line) => line.includes("INVENTED-DISMISSED-ASK-803")));
      assert.isFalse(lines.some((line) => line.includes("INVENTED-SUBJ-805")));
      assert.strictEqual(
        lines.filter((line) => line.includes("[asked after reading a mail; wording hidden")).length,
        2,
      );
    }).pipe(Effect.provide(layer)),
);

/** The turn the last answer wakes, in the chat that hears it in full. */
const wokenTurn = Effect.fn("test.wokenTurn")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue;
  yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
  const [ready] = yield* queue.readyLeads(orgId);
  yield* TestClock.setTime(ready!.readyAt);
  const wakeup = AvalonWakeupId.make(id);
  yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId: wakeup, model: "test" }));
  return { orgId, agentId, wakeupId: wakeup };
});

it.effect("an owner's yes to a change to a Space is their ask for exactly that, once", () =>
  Effect.gen(function* () {
    const { asks, chat, sql, direct } = yield* seed();
    yield* addTask(orgId, rhea.personId, { title: "Book the truck" });
    const own = yield* chat.createDirect(zoya, { orgId, agentId });
    const about = ["build:tasks.kinds.tasks.fields.photo"];
    const answers = [
      { label: "Yes, add it", kind: "yes" as const },
      { label: "No", kind: "no" as const },
    ];
    const lead = yield* askTurn("Can tasks have a photo?", own.chatId, zoya);
    const call = (input: Parameters<typeof askQuestion>[2]) =>
      inAskTurn(lead, "avalon_ask", input, (turn, here) => askQuestion(turn, here, input));
    const question = "Zoya wants a photo on tasks. Add it?";
    // Only an owner can be asked, with a yes and a no, for a part that isn't there.
    for (const input of [
      { question, about, answers },
      { to: "Rhea", question, about },
      { to: "Rhea", question, about: ["build:tasks.roles.team"], answers },
      { to: "Rhea", question, about: ["build:tasks.kinds.tasks"], answers },
    ])
      assert.propertyVal(yield* Effect.flip(call(input)), "reason", "invalid_state");

    const asked = yield* call({ to: "Rhea", question, about, answers });
    const { widget, chatId } = yield* asks.read(asked.askId as AvalonAskId, [rhea]);
    assert.strictEqual(chatId, direct.chatId);
    assert.include(JSON.stringify(widget.state), "Finance drafts only this");
    // The turn that asked has no such yes, before the tap or after it.
    assert.isUndefined(yield* tappedBuilds(lead));
    yield* chat.act(rhea, tap(widget));
    assert.isUndefined(yield* tappedBuilds(lead));

    const woken = yield* wokenTurn("rhea-said-yes");
    assert.deepStrictEqual(yield* tappedBuilds(woken), {
      personId: rhea.personId,
      builds: [{ space: "tasks", places: ["kinds.tasks.fields.photo"] }],
    });
    const told = yield* askTurnText({
      orgId,
      agentId,
      askId: asked.askId as AvalonAskId,
      chatId: direct.chatId,
      ending: "answered",
    });
    assert.include(told, "this alone: tasks: kinds.tasks.fields.photo");
    // It ends with their access, and anything else in the turn ends it too.
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${rhea.personId}`;
    assert.isUndefined(yield* tappedBuilds(woken));
    yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = ${rhea.personId}`;
    assert.isDefined(yield* tappedBuilds(woken));
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES ('other', ${orgId}, ${agentId}, 'routine', 'P2',
        ${JSON.stringify({ chatId: direct.chatId })}, 0, 0, 'claimed', ${woken.wakeupId})`;
    assert.isUndefined(yield* tappedBuilds(woken));
  }).pipe(Effect.provide(layer)),
);

it.effect("an owner's no to a change to a Space lets the agent draft nothing", () =>
  Effect.gen(function* () {
    const { asks, chat, direct } = yield* seed();
    yield* addTask(orgId, rhea.personId, { title: "Book the truck" });
    const lead = yield* askTurn("Ask me about photos later.", direct.chatId, rhea);
    const input = {
      question: "Add a photo to tasks?",
      about: ["build:tasks.kinds.tasks.fields.photo"],
      answers: [
        { label: "Yes", kind: "yes" as const },
        { label: "No", kind: "no" as const },
      ],
    };
    const asked = yield* inAskTurn(lead, "avalon_ask", input, (turn, here) =>
      askQuestion(turn, here, input),
    );
    const { widget } = yield* asks.read(asked.askId as AvalonAskId, [rhea]);
    yield* chat.act(rhea, { ...tap(widget), value: "option-2" });
    assert.isUndefined(yield* tappedBuilds(yield* wokenTurn("rhea-said-no")));
  }).pipe(Effect.provide(layer)),
);

it.effect("someone who lost the role a question needs can still put its card away", () =>
  Effect.gen(function* () {
    const { asks, chat, sql, direct } = yield* seed();
    yield* addTask(orgId, rhea.personId, { title: "Book the truck" });
    const lead = yield* askTurn("Ask me about photos.", direct.chatId, rhea);
    const input = {
      question: "Add a photo to tasks?",
      about: ["build:tasks.kinds.tasks.fields.photo"],
      answers: [
        { label: "Yes", kind: "yes" as const },
        { label: "No", kind: "no" as const },
      ],
    };
    const asked = yield* inAskTurn(lead, "avalon_ask", input, (turn, here) =>
      askQuestion(turn, here, input),
    );
    const { widget } = yield* asks.read(asked.askId as AvalonAskId, [rhea]);
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${rhea.personId}`;
    const refused = yield* Effect.flip(chat.act(rhea, { ...tap(widget), value: "option-2" }));
    assert.include(refused, { message: "You can no longer decide this." });
    assert.deepStrictEqual(
      yield* sql`SELECT ending, (SELECT COUNT(*) FROM avalon_waiting w WHERE w.widget_id = a.widget_id
          AND w.resolved_at IS NULL) AS waiting FROM avalon_asks a WHERE ask_id = ${asked.askId}`,
      [{ ending: "moot", waiting: 0 }],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("an agent takes back its own Space card before anyone taps it, and no other", () =>
  Effect.gen(function* () {
    const { chat, sql, direct } = yield* seed();
    const task = yield* addTask(orgId, rhea.personId, { title: "Book the truck" });
    const lead = yield* askTurn("Is the truck booked?", direct.chatId, rhea);
    const post = Effect.fnUntraced(function* (key: string) {
      const { plan, question, detail, button, line } = yield* prepareActCard({
        orgId,
        askerId: rhea.personId,
        owner: true,
        draw: { ...drawnFor(rhea), wakeupId: lead.wakeupId },
        commands: [{ do: "move", id: task, by: "finish" }],
      });
      const widget = yield* chat.ask(
        { ...lead, hostPosted: true },
        {
          chatId: direct.chatId,
          clientMessageId: key,
          question,
          detail,
          options: [
            { label: button, kind: "yes" },
            { label: "Not now", kind: "no" },
          ],
          actions: [{ label: button, line }, undefined],
        },
      );
      yield* sealPlans({
        orgId,
        chatId: direct.chatId,
        widgetId: widget.widgetId,
        now: started,
        plans: [{ optionId: "option-1", plan }],
      });
      return { widget, question };
    });
    const lines = openCardLines({ orgId, agentId, chatId: direct.chatId });
    const close = (selector: string, answer?: string) => {
      const input = { close: selector, ...(answer === undefined ? {} : { answer }) };
      return inAskTurn(lead, "avalon_ask", input, (turn, here) => askQuestion(turn, here, input));
    };
    const wrong = yield* post("wrong");
    assert.deepStrictEqual(yield* lines, [
      `${cardRef(wrong.widget.widgetId)}: your card "${wrong.question}" waits for a tap.`,
    ]);
    // Its words name it while it is the only one that says them; two need the id.
    const again = yield* post("again");
    assert.include((yield* Effect.flip(close(wrong.question))).message, "More than one card");
    assert.include(
      (yield* Effect.flip(close(cardRef(wrong.widget.widgetId), "Yes"))).message,
      "tap",
    );
    const closed = yield* close(cardRef(wrong.widget.widgetId));
    assert.include(closed.note, "Took back");
    assert.propertyVal(
      yield* Effect.flip(chat.act(rhea, { ...tap(wrong.widget), revision: 2 })),
      "reason",
      "widget_changed",
    );
    assert.notStrictEqual(yield* taskStage(task), "done");
    assert.include(
      (yield* Effect.flip(close(cardRef(wrong.widget.widgetId)))).message,
      "already tapped or closed",
    );
    // One that was tapped stays as it was answered.
    yield* chat.act(rhea, tap(again.widget));
    assert.strictEqual(yield* taskStage(task), "done");
    assert.include((yield* Effect.flip(close(again.question))).message, "already tapped");
    assert.deepStrictEqual(yield* lines, []);
    // Another agent's card isn't this one's to take back.
    yield* sql`UPDATE avalon_widgets SET closed_at = NULL WHERE widget_id = ${again.widget.widgetId}`;
    assert.deepStrictEqual(
      yield* openCardLines({ orgId, agentId: AvalonAgentId.make("other"), chatId: direct.chatId }),
      [],
    );
    // An older still-open Space card stays visible and withdrawable behind 50+ newer closed cards.
    const fillerTask = yield* addTask(orgId, rhea.personId, { title: "Check stock" });
    const fillerCard = yield* prepareActCard({
      orgId,
      askerId: rhea.personId,
      owner: true,
      draw: { ...drawnFor(rhea), wakeupId: lead.wakeupId },
      commands: [{ do: "move", id: fillerTask, by: "finish" }],
    });
    for (let i = 1; i <= 50; i += 1) {
      const card = yield* chat.ask(
        { ...lead, hostPosted: true },
        {
          chatId: direct.chatId,
          clientMessageId: `closed-space-${i}`,
          question: `Closed space card ${i}?`,
          detail: fillerCard.detail,
          options: [
            { label: fillerCard.button, kind: "yes" },
            { label: "Not now", kind: "no" },
          ],
          actions: [{ label: fillerCard.button, line: fillerCard.line }, undefined],
        },
      );
      yield* sealPlans({
        orgId,
        chatId: direct.chatId,
        widgetId: card.widgetId,
        now: started,
        plans: [{ optionId: "option-1", plan: fillerCard.plan }],
      });
      yield* sql`UPDATE avalon_widgets SET closed_at = ${started} WHERE widget_id = ${card.widgetId}`;
    }
    assert.deepStrictEqual(yield* lines, [
      `${cardRef(again.widget.widgetId)}: your card "${again.question}" waits for a tap.`,
    ]);
    assert.include(
      (yield* Effect.flip(close(cardRef(wrong.widget.widgetId)))).message,
      "already tapped or closed",
    );
    assert.include((yield* close(cardRef(again.widget.widgetId))).note, "Took back");
  }).pipe(Effect.provide(layer)),
);

it.effect("an agent takes back an access card its own turn put up, and no other agent does", () =>
  Effect.gen(function* () {
    const { chat, sql, direct } = yield* seed();
    const lines = (chatId: AvalonChatId, who = agentId) =>
      openAskLines({ orgId, agentId: who, chatId });
    const turn = Effect.fnUntraced(function* (
      say: string,
      chatId: AvalonChatId,
      who: typeof rhea,
      to: string,
    ) {
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE org_id = ${orgId}`;
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE org_id = ${orgId}`;
      const lead = yield* askTurn(say, chatId, who);
      yield* runChange(lead, { action: "give", person: to, thing: "books" });
      return (close: string, answer?: string) => {
        const input = { close, ...(answer === undefined ? {} : { answer }) };
        return inAskTurn(lead, "avalon_ask", input, (own, here) => askQuestion(own, here, input));
      };
    });

    // An owner asked: the card is here, and goes by its words.
    const close = yield* turn("Let Zoya keep the books.", direct.chatId, rhea, "Zoya");
    const [line = ""] = yield* lines(direct.chatId);
    assert.include(line, '"Give Zoya the books?" is waiting on Rhea');
    assert.deepStrictEqual(yield* lines(direct.chatId, AvalonAgentId.make("other")), []);
    assert.include(
      (yield* Effect.flip(close("Give Zoya the books?", "Yes"))).message,
      "Only a tap",
    );
    const { askId } = yield* close("Give Zoya the books?");
    assert.isNotNull((yield* chat.readAsk([rhea], askId)).widget.closedAt);
    assert.deepStrictEqual(yield* lines(direct.chatId), []);

    // A teammate asked: the owners have the card, and the chat it was asked in still knows of it.
    const theirs = (yield* chat.createDirect(zoya, { orgId, agentId })).chatId;
    const asked = yield* turn("Can Arjun keep the books?", theirs, zoya, "Arjun");
    const [waits = ""] = yield* lines(theirs);
    assert.include(waits, "asked the owners a question");
    assert.include((yield* lines(direct.chatId)).join(), '"Give Arjun the books?" is waiting on');
    assert.strictEqual((yield* asked("Give Arjun the books?")).askId, waits.split(":")[0]);

    // Once an owner has tapped, it stays as it was answered.
    const late = yield* turn("Let Arjun keep them after all.", theirs, zoya, "Arjun");
    const id = AvalonAskId.make((yield* lines(theirs))[0]!.split(":")[0]!);
    yield* chat.act(rhea, tap((yield* chat.readAsk([rhea], id)).widget));
    assert.include((yield* Effect.flip(late(id))).message, "already ended");
    assert.lengthOf(
      yield* sql`SELECT 1 FROM avalon_asks WHERE ask_id = ${id} AND ending = 'answered'`,
      1,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "closing an ask from words prefers a newer matching correction over an older card reply and returns the stored answer",
  () =>
    Effect.gen(function* () {
      const { chat, queue, direct } = yield* seed();
      const firstTurn = yield* askTurn("Which day works?", direct.chatId, rhea);
      const asked = yield* inAskTurn(
        firstTurn,
        "avalon_ask",
        { question: "Which day works?", answers: [{ label: "Monday" }, { label: "Tuesday" }] },
        (turn, chatId) =>
          askQuestion(turn, chatId, {
            question: "Which day works?",
            answers: [{ label: "Monday" }, { label: "Tuesday" }],
          }),
      );
      const cardMsgId = (yield* chat.readAsk([rhea], asked.askId)).widget.messageId;
      yield* queue.finish({ orgId, wakeupId: firstTurn.wakeupId, status: "completed" });

      // Rhea replies directly to the card with "Not Tuesday — Monday", then corrects to "Actually Tuesday".
      yield* chat.send(rhea, {
        chatId: direct.chatId,
        body: "Not Tuesday — Monday",
        replyTo: cardMsgId,
        clientMessageId: "reply-monday",
      });
      const correctionTurn = yield* askTurn("Actually Tuesday", direct.chatId, rhea);
      const closed = yield* inAskTurn(
        correctionTurn,
        "avalon_ask",
        { close: asked.askId, answer: "Tuesday" },
        (turn, chatId) => askQuestion(turn, chatId, { close: asked.askId, answer: "Tuesday" }),
      );
      const { widget } = yield* chat.readAsk([rhea], asked.askId);
      assert.strictEqual(decode(widget.state).answerWords, "Actually Tuesday");
      assert.include(closed.note, "Actually Tuesday");

      // Word-boundary matching: "yes" must not match "Yesterday the truck arrived".
      yield* queue.finish({ orgId, wakeupId: correctionTurn.wakeupId, status: "completed" });
      const secondTurn = yield* askTurn("Confirm dispatch?", direct.chatId, rhea);
      const confirm = yield* inAskTurn(
        secondTurn,
        "avalon_ask",
        { question: "Confirm dispatch?", answers: [{ label: "Yes" }, { label: "No" }] },
        (turn, chatId) =>
          askQuestion(turn, chatId, {
            question: "Confirm dispatch?",
            answers: [{ label: "Yes" }, { label: "No" }],
          }),
      );
      yield* queue.finish({ orgId, wakeupId: secondTurn.wakeupId, status: "completed" });
      yield* chat.send(rhea, {
        chatId: direct.chatId,
        body: "Yes, go ahead.",
        clientMessageId: "reply-yes",
      });
      const truckTurn = yield* askTurn("Yesterday the truck arrived.", direct.chatId, rhea);
      const closedYes = yield* inAskTurn(
        truckTurn,
        "avalon_ask",
        { close: confirm.askId, answer: "yes" },
        (turn, chatId) => askQuestion(turn, chatId, { close: confirm.askId, answer: "yes" }),
      );
      assert.strictEqual(
        decode((yield* chat.readAsk([rhea], confirm.askId)).widget.state).answerWords,
        "Yes, go ahead.",
      );
      assert.include(closedYes.note, "Yes, go ahead.");

      // Punctuated answers with commas, currency, or colons match whole messages over older replies.
      yield* queue.finish({ orgId, wakeupId: truckTurn.wakeupId, status: "completed" });
      for (const [label, q, firstReply, correction, supplied] of [
        ["comma-phrase", "Ship the order?", "No", "Yes, go ahead.", "Yes, go ahead."],
        [
          "mixed-answer-question",
          "Ship the second order?",
          "No",
          "Yes, go ahead. When will it ship?",
          "Yes, go ahead.",
        ],
        ["currency", "Approve which amount?", "$2,000", "$8,000", "$8,000"],
        ["clock-time", "What time works?", "11:30", "12:30", "12:30"],
        ["decimal-prefix", "Which rate?", "$8.50", "$8", "$8"],
        ["signed-percent", "Which adjustment?", "-15%", "15%", "15%"],
      ] as const) {
        const askTurnRun = yield* askTurn(q, direct.chatId, rhea);
        const opened = yield* inAskTurn(
          askTurnRun,
          "avalon_ask",
          { question: q, answers: [{ label: firstReply }, { label: supplied }] },
          (turn, chatId) =>
            askQuestion(turn, chatId, {
              question: q,
              answers: [{ label: firstReply }, { label: supplied }],
            }),
        );
        const msgId = (yield* chat.readAsk([rhea], opened.askId)).widget.messageId;
        yield* queue.finish({ orgId, wakeupId: askTurnRun.wakeupId, status: "completed" });
        yield* chat.send(rhea, {
          chatId: direct.chatId,
          body: firstReply,
          replyTo: msgId,
          clientMessageId: `first-${label}`,
        });
        const fixTurn = yield* askTurn(correction, direct.chatId, rhea);
        const closedFix = yield* inAskTurn(
          fixTurn,
          "avalon_ask",
          { close: opened.askId, answer: supplied },
          (turn, chatId) => askQuestion(turn, chatId, { close: opened.askId, answer: supplied }),
        );
        assert.strictEqual(
          decode((yield* chat.readAsk([rhea], opened.askId)).widget.state).answerWords,
          correction,
        );
        assert.include(closedFix.note, correction);
        yield* queue.finish({ orgId, wakeupId: fixTurn.wakeupId, status: "completed" });
      }

      // Without a direct card reply, later possessive/cancelled mentions or questions mentioning
      // the same word must not beat the earlier standalone "Tuesday" answer.
      for (const [label, followUp] of [
        ["possessive-cancelled", "Tuesday's order was cancelled."],
        ["unrelated-question", "Did the truck arrive on Tuesday?"],
      ] as const) {
        const dayTurn = yield* askTurn(`Which day (${label})?`, direct.chatId, rhea);
        const dayAsk = yield* inAskTurn(
          dayTurn,
          "avalon_ask",
          {
            question: `Which day (${label})?`,
            answers: [{ label: "Monday" }, { label: "Tuesday" }],
          },
          (turn, chatId) =>
            askQuestion(turn, chatId, {
              question: `Which day (${label})?`,
              answers: [{ label: "Monday" }, { label: "Tuesday" }],
            }),
        );
        yield* queue.finish({ orgId, wakeupId: dayTurn.wakeupId, status: "completed" });
        yield* chat.send(rhea, {
          chatId: direct.chatId,
          body: "Tuesday",
          clientMessageId: `reply-tuesday-${label}`,
        });
        const laterTurn = yield* askTurn(followUp, direct.chatId, rhea);
        const closedDay = yield* inAskTurn(
          laterTurn,
          "avalon_ask",
          { close: dayAsk.askId, answer: "Tuesday" },
          (turn, chatId) => askQuestion(turn, chatId, { close: dayAsk.askId, answer: "Tuesday" }),
        );
        assert.strictEqual(
          decode((yield* chat.readAsk([rhea], dayAsk.askId)).widget.state).answerWords,
          "Tuesday",
        );
        assert.include(closedDay.note, "Tuesday");
        yield* queue.finish({ orgId, wakeupId: laterTurn.wakeupId, status: "completed" });
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "asking a second person about the same subject does not replace the first person's ask",
  () =>
    Effect.gen(function* () {
      const { open, asks, sql } = yield* seed();
      const forRhea = yield* open({
        to: rhea.personId,
        about: ["W-4"],
        question: "Rhea, approve W-4?",
      });
      const forZoya = yield* open({
        to: zoya.personId,
        about: ["W-4"],
        question: "Zoya, is W-4 packed?",
      });
      assert.isNull((yield* asks.read(forRhea.askId, [rhea])).widget.closedAt);
      assert.isNull((yield* asks.read(forZoya.askId, [zoya])).widget.closedAt);
      assert.deepStrictEqual(
        yield* sql<{ askId: string; ending: string | null }>`SELECT ask_id AS "askId", ending
        FROM avalon_asks WHERE org_id = ${orgId} AND ask_id IN (${forRhea.askId}, ${forZoya.askId})
        ORDER BY serial`,
        [
          { askId: forRhea.askId, ending: null },
          { askId: forZoya.askId, ending: null },
        ],
      );
    }).pipe(Effect.provide(layer)),
);
