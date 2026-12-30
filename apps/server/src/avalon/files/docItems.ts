import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD } from "@t3tools/contracts/avalonDocs";
import type {
  AvalonFileAudience,
  AvalonFilesChangeResult,
  AvalonFilesWhenWider,
} from "@t3tools/contracts/avalonFiles";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { docsKeptByThemselves } from "../docs/access.ts";
import * as Docs from "../docs/docs.ts";
import { DOC_UNDOABLE } from "./core.ts";
import { AvalonDocFiling, filedByCaller } from "./docFiling.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { checkName } from "./names.ts";
import {
  type FilesActor,
  filingRole,
  mayUndoRename,
  roleRecord,
  viewerOf,
  visible,
} from "./visibility.ts";

/**
 * A doc in Files is changed through its doc: renamed as a new version, filed by where it goes,
 * deleted and brought back as the doc is, each by the doc's own rule and then Files' own. Files
 * then places its file, recorded as the person's change in one batch that Undo reverses the same
 * way. Anything that isn't a doc is Files' alone.
 */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const ONE_DOC = invalid("Move, rename, delete or bring back a doc on its own.");
const NOT_A_HOME = invalid(
  "A doc goes in Company, Unfiled, or a client's or project's folder, so nothing moved.",
);
const STAYS = invalid(
  "An invoice, quote or mail stays under Money or From mail, so nothing moved.",
);
const PERSON_ONLY = new AvalonChatError({
  reason: "not_allowed",
  message: "A person changes a doc in Files; an agent uses its doc tools.",
});
const KEPT = invalid("Bring back an earlier version from the doc's History instead.");
const LATE = new AvalonChatError({
  reason: "unavailable",
  message: "The doc changed, but Files couldn't place its file yet. It will shortly.",
});
const NOT_FOUND = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that file.",
});
const CHANGED = invalid("That doc changed since. Look again before undoing.");

const docItem = Effect.fn("AvalonFiles.docs.item")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  ids: ReadonlyArray<string>,
) {
  const files = yield* AvalonFiles;
  const { sql, rowsBy } = files.own;
  const unique = [...new Set(ids)];
  // Whether an id is a doc is said only to someone who sees every id asked about.
  const shown = yield* visible(orgId, yield* viewerOf(orgId, actor), unique).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  if (shown.size < unique.length) return yield* NOT_FOUND;
  const [doc] = yield* rowsBy(
    sql`f.org_id = ${orgId} AND f.file_id IN ${sql.in(unique)} AND f.record_id IS NOT NULL`,
  );
  if (doc === undefined) return undefined;
  if (unique.length > 1) return yield* ONE_DOC;
  return { files, fileId: doc.fileId, recordId: doc.recordId!, key: doc.docKey! };
});
const personOf = (actor: FilesActor): Effect.Effect<AvalonPersonId, AvalonChatError> =>
  actor._tag === "person" ? Effect.succeed(actor.personId) : Effect.fail(PERSON_ONLY);

/**
 * Open chats read again the cards of the docs among these items and in these folders, as their
 * viewers may see them now.
 */
const refreshCardsIn = Effect.fn("AvalonFiles.docs.refreshCardsIn")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const { sql } = (yield* AvalonFiles).own;
  const docs = yield* sql<{ recordId: string }>`SELECT f.record_id AS "recordId" FROM avalon_files f
    WHERE f.org_id = ${orgId} AND f.record_id IN (SELECT json_extract(w.state_json, '$.recordId')
        FROM avalon_widgets w WHERE w.org_id = ${orgId} AND w.type = ${AVALON_DOC_CARD})
      AND (f.file_id IN ${sql.in(ids)} OR EXISTS (
        SELECT 1 FROM json_each(f.chain_json) up
        WHERE up.value IN ${sql.in(ids)}))
    ORDER BY f.record_id`;
  for (const { recordId } of docs) yield* Docs.refreshCards(orgId, recordId);
});
/** `change`, then the cards of the docs it reached. */
const thenCards = <E, R>(
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
  change: Effect.Effect<AvalonFilesChangeResult, E, R>,
) =>
  Effect.tap(change, (done) =>
    done._tag === "changed" ? refreshCardsIn(orgId, ids) : Effect.void,
  );

/** The doc's change, then its file placed as this person's, in one new batch. */
const throughDoc = Effect.fn("AvalonFiles.docs.change")(function* <E, R>(
  orgId: AvalonOrgId,
  actor: FilesActor,
  doc: NonNullable<Effect.Success<ReturnType<typeof docItem>>>,
  change: (personId: AvalonPersonId) => Effect.Effect<unknown, E, R>,
  batchId = doc.files.own.newBatch(),
) {
  const personId = yield* personOf(actor);
  // Seen in Files first: a doc nobody may see there is no doc to change.
  yield* doc.files.get(orgId, actor, { id: doc.fileId });
  // Files places the file itself below, as this person's change in this batch, so Undo is theirs.
  yield* filedByCaller(change(personId));
  // The doc's change is kept; its file catches up on the next sweep if this one fails.
  if (!(yield* doc.files.syncDoc(orgId, doc.recordId, { actor, batchId }))) return yield* LATE;
  const { item } = yield* doc.files.get(orgId, actor, { id: doc.fileId });
  return { _tag: "changed", batchId, items: [item] } satisfies AvalonFilesChangeResult;
});

export const rename = Effect.fn("AvalonFiles.docs.rename")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  id: string,
  name: string,
) {
  const doc = yield* docItem(orgId, actor, [id]);
  if (doc === undefined) return yield* (yield* AvalonFiles).rename(orgId, actor, id, name);
  const checked = checkName(name);
  if (typeof checked !== "string") return yield* invalid(checked.refused);
  const title = checked.replace(/\.md$/i, "").trim() || checked;
  // The version it renames, so naming it back and forth is a new rename each time.
  const [at] = yield* doc.files.own.sql<{ version: number }>`SELECT MAX(version) AS version
    FROM avalon_doc_versions WHERE org_id = ${orgId} AND record_id = ${doc.recordId}`;
  return yield* throughDoc(orgId, actor, doc, (personId) =>
    Docs.retitleByHand(
      orgId,
      personId,
      { key: doc.key },
      {
        title,
        fileName: checked,
        originKey: `files-rename:${personId}:${doc.recordId}:${at?.version ?? 0}:${checked}`,
      },
    ),
  );
});

/** A doc that is the owners' by what it is opens through the doc; any other label is its file's. */
export const label = Effect.fn("AvalonFiles.docs.label")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  id: string,
  to: "owners" | null,
  plan?: string,
) {
  const doc = yield* docItem(orgId, actor, [id]);
  if (
    doc === undefined ||
    to === "owners" ||
    !(yield* docsKeptByThemselves(orgId, [doc.recordId])).has(doc.recordId)
  )
    return yield* thenCards(orgId, [id], (yield* AvalonFiles).label(orgId, actor, id, to, plan));
  return yield* (yield* AvalonDocFiling).open(
    orgId,
    actor,
    doc.recordId,
    (personId) => Docs.openByHand(orgId, personId, { key: doc.key }),
    plan,
    { by: "files", ask: "open" },
  );
});

export const setAudience = Effect.fn("AvalonFiles.docs.setAudience")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  id: string,
  audience: AvalonFileAudience,
  plan?: string,
) {
  const files = yield* AvalonFiles;
  return yield* thenCards(orgId, [id], files.setAudience(orgId, actor, id, audience, plan));
});

const deleted = (wanted: boolean) =>
  Effect.fn(`AvalonFiles.docs.${wanted ? "trash" : "restore"}`)(function* (
    orgId: AvalonOrgId,
    actor: FilesActor,
    ids: ReadonlyArray<string>,
  ) {
    const doc = yield* docItem(orgId, actor, ids);
    const files = yield* AvalonFiles;
    if (doc === undefined)
      return yield* wanted ? files.trash(orgId, actor, ids) : files.restore(orgId, actor, ids);
    return yield* throughDoc(orgId, actor, doc, (personId) =>
      Docs.deleteByHand(orgId, personId, { key: doc.key }, wanted),
    );
  });
export const trash = deleted(true);
export const restore = deleted(false);

/** Money's and mail's own folders, which a doc's content files it under, not where it is put. */
const contentHome = (role: string) => role === "mail" || role.startsWith("money.");
const family = (role: string) => /^(money\.(?:invoices|quotes)|mail)/.exec(role)?.[1];

const filingFor = (role: string) => {
  const record = roleRecord(role);
  const filing: Docs.Filing | undefined =
    role === "company"
      ? { _tag: "company" }
      : role === "unfiled"
        ? { _tag: "unfiled" }
        : role.startsWith("client:") && record !== undefined
          ? { _tag: "client", partyId: record }
          : role.startsWith("project:") && record !== undefined
            ? { _tag: "project", projectId: record }
            : undefined;
  return filing;
};

const keptWhenFiling = Effect.fn("AvalonFiles.docs.keptWhenFiling")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  recordId: string,
  filing: Docs.Filing,
) {
  const [turn] = yield* sql<{ draft: number; ownerTurn: number }>`SELECT
      (json_extract(r.fields_json, '$.draftFor') IS NOT NULL) AS draft,
      (r.project_id IS NULL AND EXISTS (SELECT 1 FROM avalon_doc_versions ov
        WHERE ov.org_id = r.org_id AND ov.record_id = r.record_id
          AND ov.audience = 'owner_only')) AS ownerTurn
    FROM avalon_docs r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND r.team_shared = 0 AND json_extract(r.fields_json, '$.home') IS NOT 'company'`;
  const keep =
    turn !== undefined &&
    (filing._tag === "company"
      ? turn.draft === 1 || turn.ownerTurn === 1
      : filing._tag === "project" && turn.draft === 0 && turn.ownerTurn === 1);
  return keep;
});

/** Resolve the protected doc's real home again under Files' commit lock, including on Undo. */
const childFiling = Effect.fn("AvalonFiles.docs.childFiling")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
) {
  const files = yield* AvalonFiles;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof Docs.fileByHand>>>();
  return (recordId: string, key: string, from: string, to: string) =>
    Effect.gen(function* () {
      const by = yield* personOf(actor);
      const home = yield* files.homeRoleOf(orgId, recordId);
      if (home === undefined || home !== from) return yield* CHANGED;
      if (contentHome(home)) {
        if (family(to) !== family(home)) return yield* STAYS;
        return;
      }
      const filing = filingFor(to);
      if (filing === undefined) return yield* NOT_A_HOME;
      if (yield* keptWhenFiling(files.own.sql, orgId, recordId, filing))
        return yield* invalid("Move this private doc on its own to keep its owner-only label.");
      yield* filedByCaller(Docs.fileByHand(orgId, by, { key }, filing)).pipe(
        Effect.provide(services),
      );
    });
});

export const move = (
  orgId: AvalonOrgId,
  actor: FilesActor,
  ids: ReadonlyArray<string>,
  toId: string,
  whenWider?: AvalonFilesWhenWider,
  plan?: string,
) => thenCards(orgId, ids, placeDoc(orgId, actor, ids, toId, whenWider, plan));

/**
 * A doc put in a folder, its file moved by `change` (a move, or Files' Undo of one) and its doc
 * filed to match. `undoOf` is the move being undone, and whether it labelled the file.
 */
const placeDoc = Effect.fn("AvalonFiles.docs.move")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  ids: ReadonlyArray<string>,
  toId: string,
  whenWider?: AvalonFilesWhenWider,
  plan?: string,
  undoOf?: { readonly batchId: string; readonly labelled: boolean },
) {
  const doc = yield* docItem(orgId, actor, ids);
  const files = yield* AvalonFiles;
  // Files' Undo knows its folders and labels, not Docs' own rules: where going back would open
  // the doc to a place's people (`keep`) and the move set no label to take off, it goes back
  // kept to the owners, and "Who can see" asks.
  const change = (keep = false) =>
    undoOf === undefined
      ? files.move(orgId, actor, ids, toId, whenWider, plan, keep)
      : !keep || undoOf.labelled
        ? files.undo(orgId, actor, undoOf.batchId, plan)
        : files.move(orgId, actor, ids, toId, plan === undefined ? undefined : "widen", plan, true);
  if (doc === undefined)
    return yield* files.move(
      orgId,
      actor,
      ids,
      toId,
      whenWider,
      plan,
      false,
      yield* childFiling(orgId, actor),
    );
  const personId = yield* personOf(actor);
  yield* files.get(orgId, actor, { id: doc.fileId });
  const to = yield* files.get(orgId, actor, { id: toId });
  if (to.item.kind !== "folder" || to.item.trashed !== undefined) return yield* NOT_A_HOME;
  const role = (yield* files.own.chainOf(orgId, toId)).findLast(
    (node) => filingRole(node.role) !== null,
  )?.role;
  const home = yield* files.homeRoleOf(orgId, doc.recordId);
  if (role == null || home === undefined) return yield* NOT_A_HOME;
  if (contentHome(home)) {
    if (family(role) !== family(home)) return yield* STAYS;
    return yield* change();
  }
  const filing = filingFor(role);
  if (filing === undefined) return yield* NOT_A_HOME;
  if (role === home) return yield* change();
  const refused = yield* Docs.fileRefusal(orgId, personId, { key: doc.key }, filing);
  if (refused !== undefined) return yield* refused;
  // A draft (anywhere) going to Company, or an owner-only-turn doc (outside projects) going to
  // Company or a project, is kept to the owners in the move itself: nobody gains, and nothing
  // changes unless the move does (`teamView.ts` `othersDraft`, `ownerTurnKept`). Only the owner
  // level files there, so whoever moves it still reads it.
  const keep = yield* keptWhenFiling(doc.files.own.sql, orgId, doc.recordId, filing);
  // Files' own check next (who would gain, a person's own tap to widen), then the doc follows.
  return yield* refile(orgId, actor, doc, filing, () => change(keep));
});

/**
 * Files changes a doc's file (a move, or Undo of one), then the doc is filed to match. If the doc
 * refuses, its file goes back exactly where, as and as visible as it was: a move of Avalon's own that
 * only restores what was, so it asks nobody and widens nothing.
 */
const refile = Effect.fn("AvalonFiles.docs.refile")(function* <E, R>(
  orgId: AvalonOrgId,
  actor: FilesActor,
  doc: NonNullable<Effect.Success<ReturnType<typeof docItem>>>,
  filing: Docs.Filing,
  change: () => Effect.Effect<AvalonFilesChangeResult, E, R>,
) {
  const own = doc.files.own;
  const was = (yield* own.chainOf(orgId, doc.fileId)).at(-1)!;
  const moved = yield* change();
  if (moved._tag !== "changed") return moved;
  const putBack = own.lockedChange(
    orgId,
    Effect.gen(function* () {
      const draft = own.draftOf(orgId);
      const chain = yield* own.chainNow(draft, doc.fileId);
      const back = yield* own.chainNow(draft, was.parentId!);
      yield* own.planMove(draft, { _tag: "system" }, own.newBatch(), chain, back, {
        op: "move",
        name: was.name,
        audience: was.audience,
      });
      yield* own.run(draft.steps);
    }),
  );
  return yield* throughDoc(
    orgId,
    actor,
    doc,
    (by) =>
      Docs.fileByHand(orgId, by, { key: doc.key }, filing).pipe(
        Effect.tapError(() =>
          putBack.pipe(
            Effect.catchCause((cause) =>
              Effect.logError(
                "Avalon couldn't put a doc's file back after its doc refused.",
                cause,
              ),
            ),
          ),
        ),
      ),
    moved.batchId,
  );
});

/**
 * Undo of a doc's own change reverses it through the doc, as the person: back from Trash, into
 * Trash, its old name, its old folder. Anything else, folders' batches included, is Files' Undo.
 */
export const undo = Effect.fn("AvalonFiles.docs.undo")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  batchId: string,
  plan?: string,
) {
  const files = yield* AvalonFiles;
  const { sql } = files.own;
  const steps = yield* sql<{
    seq: number;
    fileId: string;
    op: string;
    fromParent: string | null;
    fromName: string | null;
    undoneIn: string | null;
    actorId: string | null;
    doc: number;
    opened: number;
  }>`SELECT h.seq, h.file_id AS "fileId", h.op, h.from_parent AS "fromParent",
      h.actor_id AS "actorId",
      h.from_name AS "fromName", h.undone_in AS "undoneIn",
      EXISTS (SELECT 1 FROM avalon_files f WHERE f.org_id = h.org_id AND f.file_id = h.file_id
        AND f.record_id IS NOT NULL) AS doc, h.doc_sight_json IS NOT NULL AS opened
    FROM avalon_file_changes h WHERE h.org_id = ${orgId} AND h.batch_id = ${batchId}
    ORDER BY h.seq`;
  const viewer = yield* viewerOf(orgId, actor);
  if (steps.some((one) => one.op === "rename" && !mayUndoRename(viewer, one.actorId)))
    return yield* NOT_FOUND;
  if (steps.some((one) => one.opened === 1))
    return yield* files.closeOpenedDoc(orgId, actor, batchId, (personId, recordId, before) =>
      filedByCaller(Docs.closeByHand(orgId, personId, recordId, before)),
    );
  // A doc's own change, beside the new bytes and label its file took with it.
  const step = steps.find((one) => DOC_UNDOABLE.has(one.op));
  if (step === undefined || steps.some((one) => one.doc !== 1 || one.fileId !== step.fileId)) {
    const undone = yield* files.undo(orgId, actor, batchId, plan, yield* childFiling(orgId, actor));
    // A label or folder put back changes what the docs' cards show, too.
    if (undone._tag === "changed")
      yield* refreshCardsIn(orgId, [...new Set(steps.map((one) => one.fileId))]);
    return undone;
  }
  // Said only to someone who sees the doc, as Files' own Undo does.
  yield* files.get(orgId, actor, { id: step.fileId });
  if (steps.some((one) => one.undoneIn !== null)) return yield* invalid("That was undone already.");
  // Changed since by anyone (a later move, rename or version): Undo would undo that too.
  const [later] = yield* sql`SELECT 1 FROM avalon_file_changes WHERE org_id = ${orgId}
    AND file_id = ${step.fileId} AND batch_id <> ${batchId}
    AND seq > ${Math.max(...steps.map((one) => one.seq))} LIMIT 1`;
  if (later !== undefined) return yield* CHANGED;
  const undone =
    step.op === "trash"
      ? yield* restore(orgId, actor, [step.fileId])
      : step.op === "restore"
        ? yield* trash(orgId, actor, [step.fileId])
        : step.op === "rename" && step.fromName !== null
          ? yield* rename(orgId, actor, step.fileId, step.fromName)
          : step.op === "move" && step.fromParent !== null
            ? yield* thenCards(
                orgId,
                [step.fileId],
                placeDoc(orgId, actor, [step.fileId], step.fromParent, undefined, plan, {
                  batchId,
                  labelled: steps.some((one) => one.op === "label" && one.fileId === step.fileId),
                }),
              )
            : yield* KEPT;
  if (undone._tag === "changed")
    yield* sql`UPDATE avalon_file_changes SET undone_in = ${undone.batchId}
      WHERE org_id = ${orgId} AND batch_id = ${batchId}`;
  return undone;
});
