// apps/server/src/avalon; one recipient per run (all ledger keys include person_id).
// Host UTC, owner UTC, teammate UTC+6. Native scheduler advanced while offline;
// 08:00 Chief, optional 17:00 Finance. No work limits, work hours or personal override.
type Agent = "chief" | "finance";
/* oxlint-disable no-unassigned-vars -- TLA-ts initializes every combination of these finite domains. */
let recipient!: "owner" | "teammate";
let configured!: boolean;
let evening!: boolean;
let now!: 1 | 2 | 8 | 10 | 11 | 13 | 14 | 16 | 17 | 18 | 19 | 20 | 22 | 23;
/* oxlint-enable no-unassigned-vars */
let phase = "offline";
let selected = -1;
let folded = false;
let muted = false;

// pulse/checkIns.ts:62-74,165-183; pulse/checkInCatchUp.ts:53-61,165-222.
// pulse/nudge.ts:31-51: absent work hours, configured quiet time gates catch-up.
// triggers/quietHours.ts:7-13, quietHold.ts:123-132,311-320: ordinary posts still land.
/** @fair */
export function tick() {
  if (phase !== "offline") return;
  const offset = recipient === "owner" ? 0 : 6;
  const local = now + offset;
  muted = configured && (local < 7 || local >= 22);
  const early = 8 - offset;
  const late = 17 - offset;
  if (!muted && local < 24 && now >= early && now - early < 12) selected = early;
  if (evening && !muted && local < 24 && now >= late && now - late < 12) {
    folded = selected !== -1;
    selected = late;
  }
  phase = "scanned";
}

export function noCatchUpPast12hOrNextDay() {
  const local = now + (recipient === "teammate" ? 6 : 0);
  return selected < 0 || (now >= selected && now - selected < 12 && local < 24);
}

export function latestSlotOnRecipientClock() {
  if (phase !== "scanned") return true;
  const local = recipient === "owner" ? now : now + 6;
  const quiet = configured && (local < 7 || local >= 22);
  const hour =
    quiet || local >= 24 ? -1 : evening && local >= 17 ? 17 : local >= 8 && local < 20 ? 8 : -1;
  return (
    (selected < 0 ? -1 : selected + (local - now)) === hour &&
    folded === (hour === 17 && local < 20) &&
    muted === quiet
  );
}

// One unchanged pulse fact and one relay left for either direct chat
// (lead/Handoff.ts:978-986,1118-1137; pulse/leftForCheckIn.ts:42-85).
let unread = { chief: true, finance: false };
let stage = { chief: "idle", finance: "idle" };
let offered = { chief: false, finance: false };
let tookLine = { chief: false, finance: false };
let fact = "open";
let line = "open";
let chiefMentions = 0;
let financeMentions = 0;
let linePosts = 0;
let sweeping = false;
let omitted = false;
let piledUp = false;

// After the single catch-up, every later slot is a fresh scheduled day.
/** @fair */
export function dispatch() {
  if (phase !== "scanned") return;
  phase =
    selected < 0
      ? "regular"
      : selected + (recipient === "owner" ? 0 : 6) === 8
        ? "chief"
        : "finance";
}

/** @fair */
export function read(agent: Agent) {
  if (phase === "offline" || phase === "scanned" || !unread[agent]) return;
  unread[agent] = false;
}

// handler/AvalonHandler.ts:165,242 wraps kinds/nativeTask.ts:250 and kinds/checkIn.ts:56.
// The ledger read, unread gate, enqueue and reservations share that transaction:
// pulse/checkIn.ts:376-431,499-533 and pulse/told.ts:150-170,234-248.
/** @fair */
export function schedule(agent: Agent) {
  if (phase !== agent && phase !== "regular") return;
  if (stage[agent] !== "idle") return;
  phase = "regular";
  if (!unread[agent] && (fact === "open" || line === "open")) {
    stage[agent] = "queued";
    offered[agent] = fact === "open";
    tookLine[agent] = line === "open";
    if (offered[agent]) fact = agent;
    if (tookLine[agent]) line = agent;
  }
}

// The one omission may be a silent turn or a brief on other matters.
// pulse/told.ts:399-439 gives back omitted facts, but any post consumes a left line.
let posted = { chief: false, finance: false };
let mentioned = { chief: false, finance: false };
/** @fair */
export function turn(agent: Agent, outcome: "silent" | "other" | "name") {
  if (stage[agent] !== "queued" || (omitted && outcome !== "name")) return;
  if (outcome !== "name") omitted = true;
  stage[agent] = "settling";
  posted[agent] = outcome !== "silent";
  mentioned[agent] = outcome === "name" && offered[agent];
  if (posted[agent]) {
    piledUp = piledUp || unread[agent];
    unread[agent] = true;
    if (tookLine[agent]) linePosts += 1;
    if (mentioned[agent] && agent === "chief") chiefMentions += 1;
    if (mentioned[agent] && agent === "finance") financeMentions += 1;
  }
}

/** @fair */
export function settle(agent: Agent) {
  if (stage[agent] !== "settling") return;
  if (fact === agent) fact = mentioned[agent] ? "told" : "open";
  if (line === agent) line = posted[agent] ? "delivered" : "open";
  stage[agent] = "idle";
  offered[agent] = false;
  tookLine[agent] = false;
  posted[agent] = false;
  mentioned[agent] = false;
}

// triggers/heldDelivery.ts:78-82,105-140,197-217: stale reads confer no claim.
/** @fair */
export function scanDueFallback() {
  if (phase !== "regular" || line !== "open" || sweeping) return;
  sweeping = true;
}

/** @fair */
export function deliverFallback() {
  if (!sweeping) return;
  sweeping = false;
  if (line === "open") {
    line = "delivered";
    linePosts += 1;
  }
}

export function noDuplicateBriefAcrossAgents() {
  return !(offered.chief && offered.finance) && chiefMentions + financeMentions <= 1;
}

export function noDeliveryWhilePreviousUnread() {
  return !piledUp;
}

export function heldFactDeliveredAtMostOnce() {
  return linePosts <= 1;
}

export function unmentionedFactNotLost() {
  return fact !== "told" || chiefMentions + financeMentions > 0;
}

// Fair reads, future slots and settlement; at most one turn omits its offer.
/** @eventually */
export function heldFactsEventuallyDeliver() {
  return linePosts === 1 && chiefMentions + financeMentions === 1;
}
