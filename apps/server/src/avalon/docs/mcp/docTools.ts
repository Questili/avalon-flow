import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import { turnEventToolkit } from "../../lead/eventIds.ts";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import * as Docs from "../leadDocs.ts";
import { PageMarks } from "../../work/pageMarks.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonLevelGate,
    SqlClient.SqlClient,
  ],
};
export const SearchResult = Docs.SearchResult.mapFields((fields) => ({
  ...fields,
  hits: Schema.Array(fields.hits.value.mapFields(Struct.omit(["sensitive"]))),
  sensitiveRows: PageMarks.sensitiveRows,
}));

/** Docs: what agents write for a reader and keep current. People read them; only agents write. */
export const AvalonDocsToolkit = turnEventToolkit(
  Tool.make("doc_create", {
    ...shared,
    description: `Write a new doc (plan, brief, runbook, notes, research) in markdown with ## headings. File it: kind, and a client and project, or company true; if you can't tell whose it is, ask in your reply and use doc_move later. A post, mail or proposal to draft is one doc each, with draft. whatWeSell true starts the company's one What we sell doc (a ## per offering; under it ### what it does, who it's for, price, what it doesn't do), or gives the existing one's key. It can show an image from this chat or a doc, ![what it shows](${STORED_ID.file}<id>), an \`\`\`avalon_chart block of avalon_chart's JSON, and an \`\`\`avalon_visual <title> block of sealed HTML. Asked for a doc, reply in one short sentence: its card opens it. sensitive true: keep it out of task briefs, pull requests and chats others read.`,
    parameters: Docs.CreateInput,
    success: Docs.WriteResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_read", {
    ...shared,
    description:
      "Read a doc by key (D-4). A short doc comes back whole; a long one as an outline: each section's id, size and hash; then read sections by id. Read before you edit: an edit names the hash it read. sensitive true: keep it out of task briefs, pull requests and chats others read.",
    parameters: Docs.ReadInput,
    success: Docs.ReadResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_edit", {
    ...shared,
    description:
      'Change part of a doc; summary is one line the reader sees. Operations run in order, all or none: replace_section (id and the hash you read; text with no heading keeps the heading, empty removes it), insert_after a section, append, replace_phrase (exact text found once), retitle. Edit only what changes: "move the deadline to the 14th" is one replace_phrase or one section. If a section changed since you read it, you get its text now: redo the edit on it. Images, ```avalon_chart and ```avalon_visual blocks work as in doc_create.',
    parameters: Docs.EditInput,
    success: Docs.WriteResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_rewrite", {
    ...shared,
    description:
      "Replace a doc's whole body, only when most of it changes, with baseVersion the version you read. Refused when under a third of the lines change: use doc_edit on the sections it names.",
    parameters: Docs.RewriteInput,
    success: Docs.WriteResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_move", {
    ...shared,
    description:
      "File a doc under another client or project (null clears) or as the company's own (company true), change its kind or owner, mark it sensitive, or delete it with archived true (it can be restored from Files › Trash; false brings it back). Rename with doc_edit retitle.",
    parameters: Docs.MoveInput,
    success: Docs.MoveResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_link", {
    ...shared,
    description:
      "Link a doc to records (tasks:12) or other docs (D-3), both ways: a plan to the tasks it became, notes to the client's work.",
    parameters: Docs.LinkInput,
    success: Docs.LinkResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("docs_search", {
    ...shared,
    description:
      "Search docs by words or key, best match first; a hit names its section. files: uploads that say the words; files_read reads one. Find a doc before writing a new one. Records are in space_find. sensitiveRows marks confidential hits: keep them out of task briefs, pull requests and chats others read.",
    parameters: Docs.SearchInput,
    success: SearchResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_history", {
    ...shared,
    description:
      "List a doc's versions, newest first: when, by whom, the summary and the sections each touched.",
    parameters: Docs.HistoryInput,
    success: Docs.HistoryResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("doc_restore", {
    ...shared,
    description:
      "Undo a doc's changes: brings back version as a new latest version, so nothing is lost. latest is the newest version from doc_history; if it moved, nothing changes.",
    parameters: Docs.RestoreInput,
    success: Docs.WriteResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);
