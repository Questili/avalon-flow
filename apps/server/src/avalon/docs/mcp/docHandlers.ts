import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Docs from "../leadDocs.ts";
import { liftMarks } from "../../work/pageMarks.ts";
import { AvalonDocsToolkit } from "./docTools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({ reason: "unavailable", message: "Files is unavailable right now." });

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonDocsToolkit, {
  doc_create: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.create")(function* (input) {
      return yield* Docs.create(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_read: McpToolAccess.reads(
    Effect.fn("AvalonDocsToolkit.read")(function* (input) {
      return yield* Docs.read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_edit: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.edit")(function* (input) {
      return yield* Docs.edit(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_rewrite: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.rewrite")(function* (input) {
      return yield* Docs.rewrite(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_move: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.move")(function* (input) {
      return yield* Docs.move(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_link: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.link")(function* (input) {
      return yield* Docs.link(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  docs_search: McpToolAccess.reads(
    Effect.fn("AvalonDocsToolkit.search")(function* (input) {
      const result = yield* Docs.searchTool(yield* McpInvocationContext, input);
      const [hits, marks] = liftMarks(result.hits);
      return { ...result, hits, ...marks };
    }, Effect.mapError(failure)),
  ),
  doc_history: McpToolAccess.reads(
    Effect.fn("AvalonDocsToolkit.history")(function* (input) {
      return yield* Docs.history(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  doc_restore: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocsToolkit.restore")(function* (input) {
      return yield* Docs.restore(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});
