import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { withAlwaysLoaded } from "../../lead/deferredTools.ts";
import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import * as Reads from "../agentReads.ts";
import { KinFilesReadToolkit } from "./readTools.ts";

const isKinChatError = Schema.is(KinChatError);
const failure = (error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Files aren't available right now.",
      });

const handlers = McpToolAccess.toLayer(KinFilesReadToolkit, {
  files_list: McpToolAccess.reads(
    Effect.fn("KinFilesMcp.list")(function* (input) {
      return yield* Reads.list(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_read: McpToolAccess.reads(
    Effect.fn("KinFilesMcp.read")(function* (input) {
      return yield* Reads.read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});

export const registration = registerLeadToolkit(withAlwaysLoaded(KinFilesReadToolkit), handlers);
