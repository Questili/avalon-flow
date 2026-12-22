import {
  EnvironmentAuthorizationError,
  AvalonChatError,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OAuthVault } from "../connections/OAuthVault.ts";
import { sha256Hex } from "../shortHash.ts";
import { Operations, type OperationCaller } from "./Operations.ts";
import { OPERATION_REGISTRY, requiresTap, type OperationName } from "./registry.ts";

/**
 * One governed action: the operation it runs as, and what binds a proposal of it. `execute` runs
 * only through `Operations.run`, on the exact payload the proposal sealed.
 */
export interface GatewayAction<P, A, E = never, R = never> {
  readonly name: OperationName;
  /** Recorded operation, when narrower than the registry entry (e.g. `mcp:<conn>/<tool>`). */
  readonly operation?: string | undefined;
  /** The connection whose signed-in account this runs as, if any. */
  readonly connectionOf?: ((payload: P) => string | null) | undefined;
  /** Where the proposal belongs (a chat, a project); a confirm in another scope is refused. */
  readonly scopeOf?: ((payload: P) => string | null) | undefined;
  readonly targetOf?: ((payload: P) => string | null) | undefined;
  /** Holds for a person's tap even when the operation's mark does not. */
  readonly forceHold?: ((payload: P) => boolean) | undefined;
  readonly execute: (payload: P) => Effect.Effect<A, E, R>;
}

/** What a held proposal is bound to. Small by design: never the payload itself. */
const Seal = Schema.Struct({
  gateway: Schema.Literal(1),
  payloadHash: Schema.String,
  credentialGen: Schema.NullOr(Schema.Number),
  /** The account the card showed; a different account on the same generation is refused too. */
  accountLabel: Schema.NullOr(Schema.String),
  connectionId: Schema.NullOr(Schema.String),
  scopeId: Schema.NullOr(Schema.String),
});
type Seal = typeof Seal.Type;
const decodeSeal = Schema.decodeUnknownOption(Schema.fromJsonString(Seal));

export type ProposeOutcome<A> =
  | { readonly _tag: "done"; readonly opId: string; readonly value: A }
  | { readonly _tag: "held"; readonly opId: string; readonly payloadHash: string };

export type ConfirmOutcome<A> =
  | { readonly _tag: "done"; readonly opId: string; readonly value: A }
  /** Already confirmed or cancelled: how it ended, never a second run. */
  | {
      readonly _tag: "settled";
      readonly opId: string;
      readonly status: "ok" | "refused" | "error";
      readonly error: string | null;
    }
  /** Another confirm claimed it and has not finished. */
  | { readonly _tag: "pending"; readonly opId: string };

export interface ConfirmInput<P> {
  readonly opId: string;
  /** The payload to run, as the confirming screen holds it. */
  readonly payload: P;
  /** The hash the person was shown. */
  readonly expectedPayloadHash: string;
}

const notSealable = (what: string) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: `That action's details can't be sealed (${what}), so nothing was proposed.`,
  });

class NotJson {
  readonly what: string;
  constructor(what: string) {
    this.what = what;
  }
}

const isPlainObject = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Strict canonical JSON: keys sorted at every depth, `undefined` properties left out as
 * `JSON.stringify` does, `toJSON` honoured, and anything JSON can't carry faithfully refused
 * rather than flattened, so two different payloads never share a hash.
 */
const canonicalJson = (value: unknown, key: string, stack: Set<object>): string => {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) throw new NotJson(String(value));
      return JSON.stringify(value);
    case "object":
      break;
    default:
      throw new NotJson(typeof value);
  }
  const node: object = value;
  if (stack.has(node)) throw new NotJson("circular");
  stack.add(node);
  try {
    const toJSON = (node as { readonly toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return canonicalJson(toJSON.call(node, key), key, stack);
    if (Array.isArray(node)) {
      const items: Array<string> = [];
      for (let index = 0; index < node.length; index++)
        items.push(canonicalJson(node[index], String(index), stack));
      return `[${items.join(",")}]`;
    }
    if (!isPlainObject(node)) throw new NotJson(node.constructor?.name ?? "object");
    const record = node as Record<string, unknown>;
    const fields = Object.keys(record)
      .filter((name) => record[name] !== undefined)
      .toSorted()
      .map((name) => `${JSON.stringify(name)}:${canonicalJson(record[name], name, stack)}`);
    return `{${fields.join(",")}}`;
  } finally {
    stack.delete(node);
  }
};

/** SHA-256 of the payload's canonical JSON; a payload JSON can't carry faithfully is refused. */
export const payloadHashOf = (payload: unknown): Effect.Effect<string, AvalonChatError> =>
  Effect.try({
    try: () => sha256Hex(canonicalJson(payload, "", new Set())),
    catch: (error) =>
      notSealable(
        error instanceof NotJson
          ? error.what
          : error instanceof RangeError
            ? "too deep"
            : "unreadable",
      ),
  });

/**
 * Whether the action's work runs in the operation's own SQLite transaction. Work that leaves
 * Avalon Flow (mail, money, an unjudged tool) never does: one write transaction held across a
 * network call would stall every other write.
 */
const inTransaction = (name: OperationName) => {
  const entry = OPERATION_REGISTRY[name];
  return entry.transactional && !requiresTap(entry.mark);
};

const operationOf = (action: {
  readonly name: OperationName;
  readonly operation?: string | undefined;
}) => action.operation ?? OPERATION_REGISTRY[action.name].name;

const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const changed = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isChatError = Schema.is(AvalonChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);

const isRefusal = (error: unknown): boolean =>
  (isChatError(error) && error.reason !== "unavailable") || isAuthError(error);

const errorText = (error: unknown): string =>
  isChatError(error) || error instanceof Error ? error.message : String(error);

export class ActionGateway extends Context.Service<
  ActionGateway,
  {
    readonly propose: <P, A, E, R>(
      caller: OperationCaller,
      action: GatewayAction<P, A, E, R>,
      payload: P,
    ) => Effect.Effect<ProposeOutcome<A>, E | AvalonChatError | EnvironmentAuthorizationError, R>;
    readonly confirm: <P, A, E, R>(
      caller: OperationCaller,
      action: GatewayAction<P, A, E, R>,
      input: ConfirmInput<P>,
    ) => Effect.Effect<ConfirmOutcome<A>, E | AvalonChatError | EnvironmentAuthorizationError, R>;
    readonly cancel: <P, A, E, R>(
      caller: OperationCaller,
      action: GatewayAction<P, A, E, R>,
      input: { readonly opId: string },
    ) => Effect.Effect<void, AvalonChatError | EnvironmentAuthorizationError>;
  }
>()("t3/avalon/operations/ActionGateway") {}

type HeldRow = {
  readonly operation: string;
  readonly status: "ok" | "held" | "refused" | "error";
  readonly tappedBy: string | null;
  readonly argsJson: string | null;
  readonly error: string | null;
};

/** The person tapping, when this is a person's own tap and not a coding-agent key. */
const personTapper = (caller: OperationCaller) =>
  caller.actor.kind === "person" &&
  caller.tappedBy === caller.actor.personId &&
  !caller.via.startsWith("key:")
    ? caller.actor.personId
    : undefined;

const STOPPED = "Stopped before it finished.";
const BROKE = "Something went wrong while it ran.";

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const operations = yield* Operations;
  const vault = yield* OAuthVault;

  const readRow = (orgId: AvalonOrgId, opId: string) =>
    sql<HeldRow>`SELECT operation, status, tapped_by AS "tappedBy", args_json AS "argsJson", error
      FROM avalon_operations WHERE org_id = ${orgId} AND op_id = ${opId}`.pipe(
      Effect.map(([row]) => row),
      Effect.orDie,
    );

  /** One claimer wins: the held row takes its tapper exactly once. */
  const claim = (orgId: AvalonOrgId, opId: string, by: string) =>
    sql<{ opId: string }>`UPDATE avalon_operations SET tapped_by = ${by}
      WHERE org_id = ${orgId} AND op_id = ${opId} AND status = 'held' AND tapped_by IS NULL
      RETURNING op_id AS "opId"`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    );

  const gone = () =>
    new AvalonChatError({ reason: "not_found", message: "That proposal is gone." });

  const settledOf = (opId: string, row: HeldRow): ConfirmOutcome<never> =>
    row.status === "held"
      ? { _tag: "pending", opId }
      : { _tag: "settled", opId, status: row.status, error: row.error };

  const sealedRow = Effect.fnUntraced(function* (orgId: AvalonOrgId, opId: string) {
    const row = yield* readRow(orgId, opId);
    const seal = row === undefined ? Option.none<Seal>() : decodeSeal(row.argsJson);
    if (row === undefined || Option.isNone(seal)) return yield* gone();
    return { row, seal: seal.value };
  });

  const propose = Effect.fn("ActionGateway.propose")(function* <P, A, E, R>(
    caller: OperationCaller,
    action: GatewayAction<P, A, E, R>,
    payload: P,
  ) {
    // A proposal is always new, so it never settles an existing row through `opId`; and a
    // coding-agent key is never a person's tap, so it can't skip the hold by claiming one.
    const proposer: OperationCaller = {
      ...caller,
      opId: undefined,
      tappedBy: caller.via.startsWith("key:") ? undefined : caller.tappedBy,
    };
    const payloadHash = yield* payloadHashOf(payload);
    const connectionId = action.connectionOf?.(payload) ?? null;
    const target = action.targetOf?.(payload) ?? connectionId;
    // Before the connection is looked up, so a caller who may not act learns nothing about it.
    yield* operations.checkAccess(action.name, proposer, {
      operation: action.operation,
      target,
    });
    const shown =
      connectionId === null ? null : yield* vault.shownAccount(proposer.orgId, connectionId);
    const seal: Seal = {
      gateway: 1,
      payloadHash,
      credentialGen: shown?.signInGen ?? null,
      accountLabel: shown?.accountLabel ?? null,
      connectionId,
      scopeId: action.scopeOf?.(payload) ?? null,
    };
    const outcome = yield* operations.run(action.name, proposer, {
      operation: action.operation,
      target,
      args: seal,
      forceHold: action.forceHold?.(payload) === true,
      outside: !inTransaction(action.name),
      onHold: () =>
        Effect.succeed({
          opId: `op_${SecureRandom.uuidV4Unsafe()}`,
          value: undefined,
        }),
      execute: () => action.execute(payload),
    });
    return outcome._tag === "held"
      ? ({ _tag: "held", opId: outcome.opId, payloadHash } as const)
      : ({ _tag: "done", opId: outcome.opId, value: outcome.value } as const);
  });

  const confirm = Effect.fn("ActionGateway.confirm")(function* <P, A, E, R>(
    caller: OperationCaller,
    action: GatewayAction<P, A, E, R>,
    input: ConfirmInput<P>,
  ): Effect.fn.Return<ConfirmOutcome<A>, E | AvalonChatError | EnvironmentAuthorizationError, R> {
    const { orgId } = caller;
    const tapper = personTapper(caller);
    if (tapper === undefined)
      return yield* refuse("Only a person tapping Confirm on the card can run that.");

    const { row, seal } = yield* sealedRow(orgId, input.opId);
    // Before anything about the proposal is compared or used up. Without `opId`, so a refusal is
    // its own audit row instead of colliding with the held one.
    yield* operations.checkAccess(
      action.name,
      { ...caller, opId: undefined },
      {
        operation: row.operation,
        target: seal.connectionId ?? input.opId,
      },
    );
    if (row.operation !== operationOf(action))
      return yield* changed("That proposal is for another action.");
    if (row.status !== "held" || row.tappedBy !== null) return settledOf(input.opId, row);

    const hash = yield* payloadHashOf(input.payload);
    if (hash !== seal.payloadHash || input.expectedPayloadHash !== seal.payloadHash)
      return yield* changed("What this would do changed since it was shown, so nothing ran.");
    if ((action.connectionOf?.(input.payload) ?? null) !== seal.connectionId)
      return yield* changed("What this would do changed since it was shown, so nothing ran.");
    if ((action.scopeOf?.(input.payload) ?? null) !== seal.scopeId)
      return yield* changed("That proposal belongs somewhere else.");

    const transactional = inTransaction(action.name);
    const settle = (status: "ok" | "refused" | "error", error: string | null) =>
      operations.settleHeld({ orgId, opId: input.opId, status, tappedBy: tapper, error });

    const execute = Effect.gen(function* () {
      // SentFromShownAccount: checked after the claim, so a sign-in after this can't slip between.
      if (seal.connectionId !== null && seal.credentialGen !== null)
        yield* vault.verifyGeneration(
          orgId,
          seal.connectionId,
          seal.credentialGen,
          seal.accountLabel,
        );
      const outcome = yield* operations.run(
        action.name,
        { ...caller, opId: input.opId, tappedBy: tapper },
        {
          operation: action.operation,
          target: action.targetOf?.(input.payload) ?? seal.connectionId,
          args: seal,
          // A transactional write settles its held row in its own transaction; an outside call
          // has none, so its row is sealed below.
          writeRow: transactional,
          outside: !transactional,
          execute: () => action.execute(input.payload),
        },
      );
      if (outcome._tag === "held") return yield* changed("That proposal is still waiting.");
      return outcome.value;
    });

    // The claim and the settling exit are installed together: once claimed, every ending
    // (success, failure, defect or interrupt) settles the row and writes its audit entry.
    const ran = yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (!(yield* claim(orgId, input.opId, tapper))) {
          const now = yield* readRow(orgId, input.opId);
          return now === undefined ? yield* gone() : settledOf(input.opId, now);
        }
        const value = yield* restore(execute).pipe(
          Effect.onExit((exit) => {
            if (Exit.isSuccess(exit)) return transactional ? Effect.void : settle("ok", null);
            const failure = Cause.findErrorOption(exit.cause);
            if (Option.isSome(failure))
              return settle(
                isRefusal(failure.value) ? "refused" : "error",
                errorText(failure.value),
              );
            return settle("error", Cause.hasInterruptsOnly(exit.cause) ? STOPPED : BROKE);
          }),
        );
        return { _tag: "done", opId: input.opId, value } as const;
      }),
    );
    return ran;
  });

  const cancel = Effect.fn("ActionGateway.cancel")(function* <P, A, E, R>(
    caller: OperationCaller,
    action: GatewayAction<P, A, E, R>,
    input: { readonly opId: string },
  ) {
    const { orgId } = caller;
    const tapper = personTapper(caller);
    if (tapper === undefined) return yield* refuse("Only a person can cancel that.");

    const { row, seal } = yield* sealedRow(orgId, input.opId);
    yield* operations.checkAccess(
      action.name,
      { ...caller, opId: undefined },
      {
        operation: row.operation,
        target: seal.connectionId ?? input.opId,
      },
    );
    if (row.operation !== operationOf(action))
      return yield* changed("That proposal is for another action.");
    if (row.status === "held") {
      const cancelled = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          if (!(yield* claim(orgId, input.opId, tapper))) return false;
          yield* operations.settleHeld({
            orgId,
            opId: input.opId,
            status: "refused",
            tappedBy: tapper,
            error: "Cancelled.",
          });
          return true;
        }),
      );
      if (cancelled) return;
    }
    const now = row.status === "held" ? yield* readRow(orgId, input.opId) : row;
    if (now === undefined || now.status === "refused") return;
    return yield* changed(
      now.status === "held" ? "That is already being confirmed." : "That already ran.",
    );
  });

  return ActionGateway.of({ propose, confirm, cancel });
});

/** Needs `Operations`, `OAuthVault` and the SQLite client. */
export const layer = Layer.effect(ActionGateway, make);
