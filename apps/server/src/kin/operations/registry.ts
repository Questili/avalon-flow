import { kinRpcAccess, type KinRpcAccess } from "@t3tools/contracts";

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
  /** True when the RPC door skips its own access check because the runner checks it. */
  readonly holdsRpcDoor: boolean;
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
    holdsRpcDoor: true,
    access: accessFromRpc("kin.work.update"),
    mark: "change",
    transactional: true,
  },
  "mail.send": {
    name: "mail.send",
    rpcTag: "kin.connections.sendEdited",
    holdsRpcDoor: true,
    access: accessFromRpc("kin.connections.sendEdited"),
    mark: "sendsMail",
    transactional: true,
  },
  "mail.cancel": {
    name: "mail.cancel",
    rpcTag: undefined,
    holdsRpcDoor: false,
    access: accessFromRpc("kin.connections.sendEdited"),
    mark: "change",
    transactional: true,
  },
  "connection.call": {
    name: "connection.call",
    rpcTag: "kin.connections.list",
    holdsRpcDoor: false,
    access: accessFromRpc("kin.connections.list"),
    mark: "read",
    transactional: false,
  },
  "connections.setToolModes": {
    name: "connections.setToolModes",
    rpcTag: "kin.connections.setToolModes",
    holdsRpcDoor: false,
    access: accessFromRpc("kin.connections.setToolModes"),
    mark: "changesAccess",
    transactional: true,
    humanOnly: true,
  },
  "connections.toolLapsed": {
    name: "connections.toolLapsed",
    rpcTag: undefined,
    holdsRpcDoor: false,
    access: "system",
    mark: "changesAccess",
    transactional: true,
  },
  "connections.carryToolChoice": {
    name: "connections.carryToolChoice",
    rpcTag: undefined,
    holdsRpcDoor: false,
    access: "system",
    mark: "changesAccess",
    transactional: true,
  },
  "schedule.fire": {
    name: "schedule.fire",
    rpcTag: undefined,
    holdsRpcDoor: false,
    access: "system",
    mark: "change",
    transactional: true,
  },
  "watches.again": {
    name: "watches.again",
    rpcTag: "kin.watches.again",
    holdsRpcDoor: true,
    access: accessFromRpc("kin.watches.again"),
    mark: "change",
    transactional: true,
  },
} as const satisfies Record<
  string,
  Omit<OperationRegistryEntry, "name"> & { readonly name: string }
>;

export type OperationName = keyof typeof OPERATION_REGISTRY;

/** Money leaving, mail leaving, and unjudged tools wait for a person's tap on a sealed card. */
export const requiresTap = (mark: OperationMark): boolean =>
  mark === "sendsMoney" || mark === "sendsMail" || mark === "unknown";

/** RPC tags whose access check lives in the runner, so the RPC door does not check twice. */
export const RUNNER_HELD_RPCS: ReadonlySet<string> = new Set(
  Object.values(OPERATION_REGISTRY).flatMap((entry) =>
    entry.holdsRpcDoor && entry.rpcTag !== undefined ? [entry.rpcTag] : [],
  ),
);
