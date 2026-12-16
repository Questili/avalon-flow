import {
  type KinAskId,
  KinChatError,
  KinFileId,
  KinFileName,
  type KinFilesChangeResult,
  type KinOrgId,
  type KinWidgetId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { outsideRead } from "../lead/OutsideContent.ts";
import { holds } from "../people/KinHandovers.ts";
import { plansOf, type FilingPlan } from "../widgets/cardPlans.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { writeActor } from "./agentActor.ts";
import * as DocItems from "./docItems.ts";
import { KinFiles } from "./KinFiles.ts";

export const FolderInput = Schema.Struct({ parentId: KinFileId, name: KinFileName });
export const RenameInput = Schema.Struct({ id: KinFileId, name: KinFileName });
export const MoveInput = Schema.Struct({ id: KinFileId, toId: KinFileId });
export const ItemInput = Schema.Struct({ id: KinFileId });

// One choice in the owner's chat per turn. Revising the card replaces its sealed steps
// in the same transaction, so an earlier revision can never approve the later changes.
const hold = Effect.fn("KinFiles.hold")(function* (
  lead: Lead,
  actor: Effect.Success<ReturnType<typeof writeActor>>,
  change: FilingPlan["changes"][number],
) {
  const { orgId, ownerPersonId, agentId, wakeupId } = lead;
  const sql = yield* SqlClient.SqlClient;
  const service = yield* Effect.serviceOption(KinChatService);
  if (Option.isNone(service))
    return yield* new KinChatError({
      reason: "unavailable",
      message: "Open Files to make this change.",
    });
  const chat = service.value;
  const askerHolds = yield* holds(orgId, actor.forPerson, "files");
  const personId = askerHolds ? actor.forPerson : ownerPersonId;
  const to = askerHolds ? actor.forPerson : ({ holders: "files" } as const);
  const clientId = `files:${wakeupId}`;
  const files = yield* KinFiles;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const [open] = yield* sql<{ askId: KinAskId; widgetId: KinWidgetId; revision: number }>`
        SELECT a.ask_id AS "askId", w.widget_id AS "widgetId", w.revision
        FROM kin_asks a
        JOIN kin_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
        WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId} AND a.ending IS NULL
          AND w.closed_at IS NULL AND json_extract(a.request_key, '$[2]') = ${clientId}
        ORDER BY a.serial DESC LIMIT 1`;
      const prior = open && (yield* plansOf(orgId, open.widgetId)).get("option-1");
      const changes = [...(prior?.kind === "filing" ? prior.changes : []), change];
      const { detail, seal } = yield* files.filing(orgId, actor, personId, changes);
      const question = "Apply these changes in Files?";
      const fullDetail =
        "I read outside text. Check the names and folders before applying.\n\n" + detail;
      const plan = {
        kind: "filing" as const,
        agentId,
        wakeupId,
        people: actor.people,
        changes,
        seal,
      };
      const choices = [true, false].map((apply) => ({
        plan: { ...plan, apply },
        label: apply ? "Apply" : "Leave as is",
        line: apply ? "Make the changes shown in Files" : "Keep the files where they are",
      }));
      const render = () => ({
        question,
        detail: fullDetail,
        options: choices.map(({ label }) => ({ label })),
        plans: choices,
        blocks: {
          v: 1 as const,
          show: [{ type: "text" as const, text: fullDetail, fallback: question }],
          ask: [],
          buttons: choices.map(({ label }, i) => ({
            id: `option-${i + 1}`,
            label,
            does: "answer" as const,
          })),
        },
      });
      if (open)
        yield* chat.reviseHostAsk({
          orgId,
          askId: open.askId,
          expectedRevision: open.revision,
          render,
        });
      else
        yield* chat.openHostAsk({
          source: "host",
          orgId,
          agentId,
          to,
          about: [],
          clientId,
          render,
        });
    }),
  );
  return {
    id: change.id,
    pending: askerHolds
      ? "Added to the Files card. Add the other requested steps now. Nothing changes until Apply."
      : "Added to a Files card for an owner or whoever holds Files to apply. Tell the asker it waits for them.",
  };
});

const change = <
  I extends
    | typeof ItemInput.Type
    | typeof FolderInput.Type
    | typeof RenameInput.Type
    | typeof MoveInput.Type,
  E,
  R,
>(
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
      if (yield* outsideRead(lead)) {
        if ("parentId" in input)
          return yield* hold(lead, actor, {
            op: "make",
            parentId: input.parentId,
            name: input.name,
            id: yield* (yield* KinFiles).newFolderId(lead.orgId),
          });
        if ("toId" in input)
          return yield* hold(lead, actor, { op: "move", id: input.id, toId: input.toId });
        if ("name" in input)
          return yield* hold(lead, actor, { op: "rename", id: input.id, name: input.name });
        if (tool === "files_trash") return yield* hold(lead, actor, { op: "trash", id: input.id });
      }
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
    if (yield* outsideRead(lead)) return yield* hold(lead, actor, { op: "restore", id: input.id });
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
