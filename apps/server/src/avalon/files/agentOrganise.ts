import {
  type AvalonAskId,
  AvalonChatError,
  AvalonFileId,
  type AvalonOrgId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonFileName, type AvalonFilesChangeResult } from "@t3tools/contracts/avalonFiles";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { CHECK_IT, outsideRead } from "../lead/OutsideContent.ts";
import { holds } from "../people/AvalonHandovers.ts";
import { plansOf, type FilingPlan } from "../widgets/cardPlans.ts";
import { leadTool, type Lead } from "../work/leadWork.ts";
import { writeActor } from "./agentActor.ts";
import * as DocItems from "./docItems.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { yesNo } from "../widgets/choiceCard.ts";

export const FolderInput = Schema.Struct({
  /** Left out: the top of Files. */
  parentId: Schema.optional(AvalonFileId),
  name: AvalonFileName,
});
export const RenameInput = Schema.Struct({ id: AvalonFileId, name: AvalonFileName });
export const MoveInput = Schema.Struct({ id: AvalonFileId, toId: AvalonFileId });
export const ItemInput = Schema.Struct({ id: AvalonFileId });

// One choice in the owner's chat per turn. Revising the card replaces its sealed steps
// in the same transaction, so an earlier revision can never approve the later changes.
const hold = Effect.fn("AvalonFiles.hold")(function* (
  lead: Lead,
  actor: Effect.Success<ReturnType<typeof writeActor>>,
  change: FilingPlan["changes"][number],
) {
  const { orgId, ownerPersonId, agentId, wakeupId } = lead;
  const sql = yield* SqlClient.SqlClient;
  const service = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(service))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Open Files to make this change.",
    });
  const chat = service.value;
  const askerHolds = yield* holds(orgId, actor.forPerson, "files");
  const personId = askerHolds ? actor.forPerson : ownerPersonId;
  const to = askerHolds ? actor.forPerson : ({ holders: "files" } as const);
  const clientId = `files:${wakeupId}`;
  const files = yield* AvalonFiles;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const [open] = yield* sql<{ askId: AvalonAskId; widgetId: AvalonWidgetId; revision: number }>`
        SELECT a.ask_id AS "askId", w.widget_id AS "widgetId", w.revision
        FROM avalon_asks a
        JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
        WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId} AND a.ending IS NULL
          AND w.closed_at IS NULL AND json_extract(a.request_key, '$[2]') = ${clientId}
        ORDER BY a.serial DESC LIMIT 1`;
      const prior = open && (yield* plansOf(orgId, open.widgetId)).get("option-1");
      const changes = [...(prior?.kind === "filing" ? prior.changes : []), change];
      const { detail, seal } = yield* files.filing(orgId, actor, personId, changes);
      const question = "Apply these changes in Files?";
      const fullDetail = `${detail}\n\n${CHECK_IT}`;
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
        label: apply ? "Apply" : "Not now",
        line: apply ? "Make the changes shown in Files" : "Keep the files where they are",
      }));
      const render = () => ({
        question,
        detail: fullDetail,
        options: yesNo(choices),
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

const parentOf = Effect.fn("AvalonFiles.parentOf")(function* (
  orgId: AvalonOrgId,
  input: typeof FolderInput.Type,
) {
  return input.parentId ?? (yield* (yield* AvalonFiles).own.rootOf(orgId)).fileId;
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
    orgId: AvalonOrgId,
    actor: Effect.Success<ReturnType<typeof writeActor>>,
    input: I,
  ) => Effect.Effect<AvalonFilesChangeResult, E, R>,
) =>
  leadTool(
    `AvalonFiles.${tool}`,
    Effect.fnUntraced(function* (lead, input: I) {
      const actor = yield* writeActor(lead, tool, input);
      if (yield* outsideRead(lead)) {
        if (!("id" in input))
          return yield* hold(lead, actor, {
            op: "make",
            parentId: yield* parentOf(lead.orgId, input),
            name: input.name,
            id: yield* (yield* AvalonFiles).newFolderId(lead.orgId),
          });
        if ("toId" in input)
          return yield* hold(lead, actor, { op: "move", id: input.id, toId: input.toId });
        if ("name" in input)
          return yield* hold(lead, actor, { op: "rename", id: input.id, name: input.name });
        if (tool === "files_trash") return yield* hold(lead, actor, { op: "trash", id: input.id });
      }
      const result = yield* run(lead.orgId, actor, input);
      if (result._tag !== "changed")
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Change who can see this in Files.",
        });
      const id = "id" in input ? input.id : result.items[0]?.id;
      if (!id)
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "Check the folder in Files.",
        });
      return { id };
    }),
  );

export const makeFolder = change(
  "files_make_folder",
  Effect.fnUntraced(function* (org, actor, input: typeof FolderInput.Type) {
    const parentId = yield* parentOf(org, input);
    return yield* (yield* AvalonFiles).makeFolder(org, actor, parentId, input.name);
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
  "AvalonFiles.files_restore",
  Effect.fnUntraced(function* (lead, input: typeof ItemInput.Type) {
    const actor = yield* writeActor(lead, "files_restore", input);
    if (yield* outsideRead(lead)) return yield* hold(lead, actor, { op: "restore", id: input.id });
    const result: AvalonFilesChangeResult = yield* DocItems.restore(lead.orgId, actor, [input.id]);
    if (result._tag !== "changed" || !result.placed?.[0])
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Check the restored item in Files.",
      });
    // Restoring elsewhere keeps the item to owners, so a shared turn loses it from items.
    return { ...result.placed[0], audience: result.items[0]?.audience ?? "owners" };
  }),
);
