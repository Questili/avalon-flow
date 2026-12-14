import { kinSpaceRegisterId, type KinRecordKey, type KinSpaceListBlock } from "@t3tools/contracts";

import { kinIsDealKey } from "./kinDeals.ts";
import { kinWorkEntryKind } from "./kinWork.ts";

/** Where a record's own home lives, as a message link or search hit opens it. */
export type KinSpaceRowRecordKind = "task" | "entry" | "client" | "project" | "deal";

export type KinSpaceRowOpen =
  | { readonly _tag: "page"; readonly page: string; readonly key: KinRecordKey }
  | { readonly _tag: "record"; readonly kind: KinSpaceRowRecordKind; readonly key: KinRecordKey };

/** The record homes this reader may reach; one they can't leaves the row without a way in. */
export interface KinSpaceRowReach {
  /** Owner level, Clients on, or a lead (`useKinOpensClients`). */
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
export function kinSpaceRowOpen(
  block: Pick<KinSpaceListBlock, "opens" | "source">,
  key: KinRecordKey,
  reach: KinSpaceRowReach,
): KinSpaceRowOpen | null {
  if (block.opens !== undefined) return { _tag: "page", page: block.opens, key };
  const record = (kind: KinSpaceRowRecordKind, may = true): KinSpaceRowOpen | null =>
    may ? { _tag: "record", kind, key } : null;
  const list = block.source.list;
  if (list === "deals" || kinIsDealKey(key)) return record("deal", reach.deals);
  if (list === "clients") return record("client", reach.clients);
  if (list === "projects") return record("project");
  if (list !== "work" && list !== "invoices" && kinSpaceRegisterId(list) === null) return null;
  switch (kinWorkEntryKind(key).place) {
    case "Tasks":
    case "Lists":
      return record("task");
    case "Money":
      return record("entry", reach.money);
    default:
      return null;
  }
}
