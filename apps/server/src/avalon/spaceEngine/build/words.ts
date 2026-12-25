import type { C, Def, T } from "../lang.ts";
import { detailNamed } from "../ours.ts";
import { figureLabel } from "../service/words.ts";
import { treeOf } from "./body.ts";

const spaced = (id: string) => id.replace(/_/g, " ");
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) =>
  /^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** What people call a part, from its own words or else its id. */
const saidOf = (part: unknown, which: string, id: string) => {
  const words = treeOf(part).words;
  // A company detail's name, where no company is asked: the part's own name says more.
  const plain = (text: unknown) =>
    typeof text === "string" && detailNamed(text) === undefined ? text.trim() : "";
  if (plain(words)) return plain(words);
  const said = treeOf(words)[which];
  // One label, or one for each language, the first being how it was written.
  const first = typeof said === "string" ? said : Object.values(treeOf(said ?? words))[0];
  return plain(first) || spaced(id);
};
export const manyOf = (def: Def, kind: string) => lower(saidOf(def.kinds[kind], "many", kind));
/** The words on the button that adds one, "mark paid"; undefined where the kind has none of its own. */
export const addWord = (def: Def, kind: string) =>
  treeOf(treeOf(def.kinds[kind]).words).add === undefined
    ? undefined
    : lower(saidOf(def.kinds[kind], "add", ""));
export const oneOf = (def: Def, kind: string) => lower(saidOf(def.kinds[kind], "one", kind));
export const fieldWord = (def: Def, kind: string, field: string) =>
  lower(saidOf(def.kinds[kind]?.fields?.[field] ?? def.kinds[kind]?.values?.[field], "one", field));
/** Its name as a label in a sentence. Where a record stands is no field of its own. */
export const fieldLabel = (def: Def, kind: string, field: string) =>
  field === "stage" ? "stage" : `“${fieldWord(def, kind, field)}”`;
export const moveWord = (def: Def, kind: string, move: string) =>
  lower(saidOf(def.kinds[kind]?.moves?.[move], "one", move));
export const stageWord = (def: Def, kind: string, stage: string) =>
  lower(saidOf(def.kinds[kind]?.stages?.[stage], "one", stage));
/** A figure is known company-wide as "space__figure"; people read its own words, else the second half. */
export const figureWord = (c: C, figure: string) => lower(figureLabel(c, figure));
export const roleWord = (role: string) => capital(spaced(role));

const DID: Readonly<Record<string, string>> = {
  accept: "accepted",
  add: "added",
  approve: "approved",
  archive: "archived",
  assign: "assigned",
  book: "booked",
  cancel: "cancelled",
  close: "closed",
  collect: "collected",
  complete: "completed",
  confirm: "confirmed",
  decline: "declined",
  drop: "dropped",
  finish: "finished",
  issue: "issued",
  keep: "kept",
  lose: "lost",
  make: "made",
  mark: "marked",
  match: "matched",
  move: "moved",
  pause: "paused",
  pay: "paid",
  post: "posted",
  publish: "published",
  put: "put",
  record: "recorded",
  reject: "rejected",
  remove: "removed",
  renew: "renewed",
  reopen: "reopened",
  resume: "resumed",
  return: "returned",
  schedule: "scheduled",
  send: "sent",
  ship: "shipped",
  sign: "signed",
  start: "started",
  stop: "stopped",
  take: "took",
  undo: "undid",
  update: "updated",
  void: "voided",
  win: "won",
};
/** "mark paid" once done, "marked paid". Undefined for a company's own word that isn't a verb here. */
export const didWord = (verb: string): string | undefined => {
  const [first = "", ...rest] = verb.split(" ");
  const did = DID[first.toLowerCase()];
  return did === undefined ? undefined : [did, ...rest].join(" ");
};

export const listed = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
export const either = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
/** "Zoya, Dev and 4 others", where there are more names than fit. */
export const counted = (names: ReadonlyArray<string>, most: number, rest = "others") =>
  names.length <= most
    ? listed(names)
    : `${names.slice(0, most - 1).join(", ")} and ${names.length - most + 1} ${rest}`;
export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const typeOf = (c: C, kind: string, name: string): T | undefined =>
  c.kinds[kind]?.values[name]?.node.ty ?? c.kinds[kind]?.fields[name]?.ty;
