// oxlint-disable effecttsgo/node-builtin-import -- scans the server's sources for own-word readers.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

// Whether a person typed a message themselves is asked one way: `typedSql`/`typedBy` in
// `keySent.ts`. Every other reader of a message's human author, an event's provenance, or a
// key/take-private client id is pinned here with why it trusts nobody's word. A new one fails:
// route it through `typedSql`/`typedBy`, or add it below with its reason.
const OWN_WORD = "own word, through typedSql/typedBy; the rest checks the event matches it";
const SHOWN = "attribution: who wrote it, shown, counted or quoted; grants nothing";
const WAKES = "waking, queueing or stopping a person's own turn; no authority beyond it";
const AUDIENCE = "who could read a turn: excluding copies only narrows it";
const TAP = "a card tap is that person's own act; take private copies only text";
const ROUTINE = "system or routine events, told apart from a person's";

const READERS: Record<string, readonly [human: number, provenance: number, key: number, string]> = {
  "avalon/arrivals/proposeMailRule.ts": [0, 2, 0, OWN_WORD],
  "avalon/blocks/AvalonBlocks.ts": [0, 4, 0, SHOWN],
  "avalon/chat/AvalonChatRepository.ts": [2, 0, 0, SHOWN],
  // Two of these refuse an edit or a delete of a message its caller did not write.
  "avalon/chat/AvalonChatService.ts": [8, 0, 0, SHOWN],
  "avalon/chat/AvalonGroups.ts": [1, 0, 0, SHOWN],
  "avalon/chat/inboxGroupRows.ts": [1, 0, 0, SHOWN],
  // Which messages can carry the names an agent wrote, so its links show; a person's have none.
  "avalon/chat/messageLinks.ts": [1, 0, 0, SHOWN],
  "avalon/chat/messageSearch.ts": [4, 0, 0, SHOWN],
  "avalon/chat/messageView.ts": [1, 0, 0, SHOWN],
  // An agent's answer to what someone wrote stays; nothing is trusted for it.
  "avalon/chat/ownMessages.ts": [1, 0, 0, SHOWN],
  "avalon/chat/systemNotice.ts": [1, 2, 0, SHOWN],
  "avalon/connections/Sending.ts": [1, 0, 0, SHOWN],
  "avalon/connections/privateTurn.ts": [0, 2, 0, OWN_WORD],
  "avalon/dreaming/material.ts": [1, 0, 0, SHOWN],
  // Reply routing compares attributed people (including key sends) only to silence the default agent.
  // An edit that newly names an agent grants it one reply, only for a message a person posted.
  "avalon/floor/AvalonFloor.ts": [4, 1, 0, WAKES],
  "avalon/host/runningSpend.ts": [0, 2, 0, SHOWN],
  "avalon/lead/Audience.ts": [1, 4, 0, AUDIENCE],
  "avalon/lead/ChatSharing.ts": [2, 2, 0, AUDIENCE],
  "avalon/lead/ChatWake.ts": [3, 0, 0, WAKES],
  // `fromOwnerAlone` reads the wake's events: the owner's own group words, copied, are still his.
  "avalon/lead/Handoff.ts": [3, 4, 0, OWN_WORD],
  "avalon/lead/AvalonBudget.ts": [0, 5, 0, SHOWN],
  "avalon/lead/AvalonEventQueue.ts": [2, 9, 0, WAKES],
  "avalon/lead/AvalonLevels.ts": [1, 3, 0, SHOWN],
  "avalon/lead/AvalonStop.ts": [0, 5, 0, WAKES],
  "avalon/lead/LeadAccess.ts": [0, 1, 0, SHOWN],
  // Grades key-sent words "external", below a copy's "member": both are not typed.
  "avalon/lead/LeadMemory.ts": [0, 0, 1, OWN_WORD],
  // A running turn is told a person edited or deleted their message, quoted as it first was.
  "avalon/lead/LeadPrompt.ts": [9, 3, 0, SHOWN],
  "avalon/lead/OwnerNotices.restart.ts": [0, 2, 0, ROUTINE],
  "avalon/lead/OutsideContent.ts": [0, 1, 0, OWN_WORD],
  "avalon/lead/Retirement.ts": [1, 0, 0, SHOWN],
  "avalon/lead/declinedSection.ts": [1, 0, 0, SHOWN],
  // A message a person edited makes the summary kept of it stale; nothing is trusted for it.
  "avalon/lead/sessionCarry.ts": [1, 0, 0, SHOWN],
  "avalon/lead/groupDigest.ts": [1, 0, 0, SHOWN],
  "avalon/lead/queueForMessage.ts": [2, 0, 0, WAKES],
  "avalon/lead/quietRunCard.ts": [0, 1, 0, ROUTINE],
  "avalon/lead/routeCard.ts": [1, 0, 0, TAP],
  "avalon/lead/secretAddressee.ts": [0, 2, 0, OWN_WORD],
  "avalon/lead/sessionAudience.ts": [2, 8, 0, AUDIENCE],
  "avalon/lead/workFor.ts": [4, 0, 0, SHOWN],
  // A key's task change or comment has no message row: its event says it.
  "avalon/pulse/holds.ts": [0, 2, 1, OWN_WORD],
  "avalon/pulse/weekMeasure.ts": [2, 0, 0, SHOWN],
  "avalon/push/turnAsks.ts": [1, 0, 0, SHOWN],
  "avalon/questions/approval.ts": [0, 1, 0, ROUTINE],
  "avalon/questions/askPerson.ts": [0, 1, 0, OWN_WORD],
  "avalon/reply/AvalonPresence.ts": [0, 1, 0, SHOWN],
  "avalon/reply/AvalonReplyBridge.ts": [3, 0, 0, SHOWN],
  "avalon/reply/replyLane.ts": [0, 2, 0, OWN_WORD],
  // Whether a turn goes on once the automation that woke it was stopped: it does if someone wrote too.
  "avalon/scheduled/personalTools.ts": [0, 1, 0, WAKES],
  "avalon/scheduled/rows.ts": [0, 2, 0, SHOWN],
  "avalon/shell/setUp.ts": [2, 0, 0, SHOWN],
  "avalon/tasksKey/chat.ts": [1, 0, 0, SHOWN],
  "avalon/triggers/deferralOrigin.ts": [0, 3, 0, SHOWN],
  "avalon/triggers/ownerCheck.ts": [1, 3, 0, TAP],
  "avalon/agentReasons/AvalonWhy.ts": [3, 1, 0, SHOWN],
  "avalon/agentReasons/triggerSources.ts": [1, 0, 0, SHOWN],
  "avalon/agentReasons/turnWrites.ts": [1, 0, 0, SHOWN],
  "avalon/bills/bills.ts": [1, 2, 0, OWN_WORD],
  // A doc page a coding agent wrote through a key is decided as a key's send: it waits for a tap.
  "avalon/docs/docFiles.ts": [0, 0, 2, OWN_WORD],
  // The transcript credits the message's author; it never treats the text as an instruction.
  "avalon/work/exportBundle.ts": [1, 0, 0, SHOWN],
  // `askedBy` drops a key's events; the task history labels what a key sent.
  "avalon/work/leadWork.ts": [1, 2, 1, OWN_WORD],
  // Stamps carried-over coding-agent comments with KEY_SENT_STORED so typedSql keeps excluding them.
  "avalon/work/taskCommentCarryOver.ts": [0, 0, 2, OWN_WORD],
};

const HUMAN = /author_kind\s*(?:=\s*'human'|IN\s*\('human')|author\._tag\s*[!=]==\s*"human"/g;
const PROVENANCE = /provenance\.(?:_tag|personId)/g;
const KEY = /keySentSql\(|keyEventSql\(|KEY_SENT_STORED|send:private|TAKEN_PRIVATE_STORED/g;

const root = NodePath.resolve(import.meta.dirname, "../..");
const sources = (dir: string): ReadonlyArray<string> =>
  NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "migrations" || entry.name === "__fixtures__" ? [] : sources(path);
    return /\.ts$/.test(entry.name) && !/\.(test|testkit)\.ts$/.test(entry.name) ? [path] : [];
  });

it("every reader of a person's own word goes through typedSql or is pinned with its reason", () => {
  const found: Record<string, readonly [number, number, number]> = {};
  for (const path of sources(root)) {
    const file = NodePath.relative(root, path).split(NodePath.sep).join("/");
    if (file === "avalon/chat/keySent.ts") continue;
    const text = NodeFS.readFileSync(path, "utf8");
    const counts = [HUMAN, PROVENANCE, KEY].map((re) => text.match(re)?.length ?? 0);
    if (counts.some((n) => n > 0)) found[file] = [counts[0]!, counts[1]!, counts[2]!];
  }
  const pinned = Object.fromEntries(
    Object.entries(READERS).map(([file, [human, provenance, key]]) => [
      file,
      [human, provenance, key] as const,
    ]),
  );
  assert.deepStrictEqual(
    found,
    pinned,
    "A reader of a message's human author, an event's provenance or a key/take-private client id " +
      "changed: route it through typedSql/typedBy in chat/keySent.ts, or pin it here with why.",
  );
});
