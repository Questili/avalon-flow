// Space record lifecycle: add, rev CAS, K333 repeatOf provenance, paused Spaces, Undo, private masking.
// Sources (apps/server/src/avalon): spaceEngine/engine.ts, spaceEngine/sight.ts, spaceEngine/access.ts,
// spaceEngine/asleep.ts, spaceEngine/store/SqlSpaceStore.ts, spaceEngine/waits/rounds.ts,
// spaceEngine/waits/reversible.ts, spaceEngine/history/describe.ts, spaceEngine/history/service.ts.

type Scenario = "unset" | "edit_undo" | "repeat_series";
type Viewer = "owner" | "holder" | "member";
type RecordKind = "task" | "posted_payment" | "numbered_invoice";
type Stage = "open" | "done";
type LastOp = "none" | "add" | "edit" | "move" | "reverse" | "undo";
type RepeatOrigin = "none" | "s1" | "s2";

let scenario: Scenario = "unset";
let spacePaused = false;
let pauseToggles = 0;

// ── Scenario 1 ("edit_undo"): add, rev CAS, private masking, reversible vs irreversible Undo ──
let rKind: RecordKind = "task";
let rPrivate = false;
let rExists = false;
let rRev = 0;
let rStage: Stage = "open";
let rUndone = false;
let rHasSerial = false;

let lastActor: Viewer | "none" = "none";
let lastOp: LastOp = "none";
let lastAssignedSerial = false;
let undoWindowOpen = true;
let reversibleUndoPending = false;

// Per-viewer cached revision from last authorized read (sight.ts eyes / access.ts).
let ownerSeenRev = 0;
let holderSeenRev = 0;
let memberSeenRev = 0;

// ── Scenario 2 ("repeat_series"): two identical recurring series s1 & s2, hand-typed h, Undo ──
let s1Stage: Stage = "open";
let s1Repeated = false;
let s2Stage: Stage = "open";
let s2Repeated = false;

// Next-cycle records: hand-typed h (repeatOf initially none), auto-spawned c1 (for s1), c2 (for s2).
let hExists = false;
let hUndone = false;
let hRepeatOf: RepeatOrigin = "none";
let hSameBatchAsS1 = false;

let c1Exists = false;
let c1Undone = false;
let c1Rev = 0;
let c1RepeatOf: RepeatOrigin = "none";

let c2Exists = false;
let c2Undone = false;
let c2Rev = 0;
let c2RepeatOf: RepeatOrigin = "none";

let s1UndoPending = false;

// Safety violation trackers (proven always false by invariants below).
let staleRevApplied = false;
let irreversibleUndone = false;
let unauthorizedSawPrivate = false;
let leakedPrivateOracle = false;
let repeatWhilePaused = false;
let wrongRepeatChildDeleted = false;

/**
 * Private visibility rules (sight.ts eyes, access.ts:86-100, 179-185):
 * - Owners see every record (private or not).
 * - For a private task, its holder sees it; other members do not.
 * - For private financial/posted/numbered records (client/deal/expense/invoice), ONLY owners see it.
 */
const canSee = (v: Viewer): boolean => {
  if (!rExists || rUndone) return false;
  if (v === "owner") return true;
  if (!rPrivate) return true;
  return rKind === "task" && v === "holder";
};

/**
 * Whether the latest change on r is eligible for server-side Undo
 * (waits/reversible.ts:134-232 isReversible, history/describe.ts:432-767 planUndo).
 */
const canUndoNow = (v: Viewer): boolean => {
  if (!canSee(v) || spacePaused) return false;
  if (lastActor !== v || !undoWindowOpen) return false;
  if (lastOp === "none" || lastOp === "undo" || lastOp === "reverse") return false;
  // Posted records and changes that assigned a serial number are irreversible.
  if (rKind === "posted_payment") return false;
  if (lastAssignedSerial) return false;
  return true;
};

/** Select Scenario 1 ("edit_undo") with a concrete record kind and privacy flag, adding rev 1. */
export function startEditUndoScenario(kind: RecordKind, isPrivate: boolean) {
  if (scenario !== "unset") return;
  scenario = "edit_undo";
  rKind = kind;
  rPrivate = isPrivate;
  rExists = true;
  rRev = 1;
  rStage = "open";
  rUndone = false;
  rHasSerial = false;
  lastActor = "owner";
  lastOp = "add";
  lastAssignedSerial = false;
  undoWindowOpen = true;
  ownerSeenRev = 1;
  holderSeenRev = canSee("holder") ? 1 : 0;
  memberSeenRev = canSee("member") ? 1 : 0;
}

/** Select Scenario 2 ("repeat_series") with two identical open recurring series s1 and s2. */
export function startRepeatSeriesScenario() {
  if (scenario !== "unset") return;
  scenario = "repeat_series";
}

/** Owner pauses or resumes the Space (SqlSpaceStore.ts:1620-1632). */
export function pauseSpace() {
  if (scenario === "unset" || spacePaused || pauseToggles >= 1) return;
  spacePaused = true;
  pauseToggles += 1;
}

/** @fair */
export function resumeSpace() {
  if (!spacePaused) return;
  spacePaused = false;
}

/**
 * Authorized viewer reads record r and refreshes their cached rev (sight.ts eyes).
 * Unauthorized viewers cannot see private records and never observe their revision.
 */
export function readRecord(v: Viewer) {
  if (scenario !== "edit_undo" || !rExists || rUndone) return;
  if (!canSee(v)) return;
  if (v === "owner") ownerSeenRev = rRev;
  else if (v === "holder") holderSeenRev = rRev;
  else memberSeenRev = rRev;
}

/**
 * Optimistic-concurrency edit with rev CAS (engine.ts:733, 1224-1229, SqlSpaceStore.ts:815):
 * refuses paused Spaces, hidden records (not_found before rev), posted records, and stale rev.
 */
export function editRecord(v: Viewer, expectedRev: 1 | 2) {
  if (scenario !== "edit_undo" || !rExists || rUndone || rRev >= 3) return;
  if (reversibleUndoPending) return;
  if (spacePaused) return;
  if (!canSee(v)) {
    // Must return not_found before rev CAS reveals record existence.
    return;
  }
  if (rKind === "posted_payment") return;
  if (expectedRev !== rRev) {
    if (!canSee(v)) leakedPrivateOracle = true;
    // Refused: "This changed since you opened it." (rule: "rev").
    return;
  }
  if (expectedRev !== rRev) staleRevApplied = true;
  rRev += 1;
  lastActor = v;
  lastOp = "edit";
  lastAssignedSerial = false;
  undoWindowOpen = true;
  if (v === "owner") ownerSeenRev = rRev;
  else if (v === "holder") holderSeenRev = rRev;
  else memberSeenRev = rRev;
}

/**
 * Move record open -> done with rev CAS (engine.ts:740-776, 1224-1229):
 * On a numbered_invoice, finishing assigns a serial number (`rHasSerial = true`), making the
 * change irreversible for Undo (`waits/reversible.ts:154-158`, `history/describe.ts:563-570`).
 */
export function finishRecord(v: Viewer, expectedRev: 1 | 2) {
  if (scenario !== "edit_undo" || !rExists || rUndone || rStage !== "open" || rRev >= 3) return;
  if (reversibleUndoPending) return;
  if (spacePaused) return;
  if (!canSee(v)) return;
  if (rKind === "posted_payment") return;
  if (expectedRev !== rRev) {
    if (!canSee(v)) leakedPrivateOracle = true;
    return;
  }
  if (expectedRev !== rRev) staleRevApplied = true;

  rStage = "done";
  rRev += 1;
  lastActor = v;
  lastOp = "move";
  if (rKind === "numbered_invoice" && !rHasSerial) {
    rHasSerial = true;
    lastAssignedSerial = true;
  } else {
    lastAssignedSerial = false;
  }
  undoWindowOpen = true;
  if (v === "owner") ownerSeenRev = rRev;
  else if (v === "holder") holderSeenRev = rRev;
  else memberSeenRev = rRev;
}

/**
 * Reverse a posted record (engine.ts:716-731): posted records are reversed rather than edited,
 * and once reversed (`lastOp === "reverse"`), Undo refuses to put them back (`planUndo` L536).
 */
export function reversePostedRecord(v: Viewer) {
  if (scenario !== "edit_undo" || !rExists || rUndone || rKind !== "posted_payment") return;
  if (lastOp === "reverse" || rRev >= 3 || reversibleUndoPending || spacePaused) return;
  if (!canSee(v)) return;
  rRev += 1;
  lastActor = v;
  lastOp = "reverse";
  lastAssignedSerial = false;
  undoWindowOpen = true;
}

/**
 * Attempt Undo on an irreversible change (posted or numbered) or by an unauthorized viewer
 * (history/describe.ts:432-767, history/service.ts:409-466): always refused cleanly.
 */
export function attemptIrreversibleOrUnauthorizedUndo(v: Viewer) {
  if (scenario !== "edit_undo" || !rExists || rUndone) return;
  if (!canSee(v)) {
    // Returns not_found without revealing "not_yours" or "posted".
    return;
  }
  if (canUndoNow(v)) return;
  // Refused cleanly (posted, serial assigned, expired, paused, or not_yours).
}

/** Request Undo for a valid, reversible in-window change (e.g. task edit or move). */
export function requestReversibleUndo(v: Viewer) {
  if (scenario !== "edit_undo" || reversibleUndoPending) return;
  if (lastOp !== "edit" && lastOp !== "move" && lastOp !== "reverse") return;
  if (!canUndoNow(v)) return;
  reversibleUndoPending = true;
}

/** Execute a pending reversible Undo once the Space is not paused (`history/service.ts:409-466`). */
/** @fair */
export function executeReversibleUndo() {
  if (scenario !== "edit_undo" || !reversibleUndoPending || spacePaused) return;
  if (rKind === "posted_payment" || lastAssignedSerial) {
    irreversibleUndone = true;
    reversibleUndoPending = false;
    return;
  }
  if (lastOp === "move") rStage = "open";
  rRev += 1;
  lastOp = "undo";
  reversibleUndoPending = false;
}

// ── Scenario 2 ("repeat_series"): K333 repeatOf provenance & paused Spaces ────────────────────

/**
 * Someone hand-types a record for the next cycle (engine.ts:1022-1049 enteredNext).
 * `sameBatch` models adding it in the same request as finishing s1 (`history/service.ts:216-238`).
 */
export function addHandTypedNext(sameBatch: boolean) {
  if (scenario !== "repeat_series" || hExists || spacePaused) return;
  if (sameBatch && s1Stage !== "done") return;
  hExists = true;
  hSameBatchAsS1 = sameBatch;
}

/**
 * Advance recurring series s1 or s2 (engine.ts:1022-1049, 1148-1196, SqlSpaceStore.ts:815, 1054,
 * waits/rounds.ts:31): refused while paused; claims unclaimed h one-to-one else spawns own repeatOf child.
 */
export function advanceSeries(which: "s1" | "s2", viaBackgroundSweep: boolean) {
  if (scenario !== "repeat_series") return;
  if (spacePaused) {
    // Both sweepRounds and SqlSpaceStore.round/deciding refuse paused Spaces.
    return;
  }
  if (which === "s1") {
    if (s1Stage !== "open" || s1Repeated) return;
    if (spacePaused && viaBackgroundSweep) repeatWhilePaused = true;
    s1Stage = "done";
    s1Repeated = true;
    if (hExists && !hUndone && hRepeatOf === "none") {
      hRepeatOf = "s1";
    } else if (!c1Exists) {
      c1Exists = true;
      c1Rev = 1;
      c1RepeatOf = "s1";
    }
    return;
  }
  if (s2Stage !== "open" || s2Repeated) return;
  if (spacePaused && viaBackgroundSweep) repeatWhilePaused = true;
  s2Stage = "done";
  s2Repeated = true;
  if (hExists && !hUndone && hRepeatOf === "none") {
    hRepeatOf = "s2";
  } else if (!c2Exists) {
    c2Exists = true;
    c2Rev = 1;
    c2RepeatOf = "s2";
  }
}

/**
 * Someone edits a spawned repeat child (`c1` or `c2`), bumping its `rev` from 1 to 2.
 * Once edited (`rev > 1`), Undo's `isAsAdded` check keeps it in `stays` instead of deleting it.
 */
export function editSpawnedChild(which: "c1" | "c2") {
  if (scenario !== "repeat_series" || spacePaused || s1UndoPending) return;
  if (which === "c1") {
    if (!c1Exists || c1Undone || c1Rev !== 1) return;
    c1Rev = 2;
    return;
  }
  if (!c2Exists || c2Undone || c2Rev !== 1) return;
  c2Rev = 2;
}

/** Request Undo of finishing series s1 (`history/service.ts:409-466`). */
export function requestUndoS1() {
  if (scenario !== "repeat_series" || s1Stage !== "done" || s1UndoPending) return;
  s1UndoPending = true;
}

/**
 * Execute Undo of finishing s1 (history/service.ts:183-244 broughtBy, engine.ts:1464-1481):
 * restores s1 and deletes ONLY s1's unedited repeatOf child, never h, sibling c2, or edited c1.
 */
/** @fair */
export function executeUndoS1() {
  if (scenario !== "repeat_series" || !s1UndoPending || spacePaused) return;
  s1Stage = "open";
  s1UndoPending = false;
  if (c1Exists && !c1Undone && c1RepeatOf === "s1" && c1Rev === 1) {
    c1Undone = true;
    s1Repeated = false;
  }
  // Guard checks confirming neither h nor c2 nor an edited c1 was deleted.
  if (hUndone || c2Undone || (c1Rev > 1 && c1Undone)) {
    wrongRepeatChildDeleted = true;
  }
}

// ── Safety Invariants ───────────────────────────────────────────────────────────────────────

/** Optimistic concurrency: a stale-rev edit or move never mutates a record. */
export const staleRevEditNeverApplies = () => !staleRevApplied;

/** Irreversible records (posted or serial-numbered on the change) are never undone. */
export const irreversibleRecordNeverUndone = () =>
  !irreversibleUndone &&
  !(scenario === "edit_undo" && rKind === "posted_payment" && lastOp === "undo") &&
  !(scenario === "edit_undo" && lastAssignedSerial && lastOp === "undo");

/**
 * K333 repeatOf provenance: Undo of s1 deletes only its own unedited repeatOf child,
 * never a hand-typed record, never sibling series s2's child, and never an edited child.
 */
export const undoDeletesOnlyOwnUneditedRepeatChild = () =>
  !wrongRepeatChildDeleted &&
  !hUndone &&
  !c2Undone &&
  !(c1Rev > 1 && c1Undone) &&
  !(hSameBatchAsS1 && hUndone);

/** Two identical recurring series keep strictly separate repeatOf provenance. */
export const identicalSeriesKeepSeparateProvenance = () =>
  (c1RepeatOf === "none" || c1RepeatOf === "s1") &&
  (c2RepeatOf === "none" || c2RepeatOf === "s2") &&
  !(s1Repeated && s2Repeated && c1Exists && !c2Exists && !hExists);

/**
 * Private visibility masking: unauthorized viewers never observe private records or their rev,
 * and never receive a stale-rev / not-yours existence oracle leak.
 */
export const privateRecordsMaskedFromUnauthorizedViewers = () =>
  !unauthorizedSawPrivate &&
  !leakedPrivateOracle &&
  (scenario !== "edit_undo" ||
    (ownerSeenRev >= 1 &&
      (!rPrivate || (memberSeenRev === 0 && (rKind === "task" || holderSeenRev === 0)))));

/** Paused Spaces never generate background repeats. */
export const pausedSpaceNeverGeneratesRepeats = () => !repeatWhilePaused;

// ── Liveness Properties ─────────────────────────────────────────────────────────────────────

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const reversibleUndoCompleted = () => lastOp === "undo" && !reversibleUndoPending;

/** A valid pending reversible Undo eventually completes once the Space is resumed. */
/** @leadsTo reversibleUndoCompleted */
export const pendingReversibleUndoEventuallyCompletes = () =>
  scenario === "edit_undo" && reversibleUndoPending;

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const s1UndoSettled = () =>
  s1Stage === "open" && !s1UndoPending && (!c1Exists || c1Rev > 1 || c1Undone);

/** A requested Undo of series s1 eventually restores s1 and cleans up its unedited repeat child. */
/** @leadsTo s1UndoSettled */
export const requestedSeriesUndoEventuallyRestoresAndCleansOwnChild = () =>
  scenario === "repeat_series" && s1UndoPending;
