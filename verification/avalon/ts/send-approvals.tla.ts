// Send card lifecycle: personal/shared/money authority, inline edits, viewer draft isolation,
// ActionGateway claim/seal, concurrent dispatch, revocation, crash/resume, and Decline lesson.
// Sources: ConnectionsService.ts, Sending.ts, ActionGateway.ts, Operations.ts, cardAnswers.ts,
// cardActions.ts, avalonChoicePresentation.ts, AvalonCards.tsx, AvalonChoiceCard.tsx.

type Viewer = "owner" | "co_owner" | "mailbox_holder" | "member" | "removed";
type Mailbox = "shared" | "personal_owner" | "personal_member";
type Content = "draft" | "edited_a" | "edited_b";
type AskState = "open" | "sending" | "sent" | "failed" | "declined" | "stale";
type GatewayState = "held" | "claimed" | "ok" | "refused" | "error";
type WorkerPhase = "idle" | "claimed" | "calling_provider" | "provider_accepted" | "done";
type LessonPhase = "idle" | "asking" | "saved";

// Mailbox scope, money sensitivity, and live authority state (ConnectionsService.confirmRefusal L1080)
let mailbox: Mailbox = "shared";
let carriesMoney = false;
let scenarioLocked = false;
let authorityRevoked = false;

// Server ask & inline card state (avalon_connection_asks + avalon_widgets)
let askState: AskState = "open";
let cardRevision = 1;
let cardContent: Content = "draft";
let sealedContent: Content = "draft";
let confirmedContent: Content | "none" = "none";
let confirmedBy: Viewer | "none" = "none";
let dismissed = false;

// ActionGateway seal & claim state (ActionGateway.ts) and money audit record (cardActions.ts)
let gatewayState: GatewayState = "held";
let sealedCredGen = 1;
let currentCredGen = 1;
let moneyRecorded = false;

// ConnectionsService.sendAsk async dispatch state across DB/HTTP await boundaries
let dispatched = false;
let dispatchAuthValid = false;
let unknownDelivery = false;
let workerPhase: WorkerPhase = "idle";
let providerSendCount = 0;
let providerSentContent: Content | "none" = "none";
let crashCount = 0;

// Inline card viewer-scoped editing state (avalonChoicePresentation.ts:1471 `avalonSendEditHeldKey`,
// AvalonCards.tsx:1063, AvalonChoiceCard.tsx:838): held draft is keyed by (env, viewer, widgetId).
let activeViewer: Viewer = "owner";
let clientSeenRev = 1;
let clientDraft: Content = "draft";
let draftHolder: Viewer = "owner";

// Decline optional instruction lesson state (AvalonCards.tsx `instructionsAppendLine`):
// Server appends atomically onto existing instructions without clobbering prior lines.
let serverHasExistingInstruction = true;
let serverHasDeclineLesson = false;
let lessonPhase: LessonPhase = "idle";

const isOwnerLevel = (viewer: Viewer): boolean =>
  viewer === "owner" || (viewer === "co_owner" && !authorityRevoked);

const isPresent = (viewer: Viewer): boolean =>
  viewer !== "removed" && !(viewer === "member" && authorityRevoked);

/** Mirrors ConnectionsService.confirmRefusal: personal vs shared mailbox and carriesMoney rules. */
const isAuthorized = (viewer: Viewer): boolean => {
  if (!isPresent(viewer)) return false;
  if (mailbox === "shared") {
    if (isOwnerLevel(viewer)) return true;
    return viewer === "mailbox_holder" && !authorityRevoked && !carriesMoney;
  }
  if (mailbox === "personal_owner") return viewer === "owner";
  return viewer === "member" && !carriesMoney;
};

/**
 * Selects the mailbox kind and whether the mail carries a quote/invoice before any card interaction.
 * On a member's personal mailbox carrying money, `askFor` refuses before storing an open ask.
 */
export const selectScenario = (nextMailbox: Mailbox, nextMoney: boolean) => {
  if (scenarioLocked || askState !== "open" || cardRevision !== 1 || dismissed) return;
  if (mailbox === nextMailbox && carriesMoney === nextMoney) return;
  if (nextMailbox === "personal_owner" && !nextMoney) return;
  mailbox = nextMailbox;
  carriesMoney = nextMoney;
  scenarioLocked = true;
  if (nextMailbox === "personal_member") {
    activeViewer = "member";
    draftHolder = "member";
    if (nextMoney) {
      askState = "stale";
      gatewayState = "refused";
    }
  } else {
    activeViewer = "owner";
    draftHolder = "owner";
  }
};

/**
 * Active viewer switches while the card is open (e.g. account/session switch or another viewer
 * opens the card). `avalonSendEditHeldKey(env, viewerPersonId, widgetId)` isolates local drafts.
 */
export const switchViewer = (next: "owner" | "co_owner" | "mailbox_holder" | "member") => {
  if (askState !== "open" || activeViewer === next) return;
  activeViewer = next;
  draftHolder = next;
  clientSeenRev = cardRevision;
  clientDraft = cardContent;
};

/** Authorized active viewer edits draft inline; Confirm switches to "Confirm edits". */
export const clientEditInline = (next: "edited_a" | "edited_b") => {
  if (!isAuthorized(activeViewer)) return;
  if (askState !== "open" || dismissed || clientDraft === next) return;
  scenarioLocked = true;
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
  scenarioLocked = true;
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
  scenarioLocked = true;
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
 * `ActionGateway.confirm`, `cardActions.ts` `recordMoney`): confirms the card's shown words.
 */
/** @fair */
export const confirmUnedited = (viewer: Viewer) => {
  if (!isAuthorized(viewer) || viewer !== activeViewer) return;
  if (askState !== "open" || dismissed || gatewayState !== "held") return;
  if (clientDraft !== cardContent || clientSeenRev !== cardRevision) return;

  scenarioLocked = true;
  askState = "sending";
  gatewayState = "claimed";
  confirmedBy = viewer;
  confirmedContent = sealedContent;
  if (carriesMoney) moneyRecorded = true;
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

  scenarioLocked = true;
  cardRevision += 1;
  clientSeenRev = cardRevision;
  cardContent = clientDraft;
  sealedContent = clientDraft;
  askState = "sending";
  gatewayState = "claimed";
  confirmedBy = viewer;
  confirmedContent = clientDraft;
  if (carriesMoney) moneyRecorded = true;
};

/**
 * Authority changes after card creation or Confirm (`AvalonPeople.setAccess`, `removeAccess`,
 * handover revocation): removing a personal mailbox's member closes open asks (`staleAsksOn`);
 * demoting a co-owner or revoking a mailbox handover is caught at `sendAsk` claim time.
 */
export const revokeAuthority = () => {
  if (authorityRevoked || mailbox === "personal_owner") return;
  if (askState === "open") {
    if (mailbox !== "personal_member") return;
    authorityRevoked = true;
    scenarioLocked = true;
    askState = "stale";
    gatewayState = "refused";
    dismissed = false;
    return;
  }
  if (askState === "sending" && !dispatched && confirmedBy !== "owner") {
    authorityRevoked = true;
    scenarioLocked = true;
  }
};

/**
 * Attachment or entry changed before confirm, or stale check fires in answerAsk:
 * transitions open -> stale without dispatching.
 */
export const markStaleBeforeConfirm = (viewer: Viewer) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  scenarioLocked = true;
  askState = "stale";
  gatewayState = "refused";
  dismissed = false;
};

/** OAuth sign-in rotates credential generation (`ActionGateway.ts`, `ConnectionsService.ts`). */
export const rotateCredential = () => {
  if (currentCredGen >= 2 || (askState !== "open" && askState !== "sending")) return;
  currentCredGen = 2;
};

/**
 * ConnectionsService.sendAsk step 1: transactional claim (`UPDATE ... WHERE state='sending' AND
 * dispatched_at IS NULL RETURNING ask_id`). Re-verifies `confirmRefusal` authority and credential
 * generation before setting `dispatched_at` and releasing the SQLite transaction.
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
  dispatchAuthValid = true;
  workerPhase = "claimed";
};

/**
 * Concurrent second `sendAsk` / `ActionGateway.confirm` racing an in-flight or settled ask:
 * SQLite compare-and-swap on `state='sending' AND dispatched_at IS NULL` ensures at most one
 * worker claims dispatch; the loser observes `dispatched=true` or terminal state and exits.
 */
export const concurrentSendAskAttempt = () => {
  if (askState === "open") return;
  if (askState !== "sending" || dispatched) return;
  // An unclaimed sending row could be claimed by this worker instead of the first one.
  sendAskClaim();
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

/**
 * Server crashes mid-send while askState==='sending', and on restart `interruptedSends`
 * marks sending -> failed with `MAY_HAVE_GONE` (`unknownDelivery=true`) iff `dispatched_at IS NOT NULL`,
 * and NEVER resends.
 */
export const crashAndResumeMidSend = () => {
  if (askState !== "sending" || crashCount >= 1) return;
  crashCount = 1;
  workerPhase = "done";
  askState = "failed";
  gatewayState = "error";
  unknownDelivery = dispatched;
};

/** Authorized viewer declines the card (`ConnectionsService.answerAsk`, `ActionGateway.cancel`). */
/** @fair */
export const declineCard = (viewer: Viewer, provideLesson: boolean) => {
  if (!isAuthorized(viewer)) return;
  if (askState !== "open" || gatewayState !== "held") return;
  scenarioLocked = true;
  askState = "declined";
  gatewayState = "refused";
  dismissed = false;
  clientDraft = cardContent;
  draftHolder = activeViewer;
  lessonPhase = provideLesson ? "asking" : "idle";
};

/**
 * AvalonCards.tsx `saveLesson` (`instructionsAppendLine`):
 * Server atomically appends the decline lesson line onto existing agent instructions.
 */
/** @fair */
export const saveDeclineLesson = () => {
  if (askState !== "declined" || lessonPhase !== "asking") return;
  serverHasDeclineLesson = true;
  lessonPhase = "saved";
};

/** An email is sent at most once across retries, concurrent sendAsk calls, and mid-send crashes. */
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

/**
 * Only a viewer authorized by `confirmRefusal` for the mailbox and mail kind may confirm:
 * shared+money requires owner/co_owner; shared+non-money allows mailbox_holder; personal allows
 * only the mailbox owner (and never a member for money-carrying mail).
 */
export const onlyAuthorizedViewerCanConfirm = () => {
  if (confirmedBy === "none") return true;
  if (carriesMoney) return confirmedBy === "owner" || confirmedBy === "co_owner";
  if (mailbox === "shared")
    return (
      confirmedBy === "owner" || confirmedBy === "co_owner" || confirmedBy === "mailbox_holder"
    );
  if (mailbox === "personal_owner") return confirmedBy === "owner";
  return confirmedBy === "member";
};

/** Personal mailboxes are isolated: never confirmed or sent by anyone else (even the company owner). */
export const personalMailboxIsolated = () =>
  confirmedBy === "none" ||
  mailbox === "shared" ||
  (mailbox === "personal_owner" && confirmedBy === "owner") ||
  (mailbox === "personal_member" && confirmedBy === "member" && !carriesMoney);

/** Money-carrying mail is only confirmed and recorded by owner-level callers. */
export const moneyMailRequiresOwnerLevel = () =>
  !carriesMoney ||
  (confirmedBy === "none"
    ? !moneyRecorded
    : (confirmedBy === "owner" || confirmedBy === "co_owner") && moneyRecorded);

/** Any delivered mail passed claim-time authority verification and matches sealed & confirmed content. */
export const deliveredMailMatchesSealedConfirm = () =>
  providerSendCount === 0 ||
  (confirmedBy !== "none" &&
    dispatchAuthValid &&
    confirmedContent === sealedContent &&
    providerSentContent === confirmedContent);

/** A crash after the provider accepted mail always surfaces unknownDelivery (`MAY_HAVE_GONE`). */
export const crashAfterProviderAcceptMarksUnknownDelivery = () =>
  providerSendCount === 0 || askState !== "failed" || unknownDelivery;

/** Viewer-scoped inline edit identity: local draft always belongs to the active viewer, and dismissed cards cannot send. */
export const viewerSwitchIsolatesInlineDraft = () =>
  draftHolder === activeViewer && (!dismissed || (askState === "open" && !dispatched));

/** @eventually */
export const eventuallyTerminates = () =>
  askState === "sent" || askState === "failed" || askState === "declined" || askState === "stale";
