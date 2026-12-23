import {
  AvalonChatError,
  AvalonMemberId,
  AvalonPersonId,
  type AvalonAttachment,
  type AvalonEngineNoteAddInput,
  type AvalonEngineNoteAuthor,
  type AvalonEngineNoteMention,
  type AvalonEngineNoteRemoveInput,
  type AvalonEngineNotesListInput,
  type AvalonEngineNotesListResult,
  type AvalonEngineNoteTalkInput,
  type AvalonEngineNoteTalkResult,
  type AvalonEngineRecordNote,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import type { PendingUploadOwner } from "../../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../../chat/AvalonAttachmentStore.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import type { NamedKey } from "../../chat/messageLinks.ts";
import { parseMentions, type MentionCandidate } from "../../chat/mentions.ts";
import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { noticeHolder } from "../../pulse/holderNotice.ts";
import { sha256Hex, shortHash } from "../../shortHash.ts";
import { peopleWhoSee } from "../live/sight.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/lists.ts";
import { kindWords } from "../service/words.ts";
import { SpaceEngine, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { openViewer } from "../store/viewer.ts";
import type { Company } from "../types.ts";
import { carrier } from "../waits/tell.ts";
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
import { settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

const PAGE_SIZE = 50;
const NOTE_PREFIX = "enote_";
const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });

const settled = settledAs("Space notes read or write failed");

const hashParts = (parts: ReadonlyArray<string>) => sha256Hex(parts.join("\n"));

const requestHashOf = (body: string, files: ReadonlyArray<AvalonAttachment>) =>
  hashParts([body, ...files.map((file) => `${file.id}:${file.name}`)]);

const noteIdOf = (orgId: string, recordId: string, authorId: string, requestId: string) =>
  `${NOTE_PREFIX}${hashParts([orgId, recordId, authorId, requestId]).slice(0, 24)}`;

export class SpaceNotes extends Context.Service<
  SpaceNotes,
  {
    readonly list: (
      people: People,
      input: AvalonEngineNotesListInput,
    ) => Answer<AvalonEngineNotesListResult>;
    readonly add: (
      people: People,
      input: AvalonEngineNoteAddInput,
      uploadOwner?: PendingUploadOwner,
    ) => Answer<AvalonEngineRecordNote>;
    readonly remove: (
      people: People,
      input: AvalonEngineNoteRemoveInput,
    ) => Answer<AvalonEngineRecordNote>;
    readonly talk: (
      people: People,
      input: AvalonEngineNoteTalkInput,
    ) => Answer<AvalonEngineNoteTalkResult>;
    readonly attachmentReadable: (people: People, attachmentId: string) => Effect.Effect<boolean>;
  }
>()("t3/avalon/spaceEngine/notes/SpaceNotes") {}

export interface SpaceNotesDeps {
  readonly engine: SpaceEngine["Service"];
  readonly store: SpaceRecords["Service"];
  readonly sql: SqlClient.SqlClient;
  /** Absent where files are off, as for the chats. */
  readonly attachments: Option.Option<
    Pick<AvalonAttachmentStore["Service"], "claim" | "release" | "discardPending">
  >;
  readonly chatService: Pick<AvalonChatService["Service"], "createDirect" | "send">;
  /** Tells one person something in their own chat, once for each key. */
  readonly tell: (notice: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly body: string;
    readonly names: ReadonlyArray<NamedKey>;
    readonly key: string;
  }) => Effect.Effect<void, SqlError, SqlClient.SqlClient>;
}

export const makeSpaceNotes = Effect.fn("SpaceNotes.make")(function* (deps: SpaceNotesDeps) {
  const { engine, store, sql, attachments, chatService, tell } = deps;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  yield* ensureNotesSchema();
  const posting = yield* KeyedLock.make<string>();

  const openRecord = Effect.fn("SpaceNotes.openRecord")(function* (
    people: People,
    orgId: AvalonOrgId,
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
      new AvalonChatError({
        reason: "not_allowed",
        message: `${pausedName} is paused, so nothing in it changes until an owner turns it back on.`,
      }),
    );
  };

  /** Who a comment here can name: the same people "Who can see this" lists. */
  const mentionableOn = Effect.fnUntraced(function* (
    one: SpaceAsker,
    company: Company,
    recordId: string,
  ) {
    return (yield* peopleWhoSee(one, company.c, recordId)).map(
      ({ id, name, handle }): AvalonEngineNoteMention => ({
        personId: AvalonPersonId.make(id),
        name,
        ...(handle === "" ? {} : { handle }),
      }),
    );
  });

  const resolvePeopleMap = Effect.fn("SpaceNotes.resolvePeople")(function* (
    orgId: AvalonOrgId,
    ids: ReadonlyArray<string>,
  ) {
    const unique = [...new Set(ids)];
    if (unique.length === 0)
      return new Map<string, { readonly name: string; readonly handle: string | null }>();
    const rows = yield* sql<{ id: string; name: string; handle: string | null }>`
      SELECT person_id AS id, display_name AS name, handle FROM avalon_people
        WHERE org_id = ${orgId} AND ${sql.in("person_id", unique)}
      UNION ALL
      SELECT agent_id AS id, display_name AS name, NULL AS handle FROM avalon_agents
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
    const authorOf = (kind: "person" | "agent", id: string): AvalonEngineNoteAuthor => ({
      kind,
      id,
      name: directory.get(id)?.name ?? id,
    });
    return rows.map((row): AvalonEngineRecordNote => {
      const removed = row.removedAt !== null;
      const mentionIds = removed ? [] : decodeStoredMentionIds(row.mentionsJson);
      const mentions: Array<AvalonEngineNoteMention> = mentionIds.map((personId) => {
        const entry = directory.get(personId);
        const handle = entry?.handle?.trim() ?? "";
        return {
          personId: AvalonPersonId.make(personId),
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

  const mentionCandidatesOf = (people: ReadonlyArray<AvalonEngineNoteMention>) => {
    const candidates: Array<MentionCandidate> = [];
    for (const person of people) {
      const memberId = AvalonMemberId.make(person.personId);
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
    function* (people: People, input: AvalonEngineNotesListInput) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      const page = yield* listNoteRows(one.orgId, input.recordId, input.before, PAGE_SIZE);
      const notes = yield* presentNotes(one, page.rows);
      const mentionable = yield* mentionableOn(one, company, input.recordId);
      const paused = isPausedFor(company, row.kind) !== undefined;
      return {
        recordId: input.recordId,
        notes,
        count: page.count,
        ...(page.next === undefined ? {} : { next: page.next }),
        mentionable,
        canPost: !paused,
      } satisfies AvalonEngineNotesListResult;
    },
    settled,
    withSql,
  );

  const post = Effect.fn("SpaceNotes.post")(function* (
    one: SpaceAsker,
    company: Company,
    noteId: string,
    input: AvalonEngineNoteAddInput,
    uploadOwner: PendingUploadOwner | undefined,
  ) {
    const body = input.body.trim();
    const pendingFiles = input.files ?? [];
    const requestHash = requestHashOf(body, pendingFiles);
    const existing = yield* findNoteById(one.orgId, noteId);
    if (existing !== undefined) {
      if (existing.requestHash !== requestHash) {
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "That request already saved a different comment.",
        });
      }
      if (pendingFiles.length > 0 && Option.isSome(attachments))
        yield* attachments.value.discardPending(pendingFiles);
      return existing;
    }

    const mentions = body.includes("@")
      ? parseMentions(
          body,
          mentionCandidatesOf(yield* mentionableOn(one, company, input.recordId)),
        ).map(String)
      : [];

    const claimed =
      pendingFiles.length === 0
        ? undefined
        : uploadOwner === undefined
          ? yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Sign in to attach files.",
            })
          : Option.isNone(attachments)
            ? yield* new AvalonChatError({
                reason: "unavailable",
                message: "Files can't be attached here.",
              })
            : yield* attachments.value.claim(pendingFiles, uploadOwner);

    const createdAt = yield* Clock.currentTimeMillis;
    return yield* sql
      .withTransaction(
        insertNoteRow({
          orgId: one.orgId,
          noteId,
          recordId: input.recordId,
          authorKind: "person",
          authorId: one.person.personId,
          body,
          mentions,
          files: claimed?.attachments ?? [],
          requestHash,
          createdAt,
        }),
      )
      .pipe(
        Effect.onError(() =>
          claimed === undefined || Option.isNone(attachments)
            ? Effect.void
            : attachments.value.release(claimed),
        ),
      );
  });

  /** Says who named them and on what, as they may read it. Not the comment's words: agents read that chat. */
  const tellNamed = Effect.fn("SpaceNotes.tellNamed")(function* (
    company: Company,
    kind: string,
    note: AvalonEngineRecordNote,
    orgId: AvalonOrgId,
  ) {
    const named = note.mentions.filter((one) => one.personId !== note.author.id);
    if (named.length === 0) return;
    const owners = yield* ownerLevelPeople(orgId);
    const space = outlinesFor(company).find((outline) => outline.kinds.includes(kind));
    for (const { personId } of named) {
      const who = yield* store.who(orgId, { id: personId, owner: owners.has(personId) });
      const title = (yield* store.titles(orgId, who, [note.recordId])).get(note.recordId)?.trim();
      const on = title || kindWords(kind, company.c.kinds[kind]?.d).one;
      const body = `${note.author.name} named you in a comment on ${on}${space === undefined ? "" : ` (${space.name})`}.`;
      yield* tell({
        orgId,
        personId,
        body,
        names: title ? [{ text: title, key: note.recordId }] : [],
        key: note.noteId,
      });
    }
  });

  const add = Effect.fn("SpaceNotes.add")(
    function* (people: People, input: AvalonEngineNoteAddInput, uploadOwner?: PendingUploadOwner) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      yield* requireNotPaused(company, row.kind);
      if (input.body.trim() === "" && (input.files ?? []).length === 0) {
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Write a comment or attach a file.",
        });
      }
      const noteId = noteIdOf(one.orgId, input.recordId, one.person.personId, input.requestId);
      // Files are claimed before the row is there to find, so a repeat waits for the first.
      const saved = yield* posting.withLock(noteId, post(one, company, noteId, input, uploadOwner));
      const [presented] = yield* presentNotes(one, [saved]);
      // The comment is saved by now, whatever becomes of telling.
      yield* tellNamed(company, row.kind, presented!, one.orgId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't tell who a comment names", { cause }),
        ),
      );
      return presented!;
    },
    settled,
    withSql,
  );

  const remove = Effect.fn("SpaceNotes.remove")(
    function* (people: People, input: AvalonEngineNoteRemoveInput) {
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
        return yield* new AvalonChatError({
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
    function* (people: People, input: AvalonEngineNoteTalkInput) {
      const { one, row, company } = yield* openRecord(people, input.orgId, input.recordId);
      const kindDef = company.c.kinds[row.kind];
      const spaceId = kindDef?.space ?? "";
      const kindWord = kindWords(row.kind, kindDef?.d).one;
      const viewer = yield* openViewer(one, company);
      const title = (yield* viewer.titles([row.id])).get(row.id)?.trim() || row.id;

      // Direct chat creation enforces agent reachability and retirement checks.
      const chat = yield* chatService.createDirect(one.person, {
        orgId: one.orgId,
        agentId: input.agentId,
      });

      const userMessage = input.message?.trim() ?? "";
      // Sent as this person's own words, so nothing anyone else wrote may be in it. The agent opens
      // the record itself, with what this person may see.
      const about = `this ${kindWord.toLowerCase()} (${row.id})`;
      yield* chatService.send(one.person, {
        chatId: chat.chatId,
        clientMessageId: input.requestId,
        body:
          userMessage === "" ? `Let's talk through ${about}.` : `About ${about}:\n\n${userMessage}`,
      });
      return {
        chatId: chat.chatId,
        space: spaceId,
        kind: row.kind,
        recordId: row.id,
        title,
      } satisfies AvalonEngineNoteTalkResult;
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
  const chats = yield* AvalonChatService;
  return yield* makeSpaceNotes({
    engine: yield* SpaceEngine,
    store: yield* SpaceRecords,
    sql: yield* SqlClient.SqlClient,
    attachments: yield* Effect.serviceOption(AvalonAttachmentStore),
    chatService: chats,
    tell: Effect.fnUntraced(function* ({ orgId, personId, body, names, key }) {
      const by = yield* carrier(orgId);
      if (by === undefined) return;
      yield* noticeHolder({
        orgId,
        personId,
        agentId: by.agentId,
        body,
        names,
        key: shortHash(["engine-note", orgId, personId, key].join("\0"), 32),
      }).pipe(Effect.provideService(AvalonChatService, chats));
    }),
  });
});

export const layer = Layer.effect(SpaceNotes, make);
