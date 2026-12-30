import {
  type AvalonAttachment,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonEngineActInput, AvalonEngineActResult } from "@t3tools/contracts/avalonEngine";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPathById } from "../../../attachmentStore.ts";
import type { PendingUploadOwner } from "../../../assets/AttachmentUpload.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonAttachmentStore } from "../../chat/AvalonAttachmentStore.ts";
import { type FilesActor, AvalonFiles } from "../../files/AvalonFiles.ts";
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
  /** Its bytes, or the chat file or upload that holds them. */
  readonly from: { readonly attachment: string } | { readonly bytes: Uint8Array };
};

type Filing<T extends FileCmd> = {
  readonly orgId: AvalonOrgId;
  readonly actor: FilesActor;
  readonly company: Company;
  readonly commands: ReadonlyArray<T>;
  readonly files: ReadonlyArray<NewFile>;
};

/** What an agent does for one person: in its own turn, or by that person's tap on its card. */
export type AgentAct = {
  readonly orgId: AvalonOrgId;
  readonly who: Who;
  readonly turn: { readonly agentId: string; readonly wakeupId: string };
  readonly commands: ReadonlyArray<Cmd>;
  readonly files: ReadonlyArray<NewFile>;
  readonly requestId: string;
  readonly via: string;
};

/** Undoes the filing of files whose write was refused, and carries that answer out. */
class NotWritten extends Schema.TaggedError<NotWritten>()("SpaceFiles.NotWritten", {
  answer: Schema.Unknown,
}) {}

const isNotWritten = Schema.is(NotWritten);
const gone = (name: string) =>
  new AvalonChatError({ reason: "not_found", message: `“${name}” is no longer here to add.` });
const settled = settledAs("A Space's file didn't save", "The file didn't save. Try again.");

/** Puts new files on records: into the Space's folder in Files and onto the record, or neither. */
export class SpaceFiles extends Context.Service<
  SpaceFiles,
  {
    /** `SpaceEngine.act` with uploads: each named by its upload id in a file field. */
    readonly act: (
      people: People,
      input: AvalonEngineActInput,
      uploader: PendingUploadOwner | undefined,
    ) => Effect.Effect<AvalonEngineActResult, AvalonChatError>;
    /** Sets Files up after a restart. An act inside a transaction can't, so call this before one. */
    readonly warm: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonChatError>;
    /** An agent's act, whose new files keep the mark of what its turn read outside the company. */
    readonly agentAct: (ask: AgentAct) => Effect.Effect<Outcome, AvalonChatError>;
    /**
     * Keeps a record's PDF in the field that asks for it: one file for each record and field, with
     * a new version each time it is printed. Returns the resulting record revision, or false if the field holds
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
        readonly check: Effect.Effect<void, AvalonChatError>;
      },
    ) => Effect.Effect<number | false, AvalonChatError>;
  }
>()("t3/avalon/spaceEngine/files/SpaceFiles") {}

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const fs = yield* FileSystem.FileSystem;
  const files = yield* AvalonFiles;
  const records = yield* SpaceRecords;
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const sql = yield* SqlClient.SqlClient;
  const { own } = files;

  /** What a request sent before already filed, for the same person sending it again. */
  const filedBefore = Effect.fn("SpaceFiles.before")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    keys: ReadonlyArray<string>,
  ) {
    if (keys.length === 0) return new Map<string, string>();
    // oxlint-disable-next-line t3code/avalon-file-reads -- the ids this same person's upload was filed under.
    const rows = yield* sql<{ id: string; key: string }>`SELECT f.file_id AS id,
        substr(f.source_key, ${FROM_ATTACHMENT.length + 1}) AS key
      FROM avalon_files f WHERE f.org_id = ${orgId}
        AND f.source_key IN ${sql.in(keys.map((key) => `${FROM_ATTACHMENT}${key}`))}
        AND EXISTS (SELECT 1 FROM avalon_file_changes h WHERE h.org_id = f.org_id
          AND h.file_id = f.file_id AND h.op = 'make' AND h.actor_id = ${personId})`;
    return new Map(rows.map((row) => [row.key, row.id]));
  });
  /** These bytes in a file of their own, for as long as this runs. */
  const written = Effect.fnUntraced(function* (bytes: Uint8Array) {
    const path = yield* fs.makeTempFileScoped({ prefix: "avalon-space-file-" });
    yield* fs.writeFile(path, bytes);
    return path;
  });
  const kept = Effect.fnUntraced(function* (orgId: AvalonOrgId, file: NewFile) {
    const path =
      "bytes" in file.from
        ? yield* written(file.from.bytes)
        : resolveAttachmentPathById({
            attachmentsDir: own.roots.attachmentsDir,
            attachmentId: file.from.attachment,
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
            // An agent's key is its turn's own, so one filed under it before is the same call again.
            const [before] =
              actor._tag === "agent"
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
                { mimeType: file.mimeType, sourceKey },
                true,
              ));
            ids.set(file.key, id);
          }
          const answer = yield* write(withFiles(company.c, commands, ids), new Set(ids.values()));
          return saved(answer) ? answer : yield* new NotWritten({ answer });
        }),
      );
    });
    return yield* own.lockedChange(orgId, filing).pipe(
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
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Sign in to add files.",
      });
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
      return yield* new AvalonChatError({ reason: "invalid_state", message: bad.refused });
    if (Option.isNone(store))
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "Uploads aren't available on this host.",
      });
    const attachments = store.value;
    const claimed = yield* attachments.claim(wanted, uploader);
    const fresh = claimed.attachments.map((file: AvalonAttachment, at): NewFile => ({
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
      const personId = AvalonPersonId.make(who.id);
      return yield* put(
        {
          orgId,
          actor: { _tag: "agent", ...turn, people: [personId], forPerson: personId },
          company: yield* records.company(orgId),
          commands: ask.commands,
          files: ask.files,
        },
        (commands, newFiles) => records.act(orgId, who, { requestId, via, commands, newFiles }),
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
      const saving = Effect.fnUntraced(function* (path: string) {
        // Check inside the same transaction as the file replacement, after waiting for Files.
        yield* print.check;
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
        if (!(yield* store.keepPrint(org, who, { via: "app", id, field, file }))) return false;
        return (yield* store.record(org, who, id))?.rev ?? false;
      });
      return yield* Effect.flatMap(written(print.bytes), (path) =>
        own.lockedChange(
          orgId,
          sql.withTransaction(
            saving(path).pipe(
              Effect.filterOrFail(
                (saved) => saved !== false,
                () => new NotWritten({ answer: false }),
              ),
            ),
          ),
        ),
      ).pipe(
        Effect.scoped,
        Effect.catchIf(isNotWritten, () => Effect.succeed(false as const)),
      );
    },
    settled,
  );

  return SpaceFiles.of({
    act,
    warm: Effect.fn("SpaceFiles.warm")((orgId) => files.ensureTree(orgId), settled),
    agentAct,
    keepPrint,
  });
});

export const layer = Layer.effect(SpaceFiles, make);
