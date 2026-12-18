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
  "kin/arrivals/proposeMailRule.ts": [0, 2, 0, OWN_WORD],
  "kin/blocks/KinBlocks.ts": [0, 4, 0, SHOWN],
  "kin/chat/KinChatRepository.ts": [2, 0, 0, SHOWN],
  "kin/chat/KinChatService.ts": [6, 0, 0, SHOWN],
  "kin/chat/KinGroups.ts": [1, 0, 0, SHOWN],
  "kin/chat/inboxGroupRows.ts": [1, 0, 0, SHOWN],
  "kin/chat/messageSearch.ts": [4, 0, 0, SHOWN],
  "kin/chat/messageView.ts": [1, 0, 0, SHOWN],
  "kin/chat/systemNotice.ts": [1, 2, 0, SHOWN],
  "kin/connections/Sending.ts": [1, 0, 0, SHOWN],
  "kin/connections/privateTurn.ts": [0, 2, 0, OWN_WORD],
  "kin/dreaming/material.ts": [1, 0, 0, SHOWN],
  // Reply routing compares attributed people (including key sends) only to silence the default agent.
  "kin/floor/KinFloor.ts": [3, 1, 0, WAKES],
  "kin/host/runningSpend.ts": [0, 2, 0, SHOWN],
  "kin/lead/Audience.ts": [1, 4, 0, AUDIENCE],
  "kin/lead/ChatSharing.ts": [2, 2, 0, AUDIENCE],
  "kin/lead/ChatWake.ts": [4, 0, 0, WAKES],
  // `fromOwnerAlone` reads the wake's events: the owner's own group words, copied, are still his.
  "kin/lead/Handoff.ts": [2, 4, 0, OWN_WORD],
  "kin/lead/KinBudget.ts": [0, 5, 0, SHOWN],
  "kin/lead/KinEventQueue.ts": [2, 9, 0, WAKES],
  "kin/lead/KinLevels.ts": [1, 3, 0, SHOWN],
  "kin/lead/KinStop.ts": [0, 5, 0, WAKES],
  "kin/lead/LeadAccess.ts": [0, 1, 0, SHOWN],
  // Grades key-sent words "external", below a copy's "member": both are not typed.
  "kin/lead/LeadMemory.ts": [0, 0, 1, OWN_WORD],
  "kin/lead/LeadPrompt.ts": [7, 5, 0, SHOWN],
  "kin/lead/OwnerNotices.restart.ts": [0, 2, 0, ROUTINE],
  "kin/lead/OutsideContent.ts": [0, 1, 0, OWN_WORD],
  "kin/lead/Retirement.ts": [1, 0, 0, SHOWN],
  "kin/lead/declinedSection.ts": [1, 0, 0, SHOWN],
  "kin/lead/groupDigest.ts": [1, 0, 0, SHOWN],
  "kin/lead/queueForMessage.ts": [2, 0, 0, WAKES],
  "kin/lead/quietRunCard.ts": [0, 1, 0, ROUTINE],
  "kin/lead/routeCard.ts": [1, 0, 0, TAP],
  "kin/lead/secretAddressee.ts": [0, 2, 0, OWN_WORD],
  "kin/lead/sessionAudience.ts": [3, 8, 0, AUDIENCE],
  "kin/lead/workFor.ts": [4, 0, 0, SHOWN],
  "kin/people/KinAccess.ts": [0, 7, 0, OWN_WORD],
  // A key's task change or comment has no message row: its event says it.
  "kin/pulse/holds.ts": [0, 2, 1, OWN_WORD],
  "kin/pulse/plainFactCardTap.ts": [1, 0, 0, TAP],
  "kin/pulse/weekMeasure.ts": [2, 0, 0, SHOWN],
  "kin/push/turnAsks.ts": [1, 0, 0, SHOWN],
  "kin/questions/approval.ts": [0, 1, 0, ROUTINE],
  "kin/questions/askPerson.ts": [0, 1, 0, OWN_WORD],
  "kin/questions/openQuestions.ts": [1, 0, 0, SHOWN],
  "kin/recommend/rules.ts": [0, 2, 0, SHOWN],
  "kin/reply/KinPresence.ts": [0, 1, 0, SHOWN],
  "kin/reply/KinReplyBridge.ts": [3, 0, 0, SHOWN],
  "kin/reply/replyLane.ts": [0, 2, 0, OWN_WORD],
  "kin/scheduled/rows.ts": [0, 2, 0, SHOWN],
  "kin/shell/setUp.ts": [2, 0, 0, SHOWN],
  "kin/tasksKey/chat.ts": [1, 0, 0, SHOWN],
  "kin/team/KinTeam.ts": [2, 0, 0, WAKES],
  "kin/team/prompt.ts": [1, 0, 0, SHOWN],
  "kin/triggers/deferralOrigin.ts": [0, 3, 0, SHOWN],
  "kin/triggers/ownerCheck.ts": [1, 3, 0, TAP],
  "kin/agentReasons/KinWhy.ts": [3, 1, 0, SHOWN],
  "kin/agentReasons/triggerSources.ts": [1, 0, 0, SHOWN],
  "kin/agentReasons/turnWrites.ts": [1, 0, 0, SHOWN],
  "kin/work/bills.ts": [1, 2, 0, OWN_WORD],
  // A doc page a coding agent wrote through a key is decided as a key's send: it waits for a tap.
  "kin/work/docFiles.ts": [0, 0, 2, OWN_WORD],
  // The transcript credits the message's author; it never treats the text as an instruction.
  "kin/work/exportBundle.ts": [1, 0, 0, SHOWN],
  // `fileNamed` finds the owner's own file, a take-private copy's too; the password is the word.
  // `hideTyped` hides a typed value wherever it stands; hiding more is the safe side.
  "kin/work/leadStatements.ts": [2, 0, 2, OWN_WORD],
  // `askedBy` drops a key's events; the task history labels what a key sent.
  "kin/work/leadWork.ts": [1, 2, 5, OWN_WORD],
  "kin/work/recordRows.ts": [0, 2, 0, OWN_WORD],
  "kin/work/registers.ts": [0, 2, 0, OWN_WORD],
  // Stamps carried-over coding-agent comments with KEY_SENT_STORED so typedSql keeps excluding them.
  "kin/work/taskCommentCarryOver.ts": [0, 0, 2, OWN_WORD],
  "kin/work/taskDiscuss.ts": [1, 0, 0, SHOWN],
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
    if (file === "kin/chat/keySent.ts") continue;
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
