// Sources: widgets/cardPlans.ts, work/cardAnswers.ts, questions/AvalonAsks.ts.
// One artifact per trace. The request log is independent of the widget index; turns are
// also immutable PDF version IDs. Both owners may continue the same work in their own chat.
type Chat = "ownerChat" | "coOwnerChat";
type Turn = "t1" | "t2" | "t3";
type Artifact =
  | "invoice"
  | "invoice_details"
  | "character"
  | "instructions"
  | "profile"
  | "connection_note";

let artifact: Artifact = "invoice";
let latest: Turn | "none" = "none";
let issued = false;
let requested: Record<Turn, Chat | "none"> = { t1: "none", t2: "none", t3: "none" };
let posted: Record<Turn, Chat | "none"> = { t1: "none", t2: "none", t3: "none" };
let version: Record<Turn, Turn | "none"> = { t1: "none", t2: "none", t3: "none" };
let declined: Record<Turn, boolean> = { t1: false, t2: false, t3: false };
let needsOpen = false;
let open: Record<Turn, boolean> = { t1: false, t2: false, t3: false };
let tapped: Turn | "none" = "none";
let opened: Turn | "none" = "none";

export function DraftInTurn(kind: Artifact, chat: Chat) {
  if (latest !== "none") return;
  artifact = kind;
  latest = "t1";
  requested.t1 = chat;
  posted.t1 = chat;
  if (kind === "invoice") version.t1 = "t1";
  else open.t1 = true;
}

const nextTurn = (): Turn => (latest === "t1" ? "t2" : "t3");

export function ReviseInTurn(chat: Chat) {
  if (artifact !== "invoice" || issued || latest === "none" || latest === "t3") return;
  const next = nextTurn();
  requested[next] = chat;
  posted[next] = chat;
  version[next] = next;
  latest = next;
}

export function IssueInTurn(chat: Chat) {
  if (artifact !== "invoice" || issued || latest === "none" || latest === "t3") return;
  const next = nextTurn();
  requested[next] = chat;
  posted[next] = chat;
  version[next] = next;
  latest = next;
  issued = true;
}

export function DeclineHeldCard(turn: Turn) {
  if (artifact === "invoice" || posted[turn] === "none") return;
  declined[turn] = true;
  open[turn] = false;
  if (turn === latest) needsOpen = false;
}

export function ReproposeHeldCard(chat: Chat) {
  if (artifact === "invoice" || latest === "none" || latest === "t3") return;
  const next = nextTurn();
  requested[next] = chat;
  // Deduplicate only within this turn, never by the held payload or an older answer.
  needsOpen = true;
  if (posted[next] === "none") {
    posted[next] = chat;
    open[next] = !declined[next];
  }
  latest = next;
}

export function AskDetailsInOtherChat() {
  if (artifact !== "invoice_details" || latest === "none" || latest === "t3") return;
  const next = nextTurn();
  const other = requested[latest] === "ownerChat" ? "coOwnerChat" : "ownerChat";
  requested[next] = other;
  needsOpen = true;
  if (posted[next] === "none") {
    posted[next] = other;
    open[next] = true;
  }
  latest = next;
}

export function TapCard(turn: Turn) {
  if (artifact !== "invoice" || posted[turn] === "none") return;
  tapped = turn;
  opened = version[turn];
}

export const TurnFreshness = () =>
  requested.t1 === posted.t1 && requested.t2 === posted.t2 && requested.t3 === posted.t3;
export const SnapshotIntegrity = () => tapped === opened;
export const DeclineNeverBlocksReask = () => !needsOpen || (latest !== "none" && open[latest]);
