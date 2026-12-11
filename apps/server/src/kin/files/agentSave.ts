import { KinChatError, KinFileId, KinFileName } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinDocRenderer } from "../gendocs/render.ts";
import { turnAsker } from "../lead/Audience.ts";
import { isOrgPaused } from "../lead/orgState.ts";
import { admitted, leadTool } from "../work/leadWork.ts";
import { iso } from "../work/recordRows.ts";
import { seenBy, viewerOfPeople, type KinViewer } from "../work/teamView.ts";
import { filesForTurn } from "./agentActor.ts";
import { viewerOf } from "./visibility.ts";

export const SaveInput = Schema.Struct({
  target: Schema.Union([
    Schema.Struct({ parentId: KinFileId, name: KinFileName }),
    Schema.Struct({
      task: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
      name: KinFileName,
    }),
    Schema.Struct({
      id: KinFileId,
      revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    }),
  ]),
  text: Schema.String.check(Schema.isMaxLength(40_000)),
});
export const SaveResult = Schema.Struct({
  id: KinFileId,
  name: KinFileName,
  revision: Schema.String,
  task: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const pdfTemplate = '#let d = json("/inputs.json")\n#text(d.body)';

const makePdf = Effect.fn("KinFiles.makePdf")(function* (body: string) {
  const renderer = yield* KinDocRenderer;
  const pdf = yield* renderer.sheet({
    template: pdfTemplate,
    data: { body },
    files: [],
    day: iso(yield* Clock.currentTimeMillis).slice(0, 10),
  });
  const file =
    pdf._tag === "made" ? pdf.files.find((one) => one.mimeType === "application/pdf") : undefined;
  if (file === undefined)
    return yield* new KinChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't make the PDF. Nothing was saved.",
    });
  return file.bytes;
});

export const save = leadTool(
  "KinFiles.agentSave",
  Effect.fnUntraced(function* (lead, input: typeof SaveInput.Type) {
    const authorize = Effect.fn("KinFiles.agentSaveAuthority")(function* () {
      yield* admitted(lead, "files_save", input);
      const sql = yield* SqlClient.SqlClient;
      const [running] = yield* sql`SELECT 1 FROM kin_wakeups WHERE org_id = ${lead.orgId}
      AND agent_id = ${lead.agentId} AND wakeup_id = ${lead.wakeupId} AND status = 'running'`;
      const forPerson = yield* turnAsker(lead);
      if (running === undefined || forPerson === null || (yield* isOrgPaused(lead.orgId)))
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "Save files only in an active turn for the person who asked.",
        });
      const { actor } = yield* filesForTurn(lead);
      return { ...actor, forPerson };
    });
    const { files } = yield* filesForTurn(lead);
    if ("task" in input.target) {
      const actor = yield* authorize();
      const sql = yield* SqlClient.SqlClient;
      const wanted = input.target.task.trim();
      const viewer = yield* viewerOf(lead.orgId, actor);
      if (!viewer.all && viewer.people.length === 0)
        return yield* new KinChatError({
          reason: "not_found",
          message: `No task ${wanted.slice(0, 40)} here.`,
        });
      const kinViewer: KinViewer = viewer.all
        ? { _tag: "ownerLevel" }
        : viewerOfPeople(viewer.people.map((person) => person.personId));
      const [task] = yield* sql<{
        recordId: string;
        key: string;
      }>`SELECT r.record_id AS "recordId", r.key
        FROM kin_records r
        WHERE r.org_id = ${lead.orgId} AND r.register_id = 'work'
          AND (upper(r.key) = upper(${wanted}) OR r.record_id = ${wanted})
          AND ${seenBy(sql, kinViewer)}
        LIMIT 1`;
      if (task === undefined)
        return yield* new KinChatError({
          reason: "not_found",
          message: `No task ${wanted.slice(0, 40)} here.`,
        });
      const parentId = yield* files.folderFor(lead.orgId, `task:${task.recordId}`);
      const saved = yield* files.saveForAgent(
        lead.orgId,
        authorize(),
        { parentId, name: input.target.name },
        input.text,
        (mime) =>
          mime === "application/pdf"
            ? makePdf(input.text)
            : Effect.sync(() => new TextEncoder().encode(input.text)),
      );
      const { keptToOwners: _, ownersReach, ...result } = saved;
      // The task's links show their label to everyone who sees the task: a file kept from any
      // of them stays out of them, found in the task's folder instead.
      if (ownersReach === true) return { ...result, task: task.key };
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO kin_record_links (org_id, record_id, kind, target, relation, chat_id, label, created_at)
        VALUES (${lead.orgId}, ${task.recordId}, 'url', ${`kin://file/${saved.id}`}, 'evidence', NULL, ${saved.name}, ${now})
        ON CONFLICT (org_id, record_id, kind, target) DO UPDATE SET label = excluded.label`;
      return { ...result, task: task.key };
    }
    const {
      keptToOwners: _,
      ownersReach: __,
      ...result
    } = yield* files.saveForAgent(lead.orgId, authorize(), input.target, input.text, (mime) =>
      mime === "application/pdf"
        ? makePdf(input.text)
        : Effect.sync(() => new TextEncoder().encode(input.text)),
    );
    return result;
  }),
);
