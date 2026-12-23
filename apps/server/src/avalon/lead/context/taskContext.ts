import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { markShown } from "../../spaceEngine/build/outside.ts";
import { resolveRecordForViewer, recordTitle, whoFor } from "../../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../../spaceEngine/service/SpaceRecords.ts";
import { EVERYTHING } from "../../spaceEngine/waits/query.ts";
import { sensitiveShown } from "../../work/sensitiveReads.ts";
import { turnPeople } from "../Audience.ts";
import { quote } from "../quote.ts";
import {
  LEAD_CONTEXT_SCOPES,
  partEntry,
  readFailed,
  sharedPart,
  type LeadContextProvider,
} from "./types.ts";

const FACTS_SHOWN = 20;

/** The Space record this chat is about, with only the facts everyone behind the turn may read. */
export const taskContext: LeadContextProvider = {
  id: "chat.task",
  priority: 235,
  requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.liveTurn],
  entries: Effect.fnUntraced(function* (ctx) {
    const chat = ctx.laneChat;
    if (
      chat == null ||
      chat.taskRecordId === null ||
      chat.archivedAt !== null ||
      chat.chatId !== ctx.lane?.chatId
    )
      return [];
    const recordId = chat.taskRecordId;
    const { orgId, clip } = ctx;
    const block = yield* Effect.gen(function* () {
      const behind = ctx.ownerOnly ? undefined : yield* turnPeople(ctx.input);
      if (!ctx.ownerOnly && behind === undefined) return null;
      const people = behind?.people ?? [];
      const readers =
        people.length === 0
          ? [EVERYTHING]
          : yield* Effect.forEach(people, (personId) => whoFor(orgId, personId));
      const views = yield* Effect.forEach(readers, (who) =>
        resolveRecordForViewer(orgId, who, recordId),
      );
      const [first, ...others] = views;
      if (first === undefined || others.some((view) => view === undefined)) return null;
      const cells = Object.fromEntries(
        Object.entries(first.row.cells).filter(([name]) =>
          views.every((view) => view !== undefined && name in view.row.cells),
        ),
      );
      const facts = Object.values(first.cKind.fields).flatMap((field) => {
        const value = cells[field.name];
        if (value === null || value === undefined || value === "") return [];
        return [[field.name, typeof value === "string" ? clip(value, 600) : value] as const];
      });
      const turn = { orgId, wakeupId: ctx.input.wakeupId };
      yield* sensitiveShown(turn);
      const store = yield* spaceStore();
      for (const who of readers) yield* markShown(turn, store, who, [first.id]);
      return quote("Record this chat is about", {
        id: first.id,
        title: clip(recordTitle(first.cKind, { id: first.id, cells }), 200),
        space: first.space,
        kind: first.kind,
        facts: Object.fromEntries(facts.slice(0, FACTS_SHOWN)),
        ...(facts.length > FACTS_SHOWN ? { factsNotShown: facts.length - FACTS_SHOWN } : {}),
      });
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, ctx.sql),
      Effect.catch(readFailed("Avalon chat record unavailable")),
    );
    return block === null ? [] : [partEntry(sharedPart("message", block))];
  }),
};
