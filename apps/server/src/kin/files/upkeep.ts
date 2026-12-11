// @effect-diagnostics nodeBuiltinImport:off -- hashing a doc's text for its row.
import * as NodeCrypto from "node:crypto";

import { type KinChatError, KinDocFile, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { collectBlobGarbage } from "../storage/BlobRefs.ts";
import { BlobStore } from "../storage/BlobStore.ts";
import { CHARACTER_ORIGIN } from "../work/docs.ts";
import { iso } from "../work/recordRows.ts";
import { type FilesCore, moneyRole, ownersRole } from "./core.ts";
import {
  ancestry,
  chainIn,
  type FilesActor,
  filingRole,
  reachOf,
  roleRecord,
  type Row,
} from "./visibility.ts";
import { checkName, fileNameOf } from "./names.ts";

/**
 * Kin's own filing on top of the service: the folder a role files into, each doc's file, the
 * backfill of docs and bills, and the sweep. None of it reads for a person: it files what Kin
 * already keeps, and every step is recorded as the change of whoever made the doc or bill. A doc's
 * bytes stay in Docs; its row in Files says where it is filed, and which version it holds.
 */

/** The design's stat sweep. */
const SWEEP_EVERY = Duration.minutes(10);
const decodeDocFile = Schema.decodeUnknownOption(Schema.fromJsonString(KinDocFile));

export const withUpkeep = (core: FilesCore) => {
  const {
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
    readersOf,
    checkChange,
    draftOf,
    chainNow,
    planMove,
    run,
    trashedIn,
    starting,
    blobs,
  } = core.own;
  const { purgeExpired, check } = core;
  const system: FilesActor = { _tag: "system" };
  const folderFor = Effect.fn("KinFiles.folderFor")(function* (
    orgId: KinOrgId,
    role: string,
  ): Effect.fn.Return<string, KinChatError | SqlError> {
    const root = yield* rootOf(orgId);
    const made = starting.find((folder) => folder.role === role);
    if (made !== undefined) {
      const parent = made.parent === null ? root.fileId : yield* folderFor(orgId, made.parent);
      return yield* ensureFolder(orgId, role, made.name, parent, made.audience);
    }
    const record = roleRecord(role);
    if (record !== undefined) {
      const [entry] = yield* sql<{
        key: string;
        title: string;
        partyId: string | null;
      }>`SELECT r.key, r.title, r.party_id AS "partyId"
        FROM kin_records r
        WHERE r.org_id = ${orgId} AND r.record_id = ${record}`;
      if (entry === undefined) return yield* folderFor(orgId, "unfiled");
      const parent = role.startsWith("task:")
        ? yield* folderFor(orgId, "unfiled")
        : role.startsWith("project:") && entry.partyId !== null
          ? yield* folderFor(orgId, `client:${entry.partyId}`)
          : yield* folderFor(orgId, "clients");
      const name = role.startsWith("task:") ? `${entry.key} ${entry.title}` : entry.title;
      // Who sees the task sees its folder (`gateRecordSeen`); a label of Kin's own would lock
      // out the holder who marked it sensitive.
      return yield* ensureFolder(orgId, role, name, parent, null);
    }
    const month = /^(money\.(?:invoices|quotes|bills)):(\d{4}-\d{2})$/.exec(role);
    if (month !== null) {
      const parent = yield* folderFor(orgId, month[1]!);
      return yield* ensureFolder(orgId, role, month[2]!, parent, null);
    }
    return yield* folderFor(orgId, "unfiled");
  });

  type DocRow = {
    readonly recordId: string;
    readonly title: string;
    readonly state: string;
    readonly partyId: string | null;
    readonly projectId: string | null;
    readonly home: string | null;
    readonly category: string | null;
    readonly originKey: string;
    readonly version: number;
    readonly bodyKind: "markdown" | "file";
    readonly body: string;
    readonly fileJson: string | null;
    readonly versionAt: number;
    readonly actorKind: string;
    readonly actorId: string | null;
    readonly wakeupId: string | null;
    /** The outside read Docs keeps on this version, across later clean edits and restores. */
    readonly outsideSource: string | null;
    /** Its client or project is named but gone. */
    readonly gone: number;
  };
  const docOf = (orgId: KinOrgId, recordId: string) =>
    sql<DocRow>`SELECT r.record_id AS "recordId", r.title, r.state, r.party_id AS "partyId",
        r.project_id AS "projectId", json_extract(r.fields_json, '$.home') AS home, r.category,
        r.origin_key AS "originKey",
        v.version, v.body_kind AS "bodyKind", v.body, v.file_json AS "fileJson",
        v.created_at AS "versionAt", v.actor_kind AS "actorKind", v.actor_id AS "actorId",
        v.wakeup_id AS "wakeupId", v.outside_source AS "outsideSource",
        (r.party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
          WHERE gx.org_id = r.org_id AND gx.record_id = r.party_id))
        OR (r.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
          WHERE gx.org_id = r.org_id AND gx.record_id = r.project_id)) AS gone
      FROM kin_records r JOIN kin_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
        AND v.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} AND r.register_id = 'docs'`;
  /**
   * Files files what Docs accepted, on Kin's authority, recorded as its writer's change.
   * "An outside-read turn is read only" is Files' rule for its own changes: Docs' tool policy
   * governs Docs, so a version Docs took from such a turn is filed, marked untrusted.
   */
  const versionActor = (doc: DocRow): FilesActor => ({
    _tag: "system",
    author:
      doc.actorKind === "person" && doc.actorId !== null
        ? { _tag: "person", personId: doc.actorId as KinPersonId, ownTap: false }
        : doc.actorKind === "agent" && doc.actorId !== null
          ? { _tag: "agent", agentId: doc.actorId, people: [], wakeupId: doc.wakeupId ?? "" }
          : { _tag: "system" },
  });
  /**
   * Where Kin files a doc by role: the company's mail, money by month, its project, client,
   * company, Unfiled. Mail saved from a person's own mailbox files as any doc of theirs would;
   * one whose client or project is gone files in Unfiled.
   */
  const homeOf = (doc: DocRow, file: KinDocFile | undefined) => {
    const month = iso(doc.versionAt).slice(0, 7);
    if (file?.source?.kind === "mail" && file.source.privateTo === undefined) return "mail";
    if (doc.gone === 1) return "unfiled";
    if (file !== undefined && doc.category === "quote") return `money.quotes:${month}`;
    if (file !== undefined && file.number !== null) return `money.invoices:${month}`;
    if (doc.projectId !== null) return `project:${doc.projectId}`;
    if (doc.partyId !== null) return `client:${doc.partyId}`;
    return doc.home === "company" ? "company" : "unfiled";
  };
  const docName = (doc: DocRow, file: KinDocFile | undefined) => {
    if (file === undefined) return fileNameOf(doc.title, ".md");
    const name = checkName(file.name);
    return typeof name === "string" ? name : fileNameOf(file.name, "");
  };
  /** The doc's bytes as Docs keeps them: its file's, or its text's. */
  const contentOfDoc = (doc: DocRow, file: KinDocFile | undefined) => {
    if (file !== undefined) return { sha256: file.sha256, bytes: file.bytes };
    const data = new TextEncoder().encode(doc.body);
    return {
      sha256: NodeCrypto.createHash("sha256").update(data).digest("hex"),
      bytes: data.byteLength,
    };
  };
  /** The doc's file is filed where it belongs: under its home's role, a person's subfolder too. */
  const placedAt = (chain: ReadonlyArray<Row>, home: string) => {
    const role = chain.slice(0, -1).findLast((node) => filingRole(node.role) !== null)?.role;
    if (role === undefined || role === null) return false;
    const month = /^(money\.(?:invoices|quotes)):/.exec(home);
    return month === null ? role === home : role.startsWith(month[1]!);
  };
  /**
   * Brings a doc's file in line with the doc: made in its home folder, rewritten when a version
   * is newer, renamed with its title, put in Trash or back with the doc, moved to its home when it
   * is filed elsewhere, never wider than it was. Agents' characters stay on their page, outside
   * Files. `by` is the person whose own change in Files this is, recorded as theirs in that batch.
   */
  const syncDoc = Effect.fn("KinFiles.syncDoc")(function* (
    orgId: KinOrgId,
    recordId: string,
    by?: { readonly actor: FilesActor; readonly batchId: string },
    /** A refile someone just made in Docs: follow it at once, never wider. */
    follow = by !== undefined,
  ) {
    yield* rootOf(orgId);
    // The doc is read inside the change that files it, so a newer write is never undone.
    return yield* lockedChange(
      Effect.gen(function* () {
        const [doc] = yield* docOf(orgId, recordId);
        if (doc === undefined || doc.originKey.startsWith(CHARACTER_ORIGIN)) return true;
        const file =
          doc.fileJson === null ? undefined : Option.getOrUndefined(decodeDocFile(doc.fileJson));
        // A file Kin can't read, or a client or project gone: never filed wider than the owners.
        const odd = (doc.fileJson !== null && file === undefined) || doc.gone === 1;
        if (odd)
          yield* Effect.logWarning(
            "Kin kept a doc to the owners in Files: part of it can't be read.",
            {
              recordId,
              reason: doc.gone === 1 ? "its client or project is gone" : "its file can't be read",
            },
          );
        const sourceKey = `doc:${recordId}`;
        const dropped = doc.state === "dropped";
        const actor = by?.actor ?? versionActor(doc);
        const mover = by?.actor ?? system;
        const batch = () => by?.batchId ?? newBatch();
        // Who may read it is Docs' to say, read live at every open; Kin sets no label of its own,
        // and never clears one a person set. Money and mail are the owners' by rule.
        const home = homeOf(doc, file);
        // Deleted in Docs before the move: kept in Trash, out of its 30 days, until brought back.
        const [kept] = yield* sql`SELECT 1 FROM kin_files_trash_kept
      WHERE org_id = ${orgId} AND record_id = ${recordId}`;
        if (!dropped && kept !== undefined)
          yield* sql`DELETE FROM kin_files_trash_kept WHERE org_id = ${orgId} AND record_id = ${recordId}`;
        const [held] = yield* rowsBy(sql`f.org_id = ${orgId} AND f.source_key = ${sourceKey}`);
        if (held === undefined) {
          // A doc deleted for good from Trash is never filed again while it stays deleted.
          const [filed] = yield* sql`SELECT 1 FROM kin_file_changes
            WHERE org_id = ${orgId} AND source_key = ${sourceKey} LIMIT 1`;
          if (dropped && filed !== undefined && kept === undefined) return true;
          const parent = yield* chainOf(orgId, yield* folderFor(orgId, home));
          const made = yield* addFile(
            orgId,
            actor,
            batch(),
            parent,
            docName(doc, file),
            contentOfDoc(doc, file),
            {
              mimeType: file?.mimeType ?? "text/markdown",
              recordId,
              sourceKey,
              docVersion: doc.version,
              ...(ownersRole(home.split(":")[0]!)
                ? {
                    ...(moneyRole(home.split(":")[0]!) ? {} : { audience: "owners" }),
                    ownersOnly: true,
                  }
                : odd
                  ? { audience: "owners" }
                  : {}),
              untrusted: file?.source?.untrusted === true,
              ...(doc.outsideSource === null ? {} : { outside: doc.outsideSource }),
            },
          );
          // Changed when its latest version was written, not when Files first held it.
          yield* sql`UPDATE kin_files SET changed_at = ${doc.versionAt}
            WHERE org_id = ${orgId} AND file_id = ${made}`;
          if (dropped)
            yield* trashItems(orgId, mover, { all: true }, batch(), [yield* chainOf(orgId, made)]);
          return true;
        }
        let chain = yield* chainOf(orgId, held.fileId);
        if (dropped && held.trashedAt === null && !trashedIn(chain))
          yield* trashItems(orgId, mover, { all: true }, batch(), [chain]);
        if (!dropped && held.trashedAt !== null) yield* restoreOne(orgId, mover, batch(), chain);
        chain = yield* chainOf(orgId, held.fileId);
        if ((held.docVersion ?? 0) < doc.version && !trashedIn(chain))
          yield* replaceBytes(orgId, actor, batch(), chain, contentOfDoc(doc, file), {
            docVersion: doc.version,
            ...(doc.outsideSource === null ? {} : { outside: doc.outsideSource }),
          });
        chain = yield* chainOf(orgId, held.fileId);
        const name = docName(doc, file);
        const placed = chain.at(-1)!;
        if (trashedIn(chain) || placed.parentId === null) return true;
        // Filed elsewhere since (by a person, an agent, or before this build): to its home, kept
        // to the owners where the home would let in anyone its place kept out.
        const stays = placedAt(chain, home);
        let homeId = stays ? placed.parentId : yield* folderFor(orgId, home);
        const keep = odd && placed.audience !== "owners";
        if (placed.name === name && homeId === placed.parentId && !keep) return true;
        const draft = draftOf(orgId);
        chain = yield* chainNow(draft, held.fileId);
        const row = chain.at(-1)!;
        let to = stays ? chain.slice(0, -1) : yield* chainNow(draft, homeId);
        let narrow = false;
        if (!stays && follow) {
          // A refile just made follows at once; where its home would let in more, it is kept to
          // the owners there, and the log says so.
          const verdict = yield* checkChange({
            orgId,
            actor: mover,
            viewer: { all: true },
            outcomes: [
              {
                before: reachOf(chain),
                after: [...to, { ...row, name, parentId: to.at(-1)!.fileId }],
              },
            ],
            whenWider: "keepNarrow",
          });
          narrow = verdict._tag === "go" && verdict.narrow.size > 0;
          if (narrow)
            yield* Effect.logWarning(
              "Kin kept a refiled doc to the owners in Files: its home has more readers.",
              {
                recordId,
                home,
              },
            );
        } else if (!stays) {
          // The sweep's catch-up (the move): home only when exactly the same people read it
          // there; otherwise it stays put, read as before, and the owners can see why in the log.
          const after = [...to, { ...row, name, parentId: to.at(-1)!.fileId }];
          const { gains } = yield* readersOf(orgId, [...chain, ...after]);
          const wider = gains(chain, after);
          const narrower = gains(after, chain);
          if (wider.length > 0 || narrower.length > 0) {
            yield* Effect.logWarning(
              "Kin left a doc where it is in Files: its home has other readers.",
              {
                recordId,
                home,
                wouldLetIn: wider.length,
                wouldShutOut: narrower.length,
              },
            );
            to = chain.slice(0, -1);
            homeId = placed.parentId;
            if (placed.name === name && !keep) return true;
          }
        }
        yield* planMove(draft, homeId === placed.parentId ? actor : mover, batch(), chain, to, {
          op: homeId === placed.parentId ? "rename" : "move",
          name,
          audience: keep || narrow ? "owners" : row.audience,
        });
        yield* run(draft.steps);
        return true;
      }),
    );
  });
  type Cursor = { readonly at: unknown; readonly id: string };
  /** Every doc whose file is behind it (missing, an older version, the wrong Trash state), after `after`. */
  const docsBehind = (orgId: KinOrgId, after: Cursor | undefined) =>
    sql<{ recordId: string; createdAt: unknown }>`SELECT r.record_id AS "recordId",
        r.created_at AS "createdAt" FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'docs'
        AND ${after === undefined ? sql`1 = 1` : sql`(r.created_at, r.record_id) > (${after.at as string}, ${after.id})`}
        AND substr(r.origin_key, 1, ${CHARACTER_ORIGIN.length}) <> ${CHARACTER_ORIGIN}
        AND EXISTS (SELECT 1 FROM kin_doc_versions v WHERE v.org_id = r.org_id AND v.record_id = r.record_id)
        AND NOT EXISTS (SELECT 1 FROM kin_files f
          WHERE f.org_id = r.org_id AND f.source_key = 'doc:' || r.record_id
            AND f.doc_version = (SELECT MAX(v.version) FROM kin_doc_versions v
              WHERE v.org_id = r.org_id AND v.record_id = r.record_id)
            AND (f.trashed_at IS NOT NULL) = (r.state = 'dropped'))
        AND NOT (r.state = 'dropped'
          AND NOT EXISTS (SELECT 1 FROM kin_files f
            WHERE f.org_id = r.org_id AND f.source_key = 'doc:' || r.record_id)
          AND NOT EXISTS (SELECT 1 FROM kin_files_trash_kept k
            WHERE k.org_id = r.org_id AND k.record_id = r.record_id)
          AND EXISTS (SELECT 1 FROM kin_file_changes h
            WHERE h.org_id = r.org_id AND h.source_key = 'doc:' || r.record_id))
      ORDER BY r.created_at, r.record_id LIMIT 200`;
  /** Every doc whose live file sits outside its home: filed elsewhere since it was placed. */
  const docsMisplaced = Effect.fn("KinFiles.docsMisplaced")(function* (orgId: KinOrgId) {
    // Page by page, as `docsBehind`: every live doc is checked, each page's ids in one query.
    const misplaced: Array<string> = [];
    let page = yield* placedAfter(orgId, -1);
    while (page.length > 0) {
      const rows = yield* ancestry(
        orgId,
        page.map((doc) => doc.fileId),
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      for (const doc of page) {
        const chain = chainIn(rows, doc.fileId);
        if (chain.length === 0 || trashedIn(chain)) continue;
        const file =
          doc.fileJson === null ? undefined : Option.getOrUndefined(decodeDocFile(doc.fileJson));
        if (!placedAt(chain, homeOf(doc, file))) misplaced.push(doc.recordId);
      }
      page = yield* placedAfter(orgId, page.at(-1)!.serial);
    }
    return misplaced;
  });
  /** Live docs' files after `after` in Files' own order, a page at a time. */
  const placedAfter = (orgId: KinOrgId, after: number) =>
    sql<DocRow & { fileId: string; serial: number }>`SELECT f.file_id AS "fileId", f.serial,
        r.record_id AS "recordId", r.title, r.state, r.party_id AS "partyId",
        r.project_id AS "projectId", json_extract(r.fields_json, '$.home') AS home, r.category,
        r.origin_key AS "originKey", v.version, v.body_kind AS "bodyKind", '' AS body,
        v.file_json AS "fileJson", v.created_at AS "versionAt", v.actor_kind AS "actorKind",
        v.actor_id AS "actorId", v.wakeup_id AS "wakeupId", v.outside_source AS "outsideSource", (r.party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
          WHERE gx.org_id = r.org_id AND gx.record_id = r.party_id))
        OR (r.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
          WHERE gx.org_id = r.org_id AND gx.record_id = r.project_id)) AS gone
      FROM kin_files f
      JOIN kin_records r ON r.org_id = f.org_id AND r.record_id = f.record_id
      JOIN kin_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
        AND v.version = (SELECT MAX(lv.version) FROM kin_doc_versions lv
          WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
      WHERE f.org_id = ${orgId} AND f.trashed_at IS NULL AND r.state <> 'dropped'
        AND f.serial > ${after}
      ORDER BY f.serial LIMIT 200`;
  /** Bills and receipts Kin read, filed once under Money by the month they came in: the owners'. */
  const syncBills = Effect.fn("KinFiles.syncBills")(function* (orgId: KinOrgId) {
    let failed = 0;
    let after: Cursor | undefined;
    for (;;) {
      const bills = yield* sql<{
        sha256: string;
        attachmentId: string;
        name: string;
        mimeType: string;
        addedAt: number;
        addedBy: KinPersonId;
        mailFrom: string | null;
      }>`SELECT b.sha256, b.attachment_id AS "attachmentId", b.name, b.mime_type AS "mimeType",
          b.added_at AS "addedAt", b.added_by_person_id AS "addedBy", b.mail_from AS "mailFrom"
        FROM kin_bill_reads b
        WHERE b.org_id = ${orgId} AND b.state = 'read' AND b.dismissed_at IS NULL
          AND ${after === undefined ? sql`1 = 1` : sql`(b.added_at, b.sha256) > (${after.at as number}, ${after.id})`}
          AND NOT EXISTS (SELECT 1 FROM kin_files f
            WHERE f.org_id = b.org_id AND f.source_key = 'bill:' || b.sha256)
          AND NOT EXISTS (SELECT 1 FROM kin_file_changes h
            WHERE h.org_id = b.org_id AND h.source_key = 'bill:' || b.sha256)
        ORDER BY b.added_at, b.sha256 LIMIT 200`;
      if (bills.length === 0) return failed;
      after = { at: bills.at(-1)!.addedAt, id: bills.at(-1)!.sha256 };
      for (const bill of bills) {
        const path = resolveAttachmentPathById({
          attachmentsDir: roots.attachmentsDir,
          attachmentId: bill.attachmentId,
        });
        if (path === null) {
          failed += 1;
          continue;
        }
        const name = checkName(bill.name);
        const filed = yield* lockedChange(
          Effect.gen(function* () {
            const parent = yield* chainOf(
              orgId,
              yield* folderFor(orgId, `money.bills:${iso(bill.addedAt).slice(0, 7)}`),
            );
            yield* addFile(
              orgId,
              {
                _tag: "system",
                author: { _tag: "person", personId: bill.addedBy, ownTap: false },
              },
              newBatch(),
              parent,
              typeof name === "string" ? name : fileNameOf(bill.name, ""),
              yield* keepStoreFile(orgId, path),
              {
                mimeType: bill.mimeType,
                sourceKey: `bill:${bill.sha256}`,
                ownersOnly: true,
                untrusted: bill.mailFrom !== null,
              },
            );
            return true;
          }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Kin couldn't file a bill in Files.", cause).pipe(Effect.as(false)),
          ),
        );
        if (!filed) failed += 1;
      }
    }
  });
  const synced = (orgId: KinOrgId, recordId: string, follow = false) =>
    syncDoc(orgId, recordId, undefined, follow).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Kin couldn't file a doc in Files.", cause).pipe(Effect.as(false)),
      ),
    );
  /** Every doc whose file is behind it, brought up to date; how many couldn't be. */
  const syncBehind = Effect.fn("KinFiles.syncBehind")(function* (orgId: KinOrgId, follow: boolean) {
    let failed = 0;
    let after: Cursor | undefined;
    for (;;) {
      const behind = yield* docsBehind(orgId, after);
      if (behind.length === 0) return failed;
      after = { at: behind.at(-1)!.createdAt, id: behind.at(-1)!.recordId };
      for (const { recordId } of behind) if (!(yield* synced(orgId, recordId, follow))) failed += 1;
    }
  });
  /**
   * The backfill, the one-time move of every doc into Files, and the catch-up: one pass per
   * sweep, idempotent and resumable. Each doc gets one file in its home; one filed elsewhere
   * since goes home. A doc or bill that can't be filed is counted and left for the next sweep.
   */
  const syncDocs = Effect.fn("KinFiles.syncDocs")(function* (orgId: KinOrgId) {
    yield* rootOf(orgId);
    const mark = yield* docsMark(orgId);
    let failed = yield* syncBehind(orgId, false);
    for (const recordId of yield* docsMisplaced(orgId))
      if (!(yield* synced(orgId, recordId))) failed += 1;
    if (failed === 0 && mark !== undefined && !caughtUp.has(orgId)) caughtUp.set(orgId, mark);
    return failed + (yield* syncBills(orgId));
  });
  /** How far Docs had got when Files last caught up with it, per company. */
  const caughtUp = new Map<KinOrgId, { readonly seq: number; readonly versions: number }>();
  const docsMark = (orgId: KinOrgId) =>
    sql<{ seq: number; versions: number }>`SELECT
        (SELECT COALESCE(MAX(seq), 0) FROM kin_record_changes WHERE org_id = ${orgId}) AS seq,
        (SELECT COUNT(*) FROM kin_doc_versions WHERE org_id = ${orgId}) AS versions`.pipe(
      Effect.map((rows) => rows[0]),
    );
  /**
   * Before Files is read: any doc written or refiled since the last look files at once, a refile
   * followed as its writer asked, never wider. Two cheap counts say whether anything did.
   */
  const fresh = Effect.fn("KinFiles.fresh")(function* (orgId: KinOrgId) {
    const now = yield* docsMark(orgId);
    const was = caughtUp.get(orgId);
    if (now === undefined || (was?.seq === now.seq && was.versions === now.versions)) return;
    yield* rootOf(orgId);
    const refiled =
      was === undefined
        ? []
        : yield* sql<{ recordId: string }>`SELECT DISTINCT c.record_id AS "recordId"
            FROM kin_record_changes c JOIN kin_records r
              ON r.org_id = c.org_id AND r.record_id = c.record_id
            WHERE c.org_id = ${orgId} AND c.seq > ${was.seq} AND r.register_id = 'docs'`;
    let failed = 0;
    for (const { recordId } of refiled) if (!(yield* synced(orgId, recordId, true))) failed += 1;
    failed += yield* syncBehind(orgId, true);
    if (failed === 0) caughtUp.set(orgId, now);
  });
  const caughtUpFirst =
    <Args extends ReadonlyArray<unknown>, A, E, R>(
      read: (orgId: KinOrgId, ...args: Args) => Effect.Effect<A, E, R>,
    ) =>
    (orgId: KinOrgId, ...args: Args) =>
      fresh(orgId).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Kin couldn't file new docs.", cause)),
        Effect.andThen(read(orgId, ...args)),
      );
  /**
   * The sweep, every ten minutes: Trash past its 30 days, docs and bills not yet filed, blobs no
   * row names any more, and the check, whose findings it reports rather than mends.
   */
  const sweep = Effect.fn("KinFiles.sweep")(function* (orgId: KinOrgId) {
    yield* purgeExpired(orgId);
    yield* syncDocs(orgId);
    yield* collectBlobGarbage().pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(BlobStore, blobs),
    );
    const report = yield* check(orgId, { _tag: "system" });
    if (report.problems.length > 0)
      yield* Effect.logWarning("Kin Files: some files' bytes are missing.", {
        count: report.problems.length,
        problems: report.problems.slice(0, 20),
      });
  });
  /**
   * Files each doc as Docs commits it: a write, a refile, a delete. Docs reads a doc's place in
   * Files, so it follows at once, as the doc's writer asked and never wider.
   */
  const followDocs = <E>(
    orgId: KinOrgId,
    ticks: Stream.Stream<{ readonly registerId?: string | undefined }, E>,
  ) => {
    const caughtUpNow = fresh(orgId).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Kin couldn't file new docs.", cause)),
    );
    return caughtUpNow.pipe(
      Effect.andThen(
        Stream.runForEach(
          ticks.pipe(Stream.filter((tick) => tick.registerId === "docs")),
          () => caughtUpNow,
        ),
      ),
    );
  };
  const keepSwept = (orgId: KinOrgId) =>
    sweep(orgId).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Kin's Files sweep failed.", cause)),
      Effect.repeat(Schedule.spaced(SWEEP_EVERY)),
      Effect.asVoid,
    );
  /** The role a doc files under now: its home folder's, as `syncDoc` places it. */
  const homeRoleOf = Effect.fn("KinFiles.homeRoleOf")(function* (
    orgId: KinOrgId,
    recordId: string,
  ) {
    const [doc] = yield* docOf(orgId, recordId);
    if (doc === undefined) return undefined;
    const file =
      doc.fileJson === null ? undefined : Option.getOrUndefined(decodeDocFile(doc.fileJson));
    return homeOf(doc, file);
  });
  return {
    ...core,
    list: caughtUpFirst(core.list),
    get: caughtUpFirst(core.get),
    search: caughtUpFirst(core.search),
    bytesFor: caughtUpFirst(core.bytesFor),
    readForAgent: caughtUpFirst(core.readForAgent),
    folderFor,
    syncDoc,
    syncDocs,
    sweep,
    keepSwept,
    followDocs,
    homeRoleOf,
  };
};
