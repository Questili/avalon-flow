import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { sha256Hex, shortHash } from "../../shortHash.ts";
import type { Lead } from "../../work/leadWork.ts";
import { turnSensitive } from "../../work/sensitiveReads.ts";
import { rightsOf } from "../service/rights.ts";
import type { Cmd, Raw } from "../types.ts";
import { opensToMore, resolveSpaceFiles } from "./agentFiles.ts";
import { commandsOf } from "./records.ts";
import { turnOf } from "./tools.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** Puts a file an agent wrote straight on a record, filed with that Space's other files. */
export const attachMade = Effect.fn("SpaceAgentFiles.attachMade")(function* <E, R>(
  lead: Lead,
  input: { readonly record: string; readonly field: string; readonly name: string },
  made: { readonly mimeType: string; readonly bytes: Effect.Effect<Uint8Array, E, R> },
) {
  const { build, orgId, asker, woken } = yield* turnOf(lead, "files_save", input);
  const { store } = build;
  const company = yield* store.company(orgId);
  const { c } = company;
  const who = yield* store.who(orgId, { id: asker.personId, owner: asker.owner });
  const { record, field, name } = input;
  const row = yield* store.record(orgId, who, record);
  if (row === undefined) return yield* invalid(`There is no record ${record} you can open.`);
  const rights = rightsOf(c, who);
  const kept = Object.values(c.kinds[row.kind]!.fields).filter(
    (one) => (one.ty.t === "file" || one.ty.t === "files") && rights.reads(row.kind, one.name),
  );
  const at = kept.find((one) => one.name === field);
  if (at === undefined)
    return yield* invalid(
      kept.length === 0
        ? `${row.kind} keep no files.`
        : `${row.kind} has no file field "${field}". It has: ${kept.map((one) => one.name).join(", ")}.`,
    );
  if (
    (yield* turnSensitive(orgId, lead.wakeupId)) &&
    (yield* opensToMore(store, orgId, c, { kind: row.kind, field, file: "" }))
  )
    return yield* invalid("This turn saw private information and can't save a file here.");
  const bytes = yield* made.bytes;
  const revision = sha256Hex(bytes);
  const key = `made:${shortHash([lead.wakeupId, record, field, name, revision].join("\n"), 32)}`;
  const had: Raw | undefined = row.cells[field];
  const value = at.ty.t === "files" ? [...(Array.isArray(had) ? had : []), key] : key;
  const edit: Cmd = { do: "edit", id: record, with: { [field]: value } };
  const { commands, tap } = yield* commandsOf(store, orgId, who, company, [edit]);
  if (woken || tap.length > 0)
    return yield* invalid(
      `Nothing was saved: ${tap[0] ?? "nobody asked for this in the chat, so it waits for a person's tap."} Give them the text instead.`,
    );
  const done = yield* (yield* resolveSpaceFiles).agentAct({
    orgId,
    who,
    turn: { agentId: lead.agentId, wakeupId: lead.wakeupId },
    commands,
    files: [{ key, name, mimeType: made.mimeType, from: { bytes } }],
    requestId: `agent-${key}`,
    via: `turn:${lead.wakeupId}`,
    tapped: false,
  });
  if (!("ok" in done))
    return yield* invalid(`Nothing was saved. ${"no" in done ? done.no : "Try again."}`);
  const cell = (yield* store.record(orgId, who, record))?.cells[field];
  const id = [cell].flat().at(-1);
  if (typeof id !== "string")
    return yield* invalid("The file was saved, but isn't there any more.");
  return { id, name, revision, message: `Saved on ${record}, in ${field}.` };
});
