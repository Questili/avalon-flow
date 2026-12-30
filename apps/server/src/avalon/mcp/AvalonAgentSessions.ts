import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";

import type * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";

export class AvalonAgentSessions extends Context.Service<
  AvalonAgentSessions,
  {
    readonly resolveAgent: McpSessionRegistry.McpSessionRegistryShape["resolve"];
    readonly recordToolList: (threadId: ThreadId, sessionId: string, sha: string) => void;
    readonly lastToolList: (threadId: ThreadId) => string | null;
    /** The research helper's own thread a provider session belongs to, if it is one. */
    readonly helperOf?: (providerSessionId: string) => ThreadId | undefined;
  }
>()("t3/avalon/mcp/AvalonAgentSessions") {}
