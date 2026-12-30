import { KEY_SENT } from "../chat/keySent.ts";
import { shortHash } from "../shortHash.ts";
import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type {
  AvalonDocDetail,
  AvalonDocDiffInput,
  AvalonDocEditSectionInput,
  AvalonDocGetInput,
  AvalonDocHistoryInput,
  AvalonDocLabelInput,
  AvalonDocReadersInput,
  AvalonDocSight,
  AvalonDocRestoreInput,
  AvalonDocStartWhatWeSellInput,
  AvalonDocRenderInput,
  AvalonDocRenderResult,
  AvalonRecipeClearLabelResult,
  AvalonRecipeLabelInput,
  AvalonRecipesInput,
  AvalonRecipesResult,
  AvalonRecipeUndoInput,
  AvalonRecipeUndoResult,
  AvalonSearchInput,
  AvalonSearchKind,
} from "@t3tools/contracts/avalonDocs";
import {
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonWorkLookedInput,
} from "@t3tools/contracts/avalonWork";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonDocFiling } from "../files/docFiling.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { makeDocument } from "../gendocs/make.ts";
import { recipeLabelled, setLabel, undoRecipe as undoLabelled } from "../gendocs/recipeLabels.ts";
import { AvalonWorkspace } from "../gendocs/workspace.ts";
import { changedSections, outlineOf, patchOf } from "./docBody.ts";
import { docEmbeds } from "./docFiles.ts";
import * as Docs from "./docs.ts";
import {
  docFromOwnersChat,
  docHomeGone,
  docInheritedSensitive,
  docMoneyDocsOf,
  docOwnMoneyDraft,
  docsKeptByThemselves,
} from "./access.ts";
import { recordsOpen } from "./homes.ts";
import { docLook, docLookedAt } from "./looks.ts";
import { docSearchIndexed, type DocSearchHit, searchDocs } from "./search.ts";
import { docLinkedFromOf, docLinksOf, docSeq, updateDoc } from "./store.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { fieldText, parseFields } from "../work/lists.ts";
import { startOfferings, withOfferings } from "../work/offerings.ts";
import {
  asViewer,
  millis,
  ownerAtSave,
  ownerOnly,
  ownerWriter,
  placeRefusals,
  theOwner,
  viewerOf,
  writerOf,
} from "../work/ownerWork.ts";
import {
  chatLinksFor,
  iso,
  notFound,
  type RecordRow,
  unavailable,
  workFailure,
} from "../work/recordRows.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import {
  AVALON_OWNER_LEVEL,
  MONEY_DOC_KINDS,
  keyedViewer,
  viewerOfPeople,
  type AvalonViewer,
} from "../work/teamView.ts";

/**
 * What people's clients read and do in Docs: read, compare, restore and search. The owner and
 * co-owners read every doc; anyone else reads only the docs `personSees` gives them. Someone on a
 * project restores the versions they may read of its docs.
 */

/** The caller, and who they are if not owner-level. */
const readerOf = Effect.fn("AvalonDocs.reader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { viewer } = yield* placeRefusals(people, orgId);
  const { personId } = viewer.person;
  if (!viewer.teammate) return { personId, team: undefined };
  return { personId, team: personId };
});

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

const filingOf = (orgId: AvalonOrgId, viewer: AvalonViewer, rows: ReadonlyArray<RecordRow>) =>
  viewer._tag === "people" && viewer.people.length === 1 && viewer.people[0] !== undefined
    ? Docs.projectFilingOf(orgId, viewer.people[0], rows)
    : Effect.undefined;

type Marks = Effect.Success<ReturnType<typeof marksOf>>;
/** Who deleted each deleted doc and when, and which of them `viewer` may delete or bring back. */
const marksOf = Effect.fn("AvalonDocs.marks")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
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
const unseenClients = Effect.fn("AvalonDocs.unseenClients")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  rows: ReadonlyArray<{ readonly partyId: string | null }>,
) {
  const ids = rows.flatMap((row) => (row.partyId === null ? [] : [row.partyId]));
  if (viewer._tag === "ownerLevel" || ids.length === 0) return new Set<string>();
  const open = yield* recordsOpen(orgId, viewer, ids);
  return new Set(ids.filter((id) => !open.has(id)));
});

const badCursor = new AvalonChatError({
  reason: "invalid_state",
  message: "That page cursor is stale.",
});

/** A label its kind gave and no person did, and the teammate who still reads it as their draft. */
const kindLabelOf = Effect.fn("AvalonDocs.kindLabel")(function* (
  orgId: AvalonOrgId,
  row: RecordRow,
  readerId: AvalonPersonId,
) {
  if (row.sensitive !== 1 || row.markedBy !== null) return {};
  const sql = yield* SqlClient.SqlClient;
  const [reader] = yield* sql<{ personId: string; name: string }>`SELECT p.person_id AS "personId",
      p.display_name AS name FROM avalon_docs r
    JOIN avalon_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(r.fields_json, '$.draftFor')
    WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId}
      AND ${docOwnMoneyDraft(sql, sql`p.person_id`)}`;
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

/** The teammate a doc was drafted for, shown to owner-level readers. */
const draftOfFor = Effect.fn("AvalonDocs.draftOf")(function* (orgId: AvalonOrgId, row: RecordRow) {
  const sql = yield* SqlClient.SqlClient;
  const [teammate] = yield* sql<{ name: string }>`SELECT p.display_name AS name FROM avalon_docs r
    JOIN avalon_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
      AND p.person_id = json_extract(r.fields_json, '$.draftFor')
    WHERE r.org_id = ${orgId} AND r.record_id = ${row.recordId}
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

/** Whether an owner decides who reads this doc because it came from an owner's own chat. */
const fromOwnersChat = Effect.fn("AvalonDocs.fromOwnersChat")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_docs r WHERE r.org_id = ${orgId}
    AND r.record_id = ${recordId} AND ${docFromOwnersChat(sql)}`;
  return rows.length > 0;
});

const readersOf = (
  row: RecordRow,
  readerId: AvalonPersonId,
  ownerLevel: boolean,
  ownersChat: boolean,
): Pick<AvalonDocDetail, "readers" | "readersCan"> => {
  if (ownersChat)
    return {
      readers: row.sensitive === 0 && row.teamShared === 1 ? "team" : "owners",
      readersCan: ["owners", "team"],
    };
  const draftFor = readersWriterOf(row);
  if (draftFor === null || (!ownerLevel && draftFor !== readerId)) return {};

  return {
    readers: row.sensitive === 1 ? "draft" : row.teamShared === 1 ? "team" : "owners",
    readersCan: ownerLevel ? ["owners", "team"] : ["draft", "owners", "team"],
  };
};

/** Whether a doc's inherited sensitivity comes from its client, project, deal, or a gone home. */
const ownerLevelRecordInherited = Effect.fn("AvalonDocs.ownerLevelRecordInherited")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ inherited: number }>`SELECT (${docInheritedSensitive(sql)} OR
      ${docHomeGone(sql)}) AS inherited
    FROM avalon_docs r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}`;
  return found?.inherited !== 0;
});

const detailOf = Effect.fn("AvalonDocs.detail")(function* (
  orgId: AvalonOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
  viewer: AvalonViewer,
  readerId: AvalonPersonId,
  options: { readonly version?: number | undefined; readonly withLooks?: boolean } = {},
) {
  const { version, withLooks } = options;
  const row = yield* Docs.docRow(orgId, ref, viewer);
  const latest = yield* Docs.versionOf(orgId, row.recordId);
  if (latest === undefined) return yield* unavailable;
  const found =
    version === undefined ? latest : yield* Docs.versionOf(orgId, row.recordId, version);
  const shown =
    found &&
    (found.version === latest.version ||
      (yield* Docs.versionsSeen(orgId, viewer, row))(found.version))
      ? found
      : undefined;
  if (shown === undefined)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: `${row.key} has no version ${version}; it is at ${latest.version}.`,
    });
  const now = yield* Clock.currentTimeMillis;
  const rawLinks = yield* docLinksOf(orgId, row.recordId, viewer);
  const detail = yield* chatLinksFor(orgId, readerId, { links: rawLinks });
  const mark = withLooks === true ? yield* docLookedAt(orgId, readerId, row.recordId) : undefined;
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
    (yield* (yield* AvalonDocFiling).ownOwnersLabel(orgId, row.recordId)) &&
    !(yield* ownerLevelRecordInherited(orgId, row.recordId));
  const baseRow = docRowOf(row, latest, now, {
    hidden: yield* unseenClients(orgId, viewer, [row]),
    filing: yield* filingOf(orgId, viewer, [row]),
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
    links: detail.links,
    ...(yield* docLinkedFromOf(orgId, row.recordId, viewer)),
    seq: yield* docSeq(orgId, row.recordId),
    embeds: yield* docEmbeds(orgId, row.recordId, shown.body),
    ...((yield* Docs.handRefusal(orgId, readerId, viewer._tag === "ownerLevel", row, latest)) ===
    undefined
      ? { editable: true as const }
      : {}),
    ...(yield* kindLabelOf(orgId, row, readerId)),
    ...((yield* docMoneyDocsOf(orgId, [row.recordId])).size > 0 ? { priced: true as const } : {}),
    ...(fileOwnersOnly
      ? {}
      : readersOf(
          row,
          readerId,
          viewer._tag === "ownerLevel",
          viewer._tag === "ownerLevel" && (yield* fromOwnersChat(orgId, row.recordId)),
        )),
    ...(viewer._tag === "ownerLevel" ? yield* draftOfFor(orgId, row) : {}),
  } satisfies AvalonDocDetail;
});

/** What changed since they looked starts after this. A coding agent's read never moves it. */
export const looked = Effect.fn("AvalonOwnerDocs.looked")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkLookedInput,
) {
  if ((yield* CodingAgentCall) !== undefined) return yield* notFound("with that id");
  const upTo = yield* millis(input.upTo, "upTo");
  const { person, teammate } = yield* viewerOf(people, input.orgId);
  yield* docLook(
    input.orgId,
    person.personId,
    input.recordId,
    upTo,
    teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL,
  );
  return {};
});

export const get = Effect.fn("AvalonDocs.get")(
  function* (
    people: ReadonlyArray<PersonIdentity>,
    input: AvalonDocGetInput,
    options: { readonly keyed?: boolean } = {},
  ) {
    const { personId, team } = yield* readerOf(people, input.orgId);
    const base = team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]);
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

export const history = Effect.fn("AvalonDocs.history")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocHistoryInput) {
    const { personId, team } = yield* readerOf(people, input.orgId);
    const sourceViewer: Docs.SourceViewer = { detailed: team === undefined, reader: personId };
    const before = input.cursor === undefined ? undefined : /^v:(\d{1,9})$/.exec(input.cursor)?.[1];
    if (input.cursor !== undefined && before === undefined) return yield* badCursor;
    const viewer = team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]);
    const row = yield* Docs.docRow(input.orgId, { key: input.key }, viewer);
    const limit = input.limit ?? 50;
    const fetched = yield* Docs.history(input.orgId, row.recordId, viewer, {
      ...(before === undefined ? {} : { before: Number.parseInt(before, 10) }),
      limit: limit + 1,
    });
    const hasMore = fetched.length > limit;
    const rows = hasMore ? fetched.slice(0, limit) : fetched;
    const last = rows.at(-1);
    return {
      versions: rows.map((one) => Docs.toVersionFor(one, sourceViewer)),
      nextCursor: hasMore && last !== undefined ? `v:${last.version}` : null,
      seq: yield* docSeq(input.orgId, row.recordId),
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

export const diff = Effect.fn("AvalonDocs.diff")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocDiffInput) {
    const { personId, team } = yield* readerOf(people, input.orgId);
    const sourceViewer: Docs.SourceViewer = { detailed: team === undefined, reader: personId };
    const viewer = team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]);
    const row = yield* Docs.docRow(input.orgId, { key: input.key }, viewer);
    const latest = yield* Docs.versionOf(input.orgId, row.recordId);
    if (latest === undefined) return yield* unavailable;
    const seen = yield* Docs.versionsSeen(input.orgId, viewer, row);
    const seenOf = (version: Effect.Success<ReturnType<typeof Docs.versionOf>>) =>
      version !== undefined && (version.version === latest.version || seen(version.version))
        ? version
        : undefined;
    const to = seenOf(yield* Docs.versionOf(input.orgId, row.recordId, input.to));
    if (to === undefined)
      return yield* new AvalonChatError({
        reason: "not_found",
        message: `${row.key} has no version ${input.to}.`,
      });
    const fromVersion = input.from ?? Math.max(1, to.version - 1);
    const from = seenOf(yield* Docs.versionOf(input.orgId, row.recordId, fromVersion));
    if (from === undefined)
      return yield* new AvalonChatError({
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
export const restore = Effect.fn("AvalonDocs.restore")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDocRestoreInput,
  requestId?: string,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const view = viewer.teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL;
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
export const editSection = Effect.fn("AvalonDocs.editSection")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocEditSectionInput) {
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
      team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]),
      personId,
      { version: written.version.version },
    );
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The caller when owner-level or holding the Files handover, else refused. */
const filesHolder = Effect.fn("AvalonDocs.filesHolder")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (!viewer.teammate) return viewer;
  if (!(yield* holds(orgId, viewer.person.personId, "files").pipe(workFailure)))
    return yield* ownerOnly;
  return viewer;
});

/** Re-checked inside a write's transaction: still owner-level or holding the Files handover. */
const filesAtSave = Effect.fn("AvalonDocs.filesAtSave")(function* (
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

/** The owner level starts What we sell from its empty state, then talks it through with an agent. */
export const startWhatWeSell = Effect.fn("AvalonDocs.startWhatWeSell")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocStartWhatWeSellInput) {
    const person = yield* theOwner(people, input.orgId);
    const write = startOfferings(input.orgId, ownerWriter(person), person.personId);
    const { row } = yield* asViewer(person, write);
    return yield* detailOf(
      input.orgId,
      { recordId: row.recordId },
      AVALON_OWNER_LEVEL,
      person.personId,
    );
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** At most this many remembered items lead a search; docs fill the rest. */
const MEMORY_HITS = 5;

/** Docs, and what is remembered when asked for `everything`. Spaces have a search of their own. */
export const search = Effect.fn("AvalonDocs.search")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonSearchInput, offset = 0) {
    const now = yield* Clock.currentTimeMillis;
    const limit = offset + (input.limit ?? 20);
    const asks = (kind: AvalonSearchKind) =>
      input.kinds === undefined || input.kinds.length === 0 || input.kinds.includes(kind);
    const viewer = yield* viewerOf(people, input.orgId);
    const team = viewer.teammate ? viewer.person.personId : undefined;
    // Memory is the owner level's alone: a teammate's search never reads it.
    const memory =
      input.everything === true && team === undefined && asks("memory")
        ? yield* Effect.serviceOption(AvalonMemoryChanges).pipe(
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
    const found = asks("docs")
      ? yield* searchDocs(input.orgId, {
          text: input.text,
          closed: input.closed,
          limit,
          viewer: team === undefined ? "owner" : "team",
          scope: team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]),
        })
      : { hits: [], indexed: yield* docSearchIndexed() };
    const keyed = found.hits.filter((hit) => hit.keyed);
    const worded = found.hits.filter((hit) => !hit.keyed);
    const shown = ({ keyed: _, updatedAt, ...hit }: DocSearchHit) => ({
      ...hit,
      recordId: hit.recordId as never,
      title: hit.title as never,
      updatedAt: iso(updatedAt),
    });
    return {
      hits: [
        ...keyed.map(shown),
        ...(memory ?? []).map((hit) => ({
          recordId: AvalonRecordId.make(`memory:${hit.itemId}`),
          key: hit.itemId,
          kind: "memory" as const,
          title: (hit.title.trim() || "Untitled") as never,
          snippet: hit.snippet,
          sensitive: hit.sensitive,
          closed: false,
          updatedAt: iso(hit.recordedAt),
        })),
        ...worded.map(shown),
      ].slice(offset, limit),
      indexed: found.indexed,
      asOf: iso(now),
      ...(memory === null ? { memoryUnavailable: true } : {}),
    };
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The company's recipes, as the owner's screens list them. */
export const recipes = Effect.fn("AvalonDocs.recipes")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonRecipesInput,
) {
  yield* theOwner(people, input.orgId);
  const stored = yield* (yield* AvalonWorkspace).recipes(input.orgId);
  const labelled = yield* Effect.forEach(stored, (recipe) => recipeLabelled(input.orgId, recipe));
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
      list: null,
      numbered: false,
      sensitive: recipe.sensitive,
      ...(labelled[index] === true ? { labelled: true as const, files: [...recipe.files] } : {}),
      changedAt: recipe.changedAt === null ? null : iso(recipe.changedAt),
      changedBy: recipe.changed,
      commit: recipe.commit,
    })),
  } satisfies AvalonRecipesResult;
}, workFailure);

const PREVIEW_BYTES = 5 * 1024 * 1024;

/**
 * A recipe's document made in the call, with no agent turn, filed as the owner's (or, for a
 * preview, returned and never filed).
 */
export const render = Effect.fn("AvalonDocs.render")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDocRenderInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const { owner } = yield* AvalonIdentity;
  const title =
    input.title ??
    (yield* (yield* AvalonWorkspace).recipes(input.orgId)).find((one) => one.name === input.recipe)
      ?.title ??
    input.recipe;
  const made = yield* makeDocument({
    orgId: input.orgId,
    recipe: input.recipe,
    given: input.inputs ?? {},
    doc: input.doc,
    title,
    requester: { _tag: "owner", personId: person.personId, writer: ownerWriter(person) },
    jobKey: `owner:${person.personId}:${input.clientRequestId}`,
    admit: ownerAtSave(person, owner),
    viewer: Effect.succeed(AVALON_OWNER_LEVEL),
    preview: input.preview === true,
  });
  const previewBytes = made.files.reduce((sum, file) => sum + file.bytes.length, 0);
  if (input.preview === true && previewBytes > PREVIEW_BYTES)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The preview is over 5 MB; make the document instead.",
    });
  return {
    documents: made.documents.map((doc) => ({
      recordId: AvalonRecordId.make(doc.recordId),
      key: AvalonRecordKey.make(doc.key),
      title: doc.title,
      version: doc.version,
    })),
    number: null,
    draft: false,
    sensitive: made.sensitive,
    preview:
      input.preview === true
        ? made.files.map((file) => ({
            name: file.name,
            mimeType: file.mimeType,
            base64: Buffer.from(file.bytes).toString("base64"),
          }))
        : null,
  } satisfies AvalonDocRenderResult;
}, workFailure);

/** The owner's undo of a recipe's last change; undoing again redoes it. */
export const undoRecipe = Effect.fn("AvalonDocs.undoRecipe")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonRecipeUndoInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const undone = yield* undoLabelled(
    input.orgId,
    input.recipe,
    { _tag: "owner", personId: person.personId },
    ownerAtSave(person, (yield* AvalonIdentity).owner),
  );
  if (undone._tag === "refused")
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `Nothing changed: ${undone.reason}.`,
    });
  return {
    recipe: input.recipe,
    commit: undone.commit,
    removed: undone.removed,
  } satisfies AvalonRecipeUndoResult;
}, workFailure);

const notDraftWriter = new AvalonChatError({
  reason: "not_allowed",
  message: "Only the person writing this doc, or an owner, can change who reads it.",
});
const onlyWriterMakesDraft = new AvalonChatError({
  reason: "not_allowed",
  message: "Only the person writing this doc can make it a draft again.",
});

const oldClient = new AvalonChatError({
  reason: "invalid_state",
  message: "Update Avalon Flow to let others open this doc.",
});

/** A person's own tap, or a call made as them (`files/rpcHandlers.ts` `ownTapOf`). */
type Tap = { readonly ownTap: boolean };
const NOT_A_TAP: Tap = { ownTap: false };

/**
 * Opens doc `recordId` from its page as Files opens one: the person is told who would gain it, and
 * `change` runs when their own tap names that plan. What Undo takes comes back with the doc.
 */
const openFromPage = Effect.fn("AvalonDocs.openFromPage")(function* <E, R>(
  person: PersonIdentity,
  tap: Tap,
  recordId: string,
  ask: "team" | "label",
  input: Pick<AvalonDocReadersInput, "asks" | "plan">,
  change: Effect.Effect<unknown, E, R>,
) {
  if (input.asks !== true) return yield* oldClient;
  const opened = yield* (yield* AvalonDocFiling).open(
    person.orgId,
    { _tag: "person", personId: person.personId, ownTap: tap.ownTap },
    recordId,
    () => change,
    input.plan,
    { by: "doc", ask },
  );
  return opened._tag === "wider" ? { wider: opened } : { batchId: opened.batchId };
});

/** Doc `row` is open to who can open where it is kept: no label of its own, nor its file's. */
const openAlready = Effect.fn("AvalonDocs.openAlready")(function* (
  orgId: AvalonOrgId,
  row: RecordRow,
) {
  return (
    row.sensitive === 0 && !(yield* (yield* AvalonDocFiling).ownOwnersLabel(orgId, row.recordId))
  );
});

export const setReaders = Effect.fn("AvalonDocs.setReaders")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDocReadersInput,
  tap = NOT_A_TAP,
) {
  const { orgId, key, to, rev } = input;
  if (!people.some((one) => one.orgId === orgId)) return yield* Docs.docNotFound(key);
  const sql = yield* SqlClient.SqlClient;
  const ref = { key };
  const allowed = Effect.gen(function* () {
    const { viewer } = yield* placeRefusals(people, orgId);
    const { person, teammate } = viewer;
    const view = teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL;
    const row = yield* Docs.docRow(orgId, ref, view).pipe(
      Effect.catchTags({
        AvalonChatError: (error) => (error.reason === "not_found" ? Docs.docNotFound(key) : error),
      }),
    );
    const draftFor = readersWriterOf(row);
    const ownersChat = !teammate && (yield* fromOwnersChat(orgId, row.recordId));
    if (!ownersChat && (draftFor === null || (teammate && draftFor !== person.personId)))
      return yield* notDraftWriter;
    if (to === "draft" && !teammate) return yield* onlyWriterMakesDraft;
    return { person, view, row, draftFor };
  });
  const change = sql.withTransaction(
    Effect.gen(function* () {
      const { person, row, draftFor } = yield* allowed;
      const team = to === "team";
      // An owner's own doc kept to owners stays private wherever it is filed next.
      const sensitive = to === "draft" || (to === "owners" && draftFor === null);
      const sameLabel = sensitive
        ? row.sensitive === 1 && (draftFor === null || row.markedBy === draftFor)
        : row.sensitive === 0;
      if (sameLabel && team === (row.teamShared === 1)) return;
      // Only this transaction may bypass the generic teammate label/share restriction.
      const writer = ownerWriter(person);
      const moved = yield* Docs.move(orgId, writer, ref, { sensitive }, rev);
      // A move that changed the label already checked the caller's revision.
      yield* updateDoc(orgId, writer, key, { team }, moved.row.rev === row.rev ? rev : undefined);
    }),
  );
  const { person, view, row } = yield* allowed;
  const opened =
    to !== "team"
      ? yield* Effect.as(change, {})
      : row.teamShared === 1 && (yield* openAlready(orgId, row))
        ? {}
        : yield* openFromPage(person, tap, row.recordId, "team", input, change);
  const seen: AvalonDocSight = {
    ...(yield* detailOf(orgId, ref, view, person.personId)),
    ...opened,
  };
  return seen;
}, workFailure);

/** Raising or lowering a doc's label: owner level, or a Files holder on a doc they can see. */
export const label = Effect.fn("AvalonDocs.label")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocLabelInput, tap = NOT_A_TAP) {
    const { orgId, key, sensitive } = input;
    const viewer = yield* filesHolder(people, orgId);
    const { person } = viewer;
    const { owner } = yield* AvalonIdentity;
    const view = viewer.teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL;
    const sql = yield* SqlClient.SqlClient;
    const change = sql
      .withTransaction(
        Effect.gen(function* () {
          yield* filesAtSave(person, owner);
          if (viewer.teammate) yield* Docs.docRow(orgId, { key }, view);
          const writer = ownerWriter(person);
          const moved = yield* Docs.move(orgId, writer, { key }, { sensitive });
          // Lowered by an owner, a priced doc from their own chat opens to its readers too.
          if (
            !sensitive &&
            !viewer.teammate &&
            (yield* docsKeptByThemselves(orgId, [moved.row.recordId])).size > 0
          )
            yield* updateDoc(orgId, writer, key, { team: true });
        }),
      )
      .pipe(workFailure);
    const row = yield* Docs.docRow(orgId, { key }, view);
    const opened = sensitive
      ? yield* Effect.as(change, {})
      : (yield* openAlready(orgId, row)) &&
          (yield* docsKeptByThemselves(orgId, [row.recordId])).size === 0
        ? {}
        : yield* openFromPage(person, tap, row.recordId, "label", input, change);
    const seen: AvalonDocSight = {
      ...(yield* detailOf(orgId, { key }, view, person.personId)),
      ...opened,
    };
    return seen;
  },
  Effect.catchTags({ SqlError: () => unavailable }),
);

/** The owner raises or lowers a recipe's label, as they saw it; only a person may lower one. */
export const labelRecipe = Effect.fn("AvalonDocs.labelRecipe")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonRecipeLabelInput,
) {
  const person = yield* theOwner(people, input.orgId);
  return (yield* setLabel(
    input.orgId,
    input.recipe,
    person.personId,
    input.commit,
    input.sensitive,
    ownerAtSave(person, (yield* AvalonIdentity).owner),
  )) satisfies AvalonRecipeClearLabelResult;
}, workFailure);
