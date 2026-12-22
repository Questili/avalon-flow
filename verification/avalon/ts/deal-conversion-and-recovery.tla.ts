// deals.ts: compare row changes against the IDs on the same live tick. Two linked
// tasks suffice to distinguish announcing just the first move from announcing all.
type Task = "first" | "second";
let won = false;
let client = false;
let handedOver = false;
let open: Record<Task, boolean> = { first: true, second: true };
let moved: Record<Task, boolean> = { first: false, second: false };
let changed = { dealId: false, partyId: false, first: false, second: false };
let tick = { dealId: false, partyId: false, first: false, second: false };

export function CloseTask(task: Task) {
  if (handedOver) return;
  open[task] = false;
}

export function WinDeal() {
  if (won) return;
  changed = { dealId: !won, partyId: !client, first: false, second: false };
  tick = { dealId: true, partyId: true, first: false, second: false };
  client = true;
  won = true;
}

export function HandOverDeal() {
  if (handedOver || won) return;
  changed = {
    dealId: !handedOver,
    partyId: false,
    first: open.first !== moved.first,
    second: open.second !== moved.second,
  };
  moved = { first: open.first, second: open.second };
  tick = { dealId: true, partyId: false, first: moved.first, second: moved.second };
  handedOver = true;
}

export const CrossRecordAnnounceComplete = () =>
  (!changed.dealId || tick.dealId) &&
  (!changed.partyId || tick.partyId) &&
  (!changed.first || tick.first) &&
  (!changed.second || tick.second);

// recoveryCodes.ts and avalonRecovery.ts: race two devices on one code. An interrupted
// handoff must preserve a usable credential, not send the winner back to a spent code.
type Device = "phone" | "laptop";
type Route = "code" | "pair" | "invite" | "signedIn";
let redeemer: Device | "none" = "none";
let redemptions = 0;
let route: Route = "code";
let credential: "none" | "pair" | "invite" = "none";
let interrupted = false;

export function Redeem(device: Device, holder: "owner" | "co_owner") {
  if (redeemer !== "none") return;
  redeemer = device;
  redemptions += 1;
  credential = holder === "owner" ? "pair" : "invite";
  route = holder === "co_owner" ? "invite" : "pair";
}

const canContinue = () => credential !== "none" && route === credential;

export function Continue(device: Device, success: boolean) {
  if (device !== redeemer || !canContinue()) return;
  if (!success) {
    interrupted = true;
    return;
  }
  credential = "none";
  route = "signedIn";
  interrupted = false;
}

export const RecoverySingleUseAndProgress = () =>
  (!interrupted || canContinue()) &&
  redemptions <= 1 &&
  (redemptions === 0 || route === "signedIn" || canContinue());
