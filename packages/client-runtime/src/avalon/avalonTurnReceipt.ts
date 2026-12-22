import type {
  AvalonMessageLink,
  AvalonMessageLinkTarget,
  AvalonTurnChange,
  AvalonTurnChanges,
} from "@t3tools/contracts";

/** How many entries the line names before "and N more". */
const NAMED = 2;
const TITLE_MAX = 40;

const receiptLabel = (item: Pick<AvalonTurnChange, "key" | "title">) => {
  const title = item.title.trim();
  if (title === "") return item.key;
  return title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}…` : title;
};

/**
 * The quiet line under an agent's reply: "Changed Draft the brochure and 1 more", naming entries by
 * their human titles instead of raw internal keys. Null when the turn changed nothing, or for a
 * reply from an older host, which has no receipt.
 */
export const AVALON_TURN_RECEIPT_LABEL = "What this reply changed";
export const avalonTurnReceiptOpen = (line: string) => `${line}. Show the changes`;

export function avalonTurnReceiptLine(turn: AvalonTurnChanges | undefined): string | null {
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
  return rest === 0 ? `Changed ${list}` : `Changed ${list} and ${rest} more`;
}

export type AvalonTurnReceiptUndo = "undo" | "undone" | "none";

export interface AvalonTurnReceiptRow {
  readonly id: string;
  readonly key: string;
  readonly kind: AvalonTurnChange["kind"];
  /** A contact's client, whose page it opens on. */
  readonly party?: string;
  readonly title: string;
  readonly what: string;
  /** `undo` offers Undo (`avalon.lead.undoChange` with `change`); `undone` says it was put back. */
  readonly undo: AvalonTurnReceiptUndo;
  readonly change: AvalonTurnChange["change"];
}

/** The list the line opens, oldest first, with what is not listed as a last line of its own. */
export function avalonTurnReceiptRows(turn: AvalonTurnChanges | undefined): {
  readonly rows: ReadonlyArray<AvalonTurnReceiptRow>;
  readonly more: string | null;
} {
  if (turn === undefined) return { rows: [], more: null };
  return {
    rows: turn.items.map((item) => ({
      id: `${item.change.agentId}:${item.change.seq}`,
      key: item.key,
      kind: item.kind,
      ...(item.party === undefined ? {} : { party: item.party }),
      title: item.title,
      what: item.what,
      undo: item.undone ? "undone" : item.undoable ? "undo" : "none",
      change: item.change,
    })),
    more: turn.more === 0 ? null : `${turn.more} more ${turn.more === 1 ? "change" : "changes"}`,
  };
}

/**
 * Where a row opens: a contact on its client's page, else the kind the change carries, else the
 * reply's own link to that key; an entry neither names (an older host) opens in the task sheet, as
 * attention rows do.
 */
export function avalonTurnReceiptTarget(
  row: Pick<AvalonTurnChange, "key" | "kind" | "party">,
  links: ReadonlyArray<AvalonMessageLink> | undefined,
): Extract<AvalonMessageLinkTarget, { readonly _tag: "record" }> {
  if (row.party !== undefined) return { _tag: "record", key: row.party, kind: "client" };
  if (row.kind !== undefined) return { _tag: "record", key: row.key, kind: row.kind };
  for (const link of links ?? [])
    if (link.to._tag === "record" && link.to.key === row.key) return link.to;
  return { _tag: "record", key: row.key, kind: "task" };
}
