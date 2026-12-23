// oxlint-disable-next-line effecttsgo/node-builtin-import -- this test audits writers on disk.
import * as NodeFS from "node:fs";
import { expect, it } from "vite-plus/test";

const root = new URL("../", import.meta.url);
/** Every way server code has to put a line of the app's own in a chat. */
const writer =
  /author: \{ _tag: "system" \}|\.notice\(\{|\b(?:noticeHolder|holdLine|postPrivateNotice)\(\{/g;

/**
 * A chat holds what people and agents say, the cards someone acts on, and lines about the chat
 * itself. How many of those each file writes, and which. Anything else the app tells one person
 * goes to their bell (`bell/bell.ts`, `tell`), never here.
 */
const IN_CHATS: Readonly<Record<string, readonly [lines: number, what: string]>> = {
  "bills/bills.ts": [1, "a card: the bills just read"],
  "chat/groupOwner.ts": [1, "who manages the group"],
  "chat/messageView.ts": [1, "writes nothing: how a message taken back is read"],
  "chat/ownerCards.ts": [1, "a card for the owner"],
  "chat/privateCards.ts": [1, "a card, asked again in the person's own chat"],
  "github/GitHubWatch.ts": [1, "the review someone asked for in this chat"],
  "github/askedFor.ts": [1, "what someone asked for in this chat"],
  "handler/kinds/deferral.ts": [1, "something put off in this chat that failed"],
  "handler/kinds/reminder.ts": [2, "a reminder card, and one that reached nobody"],
  "host/AvalonHostCare.ts": [1, "a card: trouble on the computer, with what to do"],
  "hostBackup.ts": [1, "Waiting on you's own line"],
  "lead/ChatSharing.ts": [2, "why a message here got no reply; a card, asked again"],
  "lead/Handoff.ts": [12, "what was passed on between chats, and what came back"],
  "lead/AvalonBudget.ts": [1, "a reply that waits for its limit"],
  "lead/AvalonEventQueue.ts": [1, "a message passed on that came too late"],
  "lead/AvalonStop.ts": [2, "a reply stopped; the chat paused"],
  "lead/LeadDelivery.ts": [5, "cards, and a run or a tap of this chat that failed"],
  "lead/Retirement.ts": [1, "why a message here got no reply"],
  "lead/RoutineContent.ts": [1, "a routine's card"],
  "lead/WakeupRunner.ts": [1, "what this reply couldn't keep"],
  "lead/directClose.ts": [1, "who answers in this chat now"],
  "lead/helperBatch.ts": [1, "a reply whose helpers didn't finish"],
  "lead/leaveNotice.ts": [1, "leave asked for or answered, in the chat it was asked in"],
  "lead/privateNoticeChat.ts": [1, "the writer behind `postPrivateNotice`"],
  "lead/queueForMessage.ts": [2, "why a message here got no reply"],
  "lead/relayCard.ts": [2, "an agent's message to someone"],
  "lead/routeCard.ts": [3, "a message passed to another chat, and its card"],
  "pulse/holderNotice.ts": [2, "the morning page"],
  "pulse/personMorning.ts": [1, "the morning page"],
  "push/personPost.ts": [1, "when a message sent here reaches its person"],
  "questions/AvalonAsks.ts": [1, "a question asked from this chat"],
  "questions/askPerson.ts": [1, "a draft sent up from this chat"],
  "questions/openQuestions.ts": [6, "what became of a question asked from this chat"],
  "questions/sentUpDraft.ts": [1, "what became of a draft sent up from this chat"],
  "reply/AvalonReplyBridge.ts": [10, "a reply that failed, moved or couldn't be shown"],
  "scheduled/notice.ts": [1, "a run of this chat that was skipped"],
  "triggers/deferrals.ts": [1, "a card: something put off"],
  "triggers/heldDelivery.ts": [2, "an agent's message that waited, or never went"],
  "triggers/ownerCheck.ts": [1, "a card: what the agents remember"],
  "triggers/pings.ts": [1, "Waiting on you's own line"],
};

it("only what belongs in a chat is written there; the rest goes to the bell", () => {
  const found: Record<string, number> = {};
  for (const path of NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })) {
    // `movein/old` only reads what an old host wrote, to compare.
    if (!path.endsWith(".ts") || /\.(test|testkit)\.ts$|movein\/old\//.test(path)) continue;
    const lines = [...NodeFS.readFileSync(new URL(path, root), "utf8").matchAll(writer)].length;
    if (lines > 0) found[path] = lines;
  }
  expect(
    found,
    "A new line of the app's own in a chat. If it tells one person something, use `tell` in bell/bell.ts; if it is about the chat itself, count it above and say what it is",
  ).toEqual(Object.fromEntries(Object.entries(IN_CHATS).map(([path, [lines]]) => [path, lines])));
});
