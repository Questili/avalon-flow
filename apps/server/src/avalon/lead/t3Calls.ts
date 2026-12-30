import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Tool from "effect/ai/Tool";

import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import { PullRequestsToolkit } from "../../mcp/toolkits/pullRequests/tools.ts";
import { WorktreeToolkit } from "../../mcp/toolkits/worktree/tools.ts";
import { PreviewToolkit } from "../../mcp/toolkits/preview/tools.ts";
import { PreviewControlsToolkit } from "../../mcp/toolkits/previewControls/tools.ts";
import { DeviceToolkit } from "../../mcp/toolkits/device/tools.ts";
import { HtmlToolkit } from "../../mcp/toolkits/html/tools.ts";
import { AttachmentToolkit } from "../../mcp/toolkits/attachment/tools.ts";
import { EnvironmentToolkit } from "../../mcp/toolkits/environment/tools.ts";
import { ThreadToolkit } from "../../mcp/toolkits/thread/tools.ts";
import { IssuesToolkit } from "../../mcp/toolkits/issues/tools.ts";
import { MessageToolkit } from "../../mcp/toolkits/message/tools.ts";
import { ThemeToolkit } from "../../mcp/toolkits/theme/tools.ts";
import { FeedbackToolkit } from "../../mcp/toolkits/feedback/tools.ts";
import { ToolSearchToolkit } from "../../mcp/toolkits/toolSearch/tools.ts";
import { WorkflowToolkit } from "../../mcp/toolkits/workflow/tools.ts";
import { HomeWidgetToolkit } from "../../mcp/toolkits/homeWidgets/tools.ts";

const T3_TOOLKITS = [
  OrchestratorToolkit,
  ProjectToolkit,
  PullRequestsToolkit,
  WorktreeToolkit,
  PreviewToolkit,
  PreviewControlsToolkit,
  DeviceToolkit,
  HtmlToolkit,
  AttachmentToolkit,
  EnvironmentToolkit,
  ThreadToolkit,
  IssuesToolkit,
  MessageToolkit,
  ThemeToolkit,
  FeedbackToolkit,
  WorkflowToolkit,
  ToolSearchToolkit,
  HomeWidgetToolkit,
];
const t3Tools: ReadonlyMap<string, Tool.Any> = new Map(
  T3_TOOLKITS.flatMap((toolkit) => Object.entries(toolkit.tools as Record<string, Tool.Any>)),
);

/** T3 tools Avalon classifies, including those it hides. Tests check upstream's registrations. */
export const isT3Tool = (name: string) => t3Tools.has(name);

const decoders = new Map<string, (args: unknown) => Option.Option<unknown>>();
// Every gate on a call gets the same arguments object, so it is decoded once per call.
const decodedCalls = new WeakMap<object, unknown>();

/**
 * A T3 call's arguments as its handler gets them: decoded with the JSON codec T3's endpoint
 * decodes with (`decodeAsAdvertised`), so JSON text, nulls and trimming are already resolved.
 * Avalon's gates judge this. Anything else, or a call T3 would reject, stays as given.
 */
export const t3CallArguments = (name: string, args: unknown): unknown => {
  const tool = t3Tools.get(name);
  if (tool === undefined) return args;
  const known = typeof args === "object" && args !== null ? decodedCalls.get(args) : undefined;
  if (known !== undefined) return known;
  let decode = decoders.get(name);
  if (decode === undefined) {
    decode = Schema.decodeUnknownOption(
      Schema.toCodecJson(tool.parametersSchema as Schema.Codec<unknown, unknown>),
    );
    decoders.set(name, decode);
  }
  const decoded = Option.getOrElse(decode(args), () => args);
  if (typeof args === "object" && args !== null) decodedCalls.set(args, decoded);
  return decoded;
};
