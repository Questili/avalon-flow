import { KinChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinDocRenderer } from "../../gendocs/render.ts";
import { SaveInput, SaveResult } from "../agentSave.ts";
import { KinFiles } from "../KinFiles.ts";

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, KinIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});

export const KinFilesSaveToolkit = Toolkit.make(
  Tool.make("files_save", {
    dependencies: [
      McpInvocationContext,
      KinIdentity,
      KinFiles,
      KinDocRenderer,
      ThreadManagementService,
      SqlClient.SqlClient,
    ],
    failure: Schema.Union([KinChatError, OrchestratorMcpFailure]),
    failureMode: "return",
    description:
      "Save .txt, .md or plain PDF in client or project Files (parentId and name), or directly on a task (task key and name, visible to everyone who sees the task). To revise, use the ID and revision from files_read. Only files an agent made for this person get a new version by ID. Other revisions and name clashes save a separate draft. Report its name and that the original stayed unchanged. Pass text, not a path. This never sends or issues.",
    parameters: SaveInput,
    success: SaveResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);
