import { manualScheduledFire } from "../scheduled/runs.ts";
import { scheduledId } from "../scheduled/rows.ts";
import {
  CommandId,
  AvalonAgentId,
  AvalonEventId,
  type AvalonEvent,
  AvalonLead,
  AvalonDeferralCard,
  type AvalonMemoryItemId,
  AvalonMessageId,
  AvalonOrgId,
  type AvalonPersonId,
  type MemoryItemHead,
  AvalonWakeupId,
  AvalonChatId,
  MessageId,
  ModelSelection,
  NodeId,
  type OrchestrationV2Run,
  ProjectId,
  type ProviderSessionId,
  RunAttemptId,
  RunId,
  ThreadId,
  type TurnTokenUsage,
  avalonCharacterSeat,
  avalonRouteModel,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";

import { reconnect } from "../followDomainEvents.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import { sha256Hex, shortHash } from "../shortHash.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { absorbFinishedTasks } from "./outsideWork.ts";
import { noticeState } from "./TaskWake.ts";
import * as AvalonIdentity from "../chat/AvalonIdentity.ts";
import { AvalonRefreshHub, AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import * as HostBackup from "../hostBackup.ts";
import { ServerConfig } from "../../config.ts";
import { AvalonDevClock } from "../DevClock.ts";
import * as Floor from "../floor/AvalonFloor.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as Memory from "../memory/Memory.ts";
import * as Routines from "../triggers/routines.ts";
import * as OwnerCheck from "../triggers/ownerCheck.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { ghApiLayer, AvalonGitHubApi } from "../github/GitHubWatch.ts";
import { askedReviewMayStart } from "../github/reviewAsk.ts";
import { reportRuleWordingChanged } from "../arrivals/ruleWake.ts";
import { dropRuleWake, holdRuleWake } from "../arrivals/ruleRunStore.ts";
import { askTurnText } from "../questions/AvalonAsks.ts";
import { chatShared } from "../chat/sharing.ts";
import { privateDirectChat } from "../scheduled/personal.ts";
import { askerOf, directChatWith } from "../triggers/deferralOrigin.ts";
import { isTriggerWake, wakeNow } from "../spaceEngine/triggers/wakeNow.ts";
import * as Bills from "../bills/bills.ts";
import * as AvalonEventQueue from "./AvalonEventQueue.ts";
import * as AvalonBudget from "./AvalonBudget.ts";
import * as AvalonLeadRegistry from "./AvalonLeadRegistry.ts";
import {
  SHARED_THREAD_PREFIX,
  ownerAlone,
  aborted,
  audienceChanged,
  effectiveAudience,
  recordedAudience,
  destination,
  peopleBehind,
  turnAudience,
  turnChat,
} from "./Audience.ts";
import { TRIAGE_THREAD_PREFIX, outsideTriage } from "./outsideTriage.ts";
import {
  REVIEW_ASKED_THREAD_PREFIX,
  REVIEW_THREAD_PREFIX,
  outsideReview,
} from "./outsideReview.ts";
import { BILLS_THREAD_PREFIX, billsOnly } from "./billsOnly.ts";
import { leadListsTool } from "./seatHome.ts";
import {
  AvalonLeadPrompt,
  renderSessionChanges,
  renderStandingRuleChanges,
  snapshotSignatures,
  summaryNote,
  SESSION_CONTEXT_CHARS,
  STEER_CLOSING,
  withSessionChanges,
  type AvalonLeadPromptInput,
} from "./LeadPrompt.ts";
import { billPhotoMode, AvalonTurnContent, shownAsPicture } from "./turn/content.ts";
import {
  backgroundWake,
  chooseLeadModel,
  companyDefaultModel,
  isDevServer,
  leadModelProblem,
  driverOf,
  providerModelProblem,
  leadProviderProblem,
  modelNotOffered,
} from "./leadModels.ts";
import { AvalonRefusedModels } from "./refusedModels.ts";
import { leadThreadInstructions } from "./turn/session.ts";
import { isEngineeringDomain } from "./t3Tools.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { bootstrapLeadProject } from "./leadProject.ts";
import * as RoutineContent from "./RoutineContent.ts";
import * as LeadDelivery from "./LeadDelivery.ts";
import { trackedCardTapIds } from "./cardTapDeliveries.ts";
import {
  clearStopRequest,
  isMissingThread,
  AvalonStop,
  PAUSE_POLL_INTERVAL_MS,
  requestedStopRun,
} from "./AvalonStop.ts";
import { isOrgPaused } from "./orgState.ts";
import { RoutineHasNowState } from "../pulse/nowState.ts";
import { nothingElseToTell } from "../pulse/quietMorning.ts";
import { isEveningCheckIn, isMorningCheckIn } from "../pulse/weekly.ts";
import { AvalonDeferralGithubReader } from "../triggers/deferralGithub.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { textLocale } from "../work/companyProfile.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { wakeupOfRuns } from "../chat/wakeupRuns.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import {
  DeferralSnapshot,
  deferralFingerprint,
  deferralOpen,
  makeDeferralRedraw,
} from "../triggers/deferrals.ts";

const decodeDeferralSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(DeferralSnapshot));
const decodeOnDue = Schema.decodeUnknownEffect(AvalonDeferralCard.fields.onDue);
import { AvalonReplyBridge, type FailedOutcome } from "../reply/AvalonReplyBridge.ts";
import { isPersonTag, PERSON_TAGS } from "../reply/turnVoice.ts";
import { setupFailureIn, type SetupFailure } from "../reply/classify.ts";
import { HOLD_MS, AvalonHostCare } from "../host/AvalonHostCare.ts";
import { readUsage } from "../host/runningSpend.ts";
import {
  HELD_CAUSES,
  providerFailureIn,
  providerResetAt,
  troubleCause,
  troubleDetail,
} from "../host/troubleCauses.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { AvalonHandoff } from "./Handoff.ts";
import * as WorkFor from "./workFor.ts";
import { noticeRecords, runsFrom, turnRecords } from "./wakeupRuns.ts";
import { RUN_SILENCE_MS, activityAt, waitAsking } from "./runSilence.ts";
import { AVALON_MAX_CONSECUTIVE_REFUSALS, makeRefusalLoop } from "./refusalLoop.ts";
import { AvalonAgentSessions } from "../mcp/AvalonAgentSessions.ts";
import {
  captureChatCursor,
  readCursor,
  sessionChanges,
  standingRuleChanges,
  type Cursor,
} from "./sessionChanges.ts";
import { readSessionDefinitions, type SessionDefinitions } from "./sessionDefinitions.ts";
import {
  MIXED_WAKE_THREAD_PREFIX,
  OWNER_CHAT_THREAD_PREFIX,
  OWNER_FORK_THREAD_PREFIX,
  ownerSessionAudience,
  ownerSessionWake,
  sessionAudience,
  singleChatWake,
} from "./sessionAudience.ts";
import { AvalonSessionContext, type SessionSnapshot } from "./turn/sessionContext.ts";
import { avalonProviderOf } from "./turn/providers.ts";
import {
  AvalonCacheSessions,
  recordCopyRequest,
  recordTurn as recordCachePartTurn,
} from "../host/cacheSessions.ts";
import type { CachePart } from "../host/cacheParts.ts";
import { savedScope, verifyRoster } from "../host/sessionRoster.ts";
import { AvalonWorkspace } from "../gendocs/workspace.ts";
import {
  FORK_MAX_CONTEXT_TOKENS,
  AvalonBoot,
  carryFacts,
  decideCarry,
  ulid,
  type PromptFingerprint,
} from "./sessionCarry.ts";
import { inheritOwnMailbox } from "../connections/privateCarry.ts";
import { helpersReading } from "./helperTurn.ts";
import { closeQuietRunCards, postQuietRunCard } from "./quietRunCard.ts";
import {
  inheritSession,
  markFileRead,
  markOutside,
  outsideRead,
  storedStamp,
} from "./OutsideContent.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";

/** Said where a stopped turn answered when what it was saving couldn't be kept. */
export const STOPPED_MEMORY_LOST =
  "Avalon Flow couldn't save what this turn was adding to memory when it was stopped. If it mattered, tell the agent again.";
const isSteerRun = (wakeupId: AvalonWakeupId, run: { readonly userMessageId: string }) =>
  AvalonIdentity.isSteerMessage(wakeupId, run.userMessageId);
/** The wake-up a run Avalon's server queued belongs to: its own, a steer, a rescue or a nudge. */
const AVALON_RUN_MESSAGE = /^kin-(?:wakeup|steer|rescue|nudge)-msg:([^:]+)/;
type ActiveWakeups = Map<
  AvalonWakeupId,
  { readonly agentId: AvalonAgentId; readonly claimed: boolean }
>;

/** One fiber at a time waits to claim for an agent; the claim decides whether its turn may start. */
const belowWakeupLimit = (active: ActiveWakeups, agentId: AvalonAgentId, maxActive: number) => {
  const own = [...active.values()].filter((wakeup) => wakeup.agentId === agentId);
  return maxActive <= 1
    ? own.length === 0
    : own.length <= maxActive && own.every((wakeup) => wakeup.claimed);
};

/** A busy lead never shortens the org loop's wait; a wake-up finish wakes the loop instead. */
const orgLoopWaitMs = (
  ready: ReadonlyArray<{ readonly agentId: AvalonAgentId; readonly readyAt: number }>,
  active: ActiveWakeups,
  now: number,
  maxActive: number,
) => {
  const next = ready.find((candidate) => belowWakeupLimit(active, candidate.agentId, maxActive));
  return next === undefined ? 60_000 : Math.min(60_000, Math.max(1, next.readyAt - now));
};

export class AvalonWakeupError extends Schema.TaggedError<AvalonWakeupError>()(
  "AvalonWakeupError",
  {
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    cause: Schema.Defect(),
  },
) {}

export class AvalonWakeupHooks extends Context.Service<
  AvalonWakeupHooks,
  {
    readonly memoryCheckoutInvalid: (error: Memory.MemoryCheckoutInvalid) => Effect.Effect<void>;
    readonly orgWake?: (source: "queue" | "activity" | "finished" | "timer") => void;
  }
>()("t3/avalon/lead/WakeupRunner/AvalonWakeupHooks") {}

export class WakeupRunner extends Context.Service<
  WakeupRunner,
  {
    readonly runOnce: (
      orgId: AvalonOrgId,
      agentId: AvalonAgentId,
    ) => Effect.Effect<void, AvalonWakeupError>;
    /** Stops a wake-up `abortChatTurns` marked: its line and draft go, then its run. */
    readonly abort: (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) => Effect.Effect<void>;
    /** Sends a role-quoted steer into a running wake-up whose source human message changed. */
    readonly steerMessageChange: (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
      input: {
        readonly chatId: AvalonChatId;
        readonly messageId: AvalonMessageId;
        readonly kind: "edited" | "deleted";
      },
    ) => Effect.Effect<void>;
    readonly recover: Effect.Effect<void, AvalonWakeupError>;
    readonly start: Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/avalon/lead/WakeupRunner") {}

const runnerCause = (cause: unknown) =>
  isSqlError(cause) ? toPersistenceSqlError("WakeupRunner")(cause) : cause;
const isWakeupError = Schema.is(AvalonWakeupError);
const LeadRow = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: Schema.String,
  level: AvalonLead.fields.level,
  threadId: Schema.NullOr(ThreadId),
  model: Schema.fromJsonString(ModelSelection),
  orgName: Schema.String,
  retiredAt: Schema.NullOr(Schema.String),
});
const RunningRow = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  wakeupId: AvalonWakeupId,
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(RunId),
  startedAt: Schema.Number,
});
const encodeShadowJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
type PendingSnapshot = Pick<
  SessionSnapshot,
  "sections" | "index" | "seen" | "standing" | "audience"
>;
const decodeLead = Schema.decodeUnknownEffect(LeadRow);
const decodeRunning = Schema.decodeUnknownEffect(RunningRow);
const decodeTaskIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

const make = Effect.gen(function* () {
  const maxActive = yield* AvalonEventQueue.AvalonTurnOverlap;
  const boot = yield* Effect.serviceOption(AvalonBoot);
  const bootId = Option.isSome(boot) ? boot.value : yield* ulid;
  const sessionContext = Option.getOrUndefined(yield* Effect.serviceOption(AvalonSessionContext));
  const cacheSessions = Option.getOrUndefined(yield* Effect.serviceOption(AvalonCacheSessions));
  const clock = Option.getOrUndefined(yield* Effect.serviceOption(AvalonDevClock));
  const wallMillis = clock?.wallMillis ?? Clock.currentTimeMillis;
  const carryClocks = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return { now, wallNow: wallMillis === Clock.currentTimeMillis ? now : yield* wallMillis };
  });
  const workspace = Option.getOrUndefined(yield* Effect.serviceOption(AvalonWorkspace));
  const providerSessions = Option.getOrUndefined(
    yield* Effect.serviceOption(ProviderSessionManager.ProviderSessionManagerV2),
  );
  const agentSessions = Option.getOrUndefined(yield* Effect.serviceOption(AvalonAgentSessions));
  const refreshHub = Option.getOrUndefined(yield* Effect.serviceOption(AvalonRefreshHub));
  // A held mail rule run shows in Settings; a turn's own fiber may not carry the observer.
  const refresh = yield* AvalonRefreshObserver;
  const ownerCheck = yield* Effect.serviceOption(OwnerCheck.OwnerCheck);
  const care = yield* Effect.serviceOption(AvalonHostCare);
  const refusals = yield* Effect.serviceOption(AvalonRefusedModels);
  const claimedEvents = Effect.fn("WakeupRunner.claimedEvents")(function* (
    row: typeof RunningRow.Type,
  ) {
    const [wakeup] = yield* sql<{ eventIds: string }>`SELECT event_ids AS "eventIds"
      FROM avalon_wakeups WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
    return Option.getOrElse(
      Option.flatMap(Option.fromNullishOr(wakeup?.eventIds), decodeTaskIds),
      () => [],
    ).map((id) => AvalonEventId.make(id));
  });
  const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
  const stop = yield* AvalonStop;
  const handoff = yield* Effect.serviceOption(AvalonHandoff);
  const deliveries = yield* Effect.serviceOption(LeadDelivery.AvalonLeadDelivery);
  const cardTapsOf = (orgId: AvalonOrgId, eventIds: ReadonlyArray<AvalonEventId>) =>
    trackedCardTapIds(orgId, eventIds).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.orElseSucceed((): ReadonlyArray<AvalonEventId> => []),
    );
  const settleCardTaps = (orgId: AvalonOrgId, eventIds: ReadonlyArray<AvalonEventId>) =>
    Option.isNone(deliveries)
      ? Effect.void
      : deliveries.value
          .settleCardTaps(orgId, eventIds)
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Avalon card tap settlement failed", { orgId, cause }),
            ),
          );
  const endReply = (row: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  }) => (Option.isSome(bridge) ? bridge.value.end(row) : Effect.void);
  const finishWakeup = Effect.fn("WakeupRunner.finishWakeup")(function* (
    row: typeof RunningRow.Type,
    // `stopped`: Stop all agents cut off a turn that had acted. It ends as a person's stop does,
    // never to run again, and the chat still hears it stopped partway.
    result: "completed" | "failed" | "interrupted" | "skipped" | "stopped",
    setup: SetupFailure | null = null,
    failure: unknown = null,
    retryInterruptedMessages = false,
  ) {
    const status =
      result === "skipped" ? "completed" : result === "stopped" ? "interrupted" : result;
    // Read first: finishing returns retried events to the queue, which drops their lane.
    const lane =
      status === "completed" || Option.isNone(bridge)
        ? Option.none()
        : yield* bridge.value.lane(row);
    const owed = status !== "completed" || Option.isNone(handoff) ? [] : yield* workOwed(row);
    // Why it failed, from the error itself.
    const cause = status !== "failed" ? undefined : (setup ?? troubleCause(failure));
    const claimed = cause === undefined && Option.isNone(lane) ? [] : yield* claimedEvents(row);
    const unanswered =
      result === "stopped" &&
      (yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${row.orgId}
        AND wakeup_id = ${row.wakeupId} AND state = 'claimed' AND replied_at IS NULL LIMIT 1`)
        .length > 0;
    const now = yield* Clock.currentTimeMillis;
    let holdUntil: number | undefined;
    // A full disk: the trouble's one automatic clean, then one more try at once, telling nobody.
    let quiet = false;
    if (
      cause === "space" &&
      Option.isSome(care) &&
      (yield* care.value.spaceFailed(row.orgId, row.agentId))
    ) {
      holdUntil = yield* Clock.currentTimeMillis;
      quiet = true;
    }
    const resetAt = providerResetAt(failure);
    // Most provider failures pass within seconds, so the quick tries come before the wait.
    const [tried] =
      cause === "unreachable"
        ? yield* sql<{
            attempts: number | null;
          }>`SELECT MAX(attempts) AS attempts FROM avalon_events
            WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId} AND state = 'claimed'`
        : [];
    if (
      holdUntil === undefined &&
      Option.isSome(care) &&
      cause !== undefined &&
      HELD_CAUSES.has(cause) &&
      (cause !== "unreachable" || (tried?.attempts ?? 0) >= AvalonEventQueue.QUICK_TRIES)
    )
      holdUntil =
        cause === "usage_limit" && resetAt !== undefined
          ? Math.max(now + 60_000, Date.parse(resetAt) + 60_000)
          : now + (HOLD_MS[cause] ?? AvalonEventQueue.LAST_RETRY_MS);
    const { finished, cardTaps, outcome, tell } = yield* sql.withTransaction(
      Effect.gen(function* () {
        const finished = yield* queue.finish({
          orgId: row.orgId,
          wakeupId: row.wakeupId,
          status,
          ...(cause === undefined ? {} : { why: cause }),
          ...(result === "skipped" ? { ending: "skipped" as const } : {}),
          ...(holdUntil === undefined ? {} : { holdUntil }),
          ...(retryInterruptedMessages ? { retryInterruptedMessages } : {}),
        });
        yield* preserveFollowUpGrant(row.orgId, row.agentId, row.wakeupId, now);
        // Quiet only when the turn really went back to wait, untouched: after something visible,
        // its unanswered events stopped instead, and that is said.
        if (quiet && (finished.stranded > 0 || finished.replied > 0)) quiet = false;
        const held = finished.heldEventIds?.length ?? 0;
        // Avalon holds the turns of a cause it waits out; others tell once their first retry failed too.
        const tell =
          Option.isSome(care) &&
          cause !== undefined &&
          !quiet &&
          (finished.stranded > 0 ||
            (HELD_CAUSES.has(cause)
              ? held > 0
              : finished.failedEventIds.length > 0 ||
                finished.retryInMs > AvalonEventQueue.FIRST_RETRY_MS));
        const cardTaps = Option.isNone(lane) ? [] : yield* cardTapsOf(row.orgId, claimed);
        // A tap given back says so itself; one whose turn showed something hears it here.
        const tapsOnly =
          cardTaps.length > 0 &&
          cardTaps.length === claimed.length &&
          finished.stranded === 0 &&
          finished.replied === 0;
        // Something visible already happened, so a silent retry could repeat it; say so instead.
        // Otherwise the person waiting hears at once that it is retrying, or has stopped. A run
        // nobody waits on (a check-in, a reminder) retries quietly, but never fails silently.
        // Every message already replied to: one message, one answer, unless the reply's promise broke.
        const outcome: FailedOutcome | undefined =
          quiet || tapsOnly || Option.isNone(lane)
            ? undefined
            : finished.stranded > 0 || unanswered
              ? "partway"
              : finished.replied > 0 || result === "stopped"
                ? "replied"
                : held > 0
                  ? lane.value.owed
                    ? "held"
                    : undefined
                  : setup !== null
                    ? setup
                    : finished.failedEventIds.length > 0
                      ? "gave_up"
                      : finished.retried > 0 && lane.value.owed
                        ? finished.retryInMs >= AvalonEventQueue.LAST_RETRY_MS
                          ? "retrying_later"
                          : "retrying"
                        : undefined;
        // Nothing runs these again, so the line that says so commits with their end: a restart
        // between the two would leave whoever asked with silence.
        if (
          Option.isSome(bridge) &&
          Option.isSome(lane) &&
          (outcome === "partway" || outcome === "gave_up" || outcome === "replied")
        )
          yield* bridge.value.failed({
            orgId: row.orgId,
            wakeupId: row.wakeupId,
            lane: lane.value,
            outcome,
            ownerHears: tell,
            ...(cause === undefined ? {} : { cause }),
          });
        return { finished, cardTaps, outcome, tell };
      }),
    );
    // Its bills left unanswered are told as unread once the turn is over for good.
    if (Option.isSome(chatRepository) && Option.isSome(chatHub) && Option.isSome(billFiles))
      yield* Bills.turnEnded(row.orgId, row.wakeupId).pipe(
        Effect.provideService(AvalonEventQueue.AvalonEventQueue, queue),
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.provideService(Repository.AvalonChatRepository, chatRepository.value),
        Effect.provideService(AvalonChatHub, chatHub.value),
        Effect.provide(billFiles.value),
        Effect.provideService(AvalonRefreshObserver, refresh),
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't settle a bills turn", { cause }),
        ),
      );
    let told = false;
    if (Option.isSome(care)) {
      if (result === "completed")
        yield* care.value.succeeded(row.orgId, row.agentId, row.startedAt);
      const held = finished.heldEventIds ?? [];
      if (tell && cause !== undefined)
        told = yield* care.value.failed({
          orgId: row.orgId,
          agentId: row.agentId,
          cause,
          eventIds: held.length > 0 ? held : claimed,
          detail: troubleDetail(failure),
          resetAt,
        });
    }
    // A hand-off's answer goes back to who asked.
    if (Option.isSome(handoff)) {
      // Requeued events answer on their next attempt. Exhausted ones lost their wake ID.
      if (result !== "failed" || finished.retried === 0)
        yield* handoff.value.reportBack({ ...row, failedEventIds: finished.failedEventIds });
      if (owed.length > 0) yield* handoff.value.workDone({ ...row, owed });
    }
    if (Option.isNone(bridge) || Option.isNone(lane)) return;
    yield* settleCardTaps(row.orgId, cardTaps);
    // These run again, so the line may follow, once the owner's own notice is out.
    if (
      outcome !== undefined &&
      outcome !== "partway" &&
      outcome !== "gave_up" &&
      outcome !== "replied"
    )
      yield* bridge.value.failed({
        orgId: row.orgId,
        wakeupId: row.wakeupId,
        lane: lane.value,
        outcome,
        told,
        ...(cause === undefined ? {} : { cause }),
      });
  });
  const routineContent = yield* Effect.serviceOption(RoutineContent.AvalonRoutineContent);
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const budget = yield* AvalonBudget.AvalonBudget;
  /**
   * The budget's say on claimed events, by priority and by who asked: a teammate's request
   * counts against the teammates' limit, never as the owner's.
   */
  const admitEvents = Effect.fn("WakeupRunner.admitEvents")(function* <
    E extends AvalonEvent & { readonly priority: "P0" | "P1" | "P2" | "P3" },
  >(orgId: AvalonOrgId, agentId: AvalonAgentId, events: ReadonlyArray<E>) {
    if (events.length === 0) return { atLimit: false, held: [] };
    // Read from the stored events, as their charge will be; one not found counts as a teammate's.
    const owners = new Set(
      (yield* sql<{ eventId: string }>`SELECT e.event_id AS "eventId" FROM avalon_events e
        WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId}
          AND e.event_id IN ${sql.in(events.map((event) => event.eventId))}
          AND NOT ${AvalonBudget.askedByTeammateSql(sql, "e")}`).map((row) => row.eventId),
    );
    const groups = new Map<string, Array<E>>();
    for (const event of events) {
      const asker = owners.has(event.eventId) ? "owner" : "teammate";
      const key = `${event.priority}:${asker}`;
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
    const atLimit: Array<boolean> = [];
    const held: Array<{
      readonly events: ReadonlyArray<E>;
      readonly heldBy: AvalonBudget.HeldBy;
      readonly nextReset: number;
    }> = [];
    for (const [key, group] of groups) {
      const [priority, asker] = key.split(":") as ["P0" | "P1" | "P2" | "P3", "owner" | "teammate"];
      const admission = yield* budget.admit(orgId, priority, asker);
      if (admission.allowed) atLimit.push(admission.atLimit);
      else
        held.push({
          events: group,
          heldBy: admission.heldBy ?? "org",
          nextReset: admission.nextReset,
        });
    }
    // At the limit only when all its work is: a teammate's spending never counts as the owner's.
    return { atLimit: atLimit.length > 0 && atLimit.every(Boolean), held };
  });
  const memory = yield* Memory.Memory;
  const writer = yield* Effect.serviceOption(Writer.MemoryWriter);
  const hooks = yield* Effect.serviceOption(AvalonWakeupHooks);
  const chat = yield* Effect.serviceOption(AvalonChatService);
  const chatRepository = yield* Effect.serviceOption(Repository.AvalonChatRepository);
  const chatHub = yield* Effect.serviceOption(AvalonChatHub);
  /** A batch's card redrawn (`bills/bills.ts`); a card that can't be is no reason to stop a turn. */
  const onCards = <E>(
    effect: Effect.Effect<
      void,
      E,
      SqlClient.SqlClient | Repository.AvalonChatRepository | AvalonChatHub
    >,
  ) =>
    Option.isNone(chatRepository) || Option.isNone(chatHub)
      ? Effect.void
      : effect.pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(Repository.AvalonChatRepository, chatRepository.value),
          Effect.provideService(AvalonChatHub, chatHub.value),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't redraw a bills card", { cause }),
          ),
        );
  const scope = yield* Effect.scope;
  const spaceChecks = new Set<AvalonOrgId>();
  const config = yield* Effect.serviceOption(ServerConfig);
  const fileSystem = yield* Effect.serviceOption(FileSystem.FileSystem);
  const billFiles = Option.map(Option.all([config, fileSystem]), ([config, fileSystem]) =>
    Context.make(ServerConfig, config).pipe(Context.add(FileSystem.FileSystem, fileSystem)),
  );
  const spaceFolders = Option.map(config, (config) => HostBackup.spaceFolders(config.baseDir));
  // Before it is full: agents' commands fail one by one for a while before a wake-up does, so a
  // low disk is cleared at once and the owner hears only when that was not enough.
  const lowOnSpace = (orgId: AvalonOrgId) =>
    Option.isNone(spaceFolders) || Option.isNone(chat)
      ? Effect.void
      : HostBackup.warnIfLowOnSpace(
          orgId,
          spaceFolders.value,
          HostBackup.readSpace,
          Option.isSome(care) ? care.value.clean("low_on_space") : undefined,
        ).pipe(
          Effect.provideService(AvalonChatService, chat.value),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon host space notice failed", { orgId, cause }),
          ),
        );
  // While the out-of-space notice stands, it is the one word on space.
  const warnIfLowOnSpace = Effect.fn("WakeupRunner.warnIfLowOnSpace")(function* (
    orgId: AvalonOrgId,
  ) {
    if (spaceChecks.has(orgId)) return;
    spaceChecks.add(orgId);
    yield* Effect.gen(function* () {
      if (Option.isSome(care) && (yield* care.value.troubleOpen(orgId, "space"))) return;
      yield* lowOnSpace(orgId);
    }).pipe(Effect.ensuring(Effect.sync(() => spaceChecks.delete(orgId))), Effect.forkIn(scope));
  }, Effect.uninterruptible);
  const prompt = yield* AvalonLeadPrompt;
  const github = yield* AvalonGitHubApi;
  const linkReader = yield* AvalonDeferralGithubReader;
  const turnContent = yield* AvalonTurnContent;
  const identity = yield* AvalonIdentity.AvalonIdentity;
  const floor = yield* Floor.AvalonFloor;
  const registry = yield* AvalonLeadRegistry.AvalonLeadRegistry;
  const projects = yield* ProjectService.ProjectService;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  // One subscription to T3's events serves every wait below; each would otherwise open its own.
  const runActivity = yield* PubSub.unbounded<string>();
  /** When the provider last worked on each waited-on wake-up's thread, by the event's own time. */
  const lastWork = new Map<string, number>();
  type SteerMessageChangeInput = {
    readonly chatId: AvalonChatId;
    readonly messageId: AvalonMessageId;
    readonly kind: "edited" | "deleted";
  };
  const steerHandlers = new Map<string, (input: SteerMessageChangeInput) => Effect.Effect<void>>();
  const pendingSteersBeforeWait = new Map<string, Array<SteerMessageChangeInput>>();
  const steerKey = (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) => `${orgId}:${wakeupId}`;
  const refusalLoop = makeRefusalLoop();
  // The same interrupt as Stop: the wake-up ends `interrupted` and its events settle, not requeue.
  const breakRefusalLoop = Effect.fn("WakeupRunner.breakRefusalLoop")(
    function* (threadId: ThreadId, itemId: string) {
      yield* Effect.logWarning("Avalon stopped a run stuck on failing tool calls", {
        threadId,
        limit: AVALON_MAX_CONSECUTIVE_REFUSALS,
      });
      const projection = yield* threads.getThreadRecords(threadId, []);
      yield* threads.interruptThread({
        projectId: projection.thread.projectId,
        threadId,
        commandId: CommandId.make(`${STORED_ID.refusalLoop}${itemId}`),
      });
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon could not stop a run stuck on failing tool calls", { cause }),
    ),
  );
  yield* threads.streamDomainEvents.pipe(
    Stream.runForEach((event) => {
      if (event.type === "thread.deleted")
        return sessionContext?.forget(event.threadId).pipe(provideSql) ?? Effect.void;
      const waited = lastWork.has(event.threadId);
      const at = waited ? activityAt(event) : undefined;
      if (at !== undefined)
        lastWork.set(event.threadId, Math.max(at, lastWork.get(event.threadId) ?? at));
      if (waited && event.type === "turn-item.updated" && refusalLoop.observe(event))
        return breakRefusalLoop(event.threadId, event.payload.id).pipe(Effect.forkScoped);
      return event.type === "run.updated" ||
        (event.type === "provider-turn.updated" && event.payload.completedAt !== null)
        ? PubSub.publish(runActivity, event.threadId)
        : Effect.void;
    }),
    Effect.sandbox,
    reconnect("run activity", Schedule.spaced("1 second")),
    Effect.forever,
    Effect.forkScoped,
  );
  /** Whether a turn's files left out are named to `bills_add`: only where the turn can call it. */
  const offersBillsAdd = Effect.fn("WakeupRunner.offersBillsAdd")(function* (
    turn: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
    },
    shared: boolean,
  ) {
    if (shared || (yield* billsOnly(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql))))
      return false;
    return yield* leadListsTool(turn.orgId, turn.agentId, "bills_add").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  });
  /**
   * A finished task's run is claimed with the task's text already in it: the turn carries the
   * task's own outside mark (`TaskWake` stamps the event) from the claim, before any tool call.
   */
  const markFinishedTasks = Effect.fn("WakeupRunner.markFinishedTasks")(function* (
    row: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
    claimedEvents: ReadonlyArray<{ readonly _tag: string; readonly eventId: string }>,
  ) {
    for (const event of claimedEvents) {
      if (event._tag !== "task.finished") continue;
      const stamp = yield* storedStamp(row.orgId, event.eventId).pipe(provideSql);
      if (stamp !== undefined)
        yield* markOutside(
          { orgId: row.orgId, wakeupId: row.wakeupId },
          stamp,
          undefined,
          "wakeup",
        ).pipe(provideSql);
    }
  });

  /**
   * A turn that takes up a run carries every finished task whose text its session already holds
   * there, so each check in the run sees the mark, not only a page decision.
   */
  const absorbTaken = (turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string }) =>
    absorbFinishedTasks({ orgId: turn.orgId, wakeupId: turn.wakeupId }).pipe(provideSql);

  const inheritTaken = Effect.fn("WakeupRunner.inheritTaken")(function* (
    row: typeof RunningRow.Type,
    run: OrchestrationV2Run,
    outside: boolean,
  ) {
    if (run.freshContext === true) return;
    const earlier = yield* wakeupOfRuns(
      sql,
      sql`SELECT run_id, thread_id, ordinal, payload_json
        FROM orchestration_v2_projection_runs
        WHERE thread_id = ${row.threadId} AND ordinal < ${run.ordinal}
          AND ordinal >= COALESCE((
            SELECT MAX(ordinal) FROM orchestration_v2_projection_runs
            WHERE thread_id = ${row.threadId} AND ordinal <= ${run.ordinal}
              AND json_extract(payload_json, '$.freshContext') = 1
              AND json_extract(payload_json, '$.startedAt') IS NOT NULL
          ), 0)`,
      sql`w.org_id = ${row.orgId} AND w.agent_id = ${row.agentId}
        AND w.wakeup_id <> ${row.wakeupId}`,
      "all",
    );
    yield* inheritSession({
      orgId: row.orgId,
      wakeupId: row.wakeupId,
      fromWakeupIds: earlier.map((wake) => wake.wakeupId),
      outside,
    }).pipe(provideSql);
    yield* inheritOwnMailbox(
      row,
      earlier.map((wake) => wake.wakeupId),
    ).pipe(provideSql);
  });
  const deferEvents = Effect.fn("WakeupRunner.deferEvents")(function* (
    input: Parameters<AvalonBudget.AvalonBudget["Service"]["defer"]>[0],
  ) {
    yield* budget.defer(input);
    yield* settleCardTaps(
      input.orgId,
      input.events.filter((event) => event._tag === "widget.action").map((event) => event.eventId),
    );
  });

  /** Who each finished-task event's work was for (`WorkFor.workFor`), by event id. */
  const finishedFor = Effect.fn("WakeupRunner.finishedFor")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    events: ReadonlyArray<{
      readonly eventId: string;
      readonly threadId: ThreadId;
      readonly taskIds: ReadonlyArray<string>;
    }>,
  ) {
    const found = new Map<string, ReadonlyArray<{ personId: AvalonPersonId; name: string }>>();
    for (const event of events) {
      const { subagents } = yield* threads.getThreadRecords(event.threadId, ["subagents"], {
        subagentIds: event.taskIds.map((taskId) => NodeId.make(taskId)),
      });
      const runIds = subagents.flatMap((task) =>
        event.taskIds.includes(task.id) && task.runId !== null ? [task.runId] : [],
      );
      const people = yield* WorkFor.workFor({ orgId, agentId, runIds }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      if (people.length > 0) found.set(event.eventId, people);
    }
    return found;
  });
  /** The people a completed wake-up's finished work was for, each by the event that brought it. */
  const workOwed = Effect.fn("WakeupRunner.workOwed")(
    function* (row: typeof RunningRow.Type) {
      const rows = yield* sql<{ eventId: string; threadId: string; taskIds: string }>`SELECT
          event_id AS "eventId", json_extract(json, '$.threadId') AS "threadId",
          json_extract(json, '$.taskIds') AS "taskIds"
        FROM avalon_events WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId}
          AND wakeup_id = ${row.wakeupId} AND tag = 'task.finished'
        ORDER BY event_id`;
      const found = yield* finishedFor(
        row.orgId,
        row.agentId,
        rows.map((one) => ({
          eventId: one.eventId,
          threadId: ThreadId.make(one.threadId),
          taskIds: Option.getOrElse(decodeTaskIds(one.taskIds), () => []),
        })),
      );
      return [...found].flatMap(([eventId, people]) =>
        people.map((one) => ({ eventId, personId: one.personId })),
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon finished-work owners unavailable", { cause }).pipe(
        Effect.as<ReadonlyArray<{ eventId: string; personId: AvalonPersonId }>>([]),
      ),
    ),
  );
  /**
   * A queued start whose item is gone, closed or changed since its card was drawn: the work it
   * would read is no longer what was started, so it runs no turn and its card asks again.
   */
  const staleStart = Effect.fn("WakeupRunner.staleStart")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
  ) {
    const [run] = yield* sql<{
      state: string;
      dueAt: number | null;
      onDue: string;
      snapshot: string;
    }>`SELECT state, due_at AS "dueAt", on_due AS "onDue", snapshot_json AS snapshot
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId} ORDER BY item_id`;
    if (run === undefined || run.state !== "started" || run.dueAt === null) return false;
    const snapshot = yield* decodeDeferralSnapshot(run.snapshot);
    if (snapshot.drawn === undefined) return false;
    const item = yield* memory.readItemQuietly(orgId, itemId, "triggers").pipe(
      Effect.map((found): { head: MemoryItemHead; body: string } | undefined => found),
      Effect.catchTags({ MemoryNotFound: () => Effect.undefined }),
    );
    if (
      item !== undefined &&
      deferralOpen(item.head) &&
      deferralFingerprint(item) === snapshot.drawn.fingerprint
    )
      return false;
    if (Option.isNone(chatRepository)) return false;
    const dueAt = run.dueAt;
    const onDue = yield* decodeOnDue(run.onDue);
    const now = yield* Clock.currentTimeMillis;
    const clock = { zone: yield* ownerZone(orgId), locale: yield* textLocale(orgId) };
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const redraw = yield* makeDeferralRedraw;
        yield* redraw({
          orgId,
          itemId,
          run: { state: "started", dueAt, onDue, snapshot },
          item,
          why: ["it changed before the work began"],
          clock,
          now,
        });
      }).pipe(
        Effect.provideService(Repository.AvalonChatRepository, chatRepository.value),
        Option.isSome(chatHub)
          ? Effect.provideService(AvalonChatHub, chatHub.value)
          : (effect) => effect,
      ),
    );
    return true;
  });
  const routePrivateReminder = Effect.fn("WakeupRunner.routePrivateReminder")(function* (
    event: Extract<AvalonEvent, { readonly _tag: "deferral.due" }>,
    itemId: AvalonMemoryItemId,
    wakeupId: AvalonWakeupId,
  ) {
    if (Option.isNone(deliveries)) return false;
    const { orgId, agentId, eventId } = event;
    const [pending] = yield* sql<{ chatId: AvalonChatId; ownerId: AvalonPersonId }>`
      SELECT d.chat_id AS "chatId", a.owner_person_id AS "ownerId"
      FROM avalon_lead_deliveries d JOIN avalon_agents a ON a.org_id = d.org_id AND a.agent_id = d.agent_id
      WHERE d.org_id = ${orgId} AND d.event_id = ${eventId} AND d.agent_id = ${agentId}
        AND d.status = 'pending' AND d.kind = 'reminder' AND json_type(d.state_json, '$.askedBy') IS NULL`;
    if (pending === undefined || !(yield* chatShared(sql, { orgId, chatId: pending.chatId })))
      return false;
    const read = yield* memory.readItemQuietly(orgId, itemId, "triggers").pipe(Effect.option);
    if (Option.isNone(read) || read.value.head.for_chat === true) return false;
    const author = yield* askerOf(sql, orgId, read.value.head.said_by);
    if (author?.personId !== pending.ownerId || author.left === true) return false;
    const chatId = yield* directChatWith(sql, orgId, pending.ownerId, agentId);
    if (chatId === undefined || chatId === pending.chatId) return false;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        if (
          !(yield* privateDirectChat(sql, orgId, chatId, pending.ownerId, agentId)) ||
          (yield* chatShared(sql, { orgId, chatId }))
        )
          return false;
        // The delivery sweep posts the stored fallback once the wake-up settles.
        const moved = yield* sql`UPDATE avalon_lead_deliveries SET chat_id = ${chatId}
          WHERE org_id = ${orgId} AND event_id = ${eventId}
            AND status = 'pending' AND chat_id = ${pending.chatId}
            AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = ${orgId} AND e.event_id = ${eventId}
              AND e.wakeup_id = ${wakeupId} AND e.state = 'claimed')
          RETURNING event_id`;
        return moved.length > 0;
      }),
    );
  });
  /**
   * A due run of a scheduled task that no longer exists, a question with nothing left to take, or
   * a task an agent was put on and is off now or closed: no prompt shows it (`AvalonLeadPrompt`), so
   * it starts no turn. A failed read keeps the event for the turn.
   */
  const goneBeforeTurn = Effect.fn("WakeupRunner.goneBeforeTurn")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId, event: AvalonEvent) {
      // Queued before the company's tasks moved to Spaces: nothing sends or answers these now.
      if (event._tag === "record.changed") return true;
      // Bills someone added, every one answered or taken back since they were queued.
      if (event._tag === "bills.read")
        return !(yield* Bills.stillToRead(orgId, event.bills).pipe(provideSql));
      if (event._tag !== "deferral.due") return false;
      const subject = event.subject;
      if (subject.type === "ask")
        return (
          event.chatId === undefined ||
          (yield* askTurnText({
            orgId,
            agentId: event.agentId,
            chatId: event.chatId,
            askId: subject.askId,
            ending: subject.ending,
            wakeupId,
          })) === undefined
        );
      if (subject.type === "deferral") return yield* staleStart(orgId, subject.itemId);
      if (subject.type === "reminder")
        return yield* routePrivateReminder(event, subject.itemId, wakeupId);
      if (subject.type === "scheduled_task") {
        const schedule = yield* AvalonSchedules.readSchedule(sql, orgId, subject.itemId);
        const manual = manualScheduledFire(subject.runId);
        const [hold] = yield* sql`SELECT 1 FROM avalon_scheduled_control
          WHERE org_id = ${orgId} AND id = ${scheduledId(schedule === undefined ? "memory" : "native", subject.itemId)}
            AND (deleted_at IS NOT NULL OR (paused_at IS NOT NULL AND (${manual ? 0 : 1} OR paused_by_owner = 1)))
          ORDER BY id LIMIT 1`;
        if (hold !== undefined) return true;
        if (schedule !== undefined) {
          // Paused, or its setter gone, since it was queued: the run is dropped.
          const task = yield* AvalonSchedules.readNativeTask(sql, schedule.taskId);
          if (task === undefined || !(yield* AvalonSchedules.runnable(sql, schedule, task)))
            return true;
          // Feeds filled the numbers list that Spaces replaced, and nothing records there any more.
          return schedule.sourceEvent.startsWith(STORED_ID.numbers);
        }
        return yield* memory
          .readItemQuietly(orgId, subject.itemId, "triggers")
          .pipe(Effect.as(false), Effect.catchTags({ MemoryNotFound: () => Effect.succeed(true) }));
      }
      if (
        subject.type !== "question" ||
        subject.undone === true ||
        subject.answered === true ||
        subject.lapsed === true
      )
        return false;
      return true;
    },
    (effect) =>
      effect.pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.orElseSucceed(() => false),
      ),
  );
  /** A Space's wake in the words its chat may read now. One that can't be read starts no turn. */
  const spaceWake = <E extends Parameters<typeof wakeNow>[0]>(event: E) =>
    wakeNow(event).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catch((error) =>
        Effect.logWarning("Space wake could not be read", {
          orgId: event.orgId,
          eventId: event.eventId,
          error: String(error),
        }).pipe(Effect.as(undefined)),
      ),
    );
  const settings = yield* ServerSettingsService;
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry);
  const paused = (orgId: AvalonOrgId) =>
    isOrgPaused(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const postMemoryNotice = Effect.fn("WakeupRunner.postMemoryNotice")(
    function* (row: typeof RunningRow.Type, key: string, body: string) {
      if (Option.isNone(chat)) return;
      const service = chat.value;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const reply = yield* turnChat(row);
          if (reply === undefined || (yield* destination(row, reply.chatId)) !== "allowed") return;
          yield* service.notice({
            orgId: row.orgId,
            chatId: AvalonChatId.make(reply.chatId),
            messageId: AvalonMessageId.make(`${STORED_ID.memoryDash}${key}:${row.wakeupId}`),
            body,
            audience: "chat",
          });
        }).pipe(provideSql),
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon memory outcome notice failed", { cause }),
    ),
  );
  const recordMemory = Effect.fn("WakeupRunner.recordMemory")(function* (
    row: typeof RunningRow.Type,
    { commit, conflicts }: { commit: string; conflicts?: ReadonlyArray<string> },
  ) {
    yield* sql`UPDATE avalon_wakeups SET memory_commit = ${commit}
      WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
    if (conflicts !== undefined && conflicts.length > 0)
      yield* postMemoryNotice(
        row,
        "conflict",
        `Avalon Flow couldn’t save ${conflicts.map((title) => `“${title.replace(/\s+/g, " ").trim()}”`).join(", ")} because memory changed while this turn was running.`,
      );
  });
  const wasStopped = (row: typeof RunningRow.Type) =>
    AvalonEventQueue.wasPersonStopped(row).pipe(provideSql);
  const sharedTurn = (row: typeof RunningRow.Type) =>
    effectiveAudience(row).pipe(
      provideSql,
      Effect.map((audience) => audience === "shared"),
    );
  const isAborted = (row: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  }) => aborted(row).pipe(provideSql);
  const leadThreadIds = Effect.fn("WakeupRunner.leadThreadIds")(function* (orgId: AvalonOrgId) {
    const rows = yield* sql<{
      threadId: string;
    }>`SELECT thread_id AS "threadId" FROM avalon_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL
      UNION SELECT thread_id FROM avalon_agent_threads WHERE org_id = ${orgId} AND ended_at IS NULL
      UNION SELECT thread_id FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running'
        AND thread_id IS NOT NULL ORDER BY 1`;
    return new Set(rows.map((row) => row.threadId));
  });
  const threadActivity = Effect.fn("WakeupRunner.threadActivity")(function* (orgId: AvalonOrgId) {
    const leadThreads = yield* leadThreadIds(orgId);
    return yield* Stream.fromPubSub(runActivity).pipe(
      Stream.filter((threadId) => leadThreads.has(threadId)),
      Stream.runHead,
    );
  });

  const lead = Effect.fn("WakeupRunner.lead")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
  ) {
    const [row] = yield* sql`SELECT l.org_id AS "orgId", l.agent_id AS "agentId", l.name,
      l.level, l.thread_id AS "threadId", l.models_json AS model, o.name AS "orgName", a.retired_at AS "retiredAt"
      FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      JOIN avalon_orgs o ON o.org_id = l.org_id WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}`;
    return yield* decodeLead(row);
  });
  // One pass per retirement; a lead restored and retired again gets another.
  const retired = new Set<string>();
  const retire = Effect.fn("WakeupRunner.retire")(function* (record: typeof LeadRow.Type) {
    if (record.retiredAt === null) return;
    const pass = `${record.agentId}:${record.retiredAt}`;
    if (retired.has(pass)) return;
    yield* queue.expireAgent(record.orgId, record.agentId);
    // The owner's thread and every chat's.
    const live = yield* sql<{ threadId: ThreadId }>`SELECT thread_id AS "threadId"
      FROM avalon_agent_threads WHERE org_id = ${record.orgId} AND agent_id = ${record.agentId}
        AND ended_at IS NULL ORDER BY thread_id`;
    for (const threadId of new Set([
      ...(record.threadId === null ? [] : [record.threadId]),
      ...live.map((row) => row.threadId),
    ])) {
      yield* threads
        .stopDelegatedTasks({
          threadId,
          commandId: CommandId.make(`${STORED_ID.retired}${threadId}:${record.retiredAt}`),
          reason: "This agent was retired.",
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not stop a retired agent's tasks", { threadId, cause }),
          ),
        );
      const stopped = yield* threads.forceStopThread({ threadId });
      if (stopped.outcome === "releasing") return;
      yield* sessionContext?.forget(threadId).pipe(provideSql) ?? Effect.void;
      yield* identity
        .endAgentThread({ orgId: record.orgId, threadId })
        .pipe(Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }));
    }
    retired.add(pass);
  });
  const capture = Effect.fn("WakeupRunner.capture")(function* (
    row: typeof RunningRow.Type,
    completed: boolean,
    snapshot?: PendingSnapshot,
  ) {
    if (row.threadId === null) return;
    const threadId = row.threadId;
    const unread = sessionContext?.take(threadId) !== undefined;

    if (row.runId === null) return;
    const runIds = new Set([row.runId]);
    const runs = yield* runsFrom(threads, threadId, row.runId);
    for (const run of runs) {
      if (
        AvalonIdentity.isAdoptedRunMessage(row.wakeupId, run.userMessageId) ||
        (run.restartContinuationOfRunId !== undefined &&
          runIds.has(run.restartContinuationOfRunId)) ||
        (run.usageLimitContinuationOfRunId !== undefined &&
          runIds.has(run.usageLimitContinuationOfRunId))
      )
        runIds.add(run.id);
    }
    // Every attempt of those runs, retries and steering restarts included, by T3's run index.
    const attempts = yield* sql<{
      attemptId: string;
      runId: RunId;
    }>`SELECT attempt_id AS "attemptId", run_id AS "runId"
      FROM orchestration_v2_projection_run_attempts
      WHERE thread_id = ${row.threadId} AND run_id IN ${sql.in([...runIds])} ORDER BY attempt_id`;
    const { thread, providerTurns } = yield* threads.getThreadRecords(
      row.threadId,
      ["providerTurns"],
      {
        providerTurnAttemptIds: attempts.map((attempt) => RunAttemptId.make(attempt.attemptId)),
      },
    );
    const usage = providerTurns.map((turn) => ({
      providerTurnId: turn.id,
      ...(turn.turnTokenUsage === undefined ? {} : { turnTokenUsage: turn.turnTokenUsage }),
      ...(turn.tokenUsage === undefined ? {} : { tokenUsage: turn.tokenUsage }),
      usedTokens: turn.tokenUsage?.usedTokens,
    }));
    const last = providerTurns.reduce<(typeof providerTurns)[number] | undefined>(
      (latest, turn) =>
        turn.startedAt !== null &&
        (latest?.startedAt == null ||
          DateTime.toEpochMillis(turn.startedAt) >= DateTime.toEpochMillis(latest.startedAt))
          ? turn
          : latest,
      undefined,
    );
    const usedRunId = attempts.find((attempt) => attempt.attemptId === last?.runAttemptId)?.runId;
    const usedRun = runs.find((run) => run.id === usedRunId);
    const charge = budget.charge({
      orgId: row.orgId,
      wakeupId: row.wakeupId,
      usage,
      ...(usedRun === undefined
        ? {}
        : {
            planRoute: {
              instanceId: usedRun.providerInstanceId,
              model: usedRun.modelSelection.model,
            },
          }),
    });
    yield* Option.isSome(providerRegistry)
      ? charge.pipe(Effect.provideService(ProviderRegistry, providerRegistry.value))
      : charge;
    // What the session carried and what the provider read from or wrote to its prompt cache; the
    // endpoint's "Avalon endpoint tool list." line has the tool list's hash for the same thread.
    yield* Effect.gen(function* () {
      const toolListSha = agentSessions?.lastToolList(threadId) ?? null;
      const contextTokens = last?.tokenUsage?.usedTokens ?? null;
      const completedAt = last?.completedAt ?? last?.startedAt;
      const lastRequestAt = completedAt == null ? null : DateTime.toEpochMillis(completedAt);
      const firstForkRead = yield* recordCachePartTurn(row, threadId, lastRequestAt).pipe(
        provideSql,
      );
      // A throwaway that sent its parent chat's saved summary used it up once its request went
      // out: today that wake resets the chat. One that never sent leaves the summary as it was.
      if (
        threadId.startsWith(OWNER_FORK_THREAD_PREFIX) &&
        lastRequestAt !== null &&
        sessionContext !== undefined
      ) {
        const [own] = yield* sql<{ summarized: number | null; chatId: string | null }>`SELECT
            json_extract(w.carry_json, '$.reason') = 'summary'
              AND json_type(w.carry_json, '$.throwaway') = 'true' AS summarized,
            t.chat_id AS "chatId"
          FROM avalon_wakeups w
          JOIN avalon_agent_threads t ON t.org_id = w.org_id AND t.thread_id = w.thread_id
          WHERE w.org_id = ${row.orgId} AND w.wakeup_id = ${row.wakeupId}`;
        const parent =
          own?.summarized === 1 && own.chatId !== null
            ? yield* ownerThreadOf(row.orgId, row.agentId, own.chatId)
            : undefined;
        if (parent !== undefined) yield* sessionContext.forget(parent).pipe(provideSql);
      }
      // A copy whose request was answered read its chat's opening, as the same wake run on the
      // parent would today: it counts on the parent's part, so keep-warm times from it. One refused
      // before any frame read nothing, as today's refused wake records nothing.
      if (
        threadId.startsWith(OWNER_FORK_THREAD_PREFIX) &&
        lastRequestAt !== null &&
        last?.startedAt != null
      ) {
        const [parent] = yield* sql<CachePart & { threadId: ThreadId }>`SELECT p.fingerprint,
            p.org_id AS "orgId", w.agent_id AS "agentId", p.seat, p.model, w.thread_id AS "threadId"
          FROM avalon_wakeups w JOIN avalon_cache_parts p ON p.fingerprint = w.cache_part
          JOIN avalon_agent_threads t ON t.org_id = w.org_id AND t.thread_id = w.thread_id
          JOIN avalon_agent_threads ft ON ft.org_id = w.org_id AND ft.thread_id = ${threadId}
          WHERE w.org_id = ${row.orgId} AND w.agent_id = ${row.agentId} AND w.kind = 'turn'
            AND t.chat_id = ft.chat_id
            AND substr(w.thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) = ${OWNER_CHAT_THREAD_PREFIX}
          ORDER BY w.started_at DESC, w.wakeup_id DESC LIMIT 1`;
        if (parent !== undefined) {
          const { threadId: parentThread, ...part } = parent;
          const saved = yield* (
            sessionContext
              ?.previous({
                orgId: row.orgId,
                agentId: row.agentId,
                threadId: parentThread,
              })
              .pipe(provideSql) ?? Effect.undefined
          );
          yield* recordCopyRequest(
            part,
            {
              wakeupId: row.wakeupId,
              startedAt: DateTime.toEpochMillis(last.startedAt),
              lastRequestAt,
              read: firstForkRead,
            },
            threadId,
            saved?.roster === undefined
              ? undefined
              : {
                  scope: savedScope(saved.roster, yield* settings.getSettings),
                  sha: saved.roster.sha,
                },
          ).pipe(provideSql);
        }
      }
      if (firstForkRead !== undefined)
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.forkRead', ${firstForkRead})
          WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
      const { now, wallNow } = yield* carryClocks;
      const lastRequestAvalonAt = lastRequestAt === null ? null : now - (wallNow - lastRequestAt);
      const [shadow] = yield* sql<{
        background: number | null;
        carry: number | null;
        reason: string | null;
        chatId: string | null;
        chatSeq: number | null;
        chatChangeSeq: number | null;
        sent: string | null;
        bootId: string | null;
        beside: number | null;
        previousContext: number | null;
      }>`
        UPDATE avalon_wakeups SET context_tokens = ${contextTokens}, last_request_at = ${lastRequestAt},
          last_request_avalon_at = ${lastRequestAvalonAt},
          carry_json = json_set(carry_json, '$.toolListSha', ${toolListSha})
        WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}
        RETURNING json_extract(carry_json, '$.background') AS background,
          json_extract(carry_json, '$.carry') AS carry,
          json_extract(carry_json, '$.reason') AS reason,
          json_extract(carry_json, '$.sent') AS sent,
          json_extract(carry_json, '$.bootId') AS "bootId",
          json_extract(delta_json, '$.beside') AS beside,
          json_extract(carry_json, '$.contextTokens') AS "previousContext",
          json_extract(carry_json, '$.cursor.chatId') AS "chatId",
          json_extract(carry_json, '$.cursor.chatSeq') AS "chatSeq",
          json_extract(carry_json, '$.cursor.chatChangeSeq') AS "chatChangeSeq"`;
      if (
        completed &&
        (unread ||
          (shadow?.sent === "carried" &&
            shadow.beside === 1 &&
            shadow.bootId !== null &&
            shadow.bootId !== bootId))
      ) {
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('true'))
          WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
        yield* Effect.logWarning("Avalon carried turn context not read", {
          wakeupId: row.wakeupId,
        });
      }
      // Under the old rule a turn that read outside text leaves no session to carry.
      const marked =
        snapshot !== undefined &&
        (yield* settings.getSettings).avalonSessionOutsideEndsCarry &&
        (yield* outsideRead(row));
      const ownerScoped = threadId.startsWith(OWNER_CHAT_THREAD_PREFIX);
      if (marked && !ownerScoped && snapshot?.audience !== undefined && shadow?.sent === "carried")
        yield* sessionContext?.forget(threadId).pipe(provideSql) ?? Effect.void;
      if (shadow?.chatId != null && shadow.chatSeq !== null && shadow.chatChangeSeq !== null) {
        const cursor = yield* captureChatCursor(row, {
          chatId: shadow.chatId,
          chatSeq: shadow.chatSeq,
          chatChangeSeq: shadow.chatChangeSeq,
        }).pipe(provideSql, Effect.option);
        if (Option.isSome(cursor)) {
          const held = yield* encodeShadowJson(cursor.value.heldChatChanges);
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json,
            '$.cursor.chatSeq', ${cursor.value.chatSeq},
            '$.cursor.heldChatChanges', json(${held}), '$.cursorCaptured', json('true'))
            WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
          if (
            completed &&
            !unread &&
            snapshot !== undefined &&
            (ownerScoped
              ? snapshot.seen !== undefined &&
                (yield* ownerSessionAudience(row, shadow.chatId).pipe(
                  Effect.flatMap((scope) =>
                    scope !== undefined && scope.audience === (snapshot.audience ?? null)
                      ? ownerSessionWake(row, shadow.chatId!, scope)
                      : Effect.succeed(false),
                  ),
                  provideSql,
                ))
              : snapshot.audience !== undefined && (yield* singleChatWake(row, shadow.chatId))) &&
            sessionContext !== undefined &&
            last?.providerThreadId != null &&
            !marked &&
            !threadId.startsWith(OWNER_FORK_THREAD_PREFIX)
          ) {
            const [native] = yield* sql<{ id: string | null }>`
              SELECT json_extract(payload_json, '$.nativeThreadRef.nativeId') AS id
                FROM orchestration_v2_projection_provider_threads
                WHERE provider_thread_id = ${last.providerThreadId} AND thread_id = ${threadId}`;
            if (native?.id != null) {
              const roster = cacheSessions?.roster(threadId);
              yield* sessionContext.remember(
                {
                  ...row,
                  threadId,
                  chatId: AvalonChatId.make(shadow.chatId),
                  providerThreadId: last.providerThreadId,
                  nativeSessionId: native.id,
                },
                {
                  ...snapshotSignatures(snapshot),
                  ...(snapshot.seen === undefined ? {} : { seen: snapshot.seen }),
                  ...(snapshot.audience === undefined ? {} : { audience: snapshot.audience }),
                  ...(snapshot.standing === undefined ? {} : { standing: snapshot.standing }),
                  ...cursor.value,
                  ...(roster === undefined ? {} : { roster }),
                },
              );
            }
          }
        } else {
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.cursor', NULL)
            WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
        }
      }
      const tokens = (pick: (usage: TurnTokenUsage) => number | undefined) =>
        providerTurns.reduce(
          (total, turn) =>
            total + (turn.turnTokenUsage === undefined ? 0 : (pick(turn.turnTokenUsage) ?? 0)),
          0,
        );
      const written = tokens((usage) => usage.cacheCreationTokens);
      const previousContext = shadow?.previousContext;
      // A copy whose request went out is a hit or a miss by its first read, whatever came after.
      const sentCopy = shadow?.sent === "fork" && lastRequestAt !== null;
      if (
        (completed || sentCopy) &&
        (shadow?.sent === "carried" || shadow?.sent === "fork") &&
        previousContext != null &&
        previousContext > 0
      ) {
        const growth = contextTokens === null ? null : contextTokens - previousContext;
        const missed =
          shadow.sent === "fork" && firstForkRead !== undefined
            ? firstForkRead < previousContext / 2
            : shadow.sent === "fork" && !completed
              ? // Sent, never measured, then failed: it may have written the whole history, so it
                // counts as a miss and two of them pause copying.
                true
              : growth !== null && written - Math.max(growth, 0) >= previousContext / 2;
        if (missed) {
          yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.missed', json('true'))
            WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
          yield* Effect.logInfo(
            shadow.sent === "fork"
              ? "Avalon fork missed the cache"
              : "Avalon carried turn missed the cache",
            {
              wakeupId: row.wakeupId,
              contextTokens: previousContext,
              written,
              growth,
              ...(firstForkRead === undefined ? {} : { read: firstForkRead }),
            },
          );
        }
      }
      const [compaction] = yield* sql`SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND run_id IN ${sql.in([...runIds])}
          AND type = 'compaction' LIMIT 1`;
      if (compaction !== undefined)
        yield* sql`UPDATE avalon_wakeups SET carry_json = json_set(carry_json, '$.compacted', json('true'))
          WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId}`;
      const toolResults = yield* sql<{ tool: string; results: number; chars: number }>`
        WITH results AS (
          SELECT CASE type
            WHEN 'dynamic_tool' THEN substr(COALESCE(json_extract(payload_json, '$.toolName'), type), 1, 128)
            ELSE type END AS tool,
            CASE
              WHEN type = 'file_change' THEN json_extract(payload_json, '$.diffStr')
              WHEN type = 'web_search' THEN payload_json -> '$.results'
              WHEN json_type(payload_json, '$.output') = 'text' THEN json_extract(payload_json, '$.output')
              ELSE payload_json -> '$.output'
            END AS result
          FROM orchestration_v2_projection_turn_items
          WHERE thread_id = ${threadId} AND run_id IN ${sql.in([...runIds])}
            AND type IN ('dynamic_tool', 'command_execution', 'file_change', 'web_search')
        )
        SELECT tool, COUNT(*) AS results, SUM(length(result)) AS chars
        FROM results WHERE result IS NOT NULL
        GROUP BY tool ORDER BY chars DESC, tool LIMIT 12`;
      const hostSettings = yield* settings.getSettings;
      const driver = driverOf(hostSettings, thread.modelSelection);
      const [lead] = yield* sql<{ domain: string }>`SELECT domain FROM avalon_leads
        WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} ORDER BY agent_id`;
      yield* Effect.logInfo("Avalon wake-up context.", {
        agentId: row.agentId,
        wakeupId: row.wakeupId,
        threadId,
        threadKind: threadId.startsWith(TRIAGE_THREAD_PREFIX)
          ? "triage"
          : threadId.startsWith(REVIEW_THREAD_PREFIX)
            ? "review"
            : threadId.startsWith(BILLS_THREAD_PREFIX)
              ? "bills"
              : threadId.startsWith(SHARED_THREAD_PREFIX)
                ? "shared"
                : "owner",
        seat:
          lead === undefined
            ? null
            : isEngineeringDomain(lead.domain)
              ? "engineering"
              : (avalonCharacterSeat(lead.domain) ?? "custom"),
        driver: driver ?? null,
        model: thread.modelSelection.model,
        background: shadow?.background === 1,
        instructionsSha256:
          driver === undefined
            ? null
            : sha256Hex(
                leadThreadInstructions(threadId, driver, hostSettings.avalonInstructionPlacement),
              ),
        providerTurns: providerTurns.length,
        contextTokens,
        lastRequestAt,
        toolResults,
        carry: shadow?.carry == null ? null : { carry: shadow.carry === 1, reason: shadow.reason },
        inputTokens: tokens((usage) => usage.inputTokens),
        cacheReadTokens: tokens((usage) => usage.cachedInputTokens),
        cacheWriteTokens: written,
      });
    }).pipe(
      provideSql,
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon wake-up context log failed", { cause }),
      ),
    );
  });
  const endDisposable = Effect.fn("WakeupRunner.endDisposable")(
    function* (row: typeof RunningRow.Type) {
      const threadId = row.threadId;
      if (threadId === null || !threadId.startsWith(OWNER_FORK_THREAD_PREFIX)) return;
      yield* sessionContext?.forget(threadId).pipe(provideSql) ?? Effect.void;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* identity.endAgentThread({ orgId: row.orgId, threadId });
          const [fork] = yield* sql<{ chatId: string | null }>`SELECT chat_id AS "chatId"
            FROM avalon_agent_threads WHERE org_id = ${row.orgId} AND thread_id = ${threadId}`;
          const clean =
            fork?.chatId == null
              ? null
              : ((yield* ownerThreadOf(row.orgId, row.agentId, fork.chatId)) ?? null);
          yield* sql`UPDATE avalon_leads SET thread_id = ${clean}
            WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} AND thread_id = ${threadId}`;
        }),
      );
    },
    (effect, row) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Avalon could not end a disposable wake thread", {
            threadId: row.threadId,
            cause,
          }),
        ),
      ),
  );
  const clearQuietMark = (orgId: AvalonOrgId, wakeupId: AvalonWakeupId, before?: number) =>
    sql`UPDATE avalon_wakeups SET quiet_since = NULL
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
        AND ${before === undefined ? sql`quiet_since IS NOT NULL` : sql`quiet_since < ${before}`}`.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't clear its quiet run", { orgId, wakeupId, cause }),
      ),
    );
  const endQuietWait = Effect.fn("WakeupRunner.endQuietWait")(
    function* (row: typeof RunningRow.Type) {
      const { orgId, wakeupId } = row;
      yield* clearQuietMark(orgId, wakeupId);
      if (Option.isNone(chat)) return;
      const [wake] = yield* sql<{ status: string }>`SELECT status FROM avalon_wakeups
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      yield* closeQuietRunCards(row, wake?.status).pipe(
        Effect.provideService(AvalonChatService, chat.value),
        provideSql,
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't close its quiet run cards", { cause }),
    ),
  );
  const preserveFollowUpGrant = Effect.fn("WakeupRunner.preserveFollowUpGrant")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    wakeupId: AvalonWakeupId,
    now: number,
  ) {
    // If this wake-up consumed the latest open floor run's grant (for instance, a new message
    // opened a fresh run mid-turn while steering was closed) and queued person events still wait
    // for this agent in that chat, leave one fresh grant on that open run for the follow-up turn.
    const runs = yield* sql<{ runId: string; chatId: string }>`
      SELECT r.run_id AS "runId", r.chat_id AS "chatId"
      FROM avalon_floor_runs r
      JOIN avalon_chat_members m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
        AND m.principal_kind = 'agent' AND m.agent_id = ${agentId} AND m.left_at IS NULL
      JOIN avalon_agents a ON a.org_id = r.org_id AND a.agent_id = ${agentId}
        AND a.retired_at IS NULL
      WHERE r.org_id = ${orgId} AND r.state = 'open'
        AND EXISTS (SELECT 1 FROM avalon_floor_grants g
          WHERE g.org_id = r.org_id AND g.run_id = r.run_id AND g.agent_id = ${agentId}
            AND g.consumed_wakeup_id = ${wakeupId})
        AND NOT EXISTS (SELECT 1 FROM avalon_floor_grants u
          WHERE u.org_id = r.org_id AND u.run_id = r.run_id AND u.agent_id = ${agentId}
            AND u.consumed_at IS NULL)
        AND EXISTS (SELECT 1 FROM avalon_events e
          WHERE e.org_id = r.org_id AND e.agent_id = ${agentId} AND e.state = 'queued'
            AND e.replied_at IS NULL AND e.tag IN ${sql.in(PERSON_TAGS)}
            AND json_extract(e.json, '$.chatId') = r.chat_id)
      ORDER BY r.opened_at DESC, r.rowid DESC`;
    for (const run of runs) {
      yield* sql`INSERT INTO avalon_floor_grants (org_id, token, run_id, chat_id, agent_id, expires_at)
        VALUES (${orgId}, ${`split:${yield* ulid}`}, ${run.runId}, ${run.chatId}, ${agentId}, ${now + RUN_SILENCE_MS})`;
    }
  });
  const releaseOmitted = Effect.fn("WakeupRunner.releaseOmitted")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    wakeupId: AvalonWakeupId,
    omittedEvents: ReadonlyArray<AvalonEvent>,
  ) {
    if (omittedEvents.length === 0) return;
    const eventIds = omittedEvents.map((event) => event.eventId);
    const now = yield* Clock.currentTimeMillis;
    const personChats = [
      ...new Set(
        omittedEvents.flatMap((event) =>
          isPersonTag(event._tag) && "chatId" in event ? [event.chatId] : [],
        ),
      ),
    ];
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* queue.release({
          orgId,
          wakeupId,
          eventIds,
          notBefore: now,
          countAttempt: false,
        });
        // Splitting one claimed human batch across wake-ups keeps a reply grant on the open run so
        // the next wake-up can still post its reply after this one consumes its own grant.
        for (const chatId of personChats) {
          yield* sql`INSERT INTO avalon_floor_grants (org_id, token, run_id, chat_id, agent_id, expires_at)
            SELECT r.org_id, ${`split:${yield* ulid}`}, r.run_id, r.chat_id, ${agentId}, ${now + RUN_SILENCE_MS}
            FROM avalon_floor_runs r
            WHERE r.org_id = ${orgId} AND r.chat_id = ${chatId} AND r.state = 'open'
              AND EXISTS (SELECT 1 FROM avalon_floor_grants g
                WHERE g.org_id = r.org_id AND g.run_id = r.run_id AND g.agent_id = ${agentId}
                  AND (g.consumed_at IS NULL OR g.consumed_wakeup_id = ${wakeupId}))
            ORDER BY r.opened_at DESC, r.rowid DESC LIMIT 1`;
        }
      }),
    );
  });
  const finishStaged = Effect.fn("WakeupRunner.finishStaged")(function* (
    row: typeof RunningRow.Type,
    interrupted: boolean,
  ) {
    // An interrupted wake-up lands what it staged: the agent may already have said it saved it,
    // and its events may be done. Otherwise, staged changes are dropped.
    if (Option.isSome(writer)) {
      const memory = writer.value;
      const landed =
        interrupted &&
        !(yield* wasStopped(row)) &&
        !(yield* paused(row.orgId)) &&
        !(yield* isAborted(row)) &&
        (!(yield* sharedTurn(row)) ||
          (yield* recordedAudience(row).pipe(provideSql)) === "shared") &&
        (yield* memory.staged(row.orgId, row.wakeupId).pipe(Effect.orElseSucceed(() => false)))
          ? yield* memory.commitWakeup(row.orgId, row.wakeupId, "completed").pipe(
              Effect.tap((saved) => recordMemory(row, saved)),
              Effect.as(true),
              Effect.catchCause((cause) =>
                Effect.logError("Avalon couldn't land a stopped wake-up's memory", {
                  orgId: row.orgId,
                  agentId: row.agentId,
                  wakeupId: row.wakeupId,
                  cause,
                }).pipe(
                  // The agent may have said it saved this; the chat it answered hears it didn't.
                  Effect.andThen(postMemoryNotice(row, "lost", STOPPED_MEMORY_LOST)),
                  Effect.as(false),
                ),
              ),
            )
          : false;
      if (!landed) yield* memory.discard(row.orgId, row.wakeupId).pipe(Effect.ignore);
    }
  });
  const wait = Effect.fn("WakeupRunner.wait")(
    function* (
      row: typeof RunningRow.Type,
      projectId: ProjectId,
      snapshot?: PendingSnapshot,
      recoveringInterruptedRun = false,
      steeringOpen = true,
    ) {
      if (row.threadId === null || row.runId === null) return;
      const threadId = row.threadId;
      const runId = row.runId;
      const { orgId, agentId, wakeupId } = row;
      // A crash can leave a number reserved on an event before the thread has its message.
      // Reusing it would count the next question as confirmation of the missing one.
      const steerPrefix = AvalonIdentity.steerMessagePrefix(wakeupId);
      const [steerHistory] = yield* sql<{
        count: number;
        framed: number | null;
        background: number | null;
      }>`
        SELECT MAX(COALESCE(MAX(CAST(substr(message_id, ${steerPrefix.length + 1}) AS INTEGER)), 0),
          COALESCE((SELECT MAX(json_extract(json, '$._reply.steer')) FROM avalon_events
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}), 0)) AS count,
          MAX(instr(json_extract(payload_json, '$.text'), ${STEER_CLOSING}) > 0) AS framed,
          (SELECT json_extract(carry_json, '$.background') FROM avalon_wakeups
            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}) AS background
        FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
          AND substr(message_id, 1, ${steerPrefix.length}) = ${steerPrefix}`;
      const steering = {
        // A background run uses a different model, not the one chosen for people's messages.
        // A wake-up that omitted older events leaves steering closed so those released events run next.
        open: steerHistory?.background !== 1 && steeringOpen,
        turnEnded: yield* Deferred.make<void>(),
        turnChanged: yield* Deferred.make<void>(),
        nextOrdinal: (steerHistory?.count ?? 0) + 1,
        framed: steerHistory?.framed === 1,
        lock: yield* Semaphore.make(1),
        pendingChanges: [] as Array<SteerMessageChangeInput>,
      };
      const waitingSince = yield* Clock.currentTimeMillis;
      lastWork.set(threadId, waitingSince);
      refusalLoop.forget(threadId);
      const lastActivity = () => lastWork.get(threadId) ?? waitingSince;
      const quietUntil = () => lastActivity() + RUN_SILENCE_MS;
      // The grant lasts as long as the wake-up may run, so a slow first reply still lands.
      const holdFloor = Effect.fn("WakeupRunner.holdFloor")(function* (whileWaiting = false) {
        const claimed = yield* sql<{ messageId: string }>`
          SELECT json_extract(json, '$.messageId') AS "messageId" FROM avalon_events
          WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
            AND tag IN ${sql.in(PERSON_TAGS)} ORDER BY event_id`;
        yield* floor.renew({
          orgId,
          agentId,
          until: whileWaiting ? (yield* Clock.currentTimeMillis) + RUN_SILENCE_MS : quietUntil(),
          messageIds: claimed.map((event) => AvalonMessageId.make(event.messageId)),
        });
      });
      const keepFloor = (whileWaiting = false) =>
        holdFloor(whileWaiting).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon could not hold a working wake-up's floor", {
              orgId,
              wakeupId,
              cause,
            }),
          ),
        );
      const steerGuardBlocked = Effect.fn("WakeupRunner.steerGuardBlocked")(function* () {
        if (
          (yield* isAborted(row)) ||
          (yield* wasStopped(row)) ||
          (yield* audienceChanged({ orgId, agentId, wakeupId }).pipe(provideSql))
        )
          return true;
        if (
          threadId.startsWith(OWNER_CHAT_THREAD_PREFIX) ||
          threadId.startsWith(OWNER_FORK_THREAD_PREFIX)
        ) {
          const ok = yield* Effect.gen(function* () {
            const [scope] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
              FROM avalon_agent_threads WHERE org_id = ${orgId} AND thread_id = ${threadId}
                AND chat_id IS NOT NULL AND ended_at IS NULL`;
            if (scope === undefined) return false;
            const owner = yield* ownerSessionAudience(row, scope.chatId);
            return owner !== undefined && (yield* ownerSessionWake(row, scope.chatId, owner));
          }).pipe(provideSql);
          if (!ok) return true;
        }
        return false;
      });
      const canDeliver = Effect.gen(function* () {
        if (yield* wasStopped(row)) return false;
        return !(yield* AvalonEventQueue.hasTerminalReplyReceipt(row).pipe(provideSql));
      });
      const deliverMessageChange = Effect.fn("WakeupRunner.deliverMessageChange")(function* (
        input: SteerMessageChangeInput,
      ) {
        if (!steering.open || (yield* Deferred.isDone(steering.turnEnded))) return false;
        if (yield* steerGuardBlocked()) {
          steering.open = false;
          return false;
        }
        const first = !steering.framed;
        const steerText = yield* prompt.steerMessageChange({
          orgId,
          agentId,
          wakeupId,
          chatId: input.chatId,
          messageId: input.messageId,
          kind: input.kind,
          first,
        });
        if (steerText === null) return false;
        const n = steering.nextOrdinal++;
        const messageId = MessageId.make(AvalonIdentity.steerMessageId(wakeupId, n));
        const deliver = Effect.gen(function* () {
          yield* holdFloor();
          if (!(yield* canDeliver)) return false;
          return yield* threads
            .sendToThread({
              commandId: CommandId.make(`${STORED_ID.steer}${wakeupId}:${n}:steer`),
              projectId,
              threadId,
              messageId,
              text: steerText,
              attachments: [],
              mode: "steer",
              createdBy: "system",
              creationSource: "server",
            })
            .pipe(
              Effect.as(true),
              Effect.catchTags({
                ThreadManagementNoSteerableRunError: () => Effect.succeed(false),
              }),
            );
        });
        const sent = yield* Effect.raceFirst(
          deliver,
          Deferred.await(steering.turnEnded).pipe(Effect.as(false)),
        ).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Avalon message-change steer failed", {
              orgId,
              wakeupId,
              errorTag: error._tag,
            }).pipe(Effect.as(false)),
          ),
        );
        if (sent) steering.framed = true;
        return sent;
      });
      const onMessageChange = Effect.fn("WakeupRunner.onMessageChange")(function* (
        input: SteerMessageChangeInput,
      ) {
        if (
          yield* helpersReading(orgId, wakeupId).pipe(
            provideSql,
            Effect.orElseSucceed(() => false),
          )
        ) {
          steering.pendingChanges.push(input);
          yield* queue.nudge(orgId);
          return;
        }
        yield* steering.lock.withPermits(1)(
          deliverMessageChange(input).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon message-change steer failed", { orgId, wakeupId, cause }),
            ),
          ),
        );
      });
      const steer = Effect.fn("WakeupRunner.steer")(function* () {
        if (!steering.open || (yield* Deferred.isDone(steering.turnEnded))) return false;
        let events = yield* queue.steer({
          orgId,
          agentId,
          wakeupId,
          ...(Option.isSome(bridge) ? { n: steering.nextOrdinal } : {}),
        });
        if (events.length === 0) return false;
        for (const group of (yield* admitEvents(orgId, agentId, events)).held) {
          const ids = new Set(group.events.map((event) => event.eventId));
          yield* deferEvents({ orgId, agentId, wakeupId, ...group });
          yield* onCards(Bills.paused(orgId, group.events, group.nextReset));
          events = events.filter((event) => !ids.has(event.eventId));
        }
        if (events.length === 0) return true;
        // An owner-only turn takes no message that would let someone else read its reply, and a
        // turn a join or clear aborted after the claim takes none: those wait for the next
        // wake-up, and this one stops taking more.
        if (
          (yield* isAborted(row)) ||
          (yield* audienceChanged({ orgId, agentId, wakeupId }).pipe(provideSql)) ||
          ((threadId.startsWith(OWNER_CHAT_THREAD_PREFIX) ||
            threadId.startsWith(OWNER_FORK_THREAD_PREFIX)) &&
            !(yield* Effect.gen(function* () {
              const [scope] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
                FROM avalon_agent_threads WHERE org_id = ${orgId} AND thread_id = ${threadId}
                  AND chat_id IS NOT NULL AND ended_at IS NULL`;
              if (scope === undefined) return false;
              const owner = yield* ownerSessionAudience(row, scope.chatId);
              return owner !== undefined && (yield* ownerSessionWake(row, scope.chatId, owner));
            }).pipe(provideSql)))
        ) {
          steering.open = false;
          yield* queue.release({
            orgId,
            wakeupId,
            eventIds: events.map((event) => event.eventId),
            notBefore: yield* Clock.currentTimeMillis,
            countAttempt: false,
          });
          return false;
        }
        const n = steering.nextOrdinal++;
        const messageId = MessageId.make(AvalonIdentity.steerMessageId(wakeupId, n));
        const first = !steering.framed;
        steering.framed = true;
        const deliver = Effect.gen(function* () {
          let omittedSteerIds: ReadonlyArray<AvalonEventId> = [];
          const steerText = yield* prompt.steer({
            orgId,
            agentId,
            wakeupId,
            events,
            first,
            observeEvents: ({ omittedEventIds }) => {
              omittedSteerIds = omittedEventIds;
            },
          });
          if (omittedSteerIds.length > 0) {
            const omittedSet = new Set<string>(omittedSteerIds);
            const omittedSteerEvents = events.filter((event) => omittedSet.has(event.eventId));
            events = events.filter((event) => !omittedSet.has(event.eventId));
            steering.open = false;
            yield* releaseOmitted(orgId, agentId, wakeupId, omittedSteerEvents);
          }
          const { text, attachments, fileShown } = yield* turnContent.prepare({
            text: steerText,
            attachments: yield* prompt.attachments({ orgId, wakeupId, events }),
            billPhotos: billPhotoMode(events),
            offersBillsAdd: yield* offersBillsAdd(
              row,
              (yield* recordedAudience({ orgId, wakeupId }).pipe(provideSql)) === "shared",
            ),
          });
          yield* holdFloor();
          if (yield* wasStopped(row)) return false;
          if (
            Option.isSome(bridge) &&
            !(yield* bridge.value.steered(orgId, wakeupId, {
              n,
              eventIds: events.map((event) => event.eventId),
            }))
          )
            return false;
          if (fileShown) yield* markFileRead(row, "file").pipe(provideSql);
          if (attachments.some(shownAsPicture)) yield* markFileRead(row, "photo").pipe(provideSql);
          const send = (mode: "steer" | "queue") =>
            threads.sendToThread({
              commandId: CommandId.make(`${STORED_ID.steer}${wakeupId}:${n}:${mode}`),
              projectId,
              threadId,
              messageId,
              text,
              attachments,
              mode,
              createdBy: "system",
              creationSource: "server",
            });
          if (!(yield* canDeliver)) return false;
          // Past its turn, the steer starts a run this wake-up adopts.
          return yield* send("steer").pipe(
            Effect.as(true),
            Effect.catchTags({
              ThreadManagementNoSteerableRunError: () =>
                canDeliver.pipe(
                  Effect.flatMap((ok) =>
                    ok ? send("queue").pipe(Effect.as(true)) : Effect.succeed(false),
                  ),
                ),
            }),
          );
        });
        // Once the run ends, only a persisted steer can still be delivered by T3.
        const delivered = yield* Effect.raceFirst(
          deliver,
          Deferred.await(steering.turnEnded).pipe(Effect.as(false)),
        ).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Avalon steer failed; checking delivery", {
              orgId,
              wakeupId,
              errorTag: error._tag,
            }).pipe(Effect.as(false)),
          ),
        );
        if (delivered) return true;
        const persisted = yield* threads.getThreadRecords(threadId, ["messages"], {
          messageIds: [messageId],
        });
        if (persisted.messages.length !== 0) return true;
        // Later messages must not overtake one that was refused by this turn.
        steering.open = false;
        yield* queue.release({
          orgId,
          wakeupId,
          eventIds: events.map((event) => event.eventId),
          notBefore: yield* Clock.currentTimeMillis,
          countAttempt: false,
        });
        return false;
      });
      const steerWhileWaiting = Effect.gen(function* () {
        while (true) {
          const turnChanged = Deferred.await(steering.turnChanged);
          // A provider that steers by restarting would cut research helpers off mid-read, so
          // messages wait until they finish and then reach this turn before its report.
          if (yield* helpersReading(orgId, wakeupId).pipe(provideSql)) {
            yield* turnChanged.pipe(
              Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.void }),
            );
            continue;
          }
          const changed = yield* queue.changes(orgId);
          const progressed = yield* steering.lock.withPermits(1)(
            Effect.gen(function* () {
              let moved = false;
              while (steering.pendingChanges.length > 0) {
                const change = steering.pendingChanges.shift();
                if (change === undefined) break;
                const sent = yield* deliverMessageChange(change).pipe(
                  Effect.catchCause((cause) =>
                    Effect.logWarning("Avalon queued message-change steer failed", {
                      orgId,
                      wakeupId,
                      cause,
                    }).pipe(Effect.as(false)),
                  ),
                );
                if (sent) moved = true;
              }
              const steered = yield* steer().pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Avalon steer failed", { orgId, wakeupId, cause }).pipe(
                    Effect.as(false),
                  ),
                ),
              );
              return moved || steered;
            }),
          );
          if (progressed) continue;
          const gaveWay = yield* AvalonEventQueue.giveWay({ orgId, wakeupId }).pipe(
            provideSql,
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon background turn couldn't step aside", {
                orgId,
                wakeupId,
                cause,
              }).pipe(Effect.as(false)),
            ),
          );
          if (gaveWay) yield* abort(orgId, wakeupId);
          yield* Effect.raceFirst(changed, turnChanged);
        }
      });
      const startSteeringTurn = Effect.fn("WakeupRunner.startSteeringTurn")(function* () {
        const changed = steering.turnChanged;
        steering.turnEnded = yield* Deferred.make<void>();
        steering.turnChanged = yield* Deferred.make<void>();
        yield* Deferred.succeed(changed, undefined);
      });
      let asked = 0;
      const markQuiet = (since: number) =>
        sql`UPDATE avalon_wakeups SET quiet_since = ${since}
          WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running'
            AND quiet_since IS NOT ${since}`.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't mark its quiet run", { orgId, wakeupId, cause }),
          ),
        );
      const eachQuietWindow = Effect.fn("WakeupRunner.eachQuietWindow")(function* (
        quietSince: number | null,
        followUp: boolean,
      ) {
        if (quietSince === null) yield* clearQuietMark(orgId, wakeupId, lastActivity());
        else yield* markQuiet(quietSince);
        yield* keepFloor(!followUp);
      });
      const onQuiet = Effect.fn("WakeupRunner.onQuiet")(function* (
        ask: 1 | 2,
        since: number,
        currentRunId: RunId,
      ) {
        asked = ask;
        yield* markQuiet(since);
        if (Option.isNone(bridge) || Option.isNone(chat)) return;
        const lane = yield* bridge.value.lane(row);
        if (Option.isSome(lane) && lane.value.owed && lane.value.quiet !== true)
          yield* postQuietRunCard({ orgId, agentId, wakeupId, lane: lane.value, ask }, threads, {
            threadId,
            runId: currentRunId,
          }).pipe(
            Effect.provideService(AvalonChatService, chat.value),
            provideSql,
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't post a quiet run card", { cause }),
            ),
          );
      });
      const waitForTurn = (turn: RunId, followUp: boolean) =>
        waitAsking(
          threads,
          { projectId, threadId, runId: turn },
          lastActivity,
          (since) => eachQuietWindow(since, followUp),
          (ask, since) => onQuiet(ask, since, turn),
          asked,
        );
      const waitForRuns = Effect.fn("WakeupRunner.waitForRuns")(function* (
        initial: RunId,
        followUp = false,
      ) {
        let current = initial;
        yield* startSteeringTurn();
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const key = steerKey(orgId, wakeupId);
            const queued = pendingSteersBeforeWait.get(key);
            if (queued !== undefined) {
              steering.pendingChanges.push(...queued);
              pendingSteersBeforeWait.delete(key);
            }
            steerHandlers.set(key, onMessageChange);
          }),
          () =>
            Effect.sync(() => {
              const key = steerKey(orgId, wakeupId);
              steerHandlers.delete(key);
              pendingSteersBeforeWait.delete(key);
            }),
        );
        yield* steerWhileWaiting.pipe(Effect.forkScoped);
        while (true) {
          // A later run of its own may follow one T3 ran with no wake-up, in the same session.
          // A mark that can't be written fails the wait: no run goes on unmarked.
          if (followUp || current !== initial) yield* absorbTaken(row);
          const result = yield* waitForTurn(current, followUp);
          yield* Deferred.succeed(steering.turnEnded, undefined);
          // Under the steer lock, so no steer lands once the wake-up stops waiting.
          const next = yield* steering.lock.withPermits(1)(
            Effect.gen(function* () {
              if (result.run?.status === "completed")
                yield* clearStopRequest(orgId, wakeupId, result.run.id).pipe(provideSql);
              const personStopped = yield* wasStopped(row);
              // A Stop may reach an adopted run before this waiter has followed it.
              if (personStopped) {
                const target = yield* requestedStopRun(orgId, wakeupId).pipe(provideSql);
                if (target !== undefined && target !== current) return target;
              }
              const after =
                (yield* threads.getThreadRecords(threadId, ["runs"], { runIds: [current] })).runs[0]
                  ?.ordinal ?? 0;
              const adopted =
                (yield* isAborted(row)) || personStopped
                  ? undefined
                  : (yield* threads.getThreadRecords(threadId, ["runs"], {
                      runStatuses: ["queued", ...ThreadManagementService.ACTIVE_RUN_STATUSES],
                    })).runs
                      .filter(
                        (run) =>
                          run.ordinal > after &&
                          isSteerRun(wakeupId, run) &&
                          // A provider failure holds the queue: a held run never starts by itself.
                          ((run.status === "queued" && run.queueHeld !== true) ||
                            ThreadManagementService.isActiveRun(run)),
                      )
                      .toSorted((a, b) => a.ordinal - b.ordinal)[0];
              return adopted?.id;
            }),
          );
          if (next === undefined) return result;
          current = next;
          yield* startSteeringTurn();
        }
      }, Effect.scoped);
      const result = yield* waitForRuns(runId);
      // Its steers still queued would start with no wake-up to own them, or hold the lead's
      // queue for good; they go, and their messages return with the rest of its events.
      const final = yield* turnRecords(threads, threadId, runId, {
        turnItemTypes: ["error"],
        turnItemStatuses: ["failed"],
      });
      const cancelQueuedSteers = Effect.fn("WakeupRunner.cancelQueuedSteers")(function* (
        runs: ReadonlyArray<OrchestrationV2Run>,
      ) {
        for (const leftover of runs) {
          if (leftover.status !== "queued" || !isSteerRun(wakeupId, leftover)) continue;
          yield* threads
            .dispatch({
              type: "queued-run.cancel",
              commandId: CommandId.make(`${STORED_ID.steerCancel}${wakeupId}:${leftover.id}`),
              threadId,
              runId: leftover.id,
            })
            .pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon could not cancel a queued steer", {
                  orgId,
                  wakeupId,
                  cause,
                }),
              ),
            );
        }
      });
      yield* cancelQueuedSteers(final.runs);
      const ended = result.run?.status === "completed" ? "completed" : "failed";
      const personStopped = yield* wasStopped(row);
      // The org stop switch hands back events not already ended by a person's Stop.
      const stopped = ended === "failed" && !personStopped && (yield* paused(row.orgId));
      const status =
        !stopped && (personStopped || (ended === "failed" && result.run?.status === "interrupted"))
          ? "interrupted"
          : ended;
      const setup = status === "failed" ? setupFailureIn(final, runId) : null;
      const failure = status === "failed" ? providerFailureIn(final, runId) : null;
      const ranOn = final.runs.find((run) => run.id === runId)?.modelSelection;
      if (
        setup === "model" &&
        failure !== null &&
        ranOn !== undefined &&
        Option.isSome(refusals) &&
        modelNotOffered(failure, ranOn.model)
      )
        yield* refusals.value.refused({ orgId: row.orgId, selection: ranOn, kind: "provider" });
      // Someone besides the owner joined while it worked: it says nothing more, and a fresh
      // wake-up answers its events (`AvalonEventQueue.finish`).
      let abandoned = yield* isAborted(row);
      // The reply lands before memory commits, while the wake-up still owns its lane. Its run
      // just ended, so a reply follow-up keeps the grant while it works, not while silent.
      if (Option.isSome(bridge) && !stopped && !abandoned) {
        const completing = bridge.value.complete({
          orgId: row.orgId,
          wakeupId: row.wakeupId,
          projectId,
          rootRunId: runId,
          rescue: status === "completed",
          stopped: status === "interrupted",
          waitForFollowUp: (runId) =>
            waitForRuns(runId, true).pipe(
              Effect.andThen(
                threads.getThreadRecords(threadId, ["runs"], { runStatuses: ["queued"] }),
              ),
              Effect.flatMap(({ runs }) => cancelQueuedSteers(runs)),
            ),
        });
        if (status === "completed") {
          lastWork.set(threadId, yield* Clock.currentTimeMillis);
          yield* keepFloor();
          const holdingFloor = Effect.gen(function* () {
            while (true) {
              const left = quietUntil() - (yield* Clock.currentTimeMillis);
              if (left <= 0) return yield* Effect.never;
              yield* Effect.sleep(left);
              yield* keepFloor();
            }
          });
          yield* Effect.raceFirst(completing, holdingFloor);
        } else yield* completing;
      }
      // Settled unless a join aborted it first; a join after this has nothing to abort.
      if (!abandoned)
        abandoned =
          (yield* sql`UPDATE avalon_wakeups SET settled_at = ${yield* Clock.currentTimeMillis}
              WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId} AND aborted_at IS NULL
              RETURNING wakeup_id`).length === 0;
      if (abandoned) yield* Effect.logInfo("Avalon wake-up aborted for its audience", row);
      // A turn someone else could read keeps only what it saved as the team's (`LeadMemory`),
      // and only when its prompt was built for them: one that turned shared midway, or was
      // aborted, leaves nothing. With nothing saved it leaves no journal entry either.
      const shared = Option.isSome(writer) && !abandoned && (yield* sharedTurn(row));
      const keeps =
        shared &&
        Option.isSome(writer) &&
        (yield* recordedAudience(row).pipe(provideSql)) === "shared" &&
        (yield* writer.value
          .staged(row.orgId, row.wakeupId)
          .pipe(Effect.orElseSucceed(() => false)));
      if (Option.isSome(writer) && (abandoned || (shared && !keeps)))
        yield* writer.value.discard(row.orgId, row.wakeupId);
      else if (
        !personStopped &&
        !stopped &&
        (result.run?.status === "interrupted" || result.run?.status === "cancelled")
      )
        yield* finishStaged(row, true);
      else if (Option.isSome(writer)) {
        const saved = yield* writer.value.commitWakeup(
          row.orgId,
          row.wakeupId,
          status === "completed" ? "completed" : "failed",
        );
        yield* recordMemory(row, saved);
      }
      yield* capture(row, status === "completed" && !abandoned, snapshot).pipe(
        Effect.ensuring(endDisposable(row)),
      );
      const cutOff =
        recoveringInterruptedRun &&
        (result.run?.status === "interrupted" || result.run?.status === "cancelled") &&
        !(yield* wasStopped(row));
      // Cut off before it could answer, a turn goes back to wait: not one that already acted.
      const acted =
        (stopped || abandoned || cutOff) &&
        (yield* AvalonEventQueue.actedAlready(row).pipe(provideSql));
      if (stopped && !acted)
        yield* queue.release({
          orgId: row.orgId,
          wakeupId: row.wakeupId,
          countAttempt: false,
          why: "paused",
          notBefore: (yield* Clock.currentTimeMillis) + PAUSE_POLL_INTERVAL_MS,
        });
      else {
        const cutByStop =
          stopped && (result.run?.status === "interrupted" || result.run?.status === "cancelled");
        const ending = !acted ? status : cutByStop ? "stopped" : "failed";
        yield* finishWakeup(row, ending, setup, failure, cutOff && !acted);
        // Not only when stopped above: Stop can land during the bridge's follow-up run.
        yield* stop.settleStopped(row.orgId, row.wakeupId);
      }
      if (status === "completed" && !abandoned)
        yield* threads.settleThread({
          threadId: row.threadId,
          commandId: CommandId.make(`${STORED_ID.settle}${row.wakeupId}`),
          byOwnAgent: true,
        });
      return status;
    },
    (effect, row) =>
      effect.pipe(
        Effect.ensuring(endQuietWait(row)),
        Effect.ensuring(endReply(row)),
        Effect.ensuring(
          Effect.sync(() => {
            if (row.threadId === null) return;
            lastWork.delete(row.threadId);
            refusalLoop.forget(row.threadId);
          }),
        ),
      ),
  );
  const clearMissingThread = Effect.fn("WakeupRunner.clearMissingThread")(function* (
    row: typeof RunningRow.Type,
  ) {
    if (row.threadId === null) return;
    const threadId = row.threadId;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const existing =
          yield* sql`SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`;
        if (existing.length > 0) return;
        const registered =
          yield* sql`SELECT 1 FROM avalon_agent_threads WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} AND thread_id = ${threadId} AND ended_at IS NULL`;
        if (registered.length > 0) yield* identity.endAgentThread({ orgId: row.orgId, threadId });
        yield* sessionContext?.forget(threadId).pipe(provideSql) ?? Effect.void;
        yield* sql`UPDATE avalon_leads SET thread_id = NULL WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} AND thread_id = ${threadId}`;
      }),
    );
  });
  const cleanup = Effect.fn("WakeupRunner.cleanup")(
    function* (
      row: typeof RunningRow.Type,
      interrupted: boolean | "retry" = false,
      failure: unknown = null,
      snapshot?: PendingSnapshot,
    ) {
      yield* finishStaged(row, interrupted !== false);
      yield* endReply(row);
      const [running] =
        yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId} AND status = 'running'`;
      if (running === undefined) return;
      if (row.threadId !== null) {
        const threadId = row.threadId;
        // The wake-up ends here either way; a run left going is at least named in the log.
        yield* threads.getThreadRecords(threadId, []).pipe(
          Effect.flatMap((projection) =>
            threads.interruptThread({
              projectId: projection.thread.projectId,
              threadId,
              ...(row.runId === null ? {} : { runId: row.runId }),
              commandId: CommandId.make(`${STORED_ID.exit}${row.wakeupId}`),
            }),
          ),
          // A thread that's gone has no run left; clearMissingThread below tidies it.
          Effect.catchIf(isMissingThread, () => Effect.void),
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't stop an ended wake-up's run", {
              orgId: row.orgId,
              agentId: row.agentId,
              wakeupId: row.wakeupId,
              threadId,
              runId: row.runId,
              cause,
            }),
          ),
        );
      }
      if (row.threadId?.startsWith(OWNER_FORK_THREAD_PREFIX) !== true)
        yield* clearMissingThread(row).pipe(Effect.ignore);
      yield* capture(row, false, snapshot).pipe(Effect.ensuring(endDisposable(row)), Effect.ignore);
      const acted =
        interrupted !== false && (yield* AvalonEventQueue.actedAlready(row).pipe(provideSql));
      if (acted) {
        // The host shut down before a turn someone had stopped could settle: still their stop.
        const ending =
          interrupted !== true
            ? "failed"
            : (yield* wasStopped(row))
              ? "interrupted"
              : (yield* paused(row.orgId))
                ? "stopped"
                : "failed";
        yield* finishWakeup(row, ending, null, failure);
      } else if (interrupted === "retry") {
        const lane = Option.isSome(bridge) ? yield* bridge.value.lane(row) : Option.none();
        const cardTaps = yield* sql.withTransaction(
          Effect.gen(function* () {
            const released = yield* queue.release({
              orgId: row.orgId,
              wakeupId: row.wakeupId,
              countAttempt: true,
              attemptLimit: "run",
              notBefore: yield* Clock.currentTimeMillis,
            });
            const cardTaps = yield* cardTapsOf(row.orgId, released.failedEventIds);
            if (
              released.failedEventIds.length > cardTaps.length &&
              Option.isSome(bridge) &&
              Option.isSome(lane)
            )
              yield* bridge.value.failed({
                orgId: row.orgId,
                wakeupId: row.wakeupId,
                lane: lane.value,
                outcome: "gave_up",
              });
            return cardTaps;
          }),
        );
        yield* settleCardTaps(row.orgId, cardTaps);
      } else if (interrupted) yield* queue.requeueUnfinished(row.orgId, row.wakeupId);
      else yield* finishWakeup(row, "failed", null, failure);
    },
    (effect, ...args) => {
      const [row] = args;
      return effect.pipe(Effect.ensuring(stop.settleStopped(row.orgId, row.wakeupId)));
    },
  );

  /** One line per wake-up: each stage's ms since the first claimed event was queued. */
  const logLatency = Effect.fn("WakeupRunner.logLatency")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
      const [row] = yield* sql<{
        status: string;
        enqueuedAt: number | null;
        claimedAt: number;
        preparedAt: number | null;
        launchedAt: number | null;
        firstTokenAt: number | null;
        postedAt: number | null;
      }>`SELECT status, enqueued_at AS "enqueuedAt", started_at AS "claimedAt",
          prepared_at AS "preparedAt", launched_at AS "launchedAt",
          first_token_at AS "firstTokenAt", posted_at AS "postedAt"
        FROM avalon_wakeups WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
        ORDER BY wakeup_id`.pipe(Effect.mapError(toPersistenceSqlError("WakeupRunner.logLatency")));
      const enqueuedAt = row?.enqueuedAt;
      if (row === undefined || enqueuedAt == null) return;
      const since = (at: number | null) => (at === null ? null : at - enqueuedAt);
      yield* Effect.logInfo("Avalon wake-up latency", {
        orgId,
        wakeupId,
        status: row.status,
        claimedMs: since(row.claimedAt),
        preparedMs: since(row.preparedAt),
        launchedMs: since(row.launchedAt),
        firstTokenMs: since(row.firstTokenAt),
        postedMs: since(row.postedAt),
      });
    },
    Effect.catchCause((cause) => Effect.logWarning("Avalon wake-up latency log failed", { cause })),
  );

  const forkMissStreak = Effect.fn("WakeupRunner.forkMissStreak")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
  ) {
    const recent = yield* sql<{ missed: number; startedAt: number }>`SELECT
      json_type(carry_json, '$.missed') IS 'true' AS missed, started_at AS "startedAt"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND agent_id = ${agentId}
        AND kind = 'turn' AND json_extract(carry_json, '$.sent') = 'fork'
        AND last_request_at IS NOT NULL
      ORDER BY started_at DESC, wakeup_id DESC LIMIT 2`;
    const [latest, earlier] = recent;
    if (latest?.missed !== 1 || earlier?.missed !== 1) return false;
    const elapsed = (yield* Clock.currentTimeMillis) - latest.startedAt;
    return elapsed >= 0 && elapsed < 24 * 60 * 60_000;
  });

  // Where a fork would rebuild the briefing that carrying reads warm, the wake takes today's road.
  const forkUsable = Effect.fn("WakeupRunner.forkUsable")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    wakeupId: AvalonWakeupId,
    threadId: ThreadId,
    clean: { readonly nativeSessionId?: string; readonly summary: string | null } | undefined,
  ) {
    // Today the summary goes once, then the outside read resets the chat; a copy would keep it.
    if (!clean?.nativeSessionId || clean.summary !== null) return false;
    const [last] = yield* sql<{ contextTokens: number | null }>`SELECT
      context_tokens AS "contextTokens" FROM avalon_wakeups
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND thread_id = ${threadId}
        AND kind = 'turn' AND wakeup_id <> ${wakeupId}
      ORDER BY last_request_at DESC NULLS LAST, started_at DESC, wakeup_id DESC LIMIT 1`;
    return (
      last?.contextTokens != null &&
      last.contextTokens <= FORK_MAX_CONTEXT_TOKENS &&
      !(yield* forkMissStreak(orgId, agentId))
    );
  });

  const ownerThreadOf = Effect.fn("WakeupRunner.ownerThreadOf")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    chatId: string,
  ) {
    const [live] = yield* sql<{ threadId: ThreadId }>`SELECT thread_id AS "threadId"
      FROM avalon_agent_threads WHERE org_id = ${orgId} AND agent_id = ${agentId}
        AND ended_at IS NULL AND chat_id = ${chatId}
        AND substr(thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) = ${OWNER_CHAT_THREAD_PREFIX}
      ORDER BY started_at DESC, thread_id DESC LIMIT 1`;
    return live?.threadId;
  });
  const changesFor = Effect.fn("WakeupRunner.sessionChanges")(function* (
    row: typeof RunningRow.Type,
    facts: Effect.Success<ReturnType<typeof carryFacts>>,
    cursor: Cursor,
    chatId: string,
    definitions?: {
      readonly before: SessionDefinitions;
      readonly after: SessionDefinitions;
      readonly rulesHead?: string;
    },
  ) {
    const from = facts.previousCursor;
    if (from === undefined) return undefined;
    const zone = definitions?.after.zone ?? (yield* ownerZone(row.orgId).pipe(provideSql));
    const was = definitions?.before.standingRules;
    const current = definitions?.after.standingRules;
    const ruleChanged = was !== undefined && current !== undefined && was !== current;
    const ruleStamp =
      ruleChanged && cursor.memoryHead !== null
        ? yield* memory
            .standingChange(row.orgId, definitions?.rulesHead ?? cursor.memoryHead)
            .pipe(Effect.catch(() => Effect.undefined))
        : undefined;
    if (ruleChanged && ruleStamp === undefined) return { _tag: "unseen" } as const;
    const standing = renderStandingRuleChanges(
      standingRuleChanges(was, current, ruleStamp),
      cursor.at,
      zone,
    );
    const list = yield* sessionChanges({
      orgId: row.orgId,
      agentId: row.agentId,
      chatId,
      sessionWakeupIds: facts.sessionWakeupIds,
      ...(row.threadId?.startsWith(OWNER_CHAT_THREAD_PREFIX)
        ? { ownerWakeupId: row.wakeupId }
        : {}),
      from,
      to: cursor,
      now: cursor.at,
      zone,
      ...(definitions === undefined
        ? {}
        : { definitions: { ...definitions, standingCount: standing.count } }),
    }).pipe(
      Effect.provideService(Memory.Memory, memory),
      provideSql,
      Effect.catchTags({
        SessionChangesNotOwnerChat: (error) =>
          Effect.logWarning("Avalon session changes unavailable", {
            wakeupId: row.wakeupId,
            source: error._tag,
          }).pipe(Effect.as(undefined)),
        SessionChangesSourceFailed: (error) =>
          Effect.logWarning("Avalon session changes unavailable", {
            wakeupId: row.wakeupId,
            source: error.source,
          }).pipe(Effect.as(undefined)),
      }),
    );
    return list === undefined
      ? undefined
      : {
          _tag: "ready" as const,
          rendered: renderSessionChanges(list.lines, list.overflow, standing.text),
          lines: list.shown + standing.count,
          overflow: list.overflow.length > 0,
        };
  });
  const deltaStats = (
    changes: Extract<Effect.Success<ReturnType<typeof changesFor>>, { _tag: "ready" }>,
    beside: boolean,
  ) =>
    encodeShadowJson({
      chars: changes.rendered?.length ?? 0,
      lines: changes.lines,
      overflow: changes.overflow,
      beside,
    });
  const activeByOrg = new Map<AvalonOrgId, ActiveWakeups>();
  const activeOf = (orgId: AvalonOrgId) => {
    const existing = activeByOrg.get(orgId);
    if (existing !== undefined) return existing;
    const created: ActiveWakeups = new Map();
    activeByOrg.set(orgId, created);
    return created;
  };

  const runWakeup = Effect.fn("WakeupRunner.runWakeup")(
    function* (orgId: AvalonOrgId, agentId: AvalonAgentId, wakeupId: AvalonWakeupId) {
      if (Option.isSome(care)) yield* care.value.storageRecovered(orgId);
      const record = yield* lead(orgId, agentId);
      if (record.retiredAt !== null) return yield* retire(record);
      if (yield* paused(orgId)) return;
      // Beside another turn, only with headroom left after what running turns have spent.
      const beside = (asker: "owner" | "teammate") => {
        const overlap = budget.allowOverlap({
          orgId,
          asker,
          route: record.model,
          usage: readUsage(threads),
        });
        return (
          Option.isSome(providerRegistry)
            ? overlap.pipe(Effect.provideService(ProviderRegistry, providerRegistry.value))
            : overlap
        ).pipe(
          Effect.tapError((error) =>
            Effect.logWarning("Avalon overlap budget unreadable", { orgId, errorTag: error._tag }),
          ),
          Effect.orElseSucceed(() => false),
        );
      };
      const startedAt = yield* Clock.currentTimeMillis;
      yield* warnIfLowOnSpace(orgId);
      let row: typeof RunningRow.Type = {
        orgId,
        agentId,
        wakeupId,
        threadId: null,
        runId: null,
        startedAt,
      };
      let snapshot: PendingSnapshot | undefined;
      yield* Effect.scoped(
        Effect.gen(function* () {
          let events = yield* Effect.acquireRelease(
            queue
              .claim(
                { orgId, agentId, wakeupId, model: record.model.model },
                beside,
                Option.isSome(bridge) ? bridge.value.waiting(orgId, agentId) : Effect.void,
              )
              .pipe(
                // Storage full before a turn could start: nothing was claimed; clean, once.
                Effect.tapCause((cause) =>
                  Option.isSome(care) && troubleCause(cause) === "space"
                    ? care.value.storageFailed(orgId)
                    : Effect.void,
                ),
              ),
            (_, exit) =>
              cleanup(
                row,
                Exit.hasInterrupts(exit),
                Exit.isFailure(exit) ? exit.cause : null,
                snapshot,
              ).pipe(
                Effect.catch((error) =>
                  Effect.logError("Avalon wake-up finalizer failed", {
                    orgId,
                    wakeupId,
                    errorTag: error._tag,
                  }),
                ),
              ),
          );
          row = { ...row, startedAt: yield* Clock.currentTimeMillis };
          activeOf(orgId).set(wakeupId, { agentId, claimed: true });
          // The next chat waiting on this agent may start now.
          if (maxActive > 1) yield* queue.nudge(orgId);
          if (Option.isSome(care)) yield* care.value.devFullDisk;
          yield* Effect.gen(function* () {
            if (yield* paused(orgId)) {
              yield* queue.release({
                orgId,
                wakeupId,
                countAttempt: false,
                why: "paused",
                notBefore: (yield* Clock.currentTimeMillis) + PAUSE_POLL_INTERVAL_MS,
              });
              return;
            }
            const current = yield* lead(orgId, agentId);
            if (current.retiredAt !== null) {
              yield* queue.finish({ orgId, wakeupId, status: "failed" });
              return yield* retire(current);
            }
            if (Option.isSome(refusals)) yield* refusals.value.relisted({ orgId });
            // A model the host can't run falls back to the company default; the page says so.
            const hostSettings = yield* settings.getSettings;
            const devServer = yield* isDevServer;
            const providers = Option.isSome(providerRegistry)
              ? yield* providerRegistry.value.getProviders
              : null;
            const providerOf = (candidate: ModelSelection) =>
              providers?.find(({ instanceId }) => instanceId === candidate.instanceId);
            const problemOf = (candidate: ModelSelection) =>
              leadModelProblem(hostSettings, providers, candidate, devServer);
            const missingFromProvider = (candidate: ModelSelection) =>
              providerModelProblem(hostSettings, providerOf(candidate), candidate.model) !==
              undefined;
            const route = avalonRouteModel({
              lane: backgroundWake(events.map((event) => event._tag)) ? "background" : "lead",
              flagship: current.model,
              routineSetting: hostSettings.avalonBackgroundModelSelection,
              driverOf: (candidate) => driverOf(hostSettings, candidate),
              otherProviders: hostSettings.avalonNonClaudeAgents,
              devServer,
              problemOf: (candidate) => {
                const listed = providerOf(candidate);
                return (
                  problemOf(candidate) ??
                  (listed?.auth.status === "unauthenticated"
                    ? `${listed.displayName ?? listed.instanceId} is signed out.`
                    : undefined)
                );
              },
            });
            if (route.passedOver !== undefined)
              yield* Effect.logInfo("Avalon background model not used", {
                reason: route.passedOver,
              });
            const own = route.model;
            const background = route.tier === "routine";
            const { model: modelSelection } = chooseLeadModel({
              own,
              companyDefault: yield* companyDefaultModel(orgId).pipe(
                provideSql,
                Effect.orElseSucceed(() => null),
              ),
              problemOf,
            });
            // Provisioning refuses these too; a row written another way still never launches.
            const wrongProvider = leadProviderProblem(hostSettings, modelSelection, devServer);
            if (wrongProvider !== undefined)
              return yield* new AvalonWakeupError({ orgId, agentId, cause: wrongProvider });
            if (missingFromProvider(own) && Option.isSome(refusals))
              yield* refusals.value.refused({ orgId, selection: own, kind: "list" });
            if (missingFromProvider(modelSelection)) {
              yield* finishWakeup(row, "failed", "model");
              return;
            }
            // T3 starts the run that answers a finished task at once: own it before the slow
            // preparation below, so its first tool calls already find their turn.
            for (const event of events) {
              if (event._tag !== "task.finished" || row.runId !== null) continue;
              const state = noticeState(
                yield* noticeRecords(threads, event.threadId, event.messageId),
                event.messageId,
              );
              if (state._tag !== "live") continue;
              const claimed = { ...row, threadId: event.threadId, runId: state.run.id };
              yield* sql.withTransaction(
                Effect.gen(function* () {
                  yield* inheritTaken(
                    claimed,
                    state.run,
                    hostSettings.avalonSessionOutsideEndsCarry,
                  );
                  yield* markFinishedTasks(claimed, [event]);
                  yield* sql`UPDATE avalon_wakeups SET thread_id = ${event.threadId}, run_id = ${state.run.id}
                    WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND agent_id = ${agentId}
                      AND status = 'running'`;
                  yield* absorbTaken(claimed);
                }),
              );
              row = claimed;
              yield* registry.register(event.threadId, {
                orgId,
                agentId,
                wakeupId,
                level: current.level,
              });
            }
            const admitted = yield* admitEvents(orgId, agentId, events);
            const atLimit = admitted.atLimit;
            for (const group of admitted.held) {
              {
                const deferred = new Set(group.events.map((item) => item.eventId));
                // A brief can't wait for tomorrow's budget: Avalon sends its own line, saying so.
                if (Option.isSome(routineContent))
                  for (const event of events) {
                    if (!deferred.has(event.eventId) || !RoutineContent.isRoutineContent(event))
                      continue;
                    const sent = yield* routineContent.value
                      .post(
                        agentId,
                        event,
                        `(Today's budget is used up, so Avalon Flow sent this instead of ${current.name}.)`,
                      )
                      .pipe(
                        Effect.as(true),
                        Effect.catch((error) =>
                          Effect.logWarning("Avalon routine fallback failed", {
                            orgId,
                            eventId: event.eventId,
                            cause: error.cause,
                          }).pipe(Effect.as(false)),
                        ),
                      );
                    if (sent) {
                      deferred.delete(event.eventId);
                      events = events.filter((item) => item.eventId !== event.eventId);
                    }
                  }
                const waits = events.filter((event) => deferred.has(event.eventId));
                yield* deferEvents({
                  orgId,
                  agentId,
                  wakeupId,
                  events: waits,
                  heldBy: group.heldBy,
                  nextReset: group.nextReset,
                });
                yield* onCards(Bills.paused(orgId, waits, group.nextReset));
                events = events.filter((event) => !deferred.has(event.eventId));
              }
            }
            // At the limit only the owner's own messages run: they hear why once.
            if (atLimit) yield* budget.notifyOwner(orgId, "org");
            const routines = yield* Effect.serviceOption(Routines.AvalonRoutines);
            if (Option.isSome(routines))
              events = yield* Effect.filter(events, (event) =>
                event._tag === "routine"
                  ? routines.value.isEnabled(orgId, event.routine)
                  : Effect.succeed(true),
              );
            // A finished-task notice T3 steered into a turn already going was answered there.
            events = yield* Effect.filter(events, (event) =>
              event._tag === "task.finished"
                ? noticeRecords(threads, event.threadId, event.messageId).pipe(
                    Effect.map((records) => noticeState(records, event.messageId)._tag !== "seen"),
                  )
                : Effect.succeed(true),
            );
            events = yield* Effect.filter(
              events,
              Effect.fnUntraced(function* (event: (typeof events)[number]) {
                if (event._tag === "github" && event.askedBy !== undefined)
                  return yield* askedReviewMayStart(event, wakeupId).pipe(
                    provideSql,
                    Effect.provideService(AvalonGitHubApi, github),
                  );
                return !(yield* goneBeforeTurn(orgId, wakeupId, event));
              }),
            );
            const awake: Array<(typeof events)[number]> = [];
            for (const event of events) {
              const now = isTriggerWake(event) ? yield* spaceWake(event) : event;
              if (now !== undefined) awake.push(now);
            }
            events = awake;
            if (
              Option.isSome(billFiles) &&
              Option.isSome(chatRepository) &&
              Option.isSome(chatHub) &&
              events[0]?._tag === "bills.read" &&
              events.every((event) => event._tag === "bills.read")
            ) {
              const prepared = yield* Effect.forEach(events, (event) =>
                Bills.prepareClaimedPhotos(event, wakeupId),
              ).pipe(
                Effect.provide(billFiles.value),
                Effect.provideService(Repository.AvalonChatRepository, chatRepository.value),
                Effect.provideService(AvalonChatHub, chatHub.value),
                Effect.provideService(AvalonRefreshObserver, refresh),
                provideSql,
              );
              events = prepared.filter((event) => event !== undefined);
            }
            if (events.length === 0) {
              yield* queue.finish({ orgId, wakeupId, status: "completed" });
              return;
            }
            yield* onCards(Bills.resumed(orgId, events));
            const budgetContext = yield* budget.promptContext(orgId);
            const lane = Option.isSome(bridge)
              ? Option.getOrUndefined(yield* bridge.value.lane({ orgId, agentId, wakeupId }))
              : undefined;
            if (Option.isSome(bridge) && lane !== undefined)
              yield* bridge.value.preparing({
                orgId,
                agentId,
                wakeupId,
                lane,
                startedAt: row.startedAt,
              });
            const bills = yield* billsOnly(row).pipe(provideSql);
            // The agent's own folder is emptied for each turn with file tools in it. Only a turn in
            // its owner's chat works there, and a chat has one turn, so none empties another's.
            const [answers] = yield* sql<{ chatId: string | null; ownerChat: number }>`
              SELECT w.reply_chat_id AS "chatId", w.reply_chat_id IS l.owner_chat_id AS "ownerChat"
              FROM avalon_wakeups w JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id
              WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId}`;
            const inOwnerChat = answers?.ownerChat === 1;
            const fileTools =
              inOwnerChat && (yield* turnAudience(row).pipe(provideSql)) !== "shared" && !bills;
            const pinned = yield* memory
              .prepareWakeup(
                orgId,
                wakeupId,
                { lead: agentId },
                { scope: yield* Effect.scope, files: fileTools },
              )
              .pipe(
                Effect.tapError((error) =>
                  Effect.logError("Avalon memory preparation failed", {
                    orgId,
                    wakeupId,
                    errorTag: error._tag,
                    operation: error.operation,
                    ...(error._tag === "MemoryCheckoutInvalid" ? { reason: error.reason } : {}),
                  }),
                ),
                Effect.tapError((error) =>
                  error._tag === "MemoryCheckoutInvalid" && Option.isSome(hooks)
                    ? hooks.value.memoryCheckoutInvalid(error)
                    : Effect.void,
                ),
              );
            const preparedAt = yield* Clock.currentTimeMillis;
            // The owner check is retired (K145) and posts no card: a fire that lands is dropped.
            if (Option.isSome(ownerCheck)) {
              events = events.filter(
                (event) => event._tag !== "routine" || event.routine !== "owner_check",
              );
              if (events.length === 0) {
                yield* queue.finish({ orgId, wakeupId, status: "completed" });
                return;
              }
            }
            // The lead writes briefs and summaries from the server's facts; the server attaches
            // their card to its message, or posts its own line when the lead can't.
            const routineFacts = new Map<string, string>();
            if (Option.isSome(routineContent)) {
              const deliveries = yield* Effect.serviceOption(LeadDelivery.AvalonLeadDelivery);
              for (const event of events) {
                if (!RoutineContent.isRoutineContent(event)) continue;
                const content = routineContent.value;
                const prepared = yield* Effect.gen(function* () {
                  const ready = yield* content.prepare(agentId, event);
                  if (ready === null || Option.isNone(deliveries)) {
                    yield* content.post(agentId, event);
                    return null;
                  }
                  yield* deliveries.value.track({
                    orgId,
                    eventId: event.eventId,
                    kind: "routine",
                    agentId,
                    chatId: ready.chatId,
                    widget: { widgetId: ready.widgetId, type: "routine", state: ready.state },
                    fallbackBody: `${ready.body}\n\n(${current.name} couldn't write this one, so Avalon Flow sent it.)`,
                    deadlineAt: row.startedAt + LeadDelivery.DELIVERY_DEADLINE_MS.routine,
                  });
                  return ready;
                }).pipe(
                  // A failed brief retries on its own; the rest of the batch still runs.
                  Effect.catch((error) =>
                    Effect.logWarning("Avalon routine content failed", {
                      orgId,
                      eventId: event.eventId,
                      cause: error.cause,
                    }).pipe(
                      Effect.andThen(
                        queue.release({
                          orgId,
                          wakeupId,
                          eventIds: [event.eventId],
                          countAttempt: true,
                        }),
                      ),
                      Effect.as(null),
                    ),
                  ),
                );
                if (prepared !== null) routineFacts.set(event.eventId, prepared.body);
              }
            }
            // The morning check-in carries the retired morning brief's sections as facts. Alone in
            // its turn and with nothing to tell, it is one line without a page.
            let quietMorning = false;
            if (Option.isSome(routineContent))
              for (const event of events.filter(isMorningCheckIn)) {
                const facts = yield* routineContent.value
                  .morningFacts(orgId, agentId, wakeupId)
                  .pipe(
                    Effect.catch((error) =>
                      Effect.logWarning("Avalon morning facts unavailable", {
                        cause: error.cause,
                      }).pipe(Effect.as(null)),
                    ),
                  );
                if (facts === null) continue;
                routineFacts.set(event.eventId, facts.body);
                quietMorning =
                  facts.quiet &&
                  events.length === 1 &&
                  lane !== undefined &&
                  (yield* nothingElseToTell({
                    orgId,
                    eventId: event.eventId,
                    chatId: lane.chatId,
                    now: yield* Clock.currentTimeMillis,
                  }).pipe(
                    provideSql,
                    Effect.catchCause((cause) =>
                      Effect.logWarning("Avalon quiet morning not checked", { cause }).pipe(
                        Effect.as(false),
                      ),
                    ),
                  ));
              }
            // The evening check-in carries the retired evening summary's sections as facts. One
            // past its own day in the company's zone, or with nothing to sum up, is not sent, and
            // what it marked told is untold again.
            const dropped = new Set<string>();
            if (Option.isSome(routineContent))
              for (const event of events.filter(isEveningCheckIn)) {
                const day = event._tag === "pulse" ? event.checkIn?.day : undefined;
                const today =
                  day === undefined
                    ? undefined
                    : dayIn(
                        yield* Clock.currentTimeMillis,
                        yield* ownerZone(orgId).pipe(provideSql),
                      );
                const facts =
                  day !== today
                    ? null
                    : yield* routineContent.value.eveningFacts(orgId, agentId, wakeupId).pipe(
                        Effect.catch((error) =>
                          Effect.logWarning("Avalon evening facts unavailable", {
                            cause: error.cause,
                          }).pipe(Effect.as("")),
                        ),
                      );
                if (facts === null) {
                  dropped.add(event.eventId);
                  yield* sql.withTransaction(
                    Effect.gen(function* () {
                      yield* sql`UPDATE avalon_events SET state = 'expired'
                        WHERE org_id = ${orgId} AND event_id = ${event.eventId}
                          AND wakeup_id = ${wakeupId} AND state = 'claimed'`;
                      yield* sql`DELETE FROM avalon_pulse_told
                        WHERE org_id = ${orgId} AND event_id = ${event.eventId}`;
                    }),
                  );
                } else if (facts !== "") routineFacts.set(event.eventId, facts);
              }
            if (Option.isSome(routineContent)) {
              events = events.filter(
                (event) =>
                  !dropped.has(event.eventId) &&
                  (!RoutineContent.isRoutineContent(event) || routineFacts.has(event.eventId)),
              );
              if (events.length === 0) {
                yield* queue.finish({ orgId, wakeupId, status: "completed" });
                return;
              }
            }
            // Work the owner side started for a teammate's relayed request goes back to them.
            const workFor = new Map<string, ReadonlyArray<string>>();
            for (const [eventId, people] of yield* finishedFor(
              orgId,
              agentId,
              events.flatMap((event) => (event._tag === "task.finished" ? [event] : [])),
            ))
              workFor.set(
                eventId,
                people.map((one) => one.name),
              );
            let promptFingerprint: PromptFingerprint = { standing: null, index: null };
            const driver = driverOf(hostSettings, modelSelection);
            const provider = avalonProviderOf(driver);
            const canCarry = hostSettings.avalonSessionCarry && !!provider?.sessionCarry;
            const canFork = hostSettings.avalonSessionFork && provider?.promptCache !== undefined;
            const initialAudience = yield* turnAudience(row).pipe(provideSql);
            const turnChatId = (yield* turnChat(row).pipe(provideSql))?.chatId ?? null;
            const confinedCandidate =
              canCarry && initialAudience === "shared" && turnChatId !== null;
            const audienceAtBuild =
              confinedCandidate && turnChatId !== null
                ? yield* sessionAudience(orgId, turnChatId).pipe(provideSql)
                : null;
            const ownerReaders =
              initialAudience === "owner_only" &&
              !bills &&
              turnChatId !== null &&
              (yield* ownerAlone(row).pipe(provideSql))
                ? yield* ownerSessionAudience(row, turnChatId).pipe(provideSql)
                : undefined;
            const ownerAtBuild =
              ownerReaders !== undefined &&
              turnChatId !== null &&
              (lane === undefined || lane.chatId === turnChatId) &&
              (yield* ownerSessionWake(row, turnChatId, ownerReaders).pipe(provideSql))
                ? ownerReaders
                : undefined;
            const candidate = canCarry && ownerAtBuild !== undefined;
            const candidateThread =
              candidate && turnChatId !== null
                ? yield* ownerThreadOf(orgId, agentId, turnChatId)
                : undefined;
            const previous =
              candidateThread === undefined || sessionContext === undefined
                ? undefined
                : yield* sessionContext
                    .previous({ orgId, agentId, threadId: candidateThread })
                    .pipe(provideSql);
            const cursor = yield* Effect.gen(function* () {
              const chatId = lane?.chatId ?? (yield* turnChat(row))?.chatId ?? null;
              return yield* readCursor(
                orgId,
                chatId,
                pinned.head,
                candidate || confinedCandidate ? undefined : agentId,
              );
            }).pipe(
              provideSql,
              Effect.catchCause((cause) =>
                Effect.logWarning("Avalon session carry shadow recording failed", {
                  wakeupId,
                  cause,
                }).pipe(Effect.as(null)),
              ),
            );
            let omittedEventIds: ReadonlyArray<AvalonEventId> = [];
            const promptInput: AvalonLeadPromptInput = {
              observePrompt: (fingerprint) => {
                promptFingerprint = fingerprint;
              },
              observeEvents: ({ omittedEventIds: omitted }) => {
                omittedEventIds = omitted;
              },
              orgId,
              agentId,
              wakeupId,
              events,
              ...(row.runId === null && lane?.mode !== "reply" && lane?.owed !== true
                ? { skipSilent: true as const }
                : {}),
              memoryHead: pinned.head,
              ...(pinned.rulesHead === undefined ? {} : { rulesHead: pinned.rulesHead }),
              budgetContext,
              routineFacts,
              ...(quietMorning ? { quietMorning: true as const } : {}),
              workFor,
              ...(lane === undefined ? {} : { lane }),
            };
            const routineHasNow = events.some(
              (event) =>
                (isMorningCheckIn(event) || isEveningCheckIn(event)) &&
                routineFacts.has(event.eventId),
            );
            const rendered = yield* Effect.gen(function* () {
              const built =
                candidate || confinedCandidate
                  ? yield* prompt.buildSession({
                      ...promptInput,
                      ...(previous === undefined
                        ? {}
                        : { previous: { ...previous, hashed: true as const } }),
                    })
                  : undefined;
              return { built, full: built?.full ?? (yield* prompt.build(promptInput)) };
            }).pipe(
              Effect.provideService(RoutineHasNowState, routineHasNow),
              Effect.provideService(AvalonDeferralGithubReader, linkReader),
              Effect.catchTags({
                AvalonLeadPromptError: (error) =>
                  error.silent === true
                    ? Effect.succeed("skipped" as const)
                    : error.mailRuleDrop !== undefined
                      ? Effect.succeed({ dropped: error.mailRuleDrop.eventId } as const)
                      : error.mailRuleHold === undefined
                        ? Effect.fail(error)
                        : Effect.succeed(error.mailRuleHold),
              }),
            );
            if (omittedEventIds.length > 0) {
              const omittedSet = new Set<string>(omittedEventIds);
              const omittedEvents = events.filter((event) => omittedSet.has(event.eventId));
              events = events.filter((event) => !omittedSet.has(event.eventId));
              yield* releaseOmitted(orgId, agentId, wakeupId, omittedEvents);
            }
            if (rendered === "skipped") {
              yield* finishWakeup(row, "skipped");
              return;
            }
            if ("dropped" in rendered) {
              yield* sql
                .withTransaction(
                  dropRuleWake(orgId, rendered.dropped).pipe(
                    Effect.provideService(AvalonRefreshObserver, refresh),
                  ),
                )
                .pipe(provideSql);
              yield* finishWakeup(row, "skipped");
              return;
            }
            if ("reason" in rendered) {
              yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    yield* holdRuleWake(orgId, rendered.eventId, wakeupId, rendered.reason).pipe(
                      Effect.provideService(AvalonRefreshObserver, refresh),
                    );
                    const [event] = events;
                    if (
                      (rendered.reason === "wording_changed" ||
                        rendered.reason === "condition_retired") &&
                      event?._tag === "pulse"
                    )
                      yield* sql
                        .withTransaction(reportRuleWordingChanged(event))
                        .pipe(
                          Effect.catchCause((cause) =>
                            Effect.logWarning("Avalon couldn't post a mail rule notice", { cause }),
                          ),
                        );
                    yield* queue.finish({ orgId, wakeupId, status: "completed" });
                  }),
                )
                .pipe(provideSql);
              return;
            }
            const { built, full } = rendered;
            const files = yield* prompt.attachments({ orgId, wakeupId, events });
            const outsideAtBuild = yield* outsideRead(row).pipe(provideSql);
            const forkWanted =
              canFork &&
              canCarry &&
              outsideAtBuild &&
              candidateThread?.startsWith(OWNER_CHAT_THREAD_PREFIX) === true &&
              row.runId === null;
            const forkCandidate =
              forkWanted &&
              candidateThread !== undefined &&
              (yield* forkUsable(orgId, agentId, wakeupId, candidateThread, previous))
                ? candidateThread
                : undefined;
            if (forkWanted && forkCandidate === undefined)
              yield* Effect.logInfo("Avalon outside wake", { wakeupId, mode: "today" });
            // The prompt recorded who reads this turn; a shared one runs without file tools.
            const shared =
              (yield* recordedAudience({ orgId, wakeupId }).pipe(provideSql)) === "shared";
            const billPhotos = billPhotoMode(events);
            const canAddBills = yield* offersBillsAdd(row, shared);
            const legacyContent =
              built === undefined
                ? yield* turnContent.prepare({
                    text: full,
                    attachments: files,
                    billPhotos,
                    offersBillsAdd: canAddBills,
                  })
                : undefined;
            // A project per lead, since its root is the provider's cwd: the lead's own checkout.
            const { project } = yield* bootstrapLeadProject(projects, {
              orgId,
              agentId,
              workspaceRoot: pinned.read,
              orgName: record.orgName,
              name: record.name,
            }).pipe(provideSql);
            const chatId = turnChatId;
            // The lead's checkout holds the owner's memory, so a shared turn, and a bills turn
            // reading outside text, works in its chat's own folder, which holds none.
            const ownFolder = shared || bills || !inOwnerChat;
            const folderChat = answers?.chatId ?? "";
            // A stranger's pull request is reviewed, and bills are read, on a thread that lists
            // only that turn's tools.
            const outside = shared ? yield* outsideReview(row).pipe(provideSql) : undefined;
            const triage = shared ? yield* outsideTriage(row).pipe(provideSql) : undefined;
            // Turns reading outside content work in a fresh folder of their own, apart from the
            // chat's kept one. The chat's folder is kept only while the people behind its turns
            // (`peopleBehind`, the sight a turn runs with) and their level hold. Someone removed
            // stays in the key: a turn still runs at their sight, narrower than without them.
            const outsideContent = bills || outside !== undefined || triage !== undefined;
            const behind =
              shared && !outsideContent && folderChat !== ""
                ? yield* peopleBehind({ orgId, agentId, wakeupId }).pipe(provideSql)
                : undefined;
            const behindIds = behind === undefined ? [] : [...behind.readers, ...behind.askers];
            const folderReaders =
              behindIds.length === 0
                ? []
                : yield* sql<{ reader: string }>`SELECT p.person_id || ':' ||
                      CASE WHEN p.removed_at IS NOT NULL THEN 'removed'
                        WHEN ${sql.literal(isOwnerLevelSql("p"))} THEN 'owner' ELSE 'teammate' END
                      AS reader
                    FROM avalon_people p
                    WHERE p.org_id = ${orgId} AND p.person_id IN ${sql.in([...new Set(behindIds)])}
                    ORDER BY reader`;
            const folder = ownFolder
              ? yield* memory.chatCheckout(
                  orgId,
                  agentId,
                  folderChat,
                  outsideContent
                    ? { reset: true, outside: true }
                    : folderReaders.length === 0
                      ? { reset: true }
                      : { audienceKey: folderReaders.map((member) => member.reader).join(",") },
                )
              : null;
            const ownerScoped = !shared && ownerAtBuild !== undefined;
            const mixed = !shared && ownerReaders !== undefined && !ownerScoped;
            const issueHash =
              triage === undefined
                ? undefined
                : shortHash(`${orgId}|${triage.repo.toLowerCase()}#${triage.number}`, 16);
            const confined =
              issueHash !== undefined
                ? `${TRIAGE_THREAD_PREFIX}${issueHash}:`
                : outside !== undefined
                  ? outside.asked
                    ? REVIEW_ASKED_THREAD_PREFIX
                    : REVIEW_THREAD_PREFIX
                  : bills
                    ? BILLS_THREAD_PREFIX
                    : undefined;
            const prefix =
              confined ??
              (shared
                ? SHARED_THREAD_PREFIX
                : ownerScoped
                  ? OWNER_CHAT_THREAD_PREFIX
                  : mixed
                    ? MIXED_WAKE_THREAD_PREFIX
                    : STORED_ID.prefix);
            const [live] = yield* sql<{ threadId: ThreadId }>`SELECT thread_id AS "threadId"
              FROM avalon_agent_threads WHERE org_id = ${orgId} AND agent_id = ${agentId}
                AND ended_at IS NULL AND chat_id IS ${chatId}
                AND substr(thread_id, 1, ${OWNER_FORK_THREAD_PREFIX.length}) <> ${OWNER_FORK_THREAD_PREFIX}
                AND (${prefix !== STORED_ID.prefix} OR (
                  substr(thread_id, 1, ${OWNER_CHAT_THREAD_PREFIX.length}) <> ${OWNER_CHAT_THREAD_PREFIX}
                  AND substr(thread_id, 1, ${MIXED_WAKE_THREAD_PREFIX.length}) <> ${MIXED_WAKE_THREAD_PREFIX}))
                AND substr(thread_id, 1, ${prefix.length}) = ${prefix}
                AND (${prefix !== REVIEW_THREAD_PREFIX} OR
                  substr(thread_id, 1, ${REVIEW_ASKED_THREAD_PREFIX.length}) <> ${REVIEW_ASKED_THREAD_PREFIX})
                AND (${confined === undefined ? 0 : 1} = 1
                  OR (substr(thread_id, 1, ${REVIEW_THREAD_PREFIX.length}) <> ${REVIEW_THREAD_PREFIX}
                    AND substr(thread_id, 1, ${BILLS_THREAD_PREFIX.length}) <> ${BILLS_THREAD_PREFIX}
                    AND substr(thread_id, 1, ${TRIAGE_THREAD_PREFIX.length}) <> ${TRIAGE_THREAD_PREFIX}))
              ORDER BY started_at DESC, thread_id DESC LIMIT 1`;
            // A task a mixed wake delegated reports on that wake's one-shot thread, where T3 has
            // started a run for it: taking that run over keeps one run per finished task.
            const noticeThreads = [
              ...new Set(
                events.flatMap((event) => (event._tag === "task.finished" ? [event.threadId] : [])),
              ),
            ];
            const noticeThread = noticeThreads.length === 1 ? noticeThreads[0] : undefined;
            const [mixedNotice] =
              mixed && noticeThread?.startsWith(MIXED_WAKE_THREAD_PREFIX) === true
                ? yield* sql<{ threadId: ThreadId }>`SELECT thread_id AS "threadId"
                    FROM avalon_agent_threads WHERE org_id = ${orgId} AND agent_id = ${agentId}
                      AND thread_id = ${noticeThread} AND ended_at IS NULL AND chat_id IS ${chatId}`
                : [];
            let existingThreadId = mixed
              ? (mixedNotice?.threadId ?? null)
              : chatId === null
                ? null
                : (live?.threadId ?? null);
            let parentMatchesProject = true;
            if (existingThreadId !== null) {
              const existing = yield* threads
                .getThreadRecords(existingThreadId, [])
                .pipe(Effect.option);
              // A thread keeps its cwd: one from another project or folder ends so this launches its own.
              if (
                Option.isSome(existing) &&
                (existing.value.thread.projectId !== project.id ||
                  existing.value.thread.worktreePath !== folder)
              ) {
                if (existingThreadId === forkCandidate) parentMatchesProject = false;
                else {
                  yield* identity.endAgentThread({ orgId, threadId: existingThreadId });
                  yield* sessionContext?.forget(existingThreadId).pipe(provideSql) ?? Effect.void;
                }
                existingThreadId = null;
              }
            }
            // A join aborted it while it prepared: nothing launches, a fresh wake-up answers.
            if (yield* isAborted(row)) {
              yield* queue.finish({ orgId, wakeupId, status: "failed" });
              return;
            }
            // T3 may have started the notice's run during preparation.
            const finished = events.flatMap((event) =>
              event._tag === "task.finished" && event.threadId === existingThreadId ? [event] : [],
            );
            const taken =
              existingThreadId === null || finished.length === 0
                ? undefined
                : (yield* Effect.forEach(finished, (event) =>
                    noticeRecords(threads, event.threadId, event.messageId).pipe(
                      Effect.map((records) => noticeState(records, event.messageId)),
                    ),
                  ))
                    .flatMap((state) => (state._tag === "live" ? [state.run] : []))
                    .at(0);
            // A wake-up that already owned a marked session cannot be reused for a fresh send.
            if (
              row.runId !== null &&
              taken === undefined &&
              (outsideAtBuild ||
                (yield* outsideRead(row).pipe(provideSql)) ||
                (yield* turnSensitive(orgId, wakeupId).pipe(provideSql)))
            )
              return yield* cleanup(row, "retry");
            const parentThread =
              prefix === OWNER_CHAT_THREAD_PREFIX && taken === undefined
                ? forkCandidate
                : undefined;
            if (parentThread !== undefined) existingThreadId = null;
            const threadId =
              existingThreadId ??
              ThreadId.make(
                `${parentThread === undefined ? prefix : OWNER_FORK_THREAD_PREFIX}${yield* ulid}`,
              );
            const carryThreadId = parentThread ?? threadId;
            const claimed = { ...row, threadId, runId: taken?.id ?? null };
            yield* sql.withTransaction(
              Effect.gen(function* () {
                const [active] =
                  yield* sql`SELECT 1 FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId} AND retired_at IS NULL`;
                if (active === undefined)
                  return yield* new AvalonWakeupError({ orgId, agentId, cause: "retired" });
                // The post-time grant may have lapsed while these events waited to be claimed;
                // it now lasts as long as the wake-up may run, so a slow first reply still lands.
                yield* floor.renew({
                  orgId,
                  agentId,
                  until: (yield* Clock.currentTimeMillis) + RUN_SILENCE_MS,
                  messageIds: events.flatMap((event) =>
                    isPersonTag(event._tag) && "messageId" in event
                      ? [AvalonMessageId.make(event.messageId)]
                      : [],
                  ),
                });
                yield* identity.registerAgentThread({
                  orgId,
                  agentId,
                  threadId,
                  ...(chatId === null ? {} : { chatId }),
                });
                if (taken !== undefined)
                  yield* inheritTaken(claimed, taken, hostSettings.avalonSessionOutsideEndsCarry);
                yield* markFinishedTasks(claimed, events);
                // The most recent thread is used by lead-level views.
                yield* sql`UPDATE avalon_leads SET thread_id = ${threadId} WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
                yield* sql`UPDATE avalon_wakeups SET thread_id = ${threadId}, model = ${modelSelection.model},
                prepared_at = ${preparedAt}, run_id = ${claimed.runId},
                carry_json = CASE WHEN ${background}
                  THEN json_set(COALESCE(carry_json, '{}'), '$.background', json('true'))
                  ELSE carry_json END
              WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND agent_id = ${agentId} AND status = 'running'`;
                if (claimed.runId !== null) yield* absorbTaken(claimed);
              }),
            );
            row = claimed;
            const ownerCarry = ownerScoped && !!provider?.sessionCarry;
            const confinedCarry =
              confinedCandidate &&
              shared &&
              confined === undefined &&
              chatId !== null &&
              threadId.startsWith(SHARED_THREAD_PREFIX) &&
              built !== undefined;
            const confinedStanding = confinedCarry ? (built?.confinedStandingKey ?? null) : null;
            let capturedAudience: string | null = null;
            const stampDisposableFresh = (reason: "fork_prepare") =>
              sql`UPDATE avalon_wakeups SET carry_json = json_set(COALESCE(carry_json, '{}'),
                '$.sent', 'fresh', '$.carry', json('false'), '$.reason', ${reason},
                '$.throwaway', json('true'), '$.outsideAtBuild', json('true'),
                '$.missed', json('false'), '$.carriedFrom', NULL), delta_json = NULL
                WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running'`.pipe(
                Effect.ignore,
              );
            const prepareSend = Effect.gen(function* () {
              const stored = yield* (
                sessionContext?.previous({ orgId, agentId, threadId: carryThreadId }) ??
                Effect.undefined
              );
              // A provider without a local transcript must still hold this exact native thread.
              const present = Effect.gen(function* () {
                if (stored === undefined || sessionContext === undefined) return false;
                if (provider?.sessionCarry !== "live") return yield* sessionContext.present(stored);
                const [live] = yield* sql<{
                  id: ProviderSessionId | null;
                }>`SELECT provider_session_id AS id
                  FROM orchestration_v2_projection_provider_threads
                  WHERE thread_id = ${carryThreadId} AND provider_thread_id = ${stored.providerThreadId}
                    AND json_extract(payload_json, '$.nativeThreadRef.nativeId') = ${stored.nativeSessionId}`;
                return (
                  live?.id != null &&
                  providerSessions !== undefined &&
                  (yield* providerSessions.isLive(live.id))
                );
              });
              const chatSnapshot =
                !canCarry || turnChatId === null || mixed || confined !== undefined
                  ? undefined
                  : yield* (
                      sessionContext?.previous({
                        orgId,
                        agentId,
                        chatId: AvalonChatId.make(turnChatId),
                      }) ?? Effect.undefined
                    );
              const ownerNow =
                ownerCarry && chatId !== null
                  ? yield* ownerSessionAudience(row, chatId)
                  : undefined;
              const expectedAudience = ownerCarry
                ? (ownerAtBuild?.audience ?? null)
                : audienceAtBuild;
              const audienceNow =
                confinedCarry && chatId !== null
                  ? yield* sessionAudience(orgId, chatId)
                  : (ownerNow?.audience ?? null);
              const scopedAudience = expectedAudience === audienceNow ? audienceNow : null;
              capturedAudience = scopedAudience;
              const liveToolList = agentSessions?.lastToolList(carryThreadId) ?? null;
              const toolListSha =
                liveToolList === null &&
                stored?.roster !== undefined &&
                cacheSessions !== undefined &&
                provider?.promptCache !== undefined &&
                ownerCarry &&
                hostSettings.avalonSessionCarry
                  ? yield* verifyRoster(cacheSessions, stored.roster, hostSettings)
                  : liveToolList;
              const facts = yield* carryFacts(row, {
                threadId: carryThreadId,
                ownerThread: ownerScoped,
                copies: canFork,
                outsideEndsCarry: hostSettings.avalonSessionOutsideEndsCarry,
                ...(ownerCarry && chatId !== null && ownerAtBuild !== undefined
                  ? {
                      ownerChat: {
                        chatId,
                        audience: scopedAudience,
                        ...(stored?.audience === undefined
                          ? {}
                          : { seenAudience: stored.audience }),
                        authorized:
                          ownerNow !== undefined &&
                          expectedAudience === audienceNow &&
                          (yield* ownerSessionWake(row, chatId, ownerNow)),
                      },
                    }
                  : {}),
                ...(confinedCarry && chatId !== null
                  ? {
                      confined: {
                        chatId,
                        audience: scopedAudience,
                        ...(stored?.audience === undefined
                          ? {}
                          : { seenAudience: stored.audience }),
                      },
                    }
                  : {}),
                driver,
                model: modelSelection,
                instructionsSha:
                  driver === undefined
                    ? null
                    : sha256Hex(
                        leadThreadInstructions(
                          carryThreadId,
                          driver,
                          hostSettings.avalonInstructionPlacement,
                        ),
                      ),
                summaryAvailable:
                  !confinedCarry && stored?.summary != null && stored.summaryAt !== null,
                toolListSha,
                standing: confinedCarry ? confinedStanding : promptFingerprint.standing,
                ...(stored?.standing === undefined
                  ? {}
                  : { seenStanding: { wakeupId: stored.wakeupId, key: stored.standing } }),
                enabled: hostSettings.avalonSessionCarry,
                ...(yield* carryClocks),
                stopRevision: refreshHub?.stopRevision(orgId) ?? 0,
                compactAtTokens: hostSettings.avalonSessionCompactAtTokens,
              });
              const seen =
                ownerCarry && built?.standingRules !== undefined && workspace !== undefined
                  ? yield* readSessionDefinitions(orgId, built.standingRules).pipe(
                      Effect.provideService(AvalonWorkspace, workspace),
                      Effect.catch((error) =>
                        Effect.logWarning("Avalon session definitions unavailable", {
                          wakeupId,
                          source: error._tag,
                        }).pipe(Effect.as(undefined)),
                      ),
                    )
                  : undefined;
              const decision = decideCarry(facts.facts);
              const shadowDecision = hostSettings.avalonSessionCarry
                ? decision
                : decideCarry({ ...facts.facts, enabled: true });
              let reason: string | null =
                mixed && canCarry
                  ? "other_chat"
                  : shadowDecision.carry
                    ? null
                    : shadowDecision.reason;
              let sent: "fresh" | "carried" | "refill" | "fork" = "fresh";
              let forkSource: string | undefined;
              let summarized = false;
              let text = full;
              let beside: string | undefined;
              let stats: string | null = null;
              const cursorChat = cursor?.chatId;
              const hasCursor =
                cursor !== null &&
                (confinedCarry || (cursor.memoryHead !== null && cursor.memoryHead.length > 0)) &&
                cursorChat != null &&
                cursorChat === facts.previousCursor?.chatId &&
                cursor.chatVersions.some(({ id }) => id === cursorChat);
              // A join can end the T3 thread before this turn; the chat's saved audience still explains the reset.
              const replacedSharedThread =
                chatSnapshot?.audience !== undefined &&
                chatSnapshot.threadId !== carryThreadId &&
                chatSnapshot.audience !== scopedAudience;
              if (
                hostSettings.avalonSessionCarry &&
                replacedSharedThread &&
                (reason === "ended" || reason === "thread" || reason === "chat")
              )
                reason = "members";
              if (confinedCarry && decision.carry) {
                if (
                  built === undefined ||
                  stored === undefined ||
                  !hasCursor ||
                  stored.wakeupId !== facts.previousWakeupId ||
                  stored.chatId !== cursorChat ||
                  stored.providerThreadId !== facts.providerThreadId ||
                  sessionContext === undefined
                )
                  reason = "unseen";
                else if (!(yield* present)) reason = "no_file";
                else {
                  sent = "carried";
                  text = [built.message, built.confinedDelta(stored)].filter(Boolean).join("\n\n");
                }
              } else if (
                !confinedCarry &&
                (decision.carry ||
                  decision.reason === "summary" ||
                  decision.reason === "cold_large")
              ) {
                if (
                  built === undefined ||
                  built.sections.header === undefined ||
                  sessionContext === undefined ||
                  candidateThread !== carryThreadId ||
                  previous?.seen === undefined ||
                  stored === undefined ||
                  previous.wakeupId !== facts.previousWakeupId ||
                  stored.wakeupId !== previous.wakeupId ||
                  stored.chatId !== cursorChat ||
                  stored.providerThreadId !== facts.providerThreadId ||
                  seen === undefined
                ) {
                  reason = "unseen";
                } else if (!hasCursor) {
                  reason = "changes";
                } else if (!decision.carry) {
                  if (
                    decision.reason === "summary" &&
                    stored.summary !== null &&
                    stored.summaryAt !== null
                  ) {
                    const note = summaryNote(
                      stored.summary,
                      stored.summaryAt,
                      cursor.at,
                      seen.zone,
                    );
                    text = `${full}\n\n${note}`;
                    summarized = true;
                  }
                } else {
                  const changes = yield* changesFor(
                    { ...claimed, threadId: carryThreadId },
                    facts,
                    cursor,
                    cursorChat,
                    {
                      before: previous.seen,
                      after: seen,
                      ...(pinned.rulesHead === undefined ? {} : { rulesHead: pinned.rulesHead }),
                    },
                  );
                  if (changes === undefined) reason = "changes";
                  else if (changes._tag !== "ready") reason = changes._tag;
                  else if (!(yield* present)) {
                    reason = "no_file";
                  } else {
                    if (decision.refill) {
                      sent = "refill";
                      text =
                        changes.rendered === undefined ? full : `${full}\n\n${changes.rendered}`;
                    } else {
                      sent = "carried";
                      const delta = withSessionChanges(built.delta, changes.rendered);
                      if (
                        taken === undefined &&
                        provider?.turnContextBeside &&
                        delta.length <= SESSION_CONTEXT_CHARS
                      ) {
                        beside = delta;
                        text = built.message;
                      } else text = `${built.message}\n\n${delta}`;
                    }
                    stats = yield* deltaStats(changes, beside !== undefined);
                  }
                }
              }
              if (parentThread !== undefined) {
                if (!parentMatchesProject) reason = "ended";
                else if (!decision.carry) reason = decision.reason;
                else if (
                  facts.contextTokens !== null &&
                  facts.contextTokens > FORK_MAX_CONTEXT_TOKENS
                )
                  reason = "fork_large";
                else if (sent === "carried" || sent === "refill") {
                  if (!stored?.nativeSessionId || facts.contextTokens === null) reason = "unseen";
                  else if (yield* forkMissStreak(orgId, agentId)) reason = "fork_missed";
                  else {
                    forkSource = stored.nativeSessionId;
                    sent = "fork";
                  }
                }
                if (sent !== "fork") {
                  sent = "fresh";
                  // The clean session's summary passed the same-chat checks above; it stays.
                  if (!summarized) text = full;
                  beside = undefined;
                  stats = null;
                }
                yield* Effect.logInfo("Avalon outside wake", {
                  wakeupId,
                  mode: sent === "fork" ? "fork" : "throwaway",
                  reason,
                  contextTokens: facts.contextTokens,
                });
              }
              // Only what the turn is shown of the old session, carried, copied or summarized,
              // brings that session's marks; a fresh turn starts with its own alone. Outside
              // stamps come along only under the old rule: the session stays in this chat.
              if (sent !== "fresh" || summarized)
                yield* inheritSession({
                  orgId,
                  wakeupId,
                  fromWakeupIds: facts.sessionWakeupIds.filter((id) => id !== wakeupId),
                  outside: hostSettings.avalonSessionOutsideEndsCarry,
                });
              const stamp = yield* encodeShadowJson({
                ...(background ? { background } : {}),
                carry: reason === null,
                reason,
                sent,
                sessionStart: sent === "fresh" ? facts.sessionStart : facts.carriedFrom,
                carriedFrom: sent === "fork" ? parentThread : facts.carriedFrom,
                outsideAtBuild,
                ...(parentThread !== undefined && sent === "fresh" ? { throwaway: true } : {}),
                gapMs: facts.facts.gapMs,
                ageClock: 2,
                companyGapMs: facts.facts.companyGapMs,
                ...facts.diagnostics,
                ...(facts.approvedDraft ? { approvedDraft: true } : {}),
                contextTokens: facts.contextTokens,
                bootId,
                toolListSha,
                missed: false,
                cursor,
                cursorCaptured: false,
              });
              const fingerprint = yield* encodeShadowJson(facts.fingerprint);
              const index =
                promptFingerprint.index === null
                  ? null
                  : yield* encodeShadowJson(promptFingerprint.index);
              yield* sql`UPDATE avalon_wakeups SET carry_json = ${stamp}, delta_json = ${stats},
                standing_key = ${fingerprint}, prompt_index = ${index}
                WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running'`;
              if (!hostSettings.avalonSessionCarry && shadowDecision.carry && hasCursor)
                yield* changesFor(claimed, facts, cursor, cursorChat).pipe(
                  Effect.flatMap((changes) =>
                    changes?._tag !== "ready"
                      ? Effect.void
                      : deltaStats(changes, false).pipe(
                          Effect.flatMap(
                            (delta) => sql`UPDATE avalon_wakeups SET delta_json = ${delta}
                            WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`,
                          ),
                        ),
                  ),
                  Effect.catchCause((cause) =>
                    Effect.logWarning("Avalon session carry shadow recording failed", {
                      wakeupId,
                      cause,
                    }),
                  ),
                  Effect.forkIn(scope),
                );
              return {
                text,
                freshContext: sent === "fresh",
                beside,
                seen,
                forkSource,
              };
            });
            const send = yield* (
              sessionContext === undefined
                ? prepareSend
                : sessionContext.withMaintenance(carryThreadId, prepareSend)
            ).pipe(
              provideSql,
              Effect.catchCause((cause) => {
                const fresh = {
                  text: full,
                  freshContext: true,
                  beside: undefined,
                  seen: undefined,
                  forkSource: undefined,
                };
                if (parentThread === undefined)
                  return Effect.logWarning("Avalon session carry shadow recording failed", {
                    wakeupId,
                    cause,
                  }).pipe(Effect.as(fresh));
                if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);
                return Effect.logWarning("Avalon outside wake", {
                  wakeupId,
                  mode: "throwaway",
                  reason: "fork_prepare",
                  cause,
                }).pipe(Effect.andThen(stampDisposableFresh("fork_prepare")), Effect.as(fresh));
              }),
            );
            const standing = confinedCarry ? confinedStanding : promptFingerprint.standing;
            if (
              ((ownerCarry && (ownerAtBuild?.direct || capturedAudience !== null)) ||
                (confinedCarry && capturedAudience !== null)) &&
              built !== undefined &&
              (taken === undefined || !send.freshContext)
            )
              snapshot = {
                sections: built.sections,
                index: built.index,
                ...(capturedAudience === null ? {} : { audience: capturedAudience }),
                ...(standing === null ? {} : { standing }),
                ...(send.seen === undefined ? {} : { seen: send.seen }),
              };
            const { text, attachments, fileShown } =
              legacyContent ??
              (yield* turnContent.prepare({
                text: send.text,
                attachments: files,
                billPhotos,
                offersBillsAdd: canAddBills,
              }));
            if (chatId !== null && (ownerCarry || (confinedCarry && !send.freshContext))) {
              const changed = ownerCarry
                ? yield* ownerSessionAudience(row, chatId).pipe(
                    Effect.flatMap((audience) =>
                      audience !== undefined && audience.audience === ownerAtBuild?.audience
                        ? ownerSessionWake(row, chatId, audience).pipe(
                            Effect.map((own) => (own ? null : "other_chat")),
                          )
                        : Effect.succeed("members"),
                    ),
                    provideSql,
                  )
                : capturedAudience === (yield* sessionAudience(orgId, chatId).pipe(provideSql))
                  ? null
                  : "members";
              if (changed !== null) {
                yield* sql`UPDATE avalon_wakeups SET carry_json =
                json_set(carry_json, '$.carry', json('false'), '$.sent', 'fresh', '$.reason', ${changed})
                WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
                return yield* cleanup(row, "retry");
              }
            }
            if (fileShown) yield* markFileRead(row, "file").pipe(provideSql);
            if (attachments.some(shownAsPicture))
              yield* markFileRead(row, "photo").pipe(provideSql);
            // A finished task's run may already be this wake-up's (above).
            if (registry.lookup(threadId)?.wakeupId !== wakeupId)
              yield* registry.register(threadId, {
                orgId,
                agentId,
                wakeupId,
                level: current.level,
              });
            if (Option.isSome(bridge))
              yield* bridge.value.begin({
                orgId,
                agentId,
                wakeupId,
                threadId,
                startedAt: row.startedAt,
                attachments: attachments.length > 0,
                bills: events.length > 0 && billPhotos !== false,
                quietMorning,
              });
            const commandId = CommandId.make(`${STORED_ID.wakeup}${wakeupId}`);
            const messageId = MessageId.make(AvalonIdentity.wakeupMessageId(wakeupId));
            if (sessionContext !== undefined) {
              const carryStanding = ownerCarry && built !== undefined;
              yield* sessionContext.set(
                threadId,
                carryStanding || send.beside !== undefined
                  ? {
                      ...(carryStanding
                        ? { standing: built.standing, briefed: send.freshContext }
                        : {}),
                      ...(send.beside === undefined ? {} : { delta: send.beside }),
                    }
                  : undefined,
              );
            }
            if (parentThread !== undefined)
              sessionContext?.registerDisposable(threadId, send.forkSource);
            const run =
              taken !== undefined
                ? taken
                : existingThreadId === null
                  ? (yield* launch.launch({
                      commandId,
                      threadId,
                      projectId: project.id,
                      title: current.name,
                      modelSelection,
                      runtimeMode: "full-access",
                      interactionMode: "default",
                      workspaceStrategy:
                        folder === null
                          ? { type: "root" }
                          : { type: "existing_worktree", worktreePath: folder },
                      initialMessage: { messageId, text, attachments },
                      createdBy: "system",
                      creationSource: "server",
                    })).projection.runs.findLast((run) => run.userMessageId === messageId)
                  : (yield* threads.sendToThread({
                      commandId,
                      projectId: project.id,
                      threadId,
                      messageId,
                      text,
                      attachments,
                      mode: "queue",
                      freshContext: send.freshContext,
                      modelSelection,
                      createdBy: "system",
                      creationSource: "server",
                    })).run;
            if (run === undefined)
              return yield* new AvalonWakeupError({ orgId, agentId, cause: "missing_run" });
            // Anything else this wake-up answers goes into that run as its first steer, and so
            // does who the finished work was for.
            if (
              taken !== undefined &&
              (!send.freshContext ||
                workFor.size > 0 ||
                events.some((event) => event._tag !== "task.finished"))
            ) {
              if (Option.isSome(bridge))
                yield* bridge.value.steered(orgId, wakeupId, {
                  n: 1,
                  eventIds: events.map((event) => event.eventId),
                });
              const send = (mode: "steer" | "queue") =>
                threads.sendToThread({
                  commandId: CommandId.make(`${STORED_ID.steer}${wakeupId}:1:${mode}`),
                  projectId: project.id,
                  threadId,
                  messageId: MessageId.make(AvalonIdentity.steerMessageId(wakeupId, 1)),
                  text,
                  attachments,
                  mode,
                  createdBy: "system",
                  creationSource: "server",
                });
              yield* send("steer").pipe(
                Effect.catchTags({ ThreadManagementNoSteerableRunError: () => send("queue") }),
              );
            }
            row = { ...row, runId: run.id };
            yield* sql`UPDATE avalon_wakeups SET run_id = ${run.id}, launched_at = ${yield* Clock.currentTimeMillis}
              WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND agent_id = ${agentId} AND status = 'running'`;
            // A pause or a join that landed during launch found no run to stop; stop it here.
            if ((yield* paused(orgId)) || (yield* isAborted(row)))
              yield* threads.interruptThread({
                projectId: project.id,
                threadId,
                runId: run.id,
                commandId: CommandId.make(`${STORED_ID.stopLaunch}${wakeupId}`),
              });
            yield* wait(row, project.id, snapshot, false, omittedEventIds.length === 0);
          }).pipe(
            Effect.onError((cause) =>
              cleanup(row, Cause.hasInterrupts(cause), cause, snapshot).pipe(
                Effect.catch((error) =>
                  Effect.logError("Avalon wake-up cleanup failed", {
                    orgId,
                    wakeupId,
                    errorTag: error._tag,
                  }),
                ),
              ),
            ),
          );
        }),
      ).pipe(
        // The claim found the agent busy: wait for its queue or threads to move, then the loop asks again.
        Effect.catchTags({
          AvalonEventQueueBusy: () =>
            queue.changes(orgId).pipe(
              Effect.flatMap((changed) => Effect.raceFirst(changed, threadActivity(orgId))),
              Effect.timeoutOrElse({ duration: 60_000, orElse: () => Effect.void }),
              Effect.asVoid,
            ),
        }),
        Effect.ensuring(logLatency(orgId, wakeupId)),
      );
    },
    (effect, orgId, agentId) =>
      effect.pipe(
        Effect.mapError(
          (cause) => new AvalonWakeupError({ orgId, agentId, cause: runnerCause(cause) }),
        ),
      ),
  );
  const runOnce = Effect.fn("WakeupRunner.runOnce")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
  ) {
    const wakeupId = AvalonWakeupId.make(yield* ulid);
    const active = activeOf(orgId);
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => active.set(wakeupId, { agentId, claimed: false })),
      () => runWakeup(orgId, agentId, wakeupId),
      () =>
        Effect.sync(() => {
          active.delete(wakeupId);
          pendingSteersBeforeWait.delete(steerKey(orgId, wakeupId));
        }),
    );
  });

  const abort = Effect.fn("WakeupRunner.abort")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
      const [row] = yield* sql<{ agentId: AvalonAgentId; threadId: ThreadId | null }>`
        SELECT agent_id AS "agentId", thread_id AS "threadId" FROM avalon_wakeups
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running'
          AND aborted_at IS NOT NULL ORDER BY wakeup_id`;
      if (row === undefined) return;
      if (Option.isSome(bridge)) yield* bridge.value.abort(orgId, wakeupId);
      // Not launched yet: the runner finds the mark before or right after its launch.
      if (row.threadId === null) return;
      const projection = yield* threads.getThreadRecords(row.threadId, []);
      // The stop switch's interrupt, without settling its events: `wait` sees the mark.
      yield* threads.interruptThread({
        projectId: projection.thread.projectId,
        threadId: row.threadId,
        commandId: CommandId.make(`${STORED_ID.audience}${wakeupId}`),
      });
    },
    (effect, orgId, wakeupId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon could not stop an aborted wake-up", { orgId, wakeupId, cause }),
        ),
      ),
  );
  /**
   * A stop cuts a wake-up off before it cancels its queued steer; T3 holds it at the next start and
   * the thread reads as busy for good. The wake-up's messages were requeued, so a held run of an
   * ended wake-up goes, as at a normal end (also freeing threads older builds left stuck).
   */
  const cancelHeld = (orgId: AvalonOrgId, threadId: string, runId: string, wakeupId: string) =>
    threads
      .dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make(`${STORED_ID.orphanCancel}${runId}`),
        threadId: ThreadId.make(threadId),
        runId: RunId.make(runId),
      })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon could not cancel a queued run its wake-up left", {
            orgId,
            wakeupId,
            cause,
          }),
        ),
      );
  const cancelOrphanedRuns = Effect.fn("WakeupRunner.cancelOrphanedRuns")(function* (
    orgId: AvalonOrgId,
  ) {
    const queued = yield* sql<{ threadId: string; runId: string; messageId: string | null }>`
      SELECT r.thread_id AS "threadId", r.run_id AS "runId",
        json_extract(r.payload_json, '$.userMessageId') AS "messageId"
      FROM orchestration_v2_projection_runs r
        INDEXED BY orchestration_v2_projection_runs_thread_status_idx
      WHERE r.status = 'queued' AND json_extract(r.payload_json, '$.queueHeld') = 1
        AND r.thread_id IN (
        SELECT thread_id FROM avalon_leads WHERE org_id = ${orgId} AND thread_id IS NOT NULL
        UNION SELECT thread_id FROM avalon_agent_threads WHERE org_id = ${orgId})`;
    for (const run of queued) {
      const owner = AVALON_RUN_MESSAGE.exec(run.messageId ?? "")?.[1];
      if (owner === undefined) continue;
      const [ended] = yield* sql`SELECT 1 FROM avalon_wakeups
        WHERE org_id = ${orgId} AND wakeup_id = ${owner} AND status <> 'running'`;
      if (ended === undefined) continue;
      yield* cancelHeld(orgId, run.threadId, run.runId, owner);
    }
  });
  const recoverOrg = Effect.fn("WakeupRunner.recoverOrg")(
    function* (
      orgId: AvalonOrgId,
      active: ActiveWakeups,
      wake: Effect.Effect<void> = Effect.void,
      forkRecoveries = false,
    ) {
      yield* cancelOrphanedRuns(orgId);
      const rows = yield* sql<{
        wakeupId: string;
        agentId: string;
      }>`SELECT org_id AS "orgId", agent_id AS "agentId", wakeup_id AS "wakeupId", thread_id AS "threadId", run_id AS "runId", started_at AS "startedAt" FROM avalon_wakeups WHERE org_id = ${orgId} AND status = 'running' ORDER BY started_at, wakeup_id`;
      const recoverRow = (raw: (typeof rows)[number]) =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* Effect.acquireRelease(Effect.void, () =>
              queue
                .finish({ orgId, wakeupId: AvalonWakeupId.make(raw.wakeupId), status: "failed" })
                .pipe(Effect.ignore),
            );
            let row = yield* decodeRunning(raw);
            yield* Effect.acquireRelease(Effect.void, (_, exit) =>
              cleanup(row, Exit.hasInterrupts(exit), Exit.isFailure(exit) ? exit.cause : null).pipe(
                Effect.ignore,
              ),
            );
            const existing =
              row.threadId === null
                ? []
                : yield* sql`SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id = ${row.threadId}`;
            const wakeMessageId = MessageId.make(AvalonIdentity.wakeupMessageId(row.wakeupId));
            const runId =
              row.threadId === null || existing.length === 0 || row.runId !== null
                ? row.runId
                : ((yield* threads.getThreadRecords(row.threadId, ["messages"], {
                    messageIds: [wakeMessageId],
                  })).messages[0]?.runId ?? null);
            const projection =
              row.threadId === null || existing.length === 0
                ? undefined
                : yield* threads.getThreadRecords(row.threadId, ["runs"], {
                    runIds: runId === null ? [] : [runId],
                  });
            const run = projection?.runs.find((run) =>
              row.runId === null ? run.userMessageId === wakeMessageId : run.id === row.runId,
            );
            if (
              row.threadId?.startsWith(OWNER_FORK_THREAD_PREFIX) === true &&
              (run === undefined ||
                run.status === "queued" ||
                ThreadManagementService.isActiveRun(run))
            ) {
              if (run !== undefined) row = { ...row, runId: run.id };
              yield* cleanup(row, run === undefined);
              return;
            }
            if (projection === undefined || run === undefined) {
              const receipts =
                yield* sql`SELECT 1 FROM avalon_lead_tool_calls WHERE org_id = ${row.orgId} AND wakeup_id = ${row.wakeupId} LIMIT 1`;
              if (receipts.length > 0 && Option.isSome(writer) && (yield* sharedTurn(row)))
                yield* writer.value.discard(row.orgId, row.wakeupId);
              else if (receipts.length > 0 && Option.isSome(writer)) {
                yield* writer.value.commitWakeup(row.orgId, row.wakeupId, "failed").pipe(
                  Effect.tap((saved) => recordMemory(row, saved)),
                  Effect.catchCause((cause) =>
                    Effect.logError(
                      "Avalon recovery commit failed; requeueing unfinished wake-up",
                      cause,
                    ),
                  ),
                );
              }
              if (projection === undefined) yield* clearMissingThread(row);
              if (yield* AvalonEventQueue.actedAlready(row).pipe(provideSql))
                yield* finishWakeup(row, "failed");
              else yield* queue.requeueUnfinished(row.orgId, row.wakeupId);
              return;
            }
            row = { ...row, runId: run.id };
            // Killed before its run started, which T3's start then held: nothing starts it, so it
            // goes and the wake-up's messages return to the queue.
            if (run.status === "queued" && run.queueHeld === true) {
              yield* cancelHeld(orgId, projection.thread.id, run.id, row.wakeupId);
              return yield* cleanup(row, true);
            }
            yield* sql`UPDATE avalon_wakeups SET run_id = ${run.id} WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} AND wakeup_id = ${row.wakeupId} AND status = 'running'`;
            const record = yield* lead(row.orgId, row.agentId);
            if (record.retiredAt !== null) {
              yield* cleanup(row);
              return yield* retire(record);
            }
            yield* identity.registerAgentThread({
              orgId: row.orgId,
              agentId: row.agentId,
              threadId: projection.thread.id,
            });
            yield* registry.register(projection.thread.id, { ...row, level: record.level });
            if (Option.isSome(bridge))
              yield* bridge.value.begin({ ...row, threadId: projection.thread.id });
            yield* wait(
              row,
              projection.thread.projectId,
              undefined,
              run.status === "interrupted" || run.status === "cancelled",
            ).pipe(
              Effect.onError((cause) =>
                cleanup(row, Cause.hasInterrupts(cause), cause).pipe(Effect.ignore),
              ),
            );
          }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("Avalon wake-up recovery failed", {
              orgId,
              wakeupId: raw.wakeupId,
              cause,
            }),
          ),
        );
      // In the org loop each recovery runs beside the loop, marked active like a fresh run,
      // so one slow recovery never stalls the leads behind it.
      yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const pending = rows.filter((row) => !active.has(AvalonWakeupId.make(row.wakeupId)));
          for (const raw of pending)
            active.set(AvalonWakeupId.make(raw.wakeupId), {
              agentId: AvalonAgentId.make(raw.agentId),
              claimed: true,
            });
          const drive = (raw: (typeof pending)[number]) =>
            restore(recoverRow(raw)).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  active.delete(AvalonWakeupId.make(raw.wakeupId));
                }).pipe(Effect.andThen(wake)),
              ),
            );
          if (forkRecoveries) {
            for (const raw of pending) yield* drive(raw).pipe(Effect.forkScoped);
          } else {
            yield* Effect.forEach(pending, drive, { concurrency: "unbounded", discard: true });
          }
        }),
      );
    },
    Effect.mapError((cause) =>
      isWakeupError(cause)
        ? cause
        : new AvalonWakeupError({
            orgId: AvalonOrgId.make("startup"),
            agentId: AvalonAgentId.make("startup"),
            cause: runnerCause(cause),
          }),
    ),
  );

  const orgIds = Effect.fn("WakeupRunner.orgIds")(function* () {
    const rows = yield* sql<{
      orgId: string;
    }>`SELECT org_id AS "orgId" FROM avalon_leads GROUP BY org_id ORDER BY org_id`;
    return rows.map((row) => AvalonOrgId.make(row.orgId));
  });
  const recover = Effect.scoped(
    Effect.gen(function* () {
      yield* Effect.forEach(
        yield* orgIds(),
        (orgId) =>
          recoverOrg(orgId, activeOf(orgId)).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("Avalon org recovery failed", { orgId, cause }),
            ),
          ),
        {
          concurrency: "unbounded",
          discard: true,
        },
      );
    }),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new AvalonWakeupError({
          orgId: AvalonOrgId.make("startup"),
          agentId: AvalonAgentId.make("startup"),
          cause: runnerCause(cause),
        }),
    ),
  );
  /** Tells of events the queue set aside, here so a stop before it could is made up for. */
  const tellUnreadable = Effect.fn("WakeupRunner.tellUnreadable")(function* (orgId: AvalonOrgId) {
    if (Option.isNone(care)) return;
    for (const { agentId, events } of yield* queue.unreadable(orgId))
      yield* care.value.failed({
        orgId,
        agentId,
        cause: "unknown",
        eventIds: events.map((event) => event.eventId),
        detail: `Unreadable saved work: ${events.map((event) => `${event.tag} ${event.eventId}`).join(", ")}`,
      });
  });
  const start = Effect.gen(function* () {
    const organizations = new Set<AvalonOrgId>();
    const discover = Effect.gen(function* () {
      for (const orgId of yield* orgIds()) {
        if (organizations.has(orgId)) continue;
        organizations.add(orgId);
        // A run leaves `active` before it signals, so the lead it frees launches on the next pass.
        let freed = Deferred.makeUnsafe<void>();
        const wake = Effect.suspend(() => {
          const signal = freed;
          freed = Deferred.makeUnsafe<void>();
          return Deferred.succeed(signal, undefined);
        }).pipe(Effect.asVoid);
        // One reader of the runner's run activity per company, for its loop's life: activity on a
        // lead's thread ends a pass's wait, as `freed` does.
        let stirred = Deferred.makeUnsafe<void>();
        let leadThreads = new Set<string>();
        // A pass after a run ended, or after a quiet wait, recovers wake-ups left running.
        let recoverNext = true;
        const pass = Effect.gen(function* () {
          const changed = yield* queue.changes(orgId);
          // Taken before any read, so a run that finishes mid-pass still ends this pass's wait.
          const finished = Deferred.await(freed);
          stirred = Deferred.makeUnsafe<void>();
          const stir = Deferred.await(stirred);
          leadThreads = yield* leadThreadIds(orgId);
          const active = activeOf(orgId);
          if (recoverNext) yield* recoverOrg(orgId, active, wake, true);
          recoverNext = false;
          const rows = yield* sql<{
            agentId: string;
          }>`SELECT l.agent_id AS "agentId" FROM avalon_leads l
              JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
              WHERE l.org_id = ${orgId} AND a.retired_at IS NOT NULL ORDER BY l.agent_id`;
          for (const row of rows)
            yield* retire(yield* lead(orgId, AvalonAgentId.make(row.agentId)));
          const ready = (yield* paused(orgId)) ? [] : yield* queue.readyLeads(orgId);
          yield* tellUnreadable(orgId);
          const now = yield* Clock.currentTimeMillis;
          for (const candidate of ready) {
            if (candidate.readyAt > now || !belowWakeupLimit(active, candidate.agentId, maxActive))
              continue;
            const wakeupId = AvalonWakeupId.make(yield* ulid);
            active.set(wakeupId, { agentId: candidate.agentId, claimed: false });
            yield* runWakeup(orgId, candidate.agentId, wakeupId).pipe(
              Effect.catchCause((cause) =>
                Effect.logError("Avalon runner iteration failed", {
                  orgId,
                  agentId: candidate.agentId,
                  cause,
                }).pipe(Effect.andThen(Effect.sleep("1 second"))),
              ),
              Effect.ensuring(
                Effect.sync(() => {
                  active.delete(wakeupId);
                }).pipe(Effect.andThen(wake)),
              ),
              Effect.forkScoped,
            );
          }
          const wakeSource = yield* Effect.raceAllFirst([
            changed.pipe(Effect.as("queue" as const)),
            finished.pipe(Effect.as("finished" as const)),
            stir.pipe(Effect.as("activity" as const)),
          ]).pipe(
            Effect.timeoutOrElse({
              duration: orgLoopWaitMs(ready, active, now, maxActive),
              orElse: () => Effect.succeed("timer" as const),
            }),
          );
          recoverNext = wakeSource === "finished" || wakeSource === "timer";
          if (Option.isSome(hooks)) hooks.value.orgWake?.(wakeSource);
        });
        yield* Effect.gen(function* () {
          yield* Stream.fromPubSub(runActivity).pipe(
            Stream.runForEach((threadId) =>
              leadThreads.has(threadId) ? Deferred.succeed(stirred, undefined) : Effect.void,
            ),
            Effect.forkChild,
          );
          return yield* pass.pipe(
            Effect.catchCause((cause) =>
              Effect.logError("Avalon runner iteration failed", { orgId, cause }).pipe(
                Effect.andThen(Effect.sleep("1 second")),
              ),
            ),
            Effect.forever,
          );
        }).pipe(
          Effect.catchCause((cause) => Effect.logError("Avalon org loop failed", { orgId, cause })),
          Effect.ensuring(Effect.sync(() => organizations.delete(orgId))),
          Effect.forkScoped,
        );
      }
    }).pipe(
      Effect.catchCause((cause) => Effect.logError("Avalon runner discovery failed", { cause })),
    );
    // A new company's first work wakes discovery at once; the minute is the backstop.
    yield* Effect.gen(function* () {
      const newWork = yield* queue.unwatched;
      yield* discover;
      yield* newWork.pipe(
        Effect.timeoutOrElse({ duration: "60 seconds", orElse: () => Effect.void }),
      );
    }).pipe(Effect.forever, Effect.forkScoped);
  }).pipe(Effect.catchCause((cause) => Effect.logError("Avalon runner unavailable", { cause })));
  const steerMessageChange = Effect.fn("WakeupRunner.steerMessageChange")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId, input: SteerMessageChangeInput) {
      const key = steerKey(orgId, wakeupId);
      const handler = steerHandlers.get(key);
      if (handler !== undefined) {
        yield* handler(input);
        return;
      }
      if (activeOf(orgId).has(wakeupId)) {
        const queued = pendingSteersBeforeWait.get(key) ?? [];
        queued.push(input);
        pendingSteersBeforeWait.set(key, queued);
      }
    },
    (effect, orgId, wakeupId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon could not steer a message-change wake-up", {
            orgId,
            wakeupId,
            cause,
          }),
        ),
      ),
  );
  return WakeupRunner.of({ runOnce, abort, steerMessageChange, recover, start });
});

export const layer = Layer.effect(WakeupRunner, make).pipe(
  Layer.provide(Layer.mergeAll(Floor.layer, ghApiLayer)),
);
