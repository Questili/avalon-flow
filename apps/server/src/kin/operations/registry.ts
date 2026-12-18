import { kinHandoverAccess, kinRpcAccess, type KinRpcAccess } from "@t3tools/contracts";

export type OperationMark =
  | "read"
  | "change"
  | "sendsMoney"
  | "sendsMail"
  | "changesAccess"
  | "irreversibleDelete"
  | "unknown";

export type OperationAccess = KinRpcAccess | "system";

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

const accessFromRpc = (tag: string): KinRpcAccess => {
  const level = kinRpcAccess(tag);
  if (level === undefined) throw new Error(`Missing KIN_RPC_ACCESS entry for ${tag}`);
  return level;
};

export const OPERATION_REGISTRY = {
  "work.update": {
    name: "work.update",
    rpcTag: "kin.work.update",
    access: accessFromRpc("kin.work.update"),
    mark: "change",
    transactional: true,
  },
  "mail.send": {
    name: "mail.send",
    rpcTag: "kin.connections.sendEdited",
    access: accessFromRpc("kin.connections.sendEdited"),
    mark: "sendsMail",
    transactional: true,
  },
  "mail.cancel": {
    name: "mail.cancel",
    rpcTag: undefined,
    access: accessFromRpc("kin.connections.sendEdited"),
    mark: "change",
    transactional: true,
  },
  "connection.call": {
    name: "connection.call",
    rpcTag: "kin.connections.list",
    // Calling a tool has its own marks and mailbox checks. Managing connections grants neither.
    access: "owner_level",
    mark: "read",
    transactional: false,
  },
  "connections.setToolModes": {
    name: "connections.setToolModes",
    rpcTag: "kin.connections.setToolModes",
    access: accessFromRpc("kin.connections.setToolModes"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.setToolAudience": {
    name: "connections.setToolAudience",
    rpcTag: "kin.connections.setToolAudience",
    access: accessFromRpc("kin.connections.setToolAudience"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.setTeammatesAllowed": {
    name: "connections.setTeammatesAllowed",
    rpcTag: "kin.connections.setTeammatesAllowed",
    access: accessFromRpc("kin.connections.setTeammatesAllowed"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.keyReplaced": {
    name: "connections.keyReplaced",
    rpcTag: "kin.connections.setKey",
    access: accessFromRpc("kin.connections.setKey"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  // A person's own key connection: added, switched or removed by them, or by the owner level.
  "connections.ownAdded": {
    name: "connections.ownAdded",
    rpcTag: "kin.connections.mineAdd",
    access: accessFromRpc("kin.connections.mineAdd"),
    mark: "changesAccess",
    transactional: true,
  },
  "connections.ownRemoved": {
    name: "connections.ownRemoved",
    rpcTag: "kin.connections.mineRemove",
    access: accessFromRpc("kin.connections.mineRemove"),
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
  // An owner hands a teammate one of the owner's things, or takes it back (`KinHandovers`).
  "handovers.give": {
    name: "handovers.give",
    rpcTag: "kin.handovers.give",
    access: accessFromRpc("kin.handovers.give"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "handovers.takeBack": {
    name: "handovers.takeBack",
    rpcTag: "kin.handovers.takeBack",
    access: accessFromRpc("kin.handovers.takeBack"),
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
  "watches.again": {
    name: "watches.again",
    rpcTag: "kin.watches.again",
    access: accessFromRpc("kin.watches.again"),
    mark: "change",
    transactional: true,
  },
  // A space's rows go through the list's own writer, which applies each person's finer rules.
  "record.add": {
    name: "record.add",
    rpcTag: "kin.spaces.change",
    access: accessFromRpc("kin.spaces.change"),
    mark: "change",
    transactional: true,
  },
  "record.edit": {
    name: "record.edit",
    rpcTag: "kin.spaces.change",
    access: accessFromRpc("kin.spaces.change"),
    mark: "change",
    transactional: true,
  },
  /** A deal moved between stages, through its own mover, which checks who may. */
  "deals.move": {
    name: "deals.move",
    rpcTag: "kin.spaces.change",
    access: accessFromRpc("kin.spaces.change"),
    mark: "change",
    transactional: true,
  },
  /** A person's own definition of a space; it never changes what anyone else sees. */
  "space.shape": {
    name: "space.shape",
    rpcTag: "kin.spaces.shape",
    access: accessFromRpc("kin.spaces.shape"),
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
    rpcTag: "kin.widgets.act",
    access: kinHandoverAccess("connections"),
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  "money.confirm": {
    name: "money.confirm",
    rpcTag: "kin.widgets.act",
    access: "owner_level",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  /** A money card whose action is handed over with the books (`CARD_HANDOVERS`). */
  "money.books": {
    name: "money.books",
    rpcTag: "kin.widgets.act",
    access: "handover:books",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  /** A cost its own payer confirms on their card, owner or teammate (`owedExpense.ts`). */
  "money.own_expense": {
    name: "money.own_expense",
    rpcTag: "kin.widgets.act",
    access: "person",
    mark: "change",
    transactional: true,
    humanOnly: true,
  },
  "bills.keep": {
    name: "bills.keep",
    rpcTag: "kin.bills.keepRead",
    access: accessFromRpc("kin.bills.keepRead"),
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
