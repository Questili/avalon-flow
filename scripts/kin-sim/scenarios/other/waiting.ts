import { KinLeadsListResult, KinOpenEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
const decodeOpen = Schema.decodeUnknownSync(Schema.toCodecJson(KinOpenEvent));
const label = "Shall we keep the winter catalogue's print date?";
const reply = "Keep the date";
const method = "kin.widgets.act";

function seededQuestion(extra: ReadonlyArray<SimRule> = [], forTeammate = false) {
  return async (sim: SimHandle) => {
    const { leads } = decodeLeads(await sim.rpc("owner", "kin.leads.list"));
    const finance = leads.find(({ name }) => name === "Finance");
    if (finance === undefined) throw new Error("The lifecycle seed's Finance agent is required");
    const at = "2026-12-06T09:00:00.000Z";
    const snapshot = {
      _tag: "snapshot",
      hash: "fixture-open-questions",
      read: {
        asOf: at,
        counts: { needsYou: 1, waiting: 1, tasks: 0 },
        rows: [
          {
            id: "waiting:sim-print-date",
            late: false,
            item: {
              _tag: "waiting",
              waiting: {
                waitingId: "sim-print-date",
                orgId: finance.orgId,
                personId: "kin-default-owner",
                chatId: finance.ownerChatId,
                messageId: null,
                widgetId: "sim-print-date-widget",
                reason: "question",
                createdAt: at,
                resolvedAt: null,
                resolution: null,
                question: label,
                ...(forTeammate
                  ? { waitsFor: { personId: "sim-reviewer", name: "Dev Malhotra" } }
                  : {}),
                ask: {
                  agent: "Finance",
                  default: null,
                  by: "2027-01-08T10:00:00.000Z",
                  revision: 1,
                  options: [
                    { optionId: "keep", label: reply },
                    { optionId: "move", label: "Move it one week" },
                  ],
                },
              },
            },
          },
        ],
      },
    };
    decodeOpen(snapshot);
    await sim.setRules([replace("kin.open.subscribe", snapshot), ...extra]);
  };
}

const question = {
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chats, then Waiting on you and the print date question",
  },
  setup: seededQuestion(),
  steps: [{ do: "tap", target: "Waiting on you" }],
} as const;

export const waitingQuestion = {
  ...question,
  id: "other.waiting.question",
  title: "Waiting on you: Finance's unanswered print date question",
  covers: ["web.waiting-on-you-question.loading-askid-undefined"],
  settle: { text: "Move it one week" },
} satisfies SimScenario;

export const waitingPending = {
  ...question,
  id: "other.waiting.answer-pending",
  title: "Waiting on you: the answer is still being saved",
  covers: [
    "web.waiting-on-you-question.pending-2",
    "web.waiting-on-you-question.pending-kin-choice-dismiss-copy-dismissname",
  ],
  setup: seededQuestion([hang(method)]),
  steps: [...question.steps, { do: "tap", target: reply }],
  settle: { text: reply },
} satisfies SimScenario;

export const waitingFailure = {
  ...question,
  id: "other.waiting.answer-failed",
  title: "Waiting on you: the answer fails without disappearing",
  covers: ["web.waiting-on-you-question.failed-asyncresult-isfailure-result"],
  setup: seededQuestion([readFault(method, "invalid")]),
  steps: [...question.steps, { do: "tap", target: reply }],
  settle: { text: "This card can't take that answer any more." },
} satisfies SimScenario;
