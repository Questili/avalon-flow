import {
  AvalonAttachment,
  AvalonChatError,
  type AvalonChatId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { typedSql } from "../chat/keySent.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { turnAsker } from "./Audience.ts";
import { onlyOwnFiles, outsideStamp } from "./OutsideContent.ts";

type Turn = Parameters<typeof turnAsker>[0];

/**
 * The stamp that keeps a turn from asking anyone but its asker. Files the asker sent it themselves
 * don't: asking with them is their own request, under their name. What is asked keeps the whole
 * stamp all the same, so whatever answers it later is as careful.
 */
export const outsideBar = Effect.fn("AvalonOwnFiles.outsideBar")(function* (turn: Turn) {
  const stamp = yield* outsideStamp(turn);
  if (stamp === undefined) return undefined;
  const person = onlyOwnFiles(stamp);
  if (person === undefined || (yield* privateTo(turn)) !== null) return stamp;
  return (yield* turnAsker(turn)) === person ? undefined : stamp;
});

const decodeFiles = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(AvalonAttachment)));
const called = (name: string) => name.trim().toLowerCase();

/** Files `personId` sent in this chat themselves, by name or id: of a name sent twice, the newest message's. */
export const ownFilesNamed = Effect.fn("AvalonOwnFiles.named")(function* (
  turn: Pick<Turn, "orgId">,
  chatId: AvalonChatId,
  personId: string | null,
  names: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    files: string;
  }>`SELECT m.attachments_json AS files FROM avalon_messages m
    WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${chatId} AND m.author_person_id = ${personId}
      AND m.status = 'posted' AND m.relay_json IS NULL AND m.attachments_json IS NOT NULL
      AND ${sql.literal(typedSql("m"))}
    ORDER BY m.seq DESC`;
  const sent = yield* Effect.forEach(rows, (row) => decodeFiles(row.files));
  const found = new Map<string, AvalonAttachment>();
  for (const name of names) {
    const fits = (file: AvalonAttachment) => file.id === name || called(file.name) === called(name);
    const files = sent.find((some) => some.some(fits))?.filter(fits);
    if (files === undefined)
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: `They sent no file “${name}” in this chat. Name one of theirs from here${
          sent[0]?.length ? `, such as “${sent[0][0]!.name}”` : ""
        }, or leave files out.`,
      });
    for (const file of files) found.set(file.id, file);
  }
  return [...found.values()];
});
