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
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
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
 * Index lines for tools whose description's first clause is over 48 characters or doesn't say what
 * the tool does, for example a T3 tool, whose upstream description stays untouched.
 */
export const LEAD_SUMMARY_OVERRIDES: Readonly<Record<string, string>> = {
  agent_update: "Ask to add an agent, or change its model or effort",
  away_set: "Mark the person you're talking with away or back",
  bill_cut: "Split a photo or PDF that shows several bills",
  bill_read: "Send back what the bills in this turn say",
  bill_recut: "Cut a bill photo again as the person says",
  bill_set: "Set fields a person stated on unkept bills",
  bills_add: "Read sent bill or receipt files into expenses",
  bills_list: "List a batch's bills not kept yet",
  budget_set: "Set a monthly spending limit, as the owner said",
  company_profile: "Read or set legal name, address, tax, bank, logo",
  company_sections: "Turn an app section on or off, or rename it",
  dates_query: "List what is due or dated between two days",
  deal_stages: "List the stages a deal can be in",
  delegate_task:
    "Run deep multi-source research, comparisons, synthesis or code in a child thread; its result wakes you",
  device_list: "List simulators and emulators you can open",
  doc_link: "Link a doc to entries (W-12) or docs (D-3)",
  doc_move: "Re-file a doc, change its kind or owner, or trash it",
  doc_rewrite: "Replace most or all of a doc's body",
  docs_search: "Search docs, tasks, clients, contacts, deals",
  files_list: "List or search Files, or the bin",
  files_make_folder: "Make a folder in Files",
  files_move: "Move a file or folder to another folder",
  files_rename: "Rename a file or folder",
  files_save: "Save a .txt, .md or PDF in Files or on a task",
  files_trash: "Put a file or folder in the bin for 30 days",
  handover: "Give a teammate an owner's right, or take it back",
  html_render: "Show a finished HTML page in the chat",
  avalon_cancel: "Delete a reminder, follow-up or schedule for good",
  avalon_chart: "Add a chart of three or more numbers to your reply",
  avalon_chat_post: "Post in another chat, or a task's chat",
  avalon_chat_read: "Read messages in a chat or a task's chat",
  avalon_connection_call: "Run a connected service's tool: mail, calendar",
  avalon_connection_key: "Ask for a service's new key on a private card",
  avalon_connection_note: "Save what a connected account is for",
  avalon_connection_offer: "Offer the owner a service to connect",
  avalon_document: "Make a PDF, spreadsheet, deck, image or CSV",
  avalon_github_comment: "Post the one reply on the new issue that woke you",
  avalon_github_diff: "Read more of the diff you are reviewing",
  avalon_github_link: "Link a GitHub issue or PR to a Space record",
  avalon_github_read: "Read or search a connected repo's code",
  avalon_github_review_ask: "Queue PR reviews someone asked for",
  avalon_github_watch: "List watched repos, or start or stop watching one",
  avalon_hand_off: "Pass a request to the agent who owns it",
  avalon_helpers: "Start research helpers for a long read",
  avalon_issue: "Number and issue a draft invoice, or void one",
  avalon_journal: "Note what you saw, did or skipped",
  avalon_place: "Find where in the app a person does something",
  avalon_react: "React to a message with an emoji",
  avalon_receipt: "Make a numbered receipt for money received",
  avalon_recipe_undo: "Undo the last change to a document recipe",
  avalon_recipes: "List the recipes documents are made from",
  avalon_relay: "Message one person, or pass their answer back",
  avalon_schedule_control: "Pause, resume, stop or run a schedule now",
  avalon_take_private: "Move a group request to that person's own chat",
  avalon_ui: "Add a calculator, filter table or form to a reply",
  avalon_widget_upsert: "Update your task's card",
  list_thread_pull_requests: "List a thread's PRs and their state",
  mail_rule: "Propose a rule that runs when mail arrives",
  memory_label: "Change who may know a memory item",
  memory_read: "Open one memory item by id or path",
  memory_search: "Search memory by words, kind or status",
  memory_write: "Save, update or retire a memory item",
  message_replace: "Correct a message of yours nobody answered",
  message_withdraw: "Take back a message of yours nobody answered",
  money_in_check: "Compare money received with the bank",
  money_propose: "Propose a payment, bill or repayment to record",
  numbers_watch: "Propose numbers to watch, with limits",
  orchestrator_capabilities: "List providers and models for delegate_task",
  payment_record: "Propose an invoice payment for the owner to record",
  pipeline_read: "Read deals, prospects and win rates",
  preview_dialog: "Answer a page's dialog",
  preview_snapshot: "See the page: elements, state, screenshot",
  preview_status: "Report open tabs and any dialog",
  preview_wait_for: "Wait for text, an element or a URL",
  project_note: "Set the note shown on all a project's tasks",
  pulse_handle: "Mark a pulse fact dealt with, or set it aside",
  pulse_nudge: "Nudge a teammate about one of their open tasks",
  pulse_read: "See what needs attention: late, overdue, stuck",
  read_pull_request_guide: "Read a PR's review guide",
  record_assign: "Give tasks to people or agents",
  record_comment: "Removed; use avalon_chat_post",
  record_update: "Change fields or state of entries",
  request_secret: "Ask for a password or key on a private card",
  space_check: "Test a drafted Space fully before asking to publish",
  space_do: "Add, edit or move records in a built Space",
  space_draft: "Build or change a Space to keep track of something",
  space_find: "Find records or read a figure in a built Space",
  space_guide: "How to write a Space, with a whole example",
  space_manage_ask: "Ask an owner to change a Space's roles, pause or archive it",
  space_map: "What the company keeps: Spaces, kinds, links, figures",
  space_publish_ask: "Ask an owner to publish a checked draft",
  space_trigger: "Set up, pause, remove or check Space triggers",
  space_catalogue: "List a Space's possible columns, sort, board, fields",
  space_read: "Read a Space's layout and counts",
  space_shape: "Edit built-in/team columns, sort, board, fields; pin your bottom bar",
  statement_read: "Read a bank or card statement someone sent",
  statement_rows: "See a read statement's rows and matches",
  t3_attachment_prepare_upload: "Get an upload URL for a file",
  t3_background_wait: "Keep the thread open for a background command",
  t3_environment_links: "List the user's other linked machines",
  t3_environment_read: "Read this server's settings and load",
  t3_project_clone: "Clone a repository",
  t3_thread_list: "List threads, newest first",
  t3_thread_send_attachments: "Send uploaded files to a thread",
  t3_worktree_handoff: "Move this thread into a new git worktree",
  t3_worktree_list: "List a workspace's branches and checkouts",
  touch_log: "Log a call, meeting or mail with a client",
  unlink_pull_requests: "Unlink a thread's PRs by state",
  watch_pull_request: "Watch a PR; you are woken when it changes",
  web_page: "Read a public web page by its https address",
  write_pull_request_guides: "Write review guides for PRs",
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
