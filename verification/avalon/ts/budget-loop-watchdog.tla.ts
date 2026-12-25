// @design-only

// Paths relative to apps/server/src/avalon. Two independent experiments:
// (1) three teammate requests in distinct lanes; (2) one run with a waiter.
// No fairness on Stop or provider completion: neither is guaranteed to arrive.
import { HOUR_MS, MINUTE_MS } from "../../../apps/server/src/avalon/durations.ts";

// Design checks, NOT current product guarantees. Set either to false to replay
// the corresponding production counterexample without changing a property.
// AvalonBudget admits at 1/2 then can bill 2; waitAsking can see activity forever.
const reserveWorstCase = true;
const breakRefusals = true;

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts enumerates these starting conditions.
let scenario!: "limited" | "unlimited" | "watchdog";
const turnCap = 2;
const unitCap = 2;
let arrivals = 0;
let recentTurns = 0;
let spent = 0;
let waiting = 0;
let running = 0;
let ceiling = 0;
let reset = false;
let rolled = false;
let stalled = false;
let stopping = false;
let silence = 0;
let asks = 0;
let consecutive = 0;
let pulse = false;

// queueForMessage.ts:243-251, LeadAccess.ts:44-66. Pending events count
// too. The rolling 24h window is distinct from owner-local midnight.
export function enqueue() {
  if (scenario === "watchdog" || arrivals === 3) return;
  if (scenario === "limited" && recentTurns >= turnCap) return;
  arrivals += 1;
  recentTurns += 1;
  waiting += 1;
}

export function expireOldest() {
  if (recentTurns === 0 || rolled) return;
  rolled = true;
  recentTurns -= 1;
}

export function midnight() {
  if (scenario === "watchdog" || reset) return;
  reset = true;
  spent = 0;
}

// AvalonEventQueue.ts:219-224,1115-1161; AvalonBudget.ts:762-798. One
// teammate pool, no P0 owner exemption. A declined claim stays queued.
// The proposed bound needs an enforceable per-turn ceiling, not an estimate.
export function claim(costCeiling: 1 | 2) {
  if (scenario === "watchdog" || waiting === 0 || running >= 1) return;
  if (scenario === "limited" && spent >= unitCap) return;
  if (scenario === "limited" && reserveWorstCase && spent + costCeiling > unitCap) return;
  waiting -= 1;
  running += 1;
  ceiling = costCeiling;
}

// WakeupRunner.ts:1129, AvalonBudget.ts:972-1002. One final usage report
// per wake (duplicates bill zero delta), on the day it finishes.
export function settle(units: 1 | 2) {
  if (scenario === "watchdog" || running === 0 || units > ceiling) return;
  spent += units;
  running -= 1;
  ceiling = 0;
}

export const budgetCapNeverExceededWhenEnabled = () =>
  scenario !== "limited" || (spent <= unitCap && recentTurns <= turnCap);

export const serialAgent = () => running <= 1;

// Different chat: this waiter cannot steer into the running wake.
export function startPair() {
  if (scenario !== "watchdog" || arrivals !== 0) return;
  arrivals = 2;
  running = 1;
  waiting = 1;
}

// lead/runSilence.ts:56-94, WakeupRunner.ts:1717-1754. These are
// prompts, not deadlines. Even after the second ask the waiter is blocked.
export function quietWindow() {
  if (running === 0 || scenario !== "watchdog" || stopping || stalled || silence >= HOUR_MS) return;
  silence += 15 * MINUTE_MS;
  if (asks === 0 || (asks === 1 && silence >= HOUR_MS)) asks += 1;
}

export function usefulActivity() {
  if (running === 0 || scenario !== "watchdog" || stopping || stalled) return;
  silence = 0;
  consecutive = 0;
}

export function refusedTool(repeating: boolean) {
  if (running === 0 || scenario !== "watchdog" || stopping || stalled) return;
  stalled = repeating;
  refusal();
}

// runSilence.ts:11-31, WakeupRunner.ts:623-631. Each refusal emits
// turn-item.updated before 15m. Pulse preserves the cycle after saturation.
// Only the stuck provider is assumed to keep emitting; progress can reset
// the streak before that. The proposed third refusal requests interruption.
/** @fair */
export function repeatRefusal() {
  if (!stalled || running === 0 || stopping) return;
  refusal();
}

function refusal() {
  silence = 0;
  pulse = !pulse;
  if (consecutive < 3) consecutive += 1;
  if (breakRefusals && consecutive >= 3) stopping = true;
}

// AvalonStop.ts:1310-1361. A committed Stop, not a failed interrupt request.
export function userStop() {
  if (scenario !== "watchdog" || running === 0 || stopping) return;
  stopping = true;
}

export function providerDone() {
  if (scenario !== "watchdog" || running === 0 || stopping || stalled) return;
  running -= 1;
}

// Assume an accepted interrupt settles and the runner drains finish.
/** @fair */
export function finishInterrupted() {
  if (!stopping || running === 0) return;
  running -= 1;
}

const released = () => running === 0 && waiting === 1;

/** @leadsTo released */
export const stoppedRunReleasesQueue = () => stopping && !released();

/** @leadsTo released */
export const stuckRefusalLoopEventuallyYieldsQueue = () => stalled && !released();
