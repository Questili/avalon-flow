// oxlint-disable effecttsgo/node-builtin-import -- removes a legacy restore copy from the server's own attachment store.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";

import {
  AvalonChatError,
  type AvalonAttachment,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_FILES_ROUTE,
  type AvalonFileAudience,
  type AvalonFileBy,
  type AvalonFileChange,
  type AvalonFileItem,
  type AvalonFileStep,
  type AvalonFilesActivityInput,
  type AvalonFilesChanged,
  type AvalonFilesChangeResult,
  type AvalonFilesListResult,
  type AvalonFilesWhenWider,
  type AvalonFilesAgain,
  type AvalonFilesUploadInput,
} from "@t3tools/contracts/avalonFiles";
import { AVALON_CODING_AGENT_UNNAMED } from "@t3tools/contracts/avalonWork";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

import { liveScopes } from "../access/liveScopes.ts";
import { settledSignals } from "../hashedLive.ts";
import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { sha256Hex, shortHash } from "../shortHash.ts";
import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import type { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { personCanReadChat } from "../chat/memberAccess.ts";
import { DAY_MS } from "../durations.ts";
import {
  addressHostsIn,
  markedHostSurvives,
  webHostKey,
  clearFileOutsideStamp,
  fileOutsideStamps,
  isDirectPersonHandEdit,
  OUTSIDE_REFUSAL,
  standingTitle,
  outsideStamp,
  renderSource,
  setFileOutsideStamp,
} from "../lead/OutsideContent.ts";
import type { FilingPlan } from "../widgets/cardPlans.ts";
import { writtenByEarlierCleanTurn } from "../lead/outsideLabels.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import {
  docOpenBelowOwner,
  docsKeptByThemselves,
  docSeenBy,
  docMoneyDocsOf,
  docTeammateReaders,
} from "../docs/access.ts";
import { docFileActions } from "../docs/docs.ts";
import { currentRecordId } from "../spaceEngine/service/chatRefs.ts";
import { fileOpen } from "./fileSight.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { iso } from "../work/recordRows.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import { heldFiles } from "../spaceEngine/store/held.ts";
import { recordBlobRef, withBlobRefGuard } from "../storage/BlobRefs.ts";
import { type BlobStore, matchesStoredFile } from "../storage/BlobStore.ts";
import { type AgentSaveTarget, saveMimeType } from "./saveTarget.ts";
import {
  checkName,
  fileNameOf,
  MAX_CHAIN,
  nameKey,
  numbered,
  splitPath,
  storedNameKey,
  suffixed,
} from "./names.ts";
import {
  isReadableFileMime,
  isSearchableFile,
  previewKindOf,
  readAllText,
  readContents,
  readWhole,
  type makeDocumentReader,
} from "./readContents.ts";
import { chatFiles } from "../gendocs/brand.ts";
import { blobCopyId, docStored, isBlobCopy, type Stored } from "./stored.ts";
import * as V from "./visibility.ts";
import {
  audienceOf,
  exceeds,
  type Reach,
  reachOf,
  type Audience,
  type ByKind,
  chainIn,
  encodeReach,
  type FilesActor,
  filingRole,
  type Kind,
  mayUndoRename,
  ownSight,
  peopleOf,
  reachIn,
  released,
  roleRecord,
  type Row,
  sameSight,
  sees,
  trashedIn,
  TRASH_MS,
  type Viewer,
} from "./visibility.ts";

/** The largest file an agent saves in one go ("That file is too large to save."). */
const SAVE_MAX_BYTES = 100 * 1024 * 1024;
/** The changes that make a version of a file: who could open it then is kept on each. */
const VERSION_OPS: ReadonlySet<string> = new Set(["make", "write", "copy"]);
const TRASH_MIN_RUNNING = Duration.toNanosUnsafe(Duration.days(1));
/** Rows read at a time while passing over what a viewer can't see. */
const PAGE = 200;
/** Maximum number of separate terms in a file search. */
const SEARCH_WORDS = 8;
const TRASH_PAGE = 500;

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that file.",
});
const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
export const ASK_OWNER =
  "Only a person can let more people see a file, from their own Avalon Flow app. Ask the owner to do it.";
const BY_SPACE = "This is on a record. Change it there.";
const OWNERS_ONLY = "Only an owner can do that, from their own Avalon Flow app.";
/** Money and From mail, and every folder under their roles: the owners' by rule, wherever they go. */
export const ownersRole = (role: string) => role === "found" || moneyRole(role) || role === "mail";
export const moneyRole = (role: string) => role === "money" || role.startsWith("money.");
/**
 * Avalon's own owners-only mark can't be lifted. What can be, on such an item, is a person's own
 * "owners only" laid over it under Money, which takes it back to Avalon's mark: Money's people.
 */
const avalonMarkFixed = (chain: ReadonlyArray<Row>) => {
  const row = chain.at(-1);
  return (
    row?.ownersOnly === 1 &&
    !(row.audience === "owners" && chain.some((node) => node.role === "money"))
  );
};
const DocSight = Schema.Struct({
  sensitive: Schema.Number,
  markedBy: Schema.NullOr(Schema.String),
  teamShared: Schema.Number,
  audience: Schema.NullOr(Schema.Literals(["owners", "team"])),
});
/** What a doc's own fields and its file's label say of who sees it. */
export type DocSight = typeof DocSight.Type;
const OpenedSight = Schema.Struct({
  before: DocSight,
  after: DocSight,
  /** Who below the owners could read it before, and whether it was the owners' by what it is. */
  readers: Schema.Array(Schema.String),
  kept: Schema.Boolean,
});
type OpenedSight = typeof OpenedSight.Type;
const readSight = Schema.decodeEffect(Schema.fromJsonString(OpenedSight));
const writeSight = Schema.encodeSync(Schema.fromJsonString(OpenedSight));
const PRIVATE_MAIL =
  "This came from someone's own mailbox, so even an owners-only copy would show it to others. Let them see it, or cancel.";
export const OWNERS_ALWAYS =
  "Money stays with the owners and people with Money, and From mail with the owners, wherever they are.";
// A doc's own changes go through its doc (`docItems.ts`); these refusals keep any other way out.
const DOC_IN_DOCS = "Rename, delete or bring back a doc on its own.";
const DOCS_INSIDE =
  "A folder with docs in it moves only within where they are filed. Move the docs on their own first.";
/** The role a node is filed under: the nearest folder above it that Avalon files by. */
const filedUnder = (chain: ReadonlyArray<Row>) =>
  chain.slice(0, -1).findLast((node) => filingRole(node.role) !== null)?.role ?? null;
/** A doc's changes Undo reverses through the doc itself (`docItems.ts`); its versions are History's. */
export const DOC_UNDOABLE: ReadonlySet<string> = new Set(["rename", "move", "trash", "restore"]);
const TOP = "The top of Files can't be changed.";

// A key's own name is its person's to read; Files names it for no one, so nothing leaks it.
const byOf = (kind: ByKind | null, id: string | null, key: string | null): AvalonFileBy =>
  kind === "person" && id !== null
    ? {
        _tag: "person",
        personId: id as AvalonPersonId,
        ...(key === null ? {} : { codingAgent: AVALON_CODING_AGENT_UNNAMED }),
      }
    : kind === "agent" && id !== null
      ? { _tag: "agent", agentId: id as never }
      : { _tag: "system" };
const actorColumns = (
  actor: FilesActor,
): {
  readonly kind: ByKind;
  readonly id: string | null;
  readonly forPerson: string | null;
  readonly wakeup: string | null;
  readonly chat: string | null;
  /** A coding-agent key acting for its person: recorded as that, never as their own hand. */
  readonly key: string | null;
} => {
  const none = { forPerson: null, wakeup: null, chat: null, key: null };
  switch (actor._tag) {
    case "system":
      return actor.author === undefined
        ? { kind: "system", id: null, ...none }
        : actorColumns(actor.author);
    case "person":
      return { kind: "person", id: actor.personId, ...none };
    case "key":
      return { kind: "person", id: actor.personId, ...none, key: actor.keyId };
    case "agent":
      return {
        kind: "agent",
        id: actor.agentId,
        forPerson: actor.forPerson ?? (actor.people.length === 1 ? actor.people[0]! : null),
        wakeup: actor.wakeupId,
        chat: actor.chatId ?? null,
        key: null,
      };
  }
};
const isOwnTap = (actor: FilesActor) => actor._tag === "person" && actor.ownTap;

/** Why bytes couldn't be kept, as the person is told it: nothing else changed. */
const notStored = (error: { readonly cause?: unknown }) => {
  const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
  return invalid(
    code === "ENOSPC"
      ? "Avalon Flow's computer is out of space, so nothing was changed. Free some space and try again."
      : "Avalon Flow couldn't store that file on its computer, so nothing was changed.",
  );
};
/** Why a file in the server's own stores couldn't be kept: unreadable, or no room for it. */
const notKept = (error: { readonly cause?: unknown }) => {
  const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "EINVAL" || code === "ELOOP" || code === "EMLINK"
    ? invalid("Avalon Flow couldn't read that file on its computer, so nothing was changed.")
    : notStored(error);
};
type Content = { readonly sha256: string; readonly bytes: number };
const contentOf = (data: Uint8Array): Content => ({
  sha256: NodeCrypto.createHash("sha256").update(data).digest("hex"),
  bytes: data.byteLength,
});

/** The attachment store (uploads, bills, Docs' files, restore copies from before the blob store). */
export type FilesRoots = { readonly attachmentsDir: string; readonly blobsDir: string };

/** Provided only by the person-facing Docs transport. Both steps run in Files' write transaction. */
export type RefileChild = (
  recordId: string,
  key: string,
  from: string,
  to: string,
) => Effect.Effect<void, AvalonChatError | SqlError.SqlError>;

/** The service as `AvalonFiles` holds it, before the upkeep adds Avalon's own filing on top. */
export type FilesCore = ReturnType<typeof build>;

export function build(
  roots: FilesRoots,
  sql: SqlClient.SqlClient,
  store: Option.Option<AvalonAttachmentStore["Service"]>,
  blobs: BlobStore["Service"],
  lock: Semaphore.Semaphore,
  started: { readonly wall: number; readonly monotonic: bigint } | undefined,
  extract: Effect.Success<typeof makeDocumentReader>,
) {
  const signals = settledSignals<AvalonOrgId>("250 millis");
  // Moves `avalon.files.subscribe` once the change commits, never for a rollback.
  const announce = (orgId: AvalonOrgId) => sql.afterCommit(signals.publish(orgId));

  const withSql =
    <Args extends readonly unknown[], A, E, R>(
      operation: (...args: Args) => Effect.Effect<A, E, R>,
    ) =>
    (...args: Args) =>
      operation(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const ancestry = withSql(V.ancestry);
  const chips = withSql(V.chips);
  const recordsSeen = withSql(V.recordsSeen);
  const viewerOf = withSql(V.viewerOf);
  const visible = withSql(V.visible);
  const readable = withSql(V.readable);
  const heldByRecords = withSql(heldFiles);
  const readOutsideStamp = withSql(outsideStamp);
  const readFileOutsideStamps = withSql(fileOutsideStamps);
  const writeFileOutsideStamp = withSql(setFileOutsideStamp);
  const dropFileOutsideStamp = withSql(clearFileOutsideStamp);
  const rowsBy = (where: Statement.Fragment) => V.rowsBy(sql, where);
  const chainOf = Effect.fn("AvalonFiles.chainOf")(function* (orgId: AvalonOrgId, fileId: string) {
    return chainIn(yield* ancestry(orgId, [fileId]), fileId);
  });

  // An item's own label from narrowest to widest: owners, as its folder, team. Any step wider
  // opens it to more people, wherever it sits, so it is a person's own tap.
  const opens = (before: Audience, after: Audience) => {
    const rank = (audience: Audience) => (audience === "owners" ? 0 : audience === null ? 1 : 2);
    return rank(after) > rank(before);
  };
  /**
   * One item this viewer may see, live (not in Trash) unless `trashed` is asked; else not found.
   * What is open only through a Space is read here and changed on its record.
   */
  const seen = Effect.fn("AvalonFiles.seen")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    fileId: string,
    where: "live" | "trashed" | "either" = "live",
    to: "change" | "read" = "change",
  ) {
    const find = to === "read" ? readable : visible;
    const chain = (yield* find(orgId, viewer, [fileId])).get(fileId);
    if (chain === undefined) return yield* notFound;
    if (to === "change" && chain.at(-1)!.bySpace === true) return yield* refused(BY_SPACE);
    const inTrash = trashedIn(chain);
    if ((where === "live" && inTrash) || (where === "trashed" && chain.at(-1)!.trashedAt === null))
      return yield* notFound;
    return chain;
  });

  /** What this viewer may see and change here: what is open only through a Space is left out. */
  const changeable = Effect.fn("AvalonFiles.changeable")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    ids: ReadonlyArray<string>,
  ) {
    const shown = yield* visible(orgId, viewer, ids);
    for (const [id, chain] of shown) if (chain.at(-1)!.bySpace === true) shown.delete(id);
    return shown;
  });

  const itemOf = (
    chain: ReadonlyArray<Row>,
    now: number,
    afterReading?: string,
    docCan?: { readonly rename: boolean; readonly move: boolean; readonly trash: boolean },
    onRecord = false,
    ownersDoc = false,
  ): AvalonFileItem => {
    const row = chain.at(-1)!;
    const parentAudience = audienceOf(chain.slice(0, -1));
    return {
      id: row.fileId,
      kind: row.kind,
      name: row.name,
      parentId: row.parentId,
      audience: ownersDoc ? "owners" : audienceOf(chain),
      // A person's own label, Avalon's own mark (Money, From mail, from outside) or a doc that is the
      // owners' by itself: the same badge.
      ...((row.audience === "owners" || row.ownersOnly === 1 || ownersDoc) &&
      parentAudience === "team"
        ? { narrower: true as const }
        : {}),
      ...(avalonMarkFixed(chain) ? { ownersFixed: true as const } : {}),
      ...(filingRole(row.role) === null ? {} : { role: row.role! }),
      ...(row.docKey === null
        ? {}
        : {
            doc: {
              key: row.docKey,
              ...(row.whatWeSell === 1 ? { whatWeSell: true as const } : {}),
              ...(docCan === undefined ? {} : { can: docCan }),
            },
          }),
      ...(row.kind === "file" && row.bytes !== null ? { bytes: row.bytes } : {}),
      ...(row.kind === "file" && row.mimeType !== null ? { mimeType: row.mimeType } : {}),
      ...(row.bySpace === true ? { bySpace: true as const } : {}),
      ...(row.untrusted === 1 ? { untrusted: true as const } : {}),
      ...(afterReading === undefined ? {} : { afterReading }),
      changedAt: iso(row.changedAt),
      changedBy: byOf(row.changedByKind, row.changedById, row.changedByKey),
      ...(row.trashedAt === null
        ? {}
        : {
            trashed: {
              at: iso(row.trashedAt),
              by: byOf(row.trashedByKind, row.trashedById, row.trashedByKey),
              ...(onRecord ? { onRecord: true as const } : {}),
              ...(row.trashKept === 1 || onRecord
                ? {}
                : { daysLeft: Math.max(0, Math.ceil((row.trashedAt + TRASH_MS - now) / DAY_MS)) }),
            },
          }),
    };
  };
  const viewerReader = (actor?: FilesActor) =>
    actor?._tag === "person" ? actor.personId : undefined;
  const outsideLabelsFor = Effect.fn("AvalonFiles.outsideLabelsFor")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    chains: ReadonlyArray<ReadonlyArray<Row>>,
    actor?: FilesActor,
  ) {
    const fileIds = chains.flatMap((chain) => {
      const row = chain.at(-1);
      return row?.kind === "file" ? [row.fileId] : [];
    });
    const stamps = yield* readFileOutsideStamps(orgId, fileIds);
    const reader = viewerReader(actor);
    const rendered = new Map<string, string>();
    for (const [fileId, stamp] of stamps)
      rendered.set(fileId, renderSource(stamp, viewer.all, reader));
    // A doc's file carries the outside read of the doc version it holds, as its doc page does.
    for (const chain of chains) {
      const row = chain.at(-1);
      if (row?.afterReading != null && !rendered.has(row.fileId))
        rendered.set(row.fileId, renderSource(row.afterReading, viewer.all, reader));
    }
    return rendered;
  });
  const docAccessFor = Effect.fn("AvalonFiles.docAccessFor")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    chains: ReadonlyArray<ReadonlyArray<Row>>,
  ) {
    const recordIds = chains.flatMap((chain) => {
      const row = chain.at(-1);
      return row?.recordId == null ? [] : [row.recordId];
    });
    if (recordIds.length === 0)
      return new Map<
        string,
        { readonly rename: boolean; readonly move: boolean; readonly trash: boolean }
      >();
    if (viewer.all) {
      const restricted = new Map<
        string,
        { readonly rename: boolean; readonly move: boolean; readonly trash: boolean }
      >();
      for (const chain of chains) {
        const row = chain.at(-1);
        if (row?.recordId != null && row.whatWeSell === 1)
          restricted.set(row.recordId, { rename: true, move: true, trash: false });
      }
      return restricted;
    }
    return yield* docFileActions(
      orgId,
      viewerOfPeople(viewer.people.map((person) => person.personId)),
      recordIds,
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  });
  const itemsFor = Effect.fn("AvalonFiles.itemsFor")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    chains: ReadonlyArray<ReadonlyArray<Row>>,
    now: number,
    actor?: FilesActor,
  ) {
    const labels = yield* outsideLabelsFor(orgId, viewer, chains, actor);
    const access = yield* docAccessFor(orgId, viewer, chains);
    // Only the owners see a doc that is theirs alone, so only they are told it is.
    const ownersDocs = viewer.all
      ? yield* docsKeptByThemselves(
          orgId,
          chains.flatMap((chain) => chain.at(-1)!.recordId ?? []),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql))
      : new Set<string>();
    // A record a teammate can't open is never told to them, so only the owner level hears of one.
    const onRecords = viewer.all
      ? yield* heldByRecords(
          orgId,
          chains.flatMap((chain) =>
            chain.at(-1)!.trashedAt === null ? [] : [chain.at(-1)!.fileId],
          ),
        )
      : new Set<string>();
    const protectedIds = new Set<string>();
    if (!viewer.all) {
      const folders: string[] = [];
      for (const chain of chains) {
        const row = chain.at(-1)!;
        if (row.kind !== "folder" || row.parentId === null || row.trashedAt !== null) continue;
        if (filingRole(row.role) !== null) protectedIds.add(row.fileId);
        else folders.push(row.fileId);
      }
      // A filing home may have been moved inside an ordinary folder. Walk up from
      // live, unreleased roles once per page, without returning any children's names.
      if (folders.length) {
        const parents = yield* sql<{ id: string }>`WITH RECURSIVE above(id) AS (
          SELECT parent_id FROM avalon_files WHERE org_id=${orgId} AND trashed_at IS NULL
            AND role IS NOT NULL AND instr(role, '~')=0
          UNION SELECT f.parent_id FROM avalon_files f JOIN above ON f.file_id=above.id
            WHERE f.org_id=${orgId} AND f.trashed_at IS NULL
        ) SELECT id FROM above WHERE id IN ${sql.in(folders)}`;
        for (const { id } of parents) protectedIds.add(id);
      }
    }
    return (chain: ReadonlyArray<Row>): AvalonFileItem => {
      const row = chain.at(-1)!;
      const item = itemOf(
        chain,
        now,
        labels.get(row.fileId),
        row.recordId === null ? undefined : access.get(row.recordId),
        onRecords.has(row.fileId),
        row.recordId !== null && ownersDocs.has(row.recordId),
      );
      return protectedIds.has(row.fileId) ? { ...item, canTrash: false } : item;
    };
  });
  const stepsOf = (chain: ReadonlyArray<Row>): ReadonlyArray<AvalonFileStep> =>
    chain.slice(0, -1).map((row) => ({ id: row.fileId, name: row.name }));
  const copyRow = (orgId: AvalonOrgId, sha: string) =>
    sql<{ attachmentId: string; bytes: number }>`SELECT attachment_id AS "attachmentId", bytes
      FROM avalon_file_copies WHERE org_id = ${orgId} AND sha256 = ${sha}`.pipe(
      Effect.map((rows) => rows[0]),
    );
  /** The restore copy of these bytes: in the blob store, or a legacy copy in the attachment store. */
  const copyOf = Effect.fn("AvalonFiles.copyOf")(function* (
    orgId: AvalonOrgId,
    sha: string | null,
  ) {
    if (sha === null) return undefined;
    const row = yield* copyRow(orgId, sha);
    if (row === undefined) return undefined;
    if (!isBlobCopy(row.attachmentId)) {
      const path = resolveAttachmentPathById({
        attachmentsDir: roots.attachmentsDir,
        attachmentId: row.attachmentId,
      });
      return path === null
        ? undefined
        : ({ bytes: row.bytes, path, root: roots.attachmentsDir } satisfies Stored);
    }
    const path = yield* blobs.pathFor(sha).pipe(Effect.option);
    return Option.isNone(path)
      ? undefined
      : ({ bytes: row.bytes, path: path.value, root: roots.blobsDir } satisfies Stored);
  });
  /** Verify the bytes before a change relies on this copy, not on every ordinary open. */
  const verifiedCopyOf = Effect.fn("AvalonFiles.verifiedCopyOf")(function* (
    orgId: AvalonOrgId,
    sha: string | null,
  ) {
    if (sha === null) return undefined;
    const held = yield* copyOf(orgId, sha);
    return held !== undefined && (yield* matchesStoredFile(held.path, sha, held.bytes))
      ? held
      : undefined;
  });
  /** A file's bytes as it holds them now: a doc's from its version in Docs, else its restore copy. */
  const storedOf = (orgId: AvalonOrgId, row: Pick<Row, "recordId" | "docVersion" | "sha256">) =>
    row.recordId !== null && row.docVersion !== null
      ? docStored(roots.attachmentsDir, orgId, row.recordId, row.docVersion, (file) =>
          Effect.gen(function* () {
            if (file.sha256 !== row.sha256) return undefined;
            const held = yield* verifiedCopyOf(orgId, file.sha256);
            return held?.bytes === file.bytes ? held : undefined;
          }),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql))
      : copyOf(orgId, row.sha256);
  /** A legacy copy whose file is still in the attachment store restores these bytes already. */
  const keptAlready = Effect.fn("AvalonFiles.keptAlready")(function* (
    orgId: AvalonOrgId,
    sha256: string,
  ) {
    const held = yield* copyRow(orgId, sha256);
    if (held === undefined || isBlobCopy(held.attachmentId)) return false;
    const path = resolveAttachmentPathById({
      attachmentsDir: roots.attachmentsDir,
      attachmentId: held.attachmentId,
    });
    return path !== null && (yield* matchesStoredFile(path, sha256, held.bytes));
  });
  /** Up to when each company's changes no longer keep a copy, as of its last whole sweep. */
  const copiesSweptTo = new Map<AvalonOrgId, number>();
  /** Names a blob just put as the company's restore copy of its content, healing a lost legacy one. */
  const recordCopy = Effect.fn("AvalonFiles.recordCopy")(function* (
    orgId: AvalonOrgId,
    content: Content,
  ) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* recordBlobRef({
          orgId,
          kind: "file",
          key: content.sha256,
          sha256: content.sha256,
          bytes: content.bytes,
          scopeId: null,
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        yield* sql`INSERT INTO avalon_file_copies (org_id, sha256, attachment_id, bytes, made_at)
          VALUES (${orgId}, ${content.sha256}, ${blobCopyId(orgId, content.sha256)},
            ${content.bytes}, ${now})
          ON CONFLICT (org_id, sha256) DO UPDATE SET attachment_id = excluded.attachment_id,
            bytes = excluded.bytes`;
      }),
    );
    // The change it is kept for may still be refused, and then nothing names it.
    copiesSweptTo.delete(orgId);
  });
  /**
   * Keeps these bytes as the restore copy of their content, once per company, in the blob store.
   * The blob and the row naming it land together under the blob guard, so no collection falls
   * between them. A legacy copy of the same content still on disk already restores it.
   */
  const keep = Effect.fn("AvalonFiles.keep")(function* (orgId: AvalonOrgId, data: Uint8Array) {
    const content = contentOf(data);
    if (yield* keptAlready(orgId, content.sha256)) return content;
    yield* withBlobRefGuard(
      Effect.gen(function* () {
        yield* blobs.put(data).pipe(Effect.mapError(notStored));
        yield* recordCopy(orgId, content);
      }),
    );
    return content;
  });
  /**
   * `keep` for a file in the server's own stores (an upload, a bill, Docs' file), streamed into the
   * blob store and hashed on the way, so its size never has to fit in memory. Where a legacy copy
   * on disk already holds it, the blob just put names nothing and goes with the next collection.
   */
  const keepStoreFile = Effect.fn("AvalonFiles.keepStoreFile")(function* (
    orgId: AvalonOrgId,
    path: string,
  ) {
    return yield* withBlobRefGuard(
      Effect.gen(function* () {
        const put = yield* blobs.putFile(path).pipe(Effect.mapError(notKept));
        const content: Content = { sha256: put.sha256, bytes: put.bytes };
        if (!(yield* keptAlready(orgId, content.sha256))) yield* recordCopy(orgId, content);
        return content;
      }),
    );
  });
  /**
   * Copies no file and no change of the last 30 days still names: only time, or emptying Trash.
   * A blob goes with the garbage collection once no row names it; a legacy copy's file goes now.
   */
  const dropUnusedCopies = Effect.fn("AvalonFiles.dropUnusedCopies")(
    function* (orgId: AvalonOrgId) {
      const since = (yield* Clock.currentTimeMillis) - TRASH_MS;
      // Set before looking, so a copy recorded meanwhile still asks for the next sweep.
      copiesSweptTo.set(orgId, since);
      const unused = yield* sql<{ sha256: string; attachmentId: string }>`SELECT c.sha256,
        c.attachment_id AS "attachmentId" FROM avalon_file_copies c
      WHERE c.org_id = ${orgId}
        AND NOT EXISTS (SELECT 1 FROM avalon_files f WHERE f.org_id = c.org_id AND f.sha256 = c.sha256)
        AND NOT EXISTS (SELECT 1 FROM avalon_file_changes h WHERE h.org_id = c.org_id
          AND h.before_sha = c.sha256 AND h.at > ${since})
        AND NOT EXISTS (SELECT 1 FROM avalon_file_changes h WHERE h.org_id = c.org_id
          AND h.after_sha = c.sha256 AND h.at > ${since})`;
      // A legacy copy stays recorded until its file is gone, so a failed removal is tried again.
      for (const copy of unused) {
        const path = isBlobCopy(copy.attachmentId)
          ? null
          : resolveAttachmentPathById({
              attachmentsDir: roots.attachmentsDir,
              attachmentId: copy.attachmentId,
            });
        const removed =
          path === null
            ? true
            : yield* Effect.promise(() =>
                NodeFS.promises.rm(path, { force: true }).then(
                  () => true,
                  () => false,
                ),
              );
        if (removed)
          yield* sql`DELETE FROM avalon_file_copies WHERE org_id = ${orgId} AND sha256 = ${copy.sha256}`;
        else copiesSweptTo.delete(orgId);
      }
    },
    (sweep, orgId) => Effect.onError(sweep, () => Effect.sync(() => copiesSweptTo.delete(orgId))),
  );
  /** Whether a copy was recorded, or a change that named one turned 30 days old, since the last sweep. */
  const copiesMayBeUnused = Effect.fn("AvalonFiles.copiesMayBeUnused")(function* (
    orgId: AvalonOrgId,
  ) {
    const sweptTo = copiesSweptTo.get(orgId);
    const since = (yield* Clock.currentTimeMillis) - TRASH_MS;
    // A clock set back leaves the last sweep ahead of now, so nothing would turn old for a while.
    if (sweptTo === undefined || sweptTo > since) return true;
    const [aged] = yield* sql`SELECT 1 FROM avalon_file_changes WHERE org_id = ${orgId}
      AND at > ${sweptTo} AND at <= ${since} LIMIT 1`;
    return aged !== undefined;
  });

  const nextSerial = Effect.fn("AvalonFiles.nextSerial")(function* (orgId: AvalonOrgId) {
    const [row] = yield* sql<{ next: number }>`SELECT COALESCE(MAX(serial), 0) + 1 AS next
      FROM avalon_files WHERE org_id = ${orgId}`;
    return row?.next ?? 1;
  });
  /**
   * An id no item of this company has ever had, nor will again: a mention, a link or a line of
   * history keeps pointing at the same file, or at nothing. Random, so it tells no count.
   */
  const freshId = Effect.fn("AvalonFiles.freshId")(function* (draft: Draft) {
    for (;;) {
      const fileId = `F-${NodeCrypto.randomInt(1_000_000_000, 10_000_000_000)}`;
      if (draft.rows.has(fileId)) continue;
      const [used] =
        yield* sql`SELECT 1 FROM avalon_files WHERE org_id = ${draft.orgId} AND file_id = ${fileId}
        UNION ALL SELECT 1 FROM avalon_file_changes WHERE org_id = ${draft.orgId} AND file_id = ${fileId}
        LIMIT 1`;
      if (used === undefined) return fileId;
    }
  });
  type NewRow = {
    readonly fileId?: string;
    readonly kind: Kind;
    readonly parentId: string | null;
    readonly name: string;
    readonly diskName?: string;
    readonly audience?: Audience;
    readonly ownersOnly?: boolean;
    readonly role?: string | null;
    readonly recordId?: string | null;
    readonly sourceKey?: string | null;
    readonly docVersion?: number | null;
    readonly sha256?: string | null;
    readonly bytes?: number | null;
    readonly mimeType?: string | null;
    /** The outside mark its bytes carry (a doc's version), else the turn's own. */
    readonly outside?: string;
    readonly untrusted?: boolean;
    readonly trashed?: boolean;
  };
  const insertRow = Effect.fn("AvalonFiles.insertRow")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    row: NewRow,
    at: number,
  ) {
    const serial = yield* nextSerial(orgId);
    const fileId = row.fileId!;
    const by = actorColumns(actor);
    const diskName = row.diskName ?? row.name;
    yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
        disk_name, disk_key, audience, owners_only, role, record_id, source_key, doc_version, sha256, bytes, mime_type,
        untrusted,
        created_at, changed_at, changed_by_kind, changed_by_id, changed_by_key, trashed_at,
        trashed_by_kind, trashed_by_id, trashed_by_key)
      VALUES (${orgId}, ${fileId}, ${serial}, ${row.kind}, ${row.parentId}, ${row.name},
        ${row.parentId === null ? "" : storedNameKey(row.name)}, ${diskName},
        ${row.parentId === null ? "" : storedNameKey(diskName)}, ${row.audience ?? null},
        ${row.ownersOnly === true ? 1 : 0}, ${row.role ?? null}, ${row.recordId ?? null}, ${row.sourceKey ?? null},
        ${row.docVersion ?? null},
        ${row.sha256 ?? null}, ${row.bytes ?? null}, ${row.mimeType ?? null},
        ${row.untrusted === true ? 1 : 0}, ${at}, ${at}, ${by.kind}, ${by.id}, ${by.key},
        ${row.trashed === true ? at : null}, ${row.trashed === true ? by.kind : null},
        ${row.trashed === true ? by.id : null}, ${row.trashed === true ? by.key : null})`;
  });
  type ChangeRow = {
    readonly fileId: string;
    readonly op: AvalonFileChange["op"];
    readonly fromParent?: string | null;
    readonly fromName?: string | null;
    readonly toParent?: string | null;
    readonly toName?: string | null;
    readonly beforeSha?: string | null;
    readonly afterSha?: string | null;
    readonly beforeAudience?: Audience;
    readonly afterAudience?: Audience;
    /** A write that brought an earlier version back. */
    readonly broughtBack?: boolean;
    /** Who could see the doc before an owner opened it, and after. */
    readonly docSight?: OpenedSight;
  };
  const readReaders = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Array(Schema.String)),
  );
  /**
   * A version line is the owner level's, and theirs who could open the file when it was written
   * (`readers_json`); a line from before Avalon kept that is the owner level's alone.
   */
  const versionSeen = (viewer: Viewer, readersJson: string | null) => {
    if (viewer.all) return true;
    if (readersJson === null) return false;
    const readers: ReadonlyArray<string> = Option.getOrElse(readReaders(readersJson), () => []);
    return viewer.people.length > 0 && viewer.people.every((one) => readers.includes(one.personId));
  };
  const record = Effect.fn("AvalonFiles.record")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    change: ChangeRow,
    at: number,
  ) {
    const by = actorColumns(actor);
    // A version's readers, by the one rule as the file stands now that it is written.
    const readers = VERSION_OPS.has(change.op)
      ? sql`(SELECT json_group_array(p.person_id) FROM avalon_people p
            WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
              AND NOT (${sql.literal(isOwnerLevelSql("p"))})
              AND EXISTS (SELECT 1 FROM avalon_files s WHERE s.org_id = ${orgId}
                AND s.file_id = ${change.fileId} AND ${fileOpen(sql, sql`p.person_id`)}))`
      : sql`NULL`;
    yield* sql`INSERT INTO avalon_file_changes (org_id, batch_id, file_id, source_key, op, actor_kind,
        actor_id, for_person_id, wakeup_id, chat_id, coding_agent_key, from_parent, from_name,
        to_parent, to_name, before_sha, after_sha, before_audience, after_audience, at,
        readers_json, brought_back, doc_sight_json)
      VALUES (${orgId}, ${batchId}, ${change.fileId},
        (SELECT source_key FROM avalon_files WHERE org_id = ${orgId} AND file_id = ${change.fileId}),
        ${change.op}, ${by.kind}, ${by.id},
        ${by.forPerson}, ${by.wakeup}, ${by.chat}, ${by.key}, ${change.fromParent ?? null},
        ${change.fromName ?? null}, ${change.toParent ?? null}, ${change.toName ?? null},
        ${change.beforeSha ?? null}, ${change.afterSha ?? null}, ${change.beforeAudience ?? null},
        ${change.afterAudience ?? null}, ${at}, ${readers}, ${change.broughtBack === true ? 1 : null},
        ${change.docSight === undefined ? null : writeSight(change.docSight)})`;
    yield* announce(orgId);
  });
  const touched = (orgId: AvalonOrgId, fileId: string, actor: FilesActor, at: number) => {
    const by = actorColumns(actor);
    return sql`UPDATE avalon_files SET changed_at = ${at}, changed_by_kind = ${by.kind},
      changed_by_id = ${by.id}, changed_by_key = ${by.key} WHERE org_id = ${orgId} AND file_id = ${fileId}`;
  };
  const newBatch = () => `fb-${NodeCrypto.randomUUID()}`;
  /** One step of a change: the index rows it writes, inside the change's one transaction. */
  type Step = Effect.Effect<void, AvalonChatError | SqlError.SqlError>;
  /**
   * A change as it is planned, before anything moves: every row as the steps so far leave it,
   * the unique names they take, and the steps. Each step is checked against this, so a change of
   * many items, or an Undo of many steps, is checked whole before the first one runs.
   */
  type Draft = {
    readonly orgId: AvalonOrgId;
    readonly stored: Map<string, Row>;
    readonly rows: Map<string, Row>;
    readonly viewer: Viewer | undefined;
    readonly steps: Array<Step>;
  };
  const draftOf = (orgId: AvalonOrgId, viewer?: Viewer): Draft => ({
    orgId,
    stored: new Map(),
    rows: new Map(),
    viewer,
    steps: [],
  });
  /** An item from the top down as the plan so far leaves it; empty when it is gone. */
  const chainNow = Effect.fn("AvalonFiles.chainNow")(function* (draft: Draft, fileId: string) {
    const rowAt = (id: string) => draft.rows.get(id) ?? draft.stored.get(id);
    const chain: Array<Row> = [];
    let at: string | null = fileId;
    while (at !== null && chain.length < MAX_CHAIN) {
      if (rowAt(at) === undefined)
        for (const [id, row] of yield* ancestry(draft.orgId, [at]))
          if (!draft.stored.has(id)) draft.stored.set(id, row);
      const row = rowAt(at);
      if (row === undefined) return [];
      chain.unshift(row);
      at = row.parentId;
    }
    return at === null ? chain : [];
  });
  /** What is in a folder as the plan leaves it, nothing in Trash, each as a chain, shallowest first. */
  const subtreeNow = Effect.fn("AvalonFiles.subtreeNow")(function* (
    draft: Draft,
    chain: ReadonlyArray<Row>,
  ) {
    const top = chain.at(-1)!;
    if (top.kind !== "folder") return [];
    const stored = yield* rowsBy(sql`f.org_id = ${draft.orgId} AND f.file_id IN (
      WITH RECURSIVE down(file_id) AS (
        SELECT ${top.fileId}
        UNION SELECT k.file_id FROM avalon_files k JOIN down ON k.parent_id = down.file_id
          WHERE k.org_id = ${draft.orgId}
      )
      SELECT file_id FROM down WHERE file_id <> ${top.fileId})`);
    for (const row of stored) if (!draft.stored.has(row.fileId)) draft.stored.set(row.fileId, row);
    const out: Array<ReadonlyArray<Row>> = [];
    for (const id of new Set([...stored.map((row) => row.fileId), ...draft.rows.keys()])) {
      const at = yield* chainNow(draft, id);
      const from = at.findIndex((node) => node.fileId === top.fileId);
      if (from < 0 || from === at.length - 1) continue;
      if (at.slice(from + 1).some((node) => node.trashedAt !== null)) continue;
      out.push([...chain, ...at.slice(from + 1)]);
    }
    return out.toSorted((a, b) => a.length - b.length);
  });
  /** Which of these chains this viewer may open, as the plan leaves them. */
  const seenNow = Effect.fn("AvalonFiles.seenNow")(function* (
    draft: Draft,
    viewer: Viewer,
    chains: ReadonlyArray<ReadonlyArray<Row>>,
  ) {
    const records = yield* recordsSeen(draft.orgId, viewer, chains.flat());
    return new Set(
      chains.flatMap((chain) => (sees(viewer, chain, records) ? [chain.at(-1)!.fileId] : [])),
    );
  });
  // A folder move takes even hidden children along, and Trash moves them up a level.
  // Don't let a turn change a path for an item that not everyone behind it can see.
  const guardAgentFolder = Effect.fn("AvalonFiles.guardAgentFolder")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    viewer: Viewer,
    chain: ReadonlyArray<Row>,
  ) {
    if (actor._tag !== "agent" || chain.at(-1)?.kind !== "folder") return;
    const draft = draftOf(orgId, viewer);
    const below = yield* subtreeNow(draft, chain);
    if ((yield* seenNow(draft, viewer, below)).size !== below.length)
      return yield* refused("Do this in Files.");
  });
  const guardAgentName = Effect.fn("AvalonFiles.guardAgentName")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    chain: ReadonlyArray<Row>,
  ) {
    if (
      actor._tag === "agent" &&
      !reachOf(chain).owners &&
      (yield* turnSensitive(orgId, actor.wakeupId))
    )
      return yield* refused("This turn saw private information and can't name an item here.");
  });
  /** Every step of a change in one transaction, after `beforeCommit`: all of it lands, or none. */
  const runGuarded = Effect.fn("AvalonFiles.run")(function* <E, R>(
    steps: ReadonlyArray<Step>,
    beforeCommit: Effect.Effect<void, E, R>,
  ) {
    yield* sql.withTransaction(
      beforeCommit.pipe(Effect.andThen(Effect.forEach(steps, (step) => step, { discard: true }))),
    );
  });
  const run = (steps: ReadonlyArray<Step>) => runGuarded(steps, Effect.void);
  /** The outside-read stamp of the turn behind this change, if any. */
  const outsideTurnStamp = Effect.fn("AvalonFiles.outsideTurnStamp")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
  ) {
    const turn =
      actor._tag === "agent"
        ? actor
        : actor._tag === "system" && actor.author?._tag === "agent"
          ? actor.author
          : undefined;
    if (turn === undefined) return undefined;
    return yield* readOutsideStamp({ orgId, wakeupId: turn.wakeupId as never });
  });

  /** Filing after an outside read runs as an owner tap, never as the agent. */
  const guardChange = Effect.fn("AvalonFiles.guardChange")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
  ) {
    if (actor._tag !== "agent") return;
    const stamp = yield* readOutsideStamp({ orgId, wakeupId: actor.wakeupId as never });
    if (stamp !== undefined) return yield* refused(OUTSIDE_REFUSAL);
  });
  /** Whether `actor` is owner-level or holds the Files handover (never opens unseen items). */
  const hasFiles = Effect.fn("AvalonFiles.hasFiles")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    viewer: Viewer,
  ) {
    if (viewer.all) return true;
    if (actor._tag !== "person" || viewer.people.length === 0) return false;
    return yield* holds(orgId, actor.personId, "files").pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.tapError((cause) => Effect.logWarning("AvalonFiles.hasFiles failed", { cause })),
      Effect.mapError(
        () =>
          new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    );
  });
  /** Widening is a person's own tap, at the owner level or holding Files; anyone else asks. */
  const guardWiden = Effect.fn("AvalonFiles.guardWiden")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    viewer: Viewer,
  ) {
    if (!isOwnTap(actor)) return yield* refused(ASK_OWNER);
    if (!(yield* hasFiles(orgId, actor, viewer))) return yield* refused(OWNERS_ONLY);
  });
  /**
   * Who may open each item, as it stands or as a change would leave it: its folders' audiences,
   * its own label, the clients and projects behind its folders, and a doc's reach in Docs. The
   * owner level opens everything but one person's own mail, so it gains only where that stops
   * being theirs alone. Widening is any change after which someone may open what they couldn't.
   */
  const readersOf = Effect.fn("AvalonFiles.readersOf")(function* (
    orgId: AvalonOrgId,
    rows: Iterable<Row>,
  ) {
    const team = yield* sql<{
      personId: AvalonPersonId;
      name: string;
      money: number;
      ownerLevel: number;
    }>`SELECT p.person_id AS "personId",
        p.display_name AS name, COALESCE(p.sees_money, 0) AS money,
        CASE WHEN ${sql.literal(isOwnerLevelSql("p"))} THEN 1 ELSE 0 END AS "ownerLevel"
      FROM avalon_people p
      WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      ORDER BY p.display_name, p.person_id`;
    const all = [...rows];
    const each: Array<{
      readonly viewer: Viewer;
      readonly seen: Map<string, ReadonlySet<string>>;
    }> = [];
    for (const person of team) {
      const viewer: Viewer =
        person.ownerLevel === 1
          ? { all: true, who: [person.personId] }
          : {
              all: false,
              people: [{ personId: person.personId, owner: false, money: person.money === 1 }],
              who: [person.personId],
            };
      each.push({ viewer, seen: yield* recordsSeen(orgId, viewer, all) });
    }
    const readers = (chain: ReadonlyArray<Row>) =>
      new Set(
        team.flatMap((person, n) =>
          sees(each[n]!.viewer, chain, each[n]!.seen) ? [person.personId] : [],
        ),
      );
    const gains = (before: ReadonlyArray<Row>, after: ReadonlyArray<Row>) => {
      const had = readers(before);
      const has = readers(after);
      return team
        .filter((person) => has.has(person.personId) && !had.has(person.personId))
        .map(({ personId, name }) => ({ personId, name }));
    };
    return { gains };
  });
  /** A node a change leaves: who could open it before, as structure, and its chain after. */
  type Outcome = {
    readonly before: Reach;
    readonly after: ReadonlyArray<Row>;
    /** Only for naming who would gain sight when the person is asked; never the rule. */
    readonly beforeChain?: ReadonlyArray<Row>;
    /** It stays in Trash (an Undo's label there); anything else must land in the live tree. */
    readonly inTrash?: boolean;
  };
  type Proposal = {
    readonly orgId: AvalonOrgId;
    readonly actor: FilesActor;
    readonly viewer: Viewer;
    /** Every node the change leaves, the whole subtree included. */
    readonly outcomes: ReadonlyArray<Outcome>;
    /**
     * Undoing a batch: anything since it, in these items or under them, that the viewer can
     * see makes it stale. What they can't see never changes the answer; Trash keeps it out.
     */
    readonly since?: {
      readonly seq: number;
      readonly batchId: string;
      readonly ids: ReadonlyArray<string>;
    };
    /** A label the change sets on an item itself. */
    readonly label?: { readonly before: Audience; readonly after: Audience };
    /**
     * When an outcome lets in someone the source kept out: ask the person, widen on their own
     * tap, keep each such item to the owners, or require the person's own tap.
     */
    readonly whenWider: "ask" | "widen" | "keepNarrow" | "require";
    /** What the person asked, and the plan their tap confirms, for a widening to run under. */
    readonly ask?: Ask;
    /** For a change of many checks (Undo): collect what a widening touches, to bind once. */
    readonly gather?: Gather;
    /** `files_save` is allowed after an outside read, carrying the turn's outside-read mark. */
    readonly allowOutsideSave?: boolean;
  };
  type Verdict =
    | {
        readonly _tag: "go";
        readonly narrow: ReadonlySet<number>;
        /** A planned widening's check, run again inside the committing transaction. */
        readonly recheck?: Effect.Effect<void, AvalonChatError | SqlError.SqlError>;
      }
    | {
        readonly _tag: "wider";
        readonly canKeepNarrow: boolean;
        readonly gains: ReadonlyArray<{ personId: AvalonPersonId; name: string }>;
        readonly planId: string;
      };
  // Keeping it to the owners can't keep one person's own mail theirs alone.
  const exposesPrivateMail = ({ before, after }: Outcome) =>
    before.private !== undefined && reachOf(after).private !== before.private;
  /**
   * The one check every change passes before anything moves: has anything the asker sees changed
   * since; does every node fit (depth, names) and land in the live tree; does any node let in
   * someone its source kept out, by structure (owners, client and doc gates), never by today's team.
   */
  const checkChange = Effect.fn("AvalonFiles.checkChange")(function* (proposal: Proposal) {
    const { orgId, actor, viewer } = proposal;
    if (proposal.allowOutsideSave !== true) yield* guardChange(orgId, actor);
    if (proposal.since !== undefined && proposal.since.ids.length > 0) {
      const { seq, batchId, ids } = proposal.since;
      const later = yield* sql<{ fileId: string }>`WITH RECURSIVE down(file_id) AS (
          SELECT file_id FROM avalon_files WHERE org_id = ${orgId} AND file_id IN ${sql.in(ids)}
          UNION SELECT k.file_id FROM avalon_files k JOIN down ON k.parent_id = down.file_id
            WHERE k.org_id = ${orgId}
        )
        SELECT DISTINCT h.file_id AS "fileId" FROM avalon_file_changes h
        WHERE h.org_id = ${orgId} AND h.seq > ${seq}
          AND h.batch_id <> ${batchId} AND h.file_id IN (SELECT file_id FROM down)`;
      const seenLater = yield* visible(
        orgId,
        viewer,
        later.map((row) => row.fileId),
      );
      if (seenLater.size > 0) return yield* stale;
    }
    for (const outcome of proposal.outcomes) {
      if (outcome.after.length > MAX_CHAIN)
        return yield* invalid("That would put something deeper than Files goes, so nothing moved.");
      if (outcome.inTrash !== true && trashedIn(outcome.after))
        return yield* invalid("That folder is in Trash now, so nothing was put there.");
      for (const node of outcome.after.slice(1))
        if (typeof checkName(node.name) !== "string")
          return yield* invalid(`"${node.name}" can't be a name in Files.`);
    }
    if (proposal.label !== undefined && opens(proposal.label.before, proposal.label.after))
      yield* guardWiden(orgId, actor, viewer);
    const wider = new Set(
      proposal.outcomes.flatMap((outcome, n) =>
        exceeds(reachOf(outcome.after), outcome.before) ? [n] : [],
      ),
    );
    if (
      proposal.whenWider === "keepNarrow" &&
      [...wider].some((n) => exposesPrivateMail(proposal.outcomes[n]!))
    )
      return yield* invalid(PRIVATE_MAIL);
    if (wider.size === 0 || proposal.whenWider === "keepNarrow")
      return { _tag: "go", narrow: wider } satisfies Verdict;
    if (!(isOwnTap(actor) && (yield* hasFiles(orgId, actor, viewer)))) {
      yield* guardWiden(orgId, actor, viewer);
      return yield* refused(ASK_OWNER);
    }
    // Every route that widens (move, copy, Who can see, Undo) runs only from a plan this host
    // made for it; Undo binds once, for all its steps together.
    const widening = [...wider].map((n) => proposal.outcomes[n]!);
    const touched = proposal.outcomes.flatMap((outcome) => outcome.beforeChain ?? []);
    if (proposal.gather !== undefined) {
      proposal.gather.outcomes.push(...widening);
      for (const row of touched) proposal.gather.rows.set(row.fileId, row);
      return { _tag: "go", narrow: new Set<number>() } satisfies Verdict;
    }
    if (proposal.ask === undefined) return yield* refused(ASK_OWNER);
    return yield* bindPlan(
      orgId,
      actor,
      proposal.whenWider === "ask" ? { key: proposal.ask.key } : proposal.ask,
      touched,
      widening,
    );
  });
  type Gains = Map<AvalonPersonId, { personId: AvalonPersonId; name: string }>;
  /** What a person asked, as one key: the change and every item and target it names. */
  const askKey = (...parts: ReadonlyArray<string>) => parts.join("\u0000");
  type Ask = { readonly key: string; readonly plan?: string | undefined };
  type Gather = { readonly outcomes: Array<Outcome>; readonly rows: Map<string, Row> };
  /** Who below the owner level would gain sight of each item, by its outcome. */
  const gainsPerItem = Effect.fn("AvalonFiles.gainsPerItem")(function* (
    orgId: AvalonOrgId,
    outcomes: ReadonlyArray<Outcome>,
  ) {
    const { gains } = yield* readersOf(
      orgId,
      outcomes.flatMap((outcome) => [...(outcome.beforeChain ?? []), ...outcome.after]),
    );
    return outcomes.map((outcome) => gains(outcome.beforeChain ?? [], outcome.after));
  });
  const idsOf = (people: ReadonlyArray<{ readonly personId: AvalonPersonId }>) =>
    people.map((person) => person.personId).toSorted();
  /** A widening whose readers or asker changed between its plan's check and its commit. */
  const replan = new AvalonChatError({
    reason: "invalid_state",
    message: "Who would see this changed since you were asked. Look again.",
  });
  /** A change tried only to read who it lets in: its transaction goes no further. */
  const takenBack = new AvalonChatError({ reason: "invalid_state", message: "Nothing changed." });
  /** A plan the person may tap is good this long; past it, they are asked again. An assumption. */
  const PLAN_MS = 10 * 60 * 1000;
  /** Uses up the plan a tap names: whether it was this person's, for this ask, and still holds. */
  const takePlan = Effect.fn("AvalonFiles.takePlan")(function* (
    orgId: AvalonOrgId,
    personId: string,
    ask: Ask,
    seal: string,
  ) {
    if (ask.plan === undefined) return false;
    const now = yield* Clock.currentTimeMillis;
    const taken = yield* sql`UPDATE avalon_file_plans SET used_at = ${now}
      WHERE org_id = ${orgId} AND plan_id = ${ask.plan} AND person_id = ${personId}
        AND ask = ${ask.key} AND seal = ${seal} AND used_at IS NULL AND expires_at > ${now}
      RETURNING plan_id`;
    return taken.length > 0;
  });
  const makePlan = Effect.fn("AvalonFiles.makePlan")(function* (
    orgId: AvalonOrgId,
    personId: string,
    ask: Ask,
    seal: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`DELETE FROM avalon_file_plans WHERE org_id = ${orgId}
      AND (expires_at <= ${now} OR used_at IS NOT NULL)`;
    const planId = `fp-${NodeCrypto.randomUUID()}`;
    yield* sql`INSERT INTO avalon_file_plans (org_id, plan_id, person_id, ask, seal, made_at,
        expires_at)
      VALUES (${orgId}, ${planId}, ${personId}, ${ask.key}, ${seal}, ${now}, ${now + PLAN_MS})`;
    return planId;
  });
  /**
   * Binds a widening to a plan this host made: what was asked, by whom, and a seal over every
   * row it touches as stored now and exactly who would gain sight. A tap's plan runs once, for
   * the same person and ask, before it expires, and only while the seal holds; otherwise nothing
   * runs and a new plan is made and shown. Nothing the client sends is compared but the id.
   */
  const bindPlan = Effect.fn("AvalonFiles.bindPlan")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    ask: Ask,
    rows: Iterable<Row>,
    widening: ReadonlyArray<Outcome>,
  ) {
    const perItem = yield* gainsPerItem(orgId, widening);
    const named: Gains = new Map(perItem.flat().map((person) => [person.personId, person]));
    const personId = actor._tag === "person" ? actor.personId : "";
    const stored = new Map([...rows].map((row) => [row.fileId, row]));
    const hash = NodeCrypto.createHash("sha256").update(`${ask.key}\0${personId}\0`);
    for (const row of [...stored.values()].toSorted((a, b) => a.fileId.localeCompare(b.fileId)))
      for (const [field, value] of Object.entries(row).toSorted(([a], [b]) => a.localeCompare(b)))
        hash.update(`${field}=${String(value)}\0`);
    perItem.forEach((people, n) => hash.update(`item${n}=${idsOf(people).join(",")}\0`));
    const seal = hash.digest("hex");
    // Inside the commit, against live membership: the same people gain per item, and the asker
    // is still a person at the owner level; any difference refuses, and they are asked again.
    if (yield* takePlan(orgId, personId, ask, seal))
      return {
        _tag: "go",
        narrow: new Set<number>(),
        recheck: Effect.gen(function* () {
          const viewer = yield* viewerOf(orgId, actor);
          const allowed = yield* hasFiles(orgId, actor, viewer);
          const now = yield* gainsPerItem(orgId, widening);
          const same = now.every(
            (people, n) => idsOf(people).join(",") === idsOf(perItem[n]!).join(","),
          );
          if (!allowed || !same) return yield* replan;
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      } satisfies Verdict;
    const planId = yield* makePlan(orgId, personId, ask, seal);
    return {
      _tag: "wider",
      canKeepNarrow: !widening.some(exposesPrivateMail),
      gains: [...named.values()].toSorted(
        (a, b) => a.name.localeCompare(b.name) || a.personId.localeCompare(b.personId),
      ),
      planId,
    } satisfies Verdict;
  });
  /**
   * Runs a change whose widening was planned: the plan's recheck goes first inside the commit,
   * and if live membership or the asker changed since its check, nothing happens and the
   * person is asked again with a fresh plan.
   */
  const runPlanned = Effect.fn("AvalonFiles.runPlanned")(function* (
    steps: ReadonlyArray<Step>,
    verdict: Verdict,
    proposal: Proposal,
    ids: ReadonlyArray<string>,
  ) {
    if (verdict._tag !== "go" || verdict.recheck === undefined) {
      yield* run(steps);
      return undefined;
    }
    const replanned = yield* run([verdict.recheck, ...steps]).pipe(
      Effect.as(false),
      Effect.catchIf(
        (error) => error === replan,
        () => Effect.succeed(true),
      ),
    );
    if (!replanned) return undefined;
    const viewer = yield* viewerOf(proposal.orgId, proposal.actor);
    for (const id of ids) yield* seen(proposal.orgId, viewer, id);
    const again = yield* checkChange({
      ...proposal,
      viewer,
      ...(proposal.ask === undefined ? {} : { ask: { key: proposal.ask.key } }),
    });
    return again._tag === "wider" ? again : yield* replan;
  });
  const stale = invalid("That has changed since, so it can't be undone as it was.");
  const STARTING: ReadonlyArray<{
    readonly role: string;
    readonly name: string;
    readonly parent: string | null;
    readonly audience: Audience;
  }> = [
    { role: "clients", name: "Clients", parent: null, audience: "team" },
    { role: "company", name: "Company", parent: null, audience: "team" },
    { role: "money", name: "Money", parent: null, audience: "owners" },
    { role: "money.invoices", name: "Invoices", parent: "money", audience: null },
    { role: "money.quotes", name: "Quotes", parent: "money", audience: null },
    { role: "money.bills", name: "Bills and receipts", parent: "money", audience: null },
    { role: "mail", name: "From mail", parent: null, audience: "owners" },
    { role: "unfiled", name: "Unfiled", parent: null, audience: "team" },
  ];
  const ready = new Set<string>();
  /**
   * The folder holding a role in the live tree. One under a folder in Trash holds it no longer:
   * Avalon makes the role's folder anew rather than file new work into Trash.
   */
  const roleRow = Effect.fn("AvalonFiles.roleRow")(function* (orgId: AvalonOrgId, role: string) {
    const [row] = yield* rowsBy(
      sql`f.org_id = ${orgId} AND f.role = ${role} AND f.trashed_at IS NULL`,
    );
    if (row === undefined || trashedIn(yield* chainOf(orgId, row.fileId))) return undefined;
    return row;
  });
  /**
   * A role taken in the live tree is given up by any folder under Trash still holding it. That
   * folder keeps the client or project it gates (`released`), and the check confirms it is no
   * wider for it, so nothing in Trash, or brought back from it, opens to anyone new.
   */
  const planRelease = Effect.fn("AvalonFiles.planRelease")(function* (
    draft: Draft,
    actor: FilesActor,
    role: string,
    keeper: string,
  ) {
    const { orgId } = draft;
    const stored = yield* rowsBy(
      sql`f.org_id = ${orgId} AND f.role = ${role} AND f.trashed_at IS NULL`,
    );
    const holders = new Set([
      ...stored.map((row) => row.fileId),
      ...[...draft.rows.values()].flatMap((row) => (row.role === role ? [row.fileId] : [])),
    ]);
    for (const id of holders) {
      if (id === keeper) continue;
      const chain = yield* chainNow(draft, id);
      const row = chain.at(-1);
      if (row === undefined || row.role !== role) continue;
      const after = [...chain.slice(0, -1), { ...row, role: released(role, id) }];
      yield* checkChange({
        orgId,
        actor,
        viewer: { all: true },
        outcomes: [{ before: reachOf(chain), after, inTrash: trashedIn(chain) }],
        whenWider: "require",
      });
      draft.rows.set(id, after.at(-1)!);
      draft.steps.push(
        sql`UPDATE avalon_files SET role = ${released(role, id)}
          WHERE org_id = ${orgId} AND file_id = ${id}`.pipe(Effect.asVoid),
      );
    }
  });
  /** Whether a live folder other than `fileId` holds the role, as the plan leaves the tree. */
  const roleTaken = Effect.fn("AvalonFiles.roleTaken")(function* (
    draft: Draft,
    role: string,
    fileId: string,
  ) {
    const stored = yield* roleRow(draft.orgId, role);
    const holders = [
      ...(stored === undefined ? [] : [stored.fileId]),
      ...[...draft.rows.values()].flatMap((row) => (row.role === role ? [row.fileId] : [])),
    ];
    for (const id of new Set(holders)) {
      if (id === fileId) continue;
      const chain = yield* chainNow(draft, id);
      if (chain.at(-1)?.role === role && !trashedIn(chain)) return true;
    }
    return false;
  });
  const nameTaken = invalid(
    "Something of that name is already in that folder, so nothing was changed.",
  );

  const agentDraftName = (name: string) =>
    suffixed(name.lastIndexOf(".") === 0 ? `Untitled${name}` : name, "agent draft");
  const freeNames = Effect.fn("AvalonFiles.freeNames")(function* (
    draft: Draft,
    parent: ReadonlyArray<Row>,
    name: string,
    fileId: string,
    mode: "change" | "numbered" | "agent-save" = "change",
  ) {
    const parentId = parent.at(-1)!.fileId;
    const stored = yield* rowsBy(sql`f.org_id = ${draft.orgId} AND f.parent_id = ${parentId}
      AND f.trashed_at IS NULL ORDER BY f.serial`);
    const siblings = [
      ...stored.filter((row) => !draft.rows.has(row.fileId)),
      ...[...draft.rows.values()].filter(
        (row) => row.parentId === parentId && row.trashedAt === null,
      ),
    ].filter((row) => row.fileId !== fileId);
    const claimed = new Map<string, Row[]>();
    for (const row of siblings) {
      for (const key of new Set([nameKey(row.name), nameKey(row.diskName)])) {
        const matches = claimed.get(key) ?? [];
        matches.push(row);
        claimed.set(key, matches);
      }
    }
    const visibleClash = Effect.fnUntraced(function* (key: string) {
      const matching = claimed.get(key);
      if (matching === undefined || draft.viewer === undefined) return false;
      if (matching.some((row) => draft.rows.has(row.fileId))) return true;
      const shown = yield* visible(
        draft.orgId,
        draft.viewer,
        matching.map((row) => row.fileId),
      );
      return shown.size > 0;
    });

    let shownName = name;
    const savesBeside = mode === "agent-save" && (yield* visibleClash(nameKey(name)));
    if (savesBeside) {
      const stem = name.slice(0, name.lastIndexOf("."));
      if (!nameKey(stem).endsWith(" (agent draft)")) shownName = agentDraftName(name);
    }
    if (mode === "numbered" || savesBeside) {
      const preferred = shownName;
      for (let n = 2; yield* visibleClash(nameKey(shownName)); n += 1)
        shownName = numbered(preferred, n);
    } else if (
      mode === "change" &&
      draft.viewer !== undefined &&
      (yield* visibleClash(nameKey(name)))
    ) {
      return yield* nameTaken;
    }

    // A hidden sibling must not change the visible name or the success of the operation.
    for (const candidate of [
      shownName,
      suffixed(shownName, fileId),
      suffixed(shownName, `${fileId} ${NodeCrypto.randomBytes(4).toString("hex")}`),
    ]) {
      if (!claimed.has(nameKey(candidate))) return { name: shownName, diskName: candidate };
    }
    return yield* nameTaken;
  });
  /** A row as a change would leave it, for the check before it is written. */
  const sketch = (fields: Partial<Row> & Pick<Row, "kind" | "parentId" | "name">): Row => ({
    fileId: "",
    serial: 0,
    diskName: fields.name,
    audience: null,
    ownersOnly: 0,
    role: null,
    recordId: null,
    docKey: null,
    whatWeSell: 0,
    sourceKey: null,
    docVersion: null,
    sha256: null,
    bytes: null,
    mimeType: null,
    untrusted: 0,
    changedAt: 0,
    changedByKind: "system",
    changedById: null,
    changedByKey: null,
    trashedAt: null,
    trashedByKind: null,
    trashedById: null,
    trashedByKey: null,
    trashedReach: null,
    trashKept: 0,
    afterReading: null,
    privateTo: null,
    ...fields,
  });
  /** A new item under `parent`: it opens to no one its folder doesn't, so only its fit is asked. */
  const checkNew = (
    orgId: AvalonOrgId,
    actor: FilesActor,
    viewer: Viewer,
    parent: ReadonlyArray<Row>,
    row: Row,
    allowOutsideSave = false,
  ) => {
    const after = [...parent, row];
    return checkChange({
      orgId,
      actor,
      viewer,
      outcomes: [{ before: reachOf(after), after }],
      whenWider: "keepNarrow",
      allowOutsideSave,
    });
  };
  /**
   * A new folder, or a file of `content` (its bytes kept already, or a doc's own), under `parent`
   * in the plan. Checked like any change; a role it takes is the live tree's.
   */
  const planNew = Effect.fn("AvalonFiles.planNew")(function* (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    parent: ReadonlyArray<Row>,
    fields: Omit<NewRow, "parentId" | "diskName" | "sha256" | "bytes">,
    op: "make" | "copy" | "upload",
    content?: Content,
    nameMode: "change" | "numbered" | "agent-save" = "change",
    allowOutsideSave = false,
  ) {
    const { orgId } = draft;
    const parentId = parent.at(-1)!.fileId;
    yield* checkNew(
      orgId,
      actor,
      { all: true },
      parent,
      sketch({
        kind: fields.kind,
        parentId,
        name: fields.name,
        audience: fields.audience ?? null,
        ownersOnly: fields.ownersOnly === true ? 1 : 0,
      }),
      allowOutsideSave,
    );
    const fileId = fields.fileId ?? (yield* freshId(draft));
    if (fields.role !== undefined && fields.role !== null)
      yield* planRelease(draft, actor, fields.role, fileId);
    const { name: shownName, diskName } = yield* freeNames(
      draft,
      parent,
      fields.name,
      fileId,
      fields.role != null ? "change" : op === "make" ? nameMode : "numbered",
    );
    const name = fields.role == null ? shownName : diskName;
    const outside = fields.outside ?? (yield* outsideTurnStamp(orgId, actor));
    const untrusted = fields.untrusted === true || outside !== undefined;
    const row = sketch({
      fileId,
      kind: fields.kind,
      parentId,
      name,
      diskName,
      audience: fields.audience ?? null,
      ownersOnly: fields.ownersOnly === true ? 1 : 0,
      role: fields.role ?? null,
      recordId: fields.recordId ?? null,
      docVersion: fields.docVersion ?? null,
      sha256: content?.sha256 ?? null,
      bytes: content?.bytes ?? null,
      mimeType: fields.mimeType ?? null,
      untrusted: untrusted ? 1 : 0,
    });
    draft.rows.set(fileId, row);
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        yield* insertRow(
          orgId,
          actor,
          {
            ...fields,
            name,
            fileId,
            parentId,
            diskName,
            sha256: content?.sha256 ?? null,
            bytes: content?.bytes ?? null,
            untrusted,
          },
          at,
        );
        if (outside !== undefined) yield* writeFileOutsideStamp(orgId, fileId, outside);
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId,
            op: op === "upload" ? "make" : op,
            toParent: parentId,
            toName: name,
            afterSha: content?.sha256 ?? null,
          },
          at,
        );
      }),
    );
    return row;
  });
  /** A folder Avalon makes for a role, made again if it was trashed; filed by role, never by name. */
  const ensureFolder = Effect.fn("AvalonFiles.ensureFolder")(function* (
    orgId: AvalonOrgId,
    role: string,
    name: string,
    parentId: string,
    audience: Audience,
  ) {
    const held = yield* roleRow(orgId, role);
    if (held !== undefined) return held.fileId;
    const draft = draftOf(orgId);
    const parent = yield* chainNow(draft, parentId);
    const system: FilesActor = { _tag: "system" };
    const made = yield* planNew(
      draft,
      system,
      newBatch(),
      parent,
      ownersRole(role)
        ? {
            kind: "folder",
            name: fileNameOf(name, ""),
            // Money's folders carry Avalon's mark alone, which Money opens; mail and found stay shut.
            audience: moneyRole(role) ? null : "owners",
            ownersOnly: true,
            role,
          }
        : { kind: "folder", name: fileNameOf(name, ""), audience, role },
      "make",
    );
    yield* run(draft.steps);
    const record = roleRecord(role);
    if (record !== undefined) yield* liveScopes(sql).openWithRecord(orgId, record);
    return made.fileId;
  });
  const initializeTree = Effect.fn("AvalonFiles.initializeTree")(function* (orgId: AvalonOrgId) {
    if (ready.has(orgId)) return;
    const [top] = yield* rowsBy(sql`f.org_id = ${orgId} AND f.parent_id IS NULL`);
    let rootId = top?.fileId;
    if (rootId === undefined) {
      const at = yield* Clock.currentTimeMillis;
      const fileId = yield* freshId(draftOf(orgId));
      yield* sql.withTransaction(
        insertRow(
          orgId,
          { _tag: "system" },
          { fileId, kind: "folder", parentId: null, name: "", audience: "team" },
          at,
        ),
      );
      rootId = fileId;
    }
    for (const folder of STARTING) {
      if ((yield* roleRow(orgId, folder.role)) !== undefined) continue;
      const parent =
        folder.parent === null
          ? rootId
          : ((yield* roleRow(orgId, folder.parent))?.fileId ?? rootId);
      yield* ensureFolder(orgId, folder.role, folder.name, parent, folder.audience);
    }
    ready.add(orgId);
  });
  const lockedChange = Effect.fn("AvalonFiles.lockedChange")(function* <A, E, R>(
    orgId: AvalonOrgId,
    effect: Effect.Effect<A, E, R>,
  ) {
    // A tap may own SQLite while another Files writer waits for it. Never queue there, or
    // mark a tree ready when the tap could still roll its folders back.
    if (Option.isSome(yield* Effect.serviceOption(sql.transactionService))) {
      if (ready.has(orgId)) {
        const result = yield* lock.withPermitsIfAvailable(1)(effect);
        if (Option.isSome(result)) return result.value;
      }
      return yield* new AvalonChatError({
        reason: "conflict",
        message: "Files is busy. Tap again.",
      });
    }
    return yield* lock.withPermits(1)(Effect.andThen(initializeTree(orgId), effect));
  });
  const ensureTree = Effect.fn("AvalonFiles.ensureTree")(function* (orgId: AvalonOrgId) {
    if (!ready.has(orgId)) yield* lockedChange(orgId, Effect.void);
  });
  const rootOf = Effect.fn("AvalonFiles.rootOf")(function* (orgId: AvalonOrgId) {
    yield* ensureTree(orgId);
    const [top] = yield* rowsBy(sql`f.org_id = ${orgId} AND f.parent_id IS NULL`);
    if (top === undefined) return yield* notFound;
    return top;
  });
  /**
   * The first `want` items this viewer may see, in the page's order: hidden items are passed
   * over before counting, so what a teammate is shown never depends on what they can't see.
   * The `skip` before those are counted and let go, so a late page holds no more than the first.
   */
  const firstVisible = Effect.fn("AvalonFiles.firstVisible")(function* <
    A extends { readonly fileId: string },
  >(
    orgId: AvalonOrgId,
    viewer: Viewer,
    page: (offset: number) => Effect.Effect<ReadonlyArray<A>, SqlError.SqlError>,
    want: number,
    keep: (chain: ReadonlyArray<Row>, row: A) => boolean,
    skip = 0,
  ) {
    const out: Array<ReadonlyArray<Row>> = [];
    // Hidden items only push a visible one later, so past the last row there is nothing to look for.
    if (skip > 0 && (yield* page(skip)).length === 0) return out;
    let left = skip;
    for (let offset = 0; out.length < want; offset += PAGE) {
      const rows = yield* page(offset);
      const shown = yield* visible(
        orgId,
        viewer,
        rows.map((row) => row.fileId),
      );
      for (const row of rows) {
        const chain = shown.get(row.fileId);
        if (chain === undefined || !keep(chain, row) || out.length >= want) continue;
        if (left > 0) left -= 1;
        else out.push(chain);
      }
      if (rows.length < PAGE) break;
    }
    return out;
  });
  /** The live folder Avalon files a client's or project's work in, by the record's id or old key. */
  const filedFolder = Effect.fn("AvalonFiles.filedFolder")(function* (
    orgId: AvalonOrgId,
    key: string,
  ) {
    const id = yield* currentRecordId(orgId, key).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (id === undefined) return undefined;
    return ((yield* roleRow(orgId, `project:${id}`)) ?? (yield* roleRow(orgId, `client:${id}`)))
      ?.fileId;
  });
  const trashRevision = (rows: ReadonlyArray<Row>) =>
    sha256Hex(
      JSON.stringify(
        rows.map((row) => [row.fileId, row.trashedAt, row.changedAt, row.name, row.sha256]),
      ),
    );
  const listedTrash = Effect.fn("AvalonFiles.listedTrash")((orgId: AvalonOrgId, viewer: Viewer) =>
    firstVisible(
      orgId,
      viewer,
      (offset) => sql<{ fileId: string }>`SELECT file_id AS "fileId" FROM avalon_files
        WHERE org_id = ${orgId} AND trashed_at IS NOT NULL
        ORDER BY trashed_at DESC, serial DESC LIMIT ${PAGE} OFFSET ${offset}`,
      TRASH_PAGE,
      trashedIn,
    ),
  );
  const list = Effect.fn("AvalonFiles.list")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    input: {
      readonly folderId?: string | undefined;
      readonly view?: "trash" | "recent" | undefined;
      readonly filedUnder?: string | undefined;
    },
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    const root = yield* rootOf(orgId);
    const filed =
      input.filedUnder === undefined ? undefined : yield* filedFolder(orgId, input.filedUnder);
    if (
      input.filedUnder !== undefined &&
      (filed === undefined || !(yield* visible(orgId, viewer, [filed])).has(filed))
    )
      return { path: [], items: [] };
    const now = yield* Clock.currentTimeMillis;
    if (input.view !== undefined) {
      const chains =
        input.view === "trash"
          ? yield* listedTrash(orgId, viewer)
          : yield* firstVisible(
              orgId,
              viewer,
              (offset) => sql<{ fileId: string }>`SELECT file_id AS "fileId" FROM avalon_files
                WHERE org_id = ${orgId} AND kind = 'file' AND trashed_at IS NULL
                ORDER BY changed_at DESC, serial DESC LIMIT ${PAGE} OFFSET ${offset}`,
              50,
              (chain) => !trashedIn(chain),
            );
      // A view of one client's or project's folder holds what is under it alone.
      const shown = chains.filter(
        (chain) => filed === undefined || chain.some((node) => node.fileId === filed),
      );
      const item = yield* itemsFor(orgId, viewer, shown, now, actor);
      const page: AvalonFilesListResult = {
        path: [],
        ...(input.view === "trash" && filed === undefined
          ? { trashRevision: trashRevision(shown.map((chain) => chain.at(-1)!)) }
          : {}),
        items: shown.map(item),
      };
      return page;
    }
    const folderChain = yield* seen(
      orgId,
      viewer,
      filed ?? input.folderId ?? root.fileId,
      "live",
      "read",
    );
    const folder = folderChain.at(-1)!;
    if (folder.kind !== "folder") return yield* notFound;
    const children = yield* rowsBy(
      sql`f.org_id = ${orgId} AND f.parent_id = ${folder.fileId} AND f.trashed_at IS NULL`,
    );
    const open = yield* visible(
      orgId,
      viewer,
      children.map((child) => child.fileId),
    );
    const visibleChains = children
      .filter((child) => open.has(child.fileId))
      .map((child) => [...folderChain, open.get(child.fileId)!.at(-1)!])
      .toSorted((a, b) =>
        a.at(-1)!.kind !== b.at(-1)!.kind
          ? a.at(-1)!.kind === "folder"
            ? -1
            : 1
          : a.at(-1)!.name.localeCompare(b.at(-1)!.name),
      );
    const item = yield* itemsFor(orgId, viewer, [folderChain, ...visibleChains], now, actor);
    return {
      folder: item(folderChain),
      path: stepsOf(folderChain),
      items: visibleChains.map(item),
    };
  });

  const resolvePath = Effect.fn("AvalonFiles.resolvePath")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    path: string,
  ) {
    const names = splitPath(path);
    if (!Array.isArray(names)) return yield* notFound;
    let at = (yield* rootOf(orgId)).fileId;
    for (const [index, name] of names.entries()) {
      const key = nameKey(name);
      const candidates = (yield* sql<{ fileId: string; name: string }>`SELECT file_id AS "fileId",
        name FROM avalon_files WHERE org_id = ${orgId} AND parent_id = ${at}
        AND trashed_at IS NULL ORDER BY serial`).filter((row) => nameKey(row.name) === key);
      const shown = yield* visible(
        orgId,
        viewer,
        candidates.map((row) => row.fileId),
      );
      const visibleOnes = candidates.filter((row) => shown.has(row.fileId));
      const exact = visibleOnes.filter((row) => row.name === name);
      const matches = exact.length > 0 ? exact : visibleOnes;
      if (matches.length === 0) return yield* notFound;
      if (matches.length > 1) {
        const list = matches.map((row) => `${row.name} (${row.fileId})`).join(", ");
        return yield* invalid(
          index < names.length - 1
            ? `More than one folder named “${name}” is here: ${list}. Call files_list with folderId to pick the right one, then open the file by id.`
            : `More than one item named “${name}” is here: ${list}. Pass id to open the one you mean.`,
        );
      }
      at = matches[0]!.fileId;
    }
    return yield* seen(orgId, viewer, at, "live", "read");
  });

  const get = Effect.fn("AvalonFiles.get")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    input: { readonly id: string } | { readonly path: string },
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    yield* rootOf(orgId);
    const chain =
      "id" in input
        ? yield* seen(orgId, viewer, input.id, "either", "read")
        : yield* resolvePath(orgId, viewer, input.path);
    const row = chain.at(-1)!;
    const now = yield* Clock.currentTimeMillis;
    const copy = row.kind === "file" && !trashedIn(chain) ? yield* storedOf(orgId, row) : undefined;
    const item = yield* itemsFor(orgId, viewer, [chain], now, actor);
    return {
      item: item(chain),
      path: stepsOf(chain),
      ...(copy === undefined
        ? {}
        : {
            open: {
              url: `${AVALON_FILES_ROUTE}/${encodeURIComponent(orgId)}/${row.fileId}`,
              name: row.name,
              mimeType: row.mimeType ?? "application/octet-stream",
              bytes: copy.bytes,
            },
          }),
    };
  });

  /**
   * A file's bytes for the bytes route, for this requester as they are now: a live file they may
   * open, by its stored bytes, whatever its size (the route streams it). Anything else is none, as
   * a file that isn't there.
   */
  const bytesFor = Effect.fn("AvalonFiles.bytesFor")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    fileId: string,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    const chain = (yield* readable(orgId, viewer, [fileId])).get(fileId);
    const row = chain?.at(-1);
    if (chain === undefined || row === undefined || row.kind !== "file" || trashedIn(chain))
      return undefined;
    const stored = yield* storedOf(orgId, row);
    return stored === undefined ? undefined : { ...stored, name: row.name };
  });
  /** Page by serial, not the number of results: an entire page can be in the Bin. */
  const exportPage = Effect.fn("AvalonFiles.exportPage")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    after: number,
  ) {
    const page = yield* sql<{ fileId: string; serial: number }>`
      SELECT file_id AS "fileId", serial FROM avalon_files WHERE org_id = ${orgId}
        AND serial > ${after} AND parent_id IS NOT NULL AND trashed_at IS NULL
      ORDER BY serial LIMIT ${PAGE}`;
    const shown = yield* visible(
      orgId,
      yield* viewerOf(orgId, actor),
      page.map((item) => item.fileId),
    );
    const items = [...shown].flatMap(([id, chain]) => {
      if (trashedIn(chain)) return [];
      // Display names can repeat. Files keeps disk names unique in each folder.
      const parts = chain.slice(1).map((item) => item.diskName);
      const path = parts.every((part) => typeof checkName(part) === "string")
        ? parts.join("/")
        : null;
      return [
        { id, path, kind: chain.at(-1)!.kind, invalidParts: path === null ? parts : undefined },
      ];
    });
    return {
      items,
      next: page.length < PAGE ? Option.none<number>() : Option.some(page.at(-1)!.serial),
    };
  });
  const readForAgent = Effect.fn("AvalonFiles.readForAgent")(function* (
    orgId: AvalonOrgId,
    actor: Extract<FilesActor, { readonly _tag: "agent" }>,
    ref: { readonly id: string } | { readonly path: string },
    offset: number,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    const chain =
      "id" in ref
        ? yield* seen(orgId, viewer, ref.id, "live", "read")
        : yield* resolvePath(orgId, viewer, ref.path);
    const row = chain.at(-1)!;
    if (row.kind !== "file") return yield* notFound;
    const sha = row.sha256;
    const stored = sha === null ? undefined : yield* storedOf(orgId, row);
    if (sha === null || stored === undefined)
      return yield* invalid("Avalon Flow doesn't have readable bytes for that file.");
    const body = yield* readContents(
      { ...stored, name: row.name, mimeType: row.mimeType },
      offset,
      extract,
    );
    // A person uploading a document doesn't vouch for its text. Follow its bytes across renames.
    const [upload] = yield* sql`SELECT 1 FROM avalon_file_changes WHERE org_id = ${orgId}
      AND file_id = ${row.fileId} AND op = 'make' AND actor_kind = 'person' AND after_sha = ${sha}`;
    const reach = reachOf(chain);
    let sensitive = reach.owners || reach.money === true;
    for (const gate of reach.gates) {
      if (sensitive) break;
      const at = gate.indexOf("@");
      if (at >= 0) sensitive = !(yield* docOpenBelowOwner(orgId, gate.slice(0, at)));
    }
    return {
      id: row.fileId,
      name: row.name,
      revision: sha,
      ...body,
      ...(sensitive ? { sensitive: true as const } : {}),
      ...(row.untrusted === 1 || upload !== undefined ? { untrusted: true as const } : {}),
    };
  });
  /** A file sent in this chat, by its name. Whoever asks has checked that the turn answers there. */
  const readSent = Effect.fn("AvalonFiles.readSent")(function* (
    orgId: AvalonOrgId,
    chatId: string,
    name: string,
    offset: number,
    shared: boolean,
  ) {
    const [sent] = yield* chatFiles(orgId, chatId, [name], shared);
    const [size] =
      sent === undefined
        ? []
        : yield* sql<{ bytes: number }>`SELECT json_extract(j.value, '$.sizeBytes') AS bytes
            FROM avalon_message_attachments a
            JOIN avalon_messages m ON m.org_id = a.org_id AND m.message_id = a.message_id,
              json_each(COALESCE(m.attachments_json, '[]')) j
            WHERE a.org_id = ${orgId} AND a.attachment_id = ${sent.attachmentId}
              AND json_extract(j.value, '$.id') = a.attachment_id LIMIT 1`;
    const path =
      sent === undefined
        ? null
        : resolveAttachmentPathById({
            attachmentsDir: roots.attachmentsDir,
            attachmentId: sent.attachmentId,
          });
    if (sent === undefined || size === undefined || path === null)
      return yield* invalid(`There is no file “${name}” in Files or this chat.`);
    const stored = { bytes: size.bytes, path, root: roots.attachmentsDir };
    return {
      id: sent.attachmentId,
      name: sent.name ?? name,
      revision: sent.attachmentId,
      untrusted: true as const,
      ...(yield* readContents(
        { ...stored, name: sent.name ?? name, mimeType: sent.mimeType },
        offset,
        extract,
      )),
    };
  });
  const search = Effect.fn("AvalonFiles.search")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    query: string,
    limit = 50,
    skip = 0,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    yield* rootOf(orgId);
    const key = storedNameKey(query.trim());
    if (key.length === 0) return { hits: [] };
    // Very long queries keep the old phrase match instead of silently dropping words.
    const parts = [...new Set(key.split(/\s+/))];
    const words = parts.length > SEARCH_WORDS ? [key] : parts;
    const people = yield* sql<{ personId: string; name: string }>`SELECT person_id AS "personId",
      display_name AS "name" FROM avalon_people WHERE org_id = ${orgId}`;
    const names = people.map(({ personId, name }) => ({ personId, name: storedNameKey(name) }));
    const inName = words.map((word) => sql`instr(f.name_key, ${word}) > 0`);
    const senders = words.map((word) =>
      names.filter(({ name }) => name.includes(word)).map(({ personId }) => personId),
    );
    const matches = senders.map((ids, at) => {
      return ids.length === 0
        ? inName[at]!
        : sql`(${inName[at]!} OR source.actor_id IN (SELECT value FROM json_each(${JSON.stringify(ids)})))`;
    });
    // A rename or move changes the last editor, not the sender. Only use the original
    // version when it would also appear in this viewer's activity.
    const sender = senders.some((ids) => ids.length > 0);
    const chains = yield* firstVisible(
      orgId,
      viewer,
      (offset) => sql<{ fileId: string; byName: number; readers: string | null }>`
        SELECT f.file_id AS "fileId", ${sql.and(inName)} AS "byName",
          ${sender ? sql`source.readers_json` : sql`NULL`} AS readers
        FROM avalon_files f
        ${
          sender
            ? sql`LEFT JOIN avalon_file_changes source ON source.seq = (
          SELECT MIN(seq) FROM avalon_file_changes WHERE org_id = f.org_id AND file_id = f.file_id
        ) AND source.op IN ('make', 'copy') AND source.actor_kind = 'person' AND source.coding_agent_key IS NULL`
            : sql``
        }
        WHERE f.org_id = ${orgId} AND f.parent_id IS NOT NULL AND f.trashed_at IS NULL
          AND ${sql.and(matches)}
        ORDER BY instr(f.name_key, ${key}) > 0 DESC, f.changed_at DESC, f.serial DESC LIMIT ${PAGE} OFFSET ${offset}`,
      limit,
      (chain, row) => !trashedIn(chain) && (row.byName === 1 || versionSeen(viewer, row.readers)),
      skip,
    );
    const now = yield* Clock.currentTimeMillis;
    const item = yield* itemsFor(orgId, viewer, chains, now, actor);
    return {
      hits: chains.map((chain) => ({ item: item(chain), path: stepsOf(chain) })),
    };
  });

  /**
   * Bytes an agent wrote, judged by content wherever they sit now: a person's copy or re-upload of
   * them is still the agent's words. `outsideOnly` keeps those from a turn whose words open no
   * address for `turn` (`writtenByEarlierCleanTurn`); the change row records the writing turn.
   */
  const agentWrittenShas = (
    turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
    outsideOnly: boolean,
  ) => sql`SELECT ch.after_sha FROM avalon_file_changes ch
    WHERE ch.org_id = ${turn.orgId} AND ch.actor_kind = 'agent' AND ch.after_sha IS NOT NULL
      AND ${outsideOnly ? sql`NOT ${writtenByEarlierCleanTurn(sql, turn, "ch.wakeup_id")}` : sql`1 = 1`}`;
  /** Whether a file's `sha` came from an agent turn whose addresses don't count for `actor`'s turn. */
  const agentWroteOutsideRule = Effect.fn("AvalonFiles.agentWroteOutsideRule")(function* (
    orgId: AvalonOrgId,
    actor: Extract<FilesActor, { readonly _tag: "agent" }>,
    fileId: string,
    sha: string,
  ) {
    const rows = yield* sql`SELECT 1 FROM avalon_files
      WHERE org_id = ${orgId} AND file_id = ${fileId} AND sha256 = ${sha}
        AND sha256 IN (${agentWrittenShas({ orgId, wakeupId: actor.wakeupId }, true)})`;
    return rows.length > 0;
  });

  // The hosts each stored text names, by how it was read and its sha256: those bytes never
  // change, so a refused address reads and parses a file once per server run, then only files that
  // name its host. Shared across companies: the same bytes name the same hosts. A failed read is
  // never kept, so it can't hide a file that reads later.
  const textHosts = new Map<string, ReadonlySet<string>>();
  const TEXT_HOSTS_KEPT = 4096;
  const rememberHosts = (key: string, hosts: ReadonlySet<string>) => {
    if (textHosts.size >= TEXT_HOSTS_KEPT) textHosts.delete(textHosts.keys().next().value!);
    textHosts.set(key, hosts);
  };
  const hostsKeyOf = (sha: string, mimeType: string | null) =>
    `${mimeType?.toLowerCase().split(";", 1)[0]?.trim() === "application/pdf" ? "pdf" : "text"}:${sha}`;
  /** Stored bytes as text, or undefined when they can't be read as text. */
  const textOf = (stored: Stored, mimeType: string | null) =>
    Effect.result(readAllText({ ...stored, mimeType })).pipe(
      Effect.map((read) => (read._tag === "Success" ? read.success : undefined)),
    );
  /**
   * Whether a person's own edit of a marked file leaves its mark. Only bytes it held before it could
   * first be marked (an outside turn's make or write, or a copy) come back clean, as by Undo; else it
   * stays while a marked host is in the new bytes (`markedHostSurvives`) or either can't be read.
   */
  const personEditKeepsMark = Effect.fn("AvalonFiles.personEditKeepsMark")(function* (
    orgId: AvalonOrgId,
    row: Row,
    next: Content,
  ) {
    if (!(yield* readFileOutsideStamps(orgId, [row.fileId])).has(row.fileId)) return false;
    const outsideTurn = (alias: string) =>
      sql.literal(`EXISTS (SELECT 1 FROM avalon_wakeup_outside_reads r
        WHERE r.org_id = ${alias}.org_id AND r.wakeup_id = ${alias}.wakeup_id)`);
    const [cleanBefore] = yield* sql`SELECT 1 FROM avalon_file_changes ch
      WHERE ch.org_id = ${orgId} AND ch.file_id = ${row.fileId} AND ch.after_sha = ${next.sha256}
        AND ch.coding_agent_key IS NULL
        AND ch.seq < (SELECT MIN(m.seq) FROM avalon_file_changes m
          WHERE m.org_id = ch.org_id AND m.file_id = ch.file_id
            AND (m.op = 'copy' OR (m.op IN ('make', 'write') AND ${outsideTurn("m")})))
        AND NOT EXISTS (SELECT 1 FROM avalon_file_changes o WHERE o.org_id = ${orgId}
          AND o.after_sha = ${next.sha256} AND ${outsideTurn("o")})
      LIMIT 1`;
    if (cleanBefore !== undefined) return false;
    const before = yield* verifiedCopyOf(orgId, row.sha256);
    const kept = yield* copyOf(orgId, next.sha256);
    if (before === undefined || kept === undefined) return true;
    const stamped = yield* textOf(before, row.mimeType);
    const after = yield* textOf(kept, row.mimeType);
    return stamped === undefined || after === undefined || markedHostSurvives(stamped, after);
  });
  /** Searches live text/PDF files visible to `actor` for a verbatim web address match. */
  const findWebAddress = Effect.fn("AvalonFiles.findWebAddress")(function* (
    orgId: AvalonOrgId,
    actor: Extract<FilesActor, { readonly _tag: "agent" }>,
    host: string,
    match: (text: string, allowBare?: boolean) => string | undefined,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    // The remembered hosts are as the URL parser spells them (punycode, dotted IPv4).
    const hostKey = webHostKey(URL.parse(`https://${host}`)?.hostname ?? host);
    const agentWritten = agentWrittenShas({ orgId, wakeupId: actor.wakeupId }, false);
    const candidates = yield* sql<{
      fileId: string;
      sha256: string;
      mimeType: string | null;
      recordId: string | null;
      docVersion: number | null;
      changedByKind: string;
      agentBytes: number;
    }>`SELECT file_id AS "fileId", sha256, mime_type AS "mimeType", record_id AS "recordId",
        doc_version AS "docVersion",
        changed_by_kind AS "changedByKind", sha256 IN (${agentWritten}) AS "agentBytes"
      FROM avalon_files
      WHERE org_id = ${orgId} AND kind = 'file' AND trashed_at IS NULL AND sha256 IS NOT NULL
        AND untrusted = 0
        AND changed_by_key IS NULL
        AND (changed_by_kind = 'person' OR sha256 IN (${agentWritten}))
        -- Who wrote the bytes decides, not who last renamed, moved or copied the file.
        AND sha256 NOT IN (${agentWrittenShas({ orgId, wakeupId: actor.wakeupId }, true)})
        AND NOT EXISTS (
          SELECT 1 FROM avalon_event_outside o
          WHERE o.org_id = avalon_files.org_id AND o.event_id = 'file-outside:' || avalon_files.file_id
        )
      ORDER BY changed_at DESC, serial DESC`;
    const readable = candidates.filter((row) => isReadableFileMime(row.mimeType));
    if (readable.length === 0) return undefined;
    const shown = yield* visible(
      orgId,
      viewer,
      readable.map((row) => row.fileId),
    );
    type CandidateFile = {
      readonly sha256: string;
      readonly recordId: string | null;
      readonly docVersion: number | null;
      readonly mimeType: string | null;
      readonly personTyped: boolean;
      readonly hostsKey: string;
    };
    const textFiles: Array<CandidateFile> = [];
    const pdfFiles: Array<CandidateFile> = [];
    const seenSha = new Set<string>();
    for (const row of readable) {
      const chain = shown.get(row.fileId);
      if (chain === undefined || trashedIn(chain)) continue;
      // Whose words a doc holds is for its own versions to say, not for who last saved it.
      const personTyped =
        row.recordId === null && row.changedByKind === "person" && row.agentBytes === 0;
      const hostsKey = hostsKeyOf(row.sha256, row.mimeType);
      const isPdf = hostsKey.startsWith("pdf:");
      const shaKey = `${hostsKey}:${personTyped ? "p" : "a"}`;
      if (seenSha.has(shaKey)) continue;
      seenSha.add(shaKey);
      (isPdf ? pdfFiles : textFiles).push({
        sha256: row.sha256,
        recordId: row.recordId,
        docVersion: row.docVersion,
        mimeType: row.mimeType,
        personTyped,
        hostsKey,
      });
    }
    for (const file of [...textFiles, ...pdfFiles]) {
      if (textHosts.get(file.hostsKey)?.has(hostKey) === false) continue;
      const copy = yield* storedOf(orgId, file);
      if (copy === undefined) continue;
      const read = yield* Effect.result(readAllText({ ...copy, mimeType: file.mimeType }));
      if (read._tag === "Failure") continue;
      const body = read.success;
      if (!textHosts.has(file.hostsKey)) rememberHosts(file.hostsKey, addressHostsIn(body));
      if (!body.toLowerCase().includes(host)) continue;
      const found = match(body, file.personTyped);
      if (found !== undefined) return found;
    }
    return undefined;
  });

  // What each stored text says, folded for looking through; as with the hosts, those bytes never change.
  const foldedTexts = new Map<string, string>();
  const FOLDED_KEPT = 200;
  const FOLDED_CHARS = 200_000;
  const SEARCHED = 200;
  const SEARCH_MS = 3_000;
  /** Texts whose last read failed. Tried again each search, once the others have had their turn. */
  const unreadTexts = new Set<string>();
  /**
   * Live files `actor` may open whose text has every one of these words, newest first. Only their
   * names: whoever reads one does it through `readForAgent`, which says whose text it is.
   * `partial` when files they may open weren't all read and looked through to the end.
   */
  const searchText = Effect.fn("AvalonFiles.searchText")(function* (
    orgId: AvalonOrgId,
    actor: Extract<FilesActor, { readonly _tag: "agent" }>,
    words: ReadonlyArray<string>,
    limit: number,
  ) {
    if (words.length === 0) return { found: [], partial: false };
    const until = (yield* Clock.currentTimeMillis) + SEARCH_MS;
    const left = Effect.map(Clock.currentTimeMillis, (now) => until - now);
    let partial = false;
    const viewer = yield* viewerOf(orgId, actor);
    // Counted among what they may open, so `partial` never tells of files they can't.
    const chains = yield* firstVisible(
      orgId,
      viewer,
      Effect.fnUntraced(function* (offset) {
        if ((yield* left) <= 0) {
          partial = true;
          return [];
        }
        // A doc's own text is searched where docs are.
        return yield* sql<{ fileId: string }>`SELECT file_id AS "fileId" FROM avalon_files
          WHERE org_id = ${orgId} AND kind = 'file' AND trashed_at IS NULL AND sha256 IS NOT NULL
            AND record_id IS NULL
          ORDER BY changed_at DESC, serial DESC LIMIT ${PAGE} OFFSET ${offset}`;
      }),
      SEARCHED + 1,
      (chain) => !trashedIn(chain) && isSearchableFile(chain.at(-1)!),
    );
    if (chains.length > SEARCHED) partial = true;
    const files = chains.slice(0, SEARCHED).map((chain, at) => {
      const row = chain.at(-1)!;
      const kind = previewKindOf(row);
      const key = kind === null ? hostsKeyOf(row.sha256!, row.mimeType) : `${kind}:${row.sha256}`;
      const isQuick = foldedTexts.has(key) || key.startsWith("text:");
      return { row, at, key, turn: unreadTexts.has(key) ? 2 : isQuick ? 0 : 1 };
    });
    // A PDF or an Office file can be slow to read, so the quick ones are read first. One newer than
    // the last of the matches so far is still read, and takes that one's place if it matches.
    files.sort((a, b) => a.turn - b.turn);
    const found: Array<{ readonly id: string; readonly name: string; readonly at: number }> = [];
    for (const { row, at, key } of files) {
      if (found.length >= limit && at > found.at(-1)!.at) {
        partial = true;
        continue;
      }
      const ms = yield* left;
      if (ms <= 0) {
        partial = true;
        break;
      }
      let text = foldedTexts.get(key);
      if (text === undefined) {
        // Half of what is left, so one that never finishes doesn't hide every one after it.
        const read = yield* Effect.gen(function* () {
          const copy = yield* verifiedCopyOf(orgId, row.sha256);
          if (copy === undefined) return undefined;
          return yield* readWhole(
            { ...copy, name: row.name, mimeType: row.mimeType },
            extract,
          ).pipe(Effect.catchTags({ AvalonChatError: () => Effect.undefined }));
        }).pipe(Effect.timeoutOption(ms / 2), Effect.map(Option.getOrUndefined));
        if (read === undefined) {
          partial = true;
          if (unreadTexts.size >= TEXT_HOSTS_KEPT)
            unreadTexts.delete(unreadTexts.keys().next().value!);
          unreadTexts.add(key);
          continue;
        }
        unreadTexts.delete(key);
        // One character more than is looked through tells that there is more.
        text = read.slice(0, FOLDED_CHARS + 1).toLowerCase();
        if (foldedTexts.size >= FOLDED_KEPT) foldedTexts.delete(foldedTexts.keys().next().value!);
        foldedTexts.set(key, text);
      }
      if (words.every((word) => text.includes(word))) {
        found.push({ id: row.fileId, name: row.name, at });
        found.sort((a, b) => a.at - b.at);
        if (found.length > limit) {
          found.pop();
          partial = true;
        }
      } else if (text.length > FOLDED_CHARS) partial = true;
    }
    return { found: found.map(({ id, name }) => ({ id, name })), partial };
  });

  const changed = (
    batchId: string,
    items: ReadonlyArray<AvalonFileItem>,
    placed?: ReadonlyArray<{
      readonly id: string;
      readonly folder: AvalonFileStep;
      readonly elsewhere: boolean;
      readonly renamed?: string;
    }>,
  ): AvalonFilesChanged => ({
    _tag: "changed",
    batchId,
    items,
    ...(placed === undefined ? {} : { placed }),
  });
  const itemsOf = Effect.fn("AvalonFiles.itemsOf")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    ids: ReadonlyArray<string>,
  ) {
    const shown = yield* visible(orgId, viewer, ids);
    const now = yield* Clock.currentTimeMillis;
    const item = yield* itemsFor(orgId, viewer, [...shown.values()], now);
    return ids.flatMap((id) => {
      const chain = shown.get(id);
      return chain === undefined ? [] : [item(chain)];
    });
  });
  const liveFolder = Effect.fn("AvalonFiles.liveFolder")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    folderId: string,
  ) {
    const chain = yield* seen(orgId, viewer, folderId);
    if (chain.at(-1)!.kind !== "folder") return yield* invalid("That isn't a folder.");
    return chain;
  });
  const nameOrFail = (raw: string) => {
    const name = checkName(raw);
    return typeof name === "string" ? Effect.succeed(name) : Effect.fail(invalid(name.refused));
  };

  const makeFolder = Effect.fn("AvalonFiles.makeFolder")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    parentId: string,
    rawName: string,
  ) {
    yield* guardChange(orgId, actor);
    const name = yield* nameOrFail(rawName);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const parent = yield* liveFolder(orgId, viewer, parentId);
        yield* guardAgentName(orgId, actor, parent);
        const draft = draftOf(orgId, viewer);
        const batchId = newBatch();
        const made = yield* planNew(
          draft,
          actor,
          batchId,
          parent,
          { kind: "folder", name },
          "make",
        );
        yield* run(draft.steps);
        return changed(batchId, yield* itemsOf(orgId, viewer, [made.fileId]));
      }),
    );
  });

  /** A new file of `content`, whose bytes are kept already or are a doc's own. */
  const addFile = Effect.fn("AvalonFiles.addFile")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    parentChain: ReadonlyArray<Row>,
    name: string,
    content: Content,
    extra: Omit<NewRow, "kind" | "name" | "parentId"> & { readonly mimeType: string },
    /** An agent's file after an outside read, which then carries the turn's outside mark. */
    allowOutsideSave = false,
    /** Saved with it, or not at all. */
    also: ReadonlyArray<Step> = [],
  ) {
    const draft = draftOf(orgId);
    const made = yield* planNew(
      draft,
      actor,
      batchId,
      parentChain,
      { ...extra, kind: "file", name },
      "make",
      content,
      "change",
      allowOutsideSave,
    );
    yield* run([...draft.steps, ...also]);
    return made.fileId;
  });

  /**
   * This person's own files in a folder, by the names they want to use again: every version was put
   * there by them, and the one there now is kept, so Undo and an earlier version still work.
   */
  const ownNamed = Effect.fn("AvalonFiles.ownNamed")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    actor: FilesActor,
    parentId: string,
    names: ReadonlyArray<string>,
  ) {
    const own = new Map<string, Row>();
    if (actor._tag !== "person") return own;
    const wanted = new Set(names.map(nameKey));
    const rows = (yield* rowsBy(sql`f.org_id = ${orgId} AND f.parent_id = ${parentId}
      AND f.trashed_at IS NULL AND f.kind = 'file' AND f.record_id IS NULL AND f.source_key IS NULL
      AND NOT EXISTS (SELECT 1 FROM avalon_file_changes c WHERE c.org_id = f.org_id
        AND c.file_id = f.file_id AND c.op IN ('make', 'write', 'copy')
        AND NOT (c.actor_kind = 'person' AND c.actor_id = ${actor.personId}))
      ORDER BY f.serial`)).filter((row) => wanted.has(nameKey(row.name)));
    const open = yield* changeable(
      orgId,
      viewer,
      rows.map((row) => row.fileId),
    );
    for (const row of rows)
      if (
        !own.has(nameKey(row.name)) &&
        open.has(row.fileId) &&
        (yield* verifiedCopyOf(orgId, row.sha256)) !== undefined
      )
        own.set(nameKey(row.name), row);
    return own;
  });

  const upload = Effect.fn("AvalonFiles.upload")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    parentId: string,
    attachments: ReadonlyArray<AvalonAttachment>,
    uploader: PendingUploadOwner,
    same: AvalonFilesUploadInput["same"] = "beside",
  ) {
    if (Option.isNone(store)) return yield* invalid("Uploads aren't available on this host.");
    const viewer = yield* viewerOf(orgId, actor);
    yield* rootOf(orgId);
    yield* liveFolder(orgId, viewer, parentId);
    const names = attachments.map((attachment) => checkName(attachment.name));
    const bad = names.find((name) => typeof name !== "string");
    if (bad !== undefined && typeof bad !== "string") return yield* invalid(bad.refused);
    const mine = () => ownNamed(orgId, viewer, actor, parentId, names as ReadonlyArray<string>);
    if (same === "ask") {
      const again = [...(yield* mine()).values()].map((row) => row.name);
      if (again.length > 0) return { _tag: "again", names: again } satisfies AvalonFilesAgain;
    }
    const claimed = yield* store.value.claim(attachments, uploader);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const parent = yield* liveFolder(orgId, viewer, parentId);
        const batchId = newBatch();
        const draft = draftOf(orgId, viewer);
        const ids: Array<string> = [];
        const over = same === "version" ? yield* mine() : new Map<string, Row>();
        for (const attachment of claimed.attachments) {
          const path = resolveAttachmentPathById({
            attachmentsDir: roots.attachmentsDir,
            attachmentId: attachment.id,
          });
          if (path === null) return yield* notFound;
          const name = checkName(attachment.name) as string;
          const content = yield* keepStoreFile(orgId, path);
          const had = over.get(nameKey(name));
          if (had !== undefined) {
            over.delete(nameKey(name));
            yield* planWrite(draft, actor, batchId, yield* chainNow(draft, had.fileId), content);
            ids.push(had.fileId);
            continue;
          }
          const made = yield* planNew(
            draft,
            actor,
            batchId,
            parent,
            { kind: "file", name, mimeType: attachment.mimeType },
            "upload",
            content,
          );
          ids.push(made.fileId);
        }
        yield* run(draft.steps);
        // Each upload's bytes are in the blob store now: its claimed file goes.
        yield* store.value.remove(claimed.attachments.map((attachment) => attachment.id));
        return changed(batchId, yield* itemsOf(orgId, viewer, ids));
      }),
    ).pipe(Effect.tapError(() => store.value.release(claimed)));
  });

  /** A copy's row as it would be: a plain item, no role or doc behind it, with this label. */
  const asCopy = (row: Row, audience: Audience): Row => ({
    ...row,
    role: null,
    recordId: null,
    docKey: null,
    whatWeSell: 0,
    // A copy is a plain file: no doc behind it, so nothing keeps it one person's own mail.
    privateTo: null,
    audience,
  });
  type CopyNode = {
    readonly source: ReadonlyArray<Row>;
    readonly parent: number;
    audience: Audience;
  };
  const nodesOf = (chain: ReadonlyArray<Row>, below: ReadonlyArray<ReadonlyArray<Row>>) => {
    const nodes: Array<CopyNode> = [
      { source: chain, parent: -1, audience: chain.at(-1)!.audience },
    ];
    for (const source of below) {
      const parent = nodes.findIndex(
        (node) => node.source.at(-1)!.fileId === source.at(-2)?.fileId,
      );
      if (parent >= 0) nodes.push({ source, parent, audience: source.at(-1)!.audience });
    }
    return nodes;
  };
  /** What a copy takes: the item, and only what under it this viewer may see. */
  const copyPlan = Effect.fn("AvalonFiles.copyPlan")(function* (
    draft: Draft,
    viewer: Viewer,
    chain: ReadonlyArray<Row>,
  ) {
    const below = yield* subtreeNow(draft, chain);
    const shown = yield* seenNow(draft, viewer, below);
    return nodesOf(
      chain,
      below.filter((source) => shown.has(source.at(-1)!.fileId)),
    );
  });
  /** What a move takes: the item and everything under it, seen or not, all of which moves. */
  const movePlan = Effect.fn("AvalonFiles.movePlan")(function* (
    draft: Draft,
    chain: ReadonlyArray<Row>,
  ) {
    return nodesOf(chain, yield* subtreeNow(draft, chain));
  });
  /** Each node of a plan as it would stand, its top under `under`, each row as `place` leaves it. */
  const outcomesOf = (
    plan: ReadonlyArray<CopyNode>,
    under: ReadonlyArray<Row>,
    place: (row: Row, top: boolean) => Row,
  ) => {
    const after: Array<ReadonlyArray<Row>> = [];
    return plan.map((node, n): Outcome => {
      const above = node.parent < 0 ? under : after[node.parent]!;
      after[n] = [...above, place(node.source.at(-1)!, node.parent < 0)];
      return { before: reachOf(node.source), after: after[n]!, beforeChain: node.source };
    });
  };

  /**
   * An item to `to` under `name`, its own label `audience`, in the plan; recorded as `op`, and a
   * changed label as a label line in the same batch, so Undo puts back both.
   */
  const planMove = Effect.fn("AvalonFiles.planMove")(function* (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
    to: ReadonlyArray<Row>,
    change: { readonly op: "move" | "rename"; readonly name: string; readonly audience: Audience },
  ) {
    const { orgId } = draft;
    const row = chain.at(-1)!;
    const toId = to.at(-1)!.fileId;
    const { diskName } = yield* freeNames(draft, to, change.name, row.fileId);
    draft.rows.set(row.fileId, {
      ...row,
      parentId: toId,
      name: change.name,
      diskName,
      audience: change.audience,
    });
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_files SET parent_id = ${toId}, name = ${change.name},
            name_key = ${storedNameKey(change.name)}, disk_name = ${diskName},
            disk_key = ${storedNameKey(diskName)}, audience = ${change.audience}
          WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        yield* touched(orgId, row.fileId, actor, at);
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId: row.fileId,
            op: change.op,
            fromParent: row.parentId,
            fromName: row.name,
            toParent: toId,
            toName: change.name,
          },
          at,
        );
        if (change.audience !== row.audience)
          yield* record(
            orgId,
            actor,
            batchId,
            {
              fileId: row.fileId,
              op: "label",
              fromParent: toId,
              toParent: toId,
              beforeAudience: row.audience,
              afterAudience: change.audience,
            },
            at,
          );
      }),
    );
  });
  /** The kept bytes a copy of this file takes: its restore copy, or a doc's bytes kept now. */
  const keptContent = Effect.fn("AvalonFiles.keptContent")(function* (
    orgId: AvalonOrgId,
    row: Row,
  ) {
    const unavailable = invalid(
      "Avalon Flow doesn't have that file's bytes, so nothing was copied.",
    );
    if (row.sha256 === null) return yield* unavailable;
    if (row.recordId === null) {
      const held = yield* verifiedCopyOf(orgId, row.sha256);
      if (held === undefined) return yield* unavailable;
      return { sha256: row.sha256, bytes: held.bytes };
    }
    const stored = yield* storedOf(orgId, row);
    if (stored === undefined) return yield* unavailable;
    const content = yield* "data" in stored
      ? keep(orgId, stored.data)
      : keepStoreFile(orgId, stored.path);
    if (content.sha256 !== row.sha256) return yield* unavailable;
    return content;
  });
  /** Makes a copy as planned: each item a plain new row, with the label the plan settled on. */
  const planCopy = Effect.fn("AvalonFiles.planCopy")(function* (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    plan: ReadonlyArray<CopyNode>,
    to: ReadonlyArray<Row>,
  ) {
    const made: Array<ReadonlyArray<Row>> = [];
    for (const node of plan) {
      const row = node.source.at(-1)!;
      const parent = node.parent < 0 ? to : made[node.parent]!;
      const fields = {
        kind: row.kind,
        name: row.name,
        audience: node.audience,
        ownersOnly: row.ownersOnly === 1,
        untrusted: row.untrusted === 1,
        mimeType: row.kind === "file" ? (row.mimeType ?? "application/octet-stream") : null,
      };
      const content = row.kind === "file" ? yield* keptContent(draft.orgId, row) : undefined;
      const copy = yield* planNew(draft, actor, batchId, parent, fields, "copy", content);
      made.push([...parent, copy]);
      // The copy's bytes are its source's, so its label says what they were written after too.
      const stamp =
        row.kind === "file"
          ? (yield* readFileOutsideStamps(draft.orgId, [row.fileId])).get(row.fileId)
          : undefined;
      if (stamp !== undefined)
        draft.steps.push(writeFileOutsideStamp(draft.orgId, copy.fileId, stamp));
    }
    return made[0]!.at(-1)!.fileId;
  });
  const planChildDocs = Effect.fn("AvalonFiles.planChildDocs")(function* (
    draft: Draft,
    actor: FilesActor,
    viewer: Viewer,
    nodes: ReadonlyArray<CopyNode>,
    outcomes: ReadonlyArray<Outcome>,
    refileChild: RefileChild | undefined,
  ) {
    for (const [n, node] of nodes.entries()) {
      const row = node.source.at(-1)!;
      if (node.parent < 0 || row.recordId === null) continue;
      const from = filedUnder(node.source);
      const to = filedUnder(outcomes[n]!.after);
      if (from === to) continue;
      if (
        from === null ||
        to === null ||
        !row.docKey ||
        !refileChild ||
        actor._tag !== "person" ||
        !actor.ownTap ||
        !(yield* hasFiles(draft.orgId, actor, viewer)) ||
        !(yield* seenNow(draft, viewer, [node.source])).has(row.fileId)
      )
        return yield* invalid(DOCS_INSIDE);
      draft.steps.push(refileChild(row.recordId, row.docKey, from, to));
    }
  });

  const moveOrCopy = (op: "move" | "copy") =>
    Effect.fn(`AvalonFiles.${op}`)(function* (
      orgId: AvalonOrgId,
      actor: FilesActor,
      ids: ReadonlyArray<string>,
      toId: string,
      whenWider?: AvalonFilesWhenWider,
      plan?: string,
      /** A doc's own move (`docItems.ts`): each moved item kept to the owners, in the same change. */
      keepToOwners?: boolean,
      refileChild?: RefileChild,
    ) {
      yield* guardChange(orgId, actor);
      const viewer = yield* viewerOf(orgId, actor);
      return yield* lockedChange(
        orgId,
        Effect.gen(function* () {
          const to = yield* liveFolder(orgId, viewer, toId);
          const chains: Array<ReadonlyArray<Row>> = [];
          for (const id of new Set(ids)) {
            const chain = yield* seen(orgId, viewer, id);
            const row = chain.at(-1)!;
            if (row.parentId === null) return yield* invalid(TOP);
            if (to.some((node) => node.fileId === row.fileId))
              return yield* invalid("A folder can't go inside itself.");
            if (op === "move" && row.parentId === toId) continue;
            if (op === "move") yield* guardAgentFolder(orgId, actor, viewer, chain);
            chains.push(chain);
          }
          const draft = draftOf(orgId, viewer);
          const plans: Array<ReadonlyArray<CopyNode>> = [];
          for (const chain of chains)
            plans.push(
              op === "copy" ? yield* copyPlan(draft, viewer, chain) : yield* movePlan(draft, chain),
            );
          // Every node each item takes with it, as it would stand: one proposal, one check.
          const outcomes: Array<Outcome> = [];
          const owner: Array<CopyNode> = [];
          for (const plan of plans) {
            outcomes.push(
              ...outcomesOf(plan, to, (row, top) =>
                op === "copy"
                  ? asCopy(row, row.audience)
                  : top
                    ? { ...row, parentId: toId, ...(keepToOwners ? { audience: "owners" } : {}) }
                    : row,
              ),
            );
            owner.push(...plan);
          }
          const proposal: Proposal = {
            orgId,
            actor,
            viewer,
            outcomes,
            whenWider: whenWider ?? "ask",
            ask: {
              key: askKey(op, toId, ...[...new Set(ids)].toSorted()),
              plan: whenWider === "widen" ? plan : undefined,
            },
          };
          if (op === "move")
            yield* planChildDocs(draft, actor, viewer, owner, outcomes, refileChild);
          const verdict = yield* checkChange(proposal);
          if (verdict._tag === "wider") return verdict satisfies AvalonFilesChangeResult;
          // Kept narrow: a copied node to the owners; a moved item at its top, which covers all below.
          for (const n of verdict.narrow) {
            const node = owner[n]!;
            const top = op === "move" ? plans.find((plan) => plan.includes(node))![0]! : node;
            top.audience = "owners";
          }
          const batchId = newBatch();
          const out: Array<string> = [];
          for (const plan of plans) {
            const node = plan[0]!;
            const row = node.source.at(-1)!;
            const there = yield* chainNow(draft, toId);
            if (op === "copy") {
              out.push(yield* planCopy(draft, actor, batchId, plan, there));
              continue;
            }
            yield* planMove(draft, actor, batchId, yield* chainNow(draft, row.fileId), there, {
              op: "move",
              name: row.name,
              audience: keepToOwners === true ? "owners" : node.audience,
            });
            out.push(row.fileId);
          }
          const again = yield* runPlanned(draft.steps, verdict, proposal, [toId, ...ids]);
          if (again !== undefined) return again satisfies AvalonFilesChangeResult;
          return changed(batchId, yield* itemsOf(orgId, viewer, out));
        }),
      );
    });

  const rename = Effect.fn("AvalonFiles.rename")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    id: string,
    rawName: string,
  ) {
    yield* guardChange(orgId, actor);
    const name = yield* nameOrFail(rawName);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const chain = yield* seen(orgId, viewer, id);
        const row = chain.at(-1)!;
        if (row.parentId === null) return yield* invalid(TOP);
        if (row.recordId !== null) return yield* invalid(DOC_IN_DOCS);
        if (row.name === name) return changed(newBatch(), yield* itemsOf(orgId, viewer, [id]));
        yield* guardAgentName(orgId, actor, chain);
        yield* guardAgentFolder(orgId, actor, viewer, chain);
        yield* checkChange({
          orgId,
          actor,
          viewer,
          outcomes: [{ before: reachOf(chain), after: [...chain.slice(0, -1), { ...row, name }] }],
          whenWider: "require",
        });
        const draft = draftOf(orgId, viewer);
        const batchId = newBatch();
        yield* planMove(draft, actor, batchId, chain, chain.slice(0, -1), {
          op: "rename",
          name,
          audience: row.audience,
        });
        yield* run(draft.steps);
        return changed(batchId, yield* itemsOf(orgId, viewer, [id]));
      }),
    );
  });

  // Build the same Files draft for the preview and the owner's tap. Only the tap runs it,
  // in one undo batch, and it never substitutes for the separate widening confirmation.
  const filing = Effect.fn("AvalonFiles.filing")(function* (
    orgId: AvalonOrgId,
    agent: Extract<FilesActor, { _tag: "agent" }>,
    owner: AvalonPersonId,
    changes: FilingPlan["changes"],
    approved?: string,
  ) {
    const viewer = yield* viewerOf(orgId, { ...agent, people: [...agent.people, owner] });
    const actor = { _tag: "person", personId: owner, ownTap: false } as const;
    const draft = draftOf(orgId, viewer);
    const batch = newBatch();
    const lines: string[] = [];
    const path = (chain: ReadonlyArray<Row>) =>
      chain
        .map((row) => row.name)
        .filter(Boolean)
        .join(" / ") || "Files";
    const open = Effect.fnUntraced(function* (id: string) {
      const chain = yield* chainNow(draft, id);
      if (!chain.length || trashedIn(chain) || !(yield* seenNow(draft, viewer, [chain])).has(id))
        return yield* notFound;
      return chain;
    });
    for (const change of changes) {
      const name = "name" in change ? change.name.normalize("NFC") : undefined;
      if (name !== undefined) {
        // Ignore a document suffix, which otherwise looks like a bare host.
        const stem =
          change.op === "rename"
            ? name.replace(
                /\.(pdf|txt|md|csv|docx?|xlsx?|pptx?|od[ts]|rtf|epub|ipynb|png|jpe?g)$/i,
                "",
              )
            : name;
        if (
          typeof checkName(name) !== "string" ||
          name.length > 120 ||
          /[\p{Cf}\p{Zl}\p{Zp}]/u.test(name) ||
          standingTitle(stem, true) !== stem
        )
          return yield* refused("Choose a short name without links, slashes or hidden characters.");
      }
      if (change.op === "make") {
        const parent = yield* open(change.parentId);
        if (parent.at(-1)?.kind !== "folder") return yield* notFound;
        yield* guardAgentName(orgId, agent, parent);
        yield* planNew(
          draft,
          actor,
          batch,
          parent,
          { kind: "folder", name: name!, fileId: change.id },
          "make",
        );
        lines.push(`Create “${name}” in ${path(parent)}`);
        continue;
      }
      if (change.op === "trash") {
        const chain = yield* open(change.id);
        const row = chain.at(-1)!;
        if (!row.parentId || row.recordId !== null)
          return yield* invalid("Open this item in Files to change it.");
        yield* guardAgentFolder(orgId, agent, viewer, chain);
        if (
          !viewer.all &&
          (filingRole(row.role) !== null ||
            (yield* subtreeNow(draft, chain)).some((at) => filingRole(at.at(-1)!.role) !== null))
        )
          return yield* refused(OWNERS_ONLY);
        yield* planTrash(draft, actor, viewer, batch, chain);
        lines.push(`Move ${path(chain)} to Trash`);
        continue;
      }
      if (change.op === "restore") {
        const chain = yield* chainNow(draft, change.id);
        const row = chain.at(-1);
        if (
          !chain.length ||
          row === undefined ||
          row.trashedAt === null ||
          !(yield* seenNow(draft, viewer, [chain])).has(change.id)
        )
          return yield* notFound;
        if (row.recordId !== null) return yield* invalid("Open this item in Files to change it.");
        yield* guardAgentFolder(orgId, agent, viewer, chain);
        const placed = yield* planRestore(draft, actor, batch, chain, "change");
        lines.push(`Restore “${row.name}” to ${placed.folder.name || "Files"}`);
        continue;
      }
      const chain = yield* open(change.id);
      const row = chain.at(-1)!;
      if (!row.parentId || row.recordId !== null)
        return yield* invalid("Open this item in Files to change it.");
      yield* guardAgentFolder(orgId, agent, viewer, chain);
      const to = change.op === "move" ? yield* open(change.toId) : chain.slice(0, -1);
      if (to.at(-1)?.kind !== "folder" || to.some((node) => node.fileId === row.fileId))
        return yield* invalid("Choose another folder.");
      if (name) yield* guardAgentName(orgId, agent, chain);
      const plan = yield* movePlan(draft, chain);
      const outcomes = outcomesOf(plan, to, (one) => one);
      if (
        plan.some(
          (node, i) =>
            node.source.at(-1)!.recordId !== null &&
            filedUnder(node.source) !== filedUnder(outcomes[i]!.after),
        )
      )
        return yield* invalid(DOCS_INSIDE);
      yield* checkChange({ orgId, actor, viewer, outcomes, whenWider: "require" });
      yield* planMove(draft, actor, batch, chain, to, {
        op: change.op,
        name: name ?? row.name,
        audience: row.audience,
      });
      lines.push(
        name ? `Rename ${path(chain)} to “${name}”` : `Move ${path(chain)} to ${path(to)}`,
      );
    }
    const detail = lines.join("\n");
    const seal = shortHash(stableStringify([changes, detail, [...draft.stored.values()]]), 32);
    if (approved !== undefined) {
      if (approved !== seal)
        return yield* invalid("Files changed. Ask again to review the latest names and folders.");
      // The tap holds a SQL transaction. Never wait here for a Files writer waiting on it.
      if (Option.isNone(yield* lock.withPermitsIfAvailable(1)(run(draft.steps))))
        return yield* invalid("Files is busy. Tap Apply again.");
    }
    return { detail, seal, batchId: batch };
  });

  /**
   * The one way into Trash. What the asker can't see in a folder, and any doc (Docs' own to
   * delete), first moves up to its parent, no wider than it was: the asker's change in the same
   * batch, so Undo puts it back. Answers the docs the asker saw in it, where they are now.
   */
  const trashedSince = new Map<string, bigint>();
  const trashKey = (orgId: AvalonOrgId, fileId: string) => `${orgId}/${fileId}`;
  const planTrash = Effect.fn("AvalonFiles.planTrash")(function* (
    draft: Draft,
    actor: FilesActor,
    viewer: Viewer,
    batchId: string,
    chain: ReadonlyArray<Row>,
  ) {
    const { orgId } = draft;
    const below = yield* subtreeNow(draft, chain);
    const shown = yield* seenNow(draft, viewer, below);
    const kept = new Set(
      below.flatMap((at) => {
        const row = at.at(-1)!;
        return !shown.has(row.fileId) || row.recordId !== null ? [row.fileId] : [];
      }),
    );
    const parent = chain.slice(0, -1);
    const movedUp: Array<string> = [];
    for (const at of below) {
      const row = at.at(-1)!;
      // Only the topmost: what is under a kept item moves along with it.
      if (!kept.has(row.fileId) || at.slice(chain.length, -1).some((node) => kept.has(node.fileId)))
        continue;
      const verdict = yield* checkChange({
        orgId,
        actor,
        viewer: { all: true },
        outcomes: [
          { before: reachOf(at), after: [...parent, { ...row, parentId: parent.at(-1)!.fileId }] },
        ],
        whenWider: "keepNarrow",
      });
      const narrow = verdict._tag === "go" && verdict.narrow.size > 0;
      yield* planMove(draft, actor, batchId, at, parent, {
        op: "move",
        name: row.name,
        audience: narrow ? "owners" : row.audience,
      });
      if (row.recordId !== null && shown.has(row.fileId)) movedUp.push(row.fileId);
    }
    const now = yield* chainNow(draft, chain.at(-1)!.fileId);
    const row = now.at(-1)!;
    const reach = yield* encodeReach(reachOf(now));
    draft.rows.set(row.fileId, {
      ...row,
      trashedAt: yield* Clock.currentTimeMillis,
      trashedReach: reach,
    });
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        const observedAt = yield* Clock.monotonicTimeNanos;
        yield* sql.afterCommit(
          Effect.sync(() => void trashedSince.set(trashKey(orgId, row.fileId), observedAt)),
        );
        const by = actorColumns(actor);
        yield* sql`UPDATE avalon_files SET trashed_at = ${at}, trashed_by_kind = ${by.kind},
            trashed_by_id = ${by.id}, trashed_by_key = ${by.key}, trashed_reach_json = ${reach}
          WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId: row.fileId,
            op: "trash",
            fromParent: row.parentId,
            fromName: row.name,
            beforeSha: row.sha256,
          },
          at,
        );
      }),
    );
    if (movedUp.length === 0) return [];
    const folder = parent.at(-1)!;
    const still = yield* seenNow(
      draft,
      viewer,
      yield* Effect.forEach(movedUp, (id) => chainNow(draft, id)),
    );
    return movedUp.flatMap((id) =>
      still.has(id)
        ? [{ id, folder: { id: folder.fileId, name: folder.name }, elsewhere: true }]
        : [],
    );
  });
  const planTrashedName = (draft: Draft, fileId: string, name: string) => {
    const row = draft.rows.get(fileId)!;
    if (row.name === name) return;
    draft.rows.set(fileId, { ...row, name });
    draft.steps.push(
      sql`UPDATE avalon_files SET name = ${name}, name_key = ${storedNameKey(name)}
        WHERE org_id = ${draft.orgId} AND file_id = ${fileId}`.pipe(Effect.asVoid),
    );
  };
  /** Plans each item into Trash; one already there with a folder of the plan goes with it. */
  const planTrashAll = Effect.fn("AvalonFiles.planTrashAll")(function* (
    draft: Draft,
    actor: FilesActor,
    viewer: Viewer,
    batchId: string,
    ids: ReadonlyArray<string>,
  ) {
    const movedUp: Array<Effect.Success<ReturnType<typeof planTrash>>[number]> = [];
    for (const id of ids) {
      const chain = yield* chainNow(draft, id);
      if (chain.length > 0 && !trashedIn(chain))
        movedUp.push(...(yield* planTrash(draft, actor, viewer, batchId, chain)));
    }
    return movedUp;
  });
  const trashItems = Effect.fn("AvalonFiles.trashItems")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    viewer: Viewer,
    batchId: string,
    chains: ReadonlyArray<ReadonlyArray<Row>>,
  ) {
    const draft = draftOf(orgId);
    const movedUp = yield* planTrashAll(
      draft,
      actor,
      viewer,
      batchId,
      chains.map((chain) => chain.at(-1)!.fileId),
    );
    yield* run(draft.steps);
    return movedUp;
  });
  const trash = Effect.fn("AvalonFiles.trash")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    ids: ReadonlyArray<string>,
  ) {
    yield* guardChange(orgId, actor);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const chains: Array<ReadonlyArray<Row>> = [];
        for (const id of new Set(ids)) {
          const chain = yield* seen(orgId, viewer, id);
          const row = chain.at(-1)!;
          if (row.parentId === null) return yield* invalid(TOP);
          if (row.recordId !== null) return yield* invalid(DOC_IN_DOCS);
          yield* guardAgentFolder(orgId, actor, viewer, chain);
          // A folder Avalon files by (a client's, a project's, Company), or one holding such a folder:
          // its docs would lose their home.
          if (
            !viewer.all &&
            (filingRole(row.role) !== null ||
              (yield* subtreeNow(draftOf(orgId), chain)).some(
                (at) => filingRole(at.at(-1)!.role) !== null,
              ))
          )
            return yield* refused(OWNERS_ONLY);
          chains.push(chain);
        }
        const batchId = newBatch();
        const movedUp = yield* trashItems(orgId, actor, viewer, batchId, chains);
        return changed(
          batchId,
          yield* itemsOf(
            orgId,
            viewer,
            chains.map((chain) => chain.at(-1)!.fileId),
          ),
          movedUp.length === 0 ? undefined : movedUp,
        );
      }),
    );
  });

  /**
   * Back where it was, or into the nearest folder above it that is still there, saying which.
   * Never wider than when it was trashed, and kept to the owners when its folder is gone. Beside
   * something of its name it takes a numbered one; a plan already worded to a person refuses.
   */
  const planRestore = Effect.fn("AvalonFiles.planRestore")(function* (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
    named: "numbered" | "change" = "numbered",
  ) {
    const { orgId } = draft;
    const row = chain.at(-1)!;
    const above = chain.slice(0, -1);
    let home = above.length;
    while (home > 1 && trashedIn(above.slice(0, home))) home -= 1;
    const homeChain = home === 0 ? [yield* rootOf(orgId)] : above.slice(0, home);
    const folder = homeChain.at(-1)!;
    const elsewhere = folder.fileId !== row.parentId;
    // Never under a wider gate than it had in Trash (owners, team, a client's or project's people);
    // who belongs to that gate is today's, as for any file never trashed.
    // A role a live folder holds now stays with it: this one comes back giving it up, gate kept.
    const role =
      row.role !== null && (yield* roleTaken(draft, row.role, row.fileId))
        ? released(row.role, row.fileId)
        : row.role;
    if (role !== null && filingRole(role) !== null)
      yield* planRelease(draft, actor, role, row.fileId);
    const landed = {
      ...row,
      parentId: folder.fileId,
      role,
      trashedAt: null,
      trashedByKind: null,
      trashedById: null,
      trashedByKey: null,
      trashedReach: null,
    };
    const outcomes = outcomesOf(yield* movePlan(draft, chain), homeChain, (one, top) =>
      top ? landed : one,
    ).map((outcome, n) =>
      n === 0 ? { ...outcome, before: reachIn(row) ?? reachOf(chain) } : outcome,
    );
    const verdict = yield* checkChange({
      orgId,
      actor,
      viewer: { all: true },
      outcomes,
      whenWider: "keepNarrow",
    });
    const narrow =
      row.audience !== "owners" &&
      (elsewhere || (verdict._tag === "go" && verdict.narrow.size > 0));
    const audience = narrow ? "owners" : row.audience;
    const { name, diskName } = yield* freeNames(draft, homeChain, row.name, row.fileId, named);
    draft.rows.set(row.fileId, { ...landed, name, diskName, audience });
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_files SET trashed_at = NULL, trashed_by_kind = NULL,
            trashed_by_id = NULL, trashed_by_key = NULL, trashed_reach_json = NULL, parent_id = ${folder.fileId},
            name = ${name}, name_key = ${storedNameKey(name)}, disk_name = ${diskName},
            disk_key = ${storedNameKey(diskName)}, audience = ${audience}, role = ${role}
          WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        yield* sql.afterCommit(
          Effect.sync(() => void trashedSince.delete(trashKey(orgId, row.fileId))),
        );
        yield* touched(orgId, row.fileId, actor, at);
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId: row.fileId,
            op: "restore",
            fromParent: row.parentId,
            fromName: row.name,
            toParent: folder.fileId,
            toName: name,
            afterSha: row.sha256,
          },
          at,
        );
        if (narrow)
          yield* record(
            orgId,
            actor,
            batchId,
            {
              fileId: row.fileId,
              op: "label",
              fromParent: folder.fileId,
              toParent: folder.fileId,
              beforeAudience: row.audience,
              afterAudience: "owners",
            },
            at,
          );
      }),
    );
    return {
      id: row.fileId,
      folder: { id: folder.fileId, name: folder.name },
      elsewhere,
      ...(name === row.name ? {} : { renamed: name }),
    };
  });
  const restoreOne = Effect.fn("AvalonFiles.restoreOne")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
  ) {
    const draft = draftOf(orgId);
    const placed = yield* planRestore(draft, actor, batchId, chain);
    yield* run(draft.steps);
    return placed;
  });
  /**
   * A folder back in its place takes back what its way into Trash moved out of it, docs above all,
   * each still where that left it and under the label it has now. Only what the asker sees, and
   * only where its home and who can open it stay the same; anything else stays where it is.
   */
  const planKeptBack = Effect.fn("AvalonFiles.planKeptBack")(function* (
    draft: Draft,
    actor: FilesActor,
    viewer: Viewer,
    batchId: string,
    folderId: string,
  ) {
    const { orgId } = draft;
    const [last] = yield* sql<{ batchId: string }>`SELECT batch_id AS "batchId"
      FROM avalon_file_changes WHERE org_id = ${orgId} AND file_id = ${folderId} AND op = 'trash'
      ORDER BY seq DESC LIMIT 1`;
    if (last === undefined) return;
    for (const step of (yield* changesOf(orgId, last.batchId)).toReversed()) {
      if (step.op !== "move" || step.fromParent === null) continue;
      const chain = yield* chainNow(draft, step.fileId);
      const row = chain.at(-1);
      if (
        row === undefined ||
        trashedIn(chain) ||
        row.parentId !== step.toParent ||
        row.name !== step.toName
      )
        continue;
      const back = yield* chainNow(draft, step.fromParent);
      if (trashedIn(back) || !back.some((node) => node.fileId === folderId)) continue;
      if ((yield* seenNow(draft, viewer, [chain, back])).size !== 2) continue;
      const outcomes = outcomesOf(yield* movePlan(draft, chain), back, (one, top) =>
        top ? { ...one, parentId: step.fromParent } : one,
      );
      if (outcomes.some((one) => filedUnder(one.beforeChain!) !== filedUnder(one.after))) continue;
      if (
        outcomes.some(({ before, after }) => {
          const reach = reachOf(after);
          return exceeds(reach, before) || exceeds(before, reach);
        })
      )
        continue;
      // Planned for nobody: a name taken since only numbers its file on disk, never refuses.
      yield* planMove({ ...draft, viewer: undefined }, actor, batchId, chain, back, {
        op: "move",
        name: row.name,
        audience: row.audience,
      });
    }
  });
  const restore = Effect.fn("AvalonFiles.restore")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    ids: ReadonlyArray<string>,
  ) {
    yield* guardChange(orgId, actor);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const chains: Array<ReadonlyArray<Row>> = [];
        for (const id of new Set(ids)) {
          const chain = yield* seen(orgId, viewer, id, "trashed");
          if (chain.at(-1)!.recordId !== null) return yield* invalid(DOC_IN_DOCS);
          yield* guardAgentFolder(orgId, actor, viewer, chain);
          chains.push(chain);
        }
        const batchId = newBatch();
        const draft = draftOf(orgId, viewer);
        // A folder before what was in it, so each comes back into its own folder where it can.
        const placed = yield* Effect.forEach(
          chains.toSorted((a, b) => a.length - b.length),
          (chain) =>
            chainNow(draft, chain.at(-1)!.fileId).pipe(
              // An agent's tool can't say a new name back, so a taken one still refuses it.
              Effect.flatMap((current) =>
                planRestore(
                  draft,
                  actor,
                  batchId,
                  current,
                  actor._tag === "agent" ? "change" : "numbered",
                ),
              ),
            ),
        );
        // A person's own restore only: an agent's tool can't say what else came back.
        if (actor._tag !== "agent")
          for (const one of placed)
            if (!one.elsewhere) yield* planKeptBack(draft, actor, viewer, batchId, one.id);
        yield* run(draft.steps);
        return changed(
          batchId,
          yield* itemsOf(
            orgId,
            viewer,
            placed.map((one) => one.id),
          ),
          placed,
        );
      }),
    );
  });

  /**
   * Deletes for good what is in Trash: each item, what is under it, their rows and the copies
   * nothing else names, in one transaction. An item trashed on its own inside one of them stays in
   * Trash, at the top of Files. The blobs go with the next garbage collection.
   */
  const purge = Effect.fn("AvalonFiles.purge")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    asked: ReadonlyArray<Row>,
    viewer?: Viewer,
  ) {
    const batchId = newBatch();
    const indexed = yield* rowsBy(sql`f.org_id = ${orgId} ORDER BY f.serial`);
    // A record that holds a file keeps it: it stays in Trash until it is taken off there.
    const onRecords = yield* heldByRecords(
      orgId,
      indexed.flatMap((row) => (row.kind === "file" ? [row.fileId] : [])),
    );
    const rows = asked.filter((row) => !onRecords.has(row.fileId));
    const byId = new Map(indexed.map((row) => [row.fileId, row]));
    const bySlot = new Map(rows.map((row) => [row.fileId, [row]]));
    const descendants: Array<{
      readonly row: Row;
      readonly slot: Row;
      readonly chain: ReadonlyArray<Row>;
    }> = [];
    for (const row of indexed)
      if (row.trashedAt === null) {
        const chain = chainIn(byId, row.fileId);
        const slot = chain.findLast((node) => node.trashedAt !== null);
        if (slot !== undefined && bySlot.has(slot.fileId)) descendants.push({ row, slot, chain });
      }
    const shown =
      viewer === undefined || viewer.all || descendants.length === 0
        ? undefined
        : yield* visible(
            orgId,
            viewer,
            descendants.map((one) => one.row.fileId),
          );
    const hidden = new Set(
      descendants.flatMap(({ row: { fileId } }) =>
        onRecords.has(fileId) || shown?.has(fileId) === false ? [fileId] : [],
      ),
    );
    const keptHidden: Array<{ readonly row: Row; readonly slot: Row; readonly reach: string }> = [];
    for (const one of descendants) {
      if (!hidden.has(one.row.fileId)) {
        bySlot.get(one.slot.fileId)!.push(one.row);
        continue;
      }
      if (!hidden.has(one.row.parentId ?? ""))
        keptHidden.push({
          row: one.row,
          slot: one.slot,
          reach: yield* encodeReach(reachOf(one.chain)),
        });
    }
    const root = indexed.find((one) => one.parentId === null);
    yield* run([
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        if (root !== undefined)
          for (const { row, slot, reach } of keptHidden)
            yield* sql`UPDATE avalon_files SET parent_id = ${root.fileId},
                trashed_at = ${slot.trashedAt}, trashed_by_kind = ${slot.trashedByKind},
                trashed_by_id = ${slot.trashedById}, trashed_by_key = ${slot.trashedByKey},
                trashed_reach_json = ${reach}
              WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        for (const purged of [...bySlot.values()].flat()) {
          yield* record(
            orgId,
            actor,
            batchId,
            {
              fileId: purged.fileId,
              op: "purge",
              fromParent: purged.parentId,
              fromName: purged.name,
              beforeSha: purged.sha256,
            },
            at,
          );
          if (root !== undefined)
            yield* sql`UPDATE avalon_files SET parent_id = ${root.fileId}
              WHERE org_id = ${orgId} AND parent_id = ${purged.fileId} AND trashed_at IS NOT NULL`;
          yield* sql`DELETE FROM avalon_files WHERE org_id = ${orgId} AND file_id = ${purged.fileId}`;
          // Deleted for good: a doc kept in Trash from before the move is never filed again.
          if (purged.recordId !== null)
            yield* sql`DELETE FROM avalon_files_trash_kept
              WHERE org_id = ${orgId} AND record_id = ${purged.recordId}`;
          yield* dropFileOutsideStamp(orgId, purged.fileId);
        }
        yield* sql.afterCommit(
          Effect.sync(() => {
            for (const row of rows) trashedSince.delete(trashKey(orgId, row.fileId));
          }),
        );
      }),
    ]);
    yield* dropUnusedCopies(orgId);
    // What a record keeps and the asker sees: it stays in Trash, and only how many is told.
    const kept =
      asked.length -
      rows.length +
      keptHidden.filter(({ row }) => onRecords.has(row.fileId) && shown?.has(row.fileId) !== false)
        .length;
    return { removed: rows.length, kept };
  });
  /** Owner level or Files holder's own tap, for the Trash page their confirm named. */
  const emptyTrash = Effect.fn("AvalonFiles.emptyTrash")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    count: number,
    revision: string | undefined,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    if (!isOwnTap(actor) || !(yield* hasFiles(orgId, actor, viewer)))
      return yield* refused(OWNERS_ONLY);
    if (revision === undefined)
      return yield* invalid("Update Avalon Flow and open Trash again before emptying it.");
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const rows = (yield* listedTrash(orgId, viewer)).map((chain) => chain.at(-1)!);
        if (rows.length !== count)
          return yield* invalid(
            `Trash holds ${rows.length} now, not ${count}. Look again before emptying it.`,
          );
        if (trashRevision(rows) !== revision)
          return yield* invalid("Trash changed. Review the items before emptying it.");
        const { removed, kept } = yield* purge(orgId, actor, rows, viewer);
        return kept === 0 ? { removed } : { removed, kept };
      }),
    );
  });
  const purgeExpired = Effect.fn("AvalonFiles.purgeExpired")(function* (orgId: AvalonOrgId) {
    if (started === undefined) return 0;
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const wall = yield* Clock.currentTimeMillis;
        const monotonic = yield* Clock.monotonicTimeNanos;
        const elapsed = monotonic - started.monotonic;
        // A correction may slow expiry, but cannot advance the wall clock beyond observed uptime.
        const now = Math.min(wall, started.wall + Number(elapsed / 1_000_000n));
        const rows =
          elapsed < TRASH_MIN_RUNNING
            ? []
            : (yield* rowsBy(
                sql`f.org_id = ${orgId} AND f.trashed_at IS NOT NULL AND f.trashed_at <= ${now - TRASH_MS}
              AND NOT EXISTS (SELECT 1 FROM avalon_files_trash_kept k
                WHERE k.org_id = f.org_id AND k.record_id = f.record_id)
            ORDER BY f.trashed_at, f.serial`,
              )).filter(
                (row) =>
                  monotonic -
                    (trashedSince.get(trashKey(orgId, row.fileId)) ?? started.monotonic) >=
                  TRASH_MIN_RUNNING,
              );
        // Purging drops the unused copies itself.
        if (rows.length > 0) return (yield* purge(orgId, { _tag: "system" }, rows)).removed;
        if (yield* copiesMayBeUnused(orgId)) yield* dropUnusedCopies(orgId);
        return 0;
      }),
    );
  });

  /** An item's own label in the plan, recorded so Undo can put it back. */
  const planLabel = (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
    audience: Audience,
    /** What the change is told as, where the label is not the whole of it. */
    told: Pick<ChangeRow, "beforeAudience" | "afterAudience" | "docSight"> = {
      beforeAudience: chain.at(-1)!.audience,
      afterAudience: audience,
    },
  ) => {
    const { orgId } = draft;
    const row = chain.at(-1)!;
    draft.rows.set(row.fileId, { ...row, audience });
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_files SET audience = ${audience}
          WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        yield* touched(orgId, row.fileId, actor, at);
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId: row.fileId,
            op: "label",
            fromParent: row.parentId,
            toParent: row.parentId,
            ...told,
          },
          at,
        );
      }),
    );
  };
  /** An item's own audience. Narrowing is anyone's who sees it; widening is a person's own tap. */
  const setOwnAudience = Effect.fn("AvalonFiles.setOwnAudience")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    id: string,
    audience: Audience,
    kind: Kind,
    plan?: string,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const chain = yield* seen(orgId, viewer, id);
        const row = chain.at(-1)!;
        if (row.parentId === null) return yield* invalid(TOP);
        if (row.kind !== kind)
          return yield* invalid(kind === "folder" ? "That isn't a folder." : "That isn't a file.");
        if (avalonMarkFixed(chain) && audience !== "owners") return yield* refused(OWNERS_ALWAYS);
        // The item and everything in it, so the plan is void once anything is added or changed.
        const outcomes = outcomesOf(
          yield* movePlan(draftOf(orgId), chain),
          chain.slice(0, -1),
          (one, top) => (top ? { ...one, audience } : one),
        );
        const proposal: Proposal = {
          orgId,
          actor,
          viewer,
          outcomes,
          label: { before: row.audience, after: audience },
          whenWider: "require",
          ask: { key: askKey(kind, id, audience ?? "inherit"), plan },
        };
        const verdict = yield* checkChange(proposal);
        if (verdict._tag === "wider") return verdict satisfies AvalonFilesChangeResult;
        const batchId = newBatch();
        if (row.audience !== audience) {
          const draft = draftOf(orgId);
          planLabel(draft, actor, batchId, chain, audience);
          const again = yield* runPlanned(draft.steps, verdict, proposal, [id]);
          if (again !== undefined) return again satisfies AvalonFilesChangeResult;
        }
        const done = changed(batchId, yield* itemsOf(orgId, viewer, [id]));
        return row.audience === audience ? { ...done, already: true as const } : done;
      }),
    );
  });

  /** Who below the owners reads doc `recordId` now, and whether it is the owners' by what it is. */
  const docReadersNow = (orgId: AvalonOrgId, recordId: string) => ({
    readers: docTeammateReaders(orgId, recordId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
    keptByItself: docsKeptByThemselves(orgId, [recordId]).pipe(
      Effect.map((kept) => kept.has(recordId)),
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
  });
  /** Who doc `recordId` is open to by its own fields, and its file's own label. */
  const docSightOf = Effect.fn("AvalonFiles.docSightOf")(function* (
    orgId: AvalonOrgId,
    recordId: string,
    fileId: string,
  ) {
    const [sight] = yield* sql<DocSight>`SELECT r.sensitive, r.marked_by_person_id AS "markedBy",
        r.team_shared AS "teamShared", f.audience
      FROM avalon_docs r JOIN avalon_files f ON f.org_id = r.org_id AND f.file_id = ${fileId}
      WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}`;
    return sight === undefined ? yield* notFound : sight;
  });
  /**
   * Opens a doc to who can open where it is kept; `open` is the doc's own change. Who gains by it
   * can only be read once it is made, so it is tried and taken back unless this tap's plan names
   * exactly them. Kept with it is who could read the doc before, which `closeOpenedDoc` holds to.
   * `how.by` is whose rule lets the person: Files' own, or the doc's, asked in `open`.
   */
  const openOwnersDoc = Effect.fn("AvalonFiles.openOwnersDoc")(function* <E, R>(
    orgId: AvalonOrgId,
    actor: FilesActor,
    id: string,
    open: (personId: AvalonPersonId) => Effect.Effect<unknown, E, R>,
    plan: string | undefined,
    how: { readonly by: "files" | "doc"; readonly ask: "open" | "team" | "label" },
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const chain = yield* seen(orgId, viewer, id);
        const row = chain.at(-1)!;
        if (how.by === "files") yield* guardWiden(orgId, actor, viewer);
        else if (!isOwnTap(actor)) return yield* refused(ASK_OWNER);
        if (actor._tag !== "person" || row.recordId === null) return yield* refused(OWNERS_ONLY);
        const fixed = avalonMarkFixed(chain);
        if (how.by === "files") {
          if (!viewer.all) return yield* refused(OWNERS_ONLY);
          if (fixed) return yield* refused(OWNERS_ALWAYS);
        }
        const { personId } = actor;
        const recordId = row.recordId;
        const ask: Ask = { key: askKey("doc", id, how.ask), plan };
        const batchId = newBatch();
        const { readers, keptByItself } = docReadersNow(orgId, recordId);
        // Avalon's own mark stays, and so does the label on what came from outside.
        const audience = fixed || row.untrusted === 1 ? row.audience : null;
        let asked: { readonly gains: ReadonlyArray<string>; readonly seal: string } | undefined;
        const kept = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const had = new Set(yield* readers);
              const wasKept = yield* keptByItself;
              const before = yield* docSightOf(orgId, recordId, id);
              yield* open(personId);
              const after = { ...(yield* docSightOf(orgId, recordId, id)), audience };
              const draft = draftOf(orgId);
              planLabel(draft, actor, batchId, chain, audience, {
                beforeAudience: "owners",
                afterAudience: audience,
                docSight: { before, after, readers: [...had], kept: wasKept },
              });
              yield* run(draft.steps);
              const gains = (yield* readers).filter((one) => !had.has(one));
              const seal = sha256Hex(
                [
                  recordId,
                  row.docVersion,
                  row.parentId,
                  ...Object.values(before),
                  ...gains.toSorted(),
                ].join("\0"),
              );
              if (yield* takePlan(orgId, personId, ask, seal)) return;
              asked = { gains, seal };
              return yield* takenBack;
            }),
          )
          .pipe(
            Effect.as(true),
            Effect.catchIf(
              (error) => error === takenBack,
              () => Effect.succeed(false),
            ),
          );
        if (kept || asked === undefined)
          return changed(batchId, yield* itemsOf(orgId, viewer, [id]));
        const { gains, seal } = asked;
        const people = yield* sql<{
          personId: AvalonPersonId;
          name: string;
        }>`SELECT person_id AS "personId", display_name AS name FROM avalon_people
          WHERE org_id = ${orgId} AND person_id IN ${sql.in([...gains, ""])}
          ORDER BY display_name, person_id`;
        const priced = (yield* docMoneyDocsOf(orgId, [recordId]).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )).has(recordId);
        return {
          _tag: "wider",
          canKeepNarrow: false,
          gains: people,
          ...(priced ? { priced: true as const } : {}),
          historyKept: true as const,
          planId: yield* makePlan(orgId, personId, ask, seal),
        } satisfies AvalonFilesChangeResult;
      }),
    );
  });
  /**
   * Undo of `openOwnersDoc`: the doc and its file are again what they were before, by whoever opened
   * it or could close it. It only narrows, so it asks nobody. `close` is the doc's own change. Where
   * the doc sits now, or who joined since, may still let in someone who couldn't read it before:
   * then its file is kept to the owners, who can open it again and be told who that lets in.
   */
  const closeOpenedDoc = Effect.fn("AvalonFiles.closeOpenedDoc")(function* <E, R>(
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    close: (
      personId: AvalonPersonId,
      recordId: string,
      before: DocSight,
    ) => Effect.Effect<unknown, E, R>,
  ) {
    yield* guardChange(orgId, actor);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const [step] = yield* sql<{
          fileId: string;
          openedBy: string | null;
          undoneIn: string | null;
          sight: string;
        }>`SELECT file_id AS "fileId", CASE WHEN actor_kind = 'person' THEN actor_id END AS "openedBy",
            undone_in AS "undoneIn", doc_sight_json AS sight FROM avalon_file_changes
          WHERE org_id = ${orgId} AND batch_id = ${batchId} AND doc_sight_json IS NOT NULL`;
        if (step === undefined) return yield* notFound;
        const chain = yield* seen(orgId, viewer, step.fileId);
        const row = chain.at(-1)!;
        if (actor._tag !== "person" || row.recordId === null) return yield* refused(OWNERS_ONLY);
        if (actor.personId !== step.openedBy && !(yield* hasFiles(orgId, actor, viewer)))
          return yield* refused(OWNERS_ONLY);
        if (step.undoneIn !== null) return yield* invalid("That was undone already.");
        const { personId } = actor;
        const recordId = row.recordId;
        const undoId = newBatch();
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const {
              before,
              after,
              readers: had,
              kept,
            } = yield* readSight(step.sight).pipe(Effect.mapError(() => stale));
            const now = yield* docSightOf(orgId, recordId, step.fileId);
            if (
              now.sensitive !== after.sensitive ||
              now.markedBy !== after.markedBy ||
              now.teamShared !== after.teamShared ||
              now.audience !== after.audience
            )
              return yield* stale;
            yield* close(personId, recordId, before);
            const { readers, keptByItself } = docReadersNow(orgId, recordId);
            const open =
              (yield* readers).some((one) => !had.includes(one)) ||
              (kept && !(yield* keptByItself));
            const draft = draftOf(orgId);
            planLabel(draft, actor, undoId, chain, open ? "owners" : before.audience, {
              beforeAudience: after.audience,
              afterAudience: "owners",
            });
            yield* run(draft.steps);
            yield* sql`UPDATE avalon_file_changes SET undone_in = ${undoId}
              WHERE org_id = ${orgId} AND batch_id = ${batchId}`;
          }),
        );
        return changed(undoId, yield* itemsOf(orgId, viewer, [step.fileId]));
      }),
    );
  });

  type StoredChange = {
    readonly seq: number;
    readonly fileId: string;
    readonly op: AvalonFileChange["op"];
    readonly fromParent: string | null;
    readonly fromName: string | null;
    readonly toParent: string | null;
    readonly toName: string | null;
    readonly beforeSha: string | null;
    readonly afterSha: string | null;
    readonly beforeAudience: Audience;
    readonly afterAudience: Audience;
    readonly undoneIn: string | null;
    /** Who below the owner level could open the file when this version was written. */
    readonly readersJson: string | null;
  };
  const changesOf = (orgId: AvalonOrgId, batchId: string) =>
    sql<StoredChange>`SELECT seq, file_id AS "fileId", op, from_parent AS "fromParent",
        from_name AS "fromName", to_parent AS "toParent", to_name AS "toName",
        before_sha AS "beforeSha", after_sha AS "afterSha", before_audience AS "beforeAudience",
        after_audience AS "afterAudience", undone_in AS "undoneIn", readers_json AS "readersJson"
      FROM avalon_file_changes WHERE org_id = ${orgId} AND batch_id = ${batchId} ORDER BY seq DESC`;
  /**
   * What a batch moved only to keep it out of Trash: out of a folder the batch trashed, or back
   * into one it restored. It was never the asker's to see, so it never decides their Undo.
   */
  const keptIn = Effect.fn("AvalonFiles.keptIn")(function* (
    orgId: AvalonOrgId,
    steps: ReadonlyArray<StoredChange>,
  ) {
    const folders = new Set(
      steps.flatMap((step) => (step.op === "trash" || step.op === "restore" ? [step.fileId] : [])),
    );
    const moves = steps.filter((step) => step.op === "move" || step.op === "label");
    if (folders.size === 0 || moves.length === 0) return new Set<string>();
    const ends = moves.flatMap((step) =>
      [step.fromParent, step.toParent].filter((id) => id !== null),
    );
    const rows = yield* ancestry(orgId, ends);
    return new Set(
      moves.flatMap((step) =>
        [step.fromParent, step.toParent].some(
          (id) => id !== null && chainIn(rows, id).some((node) => folders.has(node.fileId)),
        )
          ? [step.fileId]
          : [],
      ),
    );
  });
  /**
   * Puts back exactly what the batch changed, last change first, as a new batch Undo can reverse
   * too. Every step is planned and checked, as the change a person could make now, before the
   * first one runs; then all of them run together, or none does.
   */
  const undo = Effect.fn("AvalonFiles.undo")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    plan?: string,
    refileChild?: RefileChild,
  ) {
    yield* guardChange(orgId, actor);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const steps = yield* changesOf(orgId, batchId);
        if (steps.length === 0) return yield* notFound;
        // Whether it was undone, or what it did, is said only to someone who sees every item in it.
        const kept = yield* keptIn(orgId, steps);
        const ids = [...new Set(steps.map((step) => step.fileId))];
        const asked = ids.filter((id) => !kept.has(id));
        if ((yield* changeable(orgId, viewer, asked)).size !== asked.length) return yield* notFound;
        // A version comes back only for who could open the file when it was written.
        for (const step of steps) {
          if (step.op !== "write" || viewer.all) continue;
          const [wrote] = yield* sql<{
            readersJson: string | null;
          }>`SELECT readers_json AS "readersJson"
            FROM avalon_file_changes WHERE org_id = ${orgId} AND file_id = ${step.fileId}
              AND op IN ${sql.in([...VERSION_OPS])} AND after_sha IS ${step.beforeSha}
              AND seq < ${step.seq}
            ORDER BY seq DESC LIMIT 1`;
          if (!versionSeen(viewer, wrote?.readersJson ?? null)) return yield* notFound;
        }
        if (steps.some((step) => step.undoneIn !== null))
          return yield* invalid("That was undone already.");
        if (steps.some((step) => step.op === "purge"))
          return yield* invalid("Deleted for good can't be undone.");
        yield* checkChange({
          orgId,
          actor,
          viewer,
          outcomes: [],
          since: { seq: Math.min(...steps.map((step) => step.seq)), batchId, ids },
          whenWider: "require",
        });
        const draft = draftOf(orgId, viewer);
        const undoId = newBatch();
        const gather: Gather = { outcomes: [], rows: new Map() };
        const placed: Array<Effect.Success<ReturnType<typeof planRestore>>> = [];
        const destinations = new Map<string, ReadonlyArray<Row>>();
        for (let n = 0; n < steps.length; n += 1) {
          let step = steps[n]!;
          const previous = steps[n + 1];
          // planMove records its label immediately after its move; Undo checks both together.
          const label =
            step.op === "label" && previous?.op === "move" && step.fileId === previous.fileId
              ? step
              : undefined;
          if (label !== undefined) step = steps[++n]!;
          const chain = yield* chainNow(draft, step.fileId);
          if (chain.length === 0) return yield* stale;
          const row = chain.at(-1)!;
          if (row.recordId !== null && step.op !== "label" && step.op !== "move")
            return yield* invalid(DOC_IN_DOCS);
          switch (step.op) {
            case "make":
            case "copy":
            case "restore":
              if (trashedIn(chain)) return yield* stale;
              yield* planTrash(draft, actor, viewer, undoId, chain);
              // Back in Trash under the name it had there, unless it was renamed since.
              if (step.op === "restore" && step.fromName !== null && row.name === step.toName)
                planTrashedName(draft, row.fileId, step.fromName);
              break;
            case "trash":
              if (row.trashedAt === null) return yield* stale;
              placed.push(yield* planRestore(draft, actor, undoId, chain));
              break;
            case "move":
            case "rename": {
              if (trashedIn(chain) || row.parentId !== step.toParent || row.name !== step.toName)
                return yield* stale;
              const back = yield* chainNow(draft, step.fromParent ?? "");
              if (back.length === 0 || trashedIn(back)) return yield* notFound;
              const parentId = back.at(-1)!.fileId;
              if (!(yield* seenNow(draft, viewer, [back])).has(parentId)) return yield* notFound;
              destinations.set(parentId, back);
              const name = step.fromName!;
              if (label !== undefined && row.audience !== label.afterAudience) return yield* stale;
              if (
                label !== undefined &&
                avalonMarkFixed(chain) &&
                label.beforeAudience !== "owners"
              )
                return yield* refused(OWNERS_ALWAYS);
              const audience = label === undefined ? row.audience : label.beforeAudience;
              const nodes = yield* movePlan(draft, chain);
              const outcomes = outcomesOf(nodes, back, (one, top) =>
                top ? { ...one, parentId, name, audience } : one,
              );
              yield* checkChange({
                orgId,
                actor,
                viewer,
                // What Trash kept out goes back where the batch found it, with the label it had:
                // its reach is then the one it had before the batch (nothing since, by `since`),
                // and its folder comes back no wider than it was. Anything else is judged from now.
                outcomes:
                  label === undefined || !kept.has(step.fileId)
                    ? outcomes
                    : outcomes.map((outcome) => ({ ...outcome, before: reachOf(outcome.after) })),
                whenWider: "require",
                gather,
              });
              if (step.op === "move")
                yield* planChildDocs(draft, actor, viewer, nodes, outcomes, refileChild);
              yield* planMove(draft, actor, undoId, chain, back, { op: step.op, name, audience });
              break;
            }
            case "label": {
              if (row.audience !== step.afterAudience) return yield* stale;
              if (avalonMarkFixed(chain) && step.beforeAudience !== "owners")
                return yield* refused(OWNERS_ALWAYS);
              const outcomes = outcomesOf(
                yield* movePlan(draft, chain),
                chain.slice(0, -1),
                (one, top) => (top ? { ...one, audience: step.beforeAudience } : one),
              ).map((outcome) => ({ ...outcome, inTrash: trashedIn(chain) }));
              yield* checkChange({
                orgId,
                actor,
                viewer,
                outcomes,
                label: { before: row.audience, after: step.beforeAudience },
                whenWider: "require",
                gather,
              });
              planLabel(draft, actor, undoId, chain, step.beforeAudience);
              break;
            }
            case "write": {
              if (trashedIn(chain) || row.sha256 !== step.afterSha) return yield* stale;
              const copy = yield* verifiedCopyOf(orgId, step.beforeSha);
              if (copy === undefined)
                return yield* invalid(
                  "Avalon Flow kept no copy of what was there, so this can't be undone.",
                );
              yield* planWrite(draft, actor, undoId, chain, {
                sha256: step.beforeSha!,
                bytes: copy.bytes,
              });
              break;
            }
          }
        }
        const bound: Verdict =
          gather.outcomes.length === 0
            ? ({ _tag: "go", narrow: new Set<number>() } satisfies Verdict)
            : yield* bindPlan(
                orgId,
                actor,
                { key: askKey("undo", batchId), plan },
                gather.rows.values(),
                gather.outcomes,
              );
        if (bound._tag === "wider") return bound satisfies AvalonFilesChangeResult;
        draft.steps.push(
          sql`UPDATE avalon_file_changes SET undone_in = ${undoId}
            WHERE org_id = ${orgId} AND batch_id = ${batchId}`.pipe(Effect.asVoid),
        );
        if (bound.recheck !== undefined) {
          const again = yield* run([bound.recheck, ...draft.steps]).pipe(
            Effect.as(undefined),
            Effect.catchIf(
              (error) => error === replan,
              () =>
                Effect.gen(function* () {
                  const liveViewer = yield* viewerOf(orgId, actor);
                  if (
                    (yield* changeable(orgId, liveViewer, asked)).size !== asked.length ||
                    (yield* seenNow(draft, liveViewer, [...destinations.values()])).size !==
                      destinations.size
                  )
                    return yield* notFound;
                  yield* guardWiden(orgId, actor, liveViewer);
                  return yield* bindPlan(
                    orgId,
                    actor,
                    { key: askKey("undo", batchId) },
                    gather.rows.values(),
                    gather.outcomes,
                  );
                }),
            ),
          );
          if (again?._tag === "wider") return again satisfies AvalonFilesChangeResult;
          if (again !== undefined) return yield* replan;
        } else yield* run(draft.steps);
        const renamed = placed.filter((one) => one.renamed !== undefined);
        return changed(
          undoId,
          yield* itemsOf(orgId, viewer, asked),
          renamed.length === 0 ? undefined : renamed,
        );
      }),
    );
  });

  /**
   * Any earlier version of a file, as a new version with its bytes: nothing since is lost, and
   * Undo takes it away again. Only for who could open the file when that version was written,
   * and only while Files keeps its copy. The file's place and label stay as they are.
   */
  const bringBack = Effect.fn("AvalonFiles.bringBack")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    fileId: string,
    versionId: string,
  ) {
    yield* guardChange(orgId, actor);
    const viewer = yield* viewerOf(orgId, actor);
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const [batchId, op, lineFile] = versionId.split("/");
        if (lineFile !== fileId || !VERSION_OPS.has(op ?? "")) return yield* notFound;
        const [version] = yield* sql<{
          afterSha: string | null;
          readersJson: string | null;
        }>`SELECT after_sha AS "afterSha", readers_json AS "readersJson" FROM avalon_file_changes
          WHERE org_id = ${orgId} AND batch_id = ${batchId ?? ""} AND op = ${op ?? ""}
            AND file_id = ${fileId}
          ORDER BY seq DESC LIMIT 1`;
        if (version === undefined || version.afterSha === null) return yield* notFound;
        if (!(yield* changeable(orgId, viewer, [fileId])).has(fileId)) return yield* notFound;
        if (!versionSeen(viewer, version.readersJson)) return yield* notFound;
        const draft = draftOf(orgId, viewer);
        const chain = yield* chainNow(draft, fileId);
        if (chain.length === 0) return yield* notFound;
        const row = chain.at(-1)!;
        if (row.recordId !== null) return yield* invalid(DOC_IN_DOCS);
        if (trashedIn(chain)) return yield* invalid("Bring it back from Trash first.");
        if (row.sha256 === version.afterSha) return yield* invalid("It is that version now.");
        const copy = yield* verifiedCopyOf(orgId, version.afterSha);
        if (copy === undefined)
          return yield* invalid(
            "Avalon Flow no longer keeps a copy of that version, so it can't come back.",
          );
        // Bytes an outside turn wrote come back with its mark, wherever the file is now. Looked up
        // by content across the company on purpose: the same bytes from any file only over-mark.
        const [wrote] = yield* sql<{ wakeupId: string }>`SELECT ch.wakeup_id AS "wakeupId"
          FROM avalon_file_changes ch WHERE ch.org_id = ${orgId} AND ch.after_sha = ${version.afterSha}
            AND EXISTS (SELECT 1 FROM avalon_wakeup_outside_reads r
              WHERE r.org_id = ch.org_id AND r.wakeup_id = ch.wakeup_id)
          ORDER BY ch.seq DESC LIMIT 1`;
        const outside =
          wrote === undefined
            ? undefined
            : yield* readOutsideStamp({ orgId, wakeupId: wrote.wakeupId as never });
        const batch = newBatch();
        yield* planWrite(
          draft,
          actor,
          batch,
          chain,
          { sha256: version.afterSha, bytes: copy.bytes },
          {
            broughtBack: true,
            ...(outside === undefined ? {} : { outside }),
          },
        );
        yield* run(draft.steps);
        return changed(batch, yield* itemsOf(orgId, viewer, [fileId]));
      }),
    );
  });

  /** New bytes for a file in place: `content` is kept already (or a doc's own), as are its old ones. */
  const planWrite = Effect.fn("AvalonFiles.planWrite")(function* (
    draft: Draft,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
    content: Content,
    extra: {
      readonly docVersion?: number;
      readonly allowOutsideSave?: boolean;
      /** The outside mark the bytes carry (a doc's version), else the turn's own. */
      readonly outside?: string;
      readonly broughtBack?: boolean;
    } = {},
  ) {
    const { orgId } = draft;
    const row = chain.at(-1)!;
    yield* checkChange({
      orgId,
      actor,
      viewer: { all: true },
      outcomes: [{ before: reachOf(chain), after: chain }],
      whenWider: "require",
      allowOutsideSave: extra.allowOutsideSave === true,
    });
    if (row.sha256 === content.sha256 && extra.docVersion === undefined) return;
    const outside = extra.outside ?? (yield* outsideTurnStamp(orgId, actor));
    const dropsMark =
      outside === undefined &&
      isDirectPersonHandEdit(actor._tag, !isOwnTap(actor)) &&
      !(yield* personEditKeepsMark(orgId, row, content));
    const untrusted = row.untrusted === 1 || outside !== undefined;
    const docVersion = extra.docVersion ?? row.docVersion;
    draft.rows.set(row.fileId, {
      ...row,
      sha256: content.sha256,
      bytes: content.bytes,
      docVersion,
      untrusted: untrusted ? 1 : 0,
    });
    draft.steps.push(
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        yield* sql`UPDATE avalon_files SET sha256 = ${content.sha256}, bytes = ${content.bytes},
            doc_version = ${docVersion}, untrusted = ${untrusted ? 1 : 0}
          WHERE org_id = ${orgId} AND file_id = ${row.fileId}`;
        if (outside !== undefined) yield* writeFileOutsideStamp(orgId, row.fileId, outside);
        else if (dropsMark) yield* dropFileOutsideStamp(orgId, row.fileId);
        yield* touched(orgId, row.fileId, actor, at);
        yield* record(
          orgId,
          actor,
          batchId,
          {
            fileId: row.fileId,
            op: "write",
            toParent: row.parentId,
            toName: row.name,
            beforeSha: row.sha256,
            afterSha: content.sha256,
            broughtBack: extra.broughtBack === true,
          },
          at,
        );
      }),
    );
  });
  const replaceBytes = Effect.fn("AvalonFiles.replaceBytes")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    batchId: string,
    chain: ReadonlyArray<Row>,
    content: Content,
    extra: { readonly docVersion?: number; readonly outside?: string } = {},
  ) {
    const draft = draftOf(orgId);
    yield* planWrite(draft, actor, batchId, chain, content, extra);
    yield* run(draft.steps);
  });

  type Agent = Extract<FilesActor, { readonly _tag: "agent" }>;

  const savePlace = Effect.fn("AvalonFiles.agentSavePlace")(function* (
    orgId: AvalonOrgId,
    actor: Agent,
    target: AgentSaveTarget,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    const chain =
      "id" in target
        ? yield* seen(orgId, viewer, target.id)
        : yield* liveFolder(orgId, viewer, target.parentId);
    const row = chain.at(-1)!;
    if ("id" in target && (row.kind !== "file" || row.recordId !== null || row.sourceKey !== null))
      return yield* refused("Change the source document instead of replacing this file.");
    if (!chain.some((node) => roleRecord(node.role) !== undefined))
      return yield* refused(
        "Save this file in a record's own folder, or write it as a company doc.",
      );
    // A file of that name already there, which this turn sees, is the one it saves over; one it
    // can't see is passed over, never chosen and then dropped.
    const same =
      "id" in target
        ? []
        : (yield* rowsBy(sql`f.org_id = ${orgId} AND f.parent_id = ${row.fileId}
            AND f.trashed_at IS NULL AND f.kind = 'file' AND f.record_id IS NULL
            AND f.source_key IS NULL ORDER BY f.serial`)).filter(
            (one) => nameKey(one.name) === nameKey(target.name),
          );
    const shownSame = yield* visible(
      orgId,
      viewer,
      same.map((one) => one.fileId),
    );
    const named = same.find((one) => shownSame.has(one.fileId));
    const shown = named === undefined ? undefined : shownSame.get(named.fileId);
    // Bytes Files couldn't bring back are never saved over: the save lands beside them instead.
    const kept = (one: Row) =>
      verifiedCopyOf(orgId, one.sha256).pipe(Effect.map((copy) => copy !== undefined));
    const keptOver = shown !== undefined && (yield* kept(shown.at(-1)!)) ? shown : undefined;
    const uncopied = "id" in target && !(yield* kept(row));
    const reach = reachOf(shown ?? chain);
    // Sensitive reads keep no kind, so none is taken for money: only the owners' folders take it.
    // Elsewhere the save is a new file kept to the owners, beside any file it would replace.
    const ownersOnly = !reach.owners && (yield* turnSensitive(orgId, actor.wakeupId));
    // Kept to the owners only for a turn the owner level alone is behind: anyone else couldn't
    // open what it saved.
    if (ownersOnly && !viewer.all)
      return yield* refused("This turn saw private information and can't save a file here.");
    const over = ownersOnly ? undefined : keptOver;
    const beside = "id" in target && (uncopied || ownersOnly);
    const folder = beside ? chain.slice(0, -1) : chain;
    // A save that lands beside a file it would have saved over takes that file's own sight.
    const lender = beside ? chain : over === undefined ? shown : undefined;
    const lent = lender?.at(-1);
    const replace = ("id" in target && !beside) || over !== undefined;
    const name =
      "id" in target ? row.name : (over?.at(-1)?.name ?? (yield* nameOrFail(target.name)));
    const mimeType = saveMimeType(name);
    if (mimeType === undefined) return yield* invalid("Choose a .txt, .md or .pdf file.");
    if (replace && (over?.at(-1) ?? row).mimeType !== mimeType)
      return yield* invalid("Choose a .txt, .md or .pdf file.");
    const lentSight = lent === undefined ? undefined : ownSight(lent);
    return {
      chain: over ?? (replace ? chain : folder),
      row: over?.at(-1) ?? row,
      viewer,
      name,
      mimeType,
      replace,
      sight: ownersOnly
        ? { ownersOnly: false, untrusted: false, ...lentSight, audience: "owners" as const }
        : lentSight,
      ownersOnly,
    };
  });

  const saveForAgent = Effect.fn("AvalonFiles.saveForAgent")(function* <E, R, E2, R2>(
    orgId: AvalonOrgId,
    authorize: Effect.Effect<Agent, E, R>,
    target: AgentSaveTarget,
    request: string,
    prepare: (
      mimeType: NonNullable<ReturnType<typeof saveMimeType>>,
    ) => Effect.Effect<Uint8Array, E2, R2>,
  ) {
    const actor = yield* authorize;
    yield* rootOf(orgId);
    const batchId = `fb-agent-${shortHash(stableStringify([actor.agentId, actor.wakeupId, actor.forPerson ?? null, target, request]), 32)}`;
    const changedRevision = new AvalonChatError({
      reason: "conflict",
      message: "That file changed. Read the latest version before saving it again.",
    });
    const requestedName = "name" in target ? yield* nameOrFail(target.name) : null;
    const saved = (
      id: string,
      name: string,
      revision: string,
      createdName = name,
      ownersOnly = false,
      kept = ownersOnly,
    ): {
      readonly id: string;
      readonly name: string;
      readonly revision: string;
      readonly message?: string;
      readonly keptToOwners?: true;
      /** The saved file is kept from some who open its folder: name it nowhere they read. */
      readonly ownersReach?: true;
    } => ({
      id,
      name,
      revision,
      ...(ownersOnly || kept ? { ownersReach: true as const } : {}),
      ...(ownersOnly
        ? {
            keptToOwners: true as const,
            message:
              "id" in target ||
              (requestedName !== null && nameKey(createdName) !== nameKey(requestedName))
                ? `Saved as a new file, “${name}”, kept to the owners: this turn read private information, so the file already there was left as it is, and only the owner and co-owners see the new one until an owner opens it to more people in Files.`
                : `Saved, kept to the owners: this turn read private information, so only the owner and co-owners see “${name}” until an owner opens it to more people in Files.`,
          }
        : "id" in target && id !== target.id
          ? {
              message: `Saved as a new file, “${name}”, beside it: Avalon Flow keeps no copy of that file to bring back, so it was left as it is.`,
            }
          : requestedName !== null && nameKey(createdName) !== nameKey(requestedName)
            ? {
                message: `Saved as “${name}”, beside “${requestedName}” there, which was left as it is.`,
              }
            : {}),
    });
    const keptFrom = (chain: ReadonlyArray<Row>) => {
      const reach = reachOf(chain);
      return reach.owners || reach.money === true || reach.private !== undefined;
    };
    const replay = Effect.fn("AvalonFiles.replayedSave")(function* (current: Agent) {
      const [entry] = yield* sql<{
        id: string;
        revision: string;
        createdName: string | null;
        op: string;
      }>`SELECT file_id AS id, after_sha AS revision, to_name AS "createdName", op
        FROM avalon_file_changes WHERE org_id = ${orgId} AND batch_id = ${batchId} AND after_sha IS NOT NULL
        LIMIT 1`;
      if (entry === undefined) return undefined;
      const visible = yield* seen(orgId, yield* viewerOf(orgId, current), entry.id);
      // Only a file this save made, kept to the owners by its own mark where its folder isn't.
      const ownersOnly =
        entry.op === "make" &&
        visible.at(-1)!.audience === "owners" &&
        !reachOf(visible.slice(0, -1)).owners &&
        (yield* turnSensitive(orgId, current.wakeupId));
      return saved(
        entry.id,
        visible.at(-1)!.name,
        entry.revision,
        entry.createdName ?? undefined,
        ownersOnly,
        keptFrom(visible),
      );
    });
    const already = yield* replay(actor);
    if (already !== undefined) return already;
    const first = yield* savePlace(orgId, actor, target);
    if ("id" in target && first.row.sha256 !== target.revision) return yield* changedRevision;
    const data = yield* prepare(first.mimeType);
    if (data.byteLength > SAVE_MAX_BYTES) return yield* invalid("That file is too large to save.");
    const contents = contentOf(data).sha256;
    return yield* lockedChange(
      orgId,
      Effect.gen(function* () {
        const current = yield* authorize;
        const again = yield* replay(current);
        if (again !== undefined) return again;
        const place = yield* savePlace(orgId, current, target);
        if (
          place.mimeType !== first.mimeType ||
          ("id" in target && place.row.sha256 !== target.revision)
        )
          return yield* changedRevision;
        const recheck = Effect.gen(function* () {
          const final = yield* authorize;
          const landed = yield* savePlace(orgId, final, target);
          if (
            final.forPerson !== current.forPerson ||
            final.people.length !== current.people.length ||
            !final.people.every((person) => current.people.includes(person)) ||
            landed.row.sha256 !== place.row.sha256 ||
            landed.row.parentId !== place.row.parentId ||
            landed.row.audience !== place.row.audience ||
            landed.row.ownersOnly !== place.row.ownersOnly ||
            landed.row.untrusted !== place.row.untrusted ||
            landed.replace !== place.replace ||
            landed.ownersOnly !== place.ownersOnly ||
            !sameSight(landed.sight, place.sight) ||
            landed.name !== place.name ||
            landed.mimeType !== place.mimeType ||
            exceeds(reachOf(place.chain), reachOf(landed.chain))
          )
            return yield* changedRevision;
        });
        const draft = draftOf(orgId, place.viewer);
        const kept = yield* keep(orgId, data);
        if (place.replace) {
          yield* planWrite(draft, current, batchId, place.chain, kept, {
            allowOutsideSave: true,
          });
          yield* runGuarded(draft.steps, recheck);
          return saved(
            place.row.fileId,
            place.name,
            contents,
            place.name,
            false,
            keptFrom(place.chain),
          );
        }
        const made = yield* planNew(
          draft,
          current,
          batchId,
          place.chain,
          { kind: "file", name: place.name, mimeType: place.mimeType, ...place.sight },
          "make",
          kept,
          requestedName !== null || "id" in target ? "agent-save" : "numbered",
          true,
        );
        yield* runGuarded(draft.steps, recheck);
        return saved(
          made.fileId,
          made.name,
          contents,
          made.name,
          place.ownersOnly,
          keptFrom([...place.chain, draft.rows.get(made.fileId)!]),
        );
      }),
    );
  });

  type ActivityRow = StoredChange & {
    readonly batchId: string;
    readonly at: number;
    readonly actorKind: ByKind;
    readonly actorId: string | null;
    readonly forPersonId: string | null;
    readonly codingAgentKey: string | null;
    readonly broughtBack: number | null;
  };
  const lineId = (row: { batchId: string; op: string; fileId: string }) =>
    `${row.batchId}/${row.op}/${row.fileId}`;
  const readActivity = Effect.fn("AvalonFiles.readActivity")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    input: Omit<AvalonFilesActivityInput, "orgId">,
  ) {
    const limit = input.limit ?? 50;
    let before = Number.MAX_SAFE_INTEGER;
    if (input.before !== undefined) {
      const [batchId, op, fileId] = input.before.split("/");
      const [cursor] = yield* sql<{ seq: number | null }>`SELECT MIN(seq) AS seq
        FROM avalon_file_changes WHERE org_id = ${orgId} AND batch_id = ${batchId ?? ""}
          AND op = ${op ?? ""} AND file_id = ${fileId ?? ""}`;
      // A cursor is honoured only for a line this viewer may see; any other reads as none.
      if (cursor?.seq === null || cursor === undefined) return { changes: [] };
      if (!(yield* visible(orgId, viewer, [fileId ?? ""])).has(fileId ?? ""))
        return { changes: [] };
      before = cursor.seq;
    }
    const out: Array<AvalonFileChange> = [];
    // Hidden lines are passed over before counting, page by page.
    while (out.length < limit) {
      const rows = yield* sql<ActivityRow>`SELECT seq, batch_id AS "batchId", file_id AS "fileId",
          op, actor_kind AS "actorKind", actor_id AS "actorId", for_person_id AS "forPersonId",
          from_parent AS "fromParent", from_name AS "fromName", to_parent AS "toParent",
          to_name AS "toName", before_sha AS "beforeSha", after_sha AS "afterSha",
          before_audience AS "beforeAudience", after_audience AS "afterAudience",
          undone_in AS "undoneIn", coding_agent_key AS "codingAgentKey", at,
          readers_json AS "readersJson", brought_back AS "broughtBack"
        FROM avalon_file_changes
        WHERE org_id = ${orgId} AND seq < ${before}
          AND ${input.who === "agents" ? sql`(actor_kind = 'agent' OR coding_agent_key IS NOT NULL)` : input.who === "people" ? sql`actor_kind = 'person' AND coding_agent_key IS NULL` : sql`1 = 1`}
          AND ${input.folderId === undefined ? sql`1 = 1` : sql`(from_parent = ${input.folderId} OR to_parent = ${input.folderId})`}
          AND ${input.fileId === undefined ? sql`1 = 1` : sql`file_id = ${input.fileId}`}
        ORDER BY seq DESC LIMIT ${PAGE}`;
      if (rows.length === 0) break;
      before = rows.at(-1)!.seq;
      yield* addLines(orgId, viewer, rows, out, limit);
      if (rows.length < PAGE) break;
    }
    return { changes: out };
  });
  const activity = Effect.fn("AvalonFiles.activity")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    input: Omit<AvalonFilesActivityInput, "orgId">,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    yield* rootOf(orgId);
    if (input.folderId !== undefined) yield* seen(orgId, viewer, input.folderId, "either", "read");
    if (input.fileId !== undefined) yield* seen(orgId, viewer, input.fileId, "either", "read");
    return yield* readActivity(orgId, viewer, input);
  });
  /** Read-only activity feed for company export: applies the same visibility rules without seeding the tree. */
  const exportActivity = Effect.fn("AvalonFiles.exportActivity")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    input: Pick<AvalonFilesActivityInput, "before" | "limit">,
  ) {
    return yield* readActivity(orgId, yield* viewerOf(orgId, actor), input);
  });
  const addLines = Effect.fn("AvalonFiles.addLines")(function* (
    orgId: AvalonOrgId,
    viewer: Viewer,
    rows: ReadonlyArray<ActivityRow>,
    out: Array<AvalonFileChange>,
    limit: number,
  ) {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          [row.fileId, row.fromParent, row.toParent].filter((id) => id !== null),
        ),
      ),
    ];
    const shown = yield* visible(orgId, viewer, ids);
    const shas = [
      ...new Set(
        rows.flatMap((row) =>
          VERSION_OPS.has(row.op) && row.afterSha !== null ? [row.afterSha] : [],
        ),
      ),
    ];
    const kept = new Set(
      shas.length === 0
        ? []
        : (yield* sql<{ sha256: string }>`SELECT sha256 FROM avalon_file_copies
            WHERE org_id = ${orgId} AND sha256 IN ${sql.in(shas)}`).map((copy) => copy.sha256),
    );
    for (const row of rows) {
      if (out.length >= limit) break;
      const chain = shown.get(row.fileId);
      if (chain === undefined) continue;
      if (VERSION_OPS.has(row.op) && !versionSeen(viewer, row.readersJson)) continue;
      const item = chain.at(-1)!;
      // A version the file doesn't hold now comes back by its copy, while Files keeps one.
      const earlier =
        VERSION_OPS.has(row.op) &&
        item.recordId === null &&
        row.afterSha !== null &&
        row.afterSha !== item.sha256;
      const step = (id: string | null) => {
        const folder = id === null ? undefined : shown.get(id);
        return folder === undefined
          ? undefined
          : { id: folder.at(-1)!.fileId, name: folder.at(-1)!.name };
      };
      const from =
        row.op === "move" || row.op === "trash" || row.op === "restore"
          ? step(row.fromParent)
          : undefined;
      const to = row.op === "label" || row.op === "trash" ? undefined : step(row.toParent);
      out.push({
        id: lineId(row),
        batchId: row.batchId,
        at: iso(row.at),
        by:
          row.actorKind === "agent" && row.actorId !== null
            ? {
                _tag: "agent",
                agentId: row.actorId as never,
                ...(row.forPersonId === null ? {} : { for: row.forPersonId as AvalonPersonId }),
              }
            : byOf(row.actorKind, row.actorId, row.codingAgentKey),
        op: row.op,
        item: { id: item.fileId, name: item.name, kind: item.kind },
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(row.undoneIn === null ? {} : { undoneBy: row.undoneIn }),
        ...(earlier
          ? { copy: kept.has(row.afterSha!) ? ("kept" as const) : ("gone" as const) }
          : {}),
        ...(row.broughtBack === 1 ? { broughtBack: true as const } : {}),
        ...(row.undoneIn === null &&
        row.op !== "purge" &&
        (row.op !== "rename" || mayUndoRename(viewer, row.actorId)) &&
        (item.recordId === null || DOC_UNDOABLE.has(row.op))
          ? { undoable: true as const }
          : {}),
      });
    }
  });

  /** What this viewer may see of the latest change: it moves only when something they see does. */
  const viewToken = Effect.fn("AvalonFiles.viewToken")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
  ) {
    const latest = yield* activity(orgId, actor, { limit: 1 });
    const [all] = yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq FROM avalon_file_changes
      WHERE org_id = ${orgId}`;
    const viewer = yield* viewerOf(orgId, actor);
    const docsViewer = viewer.all
      ? AVALON_OWNER_LEVEL
      : viewer.people.length > 0
        ? viewerOfPeople(viewer.people.map((person) => person.personId))
        : null;
    const [docs] =
      docsViewer === null
        ? [{ total: 0 }]
        : yield* sql<{ total: number }>`SELECT COALESCE(SUM(r.rev), 0) AS total
            FROM avalon_docs r
            WHERE r.org_id = ${orgId} AND ${docSeenBy(sql, docsViewer)}`;
    return `${latest.changes[0]?.id ?? ""}:${viewer.all ? (all?.seq ?? 0) : 0}:${docs?.total ?? 0}`;
  });
  const changes = (orgId: AvalonOrgId, actor: FilesActor) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const settled = yield* signals.subscribe(orgId);
        let rev = 0;
        let last = yield* viewToken(orgId, actor);
        const next = settled.pipe(
          Effect.andThen(viewToken(orgId, actor)),
          Effect.map((token) => {
            if (token === last) return undefined;
            last = token;
            rev += 1;
            return { _tag: "changed" as const, rev };
          }),
        );
        return Stream.concat(
          Stream.succeed({ _tag: "changed" as const, rev }),
          Stream.fromEffectRepeat(next).pipe(Stream.filter((value) => value !== undefined)),
        );
      }),
    );

  /** Before sending: who in the chat couldn't open each file. Only files the sender sees. */
  const reach = Effect.fn("AvalonFiles.reach")(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    chatId: AvalonChatId,
    ids: ReadonlyArray<string>,
  ) {
    const viewer = yield* viewerOf(orgId, actor);
    const mine = yield* visible(orgId, viewer, ids);
    if (mine.size !== new Set(ids).size) return yield* notFound;
    const members = yield* sql<{
      personId: AvalonPersonId;
      name: string;
    }>`SELECT m.person_id AS "personId",
        p.display_name AS name FROM avalon_chat_members m
      JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
      WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL
      ORDER BY p.display_name, m.person_id`;
    const self = peopleOf(actor);
    if (
      self.length > 0 &&
      !self.every((person) => members.some((member) => member.personId === person))
    )
      return yield* notFound;
    // Only active, non-removed people who can read the unarchived chat are in it, the caller included.
    const seeing: Array<(typeof members)[number]> = [];
    for (const member of members)
      if (
        yield* personCanReadChat(orgId, member.personId, chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )
      )
        seeing.push(member);
    if (!self.every((person) => seeing.some((member) => member.personId === person)))
      return yield* notFound;
    const out = [];
    for (const id of ids) {
      const cannot = [];
      for (const member of seeing) {
        const one = yield* viewerOf(orgId, {
          _tag: "person",
          personId: member.personId,
          ownTap: false,
        });
        if (!(yield* visible(orgId, one, [id])).has(id)) cannot.push(member);
      }
      out.push({ id, cannotOpen: cannot });
    }
    return { files: out };
  });

  /** Files whose bytes Files no longer holds; it changes nothing, and says what it found. */
  const check = Effect.fn("AvalonFiles.check")(function* (orgId: AvalonOrgId, actor: FilesActor) {
    const viewer = yield* viewerOf(orgId, actor);
    if (!(yield* hasFiles(orgId, actor, viewer))) return yield* refused(OWNERS_ONLY);
    yield* rootOf(orgId);
    const rows = yield* rowsBy(sql`f.org_id = ${orgId}`);
    const shown = viewer.all
      ? undefined
      : yield* visible(
          orgId,
          viewer,
          rows.filter((row) => row.kind === "file" && row.sha256 !== null).map((row) => row.fileId),
        );
    const byId = new Map(rows.map((row) => [row.fileId, row]));
    const problems: Array<{
      readonly id: string;
      readonly path: string;
      readonly problem: "missing";
    }> = [];
    for (const row of rows) {
      if (row.kind !== "file" || row.sha256 === null) continue;
      if (shown !== undefined && !shown.has(row.fileId)) continue;
      if ((yield* storedOf(orgId, row)) !== undefined) continue;
      const shownPath =
        row.trashedAt !== null
          ? `Trash › ${row.name}`
          : chainIn(byId, row.fileId)
              .slice(1)
              .map((node) => node.name)
              .join(" › ");
      problems.push({ id: row.fileId, path: shownPath, problem: "missing" });
    }
    return { checkedAt: iso(yield* Clock.currentTimeMillis), problems };
  });

  const docHasOwnOwnersLabel = Effect.fn("AvalonFiles.docHasOwnOwnersLabel")(function* (
    orgId: AvalonOrgId,
    recordId: string,
  ) {
    const [row] = yield* rowsBy(sql`f.org_id = ${orgId} AND f.record_id = ${recordId}`);
    if (row === undefined) return false;
    const chain = yield* chainOf(orgId, row.fileId);
    const leaf = chain.at(-1);
    return (
      leaf !== undefined &&
      !trashedIn(chain) &&
      leaf.audience === "owners" &&
      leaf.untrusted === 0 &&
      !avalonMarkFixed(chain) &&
      audienceOf(chain.slice(0, -1)) === "team"
    );
  });

  return {
    ensureTree,
    list,
    get,
    search,
    makeFolder,
    upload,
    move: moveOrCopy("move"),
    copy: moveOrCopy("copy"),
    rename,
    trash,
    restore,
    emptyTrash,
    purgeExpired,
    setAudience: (
      orgId: AvalonOrgId,
      actor: FilesActor,
      id: string,
      audience: AvalonFileAudience,
      plan?: string,
    ) => setOwnAudience(orgId, actor, id, audience, "folder", plan),
    label: (
      orgId: AvalonOrgId,
      actor: FilesActor,
      id: string,
      label: "owners" | null,
      plan?: string,
    ) => setOwnAudience(orgId, actor, id, label, "file", plan),
    openOwnersDoc,
    closeOpenedDoc,
    undo,
    bringBack,
    activity,
    changes,
    chips,
    reach,
    bytesFor,
    exportPage,
    exportActivity,
    findWebAddress,
    searchText,
    agentWroteOutsideRule,
    filing,
    newFolderId: (orgId: AvalonOrgId) => freshId(draftOf(orgId)),
    readForAgent,
    readSent,
    saveForAgent,
    check,
    docHasOwnOwnersLabel,
    /** Avalon's own filing, for docs, bills and the backfill (`upkeep.ts`): no viewer, no refusals. */
    own: {
      sql,
      roots,
      rowsBy,
      rootOf,
      ensureFolder,
      lockedChange,
      chainOf,
      addFile,
      keepStoreFile,
      newBatch,
      trashItems,
      restoreOne,
      replaceBytes,
      checkChange,
      readersOf,
      draftOf,
      chainNow,
      planMove,
      run,
      announce,
      trashedIn,
      blobs,
      starting: STARTING,
    },
  };
}
