import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import * as Reads from "../agentReads.ts";
import { AvalonFilesReadToolkit } from "./readTools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Files aren't available right now.",
      });

const handlers = McpToolAccess.toLayer(AvalonFilesReadToolkit, {
  files_list: McpToolAccess.reads(
    Effect.fn("AvalonFilesMcp.list")(function* (input) {
      return yield* Reads.list(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_read: McpToolAccess.reads(
    Effect.fn("AvalonFilesMcp.read")(function* (input) {
      return yield* Reads.read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});

export const registration = registerLeadToolkit(AvalonFilesReadToolkit, handlers);
