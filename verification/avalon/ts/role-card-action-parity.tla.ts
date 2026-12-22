// Visible cards at current revision. Shared schedules/reminders have askedBy, a direct
// reminder belongs to its viewer. Waiting is outside the home chat for a company ask.
// Sources: avalonCardPresentation.ts, avalonDeferralPresentation.ts, AvalonChatService.ts.
type Role = "owner" | "co_owner" | "lead" | "member";
type Scope = "direct" | "shared" | "waiting";
type Card =
  | "owner_check"
  | "scheduled_task"
  | "reminder"
  | "deferral"
  | "choice"
  | "askId"
  | "send"
  | "companyAsk";
type State = "open" | "handled" | "answered" | "closed";
// Buttons with the same authorization and lifecycle are represented by one tap
// (pause includes run/edit/delete, done includes snooze, start_now includes cancel).
type Tap =
  | "keep"
  | "update"
  | "drop"
  | "pause"
  | "done"
  | "start_now"
  | "undo"
  | "start_again"
  | "answer"
  | "dismiss"
  | "react";

let role: Role = "member";
let scope: Scope = "direct";
let isAsker = false;
let card: Card = "owner_check";
let status: State = "open";
let tap: Tap = "keep";

export function ViewAs(viewer: Role, chat: Scope, setter: boolean) {
  role = viewer;
  scope = chat;
  isAsker = setter;
}

export function Render(kind: Card, state: State) {
  card = kind;
  status = state;
}

export function Inspect(button: Tap) {
  tap = button;
}

// The choice is addressed to this viewer. Only a plain open yes/no choice accepts
// reaction answers. An answered company ask here has a sealed undo plan.
const offered = (button: Tap): boolean => {
  const owner = role === "owner" || role === "co_owner";
  const sharedSetter = scope === "shared" && isAsker;
  if (card === "companyAsk") {
    if (!owner) return false;
    if (status === "answered") return button === "undo";
    return status === "open" && (button === "answer" || button === "dismiss");
  }
  if (card === "deferral" && status === "closed")
    return button === "start_again" && (owner || sharedSetter);
  if (status !== "open") return false;
  if (card === "owner_check")
    return owner && (button === "keep" || button === "update" || button === "drop");
  if (card === "scheduled_task") return button === "pause" && (owner || sharedSetter);
  if (card === "reminder")
    return button === "done" && (owner || sharedSetter || scope === "direct");
  if (card === "deferral")
    return (button === "undo" && (owner || sharedSetter)) || (button === "start_now" && owner);
  if (button === "react") return card === "choice" && scope !== "waiting";
  return (button === "answer" || button === "dismiss") && (card !== "send" || owner);
};

const admitted = (button: Tap): boolean => {
  const teammate = role === "member" || role === "lead";
  if (button === "undo" && card === "companyAsk") return status === "answered" && !teammate;
  if (button === "start_again")
    return (
      card === "deferral" && status === "closed" && (!teammate || (isAsker && scope === "shared"))
    );
  if (status !== "open") return false;
  if (button === "react") {
    if (scope === "waiting" || card === "askId" || card === "companyAsk" || card === "send")
      return false;
    return card === "choice";
  }
  if (button === "answer" || button === "dismiss")
    return (
      card === "choice" ||
      card === "askId" ||
      (!teammate && (card === "companyAsk" || card === "send"))
    );
  if (button === "pause" || button === "done") {
    if (
      teammate &&
      !(scope === "shared" && isAsker) &&
      !(card === "reminder" && scope === "direct")
    )
      return false;
    return button === "pause" ? card === "scheduled_task" : card === "reminder";
  }
  if (button === "undo" || button === "start_now")
    return (
      card === "deferral" && (!teammate || (button === "undo" && scope === "shared" && isAsker))
    );
  return card === "owner_check" && !teammate;
};

export const UiSubsetOfServer = () => !offered(tap) || admitted(tap);
export const OwnerCheckRendered = () =>
  card !== "owner_check" ||
  (status === "open" && (role === "owner" || role === "co_owner")
    ? offered("keep") && offered("update") && offered("drop")
    : !offered(tap));
export const CompanyAskUndoParity = () =>
  card !== "companyAsk" ||
  scope !== "waiting" ||
  role === "lead" ||
  role === "member" ||
  ((status !== "open" || (offered("answer") && admitted("answer"))) &&
    (status !== "answered" || (offered("undo") && admitted("undo"))));
