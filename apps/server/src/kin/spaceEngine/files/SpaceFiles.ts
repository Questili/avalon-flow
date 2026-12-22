import {
  type KinAttachment,
  KinChatError,
  type KinEngineActInput,
  type KinEngineActResult,
  type KinEngineCommand,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { resolveAttachmentPathById } from "../../../attachmentStore.ts";
import type { PendingUploadOwner } from "../../../assets/AttachmentUpload.ts";
import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { KinAttachmentStore } from "../../chat/KinAttachmentStore.ts";
import { type FilesActor, KinFiles } from "../../files/KinFiles.ts";
import { checkName, fileNameOf } from "../../files/names.ts";
import { kindOfId } from "../engine.ts";
import type { C } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { FROM_ATTACHMENT, spaceRole } from "../store/held.ts";
import type { Company } from "../types.ts";

type People = ReadonlyArray<PersonIdentity>;

/** A file on its way onto a record: the commands name it by `key` until Files has given it an id. */
export type NewFile = {
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  /** Where its bytes are on this host now. */
  readonly path: string;
  /** Came from outside the company, and where it was read, when that is known. */
  readonly untrusted?: boolean;
  readonly outside?: string;
};

type Filing = {
  readonly orgId: KinOrgId;
  readonly actor: FilesActor;
  readonly company: Company;
  readonly commands: ReadonlyArray<KinEngineCommand>;
  readonly files: ReadonlyArray<NewFile>;
};

/** Undoes the filing of files whose write was refused, and carries that answer out. */
class NotWritten extends Schema.TaggedError<NotWritten>()("SpaceFiles.NotWritten", {
  answer: Schema.Unknown,
}) {}

const isNotWritten = Schema.is(NotWritten);
const isChatError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "The file didn't save. Try again.",
});
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("A Space's file didn't save", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const kindOf = (command: KinEngineCommand) =>
  command.do === "add" ? command.kind : kindOfId(command.id);
const withIn = (command: KinEngineCommand) => ("with" in command ? (command.with ?? {}) : {});
const isFile = (c: C, kind: string, field: string) => {
  const type = c.kinds[kind]?.fields[field]?.ty.t;
  return type === "file" || type === "files";
};
/** The Space each of these keys goes to: the first record a command puts it on. */
const spacesFor = (c: C, commands: ReadonlyArray<KinEngineCommand>, keys: ReadonlySet<string>) => {
  const found = new Map<string, string>();
  for (const command of commands)
    for (const [field, value] of Object.entries(withIn(command)))
      if (isFile(c, kindOf(command), field))
        for (const key of Array.isArray(value) ? value : [value])
          if (typeof key === "string" && keys.has(key) && !found.has(key))
            found.set(key, c.kinds[kindOf(command)]!.space);
  return found;
};
const named = (
  c: C,
  commands: ReadonlyArray<KinEngineCommand>,
  ids: ReadonlyMap<string, string>,
): ReadonlyArray<KinEngineCommand> =>
  commands.map((command) => {
    if (!("with" in command) || command.with === undefined) return command;
    const put = (value: unknown) => (typeof value === "string" ? (ids.get(value) ?? value) : value);
    const given = Object.fromEntries(
      Object.entries(command.with).map(([field, value]) => [
        field,
        isFile(c, kindOf(command), field)
          ? Array.isArray(value)
            ? value.map(put)
            : put(value)
          : value,
      ]),
    );
    return { ...command, with: given } as KinEngineCommand;
  });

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
    /**
     * Files these and runs `write` with the commands that name them as Files does. When `write`
     * didn't save, nothing is left in Files either.
     */
    readonly put: <A, E, R>(
      ask: Filing,
      write: (
        commands: ReadonlyArray<KinEngineCommand>,
        made: ReadonlySet<string>,
      ) => Effect.Effect<A, E, R>,
      saved: (answer: A) => boolean,
    ) => Effect.Effect<A, KinChatError, R>;
  }
>()("t3/kin/spaceEngine/files/SpaceFiles") {}

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const files = yield* KinFiles;
  const attachments = yield* KinAttachmentStore;
  const sql = yield* SqlClient.SqlClient;
  const { own } = files;

  /** The Space's folder in Files, made the first time one of its records is given a file. */
  const folderOf = Effect.fn("SpaceFiles.folder")(function* (
    orgId: KinOrgId,
    company: Company,
    space: string,
  ) {
    const root = yield* own.rootOf(orgId);
    const all = yield* own.ensureFolder(orgId, "spaces", "Spaces", root.fileId, "team");
    const name = outlinesFor(company).find((one) => one.space === space)?.name ?? space;
    const id = yield* own.ensureFolder(orgId, spaceRole(space), name, all, null);
    return yield* own.chainOf(orgId, id);
  });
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

  const put = Effect.fn("SpaceFiles.put")(function* <A, E, R>(
    ask: Filing,
    write: (
      commands: ReadonlyArray<KinEngineCommand>,
      made: ReadonlySet<string>,
    ) => Effect.Effect<A, E, R>,
    saved: (answer: A) => boolean,
  ) {
    return yield* Effect.gen(function* () {
      const { orgId, company, commands } = ask;
      const spaces = spacesFor(company.c, commands, new Set(ask.files.map((one) => one.key)));
      const wanted = ask.files.filter((one) => spaces.has(one.key));
      yield* own.rootOf(orgId);
      return yield* own.lockedChange(
        Effect.gen(function* () {
          const ready = yield* Effect.forEach(wanted, (one) =>
            Effect.map(own.keepStoreFile(orgId, one.path), (content) => ({ one, content })),
          );
          return yield* sql.withTransaction(
            Effect.gen(function* () {
              const ids = new Map<string, string>();
              const batch = own.newBatch();
              for (const { one, content } of ready) {
                const name = checkName(one.name);
                const made = yield* own.addFile(
                  orgId,
                  ask.actor,
                  batch,
                  yield* folderOf(orgId, company, spaces.get(one.key)!),
                  typeof name === "string" ? name : fileNameOf(one.name, ""),
                  content,
                  {
                    mimeType: one.mimeType,
                    sourceKey: `${FROM_ATTACHMENT}${one.key}`,
                    untrusted: one.untrusted === true,
                    ...(one.outside === undefined ? {} : { outside: one.outside }),
                  },
                );
                ids.set(one.key, made);
              }
              const answer = yield* write(named(company.c, commands, ids), new Set(ids.values()));
              return saved(answer) ? answer : yield* new NotWritten({ answer });
            }),
          );
        }),
      );
    }).pipe(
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
    const commands = named(company.c, input.commands, before);
    const wanted = uploads.filter((upload) => used.has(upload.id) && !before.has(upload.id));
    if (wanted.length === 0) return yield* engine.act(people, { ...sent, commands });
    const bad = wanted
      .map((upload) => checkName(upload.name))
      .find((name) => typeof name !== "string");
    if (bad !== undefined && typeof bad !== "string")
      return yield* new KinChatError({ reason: "invalid_state", message: bad.refused });
    const claimed = yield* attachments.claim(wanted, uploader);
    const fresh = claimed.attachments.map((file: KinAttachment, at): NewFile => ({
      key: wanted[at]!.id,
      name: file.name,
      mimeType: file.mimeType,
      path:
        resolveAttachmentPathById({
          attachmentsDir: own.roots.attachmentsDir,
          attachmentId: file.id,
        }) ?? "",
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

  return SpaceFiles.of({ act, put });
});

export const layer = Layer.effect(SpaceFiles, make);
