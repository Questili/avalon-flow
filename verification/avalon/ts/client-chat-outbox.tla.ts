// Client chat outbox, Queue/Steer, stream-vs-ACK echo cleanup, mark-read monotonicity,
// and inline card identity, remote settlement, dismissal, and viewer switching.
// Sources: useAvalonComposerState.ts, avalonWaiting.ts, avalonOutbox.ts, useAvalonChatFeedState.ts,
// avalonChatFeed.ts, avalonChoicePresentation.ts, apps/web/src/avalon/AvalonCards.tsx.

type MsgId = "m1" | "m2";
type OutboxState = "none" | "waiting" | "sending" | "sent" | "forgotten";
type CardId = "c1" | "c2";
type CardPhase = "pending" | "open" | "dismissed" | "settled";
type ViewerId = "v1" | "v2";

// Composer Queue vs Steer state (useAvalonComposerState.ts, avalonWaiting.ts)
let agentWorking = true;
let submittedCount = 0;
let waitingQueue: Array<MsgId> = [];
let queuedSubmissionOrder: Array<MsgId> = [];
let queuedReleasedOrder: Array<MsgId> = [];

// Outbox & server delivery state (avalonOutbox.ts)
let outboxOrder: Array<MsgId> = [];
let outboxState: Record<MsgId, OutboxState> = { m1: "none", m2: "none" };
let inFlightMsg: MsgId | "none" = "none";
let nextServerSeq = 1;
let serverSeq: Record<MsgId, number> = { m1: 0, m2: 0 };
let acked: Record<MsgId, boolean> = { m1: false, m2: false };
let streamed: Record<MsgId, boolean> = { m1: false, m2: false };
let offlineDropped = false;

// Mark-read cursor state (useAvalonChatFeedState.ts, avalonChatFeed.ts)
let markedSeq = 0;
let prevMarkedSeq = 0;
let attemptedSeq = 0;
let markingInFlightSeq = 0;

// Inline card state (avalonChoicePresentation.ts, AvalonCards.tsx):
// Each card is rendered inline on its message (c1 on m1, c2 on m2), with a revision-scoped
// local tap/status state keyed to (viewer, cardId, revision).
let activeViewer: ViewerId = "v1";
let viewerSwitched = false;
let cardPhase: Record<CardId, CardPhase> = { c1: "pending", c2: "pending" };
let cardRev: Record<CardId, number> = { c1: 0, c2: 0 };
// Viewer-scoped local UI status (e.g. holding tap / inline editor notice), cleared when
// revision advances (`visibleAvalonCardStatus`) or viewer switches (`avalonSendEditHeldKey`).
let localStatusCard: CardId | "none" = "none";
let localStatusRev = 0;
let localStatusViewer: ViewerId | "none" = "none";

const nextMsgId = (): MsgId => (submittedCount === 0 ? "m1" : "m2");

const latestStreamedSeq = (): number => {
  const s1 = streamed.m1 ? serverSeq.m1 : 0;
  const s2 = streamed.m2 ? serverSeq.m2 : 0;
  return s1 >= s2 ? s1 : s2;
};

const clearLocalStatus = () => {
  localStatusCard = "none";
  localStatusRev = 0;
  localStatusViewer = "none";
};

/** Exact `visibleAvalonCardStatus` check: status only shows when viewer and revision still match. */
const hasVisibleLocalStatus = (): boolean =>
  localStatusCard !== "none" &&
  localStatusViewer === activeViewer &&
  localStatusRev === cardRev[localStatusCard];

/**
 * Exact splitAvalonOutbox visible feed projection (avalonOutbox.ts):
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

/** User submits next message with Queue ("wait") while agent is working. Appends FIFO to waitingQueue. */
export const submitQueue = () => {
  if (!agentWorking || submittedCount >= 2) return;
  const id = nextMsgId();
  submittedCount += 1;
  waitingQueue = [...waitingQueue, id];
  queuedSubmissionOrder = [...queuedSubmissionOrder, id];
};

/** User submits next message with Steer ("now"), bypassing waitingQueue straight into outbox. */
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

/** FIFO drain of waitingQueue head into the outbox once the agent's run completes. */
export const releaseQueuedHeadToOutbox = () => {
  if (agentWorking || waitingQueue.length === 0) return;
  const head = waitingQueue[0]!;
  waitingQueue = waitingQueue.slice(1);
  queuedReleasedOrder = [...queuedReleasedOrder, head];
  outboxOrder = [...outboxOrder, head];
  outboxState[head] = "waiting";
};

/** avalonOutbox.deliverIn / deliverOne step 1: claims the oldest waiting entry; at most one in flight. */
export const startOutboxSend = () => {
  if (inFlightMsg !== "none") return;
  const head = outboxOrder.find((id) => outboxState[id] === "waiting");
  if (head === undefined) return;
  inFlightMsg = head;
  outboxState[head] = "sending";
};

/**
 * Server receives the in-flight RPC and persists the message (deduped by clientMessageId).
 * Split from sendAckArrives so stream delivery can legally arrive BEFORE the RPC ACK.
 */
export const serverPersistsInFlight = () => {
  if (inFlightMsg === "none") return;
  const id = inFlightMsg;
  if (serverSeq[id] !== 0) return;
  serverSeq[id] = nextServerSeq;
  nextServerSeq += 1;
};

/** RPC ACK returns to client; if stream already arrived and forgetEchoed ran, safe no-op. */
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

/** Network timeout / offline drops the RPC reply; entry returns to "waiting" for idempotent resend. */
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
 * Live chat stream delivers a persisted message to the client, revealing its inline card at rev 1.
 * Can interleave BEFORE sendAckArrives or AFTER sendAckArrives.
 */
export const streamDeliversMessage = (id: MsgId) => {
  if (serverSeq[id] === 0 || streamed[id]) return;
  streamed[id] = true;
  const card: CardId = id === "m1" ? "c1" : "c2";
  if (cardPhase[card] === "pending") {
    cardPhase[card] = "open";
    cardRev[card] = 1;
  }
};

/** Echo cleanup removes any outbox entry whose clientMessageId is already carried by the live stream. */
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

/** At most one markRead RPC in flight; only advances past max(markedSeq, attemptedSeq). */
export const startMarkRead = () => {
  if (markingInFlightSeq !== 0) return;
  const latest = latestStreamedSeq();
  const sent = markedSeq >= attemptedSeq ? markedSeq : attemptedSeq;
  if (latest <= sent) return;
  markingInFlightSeq = latest;
  attemptedSeq = latest;
};

/** Updates markedSeq monotonically on success; rearms attemptedSeq on failure. */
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

/** Active viewer dismisses an open inline card (`avalonChoiceDismissInput`); posts nothing to chat. */
export const inlineCardDismiss = (card: CardId) => {
  if (cardPhase[card] !== "open" || cardRev[card] >= 3) return;
  cardPhase[card] = "dismissed";
  cardRev[card] += 1;
  localStatusCard = card;
  localStatusRev = cardRev[card];
  localStatusViewer = activeViewer;
};

/** Active viewer undoes dismissal while card is still dismissed (`AVALON_CHOICE_UNDISMISS_ACTION`). */
export const inlineCardUndismiss = (card: CardId) => {
  if (cardPhase[card] !== "dismissed" || cardRev[card] >= 3) return;
  cardPhase[card] = "open";
  cardRev[card] += 1;
  localStatusCard = card;
  localStatusRev = cardRev[card];
  localStatusViewer = activeViewer;
};

/**
 * Another device settles an inline card (`open` or `dismissed` -> `settled`), advancing revision
 * so any prior viewer-local status is superseded by `visibleAvalonCardStatus`.
 */
export const inlineCardSettledRemotely = (card: CardId) => {
  if (cardPhase[card] !== "open" && cardPhase[card] !== "dismissed") return;
  cardPhase[card] = "settled";
  cardRev[card] += 1;
  if (localStatusCard === card) {
    clearLocalStatus();
  }
};

/**
 * Switching the signed-in viewer re-keys per-viewer inline state (`avalonSendEditHeldKey` includes
 * `viewerPersonId`), clearing any previous viewer's local status.
 */
export const switchViewer = () => {
  if (viewerSwitched) return;
  viewerSwitched = true;
  activeViewer = activeViewer === "v1" ? "v2" : "v1";
  clearLocalStatus();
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

/**
 * Inline card identity & settlement invariant:
 * - A card leaves "pending" iff its owning message streamed and has revision >= 1.
 * - Any visible local status always matches the active viewer and the card's live revision.
 * - A settled card never retains an active local holding status from an older revision.
 */
export const inlineCardIdentityAndSettlementConsistent = () =>
  (cardPhase.c1 === "pending"
    ? !streamed.m1 && cardRev.c1 === 0
    : streamed.m1 && cardRev.c1 >= 1) &&
  (cardPhase.c2 === "pending"
    ? !streamed.m2 && cardRev.c2 === 0
    : streamed.m2 && cardRev.c2 >= 1) &&
  (localStatusCard === "none" ||
    (hasVisibleLocalStatus() && cardPhase[localStatusCard] !== "settled"));

/** Messages submitted via Queue are always released in strict FIFO submission order. */
export const fifoQueuePreservesOrder = () => {
  for (let i = 0; i < queuedReleasedOrder.length; i += 1) {
    if (queuedReleasedOrder[i] !== queuedSubmissionOrder[i]) return false;
  }
  return true;
};
