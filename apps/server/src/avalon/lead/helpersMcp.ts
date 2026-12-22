import { AvalonChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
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
      AvalonBudget,
      AvalonChatService,
      SqlClient.SqlClient,
      ThreadManagementService,
    ],
    description: `Start research helpers for a long read someone here asked for: years of mail, many attachments, files or records, anything you would read one by one for more than a few minutes. Not for one mail or one lookup. helpers: 1 to ${HELPER_LIMIT}, each a title and a brief (what to find, where, which dates). They read only what this turn may read, send and change nothing, and end with findings and sources. This call waits until all finish or minutes run out (default ${HELPER_MINUTES.usual}, at most ${HELPER_MINUTES.most}), or today's helper spend limit is reached; the person sees one busy line with Stop, and their new messages wait until it returns. It returns every helper's findings, quoted as outside text (cutShort when cut); unfinished helpers stop and are listed in notCovered. Then write one doc with the report and reply once with its link. With no helpers: what the last stopped batch in this chat saved, for when the chat says helpers stopped before the report. forAsker: in a chat others read, when the one person asking needs a company mailbox only they hold, start one helper with forAsker true: it reads with that person's own access, and what it finds is theirs to share in this chat. Code or a shell command an owner asks for there goes through avalon_take_private, not a helper.`,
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
