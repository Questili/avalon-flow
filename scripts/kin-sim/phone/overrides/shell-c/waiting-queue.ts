// @effect-diagnostics globalDate:off -- a local-only queue has to be newer than the fixture's run.
import { KinChatStreamEvent } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { blankChat, inboxRows, seedFor, snapshot } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle } from "../../../types.ts";
import type { PhoneStep } from "../chat-shell.ts";
import { at, chief, fill, reject, returnValue, tap, wait } from "./recipe.ts";

const decodeFeed = Schema.decodeUnknownSync(KinChatStreamEvent);
const message = (index: number) => `Check paper batch ${index + 1} before the next proof.`;
const send = "kin.messages.send";
const body = "Message Chief of staff";
let queueNonce = 0;

function queue(count: number, failSend = false) {
  return {
    resolveRoute: async (sim: SimHandle, link: string) => {
      const seed = await seedFor(sim);
      const agent = seed.agents.chief;
      const person = seed.people.owner;
      if (!agent || !person) throw new Error("The queue fixture needs the seeded chief");
      const rows = await inboxRows(sim);
      const original = rows.find((row) => row.chatId === agent.ownerChatId);
      if (!original) throw new Error("The queue fixture needs the seeded chief's chat");
      const chatId = `sim-phone-queue-${Date.now()}-${++queueNonce}`;
      const wakeupId = "sim-held-proof";
      const at = new Date().toISOString();
      await sim.setRules([
        returnValue(
          "kin.chats.subscribe",
          snapshot([
            {
              ...original,
              chatId,
              members: original.members.map((member) => ({ ...member, chatId })),
              activeWakeups: [{ agentId: agent.agentId, wakeupId }],
              working: true,
            },
          ]),
        ),
        returnValue(
          "kin.chat.subscribe",
          decodeFeed({
            ...blankChat,
            presence: [
              {
                agentId: agent.agentId,
                wakeupId,
                startedByPersonId: person.personId,
                state: "working",
                label: "Checking paper samples",
                startedAt: at,
                since: at,
              },
            ],
          }),
        ),
        ...(failSend
          ? [reject(send, "unavailable", "The printer's chat couldn't receive this yet.")]
          : []),
      ]);
      return link.replace(/[^/]+$/, encodeURIComponent(chatId));
    },
    steps: [
      ...Array.from({ length: count }, (_, index): ReadonlyArray<PhoneStep> => [
        fill(body, message(index)),
        { do: "longpress", target: 'label="Send"', ms: 550 },
        tap("Send after the reply"),
      ]).flat(),
      wait(`${count} waiting`),
      tap(`${count} waiting`),
      ...(failSend ? [tap("Send now: " + message(0))] : []),
    ],
  };
}

export const queueRecipes = {
  "waiting-sheet.one": at(chief, message(0), queue(1)),
  "waiting-sheet.many": at(chief, "Send all", queue(2), { type: "Button" }),
  "waiting-sheet.folded": at(chief, "Show 1 more", queue(4), { type: "Button" }),
  "waiting-sheet.row-error": at(chief, "Not sent", {
    ...queue(1, true),
    ruleHits: ["shell-c:kin.messages.send:fail"],
  }),
};
