import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { HELPER_REFUSAL, isHelperTurn } from "../lead/helperTurn.ts";
import { isEngineeringDomain } from "../lead/t3Tools.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import {
  AVALON_BLOCK_NO_TURN_GATES,
  type AvalonBlockDetail,
  type AvalonBlockRuleId,
} from "@t3tools/contracts/avalonBlocks";
import { OrchestratorMcpTarget } from "@t3tools/contracts/orchestratorMcp";

import { TOOL_CALL, TOOL_SEARCH } from "../../mcp/McpToolExposure.ts";
import { isDiscoveryTool } from "../lead/toolCatalog.ts";
import * as McpToolPolicy from "./toolPolicy.ts";
import { McpInvocationContext, type McpThreadCaller } from "../../mcp/McpInvocationContext.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { SHARED_REFUSAL } from "../lead/Audience.ts";
import {
  OUTSIDE_REFUSAL,
  outsideToolAllowed,
  isAttachmentRefusal,
  outsideRefusal,
  outsideToolRefusal,
  repoReadRefusal,
  REPO_READ_REFUSAL,
} from "../lead/OutsideContent.ts";
import { toolAdmitted, toolRefusal } from "../lead/SharedTools.ts";
import { PRIVATE_WRITE, privateRefusal } from "../connections/privateTurn.ts";
import { COMMENT_REFUSAL, boundIssue } from "../github/boundIssue.ts";
import { boundReview } from "../github/boundReview.ts";
import {
  TRIAGE_REFUSAL,
  TRIAGE_THREAD_PREFIX,
  TRIAGE_TOOLS,
  triageToolAllowed,
} from "../lead/outsideTriage.ts";
import { REVIEW_REFUSAL, reviewToolAllowed } from "../lead/outsideReview.ts";
import { BILLS_REFUSAL, billToolAllowed } from "../lead/billsOnly.ts";
import {
  APPROVED_REFUSAL,
  approvedRefusal,
  approvedToolAllowed,
  approvedWords,
  WRITTEN_ITSELF,
  ONE_ENTRY,
} from "../lead/approvedDraft.ts";
import { TURN_EVENT_TOOLS, TURN_ONLY_EVENT_TOOLS } from "../lead/eventIds.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import { wakeupOfActiveRun } from "../chat/wakeupRuns.ts";
import {
  confinedPlace,
  companyWorkWithTask,
  taskOutsideTurn,
  toolAttempt,
  workerToolScope,
} from "../lead/AgentSession.ts";
import { helperModelRefusal, isDevServer, avalonHelperProviders } from "../lead/leadModels.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { asMeant, asMeantForPull } from "./asMeant.ts";
import * as ReadTools from "./readTools.ts";
import { isT3Tool, t3CallArguments } from "../lead/t3Calls.ts";
import {
  actsOutsideWork,
  markChildResult,
  markDelegatedBrief,
  mayCarryDelegatedBrief,
  mayReturnChildText,
  outsideWork,
  outsideWorkRefusal,
} from "../lead/outsideWork.ts";

type Check = (
  turn: Parameters<typeof toolAdmitted>[0],
  tool: string,
  args: unknown,
) => Effect.Effect<boolean, never, Services>;

export const TASK_LIMIT_REFUSAL =
  "Today's limit for delegated tasks is reached, so no task starts until it resets at midnight; don't try again. Tell the owner, who can also raise it in Settings.";

/** What a task delegated from a lead reads when it calls a T3 tool its lead doesn't get. */
export const WORKER_REFUSAL = "That tool isn't part of this work.";

/** What a lead, or a task it delegated, reads when a call names another machine. */
export const REMOTE_REFUSAL =
  "Avalon Flow's work stays on this server, so this call can't go to another machine; leave out environmentId to delegate or do it here.";

/** Whether a call names another machine: its `environmentId`, or `delegate_task`'s `target.environmentId`. */
const namesOtherMachine = Effect.fnUntraced(function* (args: unknown) {
  const here = Option.getOrUndefined(
    yield* Effect.serviceOption(McpInvocationContext),
  )?.environmentId;
  const target = Predicate.hasProperty(args, "target") ? args.target : undefined;
  return [
    Predicate.hasProperty(args, "environmentId") ? args.environmentId : undefined,
    Predicate.hasProperty(target, "environmentId") ? target.environmentId : undefined,
  ].some((environmentId) => environmentId !== undefined && environmentId !== here);
});

/** What an Avalon agent reads when the check itself failed. */
const HELPER_MODEL_UNCHECKED =
  "Avalon Flow can't check this task's model right now, so it didn't start it. Leave target.model and target.providerInstanceId out to run it on your own model.";

const decodeTarget = Schema.decodeUnknownOption(
  Schema.Union([OrchestratorMcpTarget, Schema.fromJsonString(OrchestratorMcpTarget)]),
);

/** What a helper's check reads of the host, taken once when the gate is built. */
export const helperModelHost = Effect.gen(function* () {
  return {
    settings: yield* Effect.serviceOption(ServerSettingsService),
    registry: yield* Effect.serviceOption(ProviderRegistry),
    devServer: yield* isDevServer,
  };
});
type HelperModelHost = Effect.Success<typeof helperModelHost>;

/**
 * Why an Avalon agent's `delegate_task` may not start on the provider and model its target names
 * (`helperModelRefusal`), before any task exists; a target T3 can't decode is T3's to refuse.
 */
const helperModelRefused = Effect.fn("AvalonToolGate.helperModel")(
  function* (tool: string, args: unknown, host: HelperModelHost) {
    if (tool !== "delegate_task" || !Predicate.hasProperty(args, "target")) return undefined;
    const target = Option.getOrUndefined(decodeTarget(args.target));
    if (target === undefined) return undefined;
    const callerInstanceId = Option.getOrUndefined(
      yield* Effect.serviceOption(McpInvocationContext),
    )?.thread?.providerInstanceId;
    const named =
      target.model !== undefined ||
      target.driverKind !== undefined ||
      (target.providerInstanceId !== undefined && target.providerInstanceId !== callerInstanceId);
    if (!named) return undefined;
    if (Option.isNone(host.settings)) return HELPER_MODEL_UNCHECKED;
    const providers = Option.isNone(host.registry)
      ? null
      : yield* host.registry.value.getProviders.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon couldn't read the providers for a task", { cause }).pipe(
              Effect.as(null),
            ),
          ),
        );
    return helperModelRefusal({
      settings: yield* host.settings.value.getSettings,
      providers,
      devServer: host.devServer,
      callerInstanceId,
      target,
    });
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't check a task's model; refusing", { cause }).pipe(
      Effect.as<string | undefined>(HELPER_MODEL_UNCHECKED),
    ),
  ),
);

/** An Avalon agent's `orchestrator_capabilities` offers what its helper tasks may run on. */
const offeredToAgents = (
  settings: Parameters<typeof avalonHelperProviders>[0],
  providers: Parameters<typeof avalonHelperProviders>[1],
) => Effect.succeed(avalonHelperProviders(settings, providers));

const detailOf = (
  rule: AvalonBlockRuleId,
  attempted: string,
  refusal: McpToolPolicy.ToolRefusal,
  delegated = false,
): AvalonBlockDetail | undefined => {
  if (typeof refusal !== "string") return refusal.detail;
  switch (rule) {
    case "tool.approved":
      if (refusal === WRITTEN_ITSELF) return "already_written";
      if (refusal === ONE_ENTRY) return "one_entry";
      if (refusal === approvedWords(attempted))
        return attempted === "avalon_connection_call"
          ? "approved_mail_words"
          : attempted === "space_do"
            ? "approved_entry_words"
            : "approved_words";
      return "approved_only";
    case "tool.triage":
      return refusal === COMMENT_REFUSAL.unbound
        ? "unbound_comment"
        : refusal === TRIAGE_DELEGATE_REFUSAL
          ? "delegate_refused"
          : "issue_only";
    case "tool.shared":
      return "shared";
    case "tool.outside":
      return isAttachmentRefusal(refusal) ? "attached_file" : "connected_text";
    case "tool.private":
      if (delegated) return "delegated_mailbox";
      if (refusal === PRIVATE_FAILED) return "privacy_check_failed";
      return attempted === "memory_write" ||
        attempted === "memory_label" ||
        attempted === "avalon_journal"
        ? "mailbox_memory"
        : "put_to_owner";
    case "tool.private_repo":
      return refusal === REPO_READ_REFUSAL(undefined) ? "this_chat" : "named_person";
    case "tool.helper_model":
      return refusal === HELPER_MODEL_UNCHECKED ? "model_check_failed" : "model_not_allowed";
    case "tool.no_turn":
      return "worker";
    default:
      return undefined;
  }
};

const recordTool = (rule: AvalonBlockRuleId) =>
  Effect.fn("AvalonToolGate.record")(
    function* (attempted: string, refusal: McpToolPolicy.ToolRefusal) {
      const services = Option.flatMap(
        yield* Effect.serviceOption(AvalonServer),
        (avalon) => avalon.services,
      );
      const caller = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext));
      if (Option.isNone(services) || caller === undefined) return;
      const identity = Context.get(services.value, AvalonIdentity);
      const sql = Context.get(services.value, SqlClient.SqlClient);
      const agent = Option.getOrUndefined(yield* identity.resolveAgent(caller).pipe(Effect.option));
      const orgId = agent?.orgId ?? identity.owner.orgId;
      const [owner] =
        agent === undefined
          ? []
          : yield* wakeupOfActiveRun(
              sql,
              agent.threadId,
              sql`w.org_id = ${orgId} AND w.agent_id = ${agent.agentId}`,
            );
      const [turn] =
        owner === undefined
          ? []
          : yield* sql<{ wakeupId: string; audience: string }>`
      SELECT wakeup_id AS "wakeupId", audience FROM avalon_wakeups WHERE org_id = ${orgId}
        AND wakeup_id = ${owner.wakeupId}`;
      const place =
        confinedPlace(agent?.threadId) ??
        (turn === undefined ? "unknown" : turn.audience === "owner_only" ? "owner" : "shared");
      const gateWithoutTurn =
        turn === undefined ? AVALON_BLOCK_NO_TURN_GATES.find((gate) => gate === rule) : undefined;
      const originalDetail = detailOf(rule, attempted, refusal);
      const detail =
        gateWithoutTurn === "tool.outside" && originalDetail === "schedule"
          ? "tool.outside.schedule"
          : gateWithoutTurn === "tool.outside" && originalDetail === "own_message"
            ? "tool.outside.own_message"
            : (gateWithoutTurn ?? originalDetail);
      yield* AvalonBlocks.record({
        rule: gateWithoutTurn === undefined ? rule : "tool.no_turn",
        detail,
        attempted: toolAttempt(attempted),
        personId:
          turn === undefined || agent === undefined
            ? undefined
            : yield* AvalonBlocks.turnAsker({ ...turn, orgId, agentId: agent.agentId }).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              ),
        place,
        orgId,
        agentId: agent?.agentId,
        threadId: agent?.threadId,
        wakeupId: turn?.wakeupId,
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    },
    Effect.catchCause(() => Effect.logWarning("Avalon Flow couldn't identify a blocked tool call")),
  );

/** An Avalon agent's helper tasks run only on what agents may, and it is offered only that. */
export const helperModels = Layer.mergeAll(
  McpToolPolicy.toolCallRefusal(
    Effect.map(
      helperModelHost,
      (host) => (tool: string, args: unknown) => helperModelRefused(tool, args, host),
    ),
    recordTool("tool.helper_model"),
  ),
  McpToolPolicy.providersOffered(offeredToAgents),
);

export const taskAdmitted: Check = Effect.fn("AvalonToolGate.taskAdmitted")(
  function* (turn, tool) {
    if (tool !== "delegate_task") return true;
    return yield* (yield* AvalonBudget).admitTask(turn.orgId);
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't read the task limit; refusing", { cause }).pipe(
      Effect.as(false),
    ),
  ),
);

/** Every task a turn with research helpers hands out is a helper, so delegate_task makes none. */
const noTaskBesideHelpers: Check = Effect.fn("AvalonToolGate.noTaskBesideHelpers")(
  function* (turn) {
    return !(yield* isHelperTurn(turn));
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't read this turn's helpers; refusing", { cause }).pipe(
      Effect.as(false),
    ),
  ),
);

const HELPERS_STARTED_REFUSAL =
  "This turn started research helpers, so it hands out no other task and nothing started. Finish with what they found, or ask again in a new turn.";

/**
 * Runs `check` on the calling lead's running turn: no running lead turn admits nothing. The
 * endpoint's auth middleware provides the caller; without it nothing passes.
 */
const inRunningTurn = <A, E, B>(
  name: string,
  check: (...input: Parameters<Check>) => Effect.Effect<A, E, Services>,
  otherwise: B,
) =>
  Effect.fn(name)(
    function* (tool: string, args: unknown) {
      const avalon = yield* Effect.serviceOption(AvalonServer);
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return otherwise;
      const identity = Context.get(avalon.value.services.value, AvalonIdentity);
      const sql = Context.get(avalon.value.services.value, SqlClient.SqlClient);
      const caller = yield* Effect.serviceOption(McpInvocationContext);
      if (Option.isNone(caller)) return otherwise;
      const agent = yield* identity.resolveAgent(caller.value).pipe(Effect.option);
      if (Option.isNone(agent)) return otherwise;
      const { orgId, agentId, threadId } = agent.value;
      const [row] = yield* sql<{
        wakeupId: string;
      }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND thread_id = ${threadId}
        AND status = 'running'
      ORDER BY started_at, wakeup_id LIMIT 1`;
      if (row === undefined) return otherwise;
      return yield* check({ orgId, agentId, wakeupId: row.wakeupId }, tool, args).pipe(
        Effect.provideContext(avalon.value.services.value),
      );
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon tool gate failed; refusing", { cause }).pipe(Effect.as(otherwise)),
    ),
  );

// The proxy re-enters the same MCP server as the same caller. Only the nested operation
// has arguments to authorize; search is read-only and uses the thread's discovery filter.
const leadCallRefusal = <R, CallR>(
  make: Effect.Effect<
    (
      name: string,
      args: unknown,
    ) => Effect.Effect<McpToolPolicy.ToolRefusal | undefined, never, CallR>,
    never,
    R
  >,
  record?: (name: string, refusal: McpToolPolicy.ToolRefusal) => Effect.Effect<void>,
) =>
  McpToolPolicy.toolCallRefusal(
    Effect.map(
      make,
      (refusal) => (name, args) => (isDiscoveryTool(name) ? Effect.undefined : refusal(name, args)),
    ),
    record,
  );

const gate = (
  rule: AvalonBlockRuleId,
  check: Check,
  refusal: Parameters<typeof McpToolPolicy.toolCallGate>[1],
  onlyTool?: string,
) => {
  const admit = inRunningTurn(`AvalonToolGate.${rule}`, check, false);
  return McpToolPolicy.toolCallGate(
    (name, args) =>
      isDiscoveryTool(name) || (onlyTool !== undefined && name !== onlyTool)
        ? Effect.succeed(true)
        : admit(name, args),
    refusal,
    recordTool(rule),
  );
};

const PULL_TOOLS: ReadonlySet<string> = new Set(["avalon_github_review", "avalon_github_diff"]);
const pullInHand = inRunningTurn("AvalonToolGate.pullInHand", boundReview, undefined);
/** Near-miss names, and the pull request a review turn is for (`asMeant.ts`). */
const meantArguments = McpToolPolicy.toolCallPrepare(
  Effect.fnUntraced(function* (name, args) {
    asMeant(name, args);
    if (!PULL_TOOLS.has(name)) return;
    const pull = yield* pullInHand(name, args);
    if (pull !== undefined) asMeantForPull(name, args, pull);
  }),
);

/**
 * The event a call acts on, from the lead's running turn: a left-out one is the turn's latest
 * message or tap, else its first event; a message id becomes its event. Anything else stays, and
 * the tool refuses it as before, except where the event only names the turn (`TURN_ONLY_EVENT_TOOLS`). The call's arguments are filled in before they are decoded.
 */
const turnEvents = McpToolPolicy.toolCallPrepare(
  Effect.fn("AvalonToolGate.turnEvents")(
    function* (name: string, args: Record<string, unknown>) {
      if (!TURN_EVENT_TOOLS.has(name)) return;
      const given = args.sourceEventId;
      const avalon = yield* Effect.serviceOption(AvalonServer);
      if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return;
      const identity = Context.get(avalon.value.services.value, AvalonIdentity);
      const sql = Context.get(avalon.value.services.value, SqlClient.SqlClient);
      const agent = yield* identity.resolveAgent(yield* McpInvocationContext).pipe(Effect.option);
      if (Option.isNone(agent)) return;
      const { orgId, agentId, threadId } = agent.value;
      const events = yield* sql<{ eventId: string; messageId: string | null; asked: number }>`
        SELECT e.event_id AS "eventId", json_extract(e.json, '$.messageId') AS "messageId",
          e.tag IN ('chat.message', 'widget.action') AS asked
        FROM avalon_events e JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
        WHERE w.org_id = ${orgId} AND w.agent_id = ${agentId} AND w.thread_id = ${threadId}
          AND w.status = 'running'
        ORDER BY e.received_at, e.event_id`;
      if (events.some((event) => event.eventId === given)) return;
      const named = events.find((event) => event.messageId !== null && event.messageId === given);
      const chosen =
        named ??
        (given === undefined || TURN_ONLY_EVENT_TOOLS.has(name)
          ? (events.findLast((event) => event.asked === 1) ?? events[0])
          : undefined);
      if (chosen !== undefined) args.sourceEventId = chosen.eventId;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't fill a tool's event; the tool decides", { cause }),
    ),
  ),
);

/** An outside review's turn refuses what it may not call with the review's own refusal. */
const reviewOnly: Check = (turn, tool, args) =>
  reviewToolAllowed(turn, tool, args).pipe(Effect.map((allowed) => allowed ?? true));
// Words under eval: change them only with the triage cases.
const TRIAGE_DELEGATE_REFUSAL =
  "This turn only comments on the issue; the work starts when someone labels it avalon or writes /avalon.";

const triageRefusal = Effect.fn("AvalonToolGate.triageRefusal")(
  function* (turn: Parameters<Check>[0], tool: string) {
    const issue = yield* boundIssue(turn);
    if (issue?.outside === true) {
      return TRIAGE_TOOLS.has(tool) ? undefined : TRIAGE_REFUSAL;
    }
    const scope = yield* Effect.serviceOption(McpInvocationContext);
    if (
      Option.isSome(scope) &&
      scope.value.thread?.threadId.startsWith(TRIAGE_THREAD_PREFIX) === true
    )
      return TRIAGE_REFUSAL;
    if (tool === "avalon_github_comment" && issue === undefined) return COMMENT_REFUSAL.unbound;
    if (tool === "delegate_task" && issue !== undefined) return TRIAGE_DELEGATE_REFUSAL;
    return undefined;
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon triage tool check failed; refusing", { cause }).pipe(
      Effect.as(TRIAGE_REFUSAL),
    ),
  ),
);

/** A bills turn refuses tools not in `BILLS_TOOLS` with its own refusal. */
const billsOnlyCheck: Check = (turn, tool, args) =>
  billToolAllowed(turn, tool, args).pipe(Effect.map((allowed) => allowed ?? true));
/** An approved draft's turn refuses what it may not call with its own refusal. */
const approvedOnly: Check = (turn, tool, args) =>
  approvedToolAllowed(turn, tool, args).pipe(Effect.map((allowed) => allowed ?? true));
/** A confined turn (an outside review, bills, an approved draft) is decided by its own gate alone. */
const confinedDecides = Effect.fn("AvalonToolGate.confinedDecides")(function* (
  turn: Parameters<Check>[0],
  tool: string,
  args: unknown,
) {
  if ((yield* triageToolAllowed(turn, tool)) !== undefined) return true;
  if ((yield* reviewToolAllowed(turn, tool, args)) !== undefined) return true;
  if ((yield* billToolAllowed(turn, tool, args)) !== undefined) return true;
  return (yield* approvedToolAllowed(turn, tool, args)) !== undefined;
});
const besideReview =
  (check: Check): Check =>
  (turn, tool, args) =>
    confinedDecides(turn, tool, args).pipe(
      Effect.flatMap((confined) => (confined ? Effect.succeed(true) : check(turn, tool, args))),
    );

/** A lead's T3 tools stay inside its own work (`outsideWork`). */
const outsideWorkGate = Effect.fn("AvalonToolGate.outsideWork")(function* (
  tool: string,
  args: unknown,
) {
  if (!isT3Tool(tool) || !actsOutsideWork(tool, args)) return undefined;
  // The other-machine gate refuses and records a call that names another machine.
  if (yield* namesOtherMachine(args)) return undefined;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return outsideWork("thread");
  const caller = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext));
  return yield* outsideWorkRefusal(caller?.thread?.threadId, tool, args).pipe(
    Effect.provideService(
      SqlClient.SqlClient,
      Context.get(avalon.value.services.value, SqlClient.SqlClient),
    ),
  );
});

/** A turn that read someone's own mailbox writes only where `privateRefusal` lets it. */
const privateGate = Effect.fn("AvalonToolGate.private")(
  function* (tool: string, args: unknown) {
    const avalon = yield* Effect.serviceOption(AvalonServer);
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return undefined;
    const identity = Context.get(avalon.value.services.value, AvalonIdentity);
    const sql = Context.get(avalon.value.services.value, SqlClient.SqlClient);
    const agent = yield* identity.resolveAgent(yield* McpInvocationContext).pipe(Effect.option);
    if (Option.isNone(agent)) return undefined;
    const { orgId, agentId, threadId } = agent.value;
    const [row] = yield* sql<{
      wakeupId: string;
    }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND thread_id = ${threadId}
        AND status = 'running'
      ORDER BY started_at, wakeup_id LIMIT 1`;
    if (row === undefined) return undefined;
    return yield* privateRefusal({ orgId, agentId, wakeupId: row.wakeupId }, tool, args).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon private-turn gate failed; refusing", { cause }).pipe(
      Effect.as<string | undefined>(PRIVATE_FAILED),
    ),
  ),
);
const PRIVATE_FAILED =
  "Avalon Flow couldn't check this turn's mailbox privacy, so nothing was done.";
const privateAdmitted: Check = (turn, tool, args) =>
  privateRefusal(turn, tool, args).pipe(
    Effect.map((refused) => refused === undefined),
    Effect.orElseSucceed(() => false),
  );
/** Null without a running turn, which admits nothing. */
const outsideGate = inRunningTurn(
  "AvalonToolGate.tool.outside",
  Effect.fnUntraced(function* (turn, tool, args) {
    if (yield* besideReview(outsideToolAllowed)(turn, tool, args)) return undefined;
    return yield* outsideRefusal(turn, tool);
  }),
  null,
);

const avalonChecks = [
  [reviewOnly, REVIEW_REFUSAL, "tool.review"],
  [billsOnlyCheck, BILLS_REFUSAL, "tool.bills"],
  [approvedOnly, APPROVED_REFUSAL, "tool.approved"],
  [toolAdmitted, SHARED_REFUSAL, "tool.shared"],
  [outsideToolAllowed, OUTSIDE_REFUSAL, "tool.outside"],
  [privateAdmitted, PRIVATE_WRITE("this person"), "tool.private"],
  [taskAdmitted, TASK_LIMIT_REFUSAL, "cap.daily_task"],
] as const;

/**
 * Shared middleware for `/avalon/mcp` leads and `/mcp` delegated workers: marks delegated briefs
 * handed over from outside-read turns before the call runs, stamps spawned child task scopes, and
 * marks the calling turn before any result carrying a marked child's text is handed back. Fails
 * closed if a mark cannot be written so unmarked outside text never passes through a helper.
 */
const childResultMarkMiddleware = (sqlOf: Effect.Effect<SqlClient.SqlClient | undefined>) =>
  McpToolPolicy.toolCallAround((effect, { target, payload }) => {
    const rawPayloadArgs = Predicate.hasProperty(payload, "arguments")
      ? payload.arguments
      : undefined;
    const wrapped =
      target === TOOL_CALL &&
      Predicate.isObject(rawPayloadArgs) &&
      typeof (rawPayloadArgs as Record<string, unknown>).name === "string";
    const tool = wrapped
      ? ((rawPayloadArgs as Record<string, unknown>).name as string).trim()
      : target;
    const mutableArgs = wrapped
      ? (rawPayloadArgs as Record<string, unknown>).arguments
      : rawPayloadArgs;
    const carriesBrief = mayCarryDelegatedBrief(tool);
    const returnsChild = mayReturnChildText(tool);
    if (!carriesBrief && !returnsChild) return effect;
    const before = carriesBrief
      ? Effect.gen(function* () {
          const caller = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext));
          if (caller?.thread === undefined) return;
          const sql = yield* sqlOf;
          if (sql === undefined) return;
          yield* markDelegatedBrief(caller.thread.threadId, tool, mutableArgs).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon delegated-brief outside mark failed", { tool, cause }).pipe(
              Effect.andThen(
                Effect.fail(
                  new McpSchema.InternalError({
                    message: "Avalon Flow couldn't mark outside text on this task brief.",
                  }),
                ),
              ),
            ),
          ),
        )
      : Effect.void;
    const run = carriesBrief ? before.pipe(Effect.andThen(effect)) : effect;
    if (!returnsChild) return run;
    const args = t3CallArguments(tool, mutableArgs);
    return run.pipe(
      Effect.tap((result) =>
        Effect.gen(function* () {
          const caller = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext));
          if (caller?.thread === undefined) return;
          const sql = yield* sqlOf;
          if (sql === undefined) return;
          yield* markChildResult(caller.thread.threadId, tool, args, result).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Avalon child-result outside mark failed", { tool, cause }).pipe(
              Effect.andThen(
                Effect.fail(
                  new McpSchema.InternalError({
                    message: "Avalon Flow couldn't record outside text from this task.",
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  });

const leadChildResultMarks = childResultMarkMiddleware(
  Effect.map(Effect.serviceOption(AvalonServer), (avalon) =>
    Option.getOrUndefined(
      Option.map(
        Option.flatMap(avalon, (one) => one.services),
        (services) => Context.get(services, SqlClient.SqlClient),
      ),
    ),
  ),
);

/**
 * Avalon's policy for T3's own endpoint. Company work (`companyWork`) lists, finds and may call only
 * its lead's T3 tools, never on another machine, each through the checks a call from the turn
 * that asked for it passes, as its shell follows. Every other thread's list and calls are T3's.
 */
export const workerPolicy = (services: Context.Context<Services>, host: HelperModelHost) => {
  const sql = Context.get(services, SqlClient.SqlClient);
  // The HTTP scope is fresh per request. Only discovery reuses this answer.
  const rosters = new WeakMap<object, "ordinary" | "engineering" | "helper">();
  const lineage = (thread: McpThreadCaller | undefined) =>
    thread === undefined
      ? Effect.succeed({
          work: "none",
          turn: undefined,
          taskRoot: undefined,
          agent: undefined,
        } as const)
      : companyWorkWithTask(thread.threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const caller = Effect.map(Effect.serviceOption(McpInvocationContext), Option.getOrUndefined);
  const asking = Effect.flatMap(caller, (scope) => lineage(scope?.thread));
  const engineering = Effect.fn("AvalonToolGate.workerEngineeringSeat")(
    function* (turn: Parameters<Check>[0] | undefined) {
      if (turn === undefined) return false;
      const [lead] = yield* sql<{ domain: string }>`SELECT l.domain FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      WHERE l.org_id = ${turn.orgId} AND l.agent_id = ${turn.agentId}`;
      return lead !== undefined && isEngineeringDomain(lead.domain);
    },
    Effect.orElseSucceed(() => false),
  );
  const roster = Effect.gen(function* () {
    const scope = yield* caller;
    const cached = scope === undefined ? undefined : rosters.get(scope);
    if (cached !== undefined) return cached;
    const { work, turn } = yield* lineage(scope?.thread);
    const seat =
      work === "none" ? "ordinary" : (yield* engineering(turn)) ? "engineering" : "helper";
    if (scope !== undefined) rosters.set(scope, seat);
    return seat;
  });
  return {
    visible: (name: string) => {
      const reach = workerToolScope(name);
      if (name === TOOL_CALL || reach === "any") return Effect.succeed(true);
      return Effect.map(roster, (seat) => seat === "ordinary" || seat === reach);
    },
    offered: (
      settings: Parameters<typeof avalonHelperProviders>[0],
      providers: Parameters<typeof avalonHelperProviders>[1],
    ) =>
      Effect.map(asking, ({ work }) =>
        work === "none" ? providers : avalonHelperProviders(settings, providers),
      ),
    around: childResultMarkMiddleware(Effect.succeed(sql)),
    refusal: Effect.fn("AvalonToolGate.workerRefusal")(
      function* (name: string, input: unknown) {
        const { work, turn, taskRoot, agent } = yield* asking;
        if (work === "none") return undefined;
        const deny = Effect.fnUntraced(
          function* (
            rule: AvalonBlockRuleId,
            refusal: McpToolPolicy.ToolRefusal,
            attempted = name,
          ) {
            const personId =
              turn === undefined ? agent?.personId : yield* AvalonBlocks.turnAsker(turn);
            yield* AvalonBlocks.record({
              orgId: agent?.orgId ?? Context.get(services, AvalonIdentity).owner.orgId,
              agentId: agent?.agentId,
              ...turn,
              rule,
              detail: detailOf(rule, attempted, refusal, true),
              attempted: toolAttempt(attempted),
              place: "delegated",
              personId,
            });
            return typeof refusal === "string" ? refusal : refusal.message;
          },
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        let tool = name;
        let args = input;
        if (name === TOOL_CALL) {
          if (!Predicate.isReadonlyObject(input) || typeof input.name !== "string")
            return yield* deny("tool.worker", WORKER_REFUSAL);
          tool = input.name.trim();
          args = t3CallArguments(tool, input.arguments);
          if (
            tool === TOOL_CALL ||
            tool === TOOL_SEARCH ||
            (args !== undefined && !Predicate.isReadonlyObject(args))
          )
            return yield* deny("tool.worker", WORKER_REFUSAL);
          args ??= {};
        }
        const reach = workerToolScope(tool);
        const attempted = tool;
        if (work === "ended")
          return yield* deny("tool.outside_work", outsideWork("ended_thread"), attempted);
        // A helper reads only on Avalon's endpoint, as its lead's turn; nothing of T3's is its.
        if (
          work === "task" &&
          turn !== undefined &&
          (yield* isHelperTurn(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        )
          return yield* deny("tool.worker", HELPER_REFUSAL, attempted);
        if (reach === "none") return yield* deny("tool.worker", WORKER_REFUSAL, attempted);
        if (yield* namesOtherMachine(args))
          return yield* deny("tool.other_machine", REMOTE_REFUSAL, attempted);
        if (turn === undefined) return yield* deny("tool.no_turn", SHARED_REFUSAL, attempted);
        const triage = yield* triageRefusal(turn, tool).pipe(Effect.provideContext(services));
        if (triage !== undefined) return yield* deny("tool.triage", triage, attempted);
        for (const [check, refusal, rule] of avalonChecks)
          if (!(yield* check(turn, tool, args).pipe(Effect.provideContext(services))))
            return yield* deny(
              rule,
              rule === "tool.outside"
                ? yield* outsideRefusal(turn, tool).pipe(Effect.provideContext(services))
                : refusal,
              attempted,
            );
        if (
          taskRoot !== undefined &&
          !(yield* outsideToolAllowed(taskOutsideTurn(turn, taskRoot), tool, args).pipe(
            Effect.provideContext(services),
          ))
        )
          return yield* deny(
            "tool.outside",
            yield* outsideRefusal(taskOutsideTurn(turn, taskRoot), tool).pipe(
              Effect.provideContext(services),
            ),
            attempted,
          );
        if (reach === "engineering" && !(yield* engineering(turn)))
          return yield* deny("tool.worker", WORKER_REFUSAL, attempted);
        const outside = yield* outsideWorkRefusal(
          (yield* caller)?.thread?.threadId,
          tool,
          args,
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        if (outside !== undefined) return yield* deny("tool.outside_work", outside, attempted);
        const model = yield* helperModelRefused(tool, args, host);
        return model === undefined ? undefined : yield* deny("tool.helper_model", model, attempted);
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon worker tool gate failed; refusing", { cause }).pipe(
          Effect.as<string | undefined>(SHARED_REFUSAL),
        ),
      ),
    ),
  };
};

/**
 * How often agents call each Avalon tool, to decide what loads up front: counted in memory and
 * logged as one line an hour, and once more when the server stops; never stored.
 */
export const callCounts = Layer.unwrap(
  Effect.gen(function* () {
    const counts = new Map<string, number>();
    const flush = Effect.suspend(() => {
      if (counts.size === 0) return Effect.void;
      const calls = Object.fromEntries(counts);
      counts.clear();
      return Effect.logInfo("Avalon tool calls", { calls });
    });
    yield* Effect.addFinalizer(() => flush);
    yield* Effect.forkScoped(Effect.forever(Effect.delay(flush, "1 hour")));
    return McpToolPolicy.toolCallAround((effect, { target }) => {
      if (!isDiscoveryTool(target)) counts.set(target, (counts.get(target) ?? 0) + 1);
      return effect;
    });
  }),
);

/**
 * Every Avalon MCP call passes here first, whatever registered it: nothing to another machine, where
 * none of these checks follow; only the review in a stranger's pull request's turn
 * (`outsideReview`), only the bills tools in a bills turn (`billsOnly`), only the one approved make in an approved draft's (`approvedDraft`); nothing reaches the owner's context in a turn others read (`SharedTools`); no
 * run outside text could steer (`OutsideContent`); no task past the limit (or off `helperModels`).
 */
export const layer = ReadTools.layer.pipe(
  // Built last, so outermost: a read tool's gates read on the reader too.
  Layer.provideMerge(
    Layer.mergeAll(
      // First, so innermost: a confined turn's own refusal answers before this one.
      leadCallRefusal(Effect.succeed(outsideWorkGate), recordTool("tool.outside_work")),
      meantArguments,
      leadChildResultMarks,
      callCounts,
      turnEvents,
      McpToolPolicy.toolCallGate(
        (name, args) =>
          isDiscoveryTool(name)
            ? Effect.succeed(true)
            : Effect.map(namesOtherMachine(args), (other) => !other),
        REMOTE_REFUSAL,
        recordTool("tool.other_machine"),
      ),
      gate("tool.review", reviewOnly, REVIEW_REFUSAL),
      gate("tool.bills", billsOnlyCheck, BILLS_REFUSAL),
      leadCallRefusal(
        Effect.succeed(inRunningTurn("AvalonToolGate.approved", approvedRefusal, APPROVED_REFUSAL)),
        recordTool("tool.approved"),
      ),
      leadCallRefusal(
        Effect.succeed(
          inRunningTurn(
            "AvalonToolGate.shared",
            (turn, tool, args) =>
              confinedDecides(turn, tool, args).pipe(
                Effect.flatMap((confined) => toolRefusal(turn, tool, args, confined)),
              ),
            SHARED_REFUSAL,
          ),
        ),
        recordTool("tool.shared"),
      ),
      // Before the outside gate, whose refusal would offer the owner what was read.
      leadCallRefusal(
        Effect.succeed(
          inRunningTurn(
            "AvalonToolGate.repoRead",
            (turn, tool) => repoReadRefusal(turn, tool),
            undefined,
          ),
        ),
        recordTool("tool.private_repo"),
      ),
      leadCallRefusal(
        Effect.succeed((tool, args) =>
          outsideGate(tool, args).pipe(
            Effect.map((refusal) => (refusal === null ? outsideToolRefusal(tool) : refusal)),
          ),
        ),
        recordTool("tool.outside"),
      ),
      leadCallRefusal(Effect.succeed(privateGate), recordTool("tool.private")),
      gate("cap.daily_task", taskAdmitted, TASK_LIMIT_REFUSAL),
      gate("tool.worker", noTaskBesideHelpers, HELPERS_STARTED_REFUSAL, "delegate_task"),
      helperModels,
      leadCallRefusal(
        Effect.succeed(inRunningTurn("AvalonToolGate.triage", triageRefusal, TRIAGE_REFUSAL)),
        recordTool("tool.triage"),
      ),
    ),
  ),
);
