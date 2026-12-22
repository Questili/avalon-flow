// One nonurgent, still-relevant notice to one registered device. A separate
// branch checks an armed "start" deferral. Paths under apps/server/src/avalon.
// quietHours.ts:1-5,43-52 imports Effect and avalonWhenParts. Use adjacent
// local-hour classes, not DST arithmetic (runtime/NotificationPolicy.ts:156-175).
import { MINUTE_MS, triggerBackoffMs } from "../../../apps/server/src/avalon/durations.ts";
import { GIVE_UP_MS } from "../../../apps/server/src/avalon/handler/stale.ts";

type Lane = "task" | "dm" | "post" | "deferral";
// oxlint-disable-next-line no-unassigned-vars -- Exhaust each delivery lane separately.
let lane!: Lane;
let host = "up";
let clock = 0;
let prepared = "none";
let recipient = "";
let delivered = false;
let receipt = "";
let rings = 0;
let quietRing = false;
let offHoursRing = false;

// Design deltas. Flip either to replay production with the same properties.
// heldDelivery.ts:258-261,291-293 deliberately risks losing a banner by
// marking before notify. AvalonPushSender.ts:1369-1384 checks liveness on
// retry but doesn't refresh the earlier delivery mode at the quiet boundary.
const markBeforeNotify = false;
const recheckAtDispatch = true;
// A mark-after design additionally needs the same idempotency key on
// recovery. A fresh per-send fallback (AvalonPushSender.ts:1537-1542) fails.
const stableNoticeKey = true;

// quietHold.ts:58-69,118-129. Company UTC and teammate UTC+8.
// Quiet 22–07, work 09–22. Last instant stays free in both zones.
const hour = (person: string) =>
  person === "owner" ? [13, 14, 21, 22, 0, 9][clock] : [21, 22, 5, 6, 8, 17][clock];
const quiet = (person: string) => hour(person)! >= 22 || hour(person)! < 7;
const muted = (person: string) => quiet(person) || (lane === "task" && hour(person)! < 9);

/** @fair */
export function advanceTime() {
  if (clock >= 5) return;
  clock += 1;
}

// quietHold.ts:132-143,311-320: working hours suppress unprompted
// alerts, NOT chat posts. Even legacy holds can drain while muted
// (triggers/deferralFlow.ts:144-153). Tasks still batch for a burst
// (work/assignNotices.ts:869-884,998-1006); DM holds are legacy.
/** @fair */
export function prepare(person: "owner" | "teammate") {
  if (lane === "deferral" || host === "down" || delivered || prepared !== "none") return;
  // heldDelivery.ts:105-141,197-217: a crash rolls back both post and claim.
  if (lane === "post") {
    prepared = "transaction";
    return;
  }
  // Retry a durable notice for the SAME reader and device.
  if (recipient !== "" && recipient !== person) return;
  recipient = person;
  prepared = muted(person) ? "quiet" : "ring";
  if (markBeforeNotify) delivered = true;
}

// AvalonPushSender.ts:1441-1456,1471-1491,1537-1542. A ring here means
// one logical alert accepted under a stable notice key. Exactly-once
// acceptance is a transport assumption, NOT proven by APNs collapse IDs
// or FCM tags. No claim about later playback by an offline handset.
/** @fair */
export function send() {
  if (host === "down" || (prepared !== "ring" && prepared !== "quiet")) return;
  const loud = prepared === "ring" && (!recheckAtDispatch || !muted(recipient));
  const channel = loud ? "avalon.messages" : "avalon.quiet";
  const sound = loud ? "default" : "passive";
  const key = stableNoticeKey || host === "up" ? "notice" : "new-send";
  // Check both encodings for the same decision; either loud is a ring.
  if (receipt !== key && (channel !== "avalon.quiet" || sound === "default")) {
    rings += 1;
    // Independent oracle: quiet at UTC 22/00 for owner, 14/21/22 for teammate.
    const asleep = recipient === "owner" ? clock === 3 || clock === 4 : clock >= 1 && clock <= 3;
    quietRing = quietRing || asleep;
    offHoursRing = offHoursRing || (lane === "task" && recipient === "teammate" && clock === 4);
  }
  receipt = key;
  prepared = "sent";
}

/** @fair */
export function markDelivered() {
  if (host === "down" || (prepared !== "sent" && prepared !== "transaction")) return;
  if (prepared === "transaction") receipt = "post";
  delivered = true;
  prepared = "none";
}

export function crash() {
  if (host !== "up") return;
  host = "down";
  prepared = "none";
}

// host/offlineCatchUp.ts:228-258,274-290. One outage. Recovery snapshots
// the missed window; the second pass catches work handed on by the first.
/** @fair */
export function restart() {
  if (host !== "down") return;
  host = lane === "deferral" ? "scan" : "recovered";
}

let armed = true;
let expired = false;
let queued = false;
let woke = false;
let card = false;
let retryAt = 0;
let failed = false;

// Deferral clock: before due, due, two retry boundaries, deadline, past.
// AvalonHandler.ts:278-320 persists either the retry or a terminal outcome.
// A failed attempt past the deadline gives up; a late success still works.
const firstBackoff = triggerBackoffMs(1);
const lateBy = () => [-1, 0, MINUTE_MS, 3 * MINUTE_MS, GIVE_UP_MS, GIVE_UP_MS + 1][clock]!;
export function failedFire() {
  if (lane !== "deferral" || host === "down" || !armed || lateBy() < retryAt) return;
  if (lateBy() > GIVE_UP_MS) {
    failed = true;
    armed = false;
  } else if (retryAt === 0) {
    retryAt = lateBy() + firstBackoff;
    if (retryAt > GIVE_UP_MS) retryAt = GIVE_UP_MS + 1;
  }
}

export function expireItem() {
  if (lane !== "deferral" || !armed) return;
  expired = true;
}

// handler/kinds/deferral.ts:58-63,179-195,233-251. An invalidated item
// closes its card; no active lead asks instead; otherwise queue the wake.
// No arbitrary TTL for late work. Due can pass while the host is down.
/** @fair */
export function fire(leadAvailable: boolean) {
  if (lane !== "deferral" || host === "down" || lateBy() < retryAt || !armed) return;
  armed = false;
  if (expired || !leadAvailable) card = true;
  else queued = true;
}

/** @fair */
export function catchUp() {
  if (host !== "scan" || (lane === "deferral" && lateBy() >= retryAt && armed)) return;
  host = "recovered";
}

/** @fair */
export function wake() {
  if (!queued || host === "down") return;
  queued = false;
  woke = true;
}

export const noRingDuringRecipientQuietHours = () => !quietRing && !offHoursRing;
export const noDoubleRingForSameNotice = () => rings <= 1;
export const heldNoticeNeverLostAcrossRestart = () =>
  lane === "deferral" || !delivered || receipt !== "" || prepared !== "none";
export const deferredTaskNeverSilentlyDropped = () => armed || queued || woke || card || failed;

/** @eventually */
export const heldNoticeEventuallyDeliversWhenFree = () =>
  clock === 5 && (lane === "deferral" ? woke || card || failed : delivered && receipt !== "");
