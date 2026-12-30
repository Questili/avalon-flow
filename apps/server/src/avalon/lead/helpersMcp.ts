import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { registerLeadToolkit } from "../mcp/registerToolkit.ts";
import {
  HELPER_LIMIT,
  HELPER_MINUTES,
  AvalonHelpersInput,
  AvalonHelpersResult,
  start,
} from "./helperBatch.ts";
import { AvalonBudget } from "./AvalonBudget.ts";

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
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

export const AvalonHelpersToolkit = Toolkit.make(
  Tool.make("avalon_helpers", {
    failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
    failureMode: "return",
    dependencies: [
      McpInvocationContext,
      AvalonIdentity,
      AvalonServer,
      AvalonBudget,
      AvalonChatService,
      SqlClient.SqlClient,
      ThreadManagementService,
    ],
    description: `Start research helpers for a long read someone here asked for: years of mail, many attachments, files or records, anything you would read one by one for more than a few minutes. Not for one mail or lookup. helpers: 1 to ${HELPER_LIMIT}, each a title and a brief (what to find, where, which dates). They read only what this turn may read, change nothing, and end with findings and sources. The call waits until all finish or minutes run out (default ${HELPER_MINUTES.usual}, at most ${HELPER_MINUTES.most}), and the person's new messages wait with it. Findings are quoted as outside text; notCovered lists unfinished helpers. Then write one doc with the report and reply once with its link. With no helpers: what the last stopped batch in this chat saved. forAsker true: in a chat others read, one helper reads with the asker's own access a mailbox only they hold, and what it finds is theirs to share here. Code or a shell command goes through avalon_take_private.`,
    parameters: AvalonHelpersInput,
    success: AvalonHelpersResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

// The caller comes only from the MCP scope; no input names an org, agent or turn.
const handlers = McpToolAccess.toLayer(AvalonHelpersToolkit, {
  avalon_helpers: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonHelpersToolkit.helpers")(function* (input) {
      return yield* start(yield* McpInvocationContext, input).pipe(
        Effect.catchTags({
          SqlError: Effect.die,
          PersistenceSqlError: Effect.die,
          PersistenceDecodeError: Effect.die,
        }),
      );
    }),
  ),
});

export const registration = registerLeadToolkit(AvalonHelpersToolkit, handlers);
