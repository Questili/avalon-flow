import { AvalonChatError, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { chatFiles } from "../../gendocs/brand.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { effectiveAudience, turnChat } from "../../lead/Audience.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { shortHash } from "../../shortHash.ts";
import type { SpaceActFile } from "../../widgets/cardPlans.ts";
import { filesIn, withFiles } from "../files/fileCommands.ts";
import { type NewFile, SpaceFiles } from "../files/SpaceFiles.ts";
import type { C } from "../lang.ts";
import { filesOpenTo } from "../service/SpaceRecords.ts";
import { canHave } from "../sight.ts";
import type { Cmd, SpaceStore, Who } from "../types.ts";
import { fieldWord, manyOf } from "./words.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Files can't be added to records right now.",
});

export const resolveSpaceFiles = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceFiles);
  if (Option.isSome(direct)) return direct.value;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const found = Option.flatMap(
    Option.flatMap(avalon, (one) => one.services),
    Context.getOption(SpaceFiles),
  );
  return Option.isSome(found) ? found.value : yield* unavailable;
});

/** Files an agent took from its chat, as they are filed. */
export const fromChat = (files: ReadonlyArray<SpaceActFile>): ReadonlyArray<NewFile> =>
  files.map(({ attachment, ...file }) => ({ ...file, from: { attachment } }));

/** Whether someone who may read this field can't open the file now. With none, whether anyone else reads it. */
export const opensToMore = Effect.fn("SpaceAgentFiles.opensToMore")(function* (
  store: SpaceStore,
  orgId: AvalonOrgId,
  c: C,
  at: { readonly kind: string; readonly field: string; readonly file: string },
) {
  for (const [person, roles] of yield* store.holding(orgId)) {
    if (yield* ownerLevel(orgId, AvalonPersonId.make(person))) continue;
    if (!canHave(c, { owner: false, roles }, at.kind, at.field)) continue;
    if (!(yield* filesOpenTo(orgId, person, [at.file])).has(at.file)) return true;
  }
  return false;
});

/**
 * The files an agent's commands name: one in Files its person can open, by id, or one sent in this
 * chat, by name or id. A file others couldn't open yet waits for that person's tap.
 */
export const filesGiven = Effect.fn("SpaceAgentFiles.given")(function* (
  orgId: AvalonOrgId,
  /** Null for a coding key: it has no chat, so it can only name a file in Files. */
  turn: Parameters<typeof turnChat>[0] | null,
  store: SpaceStore,
  who: Who,
  c: C,
  commands: ReadonlyArray<Cmd>,
) {
  const files = new Map<string, SpaceActFile>();
  const names = new Map<string, string>();
  const tap = new Set<string>();
  for (const at of filesIn(c, commands)) {
    const { record, kind, field, file } = at;
    const row = record.includes(":") ? yield* store.record(orgId, who, record) : undefined;
    if ([row?.cells[field]].flat().includes(file)) continue;
    if (/^F-\d+$/.test(file)) {
      if (!(yield* filesOpenTo(orgId, who.id, [file])).has(file))
        return yield* invalid(
          `There is no file ${file} you can open. Find its id with files_list.`,
        );
      if (yield* opensToMore(store, orgId, c, at))
        tap.add(
          `Putting this file in ${fieldWord(c.def, kind, field)} on ${manyOf(c.def, kind)} lets more people open it, so it waits for a person's tap.`,
        );
      continue;
    }
    if (turn === null)
      return yield* invalid(`There is no file “${file}”. Give the id of one in Files.`);
    const chat = yield* turnChat(turn);
    const [found] = yield* chatFiles(
      orgId,
      chat?.chatId,
      [file],
      (yield* effectiveAudience(turn)) !== "owner_only",
    );
    if (found === undefined)
      return yield* invalid(
        `There is no file “${file}” in this chat. Name one sent here, or give the id of one in Files.`,
      );
    // Its own copy for each turn, so a newer version made in Files since is never handed over.
    const key = `${found.attachmentId}:${shortHash(turn.wakeupId, 12)}`;
    names.set(file, key);
    files.set(key, {
      key,
      attachment: found.attachmentId,
      name: found.name ?? file,
      mimeType: found.mimeType ?? "application/octet-stream",
    });
  }
  return { commands: withFiles(c, commands, names), files: [...files.values()], tap: [...tap] };
});
