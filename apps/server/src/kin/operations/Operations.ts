import {
  AuthKinChatScope,
  EnvironmentAuthorizationError,
  KinChatError,
  authScopeRequiredResponse,
  kinAccessAllows,
  type KinAgentId,
  type KinChatId,
  type KinOrgId,
  type KinPersonId,
  type KinRpcs,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import { CodingAgentTap } from "../work/keyCall.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";

import * as Audit from "../audit/Audit.ts";
import * as KinBlocks from "../blocks/KinBlocks.ts";
import { CONNECTION_LIMITS } from "../connections/limits.ts";
import { effectiveAudience } from "../lead/Audience.ts";
import { accessOf } from "../people/KinAccess.ts";
import { heldHandovers } from "../people/handoverRows.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import {
  OPERATION_REGISTRY,
  requiresTap,
  type OperationMark,
  type OperationName,
} from "./registry.ts";

export type OperationStatus = "ok" | "held" | "refused" | "error";

export type OperationActor =
  | { readonly kind: "person"; readonly personId: KinPersonId }
  | {
      readonly kind: "agent";
      readonly agentId: KinAgentId;
      /** Person backing this turn, when checked against person/owner access rules. */
      readonly personId?: KinPersonId | undefined;
    }
  | { readonly kind: "system"; readonly actorId?: string | undefined };

/**
 * Every call carries its own org, actor, door (`via`), and optional chat/turn context so parallel
 * turns never read ambient state.
 */
export interface OperationCaller {
  readonly orgId: KinOrgId;
  readonly actor: OperationActor;
  readonly via: string;
  readonly chatId?: KinChatId | undefined;
  readonly wakeupId?: string | undefined;
  readonly tappedBy?: KinPersonId | undefined;
  readonly privateTo?: string | null | undefined;
  readonly opId?: string | undefined;
  readonly rpcTag?: (typeof KinRpcs)[number]["_tag"] | undefined;
}

export type OperationRunOutcome<A, H = never> =
  | { readonly _tag: "done"; readonly opId: string; readonly value: A }
  | { readonly _tag: "held"; readonly opId: string; readonly value: H };

export interface OperationRunOptions<A, E, R, H = never> {
  readonly operation?: string | undefined;
  readonly mark?: OperationMark | undefined;
  readonly target?: string | null | undefined;
  readonly args?: unknown;
  /** Where a value it writes came from (a mail, a file, a person's words), and how sure an agent was. */
  readonly source?: string | undefined;
  readonly sure?: number | undefined;
  /** Personal mailbox calls/taps are authorised to that person rather than company owner level. */
  readonly allowPersonalMailbox?: boolean | undefined;
  /** Forces hold-for-tap even when `mark` alone does not require a tap (e.g. owner mode=ask or outside text). */
  readonly forceHold?: boolean | undefined;
  /** Drafts the sealed card when `mark` requires a person's tap and none is present. */
  readonly onHold?: () => Effect.Effect<
    { readonly opId: string; readonly value: H; readonly record?: boolean | undefined },
    E,
    R
  >;
  /** Extra writes committed in the same SQLite transaction as the non-transactional operations row. */
  readonly afterExecuteInTx?: (result: A) => Effect.Effect<void, E | SqlError, R>;
  readonly resultBytes?: (result: A) => number | null;
  readonly statusOf?: (result: A) => "ok" | "error";
  readonly errorOf?: (result: A) => string | null;
  readonly errorTextOf?: (error: E) => string;
  /**
   * Runs `execute` outside any SQLite transaction, even for a transactional entry: its work leaves
   * Avalon Flow. With an existing `caller.opId`, pass `writeRow: false` and seal it with `settleHeld`.
   */
  readonly outside?: boolean | undefined;
  /** When false, skip writing a row on execute (used when a nested tap updates the held row). */
  readonly writeRow?: boolean | undefined;
  /** When `execute` returns a held result itself (e.g. outside-text card draft), record as held. */
  readonly heldOf?: (result: A) => { readonly opId: string } | undefined;
  readonly execute: () => Effect.Effect<A, E, R>;
}

export interface SettleHeldInput {
  readonly orgId: KinOrgId;
  readonly opId: string;
  readonly status: OperationStatus;
  readonly tappedBy?: string | null | undefined;
  readonly resultBytes?: number | null | undefined;
  readonly ms?: number | null | undefined;
  readonly error?: string | null | undefined;
}

export interface RecordOperationInput {
  readonly orgId: KinOrgId;
  readonly opId?: string | undefined;
  readonly operation: string;
  readonly mark: OperationMark;
  readonly actor: OperationActor;
  readonly via: string;
  readonly target?: string | null | undefined;
  readonly status: OperationStatus;
  readonly tappedBy?: string | null | undefined;
  readonly privateTo?: string | null | undefined;
  readonly args?: unknown;
  readonly source?: string | undefined;
  readonly sure?: number | undefined;
  readonly resultBytes?: number | null | undefined;
  readonly ms?: number | null | undefined;
  readonly error?: string | null | undefined;
}

const isChatError = Schema.is(KinChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
const Json = Schema.fromJsonString(Schema.Unknown);
const toJson = Schema.encodeSync(Json);

/** Arguments as stored on `kin_operations`, cut at `argsBytes` of UTF-8 on a character boundary. */
const keptOperationArgs = (args: unknown): string | null => {
  if (args === undefined) return null;
  const json = toJson(args);
  const bytes = new TextEncoder().encode(json);
  const limit = CONNECTION_LIMITS.argsBytes;
  if (bytes.length <= limit) return json;
  let end = limit;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return `${new TextDecoder().decode(bytes.subarray(0, end))}…[cut: ${bytes.length - end} more bytes]`;
};

const actorIdOf = (actor: OperationActor): string | null => {
  switch (actor.kind) {
    case "person":
      return actor.personId;
    case "agent":
      return actor.agentId;
    case "system":
      return actor.actorId ?? null;
  }
};

const isValidPersonTap = (caller: OperationCaller): boolean =>
  caller.actor.kind === "person" &&
  caller.tappedBy !== undefined &&
  caller.tappedBy === caller.actor.personId;

const rpcRefusal = (message: string) =>
  new EnvironmentAuthorizationError({
    message,
    ...authScopeRequiredResponse(AuthKinChatScope),
  });

const errorTextOf = (error: unknown): string => {
  if (isChatError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
};

const isRefusalError = (error: unknown): boolean =>
  (isChatError(error) && error.reason === "not_allowed") || isAuthError(error);

const newOpId = () => `op_${SecureRandom.uuidV4Unsafe()}`;

const settledReturning = (sql: SqlClient.SqlClient) =>
  sql`RETURNING org_id AS "orgId", op_id AS "opId", at, operation, mark,
    actor_kind AS "actorKind", actor_id AS "actorId", via, target, status,
    tapped_by AS "tappedBy", private_to AS "privateTo", error, source, sure`;

const sealSettled = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  rows: ReadonlyArray<Audit.SettledOperationAuditRow>,
) {
  for (const row of rows) {
    if (row.status === "held") continue;
    const [conn] =
      row.target === null
        ? []
        : yield* sql<{ personId: string | null }>`SELECT person_id AS "personId"
            FROM kin_connections WHERE org_id = ${row.orgId} AND connection_id = ${row.target}`.pipe(
            Effect.orElseSucceed(() => []),
          );
    yield* Audit.appendOperation(sql, {
      ...row,
      personalConnectionOwner: conn?.personId ?? null,
    }).pipe(Effect.orDie);
  }
});

export class Operations extends Context.Service<
  Operations,
  {
    readonly run: <A, E, R, H = never>(
      name: OperationName,
      caller: OperationCaller,
      options: OperationRunOptions<A, E, R, H>,
    ) => Effect.Effect<
      OperationRunOutcome<A, H>,
      E | KinChatError | EnvironmentAuthorizationError,
      R
    >;
    readonly checkAccess: (
      name: OperationName,
      caller: OperationCaller,
      options?: {
        readonly operation?: string | undefined;
        readonly mark?: OperationMark | undefined;
        readonly target?: string | null | undefined;
        readonly args?: unknown;
        readonly allowPersonalMailbox?: boolean | undefined;
      },
    ) => Effect.Effect<void, KinChatError | EnvironmentAuthorizationError>;
    readonly record: (input: RecordOperationInput) => Effect.Effect<string>;
    readonly settleHeld: (input: SettleHeldInput) => Effect.Effect<void>;
  }
>()("t3/kin/operations/Operations") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const insertRow = Effect.fnUntraced(function* (row: {
    readonly orgId: KinOrgId;
    readonly opId: string;
    readonly at: number;
    readonly operation: string;
    readonly mark: OperationMark;
    readonly actorKind: OperationActor["kind"];
    readonly actorId: string | null;
    readonly via: string;
    readonly target: string | null;
    readonly status: OperationStatus;
    readonly tappedBy: string | null;
    readonly privateTo: string | null;
    readonly argsJson: string | null;
    readonly resultBytes: number | null;
    readonly ms: number | null;
    readonly error: string | null;
    readonly source?: string | undefined;
    readonly sure?: number | undefined;
  }) {
    const key = row.tappedBy === null ? undefined : yield* CodingAgentTap;
    const inserted = yield* sql<Audit.SettledOperationAuditRow>`INSERT INTO kin_operations (org_id,
        op_id, at, operation, mark, actor_kind, actor_id, via, target, status, tapped_by,
        private_to, args_json, result_bytes, ms, error, source, sure)
      VALUES (${row.orgId}, ${row.opId}, ${row.at}, ${row.operation}, ${row.mark}, ${row.actorKind},
        ${row.actorId}, ${key === undefined ? row.via : `key:${key.sessionId}`}, ${row.target}, ${row.status}, ${row.tappedBy}, ${row.privateTo},
        ${row.argsJson}, ${row.resultBytes}, ${row.ms}, ${row.error}, ${row.source ?? null},
        ${row.sure ?? null})
      ON CONFLICT (org_id, op_id) DO NOTHING
      ${settledReturning(sql)}`;
    yield* sealSettled(sql, inserted);
  });

  const record = Effect.fn("Operations.record")(function* (input: RecordOperationInput) {
    const opId = input.opId ?? newOpId();
    const at = yield* Clock.currentTimeMillis;
    yield* sql
      .withTransaction(
        insertRow({
          orgId: input.orgId,
          opId,
          at,
          operation: input.operation,
          mark: input.mark,
          actorKind: input.actor.kind,
          actorId: actorIdOf(input.actor),
          via: input.via,
          target: input.target ?? null,
          status: input.status,
          tappedBy: input.tappedBy ?? null,
          privateTo: input.privateTo ?? null,
          argsJson: keptOperationArgs(input.args),
          resultBytes: input.resultBytes ?? null,
          ms: input.ms ?? null,
          error: input.error ?? null,
          source: input.source,
          sure: input.sure,
        }),
      )
      .pipe(Effect.orDie);
    return opId;
  });

  const settleHeld = Effect.fn("Operations.settleHeld")(function* (input: SettleHeldInput) {
    const at = yield* Clock.currentTimeMillis;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const updated = yield* sql<Audit.SettledOperationAuditRow>`UPDATE kin_operations
            SET status = ${input.status},
              at = ${at},
              tapped_by = COALESCE(${input.tappedBy ?? null}, tapped_by),
              result_bytes = COALESCE(${input.resultBytes ?? null}, result_bytes),
              ms = COALESCE(${input.ms ?? null}, ms),
              error = ${input.error ?? null}
            WHERE org_id = ${input.orgId} AND op_id = ${input.opId} AND status = 'held'
            ${settledReturning(sql)}`;
          yield* sealSettled(sql, updated);
        }),
      )
      .pipe(Effect.orDie);
  });

  const checkAccess = Effect.fn("Operations.checkAccess")(function* (
    name: OperationName,
    caller: OperationCaller,
    options?: {
      readonly operation?: string | undefined;
      readonly mark?: OperationMark | undefined;
      readonly target?: string | null | undefined;
      readonly args?: unknown;
      readonly allowPersonalMailbox?: boolean | undefined;
    },
  ) {
    const entry = OPERATION_REGISTRY[name];
    const operation = options?.operation ?? entry.name;
    const mark = options?.mark ?? entry.mark;
    if (entry.access === "system") {
      if (caller.actor.kind === "system") return;
      const message = "Only Avalon Flow's scheduler can run that.";
      yield* record({
        orgId: caller.orgId,
        opId: caller.opId,
        operation,
        mark,
        actor: caller.actor,
        via: caller.via,
        target: options?.target ?? null,
        status: "refused",
        privateTo: caller.privateTo ?? null,
        args: options?.args,
        error: message,
      });
      return yield* caller.rpcTag !== undefined
        ? rpcRefusal(message)
        : new KinChatError({ reason: "not_allowed", message });
    }
    const humanOnly = "humanOnly" in entry && entry.humanOnly === true;
    if ((entry.access === "person" && !humanOnly) || options?.allowPersonalMailbox === true) return;
    if (humanOnly && (caller.actor.kind !== "person" || caller.via.startsWith("key:"))) {
      const message = REFUSAL_WORDS.ownerOnly;
      yield* record({
        orgId: caller.orgId,
        opId: caller.opId,
        operation,
        mark,
        actor: caller.actor,
        via: caller.via,
        target: options?.target ?? null,
        status: "refused",
        privateTo: caller.privateTo ?? null,
        args: options?.args,
        error: message,
      });
      return yield* caller.rpcTag !== undefined
        ? rpcRefusal(message)
        : new KinChatError({ reason: "not_allowed", message });
    }
    if (entry.access === "person") return;

    const personId =
      caller.actor.kind === "person"
        ? caller.actor.personId
        : caller.actor.kind === "agent"
          ? caller.actor.personId
          : undefined;
    if (
      caller.actor.kind === "agent" &&
      personId === undefined &&
      caller.wakeupId !== undefined &&
      entry.access === "owner_level"
    ) {
      const audience = yield* effectiveAudience({
        orgId: caller.orgId,
        agentId: caller.actor.agentId,
        wakeupId: caller.wakeupId,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => "shared" as const),
      );
      if (audience === "owner_only") return;
    }
    const kind =
      personId === undefined
        ? undefined
        : yield* accessOf(caller.orgId, personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orElseSucceed(() => undefined),
          );
    const held =
      kind === "member" && personId !== undefined && entry.access.startsWith("handover:")
        ? yield* heldHandovers(caller.orgId, personId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orElseSucceed(() => undefined),
          )
        : undefined;
    if (kinAccessAllows(kind, entry.access, held)) return;

    const alone = entry.access === "org_owner";
    const ownerWords = entry.access === "org_owner" && kind === "co_owner";
    const message = ownerWords ? "Only the owner can do that." : REFUSAL_WORDS.ownerOnly;
    yield* record({
      orgId: caller.orgId,
      opId: caller.opId,
      operation,
      mark,
      actor: caller.actor,
      via: caller.via,
      target: options?.target ?? null,
      status: "refused",
      privateTo: caller.privateTo ?? null,
      args: options?.args,
      error: message,
    });
    if (caller.rpcTag !== undefined) {
      yield* KinBlocks.record({
        orgId: caller.orgId,
        personId,
        rule: "role",
        detail: alone ? (ownerWords ? "org_owner_co_owner" : "org_owner") : "owner_level",
        attempted: caller.rpcTag,
        place: kind ?? "unknown",
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      return yield* rpcRefusal(message);
    }
    return yield* new KinChatError({ reason: "not_allowed", message });
  });

  const run = Effect.fn("Operations.run")(function* <A, E, R, H = never>(
    name: OperationName,
    caller: OperationCaller,
    options: OperationRunOptions<A, E, R, H>,
  ): Effect.fn.Return<
    OperationRunOutcome<A, H>,
    E | KinChatError | EnvironmentAuthorizationError,
    R
  > {
    const entry = OPERATION_REGISTRY[name];
    const operation = options.operation ?? entry.name;
    const mark = options.mark ?? entry.mark;
    const target = options.target ?? null;

    yield* checkAccess(name, caller, {
      operation,
      mark,
      target,
      args: options.args,
      allowPersonalMailbox: options.allowPersonalMailbox,
    });

    if ((requiresTap(mark) || options.forceHold === true) && !isValidPersonTap(caller)) {
      if (options.onHold !== undefined) {
        const held = yield* options.onHold();
        if (held.record !== false) {
          yield* record({
            orgId: caller.orgId,
            opId: held.opId,
            operation,
            mark,
            actor: caller.actor,
            via: caller.via,
            target,
            status: "held",
            tappedBy: null,
            privateTo: caller.privateTo ?? null,
            args: options.args,
          });
        }
        return { _tag: "held", opId: held.opId, value: held.value };
      }
      const message = "Only a person tapping Confirm on the card can run that.";
      yield* record({
        orgId: caller.orgId,
        opId: caller.opId,
        operation,
        mark,
        actor: caller.actor,
        via: caller.via,
        target,
        status: "refused",
        privateTo: caller.privateTo ?? null,
        args: options.args,
        error: message,
      });
      return yield* new KinChatError({ reason: "not_allowed", message });
    }

    const opId = caller.opId ?? newOpId();
    const tappedBy = isValidPersonTap(caller) ? caller.tappedBy! : null;

    if (entry.transactional && options.outside !== true) {
      const started = yield* Clock.currentTimeMillis;
      const value = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const out = yield* options.execute();
            if (options.writeRow !== false) {
              const at = yield* Clock.currentTimeMillis;
              const ms = Math.max(0, at - started);
              const resultBytes = options.resultBytes?.(out) ?? null;
              const status = options.statusOf?.(out) ?? "ok";
              const error = options.errorOf?.(out) ?? null;
              if (caller.opId !== undefined) {
                const updated = yield* sql<Audit.SettledOperationAuditRow>`UPDATE kin_operations
                  SET status = ${status}, at = ${at}, tapped_by = COALESCE(${tappedBy}, tapped_by),
                    result_bytes = COALESCE(${resultBytes}, result_bytes), ms = ${ms}, error = ${error}
                  WHERE org_id = ${caller.orgId} AND op_id = ${opId} AND status = 'held'
                  ${settledReturning(sql)}`.pipe(Effect.orDie);
                if (updated.length > 0) {
                  yield* sealSettled(sql, updated);
                  return out;
                }
              }
              yield* insertRow({
                orgId: caller.orgId,
                opId,
                at,
                operation,
                mark,
                actorKind: caller.actor.kind,
                actorId: actorIdOf(caller.actor),
                via: caller.via,
                target,
                status,
                tappedBy,
                privateTo: caller.privateTo ?? null,
                argsJson: keptOperationArgs(options.args),
                resultBytes,
                ms,
                error,
                source: options.source,
                sure: options.sure,
              }).pipe(Effect.orDie);
            }
            return out;
          }),
        )
        .pipe(Effect.catchIf(isSqlError, Effect.die));
      return { _tag: "done", opId, value };
    }

    // Outside calls: run without holding a SQLite transaction, then record one row.
    const started = yield* Clock.currentTimeMillis;
    const outcome = yield* options.execute().pipe(Effect.result);
    const finished = yield* Clock.currentTimeMillis;
    const ms = Math.max(0, finished - started);
    if (outcome._tag === "Failure") {
      if (options.writeRow !== false) {
        yield* record({
          orgId: caller.orgId,
          opId,
          operation,
          mark,
          actor: caller.actor,
          via: caller.via,
          target,
          status: isRefusalError(outcome.failure) ? "refused" : "error",
          tappedBy,
          privateTo: caller.privateTo ?? null,
          args: options.args,
          ms,
          error:
            options.errorTextOf !== undefined
              ? options.errorTextOf(outcome.failure)
              : errorTextOf(outcome.failure),
        });
      }
      return yield* Effect.fail(outcome.failure);
    }
    const heldResult = options.heldOf?.(outcome.success);
    if (heldResult !== undefined) {
      if (options.writeRow !== false) {
        yield* record({
          orgId: caller.orgId,
          opId: heldResult.opId,
          operation,
          mark,
          actor: caller.actor,
          via: caller.via,
          target,
          status: "held",
          tappedBy: null,
          privateTo: caller.privateTo ?? null,
          args: options.args,
          ms,
        });
      }
      return { _tag: "done", opId: heldResult.opId, value: outcome.success };
    }
    if (options.afterExecuteInTx !== undefined) {
      const afterExecuteInTx = options.afterExecuteInTx;
      yield* sql
        .withTransaction(
          Effect.gen(function* () {
            if (options.writeRow !== false) {
              yield* insertRow({
                orgId: caller.orgId,
                opId,
                at: finished,
                operation,
                mark,
                actorKind: caller.actor.kind,
                actorId: actorIdOf(caller.actor),
                via: caller.via,
                target,
                status: options.statusOf?.(outcome.success) ?? "ok",
                tappedBy,
                privateTo: caller.privateTo ?? null,
                argsJson: keptOperationArgs(options.args),
                resultBytes: options.resultBytes?.(outcome.success) ?? null,
                ms,
                error: options.errorOf?.(outcome.success) ?? null,
                source: options.source,
                sure: options.sure,
              }).pipe(Effect.orDie);
            }
            yield* afterExecuteInTx(outcome.success);
          }),
        )
        .pipe(Effect.catchIf(isSqlError, Effect.die));
    } else if (options.writeRow !== false) {
      yield* record({
        orgId: caller.orgId,
        opId,
        operation,
        mark,
        actor: caller.actor,
        via: caller.via,
        target,
        status: options.statusOf?.(outcome.success) ?? "ok",
        tappedBy,
        privateTo: caller.privateTo ?? null,
        args: options.args,
        resultBytes: options.resultBytes?.(outcome.success) ?? null,
        ms,
        error: options.errorOf?.(outcome.success) ?? null,
        source: options.source,
        sure: options.sure,
      });
    }
    return { _tag: "done", opId, value: outcome.success };
  });

  return Operations.of({ run, checkAccess, record, settleHeld });
});

export const layer = Layer.effect(Operations, make);

/** Uses the environment's `Operations` service when provided, else builds it on the active SQLite client. */
export const resolve = Effect.fn("Operations.resolve")(function* () {
  const existing = yield* Effect.serviceOption(Operations);
  return Option.isSome(existing) ? existing.value : yield* make;
});

/**
 * Settles held `kin_operations` rows in the caller's active SQLite transaction so ask state and
 * operation state move together atomically.
 */
export const syncAskOperations = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  askIds: ReadonlyArray<string>,
  status: "refused" | "error",
  error: string | null,
  at: number,
  tappedBy?: string | null,
) {
  if (askIds.length === 0) return;
  const updated = yield* sql<Audit.SettledOperationAuditRow>`UPDATE kin_operations
    SET status = ${status}, at = ${at},
      tapped_by = COALESCE(${tappedBy ?? null}, tapped_by),
      error = ${error}
    WHERE org_id = ${orgId} AND op_id IN ${sql.in(askIds)} AND status = 'held'
    ${settledReturning(sql)}`.pipe(Effect.orDie);
  yield* sealSettled(sql, updated);
});

/**
 * Copies a held `kin_operations` row onto a derived ask (edited send or retry card) inside the
 * same SQLite transaction as `INSERT INTO kin_connection_asks`, falling back to the ask row itself
 * for pre-K268 asks.
 */
export const copyAskOperation = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  fromAskId: string,
  toAskId: string,
  overrides: {
    readonly at: number;
    readonly actorKind?: OperationActor["kind"] | undefined;
    readonly actorId?: string | null | undefined;
    readonly via?: string | undefined;
    readonly tappedBy?: string | null | undefined;
  },
) {
  const [inserted] = yield* sql<{ opId: string }>`INSERT INTO kin_operations (org_id, op_id, at,
        operation, mark, actor_kind, actor_id, via, target, status, tapped_by, private_to, args_json)
      SELECT org_id, ${toAskId}, ${overrides.at}, operation, mark,
        COALESCE(${overrides.actorKind ?? null}, actor_kind),
        COALESCE(${overrides.actorId ?? null}, actor_id),
        COALESCE(${overrides.via ?? null}, via),
        target, 'held',
        ${overrides.tappedBy ?? null},
        private_to, args_json
      FROM kin_operations
      WHERE org_id = ${orgId} AND op_id = ${fromAskId}
      ON CONFLICT (org_id, op_id) DO NOTHING
      RETURNING op_id AS "opId"`;
  if (inserted !== undefined) return;
  yield* sql`INSERT INTO kin_operations (org_id, op_id, at, operation, mark, actor_kind, actor_id,
        via, target, status, tapped_by, private_to, args_json)
      SELECT k.org_id, ${toAskId}, ${overrides.at},
        CASE WHEN c.kind = 'builtin' AND k.tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'mail.send' ELSE 'mcp:' || k.connection_id || '/' || k.tool_name END,
        CASE WHEN c.kind = 'builtin' AND k.tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'sendsMail' ELSE 'unknown' END,
        COALESCE(${overrides.actorKind ?? null}, 'agent'),
        COALESCE(${overrides.actorId ?? null}, k.agent_id),
        COALESCE(${overrides.via ?? null}, 'turn:' || k.wakeup_id),
        k.connection_id, 'held',
        ${overrides.tappedBy ?? null},
        c.person_id, NULL
      FROM kin_connection_asks k
      LEFT JOIN kin_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
      WHERE k.org_id = ${orgId} AND k.ask_id = ${toAskId}
      ON CONFLICT (org_id, op_id) DO NOTHING`;
}, Effect.orDie);

/**
 * Keeps only what says which record changed and which fields moved — never full note/body text,
 * which already lives on `kin_records`.
 */
export const summarizeWorkUpdateArgs = (
  key: string,
  patch: Readonly<Record<string, unknown>>,
): {
  readonly key: string;
  readonly fields: ReadonlyArray<string>;
  readonly state?: string;
} => {
  const fields = Object.entries(patch)
    .filter(([k, v]) => v !== undefined && k !== "orgId" && k !== "key" && k !== "rev")
    .map(([k]) => k)
    .toSorted();
  return {
    key,
    fields,
    ...(typeof patch.state === "string" ? { state: patch.state } : {}),
  };
};

/** Deletes `kin_operations` rows older than `before` in bounded batches (90-day retention). */
export const pruneOldOperations = Effect.fn("Operations.pruneOldOperations")(function* (
  sql: SqlClient.SqlClient,
  before: number,
) {
  let total = 0;
  for (let i = 0; i < CONNECTION_LIMITS.pruneBatches; i++) {
    const deleted = yield* sql<{ opId: string }>`DELETE FROM kin_operations
      WHERE rowid IN (
        SELECT rowid FROM kin_operations WHERE at < ${before} LIMIT ${CONNECTION_LIMITS.pruneBatch}
      )
      RETURNING op_id AS "opId"`;
    total += deleted.length;
    if (deleted.length < CONNECTION_LIMITS.pruneBatch) break;
  }
  return total;
});

/**
 * Atomically settles an ask's `kin_operations` row when sending finishes; inserts the settled row
 * from `kin_connection_asks` if the ask predated K268 so no send ever completes unrecorded.
 */
export const settleOrInsertAskOperation = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  input: {
    readonly orgId: KinOrgId;
    readonly askId: string;
    readonly status: "ok" | "error";
    readonly at: number;
    readonly ms: number;
    readonly error: string | null;
  },
) {
  const updated = yield* sql<Audit.SettledOperationAuditRow>`UPDATE kin_operations
      SET status = ${input.status}, at = ${input.at}, ms = ${input.ms}, error = ${input.error}
      WHERE org_id = ${input.orgId} AND op_id = ${input.askId} AND status = 'held'
      ${settledReturning(sql)}`;
  if (updated.length > 0) {
    yield* sealSettled(sql, updated);
    return;
  }
  const inserted = yield* sql<Audit.SettledOperationAuditRow>`INSERT INTO kin_operations (org_id,
        op_id, at, operation, mark, actor_kind, actor_id, via, target, status, tapped_by,
        private_to, args_json, ms, error)
      SELECT k.org_id, k.ask_id, ${input.at},
        CASE WHEN c.kind = 'builtin' AND k.tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'mail.send' ELSE 'mcp:' || k.connection_id || '/' || k.tool_name END,
        CASE WHEN c.kind = 'builtin' AND k.tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'sendsMail' ELSE 'unknown' END,
        'agent', k.agent_id, 'turn:' || k.wakeup_id, k.connection_id, ${input.status},
        k.decided_by, c.person_id, NULL, ${input.ms}, ${input.error}
      FROM kin_connection_asks k
      LEFT JOIN kin_connections c ON c.org_id = k.org_id AND c.connection_id = k.connection_id
      WHERE k.org_id = ${input.orgId} AND k.ask_id = ${input.askId}
      ON CONFLICT (org_id, op_id) DO NOTHING
      ${settledReturning(sql)}`;
  yield* sealSettled(sql, inserted);
}, Effect.orDie);
