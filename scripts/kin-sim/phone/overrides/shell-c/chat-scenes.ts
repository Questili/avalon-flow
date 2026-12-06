import { KinChatStreamEvent, KinRecordDetail } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ORG } from "../../../../kin-verify/instance.ts";
import { blankChat, mainChat, seedFor, snapshot } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle, SimRule } from "../../../types.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import { at, chief, hold, reject, returnValue, scroll, tap, wait } from "./recipe.ts";
import { task } from "./screens.ts";

const date = "2026-12-06T09:00:00.000Z";
const pinName = "Ambermill exhibition proof";
const pinSheetSteps = [wait(pinName), tap(pinName + ", Open")];
const pinList = "kin.chat.pins";
const unpin = "kin.chat.unpin";
const pinTask = "kin.chat.pin";
const inbox = "kin.chats.subscribe";
const pinPicker = [tap("More"), tap("Pin to a chat")];
const itemMethod = "kin.work.get";
const decodeItem = Schema.decodeUnknownSync(KinRecordDetail);
const decodeFeed = Schema.decodeUnknownSync(KinChatStreamEvent);
const change = "checked the exhibition layout";
const receipt = "Changed W-1. Show the changes";
const paper = "Keep the matte proof in the paper tray.";
const earlier = "Use the flat envelopes for the first proof.";
const current = "Place the finished proof in the print room.";
const receiptSteps = [wait("Changed W-1"), tap(receipt)];

const pins = (count: number) =>
  returnValue(pinList, {
    pins: Array.from({ length: count }, (_, index) => ({
      _tag: "task",
      key: `W-${index + 1}`,
      title: index === 0 ? pinName : `Ambermill paper batch ${index + 1}`,
      pinId: `sim-paper-proof-${index + 1}`,
      pinnedAt: date,
      pinnedBy: "Piper Vale",
      state: "open",
      dueAt: null,
      dueAllDay: false,
      late: false,
    })),
  });

function phoneFeed(count: number, receiptMore?: number, action?: SimRule, teammate = false) {
  return {
    setup: async (sim: SimHandle) => {
      const seed = await seedFor(sim);
      const agent = seed.agents.chief;
      const owner = seed.people.owner;
      if (!agent || !owner) throw new Error("Expected the seeded owner and chief");
      const chatId = teammate ? await mainChat(sim, "teammate") : agent.ownerChatId;
      const messages = Array.from({ length: count }, (_, index) => ({
        orgId: ORG,
        chatId,
        messageId: "sim-phone-proof-" + (index + 1),
        seq: index + 1,
        author: {
          _tag: "agent",
          agentId: agent.agentId,
          memberId: "sim-phone-chief-member",
          ownerPersonId: owner.personId,
          threadId: "sim-phone-chief-thread",
        },
        authorRole: "owner",
        kind: "text",
        body:
          count === 1
            ? "The layout proof is ready to check."
            : `Print proof ${index + 1}: Check the paper trim and the colour sample against the proof from yesterday.`,
        intent: "answer",
        mentions: [],
        replyTo: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        widgetId: null,
        editedAt: null,
        createdAt: date,
        ...(receiptMore === undefined
          ? {}
          : {
              turnChanges: {
                count: 1 + receiptMore,
                more: receiptMore,
                items: [
                  {
                    key: "W-1",
                    kind: "task",
                    title: pinName,
                    what: change,
                    change: { agentId: agent.agentId, seq: 1 },
                    undoable: true,
                    undone: false,
                  },
                ],
              },
            }),
      }));
      const feed = decodeFeed({ ...blankChat, lastSeq: count, messages });
      await sim.setRules([
        returnValue("kin.chat.subscribe", feed),
        ...(action === undefined ? [] : [action]),
      ]);
    },
  };
}

const versions = {
  setup: async (sim: SimHandle) => {
    const held = decodeItem(await sim.rpc("owner", itemMethod, { key: "W-1" }));
    const base = { at: date, by: { _tag: "system" }, via: "worker", kind: "updated" };
    const notes = (from: string, to: string, seq: number) => ({
      ...base,
      seq,
      fields: [{ field: "notes", from, to }],
    });
    const item = decodeItem({
      ...held,
      notes: current,
      lookedAt: "2026-12-05T09:00:00.000Z",
      changes: [notes(paper, current, 302), notes(earlier, paper, 301)],
    });
    await sim.setRules([returnValue(itemMethod, item)]);
  },
};
const earlierSteps = [scroll(780), wait("2 earlier versions"), tap("2 earlier versions")];

export const chatRecipes: Readonly<Record<string, PhoneOverride>> = {
  "pin-to-chat.loading": at(task, "Loading chats…", { rules: [hold(inbox)], steps: pinPicker }),
  "pin-to-chat.empty": at(task, "No chats you can pin to.", {
    rules: [returnValue(inbox, snapshot())],
    steps: pinPicker,
  }),
  "pin-to-chat.many": at(task, "Finance", { steps: pinPicker }, { type: "Button" }),
  "pin-to-chat.pinning": at(
    task,
    "Chief of staff",
    {
      rules: [hold(pinTask)],
      steps: [...pinPicker, wait("Chief of staff"), tap("Chief of staff")],
    },
    { type: "Button", enabled: false },
  ),
  "next-step.default": at(task, "Finished this", {
    setup: async (sim) => {
      const item = decodeItem(await sim.rpc("owner", itemMethod, { key: "W-1" }));
      await sim.setRules([
        returnValue(itemMethod, {
          ...item,
          state: "done",
          dueAt: null,
          closedAt: date,
          changes: [],
        }),
      ]);
    },
  }),
  "pin-to-chat.failed": at(task, "That print proof can't be pinned to this chat.", {
    rules: [reject(pinTask, "not_allowed", "That print proof can't be pinned to this chat.")],
    steps: [...pinPicker, wait("Chief of staff"), tap("Chief of staff")],
  }),
  "pins.one": at(chief, pinName, { rules: [pins(1)] }),
  "pins.large": at(chief, "1 pinned", { rules: [pins(1)] }),
  "pins.more": at(chief, "+2", { rules: [pins(3)] }),
  "pins.actions": at(chief, "Unpin from chat", { rules: [pins(1)], steps: pinSheetSteps }),
  "pins.open-list": at(chief, "Ambermill paper batch 2", {
    rules: [pins(2)],
    steps: [wait(pinName), tap(pinName + ", Open, +1")],
  }),
  "pins.item-opens": at(
    chief,
    "With, project, client and more",
    {
      rules: [pins(1)],
      steps: [...pinSheetSteps, tap(pinName + ", Open")],
    },
    { type: "Button", expanded: false },
  ),
  "pins.last-unpinned": at(
    chief,
    "Message Chief of staff",
    {
      rules: [pins(1), returnValue(unpin, { pins: [] })],
      steps: [...pinSheetSteps, tap("Unpin from chat")],
    },
    { absentText: pinName },
  ),
  "scroll-to-end.shown": at(
    chief,
    "Scroll to end",
    {
      ...phoneFeed(44),
      steps: [wait("Print proof 44"), scroll(-640)],
    },
    { type: "Button" },
  ),
  "receipt-sheet.rows": at(chief, pinName, { ...phoneFeed(1, 0), steps: receiptSteps }),
  "receipt-sheet.more": at(chief, "8 more changes", {
    ...phoneFeed(1, 8),
    steps: [wait("Changed W-1"), tap("Changed W-1 and 8 more. Show the changes")],
  }),
  "receipt-sheet.no-undo": at(
    chief,
    pinName,
    {
      ...phoneFeed(1, 0, undefined, true),
      as: "teammate",
      resolveRoute: async (sim, link) =>
        link.replace(/[^/]+$/, encodeURIComponent(await mainChat(sim, "teammate"))),
      steps: receiptSteps,
    },
    { absentText: "Undo W-1" },
  ),
  "receipt-sheet.refused": at(chief, "The proof changed again so this can't be undone.", {
    ...phoneFeed(
      1,
      0,
      reject(
        "kin.lead.undoChange",
        "not_allowed",
        "The proof changed again so this can't be undone.",
      ),
    ),
    steps: [...receiptSteps, tap("Undo W-1: " + change)],
  }),
  "since-looked.shown": at(task, "2 changes since", versions),
  "notes-versions.many": at(task, earlier, { ...versions, steps: [...earlierSteps, scroll(300)] }),
  "notes-versions.restore-confirm": at(task, "Restore this version of the notes?", {
    ...versions,
    steps: [...earlierSteps, scroll(200), tap("Restore")],
  }),
};
