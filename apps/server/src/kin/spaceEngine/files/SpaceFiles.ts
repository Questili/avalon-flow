import {
  type KinAttachment,
  KinChatError,
  type KinEngineActInput,
  type KinEngineActResult,
  type KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { resolveAttachmentPathById } from "../../../attachmentStore.ts";
import type { PendingUploadOwner } from "../../../assets/AttachmentUpload.ts";
import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { KinAttachmentStore } from "../../chat/KinAttachmentStore.ts";
import { type FilesActor, KinFiles } from "../../files/KinFiles.ts";
import { checkName, fileNameOf } from "../../files/names.ts";
import { kindOfId } from "../engine.ts";
import { type SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { settledAs } from "../settled.ts";
import { FROM_ATTACHMENT, FROM_PRINT } from "../store/held.ts";
import type { Cmd, Company, Outcome, Who } from "../types.ts";
import { spaceFolder } from "./adopt.ts";
import { type FileCmd, spacesFor, withFiles } from "./fileCommands.ts";

type People = ReadonlyArray<PersonIdentity>;

/** A file on its way onto a record: the commands name it by `key` until Files has given it an id. */
export type NewFile = {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  /** Its bytes, the chat file or upload that holds them, or the file on this host that does. */
  readonly from:
    | { readonly attachment: string }
    | { readonly bytes: Uint8Array }
    | { readonly path: string };
};

type Filing<T extends FileCmd> = {
  readonly orgId: KinOrgId;
  readonly actor: FilesActor;
  readonly company: Company;
  readonly commands: ReadonlyArray<T>;
  readonly files: ReadonlyArray<NewFile>;
  /** Inside a card's tap, whose transaction must not wait for Files. */
  readonly tapped: boolean;
  /** The mark of where their bytes came from, when that is outside the company. */
  readonly outside?: string;
};

/** What an agent does for one person: in its own turn, or by that person's tap on its card. */
export type AgentAct = {
  readonly orgId: KinOrgId;
  readonly who: Who;
  readonly turn: { readonly agentId: string; readonly wakeupId: string };
  readonly commands: ReadonlyArray<Cmd>;
  readonly files: ReadonlyArray<NewFile>;
  readonly requestId: string;
  readonly via: string;
  readonly tapped: boolean;
};

/** What someone holding a link does, with the files they sent along. */
export type OutsideAct = {
  readonly orgId: KinOrgId;
  readonly who: Who;
  readonly commands: ReadonlyArray<Cmd>;
  readonly files: ReadonlyArray<NewFile>;
  readonly requestId: string;
  readonly via: string;
  /** The mark on every word and file of it. */
  readonly outside: string;
  /** Asked again in the transaction that saves it, so nothing is saved once the link is over. */
  readonly still: Effect.Effect<boolean, SqlError, SqlClient.SqlClient>;
};

/** Undoes the filing of files whose write was refused, and carries that answer out. */
class NotWritten extends Schema.TaggedError<NotWritten>()("SpaceFiles.NotWritten", {
  answer: Schema.Unknown,
}) {}

const isNotWritten = Schema.is(NotWritten);
const gone = (name: string) =>
  new KinChatError({ reason: "not_found", message: `“${name}” is no longer here to add.` });
const settled = settledAs("A Space's file didn't save", "The file didn't save. Try again.");

/** Puts new files on records: into the Space's folder in Files and onto the record, or neither. */
export class SpaceFiles extends Context.Service<
  SpaceFiles,
  {
    /** `SpaceEngine.act` with uploads: each named by its upload id in a file field. */
    readonly act: (
      people: People,
      input: KinEngineActInput,
      uploader: PendingUploadOwner | undefined,
    ) => Effect.Effect<KinEngineActResult, KinChatError>;
    /** An agent's act, whose new files keep the mark of what its turn read outside the company. */
    readonly agentAct: (ask: AgentAct) => Effect.Effect<Outcome, KinChatError>;
    /** The act of someone outside, whose words and files are all marked as theirs. */
    readonly outsideAct: (
      ask: OutsideAct,
    ) => Effect.Effect<Outcome | { readonly gone: true }, KinChatError>;
    /**
     * Keeps a record's PDF in the field that asks for it: one file for each record and field, with
     * a new version each time it is printed. False when it isn't theirs to save, or the field holds
     * a file someone put there.
     */
    readonly keepPrint: (
      asker: SpaceAsker,
      company: Company,
      print: {
        readonly id: string;
        readonly field: string;
        readonly name: string;
        readonly bytes: Uint8Array;
      },
    ) => Effect.Effect<boolean, KinChatError>;
  }
>()("t3/kin/spaceEngine/files/SpaceFiles") {}

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const fs = yield* FileSystem.FileSystem;
  const files = yield* KinFiles;
  const records = yield* SpaceRecords;
  const store = yield* Effect.serviceOption(KinAttachmentStore);
  const sql = yield* SqlClient.SqlClient;
  const { own } = files;

  /** What a request sent before already filed, for the same person sending it again. */
  const filedBefore = Effect.fn("SpaceFiles.before")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
    keys: ReadonlyArray<string>,
  ) {
    if (keys.length === 0) return new Map<string, string>();
    // oxlint-disable-next-line t3code/kin-file-reads -- the ids this same person's upload was filed under.
    const rows = yield* sql<{ id: string; key: string }>`SELECT f.file_id AS id,
        substr(f.source_key, ${FROM_ATTACHMENT.length + 1}) AS key
      FROM kin_files f WHERE f.org_id = ${orgId}
        AND f.source_key IN ${sql.in(keys.map((key) => `${FROM_ATTACHMENT}${key}`))}
        AND EXISTS (SELECT 1 FROM kin_file_changes h WHERE h.org_id = f.org_id
          AND h.file_id = f.file_id AND h.op = 'make' AND h.actor_id = ${personId})`;
    return new Map(rows.map((row) => [row.key, row.id]));
  });
  /** These bytes in a file of their own, for as long as this runs. */
  const written = Effect.fnUntraced(function* (bytes: Uint8Array) {
    const path = yield* fs.makeTempFileScoped({ prefix: "kin-space-file-" });
    yield* fs.writeFile(path, bytes);
    return path;
  });
  const kept = Effect.fnUntraced(function* (orgId: KinOrgId, file: NewFile) {
    const { from } = file;
    const path =
      "bytes" in from
        ? yield* written(from.bytes)
        : "path" in from
          ? from.path
          : resolveAttachmentPathById({
              attachmentsDir: own.roots.attachmentsDir,
              attachmentId: from.attachment,
            });
    if (path === null) return yield* gone(file.name);
    return { file, content: yield* own.keepStoreFile(orgId, path) };
  });

  /**
   * Files these and runs `write` with the commands that name them as Files does. When `write`
   * didn't save, nothing is left in Files either.
   */
  const put = Effect.fn("SpaceFiles.put")(function* <T extends FileCmd, A, E, R>(
    ask: Filing<T>,
    write: (commands: ReadonlyArray<T>, made: ReadonlySet<string>) => Effect.Effect<A, E, R>,
    saved: (answer: A) => boolean,
  ) {
    const { orgId, company, commands, actor } = ask;
    const spaces = spacesFor(company.c, commands, new Set(ask.files.map((one) => one.key)));
    const filing = Effect.gen(function* () {
      const ready = yield* Effect.forEach(
        ask.files.filter((one) => spaces.has(one.key)),
        (file) => kept(orgId, file),
      );
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const ids = new Map<string, string>();
          const batch = own.newBatch();
          for (const { file, content } of ready) {
            const sourceKey = `${FROM_ATTACHMENT}${file.key}`;
            // An agent's key is its turn's own, and one from outside its page's, so one filed under it
            // before is the same call again.
            const [before] =
              actor._tag !== "person"
                ? yield* own.rowsBy(sql`f.org_id = ${orgId} AND f.source_key = ${sourceKey}`)
                : [];
            const name = checkName(file.name);
            const id =
              before?.fileId ??
              (yield* own.addFile(
                orgId,
                actor,
                batch,
                yield* spaceFolder(own, orgId, company, spaces.get(file.key)!),
                typeof name === "string" ? name : fileNameOf(file.name, ""),
                content,
                {
                  mimeType: file.mimeType,
                  sourceKey,
                  ...(ask.outside === undefined ? {} : { untrusted: true, outside: ask.outside }),
                },
                true,
              ));
            ids.set(file.key, id);
          }
          const answer = yield* write(withFiles(company.c, commands, ids), new Set(ids.values()));
          return saved(answer) ? answer : yield* new NotWritten({ answer });
        }),
      );
    });
    return yield* own.rootOf(orgId).pipe(
      Effect.andThen((ask.tapped ? own.lockedNow : own.lockedChange)(filing)),
      Effect.scoped,
      Effect.catchIf(isNotWritten, (undone) => Effect.succeed(undone.answer as never)),
      settled,
    );
  });

  const act: SpaceFiles["Service"]["act"] = Effect.fn("SpaceFiles.act")(function* (
    people,
    input,
    uploader,
  ) {
    const { uploads = [], ...sent } = input;
    if (uploads.length === 0) return yield* engine.act(people, sent);
    if (uploader === undefined)
      return yield* new KinChatError({ reason: "not_allowed", message: "Sign in to add files." });
    const one = yield* engine.asker(people, input.orgId);
    const company = yield* one.store.company(one.org);
    const byId = new Map(uploads.map((upload) => [upload.id, upload]));
    const used = spacesFor(company.c, input.commands, new Set(byId.keys()));
    const before = yield* filedBefore(input.orgId, one.person.personId, [...used.keys()]);
    const commands = withFiles(company.c, input.commands, before);
    const wanted = uploads.filter((upload) => used.has(upload.id) && !before.has(upload.id));
    if (wanted.length === 0) return yield* engine.act(people, { ...sent, commands });
    const bad = wanted
      .map((upload) => checkName(upload.name))
      .find((name) => typeof name !== "string");
    if (bad !== undefined && typeof bad !== "string")
      return yield* new KinChatError({ reason: "invalid_state", message: bad.refused });
    if (Option.isNone(store))
      return yield* new KinChatError({
        reason: "unavailable",
        message: "Uploads aren't available on this host.",
      });
    const attachments = store.value;
    const claimed = yield* attachments.claim(wanted, uploader);
    const fresh = claimed.attachments.map((file: KinAttachment, at): NewFile => ({
      key: wanted[at]!.id,
      name: file.name,
      mimeType: file.mimeType,
      from: { attachment: file.id },
    }));
    const answer = yield* put(
      {
        orgId: input.orgId,
        actor: { _tag: "person", personId: one.person.personId, ownTap: true },
        company,
        commands,
        files: fresh,
        tapped: false,
      },
      (filed, made) => engine.act(people, { ...sent, commands: filed }, "rpc", made),
      (given) => given._tag === "done",
    ).pipe(Effect.onError(() => attachments.release(claimed)));
    if (answer._tag === "done")
      yield* attachments.remove(claimed.attachments.map((file) => file.id));
    else yield* attachments.release(claimed);
    return answer;
  }, settled);

  const agentAct: SpaceFiles["Service"]["agentAct"] = Effect.fn("SpaceFiles.agentAct")(
    function* (ask) {
      const { orgId, who, turn, requestId, via } = ask;
      const personId = KinPersonId.make(who.id);
      return yield* put(
        {
          orgId,
          actor: { _tag: "agent", ...turn, people: [personId], forPerson: personId },
          company: yield* records.company(orgId),
          commands: ask.commands,
          files: ask.files,
          tapped: ask.tapped,
        },
        (commands, newFiles) => records.act(orgId, who, { requestId, via, commands, newFiles }),
        (done) => "ok" in done,
      );
    },
    settled,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const outsideAct: SpaceFiles["Service"]["outsideAct"] = Effect.fn("SpaceFiles.outsideAct")(
    function* (ask) {
      const { orgId, who, requestId, via, outside } = ask;
      const write = Effect.fnUntraced(function* (
        commands: ReadonlyArray<Cmd>,
        newFiles: ReadonlySet<string>,
      ) {
        if (!(yield* ask.still)) return { gone: true } as const;
        return yield* records.act(orgId, who, { requestId, via, outside, commands, newFiles });
      }, sql.withTransaction);
      if (ask.files.length === 0) return yield* write(ask.commands, new Set());
      return yield* put(
        {
          orgId,
          actor: { _tag: "system" },
          company: yield* records.company(orgId),
          commands: ask.commands,
          files: ask.files,
          tapped: false,
          outside,
        },
        write,
        (done) => "ok" in done,
      );
    },
    settled,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const keepPrint: SpaceFiles["Service"]["keepPrint"] = Effect.fn("SpaceFiles.keepPrint")(
    function* (asker, company, print) {
      const { orgId, org, who, store } = asker;
      const actor: FilesActor = {
        _tag: "person",
        personId: asker.person.personId,
        ownTap: true,
      };
      const sourceKey = `${FROM_PRINT}${print.id}:${print.field}`;
      yield* own.rootOf(orgId);
      const saving = Effect.fnUntraced(function* (path: string) {
        const content = yield* own.keepStoreFile(orgId, path);
        const batch = own.newBatch();
        const row = yield* store.record(org, { ...who, owner: true }, print.id);
        const [before] = yield* own.rowsBy(
          sql`f.org_id = ${orgId} AND f.source_key = ${sourceKey}`,
        );
        const holds = row?.cells[print.field] ?? null;
        if (holds !== null && holds !== before?.fileId) return false;
        let file = before?.fileId;
        if (file === undefined)
          file = yield* own.addFile(
            orgId,
            actor,
            batch,
            yield* spaceFolder(own, orgId, company, company.c.kinds[kindOfId(print.id)]!.space),
            print.name,
            content,
            { mimeType: "application/pdf", sourceKey },
          );
        else {
          const chain = yield* own.chainOf(orgId, file);
          if (own.trashedIn(chain)) yield* own.restoreOne(orgId, actor, batch, chain);
          yield* own.replaceBytes(orgId, actor, batch, yield* own.chainOf(orgId, file), content);
          const draft = own.draftOf(orgId);
          const now = yield* own.chainNow(draft, file);
          const { name, audience } = now.at(-1)!;
          if (name !== print.name) {
            const to = now.slice(0, -1);
            const change = { op: "rename", name: print.name, audience } as const;
            yield* own.planMove(draft, actor, batch, now, to, change);
            yield* own.run(draft.steps);
          }
        }
        const { id, field } = print;
        return yield* store.keepPrint(org, who, { via: "app", id, field, file });
      });
      return yield* Effect.flatMap(written(print.bytes), (path) =>
        own.lockedChange(
          sql.withTransaction(
            Effect.flatMap(saving(path), (saved) =>
              saved ? Effect.succeed(true) : new NotWritten({ answer: false }),
            ),
          ),
        ),
      ).pipe(
        Effect.scoped,
        Effect.catchIf(isNotWritten, () => Effect.succeed(false)),
      );
    },
    settled,
  );

  return SpaceFiles.of({ act, agentAct, outsideAct, keepPrint });
});

export const layer = Layer.effect(SpaceFiles, make);
