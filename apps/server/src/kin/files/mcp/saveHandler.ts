import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { withAlwaysLoaded } from "../../lead/deferredTools.ts";
import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import * as Save from "../agentSave.ts";
import { KinFilesSaveToolkit } from "./saveTool.ts";

const isKinChatError = Schema.is(KinChatError);
const failure = (error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Files aren't available right now.",
      });

const handlers = McpToolAccess.toLayer(KinFilesSaveToolkit, {
  files_save: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.save")(function* (input) {
      return yield* Save.save(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});

export const registration = registerLeadToolkit(withAlwaysLoaded(KinFilesSaveToolkit), handlers);
