import {
  KinChatError,
  KinMemberId,
  KinPersonId,
  type KinAttachment,
  type KinEngineNoteAddInput,
  type KinEngineNoteAuthor,
  type KinEngineNoteMention,
  type KinEngineNoteRemoveInput,
  type KinEngineNotesListInput,
  type KinEngineNotesListResult,
  type KinEngineNoteTalkInput,
  type KinEngineNoteTalkResult,
  type KinEngineRecordNote,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PendingUploadOwner } from "../../../assets/AttachmentUpload.ts";
import { KinAttachmentStore } from "../../chat/KinAttachmentStore.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { parseMentions, type MentionCandidate } from "../../chat/mentions.ts";
import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { sha256Hex } from "../../shortHash.ts";
import { topKind } from "../sight.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { kindWords, optionLabel } from "../service/words.ts";
import { SpaceEngine, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import type { Company } from "../types.ts";
import {
  decodeStoredFiles,
  decodeStoredMentionIds,
  ensureNotesSchema,
  findAttachmentRecord,
  findNoteById,
  insertNoteRow,
  listNoteRows,
  markNoteRemoved,
  type StoredNoteRow,
} from "./store.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

const PAGE_SIZE = 50;
const NOTE_PREFIX = "enote_";
const isChatError = Schema.is(KinChatError);
const notTheirs = new KinChatError({ reason: "not_found", message: "You can't open this." });
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});

const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space notes read or write failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const hashParts = (parts: ReadonlyArray<string>) => sha256Hex(parts.join("\n"));

const requestHashOf = (body: string, files: ReadonlyArray<KinAttachment>) =>
  hashParts([body, ...files.map((file) => `${file.id}:${file.name}`)]);

const noteIdOf = (orgId: string, recordId: string, authorId: string, requestId: string) =>
  `${NOTE_PREFIX}${hashParts([orgId, recordId, authorId, requestId]).slice(0, 24)}`;

export class SpaceNotes extends Context.Service<
  SpaceNotes,
  {
    readonly list: (
      people: People,
      input: KinEngineNotesListInput,
    ) => Answer<KinEngineNotesListResult>;
    readonly add: (
      people: People,
      input: KinEngineNoteAddInput,
      uploadOwner?: PendingUploadOwner,
    ) => Answer<KinEngineRecordNote>;
    readonly remove: (
      people: People,
      input: KinEngineNoteRemoveInput,
    ) => Answer<KinEngineRecordNote>;
    readonly talk: (
      people: People,
      input: KinEngineNoteTalkInput,
    ) => Answer<KinEngineNoteTalkResult>;
    readonly attachmentReadable: (people: People, attachmentId: string) => Effect.Effect<boolean>;
  }
>()("t3/kin/spaceEngine/notes/SpaceNotes") {}

export interface SpaceNotesDeps {
  readonly engine: SpaceEngine["Service"];
  readonly store: SpaceRecords["Service"];
  readonly sql: SqlClient.SqlClient;
  /** Absent where files are off, as for the chats. */
  readonly attachments: Option.Option<
    Pick<KinAttachmentStore["Service"], "claim" | "release" | "discardPending">
  >;
  readonly chatService: Pick<KinChatService["Service"], "createDirect" | "send">;
}

export const makeSpaceNotes = Effect.fn("SpaceNotes.make")(function* (deps: SpaceNotesDeps) {
  const { engine, store, sql, attachments, chatService } = deps;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  yield* ensureNotesSchema();

  const openRecord = Effect.fn("SpaceNotes.openRecord")(function* (
    people: People,
    orgId: KinOrgId,
    recordId: string,
  ) {
    const one = yield* engine.asker(people, orgId);
    const row = yield* store.record(one.org, one.who, recordId);
    if (row === undefined) return yield* notTheirs;
    const company = yield* store.company(one.org);
    return { one, row, company };
  });

  const requireNotPaused = (company: Company, kind: string) => {
    const pausedName = isPausedFor(company, kind);
    if (pausedName === undefined) return Effect.void;
    return Effect.fail(
      new KinChatError({
        reason: "not_allowed",
        message: `${pausedName} is paused, so nothing in it changes until an owner turns it back on.`,
      }),
    );
  };

  /** Active people who can open `recordId`, checked through the store's own viewer SQL. */
  const visiblePeople = Effect.fn("SpaceNotes.visiblePeople")(function* (
    orgId: KinOrgId,
    company: Company,
    kind: string,
    recordId: string,
  ) {
    const space = company.c.kinds[topKind(company.c, kind)]?.space;
    if (space === undefined) return [] as ReadonlyArray<KinEngineNoteMention>;
    const active = yield* sql<{
      id: string;
      name: string;
      handle: string | null;
      owner: number;
    }>`SELECT person_id AS id, display_name AS name, handle,
        CASE WHEN ${sql.literal(isOwnerLevelSql("kin_people"))} THEN 1 ELSE 0 END AS owner
      FROM kin_people
      WHERE org_id = ${orgId} AND removed_at IS NULL
      ORDER BY display_name, person_id`;
    const held = yield* store.held(orgId);
    const holdersInSpace = new Set(
      held.filter((entry) => entry.space === space).map((entry) => entry.person),
    );
    const result: Array<KinEngineNoteMention> = [];
    for (const person of active) {
      if (person.owner !== 1 && !holdersInSpace.has(person.id)) continue;
      if (person.owner !== 1) {
        const who = yield* store.who(orgId, { id: person.id, owner: false });
        const sees = yield* store.record(orgId, who, recordId);
        if (sees === undefined) continue;
      }
      const handle = person.handle?.trim() ?? "";
      result.push({
        personId: KinPersonId.make(person.id),
        name: person.name,
        ...(handle === "" ? {} : { handle }),
      });
    }
    return result;
  });

  const resolvePeopleMap = Effect.fn("SpaceNotes.resolvePeople")(function* (
    orgId: KinOrgId,
    ids: ReadonlyArray<string>,
  ) {
    const unique = [...new Set(ids)];
    if (unique.length === 0)
      return new Map<string, { readonly name: string; readonly handle: string | null }>();
    const rows = yield* sql<{ id: string; name: string; handle: string | null }>`
      SELECT person_id AS id, display_name AS name, handle FROM kin_people
        WHERE org_id = ${orgId} AND ${sql.in("person_id", unique)}
      UNION ALL
      SELECT agent_id AS id, display_name AS name, NULL AS handle FROM kin_agents
        WHERE org_id = ${orgId} AND ${sql.in("agent_id", unique)}`;
    return new Map(rows.map((row) => [row.id, { name: row.name, handle: row.handle }]));
  });

  const presentNotes = Effect.fn("SpaceNotes.present")(function* (
    one: SpaceAsker,
    rows: ReadonlyArray<StoredNoteRow>,
  ) {
    const ids: Array<string> = [];
    for (const row of rows) {
      ids.push(row.authorId);
      if (row.removedById !== null) ids.push(row.removedById);
      if (row.removedAt === null) ids.push(...decodeStoredMentionIds(row.mentionsJson));
    }
    const directory = yield* resolvePeopleMap(one.orgId, ids);
    const authorOf = (kind: "person" | "agent", id: string): KinEngineNoteAuthor => ({
      kind,
      id,
      name: directory.get(id)?.name ?? id,
    });
    return rows.map((row): KinEngineRecordNote => {
      const removed = row.removedAt !== null;
      const mentionIds = removed ? [] : decodeStoredMentionIds(row.mentionsJson);
      const mentions: Array<KinEngineNoteMention> = mentionIds.map((personId) => {
        const entry = directory.get(personId);
        const handle = entry?.handle?.trim() ?? "";
        return {
          personId: KinPersonId.make(personId),
          name: entry?.name ?? personId,
          ...(handle === "" ? {} : { handle }),
        };
      });
      const canRemove =
        !removed &&
        (one.who.owner || (row.authorKind === "person" && row.authorId === one.person.personId));
      return {
        noteId: row.noteId,
        recordId: row.recordId,
        seq: row.seq,
        author: authorOf(row.authorKind, row.authorId),
        body: removed ? "" : row.body,
        mentions,
        files: removed ? [] : decodeStoredFiles(row.filesJson),
        createdAt: row.createdAt,
        removed,
        ...(row.removedAt === null ? {} : { removedAt: row.removedAt }),
        ...(row.removedByKind === null || row.removedById === null
          ? {}
          : { removedBy: authorOf(row.removedByKind, row.removedById) }),
        canRemove,
      };
    });
  });

  const mentionCandidatesOf = (people: ReadonlyArray<KinEngineNoteMention>) => {
    const candidates: Array<MentionCandidate> = [];
    for (const person of people) {
      const memberId = KinMemberId.make(person.personId);
      candidates.push({ memberId, name: person.name });
      if (
        person.handle !== undefined &&
        person.handle.toLowerCase() !== person.name.toLowerCase()
      ) {
        candidates.push({ memberId, name: person.handle });
      }
    }
    return candidates;
  };

  const list = Effect.fn("SpaceNotes.list")(
    function* (people: People, input: KinEngineNotesListInput) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      const page = yield* listNoteRows(one.orgId, input.recordId, input.before, PAGE_SIZE);
      const notes = yield* presentNotes(one, page.rows);
      const mentionable = yield* visiblePeople(one.orgId, company, row.kind, input.recordId);
      const paused = isPausedFor(company, row.kind) !== undefined;
      return {
        recordId: input.recordId,
        notes,
        count: page.count,
        ...(page.next === undefined ? {} : { next: page.next }),
        mentionable,
        canPost: !paused,
      } satisfies KinEngineNotesListResult;
    },
    settled,
    withSql,
  );

  const add = Effect.fn("SpaceNotes.add")(
    function* (people: People, input: KinEngineNoteAddInput, uploadOwner?: PendingUploadOwner) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      yield* requireNotPaused(company, row.kind);
      const body = input.body.trim();
      const pendingFiles = input.files ?? [];
      if (body === "" && pendingFiles.length === 0) {
        return yield* new KinChatError({
          reason: "invalid_state",
          message: "Write a comment or attach a file.",
        });
      }
      const authorId = one.person.personId;
      const noteId = noteIdOf(one.orgId, input.recordId, authorId, input.requestId);
      const requestHash = requestHashOf(body, pendingFiles);
      const existing = yield* findNoteById(one.orgId, noteId);
      if (existing !== undefined) {
        if (existing.requestHash !== requestHash || existing.recordId !== input.recordId) {
          return yield* new KinChatError({
            reason: "not_allowed",
            message: "That request already saved a different comment.",
          });
        }
        if (pendingFiles.length > 0 && Option.isSome(attachments))
          yield* attachments.value.discardPending(pendingFiles);
        const [presented] = yield* presentNotes(one, [existing]);
        return presented!;
      }

      const mentionable = yield* visiblePeople(one.orgId, company, row.kind, input.recordId);
      const mentionIds =
        body.includes("@") && mentionable.length > 0
          ? parseMentions(body, mentionCandidatesOf(mentionable)).map(String)
          : [];

      const claimed =
        pendingFiles.length === 0
          ? undefined
          : uploadOwner === undefined
            ? yield* new KinChatError({
                reason: "not_allowed",
                message: "Sign in to attach files.",
              })
            : Option.isNone(attachments)
              ? yield* new KinChatError({
                  reason: "unavailable",
                  message: "Files can't be attached here.",
                })
              : yield* attachments.value.claim(pendingFiles, uploadOwner);

      const now = yield* Clock.currentTimeMillis;
      const saved = yield* sql
        .withTransaction(
          insertNoteRow({
            orgId: one.orgId,
            noteId,
            recordId: input.recordId,
            authorKind: "person",
            authorId,
            body,
            mentions: mentionIds,
            files: claimed?.attachments ?? [],
            requestHash,
            createdAt: now,
          }),
        )
        .pipe(
          Effect.onError(() =>
            claimed === undefined || Option.isNone(attachments)
              ? Effect.void
              : attachments.value.release(claimed),
          ),
        );
      const [presented] = yield* presentNotes(one, [saved]);
      return presented!;
    },
    settled,
    withSql,
  );

  const remove = Effect.fn("SpaceNotes.remove")(
    function* (people: People, input: KinEngineNoteRemoveInput) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      yield* requireNotPaused(company, row.kind);
      const existing = yield* findNoteById(one.orgId, input.noteId);
      if (existing === undefined || existing.recordId !== input.recordId) {
        return yield* notTheirs;
      }
      const allowed =
        one.who.owner ||
        (existing.authorKind === "person" && existing.authorId === one.person.personId);
      if (!allowed) {
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "You can only remove your own comments.",
        });
      }
      const now = yield* Clock.currentTimeMillis;
      const updated = yield* markNoteRemoved({
        orgId: one.orgId,
        noteId: input.noteId,
        removedAt: now,
        removedByKind: "person",
        removedById: one.person.personId,
      });
      const [presented] = yield* presentNotes(one, [updated ?? existing]);
      return presented!;
    },
    settled,
    withSql,
  );

  const talk = Effect.fn("SpaceNotes.talk")(
    function* (people: People, input: KinEngineNoteTalkInput) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      const kindDef = company.c.kinds[row.kind];
      const spaceId = kindDef?.space ?? "";
      const outline = outlinesFor(company).find((entry) => entry.space === spaceId);
      const spaceName = outline?.name ?? spaceId;
      const kindWord = kindWords(row.kind, kindDef?.d).one;
      const titles = yield* store.titles(one.org, one.who, [row.id]);
      const title = titles.get(row.id)?.trim() || row.id;
      const stage = row.stage === null ? undefined : optionLabel(row.stage, kindDef?.d);

      // Direct chat creation enforces agent reachability and retirement checks.
      const chat = yield* chatService.createDirect(one.person, {
        orgId: one.orgId,
        agentId: input.agentId,
      });

      const userMessage = input.message?.trim() ?? "";
      const shouldSend = userMessage !== "" || input.requestId !== undefined;
      if (shouldSend) {
        const contextLines = [
          `Record: ${title} (${row.id})`,
          `Space: ${spaceName} (${spaceId}) · ${kindWord}`,
          ...(stage === undefined ? [] : [`Stage: ${stage}`]),
        ].join("\n");
        const prompt =
          userMessage === ""
            ? `Let's talk through this ${kindWord.toLowerCase()}.\n\n${contextLines}`
            : `${contextLines}\n\n${userMessage}`;
        const clientMessageId =
          input.requestId ??
          `enote-talk-${hashParts([one.orgId, row.id, input.agentId, String(yield* Clock.currentTimeMillis)]).slice(0, 20)}`;
        yield* chatService.send(one.person, {
          chatId: chat.chatId,
          clientMessageId,
          body: prompt,
        });
      }
      return {
        chatId: chat.chatId,
        space: spaceId,
        kind: row.kind,
        recordId: row.id,
        title,
        sent: shouldSend,
      } satisfies KinEngineNoteTalkResult;
    },
    settled,
    withSql,
  );

  const attachmentReadable = Effect.fn("SpaceNotes.attachmentReadable")(
    function* (people: People, attachmentId: string) {
      if (people.length === 0) return false;
      const found = yield* findAttachmentRecord(attachmentId);
      if (found === undefined) return false;
      const person = people.find((entry) => entry.orgId === found.orgId);
      if (person === undefined) return false;
      const one = yield* engine.asker([person], found.orgId);
      const row = yield* store.record(one.org, one.who, found.recordId);
      return row !== undefined;
    },
    withSql,
    Effect.orElseSucceed(() => false),
  );

  return SpaceNotes.of({ list, add, remove, talk, attachmentReadable });
});

const make = Effect.gen(function* () {
  return yield* makeSpaceNotes({
    engine: yield* SpaceEngine,
    store: yield* SpaceRecords,
    sql: yield* SqlClient.SqlClient,
    attachments: yield* Effect.serviceOption(KinAttachmentStore),
    chatService: yield* KinChatService,
  });
});

export const layer = Layer.effect(SpaceNotes, make);
