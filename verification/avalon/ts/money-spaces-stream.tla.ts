// Idempotent payment Confirm, bank statement match/apply/undo balance safety,
// and Dynamic Spaces / Work live stream tick ordering & reconnect convergence.
// Sources: receiptProposals.ts (L131-281, L762-927), receipts.ts, statementApply.ts (L239-350, L900-1107),
// statementMatch.ts, workStream.ts (L115-277), avalonWorkStream.ts (L357-402), avalonWorkRows.ts (L167-202).

type ProposalState = "open" | "made" | "declined";
type StatementState = "read" | "applied" | "undone";

// Invoice ledger state (INV-1, total = 100)
const INVOICE_TOTAL = 100;
const PROPOSAL_AMOUNT = 40;
const STATEMENT_AMOUNT = 60;

let invoicePaid = 0;
let invoiceRev = 1;
let serverRowSeq = 1;

// Receipt proposal state (receiptProposals.ts:762-927)
let proposalState: ProposalState = "open";
let proposalSnapshotRev = 1;
let proposalApplyCount = 0;

// Bank statement apply / undo state (statementApply.ts:239-350, 900-1107)
let statementState: StatementState = "read";
let statementGeneration = 0;
let statementActivePayments = 0;
let statementUndoCount = 0;
let statementReceiptIssued = false;
let balanceBeforeApply = 0;
let balanceAtUndo = 0;
let proposalConfirmedDuringApply = false;

// Out-of-order network tick buffer (2 slots so newer tick can overtake older stale tick)
let tick1Seq = 0;
let tick1Paid = 0;
let tick1Rev = 0;
let tick2Seq = 0;
let tick2Paid = 0;
let tick2Rev = 0;

// Client Work / Spaces stream state (avalonWorkStream.ts:325-403, avalonWorkRows.ts:167-202)
let clientConnected = true;
let clientEpoch = 1;
let clientNeedsSnapshot = false;
let clientRowSeq = 1;
let clientRowPaid = 0;
let clientRowRev = 1;
let clientHighWaterSeq = 1;
let disconnectCount = 0;

const emitServerTick = () => {
  serverRowSeq += 1;
  if (!clientConnected) return;
  if (tick1Seq === 0) {
    tick1Seq = serverRowSeq;
    tick1Paid = invoicePaid;
    tick1Rev = invoiceRev;
    return;
  }
  if (tick2Seq === 0) {
    tick2Seq = serverRowSeq;
    tick2Paid = invoicePaid;
    tick2Rev = invoiceRev;
    return;
  }
  // Buffer full: coalesce into slot 2 (bufferLatestLiveStream in workStream.ts:40).
  tick2Seq = serverRowSeq;
  tick2Paid = invoicePaid;
  tick2Rev = invoiceRev;
};

/**
 * Owner confirms the receipt payment proposal card (receiptProposals.answerReceiptCard L762-927):
 * Checks proposalState === 'open' AND snapshot revision matches current invoiceRev (L827),
 * records payment once, marks proposal 'made', and emits a Work stream tick.
 */
export const confirmReceiptProposal = () => {
  if (proposalState !== "open") return;
  if (invoiceRev !== proposalSnapshotRev) return;
  if (invoicePaid + PROPOSAL_AMOUNT > INVOICE_TOTAL) return;

  proposalState = "made";
  proposalApplyCount += 1;
  invoicePaid += PROPOSAL_AMOUNT;
  invoiceRev += 1;
  if (statementState === "applied") {
    proposalConfirmedDuringApply = true;
  }
  emitServerTick();
};

/**
 * Redraws a fresh receipt proposal card after invoice figures moved (snapshotOf L131-281),
 * allowing Confirm on current figures without ever re-opening a 'made' proposal.
 */
export const refreshReceiptProposalSnapshot = () => {
  if (proposalState !== "open" || proposalSnapshotRev === invoiceRev) return;
  proposalSnapshotRev = invoiceRev;
};

/** Owner declines the receipt proposal card (receiptProposals.ts:795-806). */
export const declineReceiptProposal = () => {
  if (proposalState !== "open") return;
  proposalState = "declined";
};

/**
 * Owner confirms bank statement match/apply (statementApply.applyStatement L239-350):
 * Checks statement is not already applied (`appliedAt IS NULL`, L251), applies payment
 * under generation-scoped retryKey, records pre-apply balance, and emits stream tick.
 */
export const applyBankStatement = () => {
  if (statementState === "applied" || statementGeneration > 1) return;
  if (invoicePaid + STATEMENT_AMOUNT > INVOICE_TOTAL) return;

  balanceBeforeApply = invoicePaid;
  proposalConfirmedDuringApply = false;
  statementState = "applied";
  statementActivePayments += 1;
  invoicePaid += STATEMENT_AMOUNT;
  invoiceRev += 1;
  emitServerTick();
};

/**
 * A receipt is issued for the statement's applied payment (statementApply.ts:918-926):
 * once receipted, undoStatement refuses to void that payment row until the receipt is voided.
 */
export const issueReceiptForStatementPayment = () => {
  if (statementState !== "applied" || statementReceiptIssued) return;
  statementReceiptIssued = true;
};

/**
 * Owner taps Undo on an applied bank statement (statementApply.undoStatement L900-1107):
 * If no receipt blocks the payment row, voids the statement payment, restores balance,
 * clears appliedAt, increments generation, and emits a stream tick.
 */
export const undoBankStatement = () => {
  if (statementState !== "applied" || statementUndoCount >= 1) return;
  if (statementReceiptIssued) return;

  statementState = "undone";
  statementUndoCount += 1;
  statementGeneration += 1;
  statementActivePayments -= 1;
  invoicePaid -= STATEMENT_AMOUNT;
  balanceAtUndo = invoicePaid;
  invoiceRev += 1;
  emitServerTick();
};

/**
 * Client receives buffered tick 1 (may arrive AFTER tick 2, testing stale tick rejection!).
 * Applies exact avalonApplyWorkRow guard (packages/contracts/src/avalonWorkRows.ts:170):
 * `if (held !== undefined && held.seq >= event.seq) return rows;`
 */
/** @fair */
export const deliverStreamTick1 = () => {
  if (!clientConnected || tick1Seq === 0) return;
  const seq = tick1Seq;
  const paid = tick1Paid;
  const rev = tick1Rev;
  tick1Seq = 0;
  tick1Paid = 0;
  tick1Rev = 0;
  if (clientNeedsSnapshot) return;
  if (clientRowSeq >= seq) return;
  clientRowSeq = seq;
  clientRowPaid = paid;
  clientRowRev = rev;
  if (seq > clientHighWaterSeq) clientHighWaterSeq = seq;
};

/**
 * Client receives buffered tick 2 (can overtake tick 1 to make tick 1 stale!).
 * Applies exact avalonApplyWorkRow guard (avalonWorkRows.ts:170).
 */
/** @fair */
export const deliverStreamTick2 = () => {
  if (!clientConnected || tick2Seq === 0) return;
  const seq = tick2Seq;
  const paid = tick2Paid;
  const rev = tick2Rev;
  tick2Seq = 0;
  tick2Paid = 0;
  tick2Rev = 0;
  if (clientNeedsSnapshot) return;
  if (clientRowSeq >= seq) return;
  clientRowSeq = seq;
  clientRowPaid = paid;
  clientRowRev = rev;
  if (seq > clientHighWaterSeq) clientHighWaterSeq = seq;
};

/** Client socket disconnects; any undelivered wire ticks are dropped. */
export const clientDisconnect = () => {
  if (!clientConnected || disconnectCount >= 1) return;
  disconnectCount += 1;
  clientConnected = false;
  tick1Seq = 0;
  tick1Paid = 0;
  tick1Rev = 0;
  tick2Seq = 0;
  tick2Paid = 0;
  tick2Rev = 0;
};

/**
 * Client reconnects with afterSeq = clientRowSeq (workStream.ts:250-277, avalonWorkStream.ts:292-303):
 * - If afterSeq === serverRowSeq -> synchronized immediately.
 * - If small gap (<= 1) -> server replays latest row via rowsNow at serverRowSeq.
 * - If larger gap -> server sends snapshot-required, client bumps epoch and marks snapshot needed.
 */
/** @fair */
export const clientReconnect = () => {
  if (clientConnected) return;
  clientConnected = true;
  if (clientRowSeq === serverRowSeq) {
    return;
  }
  if (serverRowSeq - clientRowSeq === 1) {
    // Replay path (workStream.ts:272-276)
    clientRowSeq = serverRowSeq;
    clientRowPaid = invoicePaid;
    clientRowRev = invoiceRev;
    if (serverRowSeq > clientHighWaterSeq) clientHighWaterSeq = serverRowSeq;
    return;
  }
  // Gap too wide: snapshot-required bumps epoch (avalonWorkStream.ts:367-379)
  clientEpoch += 1;
  clientNeedsSnapshot = true;
};

/**
 * Client performs fresh snapshot read after snapshot-required (avalonWorkStream.ts:367-379).
 * Reconciles client row directly with authoritative server state.
 */
/** @fair */
export const clientApplySnapshot = () => {
  if (!clientConnected || !clientNeedsSnapshot) return;
  clientNeedsSnapshot = false;
  clientRowSeq = serverRowSeq;
  clientRowPaid = invoicePaid;
  clientRowRev = invoiceRev;
  if (serverRowSeq > clientHighWaterSeq) clientHighWaterSeq = serverRowSeq;
  // Discard any pre-snapshot buffered ticks older than the fresh snapshot.
  if (tick1Seq <= serverRowSeq) {
    tick1Seq = 0;
    tick1Paid = 0;
    tick1Rev = 0;
  }
  if (tick2Seq <= serverRowSeq) {
    tick2Seq = 0;
    tick2Paid = 0;
    tick2Rev = 0;
  }
};

/** Neither a receipt proposal nor a bank statement payment can ever be applied twice. */
export const paymentNeverAppliedTwice = () =>
  proposalApplyCount <= 1 &&
  statementActivePayments >= 0 &&
  statementActivePayments <= 1 &&
  invoicePaid ===
    proposalApplyCount * PROPOSAL_AMOUNT + statementActivePayments * STATEMENT_AMOUNT &&
  invoicePaid >= 0 &&
  invoicePaid <= INVOICE_TOTAL;

/** Undoing a bank statement restores the exact balance (accounting for any independent payment while applied). */
export const undoRestoresExactBalance = () =>
  statementState !== "undone" ||
  (statementActivePayments === 0 &&
    balanceAtUndo === balanceBeforeApply + (proposalConfirmedDuringApply ? PROPOSAL_AMOUNT : 0));

/** A stale stream tick never overwrites a newer row on the client (avalonApplyWorkRow seq guard). */
export const staleStreamTickNeverOverwritesNewerRow = () =>
  clientRowSeq >= clientHighWaterSeq && clientRowSeq <= serverRowSeq;

/** Once connected with no pending ticks or snapshot needed, client state matches server exactly. */
export const streamReconnectConvergesToServerState = () =>
  !clientConnected ||
  clientNeedsSnapshot ||
  tick1Seq !== 0 ||
  tick2Seq !== 0 ||
  (clientRowSeq === serverRowSeq && clientRowPaid === invoicePaid && clientRowRev === invoiceRev);

/** Under fair delivery and reconnect, the client always eventually converges to server state. */
/** @eventually */
export const eventuallyConvergesToServerState = () =>
  clientConnected &&
  !clientNeedsSnapshot &&
  clientRowSeq === serverRowSeq &&
  clientRowPaid === invoicePaid &&
  clientRowRev === invoiceRev;
