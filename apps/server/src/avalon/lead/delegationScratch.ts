import { ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { ServerConfig } from "../../config.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import { isAvalonWorkspace } from "./avalonWorkspace.ts";

/** The line the server ends every brief an Avalon agent delegates with. */
export const WORKER_LAST_WORD =
  "Don't end your turn while a command you started is still running, and make your last message the result, not a status.";

/**
 * An Avalon agent's checkout is its memory, never a task's workspace: a task it delegates without a
 * project works in Scratch. Optional services so test runtimes without them still build.
 */
export const makeDelegationScratch = Effect.fn("AvalonDelegationScratch.make")(function* <
  E extends { readonly message: string },
>(
  readProject: (
    projectId: ProjectId,
    options: { readonly includeDeleted: true },
  ) => Effect.Effect<Option.Option<{ readonly workspaceRoot: string }>, E>,
) {
  const managedFolders = yield* Effect.serviceOption(ManagedProjectFolders.ManagedProjectFolders);
  const serverConfig = yield* Effect.serviceOption(ServerConfig);

  /**
   * Whether the parent works in an Avalon agent's checkout. A deleted project's checkout is still its
   * agent's memory; a project the store never had has none to protect, as for T3's own tasks; a
   * read that fails stops the task.
   */
  const inAvalonWorkspace = Effect.fn("AvalonDelegationScratch.inAvalonWorkspace")(function* (
    parent: OrchestrationV2ThreadProjection["thread"],
  ) {
    if (Option.isNone(serverConfig)) return false;
    const parentRoot =
      parent.worktreePath ??
      Option.getOrUndefined(
        yield* readProject(parent.projectId, { includeDeleted: true }).pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: `Unable to read project ${parent.projectId}: ${error.message}`,
              }),
          ),
        ),
      )?.workspaceRoot;
    return parentRoot !== undefined && isAvalonWorkspace(serverConfig.value.stateDir, parentRoot);
  });

  /** Scratch's project for an Avalon agent's parent checkout; `undefined` for any other. */
  const project = Effect.fn("AvalonDelegationScratch.project")(function* (
    parent: OrchestrationV2ThreadProjection["thread"],
  ) {
    if (!(yield* inAvalonWorkspace(parent))) return undefined;
    const scratch = Option.isNone(managedFolders)
      ? Option.none()
      : yield* managedFolders.value.ensureScratchProject.pipe(Effect.option);
    if (Option.isNone(scratch))
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message:
          "This agent's workspace holds its memory, and Scratch is unavailable here. Clone the repository with t3_project_clone, then pass its project as target.projectId.",
      });
    return scratch.value.projectId;
  });

  /** The task's own Scratch folder, named after it. */
  const workspace = Effect.fn("AvalonDelegationScratch.workspace")(function* (input: {
    readonly projectId: ProjectId;
    readonly commandId: string;
    readonly text: string;
  }) {
    if (Option.isNone(managedFolders)) return undefined;
    const folder = yield* managedFolders.value
      .folderForThread({
        projectId: input.projectId,
        threadId: ThreadId.make(input.commandId),
        text: input.text,
      })
      .pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: `Unable to make a Scratch folder: ${error.message}`,
            }),
        ),
      );
    return Option.match(folder, {
      onNone: () => undefined,
      onSome: (worktreePath): OrchestrationV2ThreadLaunchWorkspaceStrategy => ({
        type: "existing_worktree",
        worktreePath,
      }),
    });
  });

  /** The task as an Avalon agent's worker reads it: its own brief, then `WORKER_LAST_WORD`. */
  const brief = Effect.fn("AvalonDelegationScratch.brief")(function* (
    parent: OrchestrationV2ThreadProjection["thread"],
    task: string,
  ) {
    return (yield* inAvalonWorkspace(parent)) ? `${task}\n\n${WORKER_LAST_WORD}` : task;
  });

  return { project, workspace, brief };
});
