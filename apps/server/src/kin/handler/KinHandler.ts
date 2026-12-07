import { agentWorkLimits } from "../agentWorkLimits.ts";
import {
  KinChatId,
  KinOrgId,
  KinTriggerFired,
  KinWhyCode,
  type KinTriggerFireId,
} from "@t3tools/contracts";
import { unlessSealed } from "../replay/sealed.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import * as Repository from "../chat/KinChatRepository.ts";
import {
  ALLOWANCE_WAIT,
  HANDED_OFF,
  clearWait,
  markAdmission,
  recordRun,
  scheduledGate,
  targetOf,
} from "../scheduled/runs.ts";
import { notice } from "../scheduled/notice.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { PersistenceDecodeError } from "../../persistence/Errors.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { triggerBackoffMs } from "../durations.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import * as Inbox from "../triggers/KinTriggerInbox.ts";
import { KinDeferralSweep, makeDeferral } from "./kinds/deferral.ts";
import { makeNativeTask } from "./kinds/nativeTask.ts";
import { makeReminder } from "./kinds/reminder.ts";
import { updateScheduleCard } from "../scheduled/cardState.ts";
import { iso } from "../dayText.ts";
import { clearDroppedTaskTap, makeTask } from "./kinds/task.ts";
import { scheduledId } from "../scheduled/wait.ts";
import { GIVE_UP_MS } from "./stale.ts";
import { whyHealthState } from "../why/healthState.ts";

export class KinHandlerError extends Schema.TaggedError<KinHandlerError>()("KinHandlerError", {
  orgId: KinOrgId,
  cause: Schema.Defect(),
}) {}

export class KinHandler extends Context.Service<
  KinHandler,
  {
    readonly drain: (orgId: KinOrgId) => Effect.Effect<void, KinHandlerError>;
    readonly drainNative: (orgId: KinOrgId) => Effect.Effect<void, KinHandlerError>;
  }
>()("t3/kin/handler/KinHandler") {}

const decodeFire = Schema.decodeUnknownEffect(Schema.fromJsonString(KinTriggerFired));
const Outcome = Schema.Struct({
  outcome: Schema.Literals(["queued", "posted", "skipped", "failed"]),
  reason: Schema.optional(Schema.String),
  code: Schema.optional(KinWhyCode),
  chatId: Schema.optional(KinChatId),
});
const encodeOutcome = Schema.encodeEffect(Schema.fromJsonString(Outcome));
const isDecodeError = Schema.is(PersistenceDecodeError);
const isPermanent = (error: unknown) => {
  let current = error;
  for (let depth = 0; depth < 8 && typeof current === "object" && current !== null; depth++) {
    if (Schema.isSchemaError(current) || isDecodeError(current)) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
};

type FireError = { readonly _tag: string };
type Committed = {
  readonly afterCommit?: Effect.Effect<void, FireError>;
  readonly settledOnHandoff?: true | "agent";
  readonly countsAsFailure?: boolean;
  readonly hold?: true;
};
type Act = Effect.Effect<(typeof Outcome.Type & Committed) | undefined, FireError>;
type Prepared = {
  readonly act: Act | undefined;
  readonly title?: string;
  readonly chatId?: KinChatId | undefined;
  readonly obsolete?: true;
};

interface Kind {
  readonly prepare: (
    fire: KinTriggerFired,
    now: number,
  ) => Effect.Effect<Prepared | undefined, FireError>;
  readonly failureMessage: string;
  readonly stage?: (orgId: KinOrgId) => Effect.Effect<void, FireError>;
  readonly giveUp?: (
    fire: KinTriggerFired,
    now: number,
    permanent: boolean,
    title?: string,
  ) => Effect.Effect<void, FireError>;
  readonly checkAgainAt?: (fire: KinTriggerFired) => number;
}

const fireWarning = (fireId: KinTriggerFireId) =>
  Effect.logWarning("Kin handler could not process fire", { fireId });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const countError = (orgId: KinOrgId) =>
    Effect.sync(() => {
      const counts = whyHealthState(sql).handlerErrors;
      counts.set(orgId, (counts.get(orgId) ?? 0) + 1);
    });
  const ticks = yield* Scheduler.Scheduler;
  const results = {
    sql,
    repo: yield* Repository.KinChatRepository,
    hub: yield* Effect.serviceOption(KinChatHub),
  };
  const sweeps = yield* KinDeferralSweep;
  const task = yield* makeTask;
  const nativeTask = yield* makeNativeTask();
  const native: Kind = {
    ...nativeTask,
    prepare: (fire, now) => nativeTask.prepare(fire, now).pipe(Effect.map((act) => ({ act }))),
  };
  const kinds: ReadonlyArray<
    Kind & { readonly matches: (payload: KinTriggerFired["payload"]) => boolean }
  > = [
    yield* makeReminder(),
    yield* makeDeferral(),
    {
      ...task,
      prepare: (fire, now) => task.prepare(fire, now).pipe(Effect.map((act) => ({ act }))),
    },
  ];
  const noteOutcome = Effect.fn("KinHandler.noteOutcome")(function* (
    orgId: KinOrgId,
    fireId: KinTriggerFireId,
    outcome: typeof Outcome.Type,
  ) {
    const encoded = yield* encodeOutcome(outcome);
    yield* sql`UPDATE kin_trigger_inbox SET outcome_json = ${encoded}
      WHERE org_id = ${orgId} AND fire_id = ${fireId} AND outcome_json IS NOT ${encoded}`;
  });
  const memoryFireChat = Effect.fn("KinHandler.memoryFireChat")(function* (
    fire: KinTriggerFired,
    fallback: KinChatId | undefined,
  ) {
    const p = fire.payload;
    if (p.kind !== "time" || (p.subject.type !== "reminder" && p.subject.type !== "deferral"))
      return undefined;
    const [row] = yield* sql<{ chatId: KinChatId }>`SELECT c.chat_id AS "chatId"
      FROM kin_chats c WHERE c.org_id = ${fire.orgId} AND c.chat_id = COALESCE((
        SELECT m.chat_id FROM kin_scheduled_memory m WHERE m.org_id = ${fire.orgId}
          AND m.id = ${scheduledId("once", p.subject.itemId)}
      ), ${fallback ?? null})`;
    return row?.chatId;
  });
  const processFire = Effect.fn("KinHandler.processFire")(function* (
    kind: Kind,
    fire: KinTriggerFired,
    now: number,
    attempt: number,
  ) {
    const prepared = yield* Effect.result(kind.prepare(fire, now));
    if (prepared._tag === "Success" && prepared.success === undefined) return undefined;
    const act: Act | undefined =
      prepared._tag === "Success" ? prepared.success?.act : Effect.fail(prepared.failure);
    const preparedChat = prepared._tag === "Success" ? prepared.success?.chatId : undefined;
    if (act === undefined) return false;
    const committed = yield* sql.withTransaction(
      Effect.gen(function* (): Effect.fn.Return<Committed | undefined, FireError> {
        const { orgId, fireId } = fire;
        if (!(yield* Inbox.fireOpen(sql, orgId, fireId))) return undefined;
        const [current] = yield* sql<{ attempts: number; retryAt: number | null }>`
          SELECT attempts, retry_at AS "retryAt" FROM kin_trigger_inbox
          WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
        if (current?.attempts !== attempt || (current.retryAt !== null && current.retryAt > now))
          return undefined;
        const gate =
          prepared._tag === "Success" && prepared.success?.obsolete === true
            ? { kind: "run" as const }
            : yield* scheduledGate(sql, fire, now);
        const target = targetOf(fire);
        if (gate.kind !== "run") {
          if (gate.kind === "wait") {
            if (gate.notice !== undefined) {
              const { row, chatId } = gate.notice;
              yield* recordRun(
                results,
                orgId,
                row.id,
                `${fireId}:allowance`,
                now,
                ALLOWANCE_WAIT,
                false,
              );
              yield* updateScheduleCard(results, orgId, row.itemId, now, (card) => ({
                ...card,
                lastRun: { at: fire.dueAt, status: "skipped", note: ALLOWANCE_WAIT },
              }));
              const message = yield* notice(
                orgId,
                KinChatId.make(chatId),
                `${fireId}:allowance`,
                ALLOWANCE_WAIT,
                now,
                "chat",
              ).pipe(Effect.provideService(Repository.KinChatRepository, results.repo));
              if (results.hub._tag === "Some")
                yield* sql.afterCommit(
                  results.hub.value.publish({ type: "message.posted", orgId, message }),
                );
            }
            yield* noteOutcome(orgId, fireId, {
              outcome: "skipped",
              code: gate.until === null ? "schedule_paused" : "scheduled_limit",
              chatId: gate.row.chatId === null ? undefined : KinChatId.make(gate.row.chatId),
            });
            return {};
          }
          if (gate.kind === "failed" && target?.headsUp === false)
            yield* recordRun(results, orgId, target.id, fireId, now, gate.reason);
          const tap = yield* clearDroppedTaskTap(sql, fire);
          if (tap !== undefined)
            yield* updateScheduleCard(results, orgId, tap.itemId, now, (card) =>
              card.lastRun?.status === "running" && card.lastRun.at === iso(tap.at)
                ? {
                    ...card,
                    lastRun: {
                      at: iso(tap.at),
                      status: "skipped",
                      note: gate.kind === "failed" ? gate.reason : "the scheduled run was held.",
                    },
                  }
                : undefined,
            );
          yield* noteOutcome(orgId, fireId, {
            outcome: "skipped",
            code: "trigger_skipped",
            chatId:
              gate.kind === "failed" && gate.row.chatId !== null
                ? KinChatId.make(gate.row.chatId)
                : yield* memoryFireChat(fire, preparedChat),
          });
          yield* Inbox.consumeScheduled(sql, fire, now);
          return {};
        }
        // Roll back a failed act before recording its retry in the enclosing transaction.
        const acted = yield* sql.withTransaction(act).pipe(Effect.result);
        if (acted._tag === "Success") {
          if (acted.success === undefined) return undefined;
          const { afterCommit, hold, settledOnHandoff, countsAsFailure, ...outcome } =
            acted.success;
          if (hold === true) {
            yield* noteOutcome(orgId, fireId, {
              ...outcome,
              chatId: outcome.chatId ?? (yield* memoryFireChat(fire, preparedChat)),
            });
            return undefined;
          }
          if (target?.headsUp === false && gate.row !== undefined) {
            const handedOff = outcome.outcome === "queued";
            const posted = outcome.outcome === "posted" || settledOnHandoff === true;
            if ((handedOff || posted) && gate.day !== undefined)
              yield* markAdmission(sql, fire, gate.row.ownerId, gate.day);
            if (!handedOff || posted || settledOnHandoff === "agent")
              yield* recordRun(
                results,
                orgId,
                target.id,
                fireId,
                now,
                posted
                  ? null
                  : settledOnHandoff === "agent"
                    ? HANDED_OFF
                    : (outcome.reason ?? "The scheduled run did not finish."),
                countsAsFailure,
              );
          }
          yield* clearWait(sql, fire);
          yield* sql`UPDATE kin_trigger_inbox SET consumed_at = ${now},
              outcome_json = ${yield* encodeOutcome(
                outcome.outcome === "skipped" && outcome.chatId === undefined
                  ? { ...outcome, chatId: yield* memoryFireChat(fire, preparedChat) }
                  : outcome,
              )}, retry_at = NULL
              WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
          return afterCommit === undefined ? {} : { afterCommit };
        }
        yield* countError(orgId);
        const attempts = attempt + 1;
        const dueAt = Math.max(Date.parse(fire.dueAt), gate.row?.waitingUntil ?? 0);
        const permanent = isPermanent(acted.failure);
        const limited = yield* agentWorkLimits;
        const terminal = permanent || (limited && now - dueAt > GIVE_UP_MS);
        if (terminal && kind.giveUp !== undefined)
          yield* kind.giveUp(
            fire,
            now,
            permanent,
            prepared._tag === "Success" ? prepared.success?.title : undefined,
          );
        if (terminal && target?.headsUp === false && gate.row !== undefined) {
          yield* recordRun(
            results,
            orgId,
            target.id,
            fireId,
            now,
            permanent ? "This item's details could not be read." : "It could not run in time.",
          );
          yield* clearWait(sql, fire);
        }
        const logger = terminal || attempts === 1 ? Effect.logWarning : Effect.logDebug;
        yield* logger(kind.failureMessage, {
          orgId,
          fireId,
          cause: acted.failure,
          failures: attempts,
          disposition: terminal ? "consumed" : "retry",
        });
        const deadline = limited
          ? Math.min(dueAt + GIVE_UP_MS + 1, kind.checkAgainAt?.(fire) ?? Infinity)
          : Infinity;
        const retryAt = Math.min(
          now + triggerBackoffMs(attempts),
          deadline > now ? deadline : Infinity,
        );
        const outcome = terminal
          ? yield* encodeOutcome({
              outcome: "failed",
              reason: permanent ? "invalid data" : "time passed",
              chatId: yield* memoryFireChat(fire, preparedChat),
            })
          : null;
        yield* sql`UPDATE kin_trigger_inbox SET outcome_json = ${outcome}, attempts = ${attempts},
          consumed_at = ${terminal ? now : null}, retry_at = ${terminal ? null : retryAt}
          WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
        return {};
      }),
    );
    if (committed?.afterCommit !== undefined) yield* committed.afterCommit;
    return committed !== undefined;
  });
  const releaseScheduleAllowance = Effect.fn("KinHandler.releaseScheduleAllowance")(function* (
    orgId: KinOrgId,
  ) {
    if (yield* agentWorkLimits) return;
    yield* sql`UPDATE kin_trigger_inbox AS i SET retry_at = NULL
      WHERE i.org_id = ${orgId} AND i.consumed_at IS NULL AND i.retry_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM kin_scheduled_control c WHERE c.org_id = i.org_id
          AND c.waiting_fire = i.fire_id AND c.waiting_until = i.retry_at AND c.paused_at IS NULL)`;
  });
  const decodePending = (
    orgId: KinOrgId,
    row: { readonly payload: string; readonly fireId: KinTriggerFireId },
  ) =>
    decodeFire(row.payload).pipe(
      Effect.filterOrFail(
        (fire) => fire.orgId === orgId && fire.fireId === row.fireId,
        () => undefined,
      ),
    );
  const drainNative = Effect.fn("KinHandler.drainNative")(
    function* (orgId: KinOrgId) {
      const now = yield* Clock.currentTimeMillis;
      yield* releaseScheduleAllowance(orgId);
      // Keep the native pass's order and quota independent of reminders and memory tasks.
      const fires = yield* Inbox.listPendingHandlerRows(sql, orgId, now, 100, undefined, true);
      for (const row of fires)
        yield* decodePending(orgId, row).pipe(
          Effect.flatMap((fire) => processFire(native, fire, now, row.attempts)),
          Effect.catch((cause) =>
            countError(orgId).pipe(
              Effect.andThen(
                Effect.logWarning(native.failureMessage, { orgId, fireId: row.fireId, cause }),
              ),
            ),
          ),
        );
    },
    (effect, orgId) =>
      unlessSealed(effect).pipe(Effect.mapError((cause) => new KinHandlerError({ orgId, cause }))),
  );
  const drain = Effect.fn("KinHandler.drain")(
    function* (orgId: KinOrgId) {
      const now = yield* Clock.currentTimeMillis;
      yield* releaseScheduleAllowance(orgId);
      for (const kind of kinds) if (kind.stage !== undefined) yield* kind.stage(orgId);
      let remaining = 100;
      let after: KinTriggerFireId | undefined;
      while (remaining > 0) {
        const fires = yield* Inbox.listPendingHandlerRows(sql, orgId, now, remaining, after);
        if (fires.length === 0) break;
        after = fires.at(-1)?.fireId;
        const decoded = yield* Effect.forEach(fires, (row) =>
          decodePending(orgId, row).pipe(
            Effect.map((fire) => [{ row, fire }]),
            Effect.catch(() =>
              countError(orgId).pipe(Effect.andThen(fireWarning(row.fireId)), Effect.as([])),
            ),
          ),
        );
        for (const { row, fire } of decoded
          .flat()
          .sort(
            (a, b) =>
              a.row.receivedAt - b.row.receivedAt ||
              Date.parse(a.fire.dueAt) - Date.parse(b.fire.dueAt),
          )) {
          const payload = fire.payload;
          for (const kind of kinds) {
            if (!kind.matches(payload)) continue;
            const attempted = yield* processFire(kind, fire, now, row.attempts).pipe(
              Effect.catch(() =>
                countError(orgId).pipe(Effect.andThen(fireWarning(row.fireId)), Effect.as(false)),
              ),
            );
            if (attempted === undefined) continue;
            if (attempted) remaining--;
            break;
          }
        }
      }
    },
    (effect, orgId) =>
      unlessSealed(effect.pipe(Effect.ensuring(sweeps.sweep(orgId, true)))).pipe(
        Effect.mapError((cause) => new KinHandlerError({ orgId, cause })),
      ),
  );
  yield* ticks.register(
    "kin-handler",
    Effect.gen(function* () {
      const orgs = yield* sql<{
        orgId: string;
      }>`SELECT org_id AS "orgId" FROM kin_orgs ORDER BY org_id`;
      for (const { orgId } of orgs)
        yield* drain(KinOrgId.make(orgId)).pipe(
          Effect.catch((cause) => Effect.logWarning("Kin handler tick failed", { orgId, cause })),
        );
    }).pipe(Effect.catch((cause) => Effect.logWarning("Kin handler scan failed", { cause }))),
  );
  return KinHandler.of({ drain, drainNative });
});

export const layer = Layer.effect(KinHandler, make).pipe(Layer.provide(MemoryCache.layer));
