import {
  type AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonLevel } from "@t3tools/contracts/avalonLead";
import type {
  AvalonLevelsGetInput,
  AvalonLevelsRestoreInput,
  AvalonLevelsSetInput,
  AvalonLevelsView,
} from "@t3tools/contracts/avalonLevels";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { holdsSql } from "../people/handoverRows.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonLevels from "../lead/AvalonLevels.ts";
import { iso } from "../dayText.ts";

type Lead = { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId };

export class AvalonLevelControl extends Context.Service<
  AvalonLevelControl,
  {
    readonly view: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonLevelsGetInput,
    ) => Effect.Effect<AvalonLevelsView, AvalonChatError>;
    readonly restore: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonLevelsRestoreInput,
    ) => Effect.Effect<AvalonLevelsView, AvalonChatError>;
    readonly lower: (
      people: ReadonlyArray<PersonIdentity>,
      input: AvalonLevelsSetInput,
    ) => Effect.Effect<AvalonLevelsView, AvalonChatError>;
  }
>()("t3/avalon/levels/LevelControl/AvalonLevelControl") {}

const decodeLevel = Schema.decodeUnknownEffect(AvalonLevel);

const refused = (reason: AvalonChatError["reason"], message: string) =>
  new AvalonChatError({ reason, message });
const notAllowed = refused("not_allowed", "Only the agent's owner can change what it may do.");
const notFound = refused("not_found", "Avalon Flow record not found.");
const unavailable = refused("unavailable", "Avalon Flow is unavailable.");
const LEVEL_REFUSALS: Record<AvalonLevels.AvalonLevelRefused["reason"], AvalonChatError> = {
  not_a_lead: notFound,
  not_found: notFound,
  conflict: refused("invalid_state", "The agent's permission changed meanwhile; try again."),
  invalid_level: refused(
    "invalid_state",
    "Lower goes down; raise goes up, and a chat at most back to the agent's own.",
  ),
};

const isAvalonChatError = Schema.is(AvalonChatError);
const isLevelRefused = Schema.is(AvalonLevels.AvalonLevelRefused);
const toChatError = (error: unknown) =>
  isAvalonChatError(error)
    ? Effect.fail(error)
    : isLevelRefused(error)
      ? Effect.fail(LEVEL_REFUSALS[error.reason])
      : Effect.logWarning("Avalon levels failed", error).pipe(
          Effect.andThen(Effect.fail(unavailable)),
        );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const withSql = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, SqlClient.SqlClient, sql);
  const run = <A>(operation: string, effect: Effect.Effect<A, SqlError.SqlError>) =>
    effect.pipe(Effect.mapError(toPersistenceSqlError(operation)));

  /** Refuse callers without agent access. Only the active lead owner can also restore a cap. */
  const checkAccess = Effect.fn("AvalonLevelControl.checkAccess")(function* (
    people: ReadonlyArray<PersonIdentity>,
    lead: Lead,
  ) {
    const person = people.find((candidate) => candidate.orgId === lead.orgId);
    if (person === undefined) return yield* notFound;
    const rows = yield* run(
      "AvalonLevelControl.checkAccess",
      sql<{ owns: number }>`SELECT a.owner_person_id = p2.person_id AS owns FROM avalon_leads l
        JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        JOIN avalon_people p ON p.org_id = a.org_id AND p.person_id = a.owner_person_id
        JOIN avalon_people p2 ON p2.org_id = l.org_id AND p2.person_id = ${person.personId}
        WHERE l.org_id = ${lead.orgId} AND l.agent_id = ${lead.agentId}
          AND a.role = 'lead' AND a.retired_at IS NULL AND p2.removed_at IS NULL
          AND (a.owner_person_id = ${person.personId}
            OR ${sql.literal(holdsSql("l.org_id", "p2.person_id", "agents"))})
        ORDER BY l.agent_id`,
    );
    if (rows[0] === undefined) return yield* notAllowed;
    return rows[0].owns === 1;
  });

  const leadRow = Effect.fn("AvalonLevelControl.leadRow")(function* (lead: Lead) {
    const [row] = yield* run(
      "AvalonLevelControl.leadRow",
      sql<{ level: string; since: number; ownerChatId: string }>`
        SELECT level, level_since AS since, owner_chat_id AS "ownerChatId" FROM avalon_leads
        WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId} ORDER BY agent_id`,
    );
    if (row === undefined) return yield* notFound;
    return row;
  });

  /** The agent's owner sees every chat with a level of its own; anyone else only chats they are in. */
  const view = Effect.fn("AvalonLevelControl.view")(function* (
    people: ReadonlyArray<PersonIdentity>,
    lead: Lead,
    canRestore: boolean,
  ) {
    const row = yield* leadRow(lead);
    const level = yield* decodeLevel(row.level);
    const reader = people.find((person) => person.orgId === lead.orgId)?.personId ?? "";
    const mine = new Set(
      canRestore
        ? []
        : (yield* run(
            "AvalonLevelControl.readerChats",
            sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_chat_members
              WHERE org_id = ${lead.orgId} AND principal_kind = 'person' AND person_id = ${reader}
                AND left_at IS NULL ORDER BY chat_id`,
          )).map((chat) => chat.chatId),
    );
    const shown = (chatId: string) => canRestore || mine.has(chatId);
    const chats = yield* run(
      "AvalonLevelControl.chatLevels",
      sql<{ chatId: string; level: string; since: number }>`
        SELECT chat_id AS "chatId", level, level_since AS since FROM avalon_chat_levels
        WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}
        ORDER BY chat_id`,
    );
    // The owner's DM works at L2 without a row of its own; show it when that is above the lead.
    const dmChatId = AvalonChatId.make(row.ownerChatId);
    const dmLevel = chats.some((chat) => chat.chatId === row.ownerChatId)
      ? undefined
      : yield* withSql(AvalonLevels.effectiveLevel({ ...lead, chatId: dmChatId })).pipe(
          Effect.catchTags({ AvalonLevelRefused: () => Effect.undefined }),
        );
    return {
      orgId: lead.orgId,
      agentId: lead.agentId,
      level,
      levelSince: iso(row.since),
      chats: [
        ...(yield* Effect.forEach(
          chats.filter((chat) => shown(chat.chatId)),
          (chat) =>
            decodeLevel(chat.level).pipe(
              Effect.map((chatLevel) => ({
                chatId: AvalonChatId.make(chat.chatId),
                level: chatLevel,
                levelSince: iso(chat.since),
              })),
            ),
        )),
        ...(dmLevel === undefined || dmLevel === level || !shown(dmChatId)
          ? []
          : [{ chatId: dmChatId, level: dmLevel, levelSince: iso(row.since) }]),
      ],
      canRestore,
      pendingRaises: [],
    } satisfies AvalonLevelsView;
  });

  return AvalonLevelControl.of({
    view: Effect.fn("AvalonLevelControl.get")(function* (people, input) {
      return yield* view(people, input, yield* checkAccess(people, input));
    }, Effect.catch(toChatError)),

    restore: Effect.fn("AvalonLevelControl.restore")(function* (people, input) {
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          if (!(yield* checkAccess(people, input))) return yield* notAllowed;
          yield* withSql(AvalonLevels.restore(input));
          return yield* view(people, input, true);
        }),
      );
    }, Effect.catch(toChatError)),

    lower: Effect.fn("AvalonLevelControl.lower")(function* (people, input) {
      const canRestore = yield* checkAccess(people, input);
      yield* withSql(AvalonLevels.lower(input));
      return yield* view(people, input, canRestore);
    }, Effect.catch(toChatError)),
  });
});

export const layer = Layer.effect(AvalonLevelControl, make);
