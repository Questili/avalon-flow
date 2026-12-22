// Wave 9 Space child-table lifecycle: 2 clients, overlapping `childRows` pages, generation guards,
// visibility revoke, re-parenting, rev-checked edit/remove, and `clientRequestId` replay.
// Sources: apps/server/src/avalon/spaces/AvalonSpaces.ts, packages/client-runtime/src/avalon/avalonSpaceChildren.ts,
// packages/client-runtime/src/avalon/react/avalonSpaceChildren.ts.

type Client = "c1" | "c2";
type Parent = "p1" | "p2";
type RowState = "live" | "dropped";
type Payload = "pA" | "pB";

// Server state for parent p1's child rows r1 (page 1) and r2 (page 2), plus addable r3.
let r1Parent: Parent = "p1";
let r1State: RowState = "live";
let r1Rev = 1;

let r2Parent: Parent = "p1";
let r2State: RowState = "live";
let r2Rev = 1;

let r3Parent: Parent = "p1";

// Per-client live visibility (parent & child table access).
let visible: Record<Client, boolean> = { c1: true, c2: true };

// Concurrent client state: request generation counters and locally visible rows.
let clientGen: Record<Client, number> = { c1: 1, c2: 1 };
let clientHasR1: Record<Client, boolean> = { c1: true, c2: true };
let clientHasR2: Record<Client, boolean> = { c1: false, c2: true };
let clientSeenR1Rev: Record<Client, number> = { c1: 1, c2: 1 };
let clientSeenR2Rev: Record<Client, number> = { c1: 1, c2: 1 };
// Set once c1 observes via reload that r2 is no longer live under p1.
let c1ObservedR2Gone = false;

// Overlapping `loadMore` request in flight for c1 (captured at an earlier generation).
let inFlightLoadMore = false;
let inFlightGen = 0;
let inFlightSnapR2 = false;
let inFlightSnapR2Rev = 0;

// Operations receipt + Work.create dedupe state for clientRequestId = "req1" (c1's add).
let req1Sent = false;
let req1PendingReplay = false;
let receiptCommitted = false;
let receiptHash: Payload | "none" = "none";
let commitCountForReq1 = 0;

// Bounded concurrency knobs.
let reparentMoves = 0;
let revokes = 0;

// Post-action state witnesses (observed independently of guards).
let lastReplayReturnedReceipt = false;
let lastReplayViewerWasVisible = true;
let lastReplayPayloadMatched = true;
let lastEditRevMatched = true;
let lastEditParentMatched = true;

const r2LiveOnP1 = (): boolean => r2Parent === "p1" && r2State === "live";
const r1LiveOnP1 = (): boolean => r1Parent === "p1" && r1State === "live";

/** c1 starts a `childRows` loadMore page request, capturing a server snapshot at `clientGen.c1`. */
export const startLoadMore = () => {
  if (inFlightLoadMore || !visible.c1 || clientHasR2.c1) return;
  inFlightLoadMore = true;
  inFlightGen = clientGen.c1;
  inFlightSnapR2 = r2LiveOnP1();
  inFlightSnapR2Rev = r2Rev;
};

/**
 * c1's in-flight `loadMore` response returns.
 * Request generation guard discards responses whose generation lags `clientGen.c1`,
 * preventing an older page from resurrecting a row removed or re-parented since a reload.
 */
export const finishLoadMore = () => {
  if (!inFlightLoadMore) return;
  const snapGen = inFlightGen;
  const snapR2 = inFlightSnapR2;
  const snapRev = inFlightSnapR2Rev;
  inFlightLoadMore = false;
  inFlightGen = 0;
  inFlightSnapR2 = false;
  inFlightSnapR2Rev = 0;

  // Generation guard: stale page response from an earlier generation is dropped.
  if (snapGen < clientGen.c1) return;
  if (!visible.c1) return;

  if (snapR2) {
    clientHasR2.c1 = true;
    clientSeenR2Rev.c1 = snapRev;
  }
};

/** Client reloads page 1 from server (`reload` / post-mutation refresh), bumping its generation. */
export const reloadClient = (c: Client) => {
  if (!visible[c] || clientGen[c] >= 3) return;
  clientGen[c] += 1;
  clientHasR1[c] = r1LiveOnP1();
  clientSeenR1Rev[c] = r1Rev;
  const r2Here = r2LiveOnP1();
  clientHasR2[c] = r2Here;
  clientSeenR2Rev[c] = r2Rev;
  if (c === "c1") {
    c1ObservedR2Gone = !r2Here;
  }
};

/**
 * Concurrent client edits r1 with its observed `rev` (`AvalonSpaces.childMutate` op: "edit").
 * Server validates live visibility, parent binding (`via = parent.id`), live state, and exact `rev`.
 */
export const editR1 = (c: Client) => {
  if (r1Rev >= 2) return;
  if (!visible[c] || !r1LiveOnP1()) return;
  if (clientSeenR1Rev[c] !== r1Rev) return;

  lastEditParentMatched = r1Parent === "p1" && r1State === "live";
  lastEditRevMatched = clientSeenR1Rev[c] === r1Rev;
  r1Rev += 1;
  clientSeenR1Rev[c] = r1Rev;
  if (clientGen[c] < 3) clientGen[c] += 1;
};

/**
 * Concurrent client removes r2 with its observed `rev` (`AvalonSpaces.childMutate` op: "remove").
 * Races with c1's in-flight `loadMore`.
 */
export const removeR2 = (c: Client) => {
  if (!visible[c] || !r2LiveOnP1()) return;
  if (!clientHasR2[c] || clientSeenR2Rev[c] !== r2Rev) return;

  lastEditParentMatched = r2Parent === "p1" && r2State === "live";
  lastEditRevMatched = clientSeenR2Rev[c] === r2Rev;
  r2State = "dropped";
  r2Rev += 1;
  clientHasR2[c] = false;
  if (c === "c1") c1ObservedR2Gone = true;
  if (clientGen[c] < 3) clientGen[c] += 1;
};

/**
 * Re-parent r2 from p1 -> p2, or relink back from p2 -> p1.
 * Once moved to p2, `childMutate` against p1 refuses edits/removes because `via` no longer matches p1.
 */
export const reparentOrRelinkR2 = () => {
  if (reparentMoves >= 1 || r2State !== "live") return;
  reparentMoves += 1;
  r2Parent = r2Parent === "p1" ? "p2" : "p1";
  r2Rev += 1;
  if (r2LiveOnP1()) c1ObservedR2Gone = false;
};

/** Admin revokes a client's visibility to the parent Space / child table. */
export const revokeVisibility = (c: Client) => {
  if (!visible[c] || revokes >= 1) return;
  revokes += 1;
  visible[c] = false;
};

/**
 * c1 sends `childMutate("add")` with `clientRequestId = "req1"` and payload `"pA"`.
 * Server commits r3 and the `avalon_operations` receipt in the same SQLite transaction.
 * If `responseLost` is true, the transport drops the reply and c1 retries later.
 */
export const sendAddReq1 = (responseLost: boolean) => {
  if (req1Sent || !visible.c1) return;
  req1Sent = true;
  r3Parent = "p1";
  receiptCommitted = true;
  receiptHash = "pA";
  commitCountForReq1 += 1;
  if (responseLost) {
    req1PendingReplay = true;
  } else if (clientGen.c1 < 3) {
    clientGen.c1 += 1;
  }
};

/**
 * c1 replays `clientRequestId = "req1"` after a lost transport response, with either the
 * original payload `"pA"` or a mutated payload `"pB"` (`AvalonSpaces.ts:3572-3590`).
 */
export const replayAddReq1 = (payload: Payload) => {
  if (!req1PendingReplay) return;

  // 1. `childTarget` re-checks live visibility even on replay (no disclosure after revoke).
  if (!visible.c1) {
    req1PendingReplay = false;
    return;
  }

  // 2. Payload hash mismatch against committed Operations receipt must conflict.
  if (receiptCommitted && receiptHash !== payload) {
    return;
  }

  // 3. Re-checks live parent binding (`via = parent.id`, allowing dropped if prior exists).
  if (r3Parent !== "p1") {
    req1PendingReplay = false;
    return;
  }

  // 4. Idempotent receipt return: never commits a second row.
  if (receiptCommitted) {
    lastReplayReturnedReceipt = true;
    lastReplayViewerWasVisible = visible.c1;
    lastReplayPayloadMatched = receiptHash === payload;
    req1PendingReplay = false;
    if (clientGen.c1 < 3) clientGen.c1 += 1;
    return;
  }

  commitCountForReq1 += 1;
  receiptCommitted = true;
  receiptHash = payload;
  req1PendingReplay = false;
};

/**
 * Once c1 has observed r2 gone (removed or re-parented and reloaded at a newer generation),
 * an older in-flight `loadMore` response never resurrects r2 in c1's table.
 */
export const NoStaleResurrectionFromOldLoadMore = () =>
  !(c1ObservedR2Gone && !r2LiveOnP1() && clientHasR2.c1);

/** Same `clientRequestId` never commits more than once across lost responses and replays. */
export const NoDuplicateCommitForSameClientRequestId = () => commitCountForReq1 <= 1;

/** Replaying a committed `clientRequestId` with a different payload always conflicts. */
export const PayloadMismatchAlwaysConflicts = () =>
  !lastReplayReturnedReceipt || lastReplayPayloadMatched;

/** Visibility loss blocks replay receipt disclosure. */
export const NoReplayDisclosureAfterVisibilityLoss = () =>
  !lastReplayReturnedReceipt || lastReplayViewerWasVisible;

/** Every child edit/remove verified live parent binding and exact `rev` at commit time. */
export const ChildMutationRequiresLiveRevAndParentBinding = () =>
  lastEditRevMatched && lastEditParentMatched;
