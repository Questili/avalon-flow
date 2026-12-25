// Research helper batch lifecycle: one batch per wakeup, recursion refusal, delegation/poll/stop/
// interrupt/crash/sweep, once-only chat notice CAS (`reported_at`), and `pickUp` isolation + taint.
// Sources: helperBatch.ts, helperTurn.ts, helpersMcp.ts, Audience.ts, OutsideContent.ts,
// privateTurn.ts, turnMailbox.ts, K308_ResearchHelpers.ts, K312_HelperAsker.ts.

type Person = "owner" | "member_a" | "member_b";
type Audience = "owner_only" | "shared";
type HelperState = "none" | "starting" | "running" | "done" | "failed" | "stopped" | "timed_out";
type BatchPhase =
  | "idle"
  | "creating"
  | "polling"
  | "completed"
  | "stopped_by_user"
  | "interrupted"
  | "crashed";

// Batch identity and recursion guards (helperBatch.ts `start`, helperTurn.ts `AvalonResearchHelper`,
// K308_ResearchHelpers.ts PK `(org_id, wakeup_id)`, K312_HelperAsker.ts `for_person_id`).
let batchCount = 0;
let helperRecursionAllowed = false;
let batchAudience: Audience = "owner_only";
let chatAudience: Audience = "owner_only";
let forPerson: Person | "none" = "none";
let privateTo: Person | "none" = "none";
let outsideTainted = false;

// Batch lifecycle, durable helper rows, and subagent liveness (avalon_helper_batches, avalon_helpers).
let batchPhase: BatchPhase = "idle";
let wakeupRunning = false;
let h1: HelperState = "none";
let h2: HelperState = "none";
let h1SubagentActive = false;
let endedAt = false;
let reportedAt = false;
let noticeCount = 0;
let spuriousNoticeOnNormalComplete = false;

// Follow-up turn `pickUp` state (helperBatch.ts `pickUp`, Audience.ts `effectiveAudience`/`chatAsker`,
// turnMailbox.ts `mailboxPerson`, OutsideContent.ts `inheritSession`, privateTurn.ts `markPrivate`).
let pickedUp = false;
let pickupAudience: Audience = "owner_only";
let pickupAsker: Person = "owner";
let pickupMailboxPerson: Person | "none" = "none";
let pickupInheritedOutside = false;
let pickupMarkedPrivateTo: Person | "none" = "none";

const isActiveHelper = (state: HelperState): boolean => state === "starting" || state === "running";

/**
 * `helperBatch.ts` `start`: refuses helper recursion (`AvalonResearchHelper`), enforces one batch
 * per wakeup (`avalon_helper_batches` PK), and restricts `forAsker: true` to a single helper.
 */
export const startBatch = (
  audience: Audience,
  askerForBatch: Person | "none",
  callerIsHelper: boolean,
) => {
  if (callerIsHelper) {
    // AvalonResearchHelper service is present on helper turns: refused before touching DB.
    return;
  }
  // One batch per wakeup (`SELECT 1 FROM avalon_helper_batches WHERE org_id = ... AND wakeup_id = ...`).
  if (batchCount >= 1) return;
  // `forAsker: true` is for shared chats where one person asked; `owner_only` has full owner access.
  if (audience === "owner_only" && askerForBatch !== "none") return;

  if (callerIsHelper) helperRecursionAllowed = true;
  batchCount += 1;
  batchAudience = audience;
  chatAudience = audience;
  forPerson = askerForBatch;
  batchPhase = "creating";
  wakeupRunning = true;
  h1 = "starting";
  h2 = askerForBatch === "none" ? "starting" : "none";
  h1SubagentActive = false;
  endedAt = false;
  reportedAt = false;
};

/**
 * `helperBatch.ts` `start`: delegates each helper task and records `task_id` / `child_thread_id`.
 * `crash_before_update` models a process crash after `delegateTask` spawned the child subagent
 * and before `UPDATE avalon_helpers SET task_id = ..., state = 'running'` commits.
 */
/** @fair */
export const delegateHelpers = (
  h1Step: "running" | "failed" | "crash_before_update",
  h2Step: "running" | "failed",
) => {
  if (batchPhase !== "creating") return;
  if (h1Step === "crash_before_update") {
    // h1 remains 'starting' with task_id = NULL while its subagent is live on leadRun.
    h1SubagentActive = true;
    batchPhase = "crashed";
    wakeupRunning = false;
    return;
  }
  h1 = h1Step;
  h1SubagentActive = h1Step === "running";
  if (h2 === "starting") {
    h2 = h2Step;
  }
  batchPhase = "polling";
};

/**
 * A running helper reads outside content (mail, web, Space notes) and optionally a personal mailbox
 * (`avalon_private_turns`), tainting the parent batch wakeup (`OutsideContent.ts`, `privateTurn.ts`).
 */
export const helperReadsSource = (personalOwner: Person | "none") => {
  if (batchPhase !== "polling" || (!isActiveHelper(h1) && !isActiveHelper(h2))) return;
  if (outsideTainted && (personalOwner === "none" || privateTo !== "none")) return;
  // A `forAsker` helper never opens anyone's personal mailbox (`turnMailbox.ts` `askerMailboxes`).
  if (personalOwner !== "none" && forPerson !== "none") return;
  // Owner-only batch can only read the owner's own mailbox; a shared direct turn can read member_a's.
  if (personalOwner === "owner" && batchAudience !== "owner_only") return;
  if (personalOwner === "member_a" && batchAudience !== "shared") return;
  if (personalOwner === "member_b") return;

  outsideTainted = true;
  if (personalOwner !== "none" && privateTo === "none") {
    privateTo = personalOwner;
  }
};

/** A running helper reaches a terminal state during polling (`save`). */
/** @fair */
export const helperFinishes = (which: "h1" | "h2", outcome: "done" | "failed" | "stopped") => {
  if (batchPhase !== "polling") return;
  if (which === "h1") {
    if (h1 !== "running") return;
    h1 = outcome;
    h1SubagentActive = false;
  } else {
    if (h2 !== "running") return;
    h2 = outcome;
  }
};

/**
 * A non-owner joins the chat after the batch started (`Audience.ts`).
 * `avalon_wakeups.audience` for the original batch remains `owner_only`.
 */
export const memberJoinsChatLater = () => {
  if (batchCount === 0 || chatAudience === "shared") return;
  chatAudience = "shared";
};

/**
 * `helperBatch.ts` `start` normal exit (`done`, `timeout`, or `spend` limit):
 * cancels running helpers, calls `close(turn, unfinished, undefined)` which atomically stamps
 * `ended_at` and `reported_at` without posting an unfinished notice to chat.
 */
/** @fair */
export const finishNormal = (reason: "done" | "timeout" | "spend") => {
  if (batchPhase !== "polling") return;
  if (reason === "done" && (isActiveHelper(h1) || isActiveHelper(h2))) return;
  const unfinished: HelperState = reason === "spend" ? "stopped" : "timed_out";
  if (isActiveHelper(h1)) h1 = unfinished;
  if (isActiveHelper(h2)) h2 = unfinished;
  h1SubagentActive = false;
  endedAt = true;
  if (!reportedAt) {
    reportedAt = true;
  }
  batchPhase = "completed";
  wakeupRunning = false;
};

/**
 * `helperBatch.ts` `start` user-stop branch (`aborted(turn)`):
 * cancels running helpers and calls `close(turn, "stopped", "Stopped before the report.")`.
 * Only the first CAS on `reported_at IS NULL RETURNING chat_id` posts the notice.
 */
export const stopByUser = () => {
  if (batchPhase !== "polling") return;
  if (isActiveHelper(h1)) h1 = "stopped";
  if (isActiveHelper(h2)) h2 = "stopped";
  h1SubagentActive = false;
  endedAt = true;
  if (!reportedAt) {
    reportedAt = true;
    noticeCount += 1;
  }
  batchPhase = "stopped_by_user";
  wakeupRunning = false;
};

/**
 * `helperBatch.ts` `start` `Effect.onInterrupt`:
 * races with `stopByUser` / `finishNormal` / `sweep`; CAS on `reported_at IS NULL` prevents
 * duplicate unfinished notices.
 */
export const onInterrupt = () => {
  if (batchCount === 0) return;
  if (batchPhase === "crashed") return;
  if (isActiveHelper(h1)) h1 = "stopped";
  if (isActiveHelper(h2)) h2 = "stopped";
  h1SubagentActive = false;
  endedAt = true;
  if (!reportedAt) {
    reportedAt = true;
    noticeCount += 1;
    if (batchPhase === "completed") spuriousNoticeOnNormalComplete = true;
  }
  if (batchPhase === "creating" || batchPhase === "polling") {
    batchPhase = "interrupted";
    wakeupRunning = false;
  }
};

/** Server crashes mid-call before `close` commits (`ended_at` and `reported_at` stay NULL). */
export const crashServer = () => {
  if (batchPhase !== "creating" && batchPhase !== "polling") return;
  batchPhase = "crashed";
  wakeupRunning = false;
};

/**
 * `helperBatch.ts` `sweep` (`reconcileBatch` + `close`):
 * runs once wakeup is no longer running (`w.status IS NULL OR w.status <> 'running'`) and
 * `b.reported_at IS NULL`. Harvests terminal subagents (including `starting` rows), stops active
 * children, closes the batch, and posts the restart notice at most once via `reported_at` CAS.
 */
/** @fair */
export const sweepBatch = (h1Recovered: "done" | "failed" | "stopped") => {
  if (batchCount === 0 || wakeupRunning) return;
  if (reportedAt) return;
  if (isActiveHelper(h1)) h1 = h1Recovered;
  if (isActiveHelper(h2)) h2 = "stopped";
  h1SubagentActive = false;
  endedAt = true;
  if (!reportedAt) {
    reportedAt = true;
    noticeCount += 1;
    if (batchPhase === "completed") spuriousNoticeOnNormalComplete = true;
  }
};

/**
 * `helperBatch.ts` `pickUp`:
 * reconciles any dead unswept batch in this chat, enforces `ownersOnly`, `forPerson`, and
 * `avalon_private_turns` (`privateTo`) isolation, stamps `reported_at`, and propagates
 * `inheritSession` and `markPrivate` onto the picking-up turn.
 */
export const pickUpBatch = (
  callerAudience: Audience,
  callerAsker: Person,
  callerMailbox: Person | "none",
) => {
  if (batchCount === 0 || wakeupRunning || pickedUp) return;
  // Once a non-owner joined the chat, no turn in that chat has `effectiveAudience === "owner_only"`.
  if (chatAudience === "shared" && callerAudience === "owner_only") return;
  // Reconcile unswept dead batch before reading (`helperBatch.ts` `pickUp` -> `reconcileBatch`).
  if (!endedAt) {
    if (isActiveHelper(h1)) h1 = "stopped";
    if (isActiveHelper(h2)) h2 = "stopped";
    h1SubagentActive = false;
    endedAt = true;
  }
  // Audience gate: a batch begun for owners alone stays theirs even if a member joined later.
  if (batchAudience === "owner_only" && callerAudience !== "owner_only") return;
  // Asker gate: a `forAsker` batch belongs only to that asker.
  if (forPerson !== "none" && callerAsker !== forPerson) return;
  // Personal mailbox gate: a private batch is only picked up in that person's own direct chat.
  if (privateTo !== "none" && callerMailbox !== privateTo) return;

  // Suppress any delayed `sweepLayer` restart notice once picked up.
  if (!reportedAt) {
    reportedAt = true;
  }
  pickupInheritedOutside = outsideTainted;
  if (privateTo !== "none") {
    pickupMarkedPrivateTo = privateTo;
  }
  pickedUp = true;
  pickupAudience = callerAudience;
  pickupAsker = callerAsker;
  pickupMailboxPerson = callerMailbox;
};

/** At most one helper batch is ever created per wakeup (`avalon_helper_batches` PK). */
export const atMostOneBatchPerWakeup = () => batchCount <= 1;

/** Research helpers can never recursively start another helper batch (`AvalonResearchHelper`). */
export const noHelperRecursion = () => !helperRecursionAllowed;

/** A `forAsker` batch always contains at most one helper (`input.helpers.length === 1`). */
export const forAskerSingleHelperOnly = () => forPerson === "none" || h2 === "none";

/**
 * `reported_at IS NULL RETURNING chat_id` CAS ensures at most one unfinished notice is ever posted,
 * even when `stopByUser`, `onInterrupt`, `pickUpBatch`, and `sweepBatch` race.
 */
export const atMostOneUnfinishedChatNotice = () => noticeCount <= 1;

/** A normally completed batch stamps `reported_at` and never gets a spurious restart notice. */
export const normalCompletionNeverGetsSpuriousRestartNotice = () =>
  !spuriousNoticeOnNormalComplete && (batchPhase !== "completed" || noticeCount === 0);

/** An `owner_only` batch can never be picked up by a non-owner/shared turn (even after a join). */
export const ownerOnlyBatchNeverPickedUpBySharedTurn = () =>
  !pickedUp || batchAudience !== "owner_only" || pickupAudience === "owner_only";

/** A `for_person_id` batch can never be picked up by a different asker. */
export const forPersonBatchNeverPickedUpByDifferentAsker = () =>
  !pickedUp || forPerson === "none" || pickupAsker === forPerson;

/** A personal-mailbox batch (`avalon_private_turns`) can only be picked up in that person's chat. */
export const privateBatchNeverPickedUpOutsideOwnMailbox = () =>
  !pickedUp || privateTo === "none" || pickupMailboxPerson === privateTo;

/** Picking up a personal-mailbox batch always propagates `markPrivate(turn, privateTo.personId)`. */
export const pickupAlwaysPropagatesPrivateMark = () =>
  !pickedUp || privateTo === "none" || pickupMarkedPrivateTo === privateTo;

/** Picking up an outside-tainted batch always propagates `inheritSession` taint marks. */
export const pickupAlwaysPropagatesOutsideTaint = () =>
  !pickedUp || !outsideTainted || pickupInheritedOutside;

/** Once a batch ends, no helper remains `starting` or `running`, and no child subagent is orphaned. */
export const endedBatchLeavesNoActiveHelpersOrOrphans = () =>
  !endedAt || (!isActiveHelper(h1) && !isActiveHelper(h2) && !h1SubagentActive);

/** @eventually */
export const eventuallyClosedAndReported = () => batchCount === 0 || (endedAt && reportedAt);
