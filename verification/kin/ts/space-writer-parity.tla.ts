// Compare equivalent normalized requests against the same live snapshot, not
// requests separated by a commit. UI review is not a permission grant.
type Field = "plain" | "money" | "books" | "computed";
type Operation = "add" | "edit";
type Gate = "member" | "section" | "money" | "books" | "row" | "current" | "canAdd";
let live: Record<Gate, boolean> = {
  member: true,
  section: true,
  money: true,
  books: true,
  row: true,
  current: true,
  canAdd: true,
};
let field: Field = "plain";
let operation: Operation = "edit";
let checked = false;
let spaces = false;
let ui = false;

const allowed = (kind: Operation, target: Field) =>
  live.member &&
  live.section &&
  target !== "computed" &&
  (kind === "add" ? live.canAdd : live.row && live.current) &&
  (target === "plain" || (live.money && (target !== "books" || live.books)));

export function change(gate: Gate) {
  live[gate] = !live[gate];
  checked = false;
}

export function compare(kind: Operation, target: Field) {
  operation = kind;
  field = target;
  // KinSpaces.change and ui/spaceWrite both end at prepareChange.
  spaces = allowed(kind, target);
  const writable = target !== "computed" && (kind === "add" ? live.canAdd : live.row);
  ui = writable && allowed(kind, target);
  checked = true;
}

export const WritersAgreeOnLivePolicy = () =>
  !checked ||
  (spaces === ui &&
    (!ui ||
      (live.member &&
        live.section &&
        (operation === "edit" ? live.current && live.row : live.canAdd) &&
        field !== "computed" &&
        (field !== "books" || live.books) &&
        (field === "plain" || live.money))));
