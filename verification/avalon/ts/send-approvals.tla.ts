// Send card lifecycle, inline edits ("Confirm edits"), viewer-scoped draft identity, dismissal,
// ActionGateway claim/seal, mid-send crash/resume, and Decline lesson append.
// Sources: ConnectionsService.ts, Sending.ts, ActionGateway.ts, Operations.ts, cardAnswers.ts,
// avalonChoicePresentation.ts, apps/web/src/avalon/AvalonCards.tsx, AvalonChoiceCard.tsx.

type Viewer = "owner" | "co_owner" | "member" | "removed";
type Content = "draft" | "edited_a" | "edited_b";
type AskState = "open" | "sending" | "sent" | "failed" | "declined" | "stale";
type GatewayState = "held" | "claimed" | "ok" | "refused" | "error";
type WorkerPhase = "idle" | "claimed" | "calling_provider" | "provider_accepted" | "done";
type LessonPhase = "idle" | "asking" | "saved";

// Server ask & inline card state (avalon_connection_asks + avalon_widgets)
let askState: AskState = "open";
let cardRevision = 1;
let cardContent: Content = "draft";
let sealedContent: Content = "draft";
let confirmedContent: Content | "none" = "none";
let confirmedBy: Viewer | "none" = "none";
let dismissed = false;

// ActionGateway seal & claim state (ActionGateway.ts)
let gatewayState: GatewayState = "held";
let sealedCredGen = 1;
let currentCredGen = 1;

// ConnectionsService.sendAsk async dispatch state across DB/HTTP await boundaries
let dispatched = false;
let workerPhase: WorkerPhase = "idle";
let providerSendCount = 0;
let providerSentContent: Content | "none" = "none";
let crashCount = 0;

// Inline card viewer-scoped editing state (avalonChoicePresentation.ts `avalonSendEditHeldKey`,
// AvalonCards.tsx:973-1042, AvalonChoiceCard.tsx:792-873): held draft is keyed by (env, viewer, widgetId).
let activeViewer: Viewer = "owner";
let clientSeenRev = 1;
let clientDraft: Content = "draft";
let draftHolder: Viewer = "owner";

// Decline optional instruction lesson state (AvalonCards.tsx:985-1012 `instructionsAppendLine`):
// Server appends atomically onto existing instructions without clobbering prior lines.
let serverHasExistingInstruction = true;
let serverHasDeclineLesson = false;
let lessonPhase: LessonPhase = "idle";

const isAuthorized = (viewer: Viewer): boolean => viewer === "owner" || viewer === "co_owner";

/**
 * Active viewer switches (e.g. account/session switch or another authorized viewer opens the card).
 * `avalonSendEditHeldKey(env, viewerPersonId, widgetId)` isolates local drafts per viewer.
 */
export const switchViewer = (next: "owner" | "co_owner") => {
  if (activeViewer === next) return;
  activeViewer = next;
  draftHolder = next;
  clientSeenRev = cardRevision;
  clientDraft = cardContent;
};

/** Authorized active viewer edits draft inline; Confirm switches to "Confirm edits". */
export const clientEditInline = (next: "edited_a" | "edited_b") => {
  if (!isAuthorized(activeViewer)) return;
  if (askState !== "open" || dismissed || clientDraft === next) return;
  clientDraft = next;
  draftHolder = activeViewer;
};

/** Active viewer discards local inline edits back to card's current words (`discardEdit`). */
export const clientResetInline = () => {
  if (askState !== "open" || clientDraft === cardContent) return;
  clientDraft = cardContent;
  draftHolder = activeViewer;
};

/** Authorized viewer dismisses an open inline card (`dismiss`); undo reopens while still open. */
export const toggleDismiss = (viewer: Viewer, nextDismissed: boolean) => {
  if (!isAuthorized(viewer) || askState !== "open" || dismissed === nextDismissed) return;
  dismissed = nextDismissed;
  if (dismissed) {
    clientDraft = cardContent;
    draftHolder = activeViewer;
  }
};

/**
 * Another authorized viewer saves an inline edit on the card (`ConnectionsService.saveEdited`),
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
  if (askState === "open") {
    clientDraft = cardContent;
    draftHolder = activeViewer;
  }
};

/**
 * Plain Confirm tap without unsaved local edits (`ConnectionsService.answerAsk`,
 * `ActionGateway.confirm`): confirms the card's currently shown/sealed words.
 */
/** @fair */
export const confirmUnedited = (viewer: Viewer) => {
  if (!isAuthorized(viewer) || viewer !== activeViewer) return;
  if (askState !== "open" || dismissed || gatewayState !== "held") return;
  if (clientDraft !== cardContent || clientSeenRev !== cardRevision) return;

  askState = "sending";
  gatewayState = "claimed";
  confirmedBy = viewer;
  confirmedContent = sealedContent;
};

/**
 * Inline "Confirm edits" tap (`ConnectionsService.sendEdited`):
 * Requires authorized viewer, open non-dismissed ask, matching viewer draft identity and revision;
 * atomically seals the edited words, bumps revision, and transitions open -> sending.
 */
/** @fair */
export const confirmEdited = (viewer: Viewer) => {
  if (!isAuthorized(viewer) || viewer !== activeViewer || draftHolder !== viewer) return;
  if (askState !== "open" || dismissed || gatewayState !== "held") return;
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
 * Attachment or entry changed before confirm, or stale check fires in answerAsk:
 * transitions open -> stale without dispatching.
 */
export const markStaleBeforeConfirm = (viewer: Viewer) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  askState = "stale";
  gatewayState = "refused";
  dismissed = false;
};

/** OAuth sign-in rotates credential generation (`ActionGateway.ts`, `ConnectionsService.ts`). */
export const rotateCredential = () => {
  if (currentCredGen >= 2) return;
  currentCredGen = 2;
};

/**
 * ConnectionsService.sendAsk step 1: transactional claim.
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

/** ConnectionsService.sendAsk step 2: network egress begins outside tx; re-checks credentialGen. */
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
 * DB commit (`finish()`) has NOT happened yet — crash can interleave right here.
 */
/** @fair */
export const providerAcceptsMail = () => {
  if (workerPhase !== "calling_provider" || confirmedContent === "none") return;
  providerSendCount += 1;
  providerSentContent = confirmedContent;
  workerPhase = "provider_accepted";
};

/** ConnectionsService.sendAsk step 4: finish() commits 'sent' in SQLite. */
/** @fair */
export const sendAskCommitSent = () => {
  if (workerPhase !== "provider_accepted" || askState !== "sending") return;
  askState = "sent";
  gatewayState = "ok";
  workerPhase = "done";
};

/** ConnectionsService.sendAsk step 3b: provider rejects request before delivering. */
export const providerRejectsMail = () => {
  if (workerPhase !== "calling_provider" || askState !== "sending") return;
  askState = "failed";
  gatewayState = "error";
  workerPhase = "done";
};

/** Concurrent or retried sendAsk / ActionGateway.confirm call: once claimed/terminal, idempotent no-op. */
export const duplicateConfirmOrRetrySendAsk = () => {
  if (askState === "open") return;
};

/**
 * Server crashes mid-send while askState==='sending', and on restart resumeInterruptedSends
 * marks sending -> failed with unknown-delivery warning if dispatched_at IS NOT NULL, and NEVER resends.
 */
export const crashAndResumeMidSend = () => {
  if (askState !== "sending" || crashCount >= 1) return;
  crashCount = 1;
  workerPhase = "done";
  askState = "failed";
  gatewayState = "error";
};

/** Authorized viewer declines the card (`ConnectionsService.answerAsk`, `ActionGateway.cancel`). */
/** @fair */
export const declineCard = (viewer: Viewer, provideLesson: boolean) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  askState = "declined";
  gatewayState = "refused";
  dismissed = false;
  clientDraft = cardContent;
  draftHolder = activeViewer;
  lessonPhase = provideLesson ? "asking" : "idle";
};

/**
 * AvalonCards.tsx `saveLesson` (`instructionsAppendLine`, L985-1012):
 * Server atomically appends the decline lesson line onto existing agent instructions.
 */
/** @fair */
export const saveDeclineLesson = () => {
  if (askState !== "declined" || lessonPhase !== "asking") return;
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

/** Decline lesson appends atomically; pre-existing instructions are never clobbered. */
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

/** Viewer-scoped inline edit identity: local draft always belongs to the active viewer, and dismissed cards cannot send. */
export const viewerSwitchIsolatesInlineDraft = () =>
  draftHolder === activeViewer && (!dismissed || (askState === "open" && !dispatched));

/** @eventually */
export const eventuallyTerminates = () =>
  askState === "sent" || askState === "failed" || askState === "declined" || askState === "stale";
