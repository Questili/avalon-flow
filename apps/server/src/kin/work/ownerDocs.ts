import { KEY_SENT } from "../chat/keySent.ts";
import { shortHash } from "../shortHash.ts";
import {
  KIN_DOC_CARD,
  KinChatError,
  KinDocCardState,
  type KinDocDetail,
  type KinDocDiffInput,
  type KinDocEditSectionInput,
  type KinDocGetInput,
  type KinDocHistoryInput,
  type KinDocLabelInput,
  type KinDocReadersInput,
  type KinDocRestoreInput,
  type KinDocStartWhatWeSellInput,
  type KinDocRenderInput,
  type KinDocRenderResult,
  type KinDocsListInput,
  type KinOrgId,
  type KinPersonId,
  type KinRecipeClearLabelResult,
  type KinRecipeDefaultInput,
  type KinRecipeDefaultResult,
  type KinRecipeLabelInput,
  type KinRecipesInput,
  type KinRecipesResult,
  type KinRecipeUndoInput,
  type KinRecipeUndoResult,
  KinRecordId,
  KinRecordKey,
  type KinSearchInput,
  kinSlimDocRow,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinDocFiling } from "../files/docFiling.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { makeDocument } from "../gendocs/make.ts";
import { defaultRecipes, setDefaultRecipe as setDefault } from "../gendocs/recipeDefaults.ts";
import { recipeLabelled, setLabel, undoRecipe as undoLabelled } from "../gendocs/recipeLabels.ts";
import { KinWorkspace } from "../gendocs/workspace.ts";
import { changedSections, outlineOf, patchOf } from "./docBody.ts";
import { docEmbeds } from "./docFiles.ts";
import * as Docs from "./docs.ts";
import { KinRecords } from "./KinRecords.ts";
import { CodingAgentCall } from "./keyCall.ts";
import * as Looks from "./looks.ts";
import { fieldText, parseFields } from "./lists.ts";
import {
  findOfferings,
  OFFERINGS_ORIGIN,
  offeringsWithAnswer,
  startOfferings,
  withOfferings,
} from "./offerings.ts";
import {
  asViewer,
  inList,
  millis,
  ownerOnly,
  ownerWriter,
  placeRefusals,
  viewerOf,
  writerOf,
} from "./ownerWork.ts";
import {
  chatLinksFor,
  inheritedSensitive,
  iso,
  principalId,
  recordSeq,
  type RecordRow,
  selectRecords,
  unavailable,
  workFailure,
} from "./recordRows.ts";
import { KinMemoryChanges } from "../memory/MemoryChanges.ts";
import { ownerLevel, ownerLevelSql } from "../people/KinAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { EVERY_RECORD_KIND, search as runSearch } from "./search.ts";
import { docKindWords, keysOfSearch, searchIndexed } from "./searchIndex.ts";
import {
  clientDocMoneySeen,
  KIN_OWNER_LEVEL,
  MONEY_DOC_KINDS,
  pictureOrigin,
  stableBinding,
  seenBy,
  keyedViewer,
  teamSeq,
  linkedFromOf,
  ownMoneyDraft,
  teamVisible,
  viewVisible,
  viewerOfPeople,
  type KinViewer,
} from "./teamView.ts";

/**
 * What people's clients read and do in Docs: read, compare, restore and search. The owner and
 * co-owners read every doc; anyone else with the Docs place, or leading a project, reads only the
 * docs `personSees` gives them. A project's lead restores the versions they may read.
 */

const noDocs = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can open Files for you.",
});
/** The caller, and who they are if not owner-level. */
const readerOf = Effect.fn("KinDocs.reader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const { viewer } = yield* placeRefusals(people, orgId);
  const { personId } = viewer.person;
  if (!viewer.teammate) return { personId, team: undefined };
  return { personId, team: personId };
});
const decodeDocCard = Schema.decodeUnknownOption(Schema.fromJsonString(KinDocCardState));
/**
 * A long draft's card lets a person in its chat read the version it holds (Copy text, Open): as
 * a teammate, so only while they still see the doc.
 */
const cardReader = Effect.fn("KinDocs.cardReader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: {
    readonly orgId: KinOrgId;
    readonly key: string;
    readonly version?: number | undefined;
    readonly card: string;
  },
) {
  const { viewer } = yield* placeRefusals(people, input.orgId);
  const { personId } = viewer.person;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ state: string }>`SELECT w.state_json AS state FROM kin_widgets w
    JOIN kin_chat_members m ON m.org_id = w.org_id AND m.chat_id = w.chat_id
      AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
    WHERE w.org_id = ${input.orgId} AND w.widget_id = ${input.card} AND w.type = ${KIN_DOC_CARD}`;
  const card = row === undefined ? undefined : Option.getOrUndefined(decodeDocCard(row.state));
  if (card?.key !== input.key || card.draft?.whole?.version !== input.version) return yield* noDocs;
  return { personId, team: personId };
});
const reader = (people: ReadonlyArray<PersonIdentity>, orgId: KinOrgId) =>
  readerOf(people, orgId).pipe(Effect.map(({ team }) => team));

/**
 * A row as people's Docs reads it: What we sell and an agent's character marked by their origin,
 * and a client the viewer doesn't see (`hidden`) not named.
 */
const docRowOf = (
  row: Parameters<typeof Docs.toDocRow>[0],
  latest: Parameters<typeof Docs.toDocRow>[1],
  now: number,
  options?: {
    readonly hidden?: ReadonlySet<string>;
    readonly filing?: Docs.ProjectFiling | undefined;
    readonly marks?: Marks | undefined;
    readonly sourceViewer?: Docs.SourceViewer | undefined;
  },
) => {
  const { hidden, filing, marks, sourceViewer } = options ?? {};
  const { party, ...whole } = withOfferings(Docs.toDocRow(row, latest, now, sourceViewer), row);
  const unseen = row.partyId !== null && hidden?.has(row.partyId) === true;
  const deleted = marks?.deleted.get(row.recordId);
  const doc = {
    ...whole,
    ...(party === undefined || unseen ? {} : { party }),
    ...(deleted === undefined ? {} : { deleted }),
    ...(marks?.deletable.has(row.recordId) === true ? { deletable: true as const } : {}),
    ...(Docs.projectFilingAllowed(row, filing) ? { fileable: true as const } : {}),
  };
  return row.originKey.startsWith(Docs.CHARACTER_ORIGIN)
    ? { ...doc, character: true as const }
    : doc;
};

const filingOf = (orgId: KinOrgId, viewer: KinViewer) =>
  viewer._tag === "people" && viewer.people.length === 1 && viewer.people[0] !== undefined
    ? Docs.projectFilingOf(orgId, viewer.people[0])
    : Effect.undefined;

type Marks = Effect.Success<ReturnType<typeof marksOf>>;
/** Who deleted each deleted doc and when, and which of them `viewer` may delete or bring back. */
const marksOf = Effect.fn("KinDocs.marks")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  rows: ReadonlyArray<Parameters<typeof Docs.toDocRow>[0]>,
) {
  return {
    deleted: yield* Docs.deletedOf(
      orgId,
      rows.filter((row) => row.state === "dropped").map((row) => row.recordId),
    ),
    deletable: yield* Docs.deletableDocs(orgId, viewer, rows),
  };
});

/** The clients of these docs some person in `viewer` doesn't see. */
const unseenClients = Effect.fn("KinDocs.unseenClients")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  rows: ReadonlyArray<{ readonly partyId: string | null }>,
) {
  const ids = rows.flatMap((row) => (row.partyId === null ? [] : [row.partyId]));
  const hidden = new Set<string>();
  if (viewer._tag === "ownerLevel" || ids.length === 0) return hidden;
  for (const person of viewer.people) {
    const seen = yield* teamVisible(orgId, person, ids);
    for (const id of ids) if (!seen.has(id)) hidden.add(id);
  }
  return hidden;
});

const badCursor = new KinChatError({
  reason: "invalid_state",
  message: "That page cursor is stale.",
});
const offsetOf = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed(0);
  const found = /^o:(\d{1,9})$/.exec(cursor);
  return found === null ? Effect.fail(badCursor) : Effect.succeed(Number.parseInt(found[1]!, 10));
};

/** A label its kind gave and no person did, and the teammate who still reads it as their draft. */
const kindLabelOf = Effect.fn("KinDocs.kindLabel")(function* (
  orgId: KinOrgId,
  row: RecordRow,
  readerId: KinPersonId,
) {
  if (row.sensitive !== 1 || row.markedBy !== null) return {};
  const sql = yield* SqlClient.SqlClient;
  const [reader] = yield* sql<{ personId: string; name: string }>`SELECT p.person_id AS "personId",
      p.display_name AS name FROM kin_records r
    JOIN kin_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(r.fields_json, '$.draftFor')
    WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId}
      AND ${ownMoneyDraft(sql, sql`p.person_id`)}`;
  return {
    kindLabel:
      reader === undefined
        ? {}
        : {
            reader: {
              name: reader.name,
              ...(reader.personId === readerId ? { you: true as const } : {}),
            },
          },
  };
});

/** Each listed doc that is a teammate's draft ("Me and owners"), with whose: for owner-level lists. */
const draftsOf = Effect.fn("KinDocs.drafts")(function* (
  orgId: KinOrgId,
  rows: ReadonlyArray<{ readonly recordId: string }>,
) {
  if (rows.length === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ recordId: string; name: string }>`SELECT r.record_id AS "recordId",
      p.display_name AS name FROM kin_records r
    JOIN kin_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(r.fields_json, '$.draftFor')
    WHERE r.org_id = ${orgId} AND r.register_id = 'docs'
      AND r.record_id IN ${sql.in(rows.map((row) => row.recordId))}
      AND r.sensitive = 1 AND r.marked_by_person_id = p.person_id
      AND json_extract(r.fields_json, '$.home') IS NOT 'company'
      AND NOT ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY r.record_id`;
  return new Map(found.map((one) => [one.recordId, one.name]));
});

/** The teammate a doc was drafted for, shown to owner-level readers. */
const draftOfFor = Effect.fn("KinDocs.draftOf")(function* (orgId: KinOrgId, row: RecordRow) {
  const sql = yield* SqlClient.SqlClient;
  const [teammate] = yield* sql<{ name: string }>`SELECT p.display_name AS name FROM kin_records r
    JOIN kin_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(r.fields_json, '$.draftFor')
    WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId} AND r.register_id = 'docs'
      AND NOT ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}
    ORDER BY p.person_id LIMIT 1`;
  return teammate === undefined ? {} : { draftOf: { name: teammate.name } };
});

const readersWriterOf = (row: RecordRow) => {
  const fields = parseFields(row.fieldsJson);
  const draftFor = fieldText(fields, "draftFor");
  return fields.home === "company" || (row.sensitive === 1 && row.markedBy !== draftFor)
    ? null
    : draftFor;
};

const readersOf = (
  row: RecordRow,
  readerId: KinPersonId,
  ownerLevel: boolean,
): Pick<KinDocDetail, "readers" | "readersCan"> => {
  const draftFor = readersWriterOf(row);
  if (draftFor === null || (!ownerLevel && draftFor !== readerId)) return {};

  return {
    readers: row.sensitive === 1 ? "draft" : row.teamShared === 1 ? "team" : "owners",
    readersCan: ownerLevel ? ["owners", "team"] : ["draft", "owners", "team"],
  };
};

/** Whether a doc's inherited sensitivity comes from its client, project, deal, or a gone home. */
const ownerLevelRecordInherited = Effect.fn("KinDocs.ownerLevelRecordInherited")(function* (
  orgId: KinOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ inherited: number }>`SELECT (${inheritedSensitive(sql)} OR
      (r.party_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
        WHERE gx.org_id = r.org_id AND gx.record_id = r.party_id)) OR
      (r.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM kin_records gx
        WHERE gx.org_id = r.org_id AND gx.record_id = r.project_id))) AS inherited
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}`;
  return found?.inherited !== 0;
});

const detailOf = Effect.fn("KinDocs.detail")(function* (
  orgId: KinOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
  viewer: KinViewer,
  readerId: KinPersonId,
  options: { readonly version?: number | undefined; readonly withLooks?: boolean } = {},
) {
  const { version, withLooks } = options;
  const records = yield* KinRecords;
  const row = yield* Docs.docRow(orgId, ref, viewer);
  const latest = yield* Docs.versionOf(orgId, row.recordId);
  const found =
    version === undefined ? latest : yield* Docs.versionOf(orgId, row.recordId, version);
  const seen = yield* Docs.versionsSeen(orgId, viewer, row);
  const shown = found !== undefined && seen(found.version) ? found : undefined;
  if (latest === undefined) return yield* unavailable;
  if (shown === undefined)
    return yield* new KinChatError({
      reason: "not_found",
      message: `${row.key} has no version ${version}; it is at ${latest.version}.`,
    });
  const now = yield* Clock.currentTimeMillis;
  const detail = yield* chatLinksFor(orgId, readerId, yield* records.detail(row, 0));
  const ids = detail.links.flatMap((link) =>
    link.kind === "record" && link.record !== undefined ? [link.record.recordId] : [],
  );
  let linked: ReadonlySet<string> | undefined;
  if (viewer._tag === "people")
    for (const person of viewer.people) {
      const seen = yield* teamVisible(orgId, person, ids);
      linked = new Set([...(linked ?? seen)].filter((id) => seen.has(id)));
    }
  const mark =
    withLooks === true ? yield* Looks.lookedAt(orgId, readerId, row.recordId) : undefined;
  const sinceLooked =
    mark == null
      ? undefined
      : yield* Docs.versionsSinceLooked(orgId, readerId, row, viewer, mark, shown.version);
  const sourceViewer: Docs.SourceViewer = {
    detailed: viewer._tag === "ownerLevel",
    reader: readerId,
  };
  const fileOwnersOnly =
    viewer._tag === "ownerLevel" &&
    row.inheritedSensitive === 1 &&
    (yield* (yield* KinDocFiling).ownOwnersLabel(orgId, row.recordId)) &&
    !(yield* ownerLevelRecordInherited(orgId, row.recordId));
  const baseRow = docRowOf(row, latest, now, {
    hidden: yield* unseenClients(orgId, viewer, [row]),
    filing: yield* filingOf(orgId, viewer),
    marks: yield* marksOf(orgId, viewer, [row]),
    sourceViewer,
  });
  const { sensitiveInherited: _dropInherited, ...clearInherited } = baseRow;
  return {
    ...(fileOwnersOnly ? { ...clearInherited, sensitive: true } : baseRow),
    version: Docs.toVersionFor(shown, sourceViewer),
    ...(mark === undefined ? {} : { lookedAt: mark === null ? null : iso(mark) }),
    ...(sinceLooked === undefined ? {} : { sinceLooked }),
    body: shown.body,
    outline: [...outlineOf(shown.body)],
    links:
      linked === undefined
        ? detail.links
        : detail.links.filter(
            (link) =>
              link.kind !== "record" ||
              (link.record !== undefined && linked.has(link.record.recordId)),
          ),
    ...(yield* linkedFromOf(orgId, row.recordId, viewer)),
    seq: yield* recordSeq(orgId, row.recordId),
    embeds: yield* docEmbeds(orgId, row.recordId, shown.body),
    ...((yield* Docs.handRefusal(orgId, readerId, viewer._tag === "ownerLevel", row, latest)) ===
    undefined
      ? { editable: true as const }
      : {}),
    ...(yield* kindLabelOf(orgId, row, readerId)),
    ...(fileOwnersOnly ? {} : readersOf(row, readerId, viewer._tag === "ownerLevel")),
    ...(viewer._tag === "ownerLevel" ? yield* draftOfFor(orgId, row) : {}),
  } satisfies KinDocDetail;
});

/** Which docs `input` lists for `viewer`. */
const listWhere = Effect.fn("KinDocs.listWhere")(function* (
  viewer: KinViewer,
  input: Omit<KinDocsListInput, "cursor" | "limit" | "acceptSlimLatest">,
) {
  const sql = yield* SqlClient.SqlClient;
  const partyId =
    input.party === undefined
      ? undefined
      : (yield* inList(input.orgId, input.party, "clients")).recordId;
  const projectId =
    input.project === undefined
      ? undefined
      : (yield* inList(input.orgId, input.project, "projects")).recordId;
  const text = input.text?.trim().toLowerCase() ?? "";
  const keys = keysOfSearch(text);
  return sql.and([
    sql`r.org_id = ${stableBinding(sql, input.orgId)}`,
    sql`r.register_id = 'docs'`,
    seenBy(sql, viewer),
    input.archived === true ? sql`r.state = 'dropped'` : sql`r.state != 'dropped'`,
    ...(partyId === undefined ? [] : [sql`r.party_id = ${partyId}`]),
    // A client's money docs reach a teammate only with the Money switch, or as her own draft.
    ...(partyId === undefined || viewer._tag === "ownerLevel"
      ? []
      : viewer.people.map((person) => clientDocMoneySeen(sql, person))),
    ...(projectId === undefined ? [] : [sql`r.project_id = ${projectId}`]),
    ...(input.owner === undefined
      ? []
      : [sql`r.owner_kind = ${input.owner._tag} AND r.owner_id = ${principalId(input.owner)}`]),
    ...(input.kind === undefined
      ? []
      : input.kind === "other"
        ? [sql`(r.category IS NULL OR r.category = 'other')`]
        : [sql`r.category = ${input.kind}`]),
    ...(input.home === undefined
      ? []
      : [
          sql`r.party_id IS NULL AND r.project_id IS NULL`,
          input.home === "company"
            ? sql`json_extract(r.fields_json, '$.home') = 'company'`
            : sql`json_extract(r.fields_json, '$.home') IS NOT 'company'`,
        ]),
    ...(input.files === undefined
      ? []
      : [
          // Saved mail belongs on the Docs shelf, not under Made files. Pictures keep their existing shelf entry.
          sql`(${input.files ? sql`` : sql`NOT `}EXISTS (SELECT 1 FROM kin_doc_versions f
              WHERE f.org_id = r.org_id AND f.record_id = r.record_id AND f.body_kind = 'file'
                AND (CASE WHEN json_valid(f.file_json) THEN json_extract(f.file_json, '$.source.kind') END)
                  IS NOT 'mail')
            OR ${pictureOrigin(sql)})`,
        ]),
    ...(text === ""
      ? []
      : [
          sql`(instr(lower(r.title), ${text}) > 0 OR instr(${docKindWords(sql)}, ${text}) > 0
            OR EXISTS (SELECT 1 FROM kin_doc_versions v
              WHERE v.org_id = r.org_id AND v.record_id = r.record_id
                AND v.version = (SELECT MAX(w.version) FROM kin_doc_versions w
                  WHERE w.org_id = r.org_id AND w.record_id = r.record_id)
                AND instr(lower(v.body), ${text}) > 0)
            ${keys.length === 0 ? sql`` : sql`OR r.key IN ${sql.in(keys)}`})`,
        ]),
    ...(input.changedSince === undefined
      ? []
      : [sql`r.updated_at >= ${yield* millis(input.changedSince, "changedSince")}`]),
    ...(input.whatWeSell === true ? [sql`r.origin_key = ${OFFERINGS_ORIGIN}`] : []),
  ]);
});

export const list = Effect.fn("KinDocs.list")(
  function* (
    people: ReadonlyArray<PersonIdentity>,
    input: KinDocsListInput,
    /** A coding agent's key reads it: nothing a key never carries (`keyedViewer`). */
    options: { readonly keyed?: boolean } = {},
  ) {
    const team = yield* reader(people, input.orgId);
    const personId = team ?? (yield* viewerOf(people, input.orgId)).person.personId;
    const sourceViewer: Docs.SourceViewer = { detailed: team === undefined, reader: personId };
    const sql = yield* SqlClient.SqlClient;
    const records = yield* KinRecords;
    const offset = yield* offsetOf(input.cursor);
    const base = team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]);
    const viewer = options.keyed === true ? keyedViewer(base) : base;
    const where = yield* listWhere(viewer, input);
    const limit = input.limit ?? 50;
    const [count] = yield* sql<{
      total: number;
    }>`SELECT COUNT(*) AS total FROM kin_records r WHERE ${where}`;
    const rows = yield* sql<
      Parameters<typeof Docs.toDocRow>[0]
    >`${selectRecords(sql)} WHERE ${where}
    ORDER BY r.updated_at DESC, r.key LIMIT ${stableBinding(sql, limit)} OFFSET ${offset}`;
    const latest = yield* Docs.latestOf(
      input.orgId,
      rows.map((row) => row.recordId),
    );
    const now = yield* Clock.currentTimeMillis;
    const next = offset + rows.length;
    const hidden = yield* unseenClients(input.orgId, viewer, rows);
    // Only Deleted's rows say who deleted them and offer Restore; the doc's page offers Delete.
    const marks = input.archived === true ? yield* marksOf(input.orgId, viewer, rows) : undefined;
    const filing =
      input.archived === true || rows.length === 0
        ? undefined
        : yield* filingOf(input.orgId, viewer);
    const drafts =
      viewer._tag === "ownerLevel" ? yield* draftsOf(input.orgId, rows) : new Map<string, string>();
    return {
      docs: rows.flatMap((row) => {
        const version = latest.get(row.recordId);
        if (version === undefined) return [];
        const doc = docRowOf(row, version, now, { hidden, filing, marks, sourceViewer });
        const draftOf = drafts.get(row.recordId);
        const shown = input.acceptSlimLatest === true ? kinSlimDocRow(doc) : doc;
        return [draftOf === undefined ? shown : { ...shown, draftOf: { name: draftOf } }];
      }),
      total: count?.total ?? 0,
      nextCursor: next < (count?.total ?? 0) ? `o:${next}` : null,
      seq: team === undefined ? yield* records.seq(input.orgId) : yield* teamSeq(input.orgId, team),
      asOf: iso(now),
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

export const get = Effect.fn("KinDocs.get")(
  function* (
    people: ReadonlyArray<PersonIdentity>,
    input: KinDocGetInput,
    options: { readonly keyed?: boolean } = {},
  ) {
    const { personId, team } = yield* readerOf(people, input.orgId).pipe(
      Effect.catchIf(
        (error) => error === noDocs && "key" in input && input.card !== undefined,
        () =>
          "key" in input && input.card !== undefined
            ? cardReader(people, { ...input, card: input.card })
            : noDocs,
      ),
    );
    const base = team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]);
    return yield* detailOf(
      input.orgId,
      "key" in input ? { key: input.key } : { recordId: input.recordId },
      options.keyed === true ? keyedViewer(base) : base,
      personId,
      {
        version: input.version,
        withLooks:
          input.version === undefined &&
          !("key" in input && input.card !== undefined) &&
          options.keyed !== true &&
          (yield* CodingAgentCall) === undefined,
      },
    );
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

export const history = Effect.fn("KinDocs.history")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinDocHistoryInput) {
    const { personId, team } = yield* readerOf(people, input.orgId);
    const sourceViewer: Docs.SourceViewer = { detailed: team === undefined, reader: personId };
    const before = input.cursor === undefined ? undefined : /^v:(\d{1,9})$/.exec(input.cursor)?.[1];
    if (input.cursor !== undefined && before === undefined) return yield* badCursor;
    const row = yield* Docs.docRow(
      input.orgId,
      { key: input.key },
      team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]),
    );
    const limit = input.limit ?? 50;
    const rows = yield* Docs.history(input.orgId, row.recordId, {
      ...(before === undefined ? {} : { before: Number.parseInt(before, 10) }),
      limit,
    });
    const seen = yield* Docs.versionsSeen(
      input.orgId,
      team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]),
      row,
    );
    const last = rows.at(-1);
    return {
      versions: rows
        .filter((one) => seen(one.version))
        .map((one) => Docs.toVersionFor(one, sourceViewer)),
      nextCursor:
        rows.length === limit && last !== undefined && last.version > 1
          ? `v:${last.version}`
          : null,
      seq: yield* recordSeq(input.orgId, row.recordId),
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

export const diff = Effect.fn("KinDocs.diff")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinDocDiffInput) {
    const { personId, team } = yield* readerOf(people, input.orgId);
    const sourceViewer: Docs.SourceViewer = { detailed: team === undefined, reader: personId };
    const viewer = team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]);
    const row = yield* Docs.docRow(input.orgId, { key: input.key }, viewer);
    const seen = yield* Docs.versionsSeen(input.orgId, viewer, row);
    const seenOf = (version: Effect.Success<ReturnType<typeof Docs.versionOf>>) =>
      version !== undefined && seen(version.version) ? version : undefined;
    const to = seenOf(yield* Docs.versionOf(input.orgId, row.recordId, input.to));
    if (to === undefined)
      return yield* new KinChatError({
        reason: "not_found",
        message: `${row.key} has no version ${input.to}.`,
      });
    const fromVersion = input.from ?? Math.max(1, to.version - 1);
    const from = seenOf(yield* Docs.versionOf(input.orgId, row.recordId, fromVersion));
    if (from === undefined)
      return yield* new KinChatError({
        reason: "not_found",
        message: `${row.key} has no version ${fromVersion}.`,
      });
    const patch = patchOf(`${row.key}.md`, from.body, to.body);
    const sections = changedSections(from.body, to.body);
    return {
      key: row.key,
      from: Docs.toVersionFor(from, sourceViewer),
      to: Docs.toVersionFor(to, sourceViewer),
      patch: patch.patch,
      additions: patch.additions,
      deletions: patch.deletions,
      changedSections: sections.changed,
      removedSections: sections.removed,
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The version comes back as a new latest one, so it can be undone too. */
export const restore = Effect.fn("KinDocs.restore")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinDocRestoreInput,
  requestId?: string,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const view = viewer.teammate ? viewerOfPeople([person.personId]) : KIN_OWNER_LEVEL;
  return yield* asViewer(
    viewer,
    Effect.gen(function* () {
      if (viewer.teammate) {
        const row = yield* Docs.docRow(input.orgId, { key: input.key }, view);
        if (MONEY_DOC_KINDS.includes(Docs.kindOf(row))) return yield* ownerOnly;
        const latest = yield* Docs.versionOf(input.orgId, row.recordId);
        if (latest === undefined) return yield* unavailable;
        const refused = yield* Docs.handRefusal(input.orgId, person.personId, false, row, latest);
        if (refused !== undefined) return yield* refused;
        const seen = yield* Docs.versionsSeen(input.orgId, view, row);
        if (!seen(input.version)) return yield* Docs.docNotFound(input.key);
      }
      yield* Docs.restore(
        input.orgId,
        writerOf(viewer),
        {},
        { key: input.key },
        {
          version: input.version,
          latest: input.latest,
          originKey:
            requestId ??
            `owner-restore:${person.personId}:${input.key}:${input.version}:${input.latest}`,
        },
      );
      return yield* detailOf(input.orgId, { key: input.key }, view, person.personId);
    }),
  );
});

/** D3: a person changes one section by hand; `Docs.editSectionByHand` decides who may. */
export const editSection = Effect.fn("KinDocs.editSection")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinDocEditSectionInput) {
    // A company the caller isn't in has no doc of that name for them.
    if (!people.some((one) => one.orgId === input.orgId)) return yield* Docs.docNotFound(input.key);
    const { personId } = yield* readerOf(people, input.orgId);
    const asked = stableStringify({
      key: input.key,
      section: input.section,
      hash: input.hash,
      text: input.text,
      clientRequestId: input.clientRequestId,
    });
    const written = yield* Docs.editSectionByHand(
      input.orgId,
      personId,
      { key: input.key },
      {
        section: input.section,
        hash: input.hash,
        text: input.text,
        // A coding agent's request keeps its key's id, so the version reads as its.
        originKey: `person-edit:${personId}:${
          input.clientRequestId.startsWith(KEY_SENT)
            ? input.clientRequestId.split(":").slice(0, 2).join(":") + ":"
            : ""
        }${shortHash(asked, 32)}`,
      },
    );
    // The version this request wrote, a replay's included, in the view they read now.
    const { team } = yield* readerOf(people, input.orgId);
    return yield* detailOf(
      input.orgId,
      { key: input.key },
      team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]),
      personId,
      { version: written.version.version },
    );
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The caller when owner-level or holding the Files handover, else refused. */
const filesHolder = Effect.fn("KinDocs.filesHolder")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (!viewer.teammate) return viewer;
  if (!(yield* holds(orgId, viewer.person.personId, "files").pipe(workFailure)))
    return yield* ownerOnly;
  return viewer;
});

/** Re-checked inside a write's transaction: still owner-level or holding the Files handover. */
const filesAtSave = Effect.fn("KinDocs.filesAtSave")(function* (
  person: PersonIdentity,
  owner: PersonIdentity,
) {
  if (person.orgId !== owner.orgId) return yield* ownerOnly;
  if (
    !(yield* ownerLevel(person.orgId, person.personId).pipe(workFailure)) &&
    !(yield* holds(person.orgId, person.personId, "files").pipe(workFailure))
  )
    return yield* ownerOnly;
});

/** Owner level or a Files holder starts What we sell from its empty state. */
export const startWhatWeSell = Effect.fn("KinDocs.startWhatWeSell")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinDocStartWhatWeSellInput) {
    const viewer = yield* filesHolder(people, input.orgId);
    const { person } = viewer;
    const { owner } = yield* KinIdentity;
    const view = viewer.teammate ? viewerOfPeople([person.personId]) : KIN_OWNER_LEVEL;
    const sql = yield* SqlClient.SqlClient;
    const { row } = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* filesAtSave(person, owner);
          if (viewer.teammate) {
            const held = yield* findOfferings(input.orgId);
            if (
              held !== undefined &&
              !(yield* viewVisible(input.orgId, [person.personId], held.recordId))
            )
              return yield* Docs.docNotFound(held.key);
          }
          return yield* startOfferings(
            input.orgId,
            ownerWriter(person),
            person.personId,
            input.sells === undefined
              ? {}
              : {
                  body: offeringsWithAnswer(input.sells),
                  summary: "Started from the set-up question",
                },
          );
        }),
      )
      .pipe(workFailure);
    return yield* detailOf(input.orgId, { recordId: row.recordId }, view, person.personId);
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** At most this many remembered items lead a search; entries fill the rest. */
const MEMORY_HITS = 5;
export const search = Effect.fn("KinDocs.search")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinSearchInput, offset = 0) {
    const now = yield* Clock.currentTimeMillis;
    const limit = offset + (input.limit ?? 20);
    const asked = input.kinds ?? [];
    const recordKinds = asked.filter((kind) => kind !== "memory");
    const everything = input.everything === true;
    const allLists = everything && asked.length === 0;
    const { viewer, refused } = allLists
      ? yield* placeRefusals(people, input.orgId)
      : { viewer: yield* viewerOf(people, input.orgId), refused: undefined };
    const team = viewer.teammate ? viewer.person.personId : undefined;
    // Memory is the owner level's alone: a teammate's search never reads it.
    const memory =
      everything && team === undefined && (asked.length === 0 || asked.includes("memory"))
        ? yield* Effect.serviceOption(KinMemoryChanges).pipe(
            Effect.flatMap((changes) =>
              changes._tag === "None"
                ? Effect.succeed([])
                : changes.value.search(people, {
                    orgId: input.orgId,
                    text: input.text,
                    limit: Math.min(MEMORY_HITS, limit),
                  }),
            ),
            Effect.orElseSucceed(() => null),
          )
        : [];
    const memoryHits = memory ?? [];
    const deals = input.deals === true || recordKinds.length === 0 || recordKinds.includes("work");
    const found =
      asked.length > 0 && recordKinds.length === 0
        ? { hits: [], indexed: yield* searchIndexed(), keyedCount: 0 }
        : yield* runSearch(input.orgId, {
            text: input.text,
            kinds:
              recordKinds.length > 0 ? recordKinds : everything ? EVERY_RECORD_KIND : undefined,
            closed: input.closed,
            limit,
            viewer: team === undefined ? "owner" : "team",
            scope: team === undefined ? KIN_OWNER_LEVEL : viewerOfPeople([team]),
            deals,
            allKeys: allLists,
            bankTransactions: allLists && refused?.money === false,
          });
    const recordHits = found.hits.map((hit) => ({
      recordId: hit.recordId as never,
      key: hit.key,
      kind: hit.kind,
      ...(hit.bankTransaction === true ? { bankTransaction: true as const } : {}),
      title: hit.title as never,
      snippet: hit.snippet,
      ...(hit.section === undefined
        ? {}
        : { section: { id: hit.section.id, title: hit.section.title } }),
      ...(hit.client === undefined ? {} : { client: KinRecordKey.make(hit.client) }),
      sensitive: hit.sensitive,
      closed: hit.closed,
      updatedAt: iso(hit.updatedAt),
    }));
    return {
      hits: [
        ...recordHits.slice(0, found.keyedCount),
        ...memoryHits.map((hit) => ({
          recordId: KinRecordId.make(`memory:${hit.itemId}`),
          key: hit.itemId,
          kind: "memory" as const,
          title: (hit.title.trim() || "Untitled") as never,
          snippet: hit.snippet,
          sensitive: hit.sensitive,
          closed: false,
          updatedAt: iso(hit.recordedAt),
        })),
        ...recordHits.slice(found.keyedCount),
      ].slice(offset, limit),
      indexed: found.indexed,
      asOf: iso(now),
      ...(memory === null ? { memoryUnavailable: true } : {}),
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The company's recipes, as owner-level and Files-holder screens list them. */
export const recipes = Effect.fn("KinDocs.recipes")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinRecipesInput,
) {
  yield* filesHolder(people, input.orgId);
  const stored = yield* (yield* KinWorkspace).recipes(input.orgId);
  const labelled = yield* Effect.forEach(stored, (recipe) => recipeLabelled(input.orgId, recipe));
  const defaults = yield* defaultRecipes(input.orgId, stored);
  return {
    recipes: stored.map((recipe, index) => ({
      name: recipe.name,
      title: recipe.title,
      description: recipe.description,
      inputs: recipe.inputs.map((one) => ({
        name: one.name,
        type: one.type,
        required: one.required,
        from: one.from,
        ...(one.description === undefined ? {} : { description: one.description }),
      })),
      outputs: [...recipe.outputs],
      list: recipe.list,
      numbered: recipe.numbered,
      sensitive: recipe.sensitive,
      ...(defaults.has(recipe.name) ? { default: true as const } : {}),
      ...(labelled[index] === true ? { labelled: true as const, files: [...recipe.files] } : {}),
      changedAt: recipe.changedAt === null ? null : iso(recipe.changedAt),
      changedBy: recipe.changed,
      commit: recipe.commit,
    })),
  } satisfies KinRecipesResult;
}, workFailure);

const PREVIEW_BYTES = 5 * 1024 * 1024;

/**
 * The owner's "Make invoice", "Preview" and "Export month": a recipe's document made in the call,
 * with no agent turn, filed as the owner's (or, for a preview, returned and never filed).
 */
export const render = Effect.fn("KinDocs.render")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinDocRenderInput,
) {
  const viewer = yield* filesHolder(people, input.orgId);
  const { person } = viewer;
  const { owner } = yield* KinIdentity;
  const title =
    input.title ??
    (yield* (yield* KinWorkspace).recipes(input.orgId)).find((one) => one.name === input.recipe)
      ?.title ??
    input.recipe;
  const made = yield* makeDocument({
    orgId: input.orgId,
    recipe: input.recipe,
    entry: input.entry,
    given: input.inputs ?? {},
    doc: input.doc,
    title,
    requester: { _tag: "owner", personId: person.personId, writer: ownerWriter(person) },
    jobKey: `owner:${person.personId}:${input.clientRequestId}`,
    admit: filesAtSave(person, owner),
    preview: input.preview === true,
    viewer: viewer.teammate ? viewerOfPeople([person.personId]) : KIN_OWNER_LEVEL,
  });
  const previewBytes = made.files.reduce((sum, file) => sum + file.bytes.length, 0);
  if (input.preview === true && previewBytes > PREVIEW_BYTES)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: "The preview is over 5 MB; make the document instead.",
    });
  return {
    documents: made.documents.map((doc) => ({
      recordId: KinRecordId.make(doc.recordId),
      key: KinRecordKey.make(doc.key),
      title: doc.title,
      version: doc.version,
    })),
    number: made.number,
    draft: made.draft,
    sensitive: made.sensitive,
    preview:
      input.preview === true
        ? made.files.map((file) => ({
            name: file.name,
            mimeType: file.mimeType,
            base64: Buffer.from(file.bytes).toString("base64"),
          }))
        : null,
  } satisfies KinDocRenderResult;
}, workFailure);

/** Undoes a recipe's last change; undoing again redoes it. */
export const undoRecipe = Effect.fn("KinDocs.undoRecipe")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinRecipeUndoInput,
) {
  const { person } = yield* filesHolder(people, input.orgId);
  const undone = yield* undoLabelled(
    input.orgId,
    input.recipe,
    { _tag: "owner", personId: person.personId },
    filesAtSave(person, (yield* KinIdentity).owner),
  );
  if (undone._tag === "refused")
    return yield* new KinChatError({
      reason: "invalid_state",
      message: `Nothing changed: ${undone.reason}.`,
    });
  return {
    recipe: input.recipe,
    commit: undone.commit,
    removed: undone.removed,
  } satisfies KinRecipeUndoResult;
}, workFailure);

const notDraftWriter = new KinChatError({
  reason: "not_allowed",
  message: "Only the person writing this doc, or an owner, can change who reads it.",
});
const onlyWriterMakesDraft = new KinChatError({
  reason: "not_allowed",
  message: "Only the person writing this doc can make it a draft again.",
});

export const setReaders = Effect.fn("KinDocs.setReaders")(
  function* (people: ReadonlyArray<PersonIdentity>, input: KinDocReadersInput) {
    const { orgId, key, to, rev } = input;
    if (!people.some((one) => one.orgId === orgId)) return yield* Docs.docNotFound(key);
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const { viewer } = yield* placeRefusals(people, orgId);
        const { person, teammate } = viewer;
        const view = teammate ? viewerOfPeople([person.personId]) : KIN_OWNER_LEVEL;
        const ref = { key };
        const row = yield* Docs.docRow(orgId, ref, view).pipe(
          Effect.catchTags({
            KinChatError: (error) => (error.reason === "not_found" ? Docs.docNotFound(key) : error),
          }),
        );
        const draftFor = readersWriterOf(row);
        if (draftFor === null || (teammate && draftFor !== person.personId))
          return yield* notDraftWriter;
        if (to === "draft" && !teammate) return yield* onlyWriterMakesDraft;

        const team = to === "team";
        const sensitive = to === "draft";
        const sameLabel = sensitive
          ? row.sensitive === 1 && row.markedBy === draftFor
          : row.sensitive === 0;
        if (!sameLabel || team !== (row.teamShared === 1)) {
          // Only this transaction may bypass the generic teammate label/share restriction.
          const writer = ownerWriter(person);
          const moved = yield* Docs.move(orgId, writer, ref, { sensitive }, rev);
          const records = yield* KinRecords;
          // A move that changed the label already checked the caller's revision.
          yield* records.update(
            orgId,
            writer,
            key,
            { team },
            moved.row.rev === row.rev ? rev : undefined,
          );
        }
        return yield* detailOf(orgId, ref, view, person.personId);
      }),
    );
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** Raising or lowering a doc's label: owner level, or a Files holder on a doc they can see. */
export const label = Effect.fn("KinDocs.label")(
  function* (people: ReadonlyArray<PersonIdentity>, { orgId, key, sensitive }: KinDocLabelInput) {
    const viewer = yield* filesHolder(people, orgId);
    const { person } = viewer;
    const { owner } = yield* KinIdentity;
    const view = viewer.teammate ? viewerOfPeople([person.personId]) : KIN_OWNER_LEVEL;
    const sql = yield* SqlClient.SqlClient;
    const updated = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* filesAtSave(person, owner);
          if (viewer.teammate) yield* Docs.docRow(orgId, { key }, view);
          return yield* Docs.move(orgId, ownerWriter(person), { key }, { sensitive });
        }),
      )
      .pipe(workFailure);
    if (!sensitive && !viewer.teammate)
      yield* (yield* KinDocFiling).clearOwnersLabel(orgId, person.personId, updated.row.recordId);
    return yield* detailOf(orgId, { key }, view, person.personId);
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** Raises or lowers a recipe's label, as seen; only a person may lower one. */
export const labelRecipe = Effect.fn("KinDocs.labelRecipe")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinRecipeLabelInput,
) {
  const { person } = yield* filesHolder(people, input.orgId);
  return (yield* setLabel(
    input.orgId,
    input.recipe,
    person.personId,
    input.commit,
    input.sensitive,
    filesAtSave(person, (yield* KinIdentity).owner),
  )) satisfies KinRecipeClearLabelResult;
}, workFailure);

/** Makes a recipe the one its list's documents are made with. */
export const setDefaultRecipe = Effect.fn("KinDocs.setDefaultRecipe")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinRecipeDefaultInput,
) {
  const { person } = yield* filesHolder(people, input.orgId);
  return (yield* setDefault(
    input.orgId,
    input.recipe,
    person.personId,
    filesAtSave(person, (yield* KinIdentity).owner),
  )) satisfies KinRecipeDefaultResult;
}, workFailure);
