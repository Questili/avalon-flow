// Declarative Space actions + Wave 9 effects: competing proposals at same `rev`, sequential
// numbering, spawn + link + `keepSensitive`, step-wise rollback, and settled replay idempotency.
// Sources: apps/server/src/avalon/spaces/actions.ts, apps/server/src/avalon/spaces/actionEffects.ts,
// apps/server/src/avalon/operations/ActionGateway.ts.

type Action = "approveOffer" | "issuePO";
type Proposal = "p1" | "p2";
type Status = "idle" | "held" | "claimed" | "cancelled" | "refused" | "done";
type ExecStep = "none" | "numbered" | "patched" | "spawned" | "linked";
type ReplayOutcome = "none" | "idempotent_ok" | "false_conflict";

// Explore both non-sensitive and sensitive source records.
// oxlint-disable-next-line no-unassigned-vars -- TLA-ts explores all values of unassigned `let`.
let sourceSensitive!: boolean;

// Two competing proposals against the same source record:
// p1 proposes Approve Offer (requires owner_level + offerPending);
// p2 proposes Issue PO (requires books + budgetAvailable).
const ACTION_OF: Record<Proposal, Action> = { p1: "approveOffer", p2: "issuePO" };
let propStatus: Record<Proposal, Status> = { p1: "idle", p2: "idle" };
let propReviewed: Record<Proposal, number> = { p1: -1, p2: -1 };
let propCancelled: Record<Proposal, boolean> = { p1: false, p2: false };
let propExecutions: Record<Proposal, number> = { p1: 0, p2: 0 };

// Live authorization, precondition, and source record state.
let ownerLevel = true;
let books = true;
let offerPending = true;
let budgetAvailable = true;
let targetWider = false;
let revision = 0;

// In-flight transaction stage for `executeEffects` (allows failure/rollback at every step).
let activeExec: Proposal | "none" = "none";
let execStep: ExecStep = "none";
let txSpawnSensitive = false;

// Durable committed effect state.
let issuedNumbers = 0;
let spawnedCount = 0;
let spawnedSensitive = false;
let spawnedLinked = false;
let totalExecutions = 0;

// Audit witnesses recorded at confirm & commit.
let gateHeldAtConfirm: Record<Proposal, boolean> = { p1: false, p2: false };
let gateHeldAtCommit = false;
let preconditionHeldAtCommit = false;
let winnerProposal: Proposal | "none" = "none";
let revisionAtCommit = -1;
let lastReplayOutcome: ReplayOutcome = "none";
let rollbacks = 0;

const gate = (kind: Action): boolean => (kind === "approveOffer" ? ownerLevel : books);
const ready = (kind: Action): boolean => (kind === "approveOffer" ? offerPending : budgetAvailable);

/** `AvalonSpaces.proposeAction`: holds proposal `p` against current `revision` if gate & precondition hold. */
export function hold(p: Proposal) {
  const kind = ACTION_OF[p];
  if (propStatus[p] !== "idle" || !gate(kind) || !ready(kind) || targetWider) return;
  propReviewed[p] = revision;
  propStatus[p] = "held";
}

export function revokeRole() {
  if (activeExec !== "none" || !ownerLevel) return;
  ownerLevel = false;
}

export function revokeBooks() {
  if (activeExec !== "none" || !books) return;
  books = false;
}

export function editRecord(pending: boolean) {
  if (activeExec !== "none" || revision >= 1) return;
  revision += 1;
  offerPending = pending;
}

/** The PO's budget lives on another row: it can become unavailable without bumping source `revision`. */
export function exhaustBudget() {
  if (activeExec !== "none" || !budgetAvailable) return;
  budgetAvailable = false;
}

/** `AvalonSpaces.cancelAction`: cancels a held proposal before confirm claims it. */
export function cancel(p: Proposal) {
  if (propStatus[p] !== "held") return;
  propCancelled[p] = true;
  propStatus[p] = "cancelled";
}

/**
 * `AvalonSpaces.confirmAction` (`ActionGateway.confirm`):
 * - On `"done"` (settled replay): ActionGateway returns the settled outcome idempotently
 *   without re-running effects or raising a false stale-revision conflict.
 * - On `"held"`: claims the proposal after re-checking its declared gate.
 */
export function confirm(p: Proposal) {
  if (propStatus[p] === "done") {
    lastReplayOutcome = "idempotent_ok";
    return;
  }
  if (propStatus[p] !== "held" || !gate(ACTION_OF[p])) return;
  gateHeldAtConfirm[p] = gate(ACTION_OF[p]);
  propStatus[p] = "claimed";
}

/**
 * Begins transactional execution of a claimed proposal (`AvalonSpaces.executeAction` + `executeEffects`):
 * Step 1: re-checks gate, precondition, exact `revision === reviewed`, `!alreadyIssued`, and `!targetWider`,
 * then stages sequential number issuance (`issueRunning` / `issueEntry`).
 */
export function startEffects(p: Proposal) {
  if (activeExec !== "none" || propStatus[p] !== "claimed") return;
  const kind = ACTION_OF[p];
  if (
    !gate(kind) ||
    !ready(kind) ||
    revision !== propReviewed[p] ||
    issuedNumbers > 0 ||
    targetWider
  ) {
    propStatus[p] = "refused";
    return;
  }
  activeExec = p;
  execStep = "numbered";
}

/**
 * Advances the active transaction through Wave 9 effect steps:
 *   numbered -> patched -> spawned (with `keepSensitive`) -> linked -> atomic commit.
 */
export function advanceEffects() {
  if (activeExec === "none") return;
  const p = activeExec;
  if (execStep === "numbered") {
    execStep = "patched";
    return;
  }
  if (execStep === "patched") {
    execStep = "spawned";
    // actionEffects.ts:196-199: spawned follow-up inherits sensitivity whenever source is sensitive.
    txSpawnSensitive = sourceSensitive;
    return;
  }
  if (execStep === "spawned") {
    execStep = "linked";
    return;
  }
  if (execStep === "linked") {
    // Atomic SQLite transaction commit: all effects land together and consume source revision.
    const kind = ACTION_OF[p];
    gateHeldAtCommit = gate(kind);
    preconditionHeldAtCommit = ready(kind);
    winnerProposal = p;
    revisionAtCommit = revision;

    issuedNumbers += 1;
    spawnedCount += 1;
    spawnedSensitive = txSpawnSensitive;
    spawnedLinked = true;
    // actionEffects.ts:213-223: always consume source revision so competing proposals conflict.
    revision += 1;
    propExecutions[p] += 1;
    totalExecutions += 1;
    propStatus[p] = "done";

    activeExec = "none";
    execStep = "none";
    txSpawnSensitive = false;
  }
}

/**
 * Failure at ANY intermediate effect step (`numbered`, `patched`, `spawned`, `linked`):
 * SQLite transaction rolls back completely, leaving zero partial durable side effects.
 */
export function failAndRollbackEffects() {
  if (activeExec === "none" || rollbacks >= 1) return;
  rollbacks += 1;
  const p = activeExec;
  activeExec = "none";
  execStep = "none";
  txSpawnSensitive = false;
  propStatus[p] = "refused";
}

/** Declared authorization gate held at confirm and at commit. */
export const ActionRequiresDeclaredGateAtConfirm = () => {
  const ok = (p: Proposal) =>
    propStatus[p] === "idle" ||
    propStatus[p] === "held" ||
    propStatus[p] === "cancelled" ||
    (gateHeldAtConfirm[p] && (winnerProposal !== p || gateHeldAtCommit));
  return ok("p1") && ok("p2");
};

/** Business precondition held at commit. */
export const ActionPreconditionHoldsAtCommit = () =>
  winnerProposal === "none" || preconditionHeldAtCommit;

/** A proposal whose source revision moved before commit is never committed. */
export const StaleRevisionRejected = () =>
  winnerProposal === "none" || revisionAtCommit === propReviewed[winnerProposal];

export const CancelledProposalNeverExecutes = () =>
  (!propCancelled.p1 || propExecutions.p1 === 0) && (!propCancelled.p2 || propExecutions.p2 === 0);

/** At most one execution per proposal AND at most one winner across competing proposals at the same rev. */
export const AtMostOneExecutionPerActionProposal = () =>
  propExecutions.p1 <= 1 && propExecutions.p2 <= 1 && totalExecutions <= 1;

/** Sequential number issuance happens at most once per record. */
export const SequentialNumberIssuedAtMostOnce = () => issuedNumbers <= 1;

/** Wave 9 `keepSensitive`: a sensitive source record always spawns a sensitive follow-up. */
export const SensitiveSourceInheritedBySpawn = () =>
  spawnedCount === 0 || !sourceSensitive || spawnedSensitive;

/** Atomic all-or-nothing effects: rollback at any step leaves zero partial number/spawn/link. */
export const EffectsAreAtomicAcrossRollback = () =>
  (totalExecutions === 0 && issuedNumbers === 0 && spawnedCount === 0 && !spawnedLinked) ||
  (totalExecutions === 1 && issuedNumbers === 1 && spawnedCount === 1 && spawnedLinked);

/** Settled replay never triggers a false conflict or double-spawns/double-issues. */
export const SettledReplayIsIdempotent = () =>
  lastReplayOutcome !== "false_conflict" && spawnedCount <= 1 && issuedNumbers <= 1;
