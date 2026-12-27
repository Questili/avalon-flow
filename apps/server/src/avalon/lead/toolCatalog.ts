import { TOOL_CALL, TOOL_SEARCH } from "../../mcp/McpToolExposure.ts";
import { plainSearchTerms } from "./toolSearchTerms.ts";

// The tools shared and private chat seats use most, loaded in full so common turns need no lookup.
export const AVALON_CORE = [
  "avalon_send",
  "avalon_skip",
  "avalon_ask",
  "space_find",
  "space_do",
  "space_map",
  "doc_create",
] as const;
export const isCore = (name: string) => (AVALON_CORE as ReadonlyArray<string>).includes(name);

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

export const isDiscoveryTool = (name: string) => name === TOOL_SEARCH || name === TOOL_CALL;
export const avalonExposure = {
  // ACP clients freeze their list within a turn; a proxy works on them and on native clients
  // without changing the cache prefix when a tool is found.
  mode: "deferred-proxy",
  searchDescription:
    "Find an available tool’s schema by name or purpose. Run the found tool with tool_call.",
  callHint: (name: string) =>
    `Call via tool_call {"name":${JSON.stringify(name)},"arguments":{}} (arguments as a JSON object, not a string).`,
  directTools: new Set<string>([...AVALON_CORE, TOOL_SEARCH, TOOL_CALL]),
  searchTerms: plainSearchTerms,
} as const;

export const TOOL_DISCOVERY_NOTE =
  "For tools not loaded, tool_search the exact name or purpose; once you have its result, tool_call that name with full arguments.";

export const withCatalog = (instructions: string, index: string) =>
  index.length === 0
    ? instructions
    : `${instructions}\nRun via tool_call:\n\n# Tools by name\n${index}`;
