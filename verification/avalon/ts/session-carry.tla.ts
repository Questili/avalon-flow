// One lead, one candidate session (including earlier marks), one next request.
// Stable model, seat, tools, briefing and file availability; see reply/README.md.
// Paths below are relative to apps/server/src/avalon. sessionCarry.ts imports
// the provider registry, SQL and Effect; model its decision, not the SDK.
import { MINUTE_MS } from "../../../apps/server/src/avalon/durations.ts";

type Chat = "owner" | "co_owner" | "roomA" | "roomB";
type Change = "join" | "demotion";
const confined = (chat: Chat) => chat === "roomA" || chat === "roomB";

// oxlint-disable-next-line no-unassigned-vars -- Both host policies and every source chat.
let source!: Chat;
// oxlint-disable-next-line no-unassigned-vars -- TLA-ts enumerates both settings.
let avalonSessionOutsideEndsCarry!: boolean;
let phase = "running";
let audience = "original";
let aborted = false;
let outside = false;
let handoff = false;
let large = false;
let idleMs = 0;
let summary = false;
let compacted = false;
let sent = "none";
let destination = "";
let requestedHandoff = false;

// sessionAudience.ts:20-51,137-162. Both rooms have the SAME readers.
// Joining adds a reader, demotion changes view without changing readers.
// Either invalidates the stamp; a mid-run edit also aborts this wake.
export function changeAudience(change: Change) {
  if (phase === "sent" || audience !== "original") return;
  audience = change;
  if (phase === "running") aborted = true;
}

export function readOutside() {
  if (phase !== "running" || aborted) return;
  outside = true;
}

export function finish(kind: "ordinary" | "handoff" | "abort", big: boolean) {
  if (phase !== "running") return;
  phase = "idle";
  large = big;
  aborted = aborted || kind === "abort";
  handoff = kind === "handoff";
}

// sessionCarry.ts:86-92,139-149,517-531. Native compaction requires
// refill on owner sessions and invalidates confined transcript proof.
export function compact() {
  if (phase !== "idle" || !large || summary || aborted) return;
  compacted = true;
}

export function cool() {
  if (phase !== "idle") return;
  idleMs = 55 * MINUTE_MS;
}

// A warm large owner session may become a summary; it is not a
// resumable provider session. An old-policy outside mark forbids both.
export function summarize() {
  if (
    phase !== "idle" ||
    source !== "owner" ||
    !large ||
    idleMs >= 55 * MINUTE_MS ||
    aborted ||
    handoff ||
    audience !== "original" ||
    (avalonSessionOutsideEndsCarry && outside)
  )
    return;
  summary = true;
}

// WakeupRunner.ts:2725-2749,2956-2957,3286-3338. Offer even a wrong
// slot to test the chat fence separately from the audience fingerprint.
// Mixed owner turns have a disposable thread; confined turns must prove
// single-chat origin on BOTH wakes (sessionAudience.ts:58-83).
export function request(chat: Chat, mixed: boolean) {
  if (phase !== "idle") return;
  destination = chat;
  requestedHandoff = mixed;
  phase = "sent";
  sent = "fresh";
  const eligible = chat === "owner" || confined(chat);
  const sameReaders = chat === source || (confined(chat) && confined(source));
  // sessionCarry.ts:94-149,393-405,510-551; OutsideContent.ts:616,747.
  if (
    !eligible ||
    !sameReaders ||
    chat !== source ||
    audience !== "original" ||
    aborted ||
    mixed ||
    handoff ||
    (outside && avalonSessionOutsideEndsCarry) ||
    (confined(chat) && compacted)
  )
    return;
  if (summary) sent = "summary";
  else if (!large || idleMs < 55 * MINUTE_MS) sent = compacted ? "refill" : "carried";
}

const reused = () => sent === "carried" || sent === "refill" || sent === "summary";
export const abortedTranscriptNeverCarries = () => !reused() || !aborted;
export const joinOrDemotionEndsCarry = () => !reused() || audience === "original";
export const handoffTurnNeverCarriesIntoOrdinaryWake = () =>
  !reused() || (!handoff && !requestedHandoff);
export const summaryOnlyForOwnChat = () =>
  sent !== "summary" || (source === "owner" && destination === source && summary);

export const crossChatNeverCarries = () => !reused() || source === destination;

export const sessionOnlyToEntitledAudience = () =>
  (!summary || !avalonSessionOutsideEndsCarry || !outside) &&
  (!reused() ||
    (destination !== "co_owner" &&
      (!outside || !avalonSessionOutsideEndsCarry) &&
      (sent === "summary" || !large || idleMs === 0) &&
      (!compacted || destination === "owner")));

// Positive control: a fail-closed implementation that always discards
// the session would otherwise satisfy every safety rule, even with outside off.
export const warmOrdinaryWakeKeepsEligibleContext = () =>
  phase !== "sent" ||
  destination !== source ||
  source === "co_owner" ||
  audience !== "original" ||
  aborted ||
  handoff ||
  requestedHandoff ||
  (outside && avalonSessionOutsideEndsCarry) ||
  idleMs !== 0 ||
  compacted ||
  (summary ? sent === "summary" : sent === "carried");
