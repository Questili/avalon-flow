// apps/server/src/avalon. A plain or protected avalon_ask sent to an entitled
// respondent's direct chat from another chat, no held call or outside stamp.
// "secret" means protected card detail, NOT request_secret (AvalonAsks.ts:296).
type Principal = "owner" | "co_owner";
/* oxlint-disable no-unassigned-vars -- TLA-ts initializes every combination of these finite domains. */
let requester!: Principal;
let askingChat!: "group" | "direct";
/* oxlint-enable no-unassigned-vars */
let answer = "pending";
let fullChat = "none";
let askingEvent = "none";
let shown = "none";
let actor = "none";
let reach = "unknown";
let relay = "none";

// questions/AvalonAsks.ts:632-654,666-705,810-815,897,1842-1865.
// The tap and both outbox inserts commit together. A receipt is passive.
/** @fair */
export function answerAsk(kind: "plain" | "secret" | "protectedApproval") {
  if (answer !== "pending") return;
  answer = kind;
  fullChat = "respondent";
  const plainOutcome = kind === "protectedApproval" && askingChat === "group";
  askingEvent = kind === "plain" || plainOutcome ? "wake" : "receipt";
}

// questions/AvalonAsks.ts:2157-2196. Even a receipt must be safe to render.
// A plain answer may contain an entry not every reader can see.
export function readAnswer(readable: boolean) {
  if (askingEvent === "none" || shown !== "none") return;
  if (answer === "plain" && readable) shown = "words";
  else if (answer === "protectedApproval") shown = "approved";
  else shown = "status";
}

// lead/Audience.ts:214-228,303-306. One answered ask, no other actors.
/** @fair */
export function startAskingTurn() {
  if (askingEvent !== "wake" || actor !== "none") return;
  actor = askingChat === "direct" ? requester : "respondent";
}

// lead/Handoff.ts:1034-1086. A new destination (not the current chat).
// Agent-to-recipient reach and the pair restriction are independent.
/** @fair */
export function checkReach(permission: "removed" | "restricted" | "allowed") {
  if (actor === "none" || reach !== "unknown") return;
  reach = permission;
}

/** @fair */
export function followUp() {
  if (reach === "unknown" || relay !== "none") return;
  relay = reach === "allowed" ? actor : "refused";
}

export function secretAnswerNeverLeaksToGroup() {
  return (
    askingChat !== "group" || answer === "plain" || (fullChat !== "group" && shown !== "words")
  );
}

export function plainAnswerWakesAskingChat() {
  return answer !== "plain" || (fullChat === "respondent" && askingEvent === "wake");
}

export function followUpRelayAuthorizedAfterAskWake() {
  const expected = askingChat === "group" ? "respondent" : requester;
  return (
    (actor === "none" || (askingEvent === "wake" && actor === expected)) &&
    (relay === "none" || (reach === "allowed" ? relay === expected : relay === "refused"))
  );
}

// One additional owner action in a live, reachable direct chat.
// questions/openQuestions.ts:518-527,687-743,927-930: written or queued, once.
// work/AvalonRecords.ts:1560-1578,3984-4001: withdraw, including co-owner origin.
let ownerAction = "none";
let approver = "none";
let approval = "open";
let withdrawalWake = "none";
export function approveDraft(by: "owner" | "co_owner" | "member", writtenOnApprove: boolean) {
  if (ownerAction !== "none") return;
  ownerAction = writtenOnApprove ? "write" : "queue";
  approver = by;
  if (by === "member" || by !== requester) return;
  approval = writtenOnApprove ? "written" : "queued";
}

export function withdrawTask(by: Principal) {
  if (by !== requester || ownerAction !== "none") return;
  ownerAction = "withdraw";
  if (by === "owner") withdrawalWake = "owner";
  else withdrawalWake = by;
}

// lead/Handoff.ts:1843-1868,1896-1913. A one-hop request, wantsAnswer,
// both direct chats and memberships stay active throughout.
let home = "none";
let target = "none";
let turn = "idle";
let retried = false;
let posted = false;
let reportCandidate = false;
let back = "none";
let copies = 0;

/** @fair */
export function handOff() {
  if (home !== "none") return;
  home = requester;
  target = home === "owner" ? "owner" : requester;
  turn = "queued";
}

/** @fair */
export function claim() {
  if (turn !== "queued") return;
  turn = "running";
}

/** @fair */
export function writeReply() {
  if (turn !== "running" || posted) return;
  posted = true;
}

// lead/AvalonEventQueue.ts:1416-1423,1464-1482,1498-1532: retry only a failed start with no
// visible work. lead/WakeupRunner.ts:463-468 skips reportBack on failure.
/** @fair */
export function finish(result: "completed" | "failed") {
  if (turn !== "running" || (result === "completed" && !posted)) return;
  if (retried && result === "failed") return;
  turn = result;
}

/** @fair */
export function retry() {
  if (turn !== "failed" || posted || retried) return;
  retried = true;
  turn = "queued";
}

// lead/Handoff.ts:2015-2066: last posted reply from this wake-up,
// followed by conditional claim and delivery back to origin.chatId in one transaction.
/** @fair */
export function readReport() {
  if (turn !== "completed" || !posted || back !== "none") return;
  reportCandidate = true;
}

/** @fair */
export function reportBack() {
  if (!reportCandidate || back !== "none") return;
  back = home;
  copies += 1;
}

export function ownerLevelActionsAreEqual() {
  if (approver !== "none" && approver !== requester) return approval === "open";
  return (
    (ownerAction !== "write" || approval === "written") &&
    (ownerAction !== "queue" || approval === "queued") &&
    (ownerAction !== "withdraw" || withdrawalWake === requester)
  );
}

export function coOwnerHandoffNeverCrossesToOwnerChat() {
  return (target === "none" || target === requester) && (back === "none" || back === requester);
}

export function reportBackOnlyAfterSettledTurn() {
  return copies <= 1 && (!reportCandidate || (posted && turn === "completed"));
}

// A failed attempt with an already visible reply is not retryable. Otherwise
// assume a live runner and one successful retry after a failed start.
/** @eventually */
export function asksAndHandoffsProgress() {
  return (
    (askingEvent === "receipt" || relay !== "none") &&
    (back !== "none" || (turn === "failed" && posted))
  );
}
