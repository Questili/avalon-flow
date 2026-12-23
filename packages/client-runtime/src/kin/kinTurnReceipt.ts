import type { KinTurnChange, KinTurnChanges } from "@t3tools/contracts";

/** How many entries the line names before "and N more". */
const NAMED = 2;
const TITLE_MAX = 40;

const receiptLabel = (item: Pick<KinTurnChange, "key" | "title">) => {
  const title = item.title.trim();
  if (title === "") return item.key;
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title;
};

/**
 * The quiet line under an agent's reply: "Changed Draft the brochure and 1 more" ("Added" when all are new), naming by
 * their human titles instead of raw internal keys. Null when the turn changed nothing, or for a
 * reply from an older host, which has no receipt.
 */
export const KIN_TURN_RECEIPT_LABEL = "What this reply changed";
export const kinTurnReceiptOpen = (line: string) => `${line}. Show the changes`;

export function kinTurnReceiptLine(turn: KinTurnChanges | undefined): string | null {
  if (turn === undefined || turn.count === 0) return null;
  const seen = new Set<string>();
  const namedKeys: Array<string> = [];
  const namedLabels: Array<string> = [];
  for (const item of turn.items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    namedKeys.push(item.key);
    namedLabels.push(receiptLabel(item));
    if (namedKeys.length >= NAMED) break;
  }
  const rest = turn.count - turn.items.filter((item) => namedKeys.includes(item.key)).length;
  const list = namedLabels.join(rest === 0 ? " and " : ", ");
  const did =
    turn.more === 0 && turn.items.every((item) => item.what === "created") ? "Added" : "Changed";
  return rest === 0 ? `${did} ${list}` : `${did} ${list} and ${rest} more`;
}

export type KinTurnReceiptUndo = "undo" | "undone" | "none";

export interface KinTurnReceiptRow {
  readonly id: string;
  readonly key: string;
  readonly kind: KinTurnChange["kind"];
  readonly space: string | undefined;
  readonly title: string;
  readonly what: string;
  /** `undo` offers Undo (`kin.lead.undoChange` with `change`); `undone` says it was put back. */
  readonly undo: KinTurnReceiptUndo;
  readonly change: KinTurnChange["change"];
}

/** The list the line opens, oldest first, with what is not listed as a last line of its own. */
export function kinTurnReceiptRows(turn: KinTurnChanges | undefined): {
  readonly rows: ReadonlyArray<KinTurnReceiptRow>;
  readonly more: string | null;
} {
  if (turn === undefined) return { rows: [], more: null };
  return {
    rows: turn.items.map((item) => ({
      id: `${item.change.agentId}:${item.change.seq}`,
      key: item.key,
      kind: item.kind,
      space: item.space,
      title: item.title,
      what: item.what,
      undo: item.undone ? "undone" : item.undoable ? "undo" : "none",
      change: item.change,
    })),
    more: turn.more === 0 ? null : `${turn.more} more ${turn.more === 1 ? "change" : "changes"}`,
  };
}
