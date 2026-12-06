import { KinAgentId, KinWakeupId } from "@t3tools/contracts";
import { inboxRows, seedFor, waitingRules } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle, SimRule } from "../../../types.ts";
import { at, reject, returnValue, tap, wait, waiting } from "./recipe.ts";

const atTime = "2026-12-06T09:00:00.000Z";
const question = "Which paper sample should the printers use?";
const excerpt = "The matte proofs arrived with the sample tray.";
const status = "The printer needs the stock choice before making the next proof.";
const firstAnswer = "Use the matte sample";
const ask = {
  agent: "Chief of staff",
  default: null,
  by: "2030-12-06T09:00:00.000Z",
  revision: 1,
  options: [
    { optionId: "matte", label: firstAnswer },
    { optionId: "gloss", label: "Use gloss" },
  ],
};
const openQuestion = { reason: "question", widgetId: "choice:sim-matte-paper", ask, status };
const waitee = "Meera Iyer";
const waitFold = "Waiting for " + waitee + " · 1";
const waitRow = "Question · Chief of staff, " + question + ", Waits for " + waitee;
const answer = "kin.widgets.act";

type Kind = "plain" | "approval" | "question" | "ask" | "asking" | "other" | "open";

function fixture(kind: Kind, count = 1, action?: SimRule) {
  return {
    rules: null,
    setup: async (sim: SimHandle) => {
      const seed = await seedFor(sim);
      const chatId = seed.agents.chief?.ownerChatId;
      const personId = seed.people.owner?.personId;
      const otherId = seed.people.meera?.personId;
      const rows = await inboxRows(sim);
      const agentId = seed.agents.chief?.agentId;
      const chief = rows.find((row) => row.chatId === chatId);
      if (!chief || !chatId || !personId || !otherId || !agentId)
        throw new Error("Missing seeded waiting fixture");
      const wakeUp = {
        agentId: KinAgentId.make(agentId),
        wakeupId: KinWakeupId.make("sim-waiting-question"),
      };
      const items = Array.from({ length: count }, (_, index) => ({
        waitingId: "sim-paper-check-" + index,
        orgId: chief.orgId,
        chatId,
        personId,
        messageId: null,
        reason: "suggestion",
        widgetId: null,
        createdAt: atTime,
        resolvedAt: null,
        resolution: null,
        question:
          count === 1
            ? question
            : `Paper batch ${index + 1}: Choose stock for the new Ambermill exhibition proof.`,
        ...(kind === "approval"
          ? { reason: "approval", widgetId: "kin-approval:sim-paper-proof" }
          : {}),
        ...(kind === "question" || kind === "asking" || kind === "other"
          ? { reason: "question" }
          : {}),
        ...(kind === "ask" || kind === "open" ? openQuestion : {}),
        ...(kind === "open" ? { askId: "sim-paper-ask" } : {}),
        ...(kind === "asking" ? { ordinaryTurnAsk: wakeUp } : {}),
        ...(kind === "other" ? { waitsFor: { name: waitee, personId: otherId }, excerpt } : {}),
      }));
      await sim.setRules([
        ...waitingRules(
          kind === "asking"
            ? rows.map((row) => (row === chief ? { ...row, activeWakeups: [wakeUp] } : row))
            : rows,
          items,
        ),
        ...(kind === "open"
          ? [
              returnValue("kin.asks.get", {
                askId: "sim-paper-ask",
                chatId,
                widget: {
                  orgId: chief.orgId,
                  chatId,
                  widgetId: openQuestion.widgetId,
                  messageId: "sim-paper-ask-message",
                  widgetClass: "native",
                  type: "choice",
                  revision: 1,
                  state: {
                    question,
                    detail: excerpt,
                    addressedTo: { kind: "owner_level" },
                    options: ask.options,
                    answer: null,
                  },
                  source: null,
                  feed: null,
                  awaiting: [personId],
                  pinnedAt: null,
                  closedAt: null,
                  updatedAt: atTime,
                },
              }),
            ]
          : []),
        ...(action === undefined ? [] : [action]),
      ]);
    },
  };
}

export const waitingRecipes = {
  "waiting.plain": at(waiting, question, fixture("plain")),
  "waiting.huge": at(waiting, "Paper batch 1: Choose stock", fixture("plain", 48)),
  "waiting.approvals": at(waiting, "Open in chat", fixture("approval")),
  "waiting.asks-open-chat": at(waiting, "Question · Chief of staff", fixture("question"), {
    type: "Button",
  }),
  "waiting.asks-inline": at(waiting, firstAnswer, fixture("ask")),
  "waiting.asks-asking": at(waiting, "Asking now…", fixture("asking")),
  "waiting-ask.open": at(waiting, excerpt, {
    ...fixture("open"),
    steps: [wait("Open"), tap("Open")],
  }),
  "waiting-ask.status": at(waiting, status, fixture("ask")),
  "waiting-ask.problem": at(waiting, "The print room is busy. Check again in a moment.", {
    ...fixture(
      "ask",
      1,
      reject(answer, "unavailable", "The print room is busy. Check again in a moment."),
    ),
    steps: [wait(firstAnswer), tap(firstAnswer)],
  }),
  "waiting-ask.rereading": at(waiting, "Checking where this question stands…", {
    ...fixture("ask", 1, reject(answer, "widget_changed", "The paper choice changed.")),
    steps: [wait(firstAnswer), tap(firstAnswer)],
    settle: { ms: 0 },
  }),
  "waiting-banner.one": at("kin", "1 item: 1 suggestion", fixture("plain"), { aboveDock: true }),
  "waiting-banner.many": at("kin", "5 items: 5 suggestions", fixture("plain", 5), {
    aboveDock: true,
  }),
  "waits-for.closed": at(
    waiting,
    "Waits for " + waitee,
    {
      ...fixture("other"),
      steps: [wait(waitFold), tap(waitFold)],
    },
    { expanded: false, type: "Button" },
  ),
  "waits-for.open": at(waiting, "Only Meera Iyer can answer this. You can look at it here.", {
    ...fixture("other"),
    steps: [wait(waitFold), tap(waitFold), wait(question), tap(waitRow)],
  }),
};
