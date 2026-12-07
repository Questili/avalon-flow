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
import { filesForTurn } from "./agentActor.ts";

export const SaveInput = Schema.Struct({
  target: Schema.Union([
    Schema.Struct({ parentId: KinFileId, name: KinFileName }),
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
    return yield* files.saveForAgent(lead.orgId, authorize(), input.target, input.text, (mime) =>
      mime === "application/pdf"
        ? makePdf(input.text)
        : Effect.sync(() => new TextEncoder().encode(input.text)),
    );
  }),
);
