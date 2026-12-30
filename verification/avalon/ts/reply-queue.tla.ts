// apps/server/src/avalon. One agent at overlap 1, two events in one direct chat.
// First is a person or an unowed trigger (not a page); second is an owner
// message, eligible for steering. Only avalon_send answers; words outside it are
// asked for once, then shown under a line saying so. Count answers per request.
// oxlint-disable-next-line no-unassigned-vars -- TLA-ts initializes both lanes.
let firstKind!: "person" | "trigger";
let first = "queued";
let second = "absent";
let active = 0;
let runner = "idle";
let stopped = false;
let abort = "none";
let restart = "up";
let sent = false;
let skipped = false;
// Words written outside a tool and not sent since.
let words = false;
let nudged = false;
// The second message was heard after the turn's send, skip or unanswered nudge.
let late = false;
let firstReplies = 0;
let secondReplies = 0;
let afterStop = false;
let steeredAfterStop = false;

/** @fair */
export function arrive() {
  if (second !== "absent") return;
  second = "queued";
}

// lead/AvalonEventQueue.ts:1115-1161. Claim and active count in one transaction.
/** @fair */
export function claim() {
  if (restart === "down" || active >= 1 || (first !== "queued" && second !== "queued")) return;
  active += 1;
  runner = "starting";
  if (first === "queued") first = "claimed";
  if (second === "queued") second = "claimed";
}

/** @fair */
export function startRun() {
  if (runner !== "starting" || restart === "down" || stopped || abort !== "none") return;
  runner = "running";
}

// lead/AvalonEventQueue.ts:1253-1306; lead/WakeupRunner.ts:1513-1578.
// Claims precede adoption. A Stop can commit on either side of both steps.
export function steer() {
  if (
    runner !== "running" ||
    second !== "queued" ||
    restart === "down" ||
    stopped ||
    abort !== "none"
  )
    return;
  second = "steering";
  steeredAfterStop = steeredAfterStop || stopped;
}

/** @fair */
export function adopt() {
  if (second !== "steering" || restart === "down" || stopped || abort !== "none") return;
  second = "claimed";
  late = sent || skipped || nudged;
}

// lead/AvalonStop.ts:1385-1400: committed Stop, not an attempted interrupt.
// The running row still exists until finish; later arrivals must stay queued.
export function stop() {
  if (active === 0 || stopped || abort !== "none" || restart === "down") return;
  stopped = true;
  if (first === "claimed") first = "stopped";
  if (second === "claimed" || second === "steering") second = "stopped";
}

// Someone waits: on their own message, or on one heard before the turn's words were due.
const owed = () =>
  (first === "claimed" && firstKind === "person") || (second === "claimed" && !late);

// reply/AvalonReplyBridge.ts wordsAfterWork: text outside a tool, whatever it was meant as.
export function write() {
  if (runner !== "running" || restart === "down" || stopped || abort !== "none" || sent || skipped)
    return;
  words = true;
}

// reply/AvalonReplyBridge.ts skip: refused while someone waits.
export function skip() {
  if (
    runner !== "running" ||
    restart === "down" ||
    stopped ||
    abort !== "none" ||
    sent ||
    skipped ||
    owed()
  )
    return;
  skipped = true;
}

// reply/AvalonReplyBridge.ts send: the Stop check, receipt and replied_at commit with
// the post (or held send), for every message heard so far.
export function send() {
  if (runner !== "running" || restart === "down" || stopped || abort !== "none" || sent || skipped)
    return;
  sent = true;
  words = false;
  afterStop = afterStop || stopped;
  if (first === "claimed") firstReplies += 1;
  if (second === "claimed" && !late) secondReplies += 1;
}

// lead/WakeupRunner.ts:1863-1876 closes steering before the bridge flushes.
/** @fair */
export function providerEnds(result: "completed" | "failed") {
  if (
    runner !== "running" ||
    second === "steering" ||
    stopped ||
    abort !== "none" ||
    restart === "down"
  )
    return;
  runner = result;
}

// reply/turnVoice.ts needsNudge: a completed run that owes an answer, or left words, is asked once.
/** @fair */
export function nudge() {
  if (runner !== "completed" || restart === "down" || stopped || abort !== "none") return;
  if (nudged || sent || skipped || !(owed() || words)) return;
  nudged = true;
  runner = "running";
}

// reply/AvalonReplyBridge.ts showUnsent and failureNotice: after the nudge someone still waiting
// gets the words, marked, or "didn't reply". A failed run shows no words of its own.
/** @fair */
export function settle() {
  if ((runner !== "completed" && runner !== "failed") || restart === "down" || abort !== "none")
    return;
  if (runner === "failed") {
    runner = "failure";
    return;
  }
  if (!stopped && !sent && !skipped && (owed() || words)) {
    if (!nudged) return;
    if (owed()) {
      if (first === "claimed") firstReplies += 1;
      if (second === "claimed" && !late) secondReplies += 1;
      afterStop = afterStop || stopped;
    }
  }
  runner = "finish";
}

// lead/ChatSharing.ts:111-129 (show earlier) vs demotion: the latter
// leaves claimed rows for the aborted branch of finish. One audience edit.
let changed = false;
export function audienceChange(kind: "join" | "demote") {
  if (active === 0 || stopped || restart === "down" || changed) return;
  changed = true;
  abort = kind;
  if (kind === "join") {
    if (first === "claimed" && firstKind === "person") first = firstReplies > 0 ? "done" : "queued";
    if (second === "claimed" || second === "steering")
      second = secondReplies > 0 ? "done" : "queued";
  }
}

export function crash() {
  if (active === 0 || restart !== "up") return;
  restart = "down";
}

// lead/AvalonEventQueue.ts:1398-1414,1453-1482,1498-1532,1540-1564.
// Recovery of a lost run and audience abort release only unanswered events.
// Bound silent failure to one retry before terminal failure.
let retried = false;
/** @fair */
export function finishOrRecover() {
  if (
    active === 0 ||
    (!stopped &&
      abort === "none" &&
      restart !== "down" &&
      runner !== "finish" &&
      runner !== "failure")
  )
    return;
  const visible =
    (first === "claimed" && firstReplies > 0) || (second === "claimed" && secondReplies > 0);
  const retry = runner === "failure" && !retried && !visible;
  const release = abort !== "none" || restart === "down" || retry;
  const unresolved = release ? "queued" : runner === "failure" ? "failed" : "done";
  if (first === "claimed") first = firstReplies > 0 ? "done" : unresolved;
  if (second === "claimed" || second === "steering")
    second = secondReplies > 0 ? "done" : late && !stopped ? "queued" : unresolved;
  if (retry && abort === "none" && restart !== "down") retried = true;
  if (restart === "down") restart = "recovered";
  active -= 1;
  runner = "idle";
  stopped = false;
  abort = "none";
  sent = false;
  skipped = false;
  words = false;
  nudged = false;
  late = false;
}

export function atMostOneActiveTurnPerAgent() {
  return active <= 1;
}

export function neverTwoRepliesPerMessage() {
  return firstReplies <= 1 && secondReplies <= 1;
}

export function skipNeverSilencesPerson() {
  return !skipped || !owed();
}

export function stopPostsNothing() {
  return !afterStop;
}

export function noSteerIntoStoppedWakeup() {
  return !steeredAfterStop;
}

export function repliedAskNeverRequeuedOnAbort() {
  return (first !== "queued" || firstReplies === 0) && (second !== "queued" || secondReplies === 0);
}

/** @eventually */
export function everyPersonMessageSettles() {
  return (
    active === 0 &&
    (first === "done" || first === "stopped" || first === "failed") &&
    (second === "done" || second === "stopped" || second === "failed")
  );
}
