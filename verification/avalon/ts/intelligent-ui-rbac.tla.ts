// One avalon_ui figure in a group chat read by its owner (Rhea) and a teammate (Dev), one task row
// Dev may change and one only Rhea may see, and one proposal's life from tap to Confirm.
// Sources (apps/server/src/avalon): ui/bind.ts (snapshot, subscribe), ui/actions.ts (propose,
// confirm, cancel), chat/AvalonChatRepository.ts (placeFigures), operations/ActionGateway.ts.

type Viewer = "rhea" | "dev";
type Message = "m1" | "m2";
type Payload = "a" | "b";
type Caller = "person" | "agentKey";
type Status = "none" | "held" | "done" | "cancelled";

// What the message itself carries to every reader (embeds_json, snapshots, push, widgets).
let placed = false;
let wire: "nothing" | "ref" | "rows" = "nothing";

// Dev's reading of the chat; each removal or return is a new access epoch.
let devMember = true;
let epoch = 0;
let revokedAt = -1;

// Dev's own live view: one build at a time, in order (bind.ts subscribe → coalesced).
let building = false;
let builtShared = false;
let builtSecret = false;
let builtEpoch = 0;
let builtAuthorized = false;
let showsShared = false;
let showsSecret = false;
let shownEpoch = 0;
let shownAuthorized = true;
let sawUnavailable = false;

// The shared row, and what changed it.
let recordRev = 0;
let otherEdits = 0;
let writes = 0;
let localMoves = 0;

// One proposal, sealed by the gateway (payload hash and scope) and held for its proposer.
let status: Status = "none";
let sealedBy: Viewer | "none" = "none";
let sealedMessage: Message | "none" = "none";
let sealedPayload: Payload | "none" = "none";
let sealedRev = -1;
let cancelled = false;
let executions = 0;
let humanConfirmed = false;
let executedBy: Viewer | "none" = "none";
let executedMessage: Message | "none" = "none";
let executedPayload: Payload | "none" = "none";
let executedAtRev = -1;

const reads = (viewer: Viewer) => viewer === "rhea" || devMember;
// Rhea owns the company; Dev changes the task he was given and never sees Rhea's own.
const canEdit = (viewer: Viewer) => reads(viewer);

/** AvalonChatRepository.placeFigures: a staged ui figure becomes its AvalonUiRef, title and fallback. */
export function place() {
  if (placed) return;
  placed = true;
  wire = "ref";
}

/** bind.ts snapshot: readerOf now, then AvalonSpaces.rows as Dev, only fields on his rows. */
/** @fair */
export function startBuild() {
  if (!placed || building) return;
  building = true;
  builtEpoch = epoch;
  builtShared = devMember;
  builtSecret = false;
  builtAuthorized = devMember;
}

/** The build is sent; a non-reader's build is the neutral `unavailable`. */
/** @fair */
export function deliver() {
  if (!building) return;
  building = false;
  showsShared = builtShared;
  showsSecret = builtSecret;
  shownEpoch = builtEpoch;
  shownAuthorized = builtAuthorized || !builtShared;
  if (!builtShared) sawUnavailable = true;
}

/** Removal from the chat (member.removed, refresh hub): a new epoch. */
export function revoke() {
  if (!devMember || epoch >= 1) return;
  devMember = false;
  epoch += 1;
  revokedAt = epoch;
}

/** A slider, filter or tab: client state only (actions.ts never runs for these). */
export function interact() {
  if (localMoves >= 1) return;
  localMoves += 1;
}

/** Someone else changes the row first: the revision the proposer saw goes stale. */
export function editElsewhere() {
  if (otherEdits >= 1) return;
  otherEdits += 1;
  recordRev += 1;
  writes += 1;
}

/** actions.ts propose: a reader who may change the row, at the revision they saw. Writes nothing. */
export function propose(viewer: Viewer, message: Message, payload: Payload, caller: Caller) {
  if (status !== "none" || caller !== "person" || !placed) return;
  if (!reads(viewer) || !canEdit(viewer)) return;
  status = "held";
  sealedBy = viewer;
  sealedMessage = message;
  sealedPayload = payload;
  sealedRev = recordRev;
}

/**
 * actions.ts confirm then ActionGateway.confirm: the proposer's own person tap on the same
 * figure and message, the reviewed payload's hash, a row still theirs at the sealed revision,
 * claimed once.
 */
/** @fair */
export function confirm(viewer: Viewer, message: Message, payload: Payload, caller: Caller) {
  if (caller !== "person") return;
  if (!reads(viewer)) return;
  if (viewer !== sealedBy || message !== sealedMessage) return;
  if (payload !== sealedPayload) return;
  if (!canEdit(viewer) || recordRev !== sealedRev) return;
  if (status !== "held") return;
  status = "done";
  humanConfirmed = caller === "person";
  executions += 1;
  writes += 1;
  executedBy = viewer;
  executedMessage = message;
  executedPayload = payload;
  executedAtRev = recordRev;
  recordRev += 1;
}

/** actions.ts cancel: the proposer's own held proposal ends without running. */
export function cancel(viewer: Viewer) {
  if (status !== "held" || viewer !== sealedBy || !reads(viewer)) return;
  status = "cancelled";
  cancelled = true;
}

export const PublicMessageHasNoResolvedData = () => wire !== "rows";

export const VisibleRowsSubsetOfAuthorizedRows = () => !showsSecret && shownAuthorized;

export const OldEpochCannotRestoreRevokedData = () =>
  !(sawUnavailable && showsShared && revokedAt >= 0 && shownEpoch < revokedAt);

export const LocalInteractionDoesNotWrite = () => writes === executions + otherEdits;

export const NoExecutionBeforeExplicitHumanConfirm = () => executions === 0 || humanConfirmed;

export const ConfirmedPayloadEqualsReviewedPayload = () =>
  executions === 0 || executedPayload === sealedPayload;

export const NoCrossViewerOrCrossMessageConfirmation = () =>
  executions === 0 || (executedBy === sealedBy && executedMessage === sealedMessage);

export const StaleRevisionCannotCommit = () => executions === 0 || executedAtRev === sealedRev;

export const AtMostOneExecutionPerProposal = () => executions <= 1;

export const CancelledProposalNeverExecutes = () => !cancelled || executions === 0;
