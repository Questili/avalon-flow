import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_IMPORT_MAX_FILE_BYTES } from "@t3tools/contracts/avalonImport";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { AvalonFiles } from "../../files/AvalonFiles.ts";
import { load } from "../../files/readContents.ts";
import { filesForTurn } from "../../files/turnFiles.ts";
import { chatFiles, readStoredFile } from "../../gendocs/brand.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { effectiveAudience, turnChat } from "../../lead/Audience.ts";
import { markOutside } from "../../lead/OutsideContent.ts";
import { sha256Hex } from "../../shortHash.ts";
import type { Lead } from "../../work/leadWork.ts";
import { readStatementTable } from "../feeds/statementTable.ts";
import type { ImportInput } from "../transfer/importPlan.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const PLAIN = /\.(?:csv|tsv|tab|txt)$/i;

/** A file in Files a card was made from: whoever changes it afterwards makes the card out of date. */
export type CardFile = { readonly id: string; readonly hash: string };

const filesHere = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(AvalonFiles);
  if (Option.isSome(direct)) return direct.value;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  return Option.getOrUndefined(
    Option.flatMap(
      Option.flatMap(avalon, (one) => one.services),
      Context.getOption(AvalonFiles),
    ),
  );
});

/** A file sent in this chat, by its name, or one in Files the asker's agent may open, by its id. */
const bytesOf = Effect.fn("SpaceImport.bytes")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  file: string,
) {
  if (/^F-\d+$/.test(file)) {
    const kept = yield* filesHere;
    if (kept === undefined) return yield* invalid("Files can't be read right now.");
    const { files, actor } = yield* filesForTurn(lead).pipe(
      Effect.provideService(AvalonFiles, kept),
    );
    const stored = yield* files.bytesFor(orgId, actor, file);
    if (stored === undefined)
      return yield* invalid(`There is no file ${file} you can open. Find its id with files_list.`);
    if (stored.bytes > AVALON_IMPORT_MAX_FILE_BYTES)
      return yield* invalid("That file is too large.");
    yield* markOutside(lead, "files-read", [{ k: "service", label: "an outside file" }]);
    const bytes = yield* load({ ...stored, mimeType: null });
    return { name: stored.name, bytes, from: { id: file, hash: sha256Hex(bytes) } };
  }
  const chat = yield* turnChat(lead);
  const [found] = yield* chatFiles(
    orgId,
    chat?.chatId,
    [file],
    (yield* effectiveAudience(lead)) !== "owner_only",
  );
  if (found === undefined)
    return yield* invalid(
      `There is no file “${file}” in this chat. Name one sent here, or give the id of one in Files.`,
    );
  const read = yield* readStoredFile(found.attachmentId, AVALON_IMPORT_MAX_FILE_BYTES);
  if ("error" in read) return yield* invalid(`“${file}” can't be read: ${read.error}.`);
  return { name: found.name ?? file, bytes: read.bytes, from: undefined };
});

/** The table in a file, read as the Import page reads it. */
export const readImportFile = Effect.fn("SpaceImport.file")(function* (
  lead: Lead,
  orgId: AvalonOrgId,
  home: string,
  file: string,
  sheet: string | undefined,
  decimalMark?: "." | ",",
) {
  const { name, bytes, from } = yield* bytesOf(lead, orgId, file);
  if (PLAIN.test(name))
    return { source: { _tag: "bytes", name, bytes } satisfies ImportInput["source"], from };
  const table = yield* readStatementTable(
    bytes,
    home,
    undefined,
    sheet,
    () => Effect.undefined,
    decimalMark,
  );
  if (table._tag === "password")
    return yield* invalid("This file has a password. Ask for a copy without one.");
  return {
    source: {
      _tag: "paste",
      text: table.csv,
      numberColumns: table.numberColumns,
      name,
    } satisfies ImportInput["source"],
    from,
    ...("sheet" in table && table.sheet ? { sheet: table.sheet } : {}),
    ...("said" in table ? { said: table.said } : {}),
    ...("sheets" in table && table.sheets !== undefined ? { sheets: table.sheets } : {}),
  };
});

/** Whether a file in Files still holds what the card was made from, for whoever taps it. */
export const isFileAsItWas = Effect.fn("SpaceImport.isFileAsItWas")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  file: CardFile,
) {
  const files = yield* filesHere;
  const actor = { _tag: "person", personId, ownTap: true } as const;
  const stored = yield* files?.bytesFor(orgId, actor, file.id) ?? Effect.undefined;
  return (
    stored !== undefined && sha256Hex(yield* load({ ...stored, mimeType: null })) === file.hash
  );
});
