import { Tool } from "effect/ai";

import { AttachmentToolkit } from "../../mcp/toolkits/attachment/tools.ts";
import { DeviceToolkit } from "../../mcp/toolkits/device/tools.ts";
import { EnvironmentToolkit } from "../../mcp/toolkits/environment/tools.ts";
import { HtmlToolkit } from "../../mcp/toolkits/html/tools.ts";
import { OrchestratorToolkit } from "../../mcp/toolkits/orchestrator/tools.ts";
import { PreviewToolkit } from "../../mcp/toolkits/preview/tools.ts";
import { PreviewControlsToolkit } from "../../mcp/toolkits/previewControls/tools.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import { PullRequestsToolkit } from "../../mcp/toolkits/pullRequests/tools.ts";
import { ThreadToolkit } from "../../mcp/toolkits/thread/tools.ts";
import { WorktreeToolkit } from "../../mcp/toolkits/worktree/tools.ts";
import { AvalonConnectionsToolkit } from "../connections/mcp.ts";
import { AvalonPlaceToolkit } from "../featureMap/placeTool.ts";
import { AvalonFilesReadToolkit } from "../files/mcp/readTools.ts";
import { AvalonFilesSaveToolkit } from "../files/mcp/saveTool.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { AvalonChatToolkit } from "../mcp/AvalonChatToolkit.ts";
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonSalesToolkit } from "../sales/mcp.ts";
import { AvalonBillToolkit } from "../work/mcp/billTools.ts";
import { AvalonDocsToolkit } from "../work/mcp/docTools.ts";
import { AvalonStatementToolkit } from "../work/mcp/statementTools.ts";
import { AvalonWorkToolkit } from "../work/mcp/tools.ts";
import { AvalonHelpersToolkit } from "./helpersMcp.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import type { LeadToolName } from "./SharedTools.ts";
import { LEAD_T3_TOOLS } from "./t3Tools.ts";
import { isCore, type AVALON_CORE, summarizeToolDescription } from "./toolCatalog.ts";

export const AVALON_TOOLKITS = [
  AvalonChatToolkit,
  AvalonLeadToolkit,
  AvalonWorkToolkit,
  AvalonPlaceToolkit,
  AvalonStatementToolkit,
  AvalonBillToolkit,
  AvalonDocsToolkit,
  AvalonFilesReadToolkit,
  AvalonFilesSaveToolkit,
  AvalonDocumentToolkit,
  AvalonConnectionsToolkit,
  AvalonPulseToolkit,
  AvalonSalesToolkit,
  AvalonHelpersToolkit,
] as const;

const T3_LEAD_TOOLKITS = [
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
] as const;

const leadT3Set: ReadonlySet<string> = new Set(LEAD_T3_TOOLS);

/**
 * Index lines a description's 48-character first clause can't carry: shared T3 tools, whose
 * upstream descriptions stay untouched, and space_shape, whose line must also name the bar.
 */
export const LEAD_SUMMARY_OVERRIDES: Readonly<Record<string, string>> = {
  delegate_task:
    "Run deep multi-source research, comparisons, synthesis or code in a child thread; its result wakes you",
  space_shape: "Edit built-in/team columns, sort, board, fields; pin your bottom bar",
};

/** Listed at the top of `# Tools by name` so leads spot them without scanning the full list. */
export const PINNED_LEAD_TOOLS = ["delegate_task"] as const;
const pinnedOrder = new Map<string, number>(PINNED_LEAD_TOOLS.map((name, index) => [name, index]));

const derivedEntries: Array<readonly [string, string]> = [];
for (const toolkit of AVALON_TOOLKITS) {
  for (const tool of Object.values(toolkit.tools) as ReadonlyArray<Tool.Any>) {
    if (!isCore(tool.name))
      derivedEntries.push([
        tool.name,
        LEAD_SUMMARY_OVERRIDES[tool.name] ??
          summarizeToolDescription(Tool.getDescription(tool) ?? ""),
      ]);
  }
}
for (const toolkit of T3_LEAD_TOOLKITS) {
  for (const tool of Object.values(toolkit.tools) as ReadonlyArray<Tool.Any>) {
    if (leadT3Set.has(tool.name) && !isCore(tool.name))
      derivedEntries.push([
        tool.name,
        LEAD_SUMMARY_OVERRIDES[tool.name] ??
          summarizeToolDescription(Tool.getDescription(tool) ?? ""),
      ]);
  }
}
derivedEntries.sort(([a], [b]) => {
  const pa = pinnedOrder.get(a);
  const pb = pinnedOrder.get(b);
  if (pa !== undefined || pb !== undefined)
    return (pa ?? Number.POSITIVE_INFINITY) - (pb ?? Number.POSITIVE_INFINITY);
  return a < b ? -1 : a > b ? 1 : 0;
});

export const leadToolNames: ReadonlyArray<string> = derivedEntries.map(([name]) => name);
export const leadToolSummaries: Readonly<Record<string, string>> = Object.fromEntries(
  derivedEntries,
) as Readonly<Record<Exclude<LeadToolName, (typeof AVALON_CORE)[number]>, string>>;
