import { AvalonChatError, AvalonFileId } from "@t3tools/contracts/avalonChat";
import { AvalonFileAudience, AvalonFileStep } from "@t3tools/contracts/avalonFiles";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as Organise from "../agentOrganise.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import { SaveInput, SaveResult } from "../agentSave.ts";
import { AvalonFiles } from "../AvalonFiles.ts";

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});

const shared = {
  dependencies: [
    McpInvocationContext,
    AvalonIdentity,
    AvalonChatService,
    AvalonFiles,
    ThreadManagementService,
    SqlClient.SqlClient,
  ],
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  success: Schema.Struct({ id: AvalonFileId, pending: Schema.optional(Schema.String) }),
};

export const AvalonFilesSaveToolkit = Toolkit.make(
  Tool.make("files_make_folder", {
    ...shared,
    description: "Create under parentId (or top). After outside reads, owner card.",
    parameters: Organise.FolderInput,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("files_rename", {
    ...shared,
    description: "Rename by ID. After outside reads, one owner card.",
    parameters: Organise.RenameInput,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("files_move", {
    ...shared,
    description: "Move into folder toId. Same owner card after outside reads. No wider access.",
    parameters: Organise.MoveInput,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("files_trash", {
    ...shared,
    description: "Bin for 30 days. Same owner card after outside reads.",
    parameters: Organise.ItemInput,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("files_restore", {
    ...shared,
    success: Schema.Union([
      Schema.Struct({
        id: AvalonFileId,
        folder: AvalonFileStep,
        elsewhere: Schema.Boolean,
        audience: AvalonFileAudience,
      }),
      shared.success,
    ]),
    description: "Restore a file or folder from the bin. Find its ID with files_list, view trash.",
    parameters: Organise.ItemInput,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("files_save", {
    dependencies: [
      McpInvocationContext,
      AvalonIdentity,
      AvalonFiles,
      AvalonDocRenderer,
      ThreadManagementService,
      SqlClient.SqlClient,
    ],
    failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
    failureMode: "return",
    description:
      "Save .txt, .md or plain PDF to a target: {parentId, name} in Files; {task, name} on a task (seen by all who see it); {record, field, name} on a Space's record (a file field from space_map); to revise, {id, revision} from files_read: yours gets a new version; a person's, even signed, stays unchanged beside a separate agent draft: say so. Contents in text, not a path. Never sends; mail with no card: refuse, say it's not sent.",
    parameters: SaveInput,
    success: SaveResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);
