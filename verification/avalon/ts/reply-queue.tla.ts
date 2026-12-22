// apps/server/src/avalon. One agent at overlap 1, two events in one direct chat.
// First is a person or an unowed trigger (not a page); second is an owner
// message, eligible for steering. Count answers per request, not bubbles.
// oxlint-disable-next-line no-unassigned-vars -- TLA-ts initializes both lanes.
let firstKind!: "person" | "trigger";
let first = "queued";
let second = "absent";
let active = 0;
let runner = "idle";
let sendVoice = false;
let stopped = false;
let abort = "none";
let restart = "up";
let sent = false;
let skipped = "none";
let firstText = false;
let secondText = false;
let firstReplies = 0;
let secondReplies = 0;
let afterStop = false;
let steeredAfterStop = false;
let triggerTextPosted = false;

/** @fair */
export function arrive() {
  if (second !== "absent") return;
  second = "queued";
}

// lead/AvalonEventQueue.ts:1115-1161. Claim and active count in one transaction.
// reply/turnVoice.ts:30-38: mixed claims have text voice from the start.
/** @fair */
export function claim() {
  if (restart === "down" || active >= 1 || (first !== "queued" && second !== "queued")) return;
  active += 1;
  runner = "starting";
  sendVoice = firstKind === "trigger" && first === "queued" && second !== "queued";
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
}

// lead/AvalonStop.ts:1385-1400: committed Stop, not an attempted interrupt.
// The running row still exists until finish; later arrivals must stay queued.
export function stop() {
  if (active === 0 || stopped || abort !== "none" || restart === "down") return;
  stopped = true;
  if (first === "claimed") first = "stopped";
  if (second === "claimed" || second === "steering") second = "stopped";
}

// reply/classify.ts:202-218: one genuine final prose segment per slot.
export function draft() {
  if (runner !== "running" || restart === "down" || stopped || abort !== "none") return;
  if (skipped === "latest" || (skipped === "original" && second !== "claimed")) return;
  if (second === "claimed") secondText = true;
  else firstText = true;
}

// reply/AvalonReplyBridge.ts:2400-2424. Ordinary asks cannot silently skip.
export function skip() {
  if (
    runner !== "running" ||
    restart === "down" ||
    stopped ||
    abort !== "none" ||
    sent ||
    skipped !== "none"
  )
    return;
  if (second === "claimed" ? !secondText : !sendVoice && !firstText) return;
  skipped = second === "claimed" ? "latest" : "original";
}

// reply/AvalonReplyBridge.ts:750-781,1736-1746,1810-1828,1923-1925:
// Stop check, receipt and replied_at commit with the post (or held send).
export function send() {
  if (
    runner !== "running" ||
    restart === "down" ||
    stopped ||
    abort !== "none" ||
    sent ||
    skipped !== "none"
  )
    return;
  sent = true;
  afterStop = afterStop || stopped;
  if (first === "claimed") firstReplies += 1;
  if (second === "claimed") secondReplies += 1;
  firstText = false;
  secondText = false;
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

// reply/AvalonReplyBridge.ts:1384-1399,1427-1436,1464-1468,1513-1516,2803.
// Per AvalonReplyBridge.test.ts:5376 & verification/avalon/reply/README.md, a failed run posts its
// finished held text; only a completed send-voice trigger turn suppresses plain text.
/** @fair */
export function flushOriginal() {
  if ((runner !== "completed" && runner !== "failed") || restart === "down" || abort !== "none")
    return;
  const failed = runner === "failed";
  if (
    !stopped &&
    firstText &&
    !sent &&
    (failed || !sendVoice) &&
    !(skipped === "original" && sendVoice)
  ) {
    firstReplies += 1;
    afterStop = afterStop || stopped;
    triggerTextPosted = triggerTextPosted || (sendVoice && !failed);
  }
  runner = failed ? "failedSteer" : "flushSteer";
}

// A later steer is a new text slot even after a trigger send/skip. One
// rescue for missing person text is represented by its successful answer.
/** @fair */
export function flushLatest() {
  if (
    (runner !== "flushSteer" && runner !== "failedSteer") ||
    restart === "down" ||
    abort !== "none"
  )
    return;
  const success = runner === "flushSteer";
  if (!stopped && second === "claimed" && secondReplies === 0 && (secondText || success)) {
    secondReplies += 1;
    afterStop = afterStop || stopped;
    if (first === "claimed" && firstReplies === 0) firstReplies += 1;
  } else if (!stopped && success && first === "claimed" && !sendVoice && firstReplies === 0) {
    firstReplies += 1;
    afterStop = afterStop || stopped;
  }
  runner = success ? "finish" : "failure";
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
    second = secondReplies > 0 ? "done" : unresolved;
  if (retry && abort === "none" && restart !== "down") retried = true;
  if (restart === "down") restart = "recovered";
  active -= 1;
  runner = "idle";
  sendVoice = false;
  stopped = false;
  abort = "none";
  sent = false;
  skipped = "none";
  firstText = false;
  secondText = false;
}

export function atMostOneActiveTurnPerAgent() {
  return active <= 1;
}

export function neverTwoRepliesPerMessage() {
  return firstReplies <= 1 && secondReplies <= 1;
}

export function skipNeverSilencesPerson() {
  return (skipped !== "latest" || secondText) && (skipped !== "original" || sendVoice || firstText);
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

export function triggerPlainTextNeverPostsInSendVoice() {
  return !triggerTextPosted;
}

/** @eventually */
export function everyPersonMessageSettles() {
  return (
    active === 0 &&
    (first === "done" || first === "stopped" || first === "failed") &&
    (second === "done" || second === "stopped" || second === "failed")
  );
}
