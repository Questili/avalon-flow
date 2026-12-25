// Sources: work/taskDiscuss.ts, spaceEngine/service/chatRefs.ts, chat/memberAccess.ts.
// One arbitrary entry and teammate, their agent, and the owner. The cutoff is
// relative to this entry's creation. Every change commits together with pruning.
type Gate =
  | "discussion"
  | "team"
  | "sensitive"
  | "pastCutoff"
  | "section"
  | "books"
  | "money"
  | "moneyField"
  | "record";
type Visibility = "open" | "books" | "private";
let policy: Record<Gate, boolean> = {
  discussion: true,
  team: true,
  sensitive: false,
  pastCutoff: false,
  section: true,
  books: true,
  money: true,
  moneyField: false,
  record: true,
};
let visibility: Visibility = "open";
let member = false;
let agent = false;
let owner = false;

const available = () => policy.discussion && policy.section && visibility !== "private";
const sight = () =>
  available() &&
  policy.team &&
  !policy.sensitive &&
  !policy.pastCutoff &&
  policy.record &&
  (visibility !== "books" || policy.books) &&
  (!policy.moneyField || policy.money);

export function join(who: "person" | "agent" | "owner") {
  if (who === "owner") {
    if (available()) owner = true;
    return;
  }
  if (!sight()) return;
  if (who === "person") member = true;
  else agent = true;
}

export function change(gate: Gate, next: boolean, rule: Visibility) {
  policy[gate] = next;
  visibility = rule;
  if (!available()) owner = false;
  if (!sight()) {
    member = false;
    agent = false;
  }
}

export const NoMembershipWithoutRecordSight = () =>
  (!owner || available()) && ((!member && !agent) || sight());
