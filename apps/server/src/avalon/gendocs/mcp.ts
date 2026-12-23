import { AvalonChatError, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, Tool } from "effect/ai";
import { turnEventToolkit } from "../lead/eventIds.ts";

import { ServerConfig } from "../../config.ts";
import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import * as Lead from "../lead/LeadMemory.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { fileDocument, writeRecipe } from "./agentFiles.ts";
import * as Documents from "./leadDocuments.ts";
import { AvalonDocRenderer } from "./render.ts";
import { AvalonWorkspace } from "./workspace.ts";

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
    Lead.LeadMemory,
    McpInvocationContext,
    ThreadManagementService,
    AvalonWorkspace,
    AvalonIdentity,
    AvalonDocRenderer,
    AvalonLevelGate,
    AvalonChatRepository,
    AvalonChatHub,
    SqlClient.SqlClient,
    FileSystem.FileSystem,
    Path.Path,
    ServerConfig,
  ],
};

/** Files Avalon makes from a recipe in the call, files the agent made, and recipes the agent writes. */
export const AvalonDocumentToolkit = turnEventToolkit(
  Tool.make("avalon_document", {
    ...shared,
    description:
      "Make or file a file the owner keeps or sends: a PDF, spreadsheet, deck, image or CSV (a doc you keep current is doc_create; a chart in chat is avalon_chart; a record's own document, such as an invoice, is printed from its Space). With recipe (from avalon_recipes), Avalon Flow makes it now, in this call: it reads the company's details, works out every sum itself, files the result as a doc and shows its card in the chat. Pass in inputs only the recipe inputs that are yours, and never work out a figure yourself. A refusal made nothing and says why. A doc becomes a PDF with the report recipe and doc. When no recipe fits, make the file with your shell (typst is on your PATH) and pass its full path in file. To change how a document looks or what it shows, change its recipe with writeRecipe: the first call gives you a folder to edit, the next keeps it once its sample renders; references copies the look of a file the owner sent, never its data (sent with this message, it only prepares the folder: their next message, without a file, edits and keeps it); avalon_recipe_undo puts the old look back. Only when only the owner is in the turn. Identical retries return the same result.",
    parameters: Documents.DocumentInput,
    success: Documents.DocumentResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("avalon_recipes", {
    ...shared,
    description:
      "List the recipes this company's files are made from: each one's name, what it makes, whether it is confidential, and the inputs you give (agentInputs: each one's type, whether it is required, its rules and a table's columns). Pass recipe to read one in full: adds the inputs Avalon Flow reads itself (storedInputs), the fields it computes and its output files. Read-only.",
    parameters: Documents.RecipesInput,
    success: Documents.RecipesResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("avalon_recipe_undo", {
    ...shared,
    description:
      "Undo the last change to a recipe, such as a new look the owner doesn't like: Avalon Flow puts it back as it was before, as a new change, so undoing again redoes it. Only when the owner asked, in a turn only the owner is in.",
    parameters: Documents.UndoInput,
    success: Documents.UndoResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Documents are unavailable right now.",
      });

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonDocumentToolkit, {
  avalon_document: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocumentToolkit.document")(function* (input) {
      const scope = yield* McpInvocationContext;
      if (input.writeRecipe === true) return yield* writeRecipe(scope, input);
      return input.recipe === undefined
        ? yield* fileDocument(scope, input)
        : yield* Documents.make(scope, input);
    }, Effect.mapError(failure)),
  ),
  avalon_recipes: McpToolAccess.reads(
    Effect.fn("AvalonDocumentToolkit.recipes")(function* (input) {
      return yield* Documents.recipes(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  avalon_recipe_undo: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonDocumentToolkit.undoRecipe")(function* (input) {
      return yield* Documents.undoRecipe(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});
