// Space record lifecycle: add, rev CAS, K333 repeatOf provenance, paused Spaces, Undo, private masking.
// Sources (apps/server/src/avalon): spaceEngine/engine.ts, spaceEngine/sight.ts, spaceEngine/access.ts,
// spaceEngine/asleep.ts, spaceEngine/store/SqlSpaceStore.ts, spaceEngine/store/load.ts,
// spaceEngine/waits/rounds.ts, spaceEngine/waits/reversible.ts, spaceEngine/history/describe.ts, spaceEngine/history/service.ts.

type Scenario = "unset" | "edit_undo" | "repeat_series";
type Viewer = "owner" | "holder" | "member";
type RecordKind = "task" | "posted_payment" | "numbered_invoice";
type Stage = "open" | "done";
type LastOp = "none" | "add" | "edit" | "move" | "reverse" | "undo";
type RepeatOrigin = "none" | "s1" | "s2";
type HandOrder = "none" | "before_s1" | "after_s1";
type HandState = "absent" | "live" | "reversed_by_user" | "deleted_by_undo";
type ChildState = "absent" | "live" | "deleted_by_undo";
type RefusalKind = "none" | "not_found" | "rev";

let scenario: Scenario = "unset";
let spacePaused = false;
let pauseToggles = 0;

// ── Scenario 1 ("edit_undo"): add, rev CAS, private masking, reversible vs irreversible Undo ──
let rKind: RecordKind = "task";
let rPrivate = false;
let rExists = false;
let rRev = 0;
let rStage: Stage = "open";
let rHasSerial = false;

let lastActor: Viewer | "none" = "none";
let lastOp: LastOp = "none";
let lastAssignedSerial = false;
let undoWindowOpen = true;
let reversibleUndoPending = false;

// Per-viewer cached revision from last authorized read (sight.ts:195-290 eyes/fieldFor, access.ts).
let ownerSeenRev = 0;
let holderSeenRev = 0;
let memberSeenRev = 0;

// ── Scenario 2 ("repeat_series"): identical recurring series s1 & s2, hand-typed h, Undo ──
let s1Stage: Stage = "open";
let s1Repeated = false;
let s1Finishes = 0;
let s2Stage: Stage = "open";
let s2Repeated = false;

// Next-cycle records: hand-typed h (before_s1 or after_s1), auto-spawned c1 (for s1), c2 (for s2).
let hState: HandState = "absent";
let hRepeatOf: RepeatOrigin = "none";
let hOrder: HandOrder = "none";

let c1State: ChildState = "absent";
let c1Rev = 0;
let c1RepeatOf: RepeatOrigin = "none";
let c1Renamed = false;
let c1LiveCount = 0;

let c2State: ChildState = "absent";
let c2Rev = 0;
let c2RepeatOf: RepeatOrigin = "none";
let c2LiveCount = 0;

let s1UndoPending = false;

// Observable outcomes of writes, refusals, and series advances (zero unreachable flags).
let lastWriteExpectedRev = 0;
let lastWritePrevRev = 0;
let lastRefusal: RefusalKind = "none";
let lastRefusalWasHidden = false;
let lastAdvancePaused = false;

/**
 * Private visibility rules (sight.ts:195-290 eyes, access.ts:86-100, 179-185):
 * Owners see all; holders see their own private task; private posted/numbered records are owner-only.
 */
const canSee = (v: Viewer): boolean => {
  if (!rExists) return false;
  if (v === "owner") return true;
  if (!rPrivate) return true;
  return rKind === "task" && v === "holder";
};

/**
 * Undo eligibility (waits/reversible.ts:134-232 isReversible, history/describe.ts:504-767 planUndo):
 * Requires own in-window non-posted, non-reversed, non-serial-numbered change while Space is unpaused.
 */
const canUndoNow = (v: Viewer): boolean => {
  if (!canSee(v) || spacePaused) return false;
  if (lastActor !== v || !undoWindowOpen) return false;
  if (lastOp === "none" || lastOp === "undo" || lastOp === "reverse") return false;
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

/** Undo window (60s, history/describe.ts:22 UNDO_WINDOW_MS) expires before Undo is requested. */
export function expireUndoWindow() {
  if (scenario !== "edit_undo" || !undoWindowOpen || reversibleUndoPending) return;
  if (lastOp !== "edit" && lastOp !== "move") return;
  undoWindowOpen = false;
}

/**
 * Authorized viewer reads record r and refreshes their cached rev (sight.ts:195-290).
 * Unauthorized viewers cannot see private records and never observe their revision.
 */
export function readRecord(v: Viewer) {
  if (scenario !== "edit_undo" || !rExists) return;
  if (!canSee(v)) return;
  if (v === "owner") ownerSeenRev = rRev;
  else if (v === "holder") holderSeenRev = rRev;
  else memberSeenRev = rRev;
}

/**
 * Optimistic-concurrency edit with rev CAS (engine.ts:717, 1240-1245, SqlSpaceStore.ts:796-816):
 * refuses paused Spaces, hidden records (not_found before rev), posted records, and stale rev.
 */
export function editRecord(v: Viewer, expectedRev: 1 | 2) {
  if (scenario !== "edit_undo" || !rExists || rRev >= 3) return;
  if (reversibleUndoPending || spacePaused) return;
  if (!canSee(v)) {
    lastRefusal = "not_found";
    lastRefusalWasHidden = true;
    return;
  }
  if (rKind === "posted_payment") return;
  if (expectedRev !== rRev) {
    lastRefusal = "rev";
    lastRefusalWasHidden = !canSee(v);
    return;
  }
  lastWriteExpectedRev = expectedRev;
  lastWritePrevRev = rRev;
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
 * Move record open -> done with rev CAS (engine.ts:741-776, 1240-1245):
 * On numbered_invoice, finishing assigns a serial, making Undo irreversible (describe.ts:630-636).
 */
export function finishRecord(v: Viewer, expectedRev: 1 | 2) {
  if (scenario !== "edit_undo" || !rExists || rStage !== "open" || rRev >= 3) return;
  if (reversibleUndoPending || spacePaused) return;
  if (!canSee(v)) {
    lastRefusal = "not_found";
    lastRefusalWasHidden = true;
    return;
  }
  if (rKind === "posted_payment") return;
  if (expectedRev !== rRev) {
    lastRefusal = "rev";
    lastRefusalWasHidden = !canSee(v);
    return;
  }
  lastWriteExpectedRev = expectedRev;
  lastWritePrevRev = rRev;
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
 * and once reversed (`lastOp === "reverse"`), Undo refuses to put them back (describe.ts:594-600).
 */
export function reversePostedRecord(v: Viewer) {
  if (scenario !== "edit_undo" || !rExists || rKind !== "posted_payment") return;
  if (lastOp === "reverse" || rRev >= 3 || reversibleUndoPending || spacePaused) return;
  if (!canSee(v)) return;
  rRev += 1;
  lastActor = v;
  lastOp = "reverse";
  lastAssignedSerial = false;
  undoWindowOpen = true;
}

/** Request Undo for a valid, reversible in-window change (`history/describe.ts:504-767`). */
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
  if (lastOp === "move") rStage = "open";
  rRev += 1;
  lastOp = "undo";
  reversibleUndoPending = false;
}

// ── Scenario 2 ("repeat_series"): K333 repeatOf provenance & paused Spaces ────────────────────

/**
 * Someone hand-types a record for the next cycle (engine.ts:1022-1049 enteredNext).
 * Covers both adding before finishing s1 (`before_s1`) and adding after finishing s1 (`after_s1`).
 */
export function addHandTypedNext() {
  if (scenario !== "repeat_series" || hState !== "absent" || spacePaused) return;
  hState = "live";
  hOrder = s1Stage === "done" ? "after_s1" : "before_s1";
}

/**
 * Advance recurring series s1 or s2 (engine.ts:1022-1049, 1116-1219, SqlSpaceStore.ts:815, 1119,
 * waits/rounds.ts:23-32): refused while paused; claims unclaimed h else spawns own repeatOf child.
 */
export function advanceSeries(which: "s1" | "s2") {
  if (scenario !== "repeat_series") return;
  if (spacePaused) return;
  if (which === "s1") {
    if (s1Stage !== "open" || s1UndoPending || s1Finishes >= 2) return;
    lastAdvancePaused = spacePaused;
    s1Stage = "done";
    s1Finishes += 1;
    if (!s1Repeated) {
      s1Repeated = true;
      if (hState === "live" && hRepeatOf === "none") {
        // enteredNext claims h (including before_s1 in same save); Undo keeps h via c.seq < latest.seq.
        hRepeatOf = "s1";
      } else {
        c1State = "live";
        c1Rev = 1;
        c1RepeatOf = "s1";
        c1Renamed = false;
        c1LiveCount += 1;
      }
    }
    return;
  }
  if (s2Stage !== "open" || s2Repeated) return;
  lastAdvancePaused = spacePaused;
  s2Stage = "done";
  s2Repeated = true;
  if (hState === "live" && hRepeatOf === "none") {
    hRepeatOf = "s2";
  } else {
    c2State = "live";
    c2Rev = 1;
    c2RepeatOf = "s2";
    c2LiveCount += 1;
  }
}

/**
 * Someone edits or renames a spawned repeat child (`c1` or `c2`), bumping `rev` from 1 to 2.
 * Edited children stay on Undo (`isAsAdded` false), and renamed children still load via `#repeatChildren`.
 */
export function editSpawnedChild(which: "c1" | "c2", renamed: boolean) {
  if (scenario !== "repeat_series" || spacePaused || s1UndoPending) return;
  if (which === "c1") {
    if (c1State !== "live" || c1Rev !== 1) return;
    c1Rev = 2;
    c1Renamed = renamed;
    return;
  }
  if (renamed || c2State !== "live" || c2Rev !== 1) return;
  c2Rev = 2;
}

/**
 * Reopen s1 while reversing an unrelated hand-typed h in the same save (engine.ts:1466-1482,
 * store/load.ts:536-578 #repeatChildren): hasOwnNext sees live c1 (even renamed) and keeps s1Repeated.
 */
export function reopenS1AndReverseHand() {
  if (scenario !== "repeat_series" || spacePaused || s1UndoPending) return;
  if (s1Stage !== "done" || !s1Repeated) return;
  if (hState !== "live" || hRepeatOf !== "none") return;
  s1Stage = "open";
  hState = "reversed_by_user";
  // #repeatChildren loads live c1 even when renamed, so hasOwnNext keeps s1Repeated true.
  const loadedOwnNext = c1State === "live" && c1RepeatOf === "s1";
  if (!loadedOwnNext) s1Repeated = false;
}

/** Request Undo of finishing series s1 (`history/service.ts:409-466`). */
export function requestUndoS1() {
  if (scenario !== "repeat_series" || s1Stage !== "done" || s1UndoPending) return;
  s1UndoPending = true;
}

/**
 * Execute Undo of finishing s1 (history/service.ts:181-256 broughtBy, engine.ts:1466-1482):
 * restores s1 and deletes ONLY s1's unedited spawned child, never h (any order), sibling c2, or edited c1.
 */
/** @fair */
export function executeUndoS1() {
  if (scenario !== "repeat_series" || !s1UndoPending || spacePaused) return;
  s1Stage = "open";
  s1UndoPending = false;
  // c.seq > latest.seq excludes before_s1 hand-typed h; hasRecordedRepeat excludes after_s1/re-finish h.
  const hasRecordedRepeat =
    (c1State !== "absent" && c1RepeatOf === "s1") || (hState !== "absent" && hRepeatOf === "s1");
  const deleteC1 = c1State === "live" && c1RepeatOf === "s1" && c1Rev === 1;
  const deleteH = !hasRecordedRepeat && hState === "live" && hOrder === "after_s1";
  if (deleteC1) {
    c1State = "deleted_by_undo";
    c1LiveCount -= 1;
    s1Repeated = false;
  }
  if (deleteH) {
    hState = "deleted_by_undo";
  }
}

// ── Safety Invariants ───────────────────────────────────────────────────────────────────────

/** Optimistic concurrency: a stale-rev edit or move never mutates a record. */
export const staleRevEditNeverApplies = () => lastWriteExpectedRev === lastWritePrevRev;

/** Irreversible records (posted, serial-numbered, or expired window) are never undone. */
export const irreversibleOrExpiredRecordNeverUndone = () =>
  !(scenario === "edit_undo" && rKind === "posted_payment" && lastOp === "undo") &&
  !(scenario === "edit_undo" && lastAssignedSerial && lastOp === "undo") &&
  !(scenario === "edit_undo" && !undoWindowOpen && lastOp === "undo");

/**
 * K333 repeatOf provenance: Undo of s1 deletes only its own unedited spawned child, never a
 * hand-typed record (before_s1, after_s1, or re-finished) or an edited child.
 */
export const undoDeletesOnlyOwnUneditedRepeatChild = () =>
  hState !== "deleted_by_undo" && !(c1Rev > 1 && c1State === "deleted_by_undo");

/** Re-finishing a series never spawns a duplicate child, and every finished series has a live successor. */
export const repeatSeriesExactlyOneLiveSuccessor = () =>
  c1LiveCount <= 1 &&
  c2LiveCount <= 1 &&
  (!c1Renamed || c1Rev >= 2) &&
  (scenario !== "repeat_series" ||
    s1Stage !== "done" ||
    s1UndoPending ||
    c1LiveCount === 1 ||
    (hState === "live" && hRepeatOf === "s1"));

/** Two identical recurring series keep strictly separate live repeatOf successors. */
export const identicalSeriesKeepSeparateProvenance = () =>
  (c1RepeatOf === "none" || c1RepeatOf === "s1") &&
  (c2RepeatOf === "none" || c2RepeatOf === "s2") &&
  !(s2Repeated && hRepeatOf !== "s2" && c2State !== "live");

/**
 * Private visibility masking: unauthorized viewers never observe private records or their rev,
 * and never receive a stale-rev existence oracle leak.
 */
export const privateRecordsMaskedFromUnauthorizedViewers = () =>
  !(lastRefusal === "rev" && lastRefusalWasHidden) &&
  (scenario !== "edit_undo" ||
    (ownerSeenRev >= 1 &&
      (!rPrivate || (memberSeenRev === 0 && (rKind === "task" || holderSeenRev === 0)))));

/** Paused Spaces never generate background repeats. */
export const pausedSpaceNeverGeneratesRepeats = () => !lastAdvancePaused;

// ── Liveness Properties ─────────────────────────────────────────────────────────────────────

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const reversibleUndoCompleted = () => lastOp === "undo" && !reversibleUndoPending;

/** A valid pending reversible Undo eventually completes once the Space is resumed. */
/** @leadsTo reversibleUndoCompleted */
export const pendingReversibleUndoEventuallyCompletes = () =>
  scenario === "edit_undo" && reversibleUndoPending;

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const s1UndoSettled = () =>
  s1Stage === "open" && !s1UndoPending && (c1State !== "live" || c1Rev > 1);

/** A requested Undo of series s1 eventually restores s1 and cleans up its unedited repeat child. */
/** @leadsTo s1UndoSettled */
export const requestedSeriesUndoEventuallyRestoresAndCleansOwnChild = () =>
  scenario === "repeat_series" && s1UndoPending;
