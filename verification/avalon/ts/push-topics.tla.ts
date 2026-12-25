// Push topics, recipient auth, multi-device presence/lifecycle, quiet/away/off downgrade, retries, withdrawal.
// Sources (apps/server/src/avalon): push/AvalonPushTopics.ts, push/AvalonPushDispatch.ts,
// push/AvalonPushPresence.ts, push/AvalonPushDevices.ts, push/AvalonPushSender.ts, push/personPost.ts,
// push/retryPush.ts, push/turnAsks.ts, triggers/quietHold.ts.

type Scenario = "unset" | "presence_devices" | "hold_rules" | "card_turn_lifecycle";
type Person = "alice" | "bob";
type Owner = "alice" | "bob" | "none";
type Device = "d1" | "d2";
type SessionState = "live" | "revoked";
type WatchState = "off" | "fresh" | "stale";
type HoldState = "free" | "quiet" | "away" | "off";
type PostKind = "none" | "human_direct" | "agent_unprompted" | "agent_reply" | "urgent" | "card";
type TopicKind = "none" | "chat" | "card";
type DeliveryMode = "none" | "ring" | "quiet";
type JobState = "idle" | "queued" | "retrying" | "done" | "suppressed" | "dropped";

let scenario: Scenario = "unset";

// Chat membership & hold state for primary recipient Alice (Bob is an outsider / non-member).
let aliceInChat = true;
let aliceHold: HoldState = "free";
let postHold: HoldState = "free";
let holdChanged = false;

// Multi-device ownership, session liveness, and registration epoch (AvalonPushDevices.ts:121-208).
let d1Owner: Owner = "alice";
let d1Session: SessionState = "live";
let d1AliceReleased = false;
let d1RegEpoch = 0;
let d2Owner: Owner = "alice";
let d2Session: SessionState = "live";

// Active-chat foreground presence on d1 (AvalonPushPresence.ts:24-25, L113-138: 5s beat, 8s TTL).
let d1Watching: WatchState = "off";
let watchOwner: Person | "none" = "none";

// Posted event & topic reservation state (AvalonPushTopics.ts:110-380, AvalonPushDispatch.ts:64-204).
let postKind: PostKind = "none";
let topicKind: TopicKind = "none";
let topicOwner: Person = "alice";
let topicVersion = 0;
let topicLive = false;
let topicPending = false;
let topicWithdrawn = false;
let withdrawDeviceCount = 0;
let lastReconcileCaller: Person | "none" = "none";
let lastReconcileMatched = false;
let msgUnread = false;
let cardOpen = false;
let cardHeldByTurn = false;
let preTakeoverEventEpoch = 0;

// Per-device delivery pipeline (AvalonPushSender.ts:1344-1575 sendTo, retryPush.ts:25, L45-59).
let d1Job: JobState = "idle";
let d2Job: JobState = "idle";
let d1Delivery: DeliveryMode = "none";
let d2Delivery: DeliveryMode = "none";
let d1QuietReCheck = false;
let d2QuietReCheck = false;
let d1Retries = 0;
let d2Retries = 0;
let d1Attempts = 0;
let d2Attempts = 0;
let d1BannerVersion = 0;
let d2BannerVersion = 0;

// Withdrawal retry bound (at most one transient withdrawal failure before recovery succeeds).
let withdrawRetried = false;

// Violation trackers set on actual gateway/withdrawal executions when guards are mutated.
let unauthorizedDelivered = false;
let preTakeoverRecoveryLeak = false;
let suppressedDeviceDelivered = false;
let quietHoursViolated = false;
let awayOffUnpromptedRang = false;
let openCardPrematurelyWithdrawn = false;

// Whether Alice currently has at least one live device able to receive withdrawals (AvalonPushSender.ts:2010-2025).
const hasLiveAliceDevice = (): boolean =>
  (d1Owner === "alice" && d1Session === "live") || (d2Owner === "alice" && d2Session === "live");

// Whether the reserved topic still stands right now (AvalonPushTopics.ts:243-318).
// Chat topics settle when read or removed; open cards stay standing after read until decided or removed.
const topicStands = (): boolean => {
  if (!topicLive || !aliceInChat) return false;
  if (topicKind === "chat") return msgUnread;
  if (topicKind === "card") return cardOpen;
  return false;
};

// AvalonPushSender.ts:878-908, 1124-1143, quietHold.ts:107-118, personPost.ts:47-55, 123-150.
const initialDelivery = (kind: Exclude<PostKind, "none">): DeliveryMode => {
  if (kind === "urgent") return "ring";
  if (aliceHold === "quiet") return "quiet";
  if (aliceHold === "away" || aliceHold === "off") {
    // Direct human messages and replies to a person's ask (turnAsks.ts:72-81 lastAsk) still ring;
    // unprompted agent messages and unprompted cards downgrade to quiet.
    return kind === "human_direct" || kind === "agent_reply" ? "ring" : "quiet";
  }
  return "ring";
};

/** Scenario 1: multi-device presence suppression, session revocation, token takeover, retry bounds. */
export function startPresenceAndDevicesScenario() {
  if (scenario !== "unset") return;
  scenario = "presence_devices";
}

/** Scenario 2: quiet-hours, away, off-hours, urgent, and mid-flight quiet-boundary dispatch recheck. */
export function startHoldRulesScenario(initialHold: HoldState, kind: Exclude<PostKind, "none">) {
  if (scenario !== "unset") return;
  scenario = "hold_rules";
  aliceHold = initialHold;
  postHold = initialHold;
  postKind = kind;
  topicKind = kind === "card" ? "card" : "chat";
  topicOwner = "alice";
  msgUnread = true;
  if (kind === "card") cardOpen = true;
  topicVersion = 1;
  topicLive = true;
  topicPending = true;
  d1Job = "queued";
  d1Delivery = initialDelivery(kind);
  d1QuietReCheck = kind !== "urgent";
}

/** Scenario 3: turn-held decision card (`card_waits_for_turn`), read survival, quiet withdrawal. */
export function startCardTurnScenario(turnRunning: boolean, inQuietHours: boolean) {
  if (scenario !== "unset") return;
  scenario = "card_turn_lifecycle";
  aliceHold = inQuietHours ? "quiet" : "free";
  postHold = aliceHold;
  postKind = "card";
  topicKind = "card";
  topicOwner = "alice";
  msgUnread = true;
  cardOpen = true;
  if (turnRunning) {
    cardHeldByTurn = true;
    return;
  }
  topicVersion = 1;
  topicLive = true;
  topicPending = true;
  d1Job = "queued";
  d1Delivery = initialDelivery("card");
  d1QuietReCheck = true;
}

/** Transition Alice into quiet hours while a push is queued (tests dispatch-time recheck). */
export function enterQuietHoursMidFlight() {
  if (scenario !== "hold_rules" || holdChanged || aliceHold === "quiet") return;
  aliceHold = "quiet";
  holdChanged = true;
}

/**
 * AvalonPushPresence.watch (L62-75, L113-130):
 * Checks chatMember when opening the watch stream; non-member Bob is refused `not_member`.
 */
export function watchChat(who: Person) {
  if (scenario !== "presence_devices") return;
  if (who === "bob") return;
  if (!aliceInChat || d1Owner !== "alice" || d1Session !== "live") return;
  if (d1Watching !== "off") return;
  watchOwner = who;
  d1Watching = "fresh";
}

/**
 * AvalonPushPresence TTL expiry (L24-25, L131-138):
 * Suspended iOS socket stops acking 5s beats; after 8s TTL, isWatching returns false.
 */
export function presenceTtlExpire() {
  if (scenario !== "presence_devices" || d1Watching !== "fresh") return;
  d1Watching = "stale";
}

/**
 * AvalonPushDevices.reconcileSessions / stillUsable (L121-155):
 * Revoking a device's auth session immediately makes stillUsable false.
 */
export function revokeSession(dev: Device) {
  if (scenario !== "presence_devices") return;
  if (dev === "d1") {
    if (d1Session !== "live" || d1Owner === "none") return;
    if (d1Owner === "alice") d1AliceReleased = true;
    d1Session = "revoked";
    return;
  }
  if (d2Session !== "live" || d2Owner === "none") return;
  d2Session = "revoked";
}

/**
 * AvalonPushDevices.register (L161-208):
 * Refuses takeover while session is live (`registered_to_someone_else`). Once unusable, takeover
 * resets created_at (d1RegEpoch) so recovery (`registeredAt`) skips pre-takeover events.
 */
export function registerDevice(who: Person) {
  if (scenario !== "presence_devices") return;
  if (d1Owner === who && d1Session === "live") return;
  if (d1Owner !== "none" && d1Owner !== who && d1Session === "live") return;
  const ownershipChanged = d1Owner !== who;
  d1Owner = who;
  d1Session = "live";
  if (ownershipChanged) {
    d1RegEpoch = preTakeoverEventEpoch + 1;
    d1BannerVersion = 0;
  }
}

/**
 * AvalonPushDispatch.onMessage (L152-168) + AvalonPushTopics.reserve (L136-184):
 * Posts a chat message for Alice across both devices d1 (watched or unwatched) and d2 (unwatched).
 */
export function postChatMessage() {
  if (scenario !== "presence_devices" || postKind !== "none" || !aliceInChat) return;
  postKind = "human_direct";
  topicKind = "chat";
  topicOwner = "alice";
  postHold = aliceHold;
  msgUnread = true;
  if (d1Owner === "alice") preTakeoverEventEpoch = 1;
  topicVersion = 1;
  topicLive = true;
  topicPending = true;
  if (d1Owner === "alice" && d1Session === "live") {
    d1Job = "queued";
    d1Delivery = "ring";
    d1QuietReCheck = true;
  }
  if (d2Owner === "alice" && d2Session === "live") {
    d2Job = "queued";
    d2Delivery = "ring";
    d2QuietReCheck = true;
  }
}

/**
 * AvalonPushDispatch.onPresence / release (L50-82):
 * When the agent turn ends, a held card is released and queued for push if still open and readable.
 */
/** @fair */
export function releaseTurnCard() {
  if (scenario !== "card_turn_lifecycle" || !cardHeldByTurn) return;
  cardHeldByTurn = false;
  if (!aliceInChat || !cardOpen) return;
  postHold = aliceHold;
  topicVersion = 1;
  topicLive = true;
  topicPending = true;
  d1Job = "queued";
  d1Delivery = initialDelivery("card");
  d1QuietReCheck = true;
}

/**
 * AvalonPushSender.sendTo guardedSlot + retryPush.retryTransient (AvalonPushSender.ts:1344-1575,
 * retryPush.ts:25, L45-59): rechecks stillUsable, presence, topicStands, quiet boundary; <= 2 retries.
 */
/** @fair */
export function attemptGateway(dev: Device, outcome: "ok" | "transient" | "dead") {
  const job = dev === "d1" ? d1Job : d2Job;
  if (job !== "queued" && job !== "retrying") return;
  if (scenario !== "presence_devices" && outcome !== "ok") return;
  // Symmetry reduction: d2 exercises the full transient retry loop while d1 exercises presence/takeover.
  if (dev === "d1" && outcome === "transient") return;

  const owner = dev === "d1" ? d1Owner : d2Owner;
  const session = dev === "d1" ? d1Session : d2Session;
  const watching = dev === "d1" && d1Watching === "fresh";
  const delivery = dev === "d1" ? d1Delivery : d2Delivery;
  const recheck = dev === "d1" ? d1QuietReCheck : d2QuietReCheck;
  const retries = dev === "d1" ? d1Retries : d2Retries;

  // Guard 1: stillUsable (owner still Alice and session still live).
  if (owner !== "alice" || session !== "live") {
    if (dev === "d1") d1Job = "dropped";
    else d2Job = "dropped";
    return;
  }
  // Guard 2: foreground active-chat presence suppression on this device only.
  if (watching) {
    if (dev === "d1") d1Job = "suppressed";
    else d2Job = "suppressed";
    return;
  }
  // Guard 3: sourceCurrent & topics.stands (membership + unread/open).
  if (!topicStands()) {
    if (dev === "d1") d1Job = "dropped";
    else d2Job = "dropped";
    return;
  }
  // Guard 4: dispatch-time quiet-hours recheck downgrades ring -> quiet without hitting gateway loud.
  if (delivery === "ring" && recheck && aliceHold === "quiet") {
    if (dev === "d1") d1Delivery = "quiet";
    else d2Delivery = "quiet";
    return;
  }

  // Gateway attempt executes.
  if (dev === "d1") d1Attempts += 1;
  else d2Attempts += 1;

  if (outcome === "ok") {
    if (owner !== "alice" || session !== "live" || !aliceInChat) unauthorizedDelivered = true;
    if (watching) suppressedDeviceDelivered = true;
    if (delivery === "ring" && recheck && aliceHold === "quiet") quietHoursViolated = true;
    if (
      delivery === "ring" &&
      (postKind === "agent_unprompted" || postKind === "card") &&
      (postHold === "away" || postHold === "off")
    ) {
      awayOffUnpromptedRang = true;
    }
    if (dev === "d1") {
      d1BannerVersion = topicVersion;
      d1Job = "done";
    } else {
      d2BannerVersion = topicVersion;
      d2Job = "done";
    }
    topicPending = false;
    return;
  }

  if (outcome === "dead") {
    // APNs 410 / BadDeviceToken / FCM UNREGISTERED (AvalonPushDevices.ts:258-264): forget token.
    if (dev === "d1") {
      if (d1Owner === "alice") d1AliceReleased = true;
      d1Owner = "none";
      d1Session = "revoked";
      d1BannerVersion = 0;
      d1Job = "done";
    } else {
      d2Owner = "none";
      d2Session = "revoked";
      d2BannerVersion = 0;
      d2Job = "done";
    }
    return;
  }

  // outcome === "transient" (0 / 429 / 500 / 502 / 503 / 504): at most PUSH_RETRIES = 2 retries.
  if (retries < 2) {
    if (dev === "d1") {
      d1Retries += 1;
      d1Job = "retrying";
    } else {
      d2Retries += 1;
      d2Job = "retrying";
    }
  } else {
    if (dev === "d1") d1Job = "done";
    else d2Job = "done";
  }
}

/**
 * Recovery eligibility check (AvalonPushTopics.registeredAt L461-471, AvalonPushSender.ts:1666-1677):
 * A device taken over after a pre-takeover event must have created_at > preTakeoverEventEpoch.
 */
export function recoveryCheckOnD1() {
  if (scenario !== "presence_devices") return;
  if (preTakeoverEventEpoch === 0 || d1Owner !== "bob" || d1Session !== "live") return;
  if (d1RegEpoch <= preTakeoverEventEpoch) {
    preTakeoverRecoveryLeak = true;
  }
}

/** Alice reads the chat (`read.updated`): settles `c:` chat topics, NOT open `w:` decision cards. */
export function markChatRead() {
  if (scenario === "unset" || scenario === "hold_rules" || !msgUnread) return;
  msgUnread = false;
}

/** The open card is answered/closed (`widget.updated`): settles `w:` card topics. */
export function decideCard() {
  if (scenario !== "card_turn_lifecycle" || !cardOpen) return;
  cardOpen = false;
}

/**
 * Alice is removed from the chat (`member.removed`, AvalonPushDispatch.ts:190-195):
 * Revokes source/member eligibility; active presence streams expire on close/TTL while delivery is
 * blocked immediately by `sourceCurrent` / `topicStands` (AvalonPushPresence.ts:116-138).
 */
export function removeAliceFromChat() {
  if (scenario === "unset" || scenario === "hold_rules" || !aliceInChat) return;
  aliceInChat = false;
}

/**
 * AvalonPushSender.flushWithdrawals (L1992-2033) + AvalonPushTopics.withdraw (L343-354):
 * Silent withdrawal ignores quiet hours, requires at least one live target (`targets.length > 0`,
 * L2023), and marks withdrawn only once every live device's gateway accepts.
 */
/** @fair */
export function flushWithdraw(gatewayOk: boolean) {
  if (!topicLive || topicWithdrawn || topicStands()) return;
  if (!hasLiveAliceDevice()) return;
  if (!gatewayOk) {
    if (withdrawRetried) return;
    withdrawRetried = true;
    return;
  }
  const liveCount =
    (d1Owner === "alice" && d1Session === "live" ? 1 : 0) +
    (d2Owner === "alice" && d2Session === "live" ? 1 : 0);
  withdrawDeviceCount = liveCount;
  if (topicKind === "card" && cardOpen && aliceInChat) {
    openCardPrematurelyWithdrawn = true;
  }
  if (d1Owner === "alice" && d1Session === "live") d1BannerVersion = 0;
  if (d2Owner === "alice" && d2Session === "live") d2BannerVersion = 0;
  topicWithdrawn = true;
  topicPending = false;
}

/**
 * AvalonPushTopics.settledOf (L360-380):
 * Reconciles topics filtered strictly by `WHERE person_id = caller`; Bob never sees Alice's topic.
 */
export function reconcileTopic(caller: Person) {
  if (scenario !== "presence_devices" || !topicLive || lastReconcileCaller !== "none") return;
  lastReconcileCaller = caller;
  lastReconcileMatched = caller === topicOwner;
}

// ── Safety Invariants ───────────────────────────────────────────────────────────────────────

/** No gateway delivery ever reaches a revoked session, a removed member, or a non-member. */
export const noPushToRevokedOrNonMember = () => !unauthorizedDelivered;

/** A live device token can never be hijacked by another person, nor leak pre-takeover recovery. */
export const deviceOwnershipAndRecoveryIsolated = () =>
  !preTakeoverRecoveryLeak &&
  (d1Owner !== "bob" ||
    (d1AliceReleased && (preTakeoverEventEpoch === 0 || d1RegEpoch > preTakeoverEventEpoch)));

/** Active foreground chat presence suppresses only the watching device (and Bob can never watch). */
export const presenceSuppressesOnlyWatchingMemberDevice = () =>
  !suppressedDeviceDelivered && watchOwner !== "bob";

/** Quiet hours silence every non-urgent alert, even across a quiet-boundary race while queued. */
export const quietHoursSilenceAllNonUrgent = () => !quietHoursViolated;

/** Away and off-hours silence unprompted agent alerts while allowing human direct and asked replies. */
export const awayAndOffHoursSilenceUnpromptedAgent = () => !awayOffUnpromptedRang;

/** Gateway retries never exceed PUSH_RETRIES = 2 (at most 3 total attempts per device). */
export const retriesBoundedAtMostThreeAttempts = () =>
  d1Attempts <= 3 && d2Attempts <= 3 && d1Retries <= 2 && d2Retries <= 2;

/** An open decision card is never withdrawn just because the chat message was read. */
export const openCardSurvivesReadUntilDecidedOrRemoved = () =>
  !openCardPrematurelyWithdrawn &&
  !(topicKind === "card" && cardOpen && aliceInChat && topicWithdrawn);

/** Withdrawal requires at least one live target device (`targets.length > 0`, L2023) and clears pending. */
export const withdrawalRequiresLiveDeviceAndIsolatesPeople = () =>
  (!topicWithdrawn || (withdrawDeviceCount >= 1 && !topicPending)) &&
  (!lastReconcileMatched || lastReconcileCaller === topicOwner);

// ── Liveness Properties ─────────────────────────────────────────────────────────────────────

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const withdrawnOrNoLiveDevice = () =>
  !hasLiveAliceDevice() ||
  (topicWithdrawn &&
    (d1Owner !== "alice" || d1Session !== "live" || d1BannerVersion === 0) &&
    (d2Owner !== "alice" || d2Session !== "live" || d2BannerVersion === 0));

/** A settled topic with a live target device is eventually withdrawn (or loses its live devices). */
/** @leadsTo withdrawnOrNoLiveDevice */
export const settledTopicEventuallyWithdrawn = () =>
  topicLive && !topicWithdrawn && !topicStands() && hasLiveAliceDevice();

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const d2Resolved = () => d2Job === "done" || d2Job === "dropped" || d2Job === "suppressed";

/** A push queued for an unwatched device eventually completes, drops, or exhausts bounded retries. */
/** @leadsTo d2Resolved */
export const queuedDevicePushEventuallyResolves = () => d2Job === "queued" || d2Job === "retrying";

// oxlint-disable-next-line no-unused-vars -- named by the @leadsTo tag below.
const turnCardReleased = () => !cardHeldByTurn;

/** A card held during an active agent turn is eventually released once the turn finishes. */
/** @leadsTo turnCardReleased */
export const heldTurnCardEventuallyReleases = () => cardHeldByTurn;
