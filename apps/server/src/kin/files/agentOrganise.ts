import {
  KinChatError,
  KinFileId,
  KinFileName,
  type KinFilesChangeResult,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { leadTool } from "../work/leadWork.ts";
import { writeActor } from "./agentActor.ts";
import * as DocItems from "./docItems.ts";
import { KinFiles } from "./KinFiles.ts";

export const FolderInput = Schema.Struct({ parentId: KinFileId, name: KinFileName });
export const RenameInput = Schema.Struct({ id: KinFileId, name: KinFileName });
export const MoveInput = Schema.Struct({ id: KinFileId, toId: KinFileId });
export const ItemInput = Schema.Struct({ id: KinFileId });

const change = <I extends typeof ItemInput.Type | typeof FolderInput.Type, E, R>(
  tool: string,
  run: (
    orgId: KinOrgId,
    actor: Effect.Success<ReturnType<typeof writeActor>>,
    input: I,
  ) => Effect.Effect<KinFilesChangeResult, E, R>,
) =>
  leadTool(
    `KinFiles.${tool}`,
    Effect.fnUntraced(function* (lead, input: I) {
      const actor = yield* writeActor(lead, tool, input);
      const result = yield* run(lead.orgId, actor, input);
      if (result._tag !== "changed")
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "Change who can see this in Files.",
        });
      const id = "id" in input ? input.id : result.items[0]?.id;
      if (!id)
        return yield* new KinChatError({
          reason: "unavailable",
          message: "Check the folder in Files.",
        });
      return { id };
    }),
  );

export const makeFolder = change(
  "files_make_folder",
  Effect.fnUntraced(function* (org, actor, input: typeof FolderInput.Type) {
    return yield* (yield* KinFiles).makeFolder(org, actor, input.parentId, input.name);
  }),
);
export const rename = change("files_rename", (org, actor, input: typeof RenameInput.Type) =>
  DocItems.rename(org, actor, input.id, input.name),
);
export const move = change("files_move", (org, actor, input: typeof MoveInput.Type) =>
  DocItems.move(org, actor, [input.id], input.toId),
);
export const trash = change("files_trash", (org, actor, input: typeof ItemInput.Type) =>
  DocItems.trash(org, actor, [input.id]),
);
export const restore = leadTool(
  "KinFiles.files_restore",
  Effect.fnUntraced(function* (lead, input: typeof ItemInput.Type) {
    const actor = yield* writeActor(lead, "files_restore", input);
    const result: KinFilesChangeResult = yield* DocItems.restore(lead.orgId, actor, [input.id]);
    if (result._tag !== "changed" || !result.placed?.[0])
      return yield* new KinChatError({
        reason: "unavailable",
        message: "Check the restored item in Files.",
      });
    // Restoring elsewhere keeps the item to owners, so a shared turn loses it from items.
    return { ...result.placed[0], audience: result.items[0]?.audience ?? "owners" };
  }),
);
