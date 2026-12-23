import {
  type AvalonSpaceBody,
  type AvalonSpaceList,
  avalonSpaceRegisterId,
  type AvalonRecordKey,
  type AvalonSpaceListBlock,
} from "@t3tools/contracts";

import { spaceEntryOpens } from "./avalonSpaceEntry.ts";
import { avalonIsDealKey } from "./avalonDeals.ts";
import { avalonWorkEntryKind } from "./avalonWork.ts";

/** Where a record's own home lives, as a message link or search hit opens it. */
export type AvalonSpaceRowRecordKind = "task" | "entry" | "client" | "project" | "deal";

export type AvalonSpaceRowOpen =
  | { readonly _tag: "page"; readonly page: string; readonly key: AvalonRecordKey }
  | {
      readonly _tag: "record";
      readonly kind: AvalonSpaceRowRecordKind;
      readonly key: AvalonRecordKey;
    };

/** The record homes this reader may reach; one they can't leaves the row without a way in. */
export interface AvalonSpaceRowReach {
  /** Owner level, Clients on, or a lead (`useAvalonOpensClients`). */
  readonly clients: boolean;
  /** Owner level or Money on. */
  readonly money: boolean;
  /** The Deals section is on. */
  readonly deals: boolean;
}

/**
 * Where tapping a Space list's row goes: the block's own record page when it names one, else the
 * record's existing home when the reader may reach it, else nowhere.
 */
export function avalonSpaceRowOpen(
  block: Pick<AvalonSpaceListBlock, "opens" | "source">,
  key: AvalonRecordKey,
  reach: AvalonSpaceRowReach,
): AvalonSpaceRowOpen | null {
  if (block.opens !== undefined) return { _tag: "page", page: block.opens, key };
  const record = (kind: AvalonSpaceRowRecordKind, may = true): AvalonSpaceRowOpen | null =>
    may ? { _tag: "record", kind, key } : null;
  const list = block.source.list;
  if (list === "deals" || avalonIsDealKey(key)) return record("deal", reach.deals);
  if (list === "clients") return record("client", reach.clients);
  if (list === "projects") return record("project");
  if (list !== "work" && list !== "invoices" && avalonSpaceRegisterId(list) === null) return null;
  switch (avalonWorkEntryKind(key).place) {
    case "Tasks":
    case "Lists":
      return record("task");
    case "Money":
      return record("entry", reach.money);
    default:
      return null;
  }
}

/**
 * The Space that owns a record now, as a link or notice opens it: a task in Tasks, a client in
 * Clients, a project in Projects, a deal in Prospects. Null for what no Space draws (a money entry,
 * a doc), and for clients and projects while Clients is off, whose record says so.
 */
export function avalonRecordSpace(
  kind: AvalonSpaceRowRecordKind | "doc",
  key: AvalonRecordKey,
  clientsOff: boolean,
): string | null {
  if (kind === "deal" || ((kind === "task" || kind === "entry") && avalonIsDealKey(key)))
    return "prospects";
  switch (kind) {
    case "task":
    case "entry":
      return avalonWorkEntryKind(key).noun === "task" ? "tasks" : null;
    case "client":
      return clientsOff ? null : "clients";
    case "project":
      return clientsOff ? null : "projects";
    case "doc":
      return null;
  }
}

/**
 * The wanted Space when this viewer has it: undefined until the host says which they have (and,
 * for Clients, whether they see every client); null for a Space missing, archived, or Clients
 * for someone who doesn't, so the record keeps its own way in.
 */
export function avalonRecordSpaceReached<Want extends { readonly space: string }>(
  want: Want,
  spaces: ReadonlyArray<{ readonly id: string; readonly archived?: boolean | undefined }> | null,
  seesClients: boolean | null,
): Want | null | undefined {
  if (!spaces || (want.space === "clients" && seesClients === null)) return undefined;
  if (want.space === "clients" && !seesClients) return null;
  return spaces.some((space) => space.id === want.space && !space.archived) ? want : null;
}

/** Follow an existing record page on this Space, else let the normal record opener check reach. */
export function avalonSpaceLinkBlock(body: AvalonSpaceBody, list: AvalonSpaceList) {
  const opens = spaceEntryOpens(body, list);
  return { source: { list }, ...(opens ? { opens } : {}) };
}
