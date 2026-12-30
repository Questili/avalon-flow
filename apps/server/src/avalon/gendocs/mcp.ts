import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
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
import { changeLook } from "../spaceEngine/prints/offerLook.ts";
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
      "Make a file someone keeps or sends: a PDF, spreadsheet, deck, image or CSV. To change the design of all invoices or other records (colour, font), pass one as record and look, not a recipe: they tap yes on a preview. Not for a doc you keep current (doc_create) or a chart in chat (avalon_chart). Pass record alone for a record's own PDF. With recipe (from avalon_recipes), Avalon Flow reads the company's details and works out every sum; inputs holds only what is yours, never a figure you worked out. A doc becomes a PDF with the report recipe and doc. When neither fits, make the file with your shell (typst is on your PATH) and pass its path in file. To change a recipe, use writeRecipe: the first call gives a folder, the next keeps it once its sample renders; references copies the look of a file the owner sent, never its data (sent with this message, it only prepares the folder: their next message edits and keeps it). Only when only the owner is in the turn.",
    parameters: Documents.DocumentInput,
    success: Documents.DocumentResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("avalon_recipes", {
    ...shared,
    description:
      "List the recipes files are made from: name, what it makes, whether it is confidential, and the inputs you give (agentInputs).",
    parameters: Documents.RecipesInput,
    success: Documents.RecipesResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("avalon_recipe_undo", {
    ...shared,
    description:
      "Undo the last change to a recipe, such as a new look the owner doesn't like; undoing again redoes it. Only when the owner asked, in a turn only the owner is in.",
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
      if (input.look !== undefined) return yield* changeLook(scope, input);
      if (input.record !== undefined) return yield* Documents.ofRecord(scope, input);
      const { title } = input;
      if (title === undefined)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Give it a title, or name a record. Nothing was made.",
        });
      const named = { ...input, title };
      if (input.writeRecipe === true) return yield* writeRecipe(scope, named);
      return input.recipe === undefined
        ? yield* fileDocument(scope, named)
        : yield* Documents.make(scope, named);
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
