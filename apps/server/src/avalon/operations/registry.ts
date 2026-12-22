import { avalonHandoverAccess, avalonRpcAccess, type AvalonRpcAccess } from "@t3tools/contracts";

export type OperationMark =
  | "read"
  | "change"
  | "sendsMoney"
  | "sendsMail"
  | "changesAccess"
  | "irreversibleDelete"
  | "unknown";

export type OperationAccess = AvalonRpcAccess | "system";

export interface OperationRegistryEntry {
  readonly name: OperationName;
  readonly rpcTag: string | undefined;
  readonly access: OperationAccess;
  readonly mark: OperationMark;
  /** Local writes commit their operations row in the same SQLite transaction as the work. */
  readonly transactional: boolean;
  /** True when only an interactive human session (never an agent or programmatic key) may run it. */
  readonly humanOnly?: boolean;
}

const accessFromRpc = (tag: string): AvalonRpcAccess => {
  const level = avalonRpcAccess(tag);
  if (level === undefined) throw new Error(`Missing AVALON_RPC_ACCESS entry for ${tag}`);
  return level;
};

export const OPERATION_REGISTRY = {
  "work.update": {
    name: "work.update",
    rpcTag: "avalon.work.update",
    access: accessFromRpc("avalon.work.update"),
    mark: "change",
    transactional: true,
  },
  "mail.send": {
    name: "mail.send",
    rpcTag: "avalon.connections.sendEdited",
    access: accessFromRpc("avalon.connections.sendEdited"),
    mark: "sendsMail",
    transactional: true,
  },
  "mail.cancel": {
    name: "mail.cancel",
    rpcTag: undefined,
    access: accessFromRpc("avalon.connections.sendEdited"),
    mark: "change",
    transactional: true,
  },
  "connection.call": {
    name: "connection.call",
    rpcTag: "avalon.connections.list",
    // Calling a tool has its own marks and mailbox checks. Managing connections grants neither.
    access: "owner_level",
    mark: "read",
    transactional: false,
  },
  "connections.setToolModes": {
    name: "connections.setToolModes",
    rpcTag: "avalon.connections.setToolModes",
    access: accessFromRpc("avalon.connections.setToolModes"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.setToolAudience": {
    name: "connections.setToolAudience",
    rpcTag: "avalon.connections.setToolAudience",
    access: accessFromRpc("avalon.connections.setToolAudience"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.setTeammatesAllowed": {
    name: "connections.setTeammatesAllowed",
    rpcTag: "avalon.connections.setTeammatesAllowed",
    access: accessFromRpc("avalon.connections.setTeammatesAllowed"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.keyReplaced": {
    name: "connections.keyReplaced",
    rpcTag: "avalon.connections.setKey",
    access: accessFromRpc("avalon.connections.setKey"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  // A person's own key connection: added, switched or removed by them, or by the owner level.
  "connections.ownAdded": {
    name: "connections.ownAdded",
    rpcTag: "avalon.connections.mineAdd",
    access: accessFromRpc("avalon.connections.mineAdd"),
    mark: "changesAccess",
    transactional: true,
  },
  "connections.ownRemoved": {
    name: "connections.ownRemoved",
    rpcTag: "avalon.connections.mineRemove",
    access: accessFromRpc("avalon.connections.mineRemove"),
    mark: "changesAccess",
    transactional: true,
  },
  "connections.toolLapsed": {
    name: "connections.toolLapsed",
    rpcTag: undefined,
    access: "system",
    mark: "changesAccess",
    transactional: true,
  },
  "connections.carryToolChoice": {
    name: "connections.carryToolChoice",
    rpcTag: undefined,
    access: "system",
    mark: "changesAccess",
    transactional: true,
  },
  // An owner hands a teammate one of the owner's things, or takes it back (`AvalonHandovers`).
  "handovers.give": {
    name: "handovers.give",
    rpcTag: "avalon.handovers.give",
    access: accessFromRpc("avalon.handovers.give"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "handovers.takeBack": {
    name: "handovers.takeBack",
    rpcTag: "avalon.handovers.takeBack",
    access: accessFromRpc("avalon.handovers.takeBack"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "schedule.fire": {
    name: "schedule.fire",
    rpcTag: undefined,
    access: "system",
    mark: "change",
    transactional: true,
  },
  // A space's rows go through the list's own writer, which applies each person's finer rules.
  "record.add": {
    name: "record.add",
    rpcTag: "avalon.spaces.change",
    access: accessFromRpc("avalon.spaces.change"),
    mark: "change",
    transactional: true,
  },
  "record.edit": {
    name: "record.edit",
    rpcTag: "avalon.spaces.change",
    access: accessFromRpc("avalon.spaces.change"),
    mark: "change",
    transactional: true,
  },
  /** A deal moved between stages, through its own mover, which checks who may. */
  "deals.move": {
    name: "deals.move",
    rpcTag: "avalon.spaces.change",
    access: accessFromRpc("avalon.spaces.change"),
    mark: "change",
    transactional: true,
  },
  /** A person's own definition of a space; it never changes what anyone else sees. */
  "space.shape": {
    name: "space.shape",
    rpcTag: "avalon.spaces.shape",
    access: accessFromRpc("avalon.spaces.shape"),
    mark: "change",
    transactional: true,
  },
  /**
   * A person's go-ahead on a card whose payload the server sealed and holds itself (a week of
   * posts, a money plan, a batch of bills): its own state machine keeps the hold, and this records
   * what ran, sealed by `payloadHashOf`. The recorded operation names the card's own action.
   */
  "social.confirm": {
    name: "social.confirm",
    rpcTag: "avalon.widgets.act",
    access: avalonHandoverAccess("connections"),
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  "money.confirm": {
    name: "money.confirm",
    rpcTag: "avalon.widgets.act",
    access: "owner_level",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  /** A money card whose action is handed over with the books (`CARD_HANDOVERS`). */
  "money.books": {
    name: "money.books",
    rpcTag: "avalon.widgets.act",
    access: "handover:books",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  /** A cost its own payer confirms on their card, owner or teammate (`owedExpense.ts`). */
  "money.own_expense": {
    name: "money.own_expense",
    rpcTag: "avalon.widgets.act",
    access: "person",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  "bills.keep": {
    name: "bills.keep",
    rpcTag: "avalon.bills.keepRead",
    access: accessFromRpc("avalon.bills.keepRead"),
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
} as const satisfies Record<
  string,
  Omit<OperationRegistryEntry, "name"> & { readonly name: string }
>;

export type OperationName = keyof typeof OPERATION_REGISTRY;

/** Money leaving, mail leaving, and unjudged tools wait for a person's tap on a sealed card. */
export const requiresTap = (mark: OperationMark): boolean =>
  mark === "sendsMoney" || mark === "sendsMail" || mark === "unknown";

/** A connected service's tool that changes access or deletes for good waits too, in any mode. */
export const toolRequiresTap = (mark: OperationMark): boolean =>
  requiresTap(mark) || mark === "changesAccess" || mark === "irreversibleDelete";
