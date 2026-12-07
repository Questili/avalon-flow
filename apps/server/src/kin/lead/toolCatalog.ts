import { Tool } from "effect/ai";

import { TOOL_CALL, TOOL_SEARCH } from "../../mcp/McpToolExposure.ts";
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
import { KinConnectionsToolkit } from "../connections/mcp.ts";
import { KinPlaceToolkit } from "../featureMap/placeTool.ts";
import { KinFilesReadToolkit } from "../files/mcp/readTools.ts";
import { KinFilesSaveToolkit } from "../files/mcp/saveTool.ts";
import { KinDocumentToolkit } from "../gendocs/mcp.ts";
import { KinChatToolkit } from "../mcp/KinChatToolkit.ts";
import { KinPictureToolkit } from "../pictures/mcp.ts";
import { KinPulseToolkit } from "../pulse/mcp.ts";
import { KinSalesToolkit } from "../sales/mcp.ts";
import { KinSocialToolkit } from "../social/mcp.ts";
import { KinBillToolkit } from "../work/mcp/billTools.ts";
import { KinDocsToolkit } from "../work/mcp/docTools.ts";
import { KinStatementToolkit } from "../work/mcp/statementTools.ts";
import { KinWorkToolkit } from "../work/mcp/tools.ts";
import { KinLeadToolkit } from "./mcp/tools.ts";
import type { LeadToolName } from "./SharedTools.ts";
import { LEAD_T3_TOOLS } from "./t3Tools.ts";

// The tools shared and private chat seats use most, loaded in full so common turns need no lookup.
export const KIN_CORE = [
  "kin_send",
  "kin_skip",
  "kin_ask",
  "record_get",
  "records_query",
  "record_create",
] as const;
export const isCore = (name: string) => (KIN_CORE as ReadonlyArray<string>).includes(name);

const SUMMARY_MAX_CHARS = 48;

/** First clause of a tool's own description, cut to a fixed length so the index has one source. */
export function summarizeToolDescription(description: string): string {
  const flat = description.replace(/\s+/gu, " ").trim();
  const first = flat.split(/(?<=[.!?])\s+|\s*[:;—]\s+/u)[0] ?? flat;
  const clean = first.replace(/[.!?]+$/u, "").trim();
  if (clean.length <= SUMMARY_MAX_CHARS) return clean;
  const cut = clean
    .slice(0, SUMMARY_MAX_CHARS)
    .replace(/\s+\S*$/u, "")
    .replace(/[,;:\s]+$/u, "");
  return `${cut.length > 0 ? cut : clean.slice(0, SUMMARY_MAX_CHARS - 1)}…`;
}

const KIN_TOOLKITS = [
  KinChatToolkit,
  KinLeadToolkit,
  KinWorkToolkit,
  KinPlaceToolkit,
  KinStatementToolkit,
  KinBillToolkit,
  KinDocsToolkit,
  KinFilesReadToolkit,
  KinFilesSaveToolkit,
  KinDocumentToolkit,
  KinPictureToolkit,
  KinConnectionsToolkit,
  KinPulseToolkit,
  KinSocialToolkit,
  KinSalesToolkit,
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

const derivedEntries: Array<readonly [string, string]> = [];
for (const toolkit of KIN_TOOLKITS) {
  for (const tool of Object.values(toolkit.tools) as ReadonlyArray<Tool.Any>) {
    if (!isCore(tool.name))
      derivedEntries.push([tool.name, summarizeToolDescription(Tool.getDescription(tool) ?? "")]);
  }
}
for (const toolkit of T3_LEAD_TOOLKITS) {
  for (const tool of Object.values(toolkit.tools) as ReadonlyArray<Tool.Any>) {
    if (leadT3Set.has(tool.name) && !isCore(tool.name))
      derivedEntries.push([tool.name, summarizeToolDescription(Tool.getDescription(tool) ?? "")]);
  }
}
derivedEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

export const leadToolNames: ReadonlyArray<string> = derivedEntries.map(([name]) => name);
export const leadToolSummaries: Readonly<Record<string, string>> = Object.fromEntries(
  derivedEntries,
) as Readonly<Record<Exclude<LeadToolName, (typeof KIN_CORE)[number]>, string>>;

export const isDiscoveryTool = (name: string) => name === TOOL_SEARCH || name === TOOL_CALL;
export const kinExposure = {
  // ACP clients freeze their list within a turn; a proxy works on them and on native clients
  // without changing the cache prefix when a tool is found.
  mode: "deferred-proxy",
  searchDescription:
    "Find an available tool’s schema by name or purpose. Run the found tool with tool_call.",
  directTools: new Set<string>([...KIN_CORE, TOOL_SEARCH, TOOL_CALL]),
} as const;

export const TOOL_DISCOVERY_NOTE =
  "For tools not loaded, call tool_search with the exact name or purpose, then tool_call with that name and arguments.";

export const withCatalog = (instructions: string, index: string) =>
  index.length === 0 ? instructions : `${instructions}\n\n# Tools by name\n${index}`;
