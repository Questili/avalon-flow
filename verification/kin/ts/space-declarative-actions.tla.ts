// One ActionGateway proposal. Confirm claims the held row before the operation
// runs; cancel and duplicate taps compete for the same claim. The side effect
// (approval or PO) need not change the source record, so revision alone can't dedupe.
// Approve Offer requires owner_level; Issue PO requires the books handover.
type Action = "approveOffer" | "issuePO";
type Status = "idle" | "held" | "claimed" | "cancelled" | "refused" | "done";
let action: Action = "approveOffer";
let status: Status = "idle";
let ownerLevel = true;
let books = true;
let offerPending = true;
let budgetAvailable = true;
let revision = 0;
let reviewed = -1;
let cancelled = false;
let executions = 0;
let ownerAtConfirm = false;
let booksAtConfirm = false;
let ownerAtCommit = false;
let booksAtCommit = false;
let pendingAtCommit = false;
let budgetAtCommit = false;
let revisionAtCommit = -1;

const gate = (kind: Action) => (kind === "approveOffer" ? ownerLevel : books);
const ready = (kind: Action) => (kind === "approveOffer" ? offerPending : budgetAvailable);

export function hold(kind: Action) {
  if (status !== "idle" || !gate(kind) || !ready(kind)) return;
  action = kind;
  reviewed = revision;
  status = "held";
}

export function changeRole() {
  ownerLevel = !ownerLevel;
}
export function handOverBooks() {
  books = !books;
}
export function editRecord(pending: boolean) {
  if (revision >= 2) return;
  revision += 1;
  offerPending = pending;
}
// The PO's budget lives on another row: it can change without invalidating reviewed.
export function changeBudget() {
  budgetAvailable = !budgetAvailable;
}

export function cancel() {
  if (status !== "held") return;
  cancelled = true;
  status = "cancelled";
}

export function confirm() {
  if (status !== "held" || !gate(action)) return;
  ownerAtConfirm = ownerLevel;
  booksAtConfirm = books;
  status = "claimed";
}

export function commit() {
  if (status !== "claimed") return;
  if (!gate(action) || !ready(action) || revision !== reviewed) {
    status = "refused";
    return;
  }
  ownerAtCommit = ownerLevel;
  booksAtCommit = books;
  pendingAtCommit = offerPending;
  budgetAtCommit = budgetAvailable;
  revisionAtCommit = revision;
  executions += 1;
  status = "done";
}

export const ActionRequiresDeclaredGateAtConfirm = () =>
  status === "idle" ||
  status === "held" ||
  status === "cancelled" ||
  (action === "approveOffer"
    ? ownerAtConfirm && (executions === 0 || ownerAtCommit)
    : booksAtConfirm && (executions === 0 || booksAtCommit));

export const ActionPreconditionHoldsAtCommit = () =>
  executions === 0 || (action === "approveOffer" ? pendingAtCommit : budgetAtCommit);

export const StaleRevisionRejected = () => executions === 0 || revisionAtCommit === reviewed;
export const CancelledProposalNeverExecutes = () => !cancelled || executions === 0;
export const AtMostOneExecutionPerActionProposal = () => executions <= 1;
