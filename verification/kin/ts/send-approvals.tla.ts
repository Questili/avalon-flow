// Send card lifecycle, Wave 3.3 inline edits ("Confirm edits"), ActionGateway claim/seal,
// mid-send crash/resume, and Decline lesson refresh-and-append.
// Sources: ConnectionsService.ts, Sending.ts, ActionGateway.ts, Operations.ts,
// cardAnswers.ts, useKinChatDocks.ts, KinCards.tsx.

type Viewer = "owner" | "co_owner" | "member" | "removed";
type Content = "draft" | "edited_a" | "edited_b";
type AskState = "open" | "sending" | "sent" | "failed" | "declined" | "stale";
type GatewayState = "held" | "claimed" | "ok" | "refused" | "error";
type WorkerPhase = "idle" | "claimed" | "calling_provider" | "provider_accepted" | "done";
type LessonPhase = "idle" | "asking" | "refreshed" | "saved";

// Server ask & card state (kin_connection_asks + kin_widgets)
let askState: AskState = "open";
let cardRevision = 1;
let cardContent: Content = "draft";
let sealedContent: Content = "draft";
let confirmedContent: Content | "none" = "none";
let confirmedBy: Viewer | "none" = "none";

// ActionGateway seal & claim state (ActionGateway.ts:36-44, 227-233)
let gatewayState: GatewayState = "held";
let sealedCredGen = 1;
let currentCredGen = 1;

// ConnectionsService.sendAsk async dispatch state across DB/HTTP await boundaries
let dispatched = false;
let workerPhase: WorkerPhase = "idle";
let providerSendCount = 0;
let providerSentContent: Content | "none" = "none";
let crashCount = 0;

// Client dock inline-editing state (useKinChatDocks.ts:95-144)
let clientSeenRev = 1;
let clientDraft: Content = "draft";

// Decline optional instruction lesson state (KinCards.tsx:996-1030)
// Server begins with an existing instruction; client cache begins stale (false).
let serverHasExistingInstruction = true;
let serverHasDeclineLesson = false;
let clientCachedExistingInstruction = false;
let lessonPhase: LessonPhase = "idle";

const isAuthorized = (viewer: Viewer): boolean => viewer === "owner" || viewer === "co_owner";

/** Client edits draft in place; Confirm button switches to "Confirm edits" (useKinChatDocks.ts:102,132). */
export const clientEditInline = (next: "edited_a" | "edited_b") => {
  if (askState !== "open" || clientDraft === next) return;
  clientDraft = next;
};

/** Client resets inline edits back to card's current words (useKinChatDocks.ts:135). */
export const clientResetInline = () => {
  if (askState !== "open" || clientDraft === cardContent) return;
  clientDraft = cardContent;
};

/**
 * Another authorized viewer saves an inline edit on the card (ConnectionsService.saveEdited),
 * bumping cardRevision and updating the card's shown words without sending yet.
 */
export const saveCardEdit = (viewer: Viewer, next: "edited_a" | "edited_b") => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || cardRevision >= 2 || cardContent === next) return;
  cardRevision += 1;
  cardContent = next;
  sealedContent = next;
};

/** Client receives card update from stream and syncs its seen revision. */
export const clientSyncCardRevision = () => {
  if (clientSeenRev === cardRevision) return;
  clientSeenRev = cardRevision;
  if (askState === "open") clientDraft = cardContent;
};

/**
 * Plain Confirm tap without unsaved local edits (ConnectionsService.answerAsk L7271-7403,
 * ActionGateway.confirm L297-368): confirms the card's currently shown/sealed words.
 */
/** @fair */
export const confirmUnedited = (viewer: Viewer) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  if (clientDraft !== cardContent || clientSeenRev !== cardRevision) return;

  askState = "sending";
  gatewayState = "claimed";
  confirmedBy = viewer;
  confirmedContent = sealedContent;
};

/**
 * Wave 3.3 "Confirm edits" tap (ConnectionsService.sendEdited L7467-7644):
 * Requires authorized viewer, open ask, and matching card revision (L7528-7529);
 * atomically seals the edited words, bumps revision, and transitions open -> sending.
 */
/** @fair */
export const confirmEdited = (viewer: Viewer) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  if (clientDraft === cardContent) return;
  if (clientSeenRev !== cardRevision) return;

  cardRevision += 1;
  clientSeenRev = cardRevision;
  cardContent = clientDraft;
  sealedContent = clientDraft;
  askState = "sending";
  gatewayState = "claimed";
  confirmedBy = viewer;
  confirmedContent = clientDraft;
};

/**
 * Attachment or entry changed before confirm, or stale check fires in answerAsk (L7338-7368):
 * transitions open -> stale without dispatching.
 */
export const markStaleBeforeConfirm = (viewer: Viewer) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  askState = "stale";
  gatewayState = "refused";
};

/** OAuth sign-in rotates credential generation (ActionGateway.ts:336-342, ConnectionsService.ts:8438-8452). */
export const rotateCredential = () => {
  if (currentCredGen >= 2) return;
  currentCredGen = 2;
};

/**
 * ConnectionsService.sendAsk step 1 (L8306-8410): transactional claim.
 * Checks state==='sending' AND dispatched_at IS NULL, re-verifies auth and credentialGen,
 * then sets dispatched_at before releasing the SQLite transaction.
 */
/** @fair */
export const sendAskClaim = () => {
  if (askState !== "sending" || dispatched || workerPhase !== "idle") return;
  if (confirmedBy === "none" || !isAuthorized(confirmedBy)) {
    askState = "failed";
    gatewayState = "refused";
    workerPhase = "done";
    return;
  }
  if (confirmedContent === "none" || confirmedContent !== sealedContent) {
    askState = "failed";
    gatewayState = "refused";
    workerPhase = "done";
    return;
  }
  if (currentCredGen !== sealedCredGen) {
    askState = "failed";
    gatewayState = "error";
    workerPhase = "done";
    return;
  }
  dispatched = true;
  workerPhase = "claimed";
};

/**
 * ConnectionsService.sendAsk step 2 (L8432-8460): network egress begins outside tx.
 * Re-verifies credential generation (`readAsShown`) right before sending to the provider.
 */
/** @fair */
export const sendAskStartProviderCall = () => {
  if (workerPhase !== "claimed" || askState !== "sending" || !dispatched) return;
  if (currentCredGen !== sealedCredGen) {
    askState = "failed";
    gatewayState = "error";
    workerPhase = "done";
    return;
  }
  workerPhase = "calling_provider";
};

/**
 * ConnectionsService.sendAsk step 3a: external mail provider accepts the email (network boundary).
 * Note: DB commit (`finish()`) has NOT happened yet — crash can interleave right here!
 */
/** @fair */
export const providerAcceptsMail = () => {
  if (workerPhase !== "calling_provider" || confirmedContent === "none") return;
  providerSendCount += 1;
  providerSentContent = confirmedContent;
  workerPhase = "provider_accepted";
};

/**
 * ConnectionsService.sendAsk step 4 (L8187-8293): finish() commits 'sent' in SQLite.
 */
/** @fair */
export const sendAskCommitSent = () => {
  if (workerPhase !== "provider_accepted" || askState !== "sending") return;
  askState = "sent";
  gatewayState = "ok";
  workerPhase = "done";
};

/**
 * ConnectionsService.sendAsk step 3b (L8187-8293): provider rejects request before delivering.
 */
export const providerRejectsMail = () => {
  if (workerPhase !== "calling_provider" || askState !== "sending") return;
  askState = "failed";
  gatewayState = "error";
  workerPhase = "done";
};

/**
 * Concurrent or retried sendAsk / ActionGateway.confirm call (ConnectionsService.ts:8310-8330,
 * ActionGateway.ts:320,365): once claimed/dispatched/terminal, never dispatches a second send.
 */
export const duplicateConfirmOrRetrySendAsk = () => {
  if (askState === "open") return;
  // Already claimed, sending, sent, failed, declined, or stale: idempotent no-op.
};

/**
 * Server crashes mid-send at ANY async point while askState==='sending' (before claim,
 * after claim before HTTP, during HTTP, or after provider accepted before DB commit),
 * and on restart resumeInterruptedSends -> interruptedSends (L8971-9034) marks sending -> failed
 * with unknown-delivery warning if dispatched_at IS NOT NULL, and NEVER resends automatically.
 */
export const crashAndResumeMidSend = () => {
  if (askState !== "sending" || crashCount >= 1) return;
  crashCount = 1;
  // If crash happened mid-HTTP call, provider may have delivered or dropped the request.
  workerPhase = "done";
  askState = "failed";
  gatewayState = "error";
};

/**
 * Authorized viewer declines the card (ConnectionsService.answerAsk L7307-7321,
 * ActionGateway.cancel L387-428, KinCards.tsx:1079-1111).
 */
/** @fair */
export const declineCard = (viewer: Viewer, provideLesson: boolean) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  askState = "declined";
  gatewayState = "refused";
  clientDraft = cardContent;
  lessonPhase = provideLesson ? "asking" : "idle";
};

/**
 * KinCards.tsx saveLesson step 1 (L1012-1017):
 * Calls appAtomRegistry.refresh(instructions) and awaits latest server body before appending.
 */
/** @fair */
export const refreshInstructionsForLesson = () => {
  if (askState !== "declined" || lessonPhase !== "asking") return;
  clientCachedExistingInstruction = serverHasExistingInstruction;
  lessonPhase = "refreshed";
};

/**
 * KinCards.tsx saveLesson step 2 (L1019-1026):
 * Appends the new decline lesson onto the refreshed prior instructions and persists.
 */
/** @fair */
export const saveDeclineLesson = () => {
  if (askState !== "declined" || lessonPhase !== "refreshed") return;
  serverHasExistingInstruction = clientCachedExistingInstruction;
  serverHasDeclineLesson = true;
  lessonPhase = "saved";
};

/** An email is sent at most once across retries, duplicate confirms, and mid-send crashes. */
export const neverDoubleSendOnRetryOrCrash = () => providerSendCount <= 1;

/** When confirmed with inline edits, the provider receives the edited content, never the stale draft. */
export const editedMailSendsEditedContentNotStaleDraft = () =>
  providerSentContent === "none" ||
  confirmedContent === "draft" ||
  providerSentContent === confirmedContent;

/** A declined card never dispatches or delivers mail. */
export const declinedCardNeverExecutes = () =>
  askState !== "declined" || (!dispatched && providerSendCount === 0);

/** Decline lesson refreshes and appends; pre-existing instructions are never clobbered. */
export const declineLessonPreservesExistingInstructions = () =>
  serverHasExistingInstruction && (lessonPhase !== "saved" || serverHasDeclineLesson);

/** Only owner or co_owner may ever confirm a send card. */
export const onlyAuthorizedViewerCanConfirm = () =>
  confirmedBy === "none" || confirmedBy === "owner" || confirmedBy === "co_owner";

/** Any delivered mail matches the sealed & confirmed content from an authorized viewer. */
export const deliveredMailMatchesSealedConfirm = () =>
  providerSendCount === 0 ||
  (confirmedBy !== "none" &&
    isAuthorized(confirmedBy) &&
    confirmedContent === sealedContent &&
    providerSentContent === confirmedContent);

/** @eventually */
export const eventuallyTerminates = () =>
  askState === "sent" || askState === "failed" || askState === "declined" || askState === "stale";
