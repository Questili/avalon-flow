import { Schema } from "effect";
import { KinChatMembersResult, KinChatStreamEvent } from "@t3tools/contracts";
import { chat, printableGroup, seedFor, toChat, webCase } from "./fixture.ts";
import type { SimHandle } from "./types.local.ts";

const view = (name: string) => "web.kin-chat." + name;
const decodeEvent = Schema.decodeUnknownSync(KinChatStreamEvent);
const decodeEvents = Schema.decodeUnknownSync(Schema.Array(KinChatStreamEvent));
const decodeMembers = Schema.decodeUnknownSync(KinChatMembersResult);
const fixedAt = "2026-12-06T09:05:00.000Z";
const liveGroup = "Print samples live updates";
const sampleHistory = "Review the tiny labels, then compare all three paper weights. ".repeat(7);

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

const landingGroup = "Final sheet of proofs";
const landingWake = "sim-final-print-proof";

async function landingContact(sim: SimHandle) {
  const chatId = await printableGroup(sim, landingGroup, { agents: true });
  const seed = await seedFor(sim);
  return { chatId, agentId: seed.agents.chief!.agentId, personId: seed.people.owner!.personId };
}

async function giveLandingEvent(sim: SimHandle, chatId: string, event: unknown) {
  if ((await sim.inject(chat, decodeEvent(event), { chatId })) === 0) {
    throw new Error("The active chat did not receive its simulated landing event.");
  }
}

async function mountWorkingFace(sim: SimHandle) {
  const { chatId, agentId, personId } = await landingContact(sim);
  await giveLandingEvent(sim, chatId, {
    _tag: "presence",
    agentId,
    presence: {
      agentId,
      wakeupId: landingWake,
      state: "working",
      label: "Checking the final print proof",
      startedByPersonId: personId,
      startedAt: fixedAt,
      since: fixedAt,
    },
  });
}

async function landWorkingFace(sim: SimHandle) {
  const { chatId, agentId, personId } = await landingContact(sim);
  const members = decodeMembers(await sim.rpc("owner", "kin.chat.members", { chatId }));
  const member = members.members.find(
    (one) => one.principal._tag === "agent" && one.principal.agentId === agentId,
  );
  if (!member) throw new Error("The fixture group must include Chief of staff.");
  await giveLandingEvent(sim, chatId, {
    _tag: "message",
    message: {
      orgId: "kin-default",
      chatId,
      messageId: "sim-final-proof-reply",
      seq: 1,
      author: {
        _tag: "agent",
        agentId,
        memberId: member.memberId,
        ownerPersonId: personId,
        threadId: "sim-final-proof-thread",
      },
      authorRole: "owner",
      kind: "text",
      body: "Print proof approved. The cotton stock keeps the small type readable.",
      sourceWakeupId: landingWake,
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
  await giveLandingEvent(sim, chatId, { _tag: "presence", agentId, presence: null });
}

export const liveFeedCases = {
  "chat-working-face-lands": webCase(
    "chat-working-face-lands",
    "A completed turn briefly leaves its avatar where the working line was",
    [view("loading-row-undefined")],
    { css: 'main .h-9[aria-hidden="true"] [data-kin-avatar="agent"]' },
    {
      setup: async (sim) => toChat(sim, (await landingContact(sim)).chatId),
      when: { text: "No messages yet" },
      onPage: mountWorkingFace,
      screenAt: Date.parse(fixedAt) + 20_000,
      steps: [{ do: "wait", target: "Checking the final print proof" }],
      afterSteps: landWorkingFace,
      transient: true,
    },
  ),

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
} as const;
