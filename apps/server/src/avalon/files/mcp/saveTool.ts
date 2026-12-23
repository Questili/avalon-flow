import {
  AvalonChatError,
  AvalonFileAudience,
  AvalonFileId,
  AvalonFileStep,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Organise from "../agentOrganise.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonRecords } from "../../work/AvalonRecords.ts";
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
    AvalonRecords,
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
    description: "Create under parentId. After outside reads, add to the owner card.",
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
      "Save .txt, .md or plain PDF in client or project Files with target {parentId, name}, or directly on a task with target {task, name} (visible to everyone who sees the task), or on a Space's record with target {record, field, name} (a file field from space_map). To revise, pass target {id, revision} from files_read: it saves a new version of that file, and the earlier one stays in its history. A name already used there by a file saves over it the same way. Pass the file contents in text, not a path. This never sends or issues.",
    parameters: SaveInput,
    success: SaveResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);
