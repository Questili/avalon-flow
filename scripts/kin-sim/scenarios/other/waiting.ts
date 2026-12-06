import { otherWebProof } from "./proof-expectations.ts";
import {
  KinAsksGetRpc,
  KinChoiceCardState,
  KinLeadsListResult,
  KinOpenEvent,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));
const decodeOpen = Schema.decodeUnknownSync(Schema.toCodecJson(KinOpenEvent));
const decodeCard = Schema.decodeUnknownSync(Schema.toCodecJson(KinAsksGetRpc.successSchema));
const decodeChoice = Schema.decodeUnknownSync(Schema.toCodecJson(KinChoiceCardState));
const label = "Shall we keep the winter catalogue's print date?";
const reply = "Keep the date";
const move = "Move it one week";
const method = "kin.widgets.act";
const askRead = "kin.asks.get";
const askId = "sim-print-date-ask";
const owner = "kin-default-owner";
const options = [
  { optionId: "keep", label: reply },
  { optionId: "move", label: move },
];
const detail = "The print workshop is holding a slot for the winter catalogue.";

type CardRead = "blocks" | "legacy" | "failed" | "gone";
function seededQuestion(
  extra: ReadonlyArray<SimRule> = [],
  optionsFor: {
    readonly forTeammate?: boolean;
    readonly card?: CardRead;
    readonly outsideChat?: boolean;
  } = {},
) {
  return async (sim: SimHandle) => {
    const { leads } = decodeLeads(await sim.rpc("owner", "kin.leads.list"));
    const finance = leads.find(({ name }) => name === "Finance");
    if (finance === undefined) throw new Error("The lifecycle seed's Finance agent is required");
    const at = "2026-12-06T09:00:00.000Z";
    const widgetId = "sim-print-date-widget";
    const messageId = "sim-print-date-message";
    const card = optionsFor.card;
    const snapshot = decodeOpen({
      _tag: "snapshot",
      hash: "fixture-open-questions",
      read: {
        asOf: at,
        counts: {
          needsYou: optionsFor.forTeammate ? 0 : 1,
          waiting: optionsFor.forTeammate ? 0 : 1,
          tasks: 0,
        },
        rows: [
          {
            id: "waiting:sim-print-date",
            late: false,
            item: {
              _tag: "waiting",
              waiting: {
                waitingId: "sim-print-date",
                orgId: finance.orgId,
                personId: owner,
                chatId: optionsFor.outsideChat ? "sim-unshared-print-chat" : finance.ownerChatId,
                messageId: null,
                widgetId,
                reason: "question",
                createdAt: at,
                resolvedAt: null,
                resolution: null,
                question: label,
                ...(card === undefined ? {} : { askId }),
                ...(optionsFor.forTeammate
                  ? {
                      waitsFor: { personId: "sim-reviewer", name: "Dev Malhotra" },
                      excerpt: detail,
                    }
                  : {}),
                ask: {
                  agent: "Finance",
                  default: null,
                  by: "2027-01-08T10:00:00.000Z",
                  revision: 1,
                  options,
                },
              },
            },
          },
        ],
      },
    });
    const rules = [replace("kin.open.subscribe", snapshot)];
    if (card === "gone" || card === "failed")
      rules.push(readFault(askRead, card === "gone" ? "gone" : "busy"));
    if (card === "blocks" || card === "legacy") {
      rules.push(
        replace(
          askRead,
          decodeCard({
            askId,
            chatId: finance.ownerChatId,
            widget: {
              orgId: finance.orgId,
              chatId: finance.ownerChatId,
              widgetId,
              messageId,
              widgetClass: "native",
              type: "choice",
              revision: 1,
              state: decodeChoice({
                question: label,
                detail,
                options,
                answer: null,
                askId,
                addressedTo: { kind: "owner_level" },
                ...(card === "legacy"
                  ? {}
                  : {
                      blocks: {
                        v: 1,
                        show: [{ type: "text", text: detail, fallback: detail }],
                        ask: [],
                        buttons: [
                          { id: "keep", label: reply, does: "answer", main: true },
                          { id: "move", label: move, does: "answer" },
                        ],
                        status: { text: "Owner or co-owner" },
                      },
                    }),
              }),
              source: null,
              feed: null,
              awaiting: [owner],
              pinnedAt: null,
              closedAt: null,
              updatedAt: at,
            },
          }),
        ),
      );
    }
    await sim.setRules([...rules, ...extra]);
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
  webProof: otherWebProof("other.waiting.answer-pending"),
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

const recheck = "Checking where this question stands…";
const error = {
  ...readFault(method, "changed"),
  action: {
    kind: "fail",
    error: { _tag: "KinChatError", reason: "widget_changed", message: "The print date changed." },
  },
} satisfies SimRule;

export const waitingLegacyReread = {
  ...waitingQuestion,
  id: "other.waiting.legacy-reread",
  title: "Waiting on you: reread an older question after a stale tap",
  covers: ["web.waiting-on-you-question.variant-rereading-2"],
  setup: seededQuestion([error]),
  steps: [...question.steps, { do: "tap", target: reply }],
  settle: { text: recheck },
} satisfies SimScenario;

export const waitingReadFailed = {
  ...waitingQuestion,
  id: "other.waiting.read-failed",
  title: "Waiting on you: a failed card read falls back to its question",
  covers: ["web.waiting-on-you-question.failed-card-null-asyncresult-isfailure-result"],
  setup: seededQuestion([], { card: "failed" }),
} satisfies SimScenario;

export const waitingLegacyCard = {
  ...waitingQuestion,
  id: "other.waiting.legacy-card",
  title: "Waiting on you: an older card uses its two-option presentation",
  covers: ["web.waiting-on-you-question.variant-view-null-view-kind-blocks"],
  setup: seededQuestion([], { card: "legacy" }),
} satisfies SimScenario;

export const waitingGone = {
  ...waitingQuestion,
  id: "other.waiting.card-gone",
  title: "Waiting on you: an unshared card leaves only a line",
  covers: ["web.waiting-on-you-question.variant-card-kind-line"],
  setup: seededQuestion([], { card: "gone" }),
  settle: { text: "Question · Finance" },
} satisfies SimScenario;

export const waitingFullCard = {
  ...waitingQuestion,
  id: "other.waiting.full-card",
  title: "Waiting on you: open the whole question card",
  covers: [
    "web.waiting-on-you-question.dialog",
    "web.waiting-on-you-question.variant-card-kind-card",
  ],
  setup: seededQuestion([], { card: "blocks" }),
  steps: [...question.steps, { do: "tap", target: "Open" }],
  settle: { text: `${label} › ${detail}` },
} satisfies SimScenario;

export const waitingCardPending = {
  ...waitingQuestion,
  id: "other.waiting.card-pending",
  title: "Waiting on you: the one-tap answer is pending",
  covers: ["web.waiting-on-you-question.pending"],
  setup: seededQuestion([hang(method)], { card: "blocks" }),
  steps: [...question.steps, { do: "tap", target: reply }],
  settle: { text: reply },
} satisfies SimScenario;

export const waitingCardFailed = {
  ...waitingCardPending,
  id: "other.waiting.card-failed",
  title: "Waiting on you: the one-tap answer is refused",
  covers: ["web.waiting-on-you-question.failed-asyncresult-isfailure-posted"],
  setup: seededQuestion([readFault(method, "invalid")], { card: "blocks" }),
  settle: { text: "This card can't take that answer any more." },
} satisfies SimScenario;

export const waitingCardReread = {
  ...waitingCardPending,
  id: "other.waiting.card-reread",
  title: "Waiting on you: checking a changed card before accepting another answer",
  covers: ["web.waiting-on-you-question.variant-rereading"],
  setup: seededQuestion([error], { card: "blocks" }),
  settle: { text: recheck },
} satisfies SimScenario;

export const waitsForTeammate = {
  ...waitingQuestion,
  id: "other.waits-for.teammate",
  title: "Waiting on you: a question only Dev can answer",
  covers: ["web.waits-for.badge-outline", "web.waits-for.variant-open"],
  setup: seededQuestion([], { forTeammate: true }),
  steps: [
    ...question.steps,
    { do: "tap", target: "Waiting for Dev Malhotra, 1 item" },
    { do: "tap", target: label },
  ],
  settle: { text: "Only Dev Malhotra can answer this. You can look at it here." },
} satisfies SimScenario;

export const waitingDialogRetry = {
  ...waitingQuestion,
  id: "other.waiting.dialog-retry",
  webProof: otherWebProof("other.waiting.dialog-retry"),
  title: "Needs attention: the full question read failed and can be retried",
  covers: [
    "web.waiting-on-you-question.failed-const-failure-asyncresult-isfailure-result",
    "web.waiting-on-you-question.failed-failure-retry",
  ],
  open: {
    web: "/kin",
  },
  setup: seededQuestion([], { card: "failed", outsideChat: true }),
  steps: [{ do: "tap", target: label }],
  settle: { text: "Try again" },
} satisfies SimScenario;
