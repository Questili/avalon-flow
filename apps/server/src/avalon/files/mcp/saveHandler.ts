import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Organise from "../agentOrganise.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import * as Save from "../agentSave.ts";
import { AvalonFilesSaveToolkit } from "./saveTool.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Files aren't available right now.",
      });

const handlers = McpToolAccess.toLayer(AvalonFilesSaveToolkit, {
  files_make_folder: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.make_folder")(function* (input) {
      return yield* Organise.makeFolder(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_rename: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.rename")(function* (input) {
      return yield* Organise.rename(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_move: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.move")(function* (input) {
      return yield* Organise.move(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_trash: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.trash")(function* (input) {
      return yield* Organise.trash(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_restore: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.restore")(function* (input) {
      return yield* Organise.restore(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_save: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonFilesMcp.save")(function* (input) {
      return yield* Save.save(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});

export const registration = registerLeadToolkit(AvalonFilesSaveToolkit, handlers);
