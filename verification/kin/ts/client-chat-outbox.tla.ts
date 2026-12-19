// Client chat outbox, Queue vs Steer submission, stream-vs-ACK interleaving,
// outbox echo cleanup, mark-read cursor monotonicity, and concurrent dock stepping.
// Sources: useKinComposerState.ts, kinWaiting.ts, kinOutbox.ts, useKinChatFeedState.ts,
// kinChatFeed.ts, useKinChatDocks.ts.

type MsgId = "m1" | "m2";
type OutboxState = "none" | "waiting" | "sending" | "sent" | "forgotten";
type CardId = "c1" | "c2";
type CardLife = "pending" | "open" | "closed";

// Composer Queue vs Steer state (useKinComposerState.ts:180-205, kinWaiting.ts)
let agentWorking = true;
let submittedCount = 0;
let waitingQueue: Array<MsgId> = [];
let queuedSubmissionOrder: Array<MsgId> = [];
let queuedReleasedOrder: Array<MsgId> = [];

// Outbox & server delivery state (kinOutbox.ts:608-809, 954-974)
let outboxOrder: Array<MsgId> = [];
let outboxState: Record<MsgId, OutboxState> = { m1: "none", m2: "none" };
let inFlightMsg: MsgId | "none" = "none";
let nextServerSeq = 1;
let serverSeq: Record<MsgId, number> = { m1: 0, m2: 0 };
let acked: Record<MsgId, boolean> = { m1: false, m2: false };
let streamed: Record<MsgId, boolean> = { m1: false, m2: false };
let offlineDropped = false;

// Mark-read cursor state (useKinChatFeedState.ts:226-256, kinChatFeed.ts:1486-1507)
let markedSeq = 0;
let prevMarkedSeq = 0;
let attemptedSeq = 0;
let markingInFlightSeq = 0;

// Bottom dock state (useKinChatDocks.ts:32-84, 91-159)
// c1 is attached to older message m1 (seq 1), c2 to newer message m2 (seq 2): oldest-first [c1, c2].
let cardLife: Record<CardId, CardLife> = { c1: "pending", c2: "pending" };
let dockCurrent: CardId | "none" = "none";

const nextMsgId = (): MsgId => (submittedCount === 0 ? "m1" : "m2");

const latestStreamedSeq = (): number => {
  const s1 = streamed.m1 ? serverSeq.m1 : 0;
  const s2 = streamed.m2 ? serverSeq.m2 : 0;
  return s1 >= s2 ? s1 : s2;
};

/** Exact kinChatDocks oldest-first ordering (useKinChatDocks.ts:57-64). */
const openDockCards = (): Array<CardId> => {
  const out: Array<CardId> = [];
  if (cardLife.c1 === "open") out.push("c1");
  if (cardLife.c2 === "open") out.push("c2");
  return out;
};

/** Exact kinDockPosition calculation (useKinChatDocks.ts:68-84). */
const currentDockIndex = (): number => {
  const items = openDockCards();
  if (items.length === 0) return -1;
  if (dockCurrent === "none") return 0;
  const found = items.indexOf(dockCurrent);
  return found >= 0 ? found : 0;
};

/**
 * Exact splitKinOutbox visible feed projection (kinOutbox.ts:954-974):
 * - If streamed carries clientMessageId -> appears once from stream (classified as echoed).
 * - Otherwise if outboxState === "sent" -> appears once from outbox.acked.
 * - Otherwise if outboxState === "waiting" | "sending" -> appears once from outbox.pending.
 */
const visibleCountOf = (id: MsgId): number => {
  const fromStream = streamed[id] ? 1 : 0;
  const inOutbox =
    outboxState[id] === "waiting" || outboxState[id] === "sending" || outboxState[id] === "sent";
  const echoed = inOutbox && streamed[id];
  const fromOutboxAcked = inOutbox && !echoed && outboxState[id] === "sent" ? 1 : 0;
  const fromOutboxPending =
    inOutbox && !echoed && (outboxState[id] === "waiting" || outboxState[id] === "sending") ? 1 : 0;
  return fromStream + fromOutboxAcked + fromOutboxPending;
};

/**
 * User submits next message with Queue ("wait") while agent is working
 * (useKinComposerState.ts:186-204, kinWaiting.ts). Appends FIFO to waitingQueue.
 */
export const submitQueue = () => {
  if (!agentWorking || submittedCount >= 2) return;
  const id = nextMsgId();
  submittedCount += 1;
  waitingQueue = [...waitingQueue, id];
  queuedSubmissionOrder = [...queuedSubmissionOrder, id];
};

/**
 * User submits next message with Steer ("now"), bypassing the waiting queue straight into outbox
 * (useKinComposerState.ts:206-229, kinOutbox.enqueue L725-768).
 */
export const submitSteer = () => {
  if (submittedCount >= 2) return;
  const id = nextMsgId();
  submittedCount += 1;
  outboxOrder = [...outboxOrder, id];
  outboxState[id] = "waiting";
};

/** Agent finishes its active run, allowing waitingQueue to drain FIFO. */
export const agentFinishesRun = () => {
  if (!agentWorking || submittedCount === 0) return;
  agentWorking = false;
};

/**
 * FIFO drain of waitingQueue head into the outbox once the agent's run completes
 * (kinWaiting.ts: head goes first, one by one).
 */
export const releaseQueuedHeadToOutbox = () => {
  if (agentWorking || waitingQueue.length === 0) return;
  const head = waitingQueue[0]!;
  waitingQueue = waitingQueue.slice(1);
  queuedReleasedOrder = [...queuedReleasedOrder, head];
  outboxOrder = [...outboxOrder, head];
  outboxState[head] = "waiting";
};

/**
 * kinOutbox.deliverIn / deliverOne step 1 (L608-634, L697-705):
 * Claims the oldest waiting entry in outboxOrder; at most one send in flight at a time.
 */
export const startOutboxSend = () => {
  if (inFlightMsg !== "none") return;
  const head = outboxOrder.find((id) => outboxState[id] === "waiting");
  if (head === undefined) return;
  inFlightMsg = head;
  outboxState[head] = "sending";
};

/**
 * Server receives the in-flight RPC and persists the message (deduped by clientMessageId).
 * Split from sendAckArrives so stream delivery can legally arrive BEFORE the RPC ACK!
 */
export const serverPersistsInFlight = () => {
  if (inFlightMsg === "none") return;
  const id = inFlightMsg;
  if (serverSeq[id] !== 0) return;
  serverSeq[id] = nextServerSeq;
  nextServerSeq += 1;
};

/**
 * RPC ACK returns to client (kinOutbox.deliverOne L637-644).
 * If stream already arrived and forgetEchoed ran (outboxState === "forgotten"), this is a safe no-op.
 */
export const sendAckArrives = () => {
  if (inFlightMsg === "none") return;
  const id = inFlightMsg;
  if (serverSeq[id] === 0) return;
  inFlightMsg = "none";
  acked[id] = true;
  if (outboxState[id] === "sending") {
    outboxState[id] = "sent";
  }
};

/**
 * Network timeout / offline drops the RPC reply (kinOutbox.deliverOne L645-655).
 * Server may or may not have persisted it; entry returns to "waiting" for idempotent resend.
 */
export const sendOfflineDropsReply = () => {
  if (inFlightMsg === "none" || offlineDropped) return;
  const id = inFlightMsg;
  offlineDropped = true;
  inFlightMsg = "none";
  if (outboxState[id] === "sending") {
    outboxState[id] = "waiting";
  }
};

/**
 * Live chat stream delivers a persisted message to the client (and its attached card opens).
 * Can interleave BEFORE sendAckArrives or AFTER sendAckArrives!
 */
export const streamDeliversMessage = (id: MsgId) => {
  if (serverSeq[id] === 0 || streamed[id]) return;
  streamed[id] = true;
  const card: CardId = id === "m1" ? "c1" : "c2";
  if (cardLife[card] === "pending") {
    cardLife[card] = "open";
  }
};

/**
 * useKinChatFeedState echoed effect -> outbox.forgetEchoed (L149-153, kinOutbox.ts:800-809):
 * Removes any outbox entry whose clientMessageId is already carried by the live stream.
 */
export const forgetEchoedOutboxEntry = (id: MsgId) => {
  if (!streamed[id]) return;
  if (
    outboxState[id] !== "waiting" &&
    outboxState[id] !== "sending" &&
    outboxState[id] !== "sent"
  ) {
    return;
  }
  outboxState[id] = "forgotten";
};

/**
 * useKinChatFeedState markRead start (L238-248, kinSeqToMarkRead L1486-1496):
 * At most one markRead RPC in flight; only advances past max(markedSeq, attemptedSeq).
 */
export const startMarkRead = () => {
  if (markingInFlightSeq !== 0) return;
  const latest = latestStreamedSeq();
  const sent = markedSeq >= attemptedSeq ? markedSeq : attemptedSeq;
  if (latest <= sent) return;
  markingInFlightSeq = latest;
  attemptedSeq = latest;
};

/**
 * useKinChatFeedState markRead completion (L249-253):
 * Updates markedSeq monotonically via Math.max(markedSeq, seq) on success;
 * on failure, kinMarkReadRearms resets attemptedSeq to markedSeq on reconnect/refocus.
 */
export const finishMarkRead = (ok: boolean) => {
  if (markingInFlightSeq === 0) return;
  const seq = markingInFlightSeq;
  markingInFlightSeq = 0;
  if (ok) {
    prevMarkedSeq = markedSeq;
    if (seq > markedSeq) {
      markedSeq = seq;
    }
  } else {
    attemptedSeq = markedSeq;
  }
};

/** A waiting card is answered/closed concurrently (useKinChatDocks.ts:75). */
export const dockCardResolves = (card: CardId) => {
  if (cardLife[card] !== "open") return;
  cardLife[card] = "closed";
};

/** User clicks Next in the dock (useKinChatDocks.ts:104-107, 127). */
export const dockStepNext = () => {
  const items = openDockCards();
  const idx = currentDockIndex();
  if (idx < 0 || idx + 1 >= items.length) return;
  dockCurrent = items[idx + 1]!;
};

/** User clicks Previous in the dock (useKinChatDocks.ts:104-107, 126). */
export const dockStepPrev = () => {
  const items = openDockCards();
  const idx = currentDockIndex();
  if (idx <= 0) return;
  dockCurrent = items[idx - 1]!;
};

/** No message ever renders twice in the visible feed across outbox + stream + ACK races. */
export const noDuplicateMessageInVisibleFeed = () =>
  visibleCountOf("m1") <= 1 && visibleCountOf("m2") <= 1;

/** Any message that has been ACKed or streamed is always visible in the feed (never lost). */
export const ackedOrStreamedMessageNeverLost = () =>
  (!(acked.m1 || streamed.m1) || visibleCountOf("m1") === 1) &&
  (!(acked.m2 || streamed.m2) || visibleCountOf("m2") === 1);

/** Mark-read cursor is monotonic (never moves backward) and bounded by streamed seq. */
export const readCursorMonotonic = () =>
  markedSeq >= prevMarkedSeq && markedSeq >= 0 && markedSeq <= latestStreamedSeq();

/** Dock index is -1 iff empty, otherwise always within [0, count - 1] pointing to an open card. */
export const dockIndexAlwaysInBounds = () => {
  const items = openDockCards();
  const idx = currentDockIndex();
  if (items.length === 0) return idx === -1;
  return idx >= 0 && idx < items.length && cardLife[items[idx]!] === "open";
};

/** Messages submitted via Queue are always released in strict FIFO submission order. */
export const fifoQueuePreservesOrder = () => {
  for (let i = 0; i < queuedReleasedOrder.length; i += 1) {
    if (queuedReleasedOrder[i] !== queuedSubmissionOrder[i]) return false;
  }
  return true;
};
