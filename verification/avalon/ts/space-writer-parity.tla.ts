// Four-way Space write-path parity with independent per-path guards against the same live snapshot:
// 1. `change` (AvalonSpaces.ts, canonicalWrite.ts)  2. `ui/spaceWrite` (apps/server/src/avalon/ui/spaceWrite.ts)
// 3. `childMutate` (AvalonSpaces.ts)  4. `executeEffects/spawn` (actions.ts, actionEffects.ts).

type Field = "plain" | "money" | "books" | "computed";
type Operation = "add" | "edit";
type Gate =
  | "member"
  | "spaceOpen"
  | "archived"
  | "listInSpace"
  | "money"
  | "books"
  | "rowVisible"
  | "revCurrent"
  | "canAdd"
  | "childBound"
  | "targetWider";

let live: Record<Gate, boolean> = {
  member: true,
  spaceOpen: true,
  archived: false,
  listInSpace: true,
  money: true,
  books: true,
  rowVisible: true,
  revCurrent: true,
  canAdd: true,
  childBound: true,
  targetWider: false,
};

let field: Field = "plain";
let operation: Operation = "edit";
let checked = false;

// Independent per-path admission outcomes on the current live snapshot.
let changeOk = false;
let uiOk = false;
let childOk = false;
let spawnOk = false;

/** Path 1: `AvalonSpaces.prepareChange` + `canonicalWrite.ts`. */
const evalCanonicalChange = (kind: Operation, target: Field): boolean => {
  if (!live.member || !live.spaceOpen || live.archived || !live.listInSpace) return false;
  if (target === "computed") return false;
  if (target === "money" && !live.money) return false;
  if (target === "books" && (!live.money || !live.books)) return false;
  if (kind === "add") return live.canAdd;
  return live.rowVisible && live.revCurrent;
};

/** Path 2: `ui/spaceWrite.ts` (`prepareWrite` -> `AvalonSpaces.prepareChange`). */
const evalUiSpaceWrite = (kind: Operation, target: Field): boolean => {
  // UI pre-checks: figure/dataset writable field, target row/create constraints, live permissions.
  if (target === "computed") return false;
  if (kind === "edit" && (!live.rowVisible || !live.revCurrent)) return false;
  if (kind === "add" && !live.canAdd) return false;
  // Hands off to canonical space visibility & policy checks (UI review is never a permission grant).
  if (!live.member || !live.spaceOpen || live.archived || !live.listInSpace) return false;
  if (target === "money" && !live.money) return false;
  if (target === "books" && (!live.money || !live.books)) return false;
  return true;
};

/** Path 3: `AvalonSpaces.childMutate` (`childTarget` + editableFields + live parent binding + `canonicalWrite`). */
const evalChildMutate = (kind: Operation, target: Field): boolean => {
  if (!live.member || !live.spaceOpen || live.archived || !live.listInSpace) return false;
  if (target === "computed") return false;
  if (target === "money" && !live.money) return false;
  if (target === "books" && (!live.money || !live.books)) return false;
  if (kind === "add") return live.canAdd;
  // Edit/remove on a child row requires live binding to the visible parent and matching rev.
  return live.childBound && live.rowVisible && live.revCurrent;
};

/** Path 4: `actions.ts` + `actionEffects.ts` (`actionSpace` + `spawnTarget` + `executeEffects`). */
const evalExecuteEffectsSpawn = (kind: Operation, target: Field): boolean => {
  if (!live.member || !live.spaceOpen || live.archived || !live.listInSpace) return false;
  if (target === "computed") return false;
  if (target === "money" && !live.money) return false;
  if (target === "books" && (!live.money || !live.books)) return false;
  // Declarative action execution always validates current source row rev before spawning.
  if (!live.rowVisible || !live.revCurrent) return false;
  // Spawned follow-up must never target a register with wider audience than the source register.
  if (live.targetWider) return false;
  if (kind === "add" && !live.canAdd) return false;
  return true;
};

/** Any live permission, visibility, archive, binding, or revision gate flips. */
export function flipGate(gate: Gate) {
  live[gate] = !live[gate];
  checked = false;
}

/** Evaluate all 4 write paths simultaneously against the exact same live snapshot. */
export function evaluateAllPaths(kind: Operation, target: Field) {
  operation = kind;
  field = target;
  changeOk = evalCanonicalChange(kind, target);
  uiOk = evalUiSpaceWrite(kind, target);
  childOk = evalChildMutate(kind, target);
  spawnOk = evalExecuteEffectsSpawn(kind, target);
  checked = true;
}

/** No write path ever accepts a computed field. */
export const ComputedFieldNeverWritten = () =>
  !checked || field !== "computed" || (!changeOk && !uiOk && !childOk && !spawnOk);

/** No write path ever succeeds on an archived, closed, or unlisted Space. */
export const UnlistedOrArchivedSpaceNeverWritten = () =>
  !checked ||
  (live.member && live.spaceOpen && !live.archived && live.listInSpace) ||
  (!changeOk && !uiOk && !childOk && !spawnOk);

/** Money and Books policy gates hold uniformly across all 4 write paths. */
export const PolicyGatesEnforcedAcrossAllFourPaths = () =>
  !checked ||
  ((field !== "money" || live.money || (!changeOk && !uiOk && !childOk && !spawnOk)) &&
    (field !== "books" ||
      (live.money && live.books) ||
      (!changeOk && !uiOk && !childOk && !spawnOk)));

/** `ui/spaceWrite` agrees exactly with canonical `change` on equivalent requests. */
export const UiAndChangeAgreeOnLivePolicy = () => !checked || uiOk === changeOk;

/** `childMutate` never exceeds `change` and refuses unbound child edits. */
export const ChildMutateNeverExceedsCanonicalPolicy = () =>
  !checked || ((!childOk || changeOk) && (operation !== "edit" || live.childBound || !childOk));

/** `executeEffects/spawn` never widens audience and never runs on stale/hidden source rows. */
export const SpawnNeverWidensAudienceOrSkipsSourceRev = () =>
  !checked || !spawnOk || (!live.targetWider && live.rowVisible && live.revCurrent && changeOk);
