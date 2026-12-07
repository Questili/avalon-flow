import { detailCases } from "../chat-shell/web-detail-cases.ts";
import { postButton } from "../chat-messages/fixtures.ts";
import { serverFailure } from "../../faults/scenario-rules.ts";
import type { SimRule, SimScenario, WebAction } from "../../types.ts";
import { rpcWitness } from "./browser-witness.ts";

type Case = {
  readonly name: string;
  readonly route: string;
  readonly method: string;
  readonly anchor: string;
  readonly steps?: ReadonlyArray<WebAction>;
  readonly setup?: SimScenario["setup"];
  readonly supportingRules?: ReadonlyArray<SimRule>;
  readonly mode?: "bandwidth" | "late" | "mid" | "mid-then-wait";
};

const workBehind = "Too many changes waiting. Resume from the last received number.";
const legacyMoney = [
  {
    id: "legacy-money-refreshes",
    match: { method: "kin.refreshes.subscribe" },
    action: { kind: "replace", value: { streams: ["pulse", "open"] } },
  },
] as const satisfies ReadonlyArray<SimRule>;

export function rpcCase({
  name,
  route,
  method,
  anchor,
  steps,
  setup,
  supportingRules,
  mode,
}: Case): SimScenario {
  const id = `faults.${name}`;
  const failure = mode === "late" || mode === "mid" || mode === "mid-then-wait";
  const chunks = mode === "mid" || mode === "mid-then-wait" ? 1 : 0;
  const delay = 1200;
  const error = failure
    ? serverFailure(method, "unavailable", method === "kin.work.subscribe" ? workBehind : undefined)
    : undefined;
  const rule: SimRule = {
    id,
    match: { method },
    action: error
      ? { kind: "fail", error, afterMs: delay, ...(chunks ? { afterItems: chunks } : {}) }
      : mode === "bandwidth"
        ? { kind: "bandwidth", bytesPerSecond: 1024 }
        : { kind: "delay", ms: delay },
    ...(failure ? { times: 1 } : {}),
  };
  return {
    id,
    title: `${name.replaceAll("-", " ")}: ${mode ?? "after a delayed reply"}`,
    covers: [],
    as: "owner",
    open: { web: route },
    ...(setup
      ? {
          setup: async (sim) => {
            const preparation = await setup(sim);
            await sim.addRule(rule);
            return preparation;
          },
        }
      : { rules: [...(supportingRules ?? []), rule] }),
    settle: "idle",
    webProof: {
      ...rpcWitness(
        method,
        error
          ? { kind: "failure", message: error.message, chunks, minimum: delay - 150 }
          : { kind: "slow", minimum: mode === "bandwidth" ? 400 : delay - 150 },
      ),
      ...(steps ? { steps } : {}),
      expectedRules: [id],
      witness: [{ target: anchor, scroll: true }],
    },
  };
}

const readyChat = "text:Wrote the brief.";
const task = "prefix:Design the booking flow screens";
const money = "text:Clients owe you";
const history = detailCases["chat-earlier-available"].scenario;
export const rpcCases = {
  chat: rpcCase({
    name: "chat-partial-then-failed",
    route: "chat:chief",
    method: "kin.chat.subscribe",
    anchor: readyChat,
    mode: "mid-then-wait",
  }),
  inbox: rpcCase({
    name: "inbox-fails-midstream",
    route: "home",
    method: "kin.chats.subscribe",
    anchor: "contains:Chief of staff",
    mode: "mid",
  }),
  history: rpcCase({
    name: "history-fails-after-latest",
    route: history.open.web!,
    method: "kin.chat.history",
    anchor: "text:Retry loading earlier",
    mode: "late",
    ...(history.setup ? { setup: history.setup } : {}),
    steps: [{ do: "tap", target: "Load earlier" }],
  }),
  send: rpcCase({
    name: "send-fails-after-delay",
    route: "chat:person/meera",
    method: "kin.messages.send",
    anchor: "text:Paper proofs are ready for collection.",
    mode: "late",
    steps: [
      {
        do: "type",
        target: "css=textarea[data-kin-composer]",
        value: "Paper proofs are ready for collection.",
      },
      { do: "tap", target: postButton },
    ],
  }),
  work: rpcCase({
    name: "work-changes-fail-midstream",
    route: "tasks",
    method: "kin.work.subscribe",
    anchor: task,
    mode: "mid",
  }),
  tasks: rpcCase({ name: "task-list-slow", route: "tasks", method: "kin.work.list", anchor: task }),
  record: rpcCase({
    name: "task-record-slow",
    route: "tasks?task=W-1",
    method: "kin.work.get",
    anchor: "text:Design the booking flow screens",
  }),
  clients: rpcCase({
    name: "client-list-slow",
    route: "clients",
    method: "kin.work.parties",
    anchor: "text:Lumen Grove Clinics",
  }),
  client: rpcCase({
    name: "client-record-slow",
    route: "clients?client=C-1",
    method: "kin.work.party",
    anchor: "contains:Lumen Grove",
  }),
  projects: rpcCase({
    name: "project-list-slow",
    route: "clients?tab=projects",
    method: "kin.work.projects",
    anchor: "contains:Lumen Grove",
  }),
  project: rpcCase({
    name: "project-record-slow",
    route: "clients?project=P-1",
    method: "kin.work.project",
    anchor: "contains:Lumen Grove",
  }),
  money: rpcCase({
    name: "money-on-slow-link",
    route: "money",
    method: "kin.money.subscribe",
    anchor: money,
    mode: "bandwidth",
  }),
  summary: rpcCase({
    name: "money-summary-slow",
    route: "money",
    method: "kin.work.money",
    anchor: money,
    supportingRules: legacyMoney,
  }),
  bills: rpcCase({
    name: "bill-batches-slow",
    route: "money?bills=true",
    method: "kin.bills.list",
    anchor: "text:Scanned bills",
  }),
  receipts: rpcCase({
    name: "receipt-list-slow",
    route: "money?money=more",
    method: "kin.work.receipts",
    anchor: "text:Quotes",
    supportingRules: legacyMoney,
  }),
  docs: rpcCase({
    name: "document-list-slow",
    route: "docs",
    method: "kin.docs.list",
    anchor: "text:Lumen Grove booking app: brief",
  }),
  doc: rpcCase({
    name: "document-record-slow",
    route: "docs?doc=D-10",
    method: "kin.docs.get",
    anchor: "css=article h2",
  }),
} as const;
