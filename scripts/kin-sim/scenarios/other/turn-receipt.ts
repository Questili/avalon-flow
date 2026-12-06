import { KinChatStreamEvent, KinLeadsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { replace } from "./list-variants.ts";
import { hang, readFault } from "./read-faults.ts";
import type { SimRule, SimScenario } from "./types.local.ts";

const assistant = "Chief of staff";
const method = "kin.chat.subscribe";
const action = "kin.lead.undoChange";
const title = "Winter print handoff";
const codec = Schema.toCodecJson(KinChatStreamEvent);
const decode = Schema.decodeUnknownSync(Schema.Array(codec));
const encode = Schema.encodeSync(codec);
const decodeLeads = Schema.decodeUnknownSync(Schema.toCodecJson(KinLeadsListResult));

function reply(extra: ReadonlyArray<SimRule> = []) {
  const setup: NonNullable<SimScenario["setup"]> = async (sim) => {
    const { leads } = decodeLeads(await sim.rpc("owner", "kin.leads.list"));
    const chief = leads.find(({ name }) => name === assistant);
    if (chief === undefined) throw new Error("Expected the lifecycle seed's Chief of staff");
    const { ownerChatId: chatId, agentId } = chief;
    const events = decode(await sim.rpc("owner", method, { chatId }));
    const backlog = events.find((event) => event._tag === "backlog");
    const message = backlog?.messages.findLast(
      (entry) => entry.author._tag === "agent" && entry.status === "posted",
    );
    if (backlog === undefined || message === undefined)
      throw new Error("Expected a seeded agent reply");
    const { form: _form, progress: _progress, refs: _refs, links: _links, ...plain } = message;
    const rule = replace(
      method,
      encode({
        ...backlog,
        messages: [
          {
            ...plain,
            body: "I logged the winter print handoff and added a courier follow-up.",
            turnChanges: {
              count: 2,
              more: 0,
              items: [
                {
                  key: "W-1",
                  title,
                  what: "created",
                  change: { agentId, seq: 11 },
                  undoable: true,
                  undone: false,
                },
                {
                  key: "W-2",
                  title: "Courier deposit",
                  what: "added a note",
                  change: { agentId, seq: 12 },
                  undoable: false,
                  undone: false,
                },
              ],
            },
          },
        ],
        reactions: [],
        widgets: [],
      }),
    );
    await sim.setRules([{ ...rule, match: { method, payloadContains: { chatId } } }, ...extra]);
  };
  return setup;
}

export const receiptReady = {
  id: "other.turn-receipt.ready",
  title: "Agent reply: see the changes made on the turn",
  covers: ["web.turn-receipt.popover", "web.turn-receipt.variant-row-undo-undo-canundo"],
  as: "owner",
  open: {
    web: "/kin",
    phone: "Open Chief of staff in Chats and tap Changed W-1 and W-2 under the reply",
  },
  setup: reply(),
  steps: [
    { do: "tap", target: assistant },
    { do: "tap", target: "Changed W-1 and W-2. Show the changes" },
  ],
  settle: { text: title },
} satisfies SimScenario;

const undoSteps = [...receiptReady.steps, { do: "tap", target: "Undo W-1: created" }] as const;

export const receiptUndoPending = {
  ...receiptReady,
  id: "other.turn-receipt.undo-pending",
  title: "Agent reply: its Undo is still in progress",
  covers: ["web.turn-receipt.pending-kin-agent-changes-undo"],
  setup: reply([hang(action)]),
  steps: undoSteps,
  settle: { text: "Undoing…" },
} satisfies SimScenario;

export const receiptUndoRefused = {
  ...receiptReady,
  id: "other.turn-receipt.undo-refused",
  title: "Agent reply: its Undo is refused",
  covers: [
    "web.turn-receipt.failed-asyncresult-isfailure-outcome",
    "web.turn-receipt.failed-refused-id-row-id",
  ],
  setup: reply([readFault(action, "refused")]),
  steps: undoSteps,
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;
