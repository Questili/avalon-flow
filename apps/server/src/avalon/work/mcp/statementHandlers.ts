import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import * as Statements from "../leadStatements.ts";
import { AvalonStatementToolkit } from "./statementTools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Statements are unavailable right now.",
      });

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonStatementToolkit, {
  statement_read: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonStatementToolkit.read")(function* (input) {
      return yield* Statements.read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  statement_rows: McpToolAccess.reads(
    Effect.fn("AvalonStatementToolkit.rows")(function* (input) {
      return yield* Statements.rows(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});
