import { KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as Organise from "../agentOrganise.ts";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { registerLeadToolkit } from "../../mcp/registerToolkit.ts";
import * as Save from "../agentSave.ts";
import { KinFilesSaveToolkit } from "./saveTool.ts";

const isKinChatError = Schema.is(KinChatError);
const failure = (error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Files aren't available right now.",
      });

const handlers = McpToolAccess.toLayer(KinFilesSaveToolkit, {
  files_make_folder: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.make_folder")(function* (input) {
      return yield* Organise.makeFolder(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_rename: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.rename")(function* (input) {
      return yield* Organise.rename(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_move: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.move")(function* (input) {
      return yield* Organise.move(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_trash: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.trash")(function* (input) {
      return yield* Organise.trash(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_restore: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.restore")(function* (input) {
      return yield* Organise.restore(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  files_save: McpToolAccess.actsAsCaller(
    Effect.fn("KinFilesMcp.save")(function* (input) {
      return yield* Save.save(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});

export const registration = registerLeadToolkit(KinFilesSaveToolkit, handlers);
