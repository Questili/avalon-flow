import { KinChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { registerLeadToolkit } from "../mcp/registerToolkit.ts";
import {
  HELPER_LIMIT,
  HELPER_MINUTES,
  KinHelpersInput,
  KinHelpersResult,
  start,
} from "./helperBatch.ts";
import { KinBudget } from "./KinBudget.ts";

// tools/list runs this before handler services are provided; the Kin MCP endpoint provides `KinIdentity`.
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

export const KinHelpersToolkit = Toolkit.make(
  Tool.make("kin_helpers", {
    failure: Schema.Union([KinChatError, OrchestratorMcpFailure]),
    failureMode: "return",
    dependencies: [
      McpInvocationContext,
      KinIdentity,
      KinBudget,
      KinChatService,
      SqlClient.SqlClient,
      ThreadManagementService,
    ],
    description: `Start research helpers for a long read someone here asked for: years of mail, many attachments, files or records, anything you would read one by one for more than a few minutes. Not for one mail or lookup. helpers: 1 to ${HELPER_LIMIT}, each a title and a brief (what to find, where, which dates). They read only what this turn may read, change nothing, and end with findings and sources. The call waits until all finish or minutes run out (default ${HELPER_MINUTES.usual}, at most ${HELPER_MINUTES.most}), and the person's new messages wait with it. Findings are quoted as outside text; notCovered lists unfinished helpers. Then write one doc with the report and reply once with its link. With no helpers: what the last stopped batch in this chat saved. forAsker true: in a chat others read, one helper reads with the asker's own access a mailbox only they hold, and what it finds is theirs to share here. Code or a shell command goes through kin_take_private.`,
    parameters: KinHelpersInput,
    success: KinHelpersResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

// The caller comes only from the MCP scope; no input names an org, agent or turn.
const handlers = McpToolAccess.toLayer(KinHelpersToolkit, {
  kin_helpers: McpToolAccess.actsAsCaller(
    Effect.fn("KinHelpersToolkit.helpers")(function* (input) {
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

export const registration = registerLeadToolkit(KinHelpersToolkit, handlers);
