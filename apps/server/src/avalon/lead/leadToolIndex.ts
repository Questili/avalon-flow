import * as Tool from "effect/ai/Tool";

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
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonHelpersToolkit } from "./helpersMcp.ts";
import { AvalonCompanyToolkit } from "./mcp/companyTools.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import { AvalonWebPageToolkit } from "./mcp/webPageTool.ts";
import type { LeadToolName } from "./SharedTools.ts";
import { alwaysOutsideWork, LEAD_T3_TOOLS } from "./t3Tools.ts";
import { isCore, type AVALON_CORE, summarizeToolDescription } from "./toolCatalog.ts";

export const AVALON_TOOLKITS = [
  AvalonChatToolkit,
  AvalonLeadToolkit,
  AvalonCompanyToolkit,
  AvalonPlaceToolkit,
  AvalonBillToolkit,
  AvalonDocsToolkit,
  AvalonFilesReadToolkit,
  AvalonFilesSaveToolkit,
  AvalonDocumentToolkit,
  AvalonConnectionsToolkit,
  AvalonPulseToolkit,
  AvalonWebPageToolkit,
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

const leadT3Set: ReadonlySet<string> = new Set(
  LEAD_T3_TOOLS.filter((name) => alwaysOutsideWork(name) === undefined),
);

/**
 * Index lines for tools whose description's first clause is over 48 characters or doesn't say what
 * the tool does, for example a T3 tool, whose upstream description stays untouched.
 */
export const LEAD_SUMMARY_OVERRIDES: Readonly<Record<string, string>> = {
  agent_update: "Add an agent, or change its model or effort",
  away_set: "Set this person's days away",
  bill_cut: "Split a photo or PDF of several bills",
  bill_read: "Send back what this turn's bills say",
  bill_recut: "Cut a bill photo again as the person says",
  bill_set: "Set fields a person stated on unkept bills",
  bills_add: "Read sent bill or receipt files into expenses",
  bills_list: "A batch's bills not kept yet",
  company_profile:
    "Legal name, address, tax, bank, logo, days we're closed, any day's exchange rates",
  delegate_task: "Deep research, comparisons or code in a child thread; its result wakes you",
  device_list: "List simulators and emulators",
  doc_link: "Link a doc to a record or doc",
  doc_move: "Re-file, re-own or trash (archived: true) a doc",
  doc_rewrite: "Replace most or all of a doc",
  docs_search: "Search docs by words or key",
  files_list: "List or search Files, or the bin",
  files_make_folder: "Make a folder",
  files_move: "Move a file or folder",
  files_read: "Read a file by id, path or name",
  files_rename: "Rename a file or folder",
  files_save: "Save .txt, .md or PDF in Files or on a record",
  files_trash: "Bin a file or folder for 30 days",
  handover: "Give a teammate an owner's right, or take it back",
  html_render: "Show a finished HTML page in the chat",
  avalon_cancel: "Delete a reminder or schedule for good",
  avalon_chart: "Chart three or more numbers in your reply",
  avalon_chat_post: "Post in another chat or a task's chat",
  avalon_chat_read: "Read a chat or a task's chat",
  avalon_chat_search: "Search chat messages by words",
  avalon_connection_call: "Run a connected service's tool: mail, calendar",
  avalon_connection_key: "Ask for a service's new key on a private card",
  avalon_connection_note: "Save what a connected account is for",
  avalon_connection_offer: "Offer the owner a service to connect",
  avalon_document: "Make a record's PDF or look, a report, deck",
  avalon_github_comment: "Reply once on the issue that woke you",
  avalon_github_diff: "Read more of the diff you are reviewing",
  avalon_github_link: "Link a GitHub issue or PR to a record",
  avalon_github_read: "Read or search a GitHub repo's code or README",
  avalon_github_review_ask: "Queue PR reviews someone asked for",
  avalon_github_watch: "List, start or stop watching repos",
  avalon_hand_off: "Pass a request to the agent who owns it",
  avalon_helpers: "Start research helpers for a long read",
  avalon_journal: "Note what you saw, did or skipped",
  avalon_place: "Find where a setting or screen is, before you say",
  avalon_react: "React to a message with an emoji",
  avalon_recipe_undo: "Undo a document recipe's last change",
  avalon_recipes: "List document recipes",
  avalon_relay: "Message one person, or pass their answer back",
  avalon_schedule: "Set recurring work",
  avalon_schedule_control: "Pause, resume, stop or run a schedule now",
  avalon_take_private: "Answer a group request in the person's own chat",
  avalon_visual: "Make a page, interactive brief or visual",
  avalon_widget_upsert: "Update your task's card",
  list_thread_pull_requests: "List a thread's PRs and their state",
  mail_rule: "Propose a rule that runs when mail arrives",
  memory_label: "Change who may know a memory item",
  memory_read: "Open a memory item by its id",
  memory_search: "Search memory",
  memory_write: "Save, update or retire a memory item",
  message_replace: "Correct a message of yours nobody answered",
  message_withdraw: "Take back a message of yours nobody answered",
  orchestrator_capabilities: "List models for delegate_task",
  people_update: "Save a profile change, or how to answer someone",
  preview_dialog: "Answer a page's dialog",
  preview_snapshot: "See the page: elements, state, screenshot",
  preview_status: "Report open tabs and any dialog",
  preview_wait_for: "Wait for text, an element or a URL",
  pulse_handle: "Mark a pulse fact handled, or set it aside",
  pulse_nudge: "Nudge a teammate about an open task",
  pulse_read: "What needs attention: late, overdue, stuck",
  read_pull_request_guide: "Read a PR's review guide",
  request_secret:
    "Ask for a password or key on a private card; in a group, have them message you first",
  space_check: "Test a drafted Space",
  space_draft: "Build or change a Space to keep track of something",
  space_guide: "How to write a Space",
  space_import: "Bring in a list or file, or take one back",
  space_manage_ask:
    "Have mail become records, a teammate's own receipts too, on their tap; share or pause a Space",
  space_publish_ask: "Ask an owner to publish a checked draft",
  space_trigger: "Set up, pause, remove or check Space triggers",
  t3_attachment_prepare_upload: "Get an upload URL for a file",
  t3_background_wait: "Keep the thread open for a background command",
  t3_environment_links: "List the user's other machines",
  t3_environment_read: "Read this server's settings and load",
  t3_project_clone: "Clone a repository",
  t3_thread_send_attachments: "Send uploaded files to a thread",
  t3_worktree_list: "List a workspace's branches and checkouts",
  unlink_pull_requests: "Unlink a thread's PRs by state",
  watch_pull_request: "Watch a PR; you are woken when it changes",
  web_page: "Read a public web page",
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
