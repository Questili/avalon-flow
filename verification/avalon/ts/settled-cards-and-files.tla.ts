// One card across revisions. A capability represents a sealed Undo or a
// stopped deferral with start_again, not just the presence of an old button.
// Sources: avalonCardPresentation.ts, avalonDeferralPresentation.ts, AvalonChatService.ts.
type Card =
  | "choice"
  | "deferral"
  | "reminder"
  | "scheduled_task"
  | "owner_check"
  | "mail_rule"
  | "statement_review"
  | "bill_batch"
  | "money_in_check"
  | "country"
  | "memory_changes"
  | "host_trouble";
type Ending = "done" | "cancelled" | "undone" | "declined" | "failed";
type Phase = "open" | Ending;
type Viewer = "owner" | "setter" | "member";
type Tap = "undo" | "start_again" | "primary";

let card: Card = "choice";
let phase: Phase = "open";
let viewer: Viewer = "member";
let capability = false;
let setterLeft = false;

export function Present(kind: Card) {
  if (phase !== "open") return;
  card = kind;
}
export function ViewAs(who: Viewer, left: boolean) {
  viewer = who;
  setterLeft = left;
}
export function Settle(result: Ending, reversible: boolean) {
  if (phase !== "open") return;
  phase = result;
  capability = reversible;
}

// A later server revision can reopen the card without a local tap.
export function Reopen() {
  if (phase === "open") return;
  phase = "open";
  capability = false;
}

const offered = (action: Tap) => {
  if (phase === "open") return action === "primary";
  if (!capability) return false;
  if (card === "choice" && phase === "done" && viewer === "owner") return action === "undo";
  if (card === "deferral" && (phase === "cancelled" || phase === "undone"))
    return !setterLeft && viewer !== "member" && action === "start_again";
  return false;
};

export function TapReceipt(action: Tap) {
  if (phase === "open" || !offered(action)) return;
  phase = action === "undo" ? "undone" : "open";
  capability = false;
}

const tone = () => (phase === "done" ? "done" : phase === "failed" ? "failed" : "neutral");
export const SettledNeverOffersDeadTap = () =>
  phase === "open" ||
  (!offered("primary") &&
    offered("undo") ===
      (viewer === "owner" && capability && phase === "done" && card === "choice") &&
    offered("start_again") ===
      (capability &&
        card === "deferral" &&
        !setterLeft &&
        (viewer === "owner" || viewer === "setter") &&
        (phase === "undone" || phase === "cancelled")));
export const PillOutcomeMatchesEnding = () =>
  phase === "failed" ? tone() === "failed" : (tone() === "done") === (phase === "done");

// The original message and the revision have distinct file snapshots. Access
// to history need not imply access to the latest attachment.
type Version = 1 | 2;
let latest: Version = 1;
let pinned: Version = 1;
let historyVisible = true;
let latestVisible = true;
let opened = 0;
let tapped = false;

export function Revise() {
  if (latest === 2) return;
  latest = 2;
  opened = 0;
  tapped = false;
}
export function SelectMessage(version: Version) {
  if (version > latest) return;
  pinned = version;
  opened = 0;
  tapped = false;
}
export function Access(history: boolean, current: boolean) {
  historyVisible = history;
  latestVisible = current;
  opened = 0;
  tapped = false;
}
const readable = () => (pinned === latest ? latestVisible : historyVisible);
const newerBadge = () => readable() && latestVisible && latest > pinned;
export function OpenPdf() {
  tapped = true;
  if (!readable()) return;
  opened = pinned;
}

export const BadgeEqualsOpenedVersion = () =>
  (!tapped || opened === ((pinned === latest ? latestVisible : historyVisible) ? pinned : 0)) &&
  newerBadge() === (pinned === 1 && latest === 2 && historyVisible && latestVisible);
