import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { codingAgentTextShown, markOutside, outsideSource } from "../../lead/OutsideContent.ts";
import { keyStamp } from "../build/outside.ts";
import type { RawRow } from "../types.ts";
import { decodeStoredFiles, listNoteRows, noteAuthors, type StoredNoteRow } from "./store.ts";

const NOTES_SHOWN = 20;
/** Twenty long comments would crowd out the turn: the older ones wait for the next page. */
const NOTES_CHARS = 16_000;
/** Whoever may open the record may comment on it, so its words are never the asker's own ask. */
const COMMENT_STAMP = outsideSource("space", [{ k: "space" }]);

/** The newest of a page that fit, and always at least one. */
const thatFit = (rows: ReadonlyArray<StoredNoteRow>) => {
  let left = NOTES_CHARS;
  const older = rows.findLastIndex((row) => {
    if (row.removedAt === null) left -= row.body.length;
    return left < 0;
  });
  return rows.slice(Math.min(older + 1, rows.length - 1));
};

/**
 * A page of a record's comments as an agent reads them, the turn marked before they reach it.
 * `record` is the row as everyone who reads the answer opens it: comments have no sight of their own.
 * Attached files are named only, with no id to open them by.
 */
export const notesForAgent = Effect.fn("SpaceNotes.forAgent")(function* (
  { orgId, wakeupId }: { readonly orgId: AvalonOrgId; readonly wakeupId: string | null },
  record: RawRow,
  before?: number,
) {
  const page = yield* listNoteRows(orgId, record.id, before, NOTES_SHOWN);
  const rows = page.rows.length === 0 ? page.rows : thatFit(page.rows);
  const next = rows.length < page.rows.length ? rows[0]!.seq : page.next;
  const standing = rows.filter((row) => row.removedAt === null);
  if (wakeupId !== null && standing.length > 0) {
    const turn = { orgId, wakeupId };
    yield* markOutside(turn, COMMENT_STAMP, undefined, "wakeup");
    for (const key of new Set(standing.flatMap((row) => row.codingAgentKey ?? [])))
      yield* codingAgentTextShown(turn, yield* keyStamp(orgId, key));
  }
  const names = yield* noteAuthors(
    orgId,
    rows.map((row) => row.authorId),
  );
  return {
    notes: {
      untrusted: true as const,
      count: page.count,
      items: rows.map((row) => {
        const files = decodeStoredFiles(row.filesJson).map((file) => file.name);
        const name = names.get(row.authorId)?.name ?? row.authorId;
        return {
          at: DateTime.formatIso(DateTime.makeUnsafe(row.createdAt)),
          by: row.codingAgentKey === null ? name : `${name} (coding agent)`,
          ...(row.removedAt === null
            ? { said: row.body, ...(files.length ? { files } : {}) }
            : { removed: true as const }),
        };
      }),
    },
    ...(next === undefined ? {} : { next: String(next) }),
  };
});
