// Sources: work/taskDiscuss.ts, chat/memberAccess.ts, lead/OutsideContent.ts.
// Main Desk is personal. One optional Breakout joins a single record.
// Demotion, removal and restoration race an explicit join, never a grant.
type Role = "owner" | "co_owner" | "member" | "removed";
type RecordSight = "team" | "owners" | "gone";
let role: Role = "co_owner";
let recordSight: RecordSight = "owners";
let inBreakout = false;

const active = () => role !== "removed";
const mayDiscuss = () =>
  active() && recordSight !== "gone" && (recordSight === "team" || role !== "member");

export function JoinBreakout() {
  if (mayDiscuss()) inBreakout = true;
}
export function ChangeRole(next: Role) {
  if (!active() && next !== "member") return;
  role = next;
  if (!mayDiscuss()) inBreakout = false;
}
export function Relabel(next: RecordSight) {
  recordSight = next;
  if (!mayDiscuss()) inBreakout = false;
}

export const BreakoutDerivedSightOnly = () =>
  !inBreakout ||
  (role !== "removed" &&
    (recordSight === "team" ||
      (recordSight === "owners" && (role === "owner" || role === "co_owner"))));

// A new capture invalidates any prior confirmation, including on Main Desk.
// The privileged tool knows only the stamp; the oracle knows the source.
type Source = "typed" | "whatsapp" | "web" | "ocr";
type Desk = "main" | "breakout";
let source: Source = "typed";
let desk: Desk = "main";
let stamped = false;
let confirmed = false;
let executed = false;

export function Capture(from: Source, where: Desk) {
  if (!active() || (where === "breakout" && !inBreakout)) return;
  desk = where;
  source = from;
  stamped = from !== "typed";
  confirmed = false;
  executed = false;
}
export function Confirm() {
  if (!active() || (desk === "breakout" && !inBreakout)) return;
  confirmed = true;
}
export function PrivilegedAction() {
  if (!active() || (desk === "breakout" && !inBreakout)) return;
  if (stamped && !confirmed) return;
  executed = true;
}

export const DumpAlwaysStamped = () => source === "typed" || (stamped && (!executed || confirmed));

// One freshly created record. The task/invoice edges are independently
// added or removed before retrying Undo; edits permanently stale its revision.
type Creation = "task" | "client" | "project";
type Edge = "task" | "invoice";
let kind: Creation = "task";
let exists = false;
let edited = false;
let hasTask = false;
let hasInvoice = false;

export function Create(record: Creation) {
  if (exists || !active()) return;
  kind = record;
  exists = true;
  edited = false;
}
export function Edit() {
  if (exists) edited = true;
}
export function Link(edge: Edge, present: boolean) {
  if (!exists || kind === "task") return;
  if (edge === "task") hasTask = present;
  else hasInvoice = present;
}
export function UndoCreation() {
  if (!active() || !exists || edited) return;
  if (kind !== "task" && (hasTask || hasInvoice)) return;
  exists = false;
}

export const GuardedUndoPreservesIntegrity = () => exists || (!edited && !hasTask && !hasInvoice);
