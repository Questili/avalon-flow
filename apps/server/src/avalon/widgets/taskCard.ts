import {
  AvalonOrgId,
  AVALON_TASK_PROGRESS_MAX,
  avalonTaskCardActive,
  AvalonTaskCardState,
  type AvalonTaskFailure,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import { cutLine } from "../text.ts";
import { modelNotOffered } from "../lead/leadModels.ts";

export const taskCardEquivalent = Schema.toEquivalence(AvalonTaskCardState);
export const decodeTaskCard = Schema.decodeUnknownSync(AvalonTaskCardState);
export const decodeTaskCardEffect = Schema.decodeUnknownEffect(AvalonTaskCardState);

export const statusFor = (shell: OrchestrationV2ThreadShell): AvalonTaskCardState["status"] => {
  if (shell.archivedAt !== null || shell.deletedAt !== null) return "cancelled";
  if (shell.pendingRuntimeRequest !== null && shell.pendingRuntimeRequest.blocking !== false)
    return "needs_decision";
  if (shell.blockedOnThreadWait === true) return "blocked";
  if (shell.activityRunStatus != null)
    return shell.activityRunStatus === "waiting" ? "waiting" : "working";
  switch (shell.status) {
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
    case "rolled_back":
      return "cancelled";
    case "completed":
      return backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? []) ? "waiting" : "done";
    case "waiting":
    case "idle":
      return "waiting";
    default:
      return "working";
  }
};

// Match the thread's own PR chip: visible links, else the PR detected from its branch.
const pullRequestsFor = (shell: OrchestrationV2ThreadShell) => {
  const links = visibleThreadPullRequests(shell.pullRequests ?? []);
  const shown =
    links.length > 0 || shell.branchPullRequest == null ? links : [shell.branchPullRequest];
  return shown.map(({ url, number }) => ({ url, number }));
};

/** What stopped a failed task, from its provider's failure: null when it is none of these. */
const failureOf = (
  shell: OrchestrationV2ThreadShell,
  model: string | null,
): AvalonTaskFailure | null => {
  const code = shell.lastErrorCode ?? null;
  if (shell.lastErrorClass === "usage_limit") return "usage_limit";
  if (
    shell.lastErrorClass === "permission_error" ||
    code === "authentication_failed" ||
    code === "api_error_401"
  )
    return "signed_out";
  if (shell.lastErrorClass === "transport_error") return "unreachable";
  if (model !== null && modelNotOffered({ code, message: shell.lastError }, model))
    return "model_not_offered";
  return null;
};

export const taskCardState = (
  state: AvalonTaskCardState,
  shell: OrchestrationV2ThreadShell,
  updatedAt: string,
): AvalonTaskCardState => {
  const status = statusFor(shell);
  const latest = shell.latestVisibleMessage;
  const progress =
    avalonTaskCardActive(status) && latest?.role === "assistant"
      ? cutLine(latest.text.replaceAll("\0", ""), AVALON_TASK_PROGRESS_MAX)
      : "";
  return {
    ...Struct.omit(state, ["failure", "progress"]),
    ...(progress ? { progress } : {}),
    status,
    pullRequests: pullRequestsFor(shell),
    lastError:
      shell.archivedAt !== null || shell.deletedAt !== null
        ? "Thread no longer available"
        : (shell.lastError ?? null),
    ...(status === "failed" ? { failure: failureOf(shell, state.model) } : {}),
    updatedAt,
  };
};

export class TaskCardIndex extends Context.Service<
  TaskCardIndex,
  {
    readonly has: (threadId: ThreadId) => boolean;
    readonly threadIds: () => ReadonlyArray<ThreadId>;
    readonly cards: (threadId: ThreadId) => ReadonlyArray<AvalonWidget>;
    readonly untrack: (threadId: ThreadId, widgetId: string) => Effect.Effect<void>;
    readonly changes: PubSub.PubSub<void>;
    readonly track: (widget: AvalonWidget) => Effect.Effect<void>;
  }
>()("t3/avalon/widgets/taskCard/TaskCardIndex") {}

export const layer = Layer.effect(
  TaskCardIndex,
  Effect.gen(function* () {
    const threads = new Map<ThreadId, Map<string, AvalonWidget>>();
    const changes = yield* PubSub.sliding<void>(1);
    yield* Effect.addFinalizer(() => PubSub.shutdown(changes));
    return TaskCardIndex.of({
      has: (threadId) => threads.has(threadId),
      threadIds: () => [...threads.keys()],
      cards: (threadId) => [...(threads.get(threadId)?.values() ?? [])],
      untrack: Effect.fn("TaskCardIndex.untrack")(function* (threadId, widgetId) {
        const cards = threads.get(threadId);
        cards?.delete(widgetId);
        if (cards?.size === 0) threads.delete(threadId);
        yield* PubSub.publish(changes, undefined);
      }),
      changes,
      track: Effect.fn("TaskCardIndex.track")(function* (widget) {
        if (widget.type !== "task" || widget.orgId !== AvalonOrgId.make(STORED_ID.defaultOrg))
          return;
        const state = yield* decodeTaskCardEffect(widget.state).pipe(Effect.option);
        if (Option.isNone(state)) {
          yield* Effect.logWarning(
            "Skipping invalid Avalon task card state; render a placeholder.",
          );
          return;
        }
        const task = state.value;
        if (task.threadId === null || task.remoteEnvironmentId !== null) return;
        let cards = threads.get(task.threadId);
        if (widget.closedAt !== null) {
          cards?.delete(widget.widgetId);
          if (cards?.size === 0) threads.delete(task.threadId);
        } else {
          if (cards === undefined) {
            cards = new Map();
            threads.set(task.threadId, cards);
          }
          cards.set(widget.widgetId, widget);
        }
        yield* PubSub.publish(changes, undefined);
      }),
    });
  }),
);
