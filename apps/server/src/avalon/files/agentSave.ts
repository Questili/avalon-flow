import { AvalonChatError, AvalonFileId } from "@t3tools/contracts/avalonChat";
import { AvalonFileName } from "@t3tools/contracts/avalonFiles";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { AvalonDocRenderer } from "../gendocs/render.ts";
import { attachMade } from "../spaceEngine/build/attachMade.ts";
import { leadTool } from "../work/leadWork.ts";
import { iso } from "../work/recordRows.ts";
import { recordNamed } from "../docs/homes.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { writeActor } from "./agentActor.ts";
import { saveMimeType } from "./saveTarget.ts";
import { filesForTurn } from "./turnFiles.ts";
import { viewerOf } from "./visibility.ts";

export const SaveInput = Schema.Struct({
  target: Schema.Union([
    Schema.Struct({ parentId: AvalonFileId, name: AvalonFileName }),
    Schema.Struct({
      task: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
      name: AvalonFileName,
    }),
    Schema.Struct({
      record: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
      field: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
      name: AvalonFileName,
    }),
    Schema.Struct({
      id: AvalonFileId,
      revision: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
    }),
  ]),
  text: Schema.String.check(Schema.isMaxLength(40_000)),
});
export const SaveResult = Schema.Struct({
  id: AvalonFileId,
  name: AvalonFileName,
  revision: Schema.String,
  task: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const pdfTemplate = '#let d = json("/inputs.json")\n#text(d.body)';

const makePdf = Effect.fn("AvalonFiles.makePdf")(function* (body: string) {
  const renderer = yield* AvalonDocRenderer;
  const pdf = yield* renderer.sheet({
    template: pdfTemplate,
    data: { body },
    files: [],
    day: iso(yield* Clock.currentTimeMillis).slice(0, 10),
  });
  const file =
    pdf._tag === "made" ? pdf.files.find((one) => one.mimeType === "application/pdf") : undefined;
  if (file === undefined)
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't make the PDF. Nothing was saved.",
    });
  return file.bytes;
});

export const save = leadTool(
  "AvalonFiles.agentSave",
  Effect.fnUntraced(function* (lead, input: typeof SaveInput.Type) {
    const authorize = () => writeActor(lead, "files_save", input);
    const bytesAs = (mime: NonNullable<ReturnType<typeof saveMimeType>>) =>
      mime === "application/pdf"
        ? makePdf(input.text)
        : Effect.sync(() => new TextEncoder().encode(input.text));
    if ("record" in input.target) {
      const mimeType = saveMimeType(input.target.name);
      if (mimeType === undefined)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Choose a .txt, .md or .pdf file.",
        });
      return yield* attachMade(lead, input.target, { mimeType, bytes: bytesAs(mimeType) });
    }
    const { files } = yield* filesForTurn(lead);
    if ("task" in input.target) {
      const actor = yield* authorize();
      const wanted = input.target.task.trim();
      const viewer = yield* viewerOf(lead.orgId, actor);
      if (!viewer.all && viewer.people.length === 0)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: `No task ${wanted.slice(0, 40)} here.`,
        });
      const task = yield* recordNamed(
        lead.orgId,
        viewer.all
          ? AVALON_OWNER_LEVEL
          : viewerOfPeople(viewer.people.map((person) => person.personId)),
        wanted,
      );
      const parentId = yield* files.folderFor(lead.orgId, `task:${task.recordId}`);
      const saved = yield* files.saveForAgent(
        lead.orgId,
        authorize(),
        { parentId, name: input.target.name },
        input.text,
        bytesAs,
      );
      const { keptToOwners: _, ownersReach: __, ...result } = saved;
      return { ...result, task: task.recordId };
    }
    const {
      keptToOwners: _,
      ownersReach: __,
      ...result
    } = yield* files.saveForAgent(lead.orgId, authorize(), input.target, input.text, bytesAs);
    return result;
  }),
);
