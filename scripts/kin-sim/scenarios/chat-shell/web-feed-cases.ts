import { Schema } from "effect";
import {
  KinAccessMeResult,
  KinChatMembersResult,
  KinChatStreamEvent,
  KinLeadsListResult,
  KinOrgsListResult,
} from "@t3tools/contracts";
import {
  blankChat,
  chat,
  hang,
  inbox,
  inboxRows,
  orgs,
  printableGroup,
  replace,
  seedFor,
  mainChat,
  toChat,
  toMainChat,
  waitingRules,
  webCase,
} from "./fixture.ts";
import type { SimHandle } from "./types.local.ts";

const view = (name: string) => "web.kin-chat." + name;
const decodeMembers = Schema.decodeUnknownSync(KinChatMembersResult);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(KinChatStreamEvent));
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const decodeAccess = Schema.decodeUnknownSync(KinAccessMeResult);
const fixedAt = "2026-12-06T09:05:00.000Z";

function notice(
  kind: "system" | "no-agent" | "open",
  text: string,
): (sim: SimHandle) => Promise<string> {
  return async (sim) => {
    const rows = await inboxRows(sim);
    const room = rows.find((row) => row.kind === "router");
    if (!room) throw new Error("No notifications chat in the lifecycle seed.");
    const messageId =
      kind === "no-agent"
        ? "kin-no-lead:print-sim"
        : kind === "open"
          ? "kin-assign-print-sim"
          : "sim-print-system";
    const seed = await seedFor(sim);
    const feed = decodeEvent({
      ...blankChat,
      lastSeq: 1,
      messages: [
        {
          orgId: room.orgId,
          chatId: room.chatId,
          messageId,
          seq: 1,
          author: { _tag: "system" },
          authorRole: "owner",
          kind: "system",
          body: text,
          intent: null,
          mentions: [],
          replyTo: null,
          floorRunId: null,
          status: "posted",
          sentBy: null,
          widgetId: null,
          editedAt: null,
          createdAt: fixedAt,
        },
      ],
    });
    await sim.addRule(replace(chat, feed));
    if (kind === "no-agent") {
      const rules = waitingRules(rows, [
        {
          waitingId: "sim-no-agent",
          orgId: room.orgId,
          personId: seed.people.owner!.personId,
          chatId: room.chatId,
          messageId,
          widgetId: null,
          reason: "approval",
          createdAt: fixedAt,
          resolvedAt: null,
          resolution: null,
        },
      ]);
      for (const rule of rules) await sim.addRule(rule);
    }
    return toChat(sim, room.chatId);
  };
}

async function working(sim: SimHandle, two: boolean, draft: boolean) {
  const chatId = two
    ? await printableGroup(sim, "Print checks in progress", { agents: true })
    : await printableGroup(sim, "Print check in progress", { agents: true });
  const seed = await seedFor(sim);
  const agentIds = two
    ? [seed.agents.chief!.agentId, seed.agents.finance!.agentId]
    : [seed.agents.chief!.agentId];
  const presence = agentIds.map((agentId, index) => ({
    agentId,
    wakeupId: "sim-proof-wake-" + index,
    startedByPersonId: seed.people.owner!.personId,
    state: draft ? "writing" : "working",
    label: index === 0 ? "Checking the paper sample" : "Checking the printer estimate",
    startedAt: fixedAt,
    since: fixedAt,
  }));
  const drafts = !draft
    ? []
    : [
        {
          draftId: "print-check-draft",
          agentId: agentIds[0],
          sourceWakeupId: "sim-proof-wake-0",
          text: "The cotton paper is slightly warmer than the coated paper. I am comparing the last two...",
        },
      ];
  await sim.addRule(replace(chat, decodeEvent({ ...blankChat, presence, drafts })));
  return toChat(sim, chatId);
}

const held = [chat + ":replace"];

async function agentRows(sim: SimHandle, kind: "fold" | "cards" | "landed") {
  const chatId = await printableGroup(sim, "Paper sample feedback", { agents: true });
  const seed = await seedFor(sim);
  const title = "Select the cotton paper for the first proof";
  const agentIds = [seed.agents.chief!.agentId, seed.agents.finance!.agentId];
  const widgets =
    kind !== "cards"
      ? []
      : ["Inspect the binding samples", "Compare the print proofs"].map((task, index) => ({
          orgId: "kin-default",
          chatId,
          widgetId: "task:sim-print-" + index,
          messageId: "sim-agent-note-" + index,
          widgetClass: "native",
          type: "task",
          revision: 1,
          source: null,
          feed: null,
          awaiting: [],
          pinnedAt: null,
          closedAt: null,
          updatedAt: fixedAt,
          state: {
            taskId: "sim-print-" + index,
            environmentId: seed.environmentId,
            threadId: null,
            remoteEnvironmentId: null,
            title: task,
            model: null,
            status: index === 0 ? "working" : "waiting",
            pullRequests: [],
            lastError: null,
            updatedAt: fixedAt,
          },
        }));
  const messages = [0, 1].map((index) => ({
    orgId: "kin-default",
    chatId,
    messageId: "sim-agent-note-" + index,
    seq: index + 1,
    author: {
      _tag: "agent",
      agentId: agentIds[kind === "fold" ? index : 0],
      memberId: "sim-thread-member-" + index,
      ownerPersonId: seed.people.owner!.personId,
      threadId: "sim-paper-feedback",
    },
    authorRole: "owner",
    kind: "text",
    body:
      kind === "cards"
        ? ""
        : index === 0
          ? "The proof on coated paper loses detail in the shadows."
          : title,
    intent: kind === "fold" && index === 1 ? "decision" : null,
    mentions: [],
    replyTo: null,
    status: "posted",
    sentBy: null,
    editedAt: null,
    createdAt: fixedAt,
    widgetId: widgets[index]?.widgetId ?? null,
    floorRunId: kind === "fold" ? "sim-print-discussion" : null,
  }));
  await sim.addRule(replace(chat, decodeEvent({ ...blankChat, messages, widgets, lastSeq: 2 })));
  const route = await toChat(sim, chatId);
  return kind === "landed" ? route + "?message=sim-agent-note-1" : route;
}

const decodeLeads = Schema.decodeUnknownSync(KinLeadsListResult);
const decodeDirectory = Schema.decodeUnknownSync(KinOrgsListResult);

async function retiredFinance(sim: SimHandle) {
  const seed = await seedFor(sim);
  const agentId = seed.agents.finance!.agentId;
  const [directory, leads] = await Promise.all([
    sim.rpc("owner", orgs).then(decodeDirectory),
    sim.rpc("owner", "kin.leads.list", { includeRetired: true }).then(decodeLeads),
  ]);
  const agent = leads.leads.find((one) => one.agentId === agentId);
  if (!agent) throw new Error("No seeded Finance agent.");
  await sim.setRules([
    replace(orgs, {
      ...directory,
      orgs: directory.orgs.map((one) => ({
        ...one,
        agents: one.agents.map((candidate) =>
          candidate.agentId === agentId ? { ...candidate, retired: true } : candidate,
        ),
      })),
    }),
    replace(
      "kin.leads.list",
      decodeLeads({
        ...leads,
        leads: leads.leads.map((one) =>
          one.agentId === agentId
            ? {
                ...one,
                retired: { at: fixedAt, byPersonId: seed.people.owner!.personId },
              }
            : one,
        ),
      }),
    ),
    replace(chat, blankChat),
  ]);
  return toChat(sim, await mainChat(sim, "owner", "finance"));
}

const liveGroup = "Print samples live updates";
const sampleHistory = "Review the tiny labels, then compare all three paper weights. ".repeat(7);
const sells = "Small-batch letterpress wedding stationery for independent design studios";

async function liveHistory(sim: SimHandle) {
  const chatId = await printableGroup(sim, liveGroup);
  for (let seq = 1; seq <= 16; seq++) {
    await sim.rpc("owner", "kin.messages.send", {
      chatId,
      clientMessageId: "sim-paper-note-" + seq,
      body: "Proof note " + seq + ": " + sampleHistory,
    });
  }
  return toChat(sim, chatId);
}

async function receiveAnotherMessage(sim: SimHandle) {
  const chatId = await printableGroup(sim, liveGroup);
  const seed = await seedFor(sim);
  const personId = seed.people.zoya!.personId;
  const membership = decodeMembers(await sim.rpc("owner", "kin.chat.members", { chatId }));
  const author = membership.members.find(
    (member) => member.principal._tag === "person" && member.principal.personId === personId,
  );
  if (!author) throw new Error("No Zoya membership in the isolated fixture group.");
  const [backlog] = decodeEvents(await sim.rpc("owner", chat, { chatId }));
  if (backlog?._tag !== "backlog") throw new Error("No live backlog to extend.");
  const number = backlog.lastSeq + 1;
  const item = decodeEvent({
    _tag: "message",
    message: {
      orgId: "kin-default",
      chatId,
      messageId: "sim-paper-incoming-" + number,
      seq: number,
      author: { _tag: "human", personId, memberId: author.memberId },
      authorRole: "member",
      kind: "text",
      body: "The printer has a new proof ready.",
      mentions: [],
      intent: null,
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      editedAt: null,
      createdAt: fixedAt,
    },
  });
  if ((await sim.inject(chat, item, { chatId })) === 0)
    throw new Error("No live chat stream got the new message.");
}

export const feedCases = {
  "chat-unseen-messages": webCase(
    "chat-unseen-messages",
    "A new message arrives while the viewer reads earlier messages",
    [view("variant-unseen-0")],
    { text: "New messages" },
    {
      setup: liveHistory,
      when: { css: 'p:has-text("Proof note 16:")' },
      steps: [
        { do: "scroll", target: "css:main .scrollbar-gutter-both", value: "top" },
        { do: "wait", target: 'css:button[aria-label="Scroll to end"]' },
      ],
      afterSteps: receiveAnotherMessage,
    },
  ),
  "chat-intro-company-answer": webCase(
    "chat-intro-company-answer",
    "The introduction reflects what the company said it sells",
    [view("variant-typeof-answer-string")],
    {
      text:
        "You said you sell: " +
        sells +
        ". Say hello and Chief of staff will suggest how to set Avalon Flow up for that.",
    },
    {
      setup: async (sim) => {
        await sim.rpc("owner", "kin.docs.startWhatWeSell", { sells });
        return toMainChat(sim);
      },
      rules: [replace(chat, blankChat)],
    },
  ),

  "chat-cards-group": webCase(
    "chat-cards-group",
    "Two native task cards are grouped under the same agent",
    [view("row.cards-group")],
    { text: "Compare the print proofs" },
    { setup: (sim) => agentRows(sim, "cards"), hits: held },
  ),
  "chat-fold-collapsed": webCase(
    "chat-fold-collapsed",
    "A two-agent discussion is folded to its decision",
    [view("row.fold:collapsed")],
    {
      label:
        "Chief of staff and Finance talked it over · Select the cotton paper for the first proof · 2 messages",
    },
    { setup: (sim) => agentRows(sim, "fold"), hits: held },
  ),
  "chat-land-on-message": webCase(
    "chat-land-on-message",
    "A deep link highlights the message it opens",
    [view("variant-marked-index-landindex")],
    { css: '[class~="bg-primary/10"]:has-text("Select the cotton paper for the first proof")' },
    { setup: (sim) => agentRows(sim, "landed"), hits: held, transient: true },
  ),
  "chat-retired-composer": webCase(
    "chat-retired-composer",
    "A retired agent has a Restore action instead of a composer",
    [view("variant-feed-composer-retired-props-retired-null")],
    { text: "Restore" },
    { setup: retiredFinance, hits: [orgs + ":replace", "kin.leads.list:replace", ...held] },
  ),

  "chat-reply-footer": webCase(
    "chat-reply-footer",
    "The scripted reply reveals what it changed",
    [view("row.reply-footer")],
    { css: 'button[aria-label^="Changed "]' },
    { setup: toMainChat },
  ),
  "chat-system-plain": webCase(
    "chat-system-plain",
    "A plain system line in the chat feed",
    [view("row.system:plain")],
    { text: "The monthly paper-order reminder has moved to Friday." },
    {
      setup: notice("system", "The monthly paper-order reminder has moved to Friday."),
      hits: held,
    },
  ),
  "chat-system-no-agent": webCase(
    "chat-system-no-agent",
    "No agent is running, with an action for the owner",
    [view("row.system:no-agent")],
    { text: "No agent is running" },
    {
      setup: notice(
        "no-agent",
        "No agent is running\n\nNobody is watching the print desk until an agent starts.",
      ),
      hits: [...held, inbox + ":replace", "kin.open.subscribe:replace"],
    },
  ),
  "chat-system-open-task": webCase(
    "chat-system-open-task",
    "A hand-over notice opens the task it names",
    [view("row.system:open-target")],
    { text: "Open task" },
    {
      setup: notice("open", "Meera handed W-1 to you: check the paper samples."),
      hits: held,
    },
  ),
  "chat-streaming-draft": webCase(
    "chat-streaming-draft",
    "An agent's unfinished reply stays on screen",
    [view("row.draft:held")],
    {
      text: "The cotton paper is slightly warmer than the coated paper. I am comparing the last two...",
    },
    {
      setup: (sim) => working(sim, false, true),
      hits: held,
    },
  ),
  "chat-stop-one": webCase(
    "chat-stop-one",
    "An active group turn offers Stop beside the blank composer",
    [view("variant-action-kind-stop-props-stop-null"), view("variant-showname")],
    { label: "Stop Chief of staff" },
    { setup: (sim) => working(sim, false, false), hits: held },
  ),
  "chat-stop-menu": webCase(
    "chat-stop-menu",
    "Two working agents can be stopped separately or together",
    [view("menu"), view("many-targets-length-1")],
    { text: "Stop all" },
    {
      setup: (sim) => working(sim, true, false),
      hits: held,
      steps: [{ do: "tap", target: 'css:button[aria-label="Stop"]' }],
    },
  ),
  "chat-intro-country": webCase(
    "chat-intro-country",
    "The first-agent introduction offers the company country action",
    [view("first-run-countryfirst")],
    { text: "Choose your company's country" },
    {
      setup: async (sim) => {
        const access = decodeAccess(await sim.rpc("owner", "kin.access.me"));
        await sim.setRules([
          replace("kin.access.me", { ...access, countryNeeded: true }),
          replace(chat, blankChat),
        ]);
        return toMainChat(sim);
      },
      hits: ["kin.access.me:replace", ...held],
    },
  ),
  "chat-header-title-loading": webCase(
    "chat-header-title-loading",
    "Chat header still waiting for its agent's identity",
    [view("loading")],
    { css: 'main h1 [data-slot="skeleton"]' },
    {
      setup: toMainChat,
      rules: [hang(orgs)],
    },
  ),
} as const;
