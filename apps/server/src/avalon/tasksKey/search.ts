import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as Docs from "../work/ownerDocs.ts";
import { workFailure } from "../work/recordRows.ts";
import { MATERIAL } from "../you/projection.ts";
import { chatName, chatSnapshot } from "./chat.ts";
import { offsetOf, pageAt } from "./paging.ts";
import { keyed } from "./tasks.ts";
import type { TasksKeyHolder } from "./TasksKeys.ts";

type SearchKind = "work" | "clients" | "docs" | "projects" | "chats";

type SearchHit = { kind: string; key: string; title: string; snippet: string };

export const search = Effect.fn("AvalonTasksKey.search")(function* (
  holder: TasksKeyHolder,
  input: {
    readonly text: string;
    readonly kind?: SearchKind | undefined;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const at = yield* offsetOf(input.cursor);
  if (at >= 5_000)
    return yield* new AvalonChatError({
      reason: "limit",
      message: "Too many hits to continue. Narrow the search words or pick a kind.",
    });
  const limit = input.limit ?? 20;
  const wantsChats = input.kind === undefined || input.kind === "chats";
  const chats = wantsChats ? yield* chatSnapshot(holder).pipe(workFailure) : [];
  const words = input.text.toLowerCase().split(/\s+/u);
  const named = (yield* Effect.forEach(chats, (one) =>
    chatName(holder, one).pipe(
      workFailure,
      Effect.map((name) => ({ kind: "chats", key: one.chatId, title: name, snippet: "" })),
    ),
  ))
    .filter((row) => words.every((word) => row.title.toLowerCase().includes(word)))
    .sort((a, b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key));
  const hits: Array<SearchHit> = named.slice(at, at + limit + 1);
  const kind = input.kind;
  if (hits.length <= limit && kind !== "chats") {
    const found = yield* keyed(holder, (people) =>
      Docs.search(
        people,
        {
          orgId: holder.orgId,
          text: input.text,
          kinds: kind === undefined ? ["work", "clients", "docs", "projects"] : [kind],
          limit: limit + 1 - hits.length,
        },
        Math.max(0, at - named.length),
      ),
    );
    hits.push(
      ...found.hits.map((row) => ({
        kind: row.kind,
        key: row.key,
        title: row.title,
        snippet: row.snippet,
      })),
    );
  }
  const page = pageAt(hits, 0, limit);
  return {
    hits: page.rows,
    more: page.more,
    next: page.more ? String(at + limit) : null,
    material: MATERIAL,
  };
});
