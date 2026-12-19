import * as Actions from "./actions.ts";
import { chiefLayoutProblems } from "./layoutQuality.ts";
import * as NodeUtil from "node:util";
import { decodeEntryCreate, entryPatch } from "./entryPatch.ts";
import * as Money from "../work/ownerMoney.ts";
import { isSpaceRegister, resolveCustomRegister } from "./customRegisterSource.ts";
import { customFor, customSpec, customValues, editFields } from "./customFields.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { setEditor, teamRights } from "./editors.ts";
import {
  EnvironmentAuthorizationError,
  KIN_RECORDS_PAGE_CAP,
  KIN_SPACE_HOME_PARTS,
  KIN_SPACE_MONEY_OWNER_PARTS,
  KIN_SPACE_SLOTS,
  KIN_SPACE_NATIVE_SLOTS,
  isCalendarDay,
  kinSpaceIsHomeSlot,
  kinSpaceIsRecordSlot,
  kinSpaceSlotKnown,
  type KinSpaceSlotName,
  type KinSpaceIcon,
  KIN_SPACE_COMMANDS,
  KinChatError,
  KinDealStageId,
  KinSpaceBody,
  KinSpaceComputations,
  type KinSpaceActionInput,
  type KinSpaceActionConfirm,
  KinSpaceCustomField,
  KinWorkUpdateInput,
  kinSpaceAggregate,
  kinSpaceBlockKit,
  kinSpaceCanChoose,
  kinSpaceBlocks,
  kinSpaceVisibleBlocks,
  kinSpaceCurrencyOf,
  kinSpaceDateBucket,
  kinSpaceDayIn,
  kinProspectMatches,
  kinSpaceFits,
  kinSpaceFocusFor,
  kinSpaceGroups,
  kinSpaceHomeDefaults,
  kinSpaceIsBuiltin,
  kinSpaceIsStarterEntries,
  kinSpaceListsRead,
  kinSpaceNextDayAt,
  kinSpaceRegisterId,
  kinSpaceSourceRows,
  kinSpaceValueKey,
  type KinOrgId,
  type KinPersonId,
  type KinSpaceBlock,
  type KinSpaceBlockSummary,
  type KinSpaceCatalogue,
  type KinSpaceChangeInput,
  type KinSpaceChangeNote,
  type KinSpaceContext,
  type KinSpaceField,
  KinSpaceFocus,
  type KinSpaceInput,
  type KinSpaceList,
  type KinSpaceMissingCount,
  type KinSpaceNarrow,
  type KinSpaceOpenedRecord,
  type KinSpacePage,
  type KinSpaceProblem,
  type KinSpaceRegister,
  type KinSpaceRow,
  type KinSpaceRowsDelta,
  type KinSpaceRowsInput,
  type KinSpaceRowsResult,
  type KinSpaceSetBarInput,
  type KinSpaceShapeInput,
  type KinSpaceShapeResult,
  type KinSpaceSource,
  type KinSpaceSourceParams,
  type KinSpaceValue,
  type KinSpaceValues,
  type KinSpaceView,
  KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { KinRefreshHub, KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { MINUTE_MS } from "../durations.ts";
import { coalesced, viewHash } from "../hashedLive.ts";
import * as Operations from "../operations/Operations.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { sectionOnFor } from "../shell/KinShell.ts";
import { campaignsNamed, partiesWhere, sourceShown } from "../work/crm.ts";
import { stagesOf } from "../work/dealStages.ts";
import { dealValueSeen, dealValuesSeen } from "../work/dealValues.ts";
import * as Deals from "../work/deals.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { parseFields } from "../work/lists.ts";
import * as Clients from "../work/ownerClients.ts";
import { principalOfText } from "../work/projectSpine.ts";
import * as Work from "../work/ownerWork.ts";
import { asViewer, ownerWriter, viewerOf, writerOf } from "../work/ownerWork.ts";
import { byKey, notFound, ownerZone, type RecordRow } from "../work/recordRows.ts";
import {
  isUnissuedDraft,
  checkFeatures,
  encodeDefinition,
  listDef,
  RegisterLinkViewer,
} from "../work/registers.ts";
import {
  seenBy,
  crmSeenBy,
  crmVisible,
  hasLiveTeamSession,
  mayWriteProject,
  placesOf,
  teamClients,
  teamGuard,
  teamLists,
  viewerOfPeople,
  viewerSeesClients,
  KIN_OWNER_LEVEL,
  type KinViewer,
} from "../work/teamView.ts";
import { toolNamesOf, type ToolNames } from "../work/toolNames.ts";
import { computation } from "./computed.ts";
import * as Bar from "./bar.ts";
import { chiefRequest } from "./chief.ts";
import {
  blankSpace,
  composeHome,
  nativeSlots,
  ownerSlot,
  projectSlots,
  projectBlocks,
  protectedSlots,
} from "./composition.ts";
import { applyOps, describeOps } from "./patch.ts";
import { planWorkFocus } from "./workFocusPaging.ts";
import {
  governedTransition,
  openWorkRecord,
  workFields,
  workRows,
  workLists,
  type WorkPage,
} from "./workSources.ts";
import { registerFields, spaceHomeKind, spaceHomeOpenTo } from "./spaceOpen.ts";
import { KIN_SPACE_PRESETS, registerStarter, SPACE_TEMPLATES } from "./presets.ts";

/**
 * Spaces: each person's own pages of blocks over the records they may read. A definition changes
 * only by small ops, one `kin_space_shapes` row per change, Undo and restore walking back. Rows
 * are read per viewer through each list's own read, so access lives in the data, never in a
 * definition; every change, to a row or a definition, goes through `Operations.run`.
 */

const BodyJson = Schema.fromJsonString(
  Schema.Struct({
    ...KinSpaceBody.fields,
    archived: Schema.optional(Schema.Literal(true)),
    custom: Schema.optional(Schema.Array(KinSpaceCustomField)),
  }),
);
const encodeComputed = Schema.encodeEffect(Schema.fromJsonString(KinSpaceComputations));
const encodeCustom = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(KinSpaceCustomField)));
const encodeFocus = Schema.encodeEffect(Schema.fromJsonString(KinSpaceFocus));
const encodeBody = Schema.encodeEffect(BodyJson);
const decodeBody = Schema.decodeUnknownOption(BodyJson);

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(KinChatError);
const isAuthError = Schema.is(EnvironmentAuthorizationError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow couldn't read or save this space just now.",
});
/** A storage failure reaches a client as the space being unavailable, logged here. */
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error) || isAuthError(error)
        ? Effect.void
        : Effect.logWarning("Kin space read or write failed", { error: String(error) }),
    ),
    Effect.mapError((error): KinChatError | EnvironmentAuthorizationError =>
      isChatError(error) || isAuthError(error) ? error : unavailable,
    ),
  );
const isoOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const unknownSpace = new KinChatError({ reason: "not_found", message: "There is no such space." });
const editorOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner or a Space editor can change this team layout or its fields.",
});
const editorReadsOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner or a Space editor reads the team layout. Read their own view instead.",
});
const notHere = new KinChatError({ reason: "not_allowed", message: REFUSAL_WORDS.ownerOnly });
const accessEnded = new KinChatError({
  reason: "not_allowed",
  message: "Your access to this company has ended.",
});

/** The person asking in this company while they belong to it; once removed, nothing reads or changes. */
const personIn = Effect.fn("KinSpaces.personIn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return yield* notHere;
  const sql = yield* SqlClient.SqlClient;
  const [here] = yield* sql`SELECT 1 AS here FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${person.personId} AND removed_at IS NULL`;
  if (here === undefined) return yield* accessEnded;
  return person;
});

/** A stored revision as read: its body parsed once (null when it is the starter or broken). */
interface Parsed {
  readonly archived?: true;
  readonly custom: readonly KinSpaceCustomField[];
  readonly body: KinSpaceBody | null;
  /** The stored text, null for a clean starter row. */
  readonly json: string | null;
  readonly hash: string;
  /** Its parts by id and the lists it reads, walked once on first need. */
  walked?: {
    readonly byId: ReadonlyMap<string, KinSpaceBlock>;
    readonly lists: ReadonlyArray<KinSpaceList>;
  };
}

interface Version extends Parsed {
  readonly via: string;
  readonly rev: number;
  readonly undoTo: number;
}

/**
 * Parsed bodies by revision: a revision never changes, so each is read and parsed once and every
 * view, rows call, outline and undo after it reuses it. Housekeeping only: the least recently used
 * go once the kept text passes `BODY_CACHE_CHARS`, and are read again when asked for.
 */
const BODY_CACHE_CHARS = 32_000_000;
const bodyCaches = new WeakMap<
  SqlClient.SqlClient,
  { readonly byRev: Map<string, Parsed>; chars: number }
>();
const parsedOf = (json: string | null): Parsed => {
  const decoded = json === null ? null : Option.getOrNull(decodeBody(json));
  const hash = viewHash(json ?? "");
  if (!decoded) return { json, hash, body: null, custom: [] };
  const { custom = [], archived, ...body } = decoded;
  return { body, custom, json, hash, ...(archived ? { archived } : {}) };
};
const revKey = (orgId: string, space: string, personId: string, rev: number) =>
  `${orgId}\u0000${space}\u0000${personId}\u0000${rev}`;

const bodyCacheOf = (sql: SqlClient.SqlClient) => {
  let cache = bodyCaches.get(sql);
  if (cache === undefined) {
    cache = { byRev: new Map(), chars: 0 };
    bodyCaches.set(sql, cache);
  }
  return cache;
};

const keepParsed = (sql: SqlClient.SqlClient, key: string, parsed: Parsed) => {
  const cache = bodyCacheOf(sql);
  const before = cache.byRev.get(key);
  if (before !== undefined) {
    cache.byRev.delete(key);
    cache.chars -= before.json?.length ?? 0;
  }
  cache.byRev.set(key, parsed);
  cache.chars += parsed.json?.length ?? 0;
  while (cache.chars > BODY_CACHE_CHARS && cache.byRev.size > 1) {
    const [oldestKey, oldest] = cache.byRev.entries().next().value!;
    cache.byRev.delete(oldestKey);
    cache.chars -= oldest.json?.length ?? 0;
  }
};

// KinPersonId is nonempty. The empty audience keeps the shared history disjoint from every personal copy.
const TEAM = "";
type Audience = KinPersonId | typeof TEAM;

const parsedAt = Effect.fn("KinSpaces.parsedAt")(function* (
  orgId: KinOrgId,
  space: string,
  personId: Audience,
  rev: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const key = revKey(orgId, space, personId, rev);
  const hit = bodyCacheOf(sql).byRev.get(key);
  if (hit !== undefined) {
    keepParsed(sql, key, hit);
    return hit;
  }
  const [row] = yield* sql<{ body: string | null }>`SELECT body_json AS body FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId} AND rev = ${rev}`;
  if (row === undefined) return undefined;
  const parsed = parsedOf(row.body);
  keepParsed(sql, key, parsed);
  return parsed;
});

const latest = Effect.fn("KinSpaces.latest")(function* (
  orgId: KinOrgId,
  space: string,
  personId: Audience,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    rev: number;
    undoTo: number;
    via: string;
  }>`SELECT rev, undo_to AS "undoTo", via
    FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId}
    ORDER BY rev DESC LIMIT 1`;
  if (row === undefined) return null;
  const parsed = yield* parsedAt(orgId, space, personId, row.rev);
  return parsed === undefined ? null : ({ ...row, ...parsed } satisfies Version);
});

const presetWalks = new Map<string, NonNullable<Parsed["walked"]>>();
/** A body's parts by id and the lists it reads, kept with its revision or starter. */
const walkOf = (now: {
  readonly body: KinSpaceBody;
  readonly effective: Parsed | null;
  readonly space: string;
}) => {
  const kept = now.effective?.body != null ? now.effective.walked : presetWalks.get(now.space);
  if (kept !== undefined) return kept;
  const walked = {
    byId: new Map(kinSpaceBlocks(now.body).map((block) => [block.id, block] as const)),
    lists: kinSpaceListsRead(now.body),
  };
  if (now.effective?.body != null) now.effective.walked = walked;
  else presetWalks.set(now.space, walked);
  return walked;
};

const presetHashes = new Map<string, string>();
const presetHash = (space: string, body: KinSpaceBody) => {
  let hash = presetHashes.get(space);
  if (hash === undefined) {
    hash = viewHash(JSON.stringify(body));
    presetHashes.set(space, hash);
  }
  return hash;
};

/** Every space this person has: the starter ones and any they made. */
const spaceIds = Effect.fn("KinSpaces.ids")(function* (orgId: KinOrgId, personId: KinPersonId) {
  const sql = yield* SqlClient.SqlClient;
  const stored = yield* sql<{ id: string }>`SELECT DISTINCT space_id AS id FROM kin_space_shapes
    WHERE org_id = ${orgId} AND person_id IN (${personId}, ${TEAM}) ORDER BY space_id`;
  return [...new Set([...Object.keys(KIN_SPACE_PRESETS), ...stored.map((row) => row.id)])];
});

/** This person's definition, and its revision (0: none yet, the starter one). */
const current = Effect.fn("KinSpaces.current")(function* (
  orgId: KinOrgId,
  space: string,
  personId: Audience,
) {
  const stored = yield* latest(orgId, space, personId);
  const preset = Object.hasOwn(KIN_SPACE_PRESETS, space) ? KIN_SPACE_PRESETS[space] : undefined;
  const team = personId === TEAM ? stored : yield* latest(orgId, space, TEAM);
  if (team?.archived && personId !== TEAM && !(yield* ownerLevel(orgId, personId)))
    return yield* unknownSpace;
  const effective = stored?.body != null ? stored : team;
  const body = effective?.body ?? preset;
  if (body === undefined) return yield* unknownSpace;
  return {
    space,
    body,
    rev: stored?.rev ?? 0,
    stored,
    effective,
    teamRev: team?.rev ?? 0,
    archived: team?.archived === true || stored?.archived === true,
    custom: team?.custom ?? [],
    from: stored?.body == null ? ("starter" as const) : ("mine" as const),
    bodyHash: effective?.body == null ? presetHash(space, body) : effective.hash,
  };
});

const CLIENT_KINDS = [
  { id: "prospect", name: "Prospect" },
  { id: "client", name: "Client" },
  { id: "vendor", name: "Vendor" },
];
const DEAL_STATES = [
  { id: "open", name: "Open" },
  { id: "won", name: "Won" },
  { id: "lost", name: "Lost" },
];

/**
 * The fields each list offers a space, as the host's own writers take them. Without the Clients
 * switch a person reads a client's name and nothing else, as Clients shows them.
 */
const fieldsFor = Effect.fn("KinSpaces.fields")(function* (
  orgId: KinOrgId,
  list: KinSpaceList,
  full: boolean,
  ownerLevel = false,
) {
  if (list === "clients") {
    const all: ReadonlyArray<KinSpaceField> = [
      { name: "title", label: "Name", kind: "text", writes: true },
      { name: "kind", label: "Kind", kind: "choice", options: CLIENT_KINDS, writes: false },
      { name: "source", label: "Came from", kind: "text", writes: true },
      // Only the owner level hands a client to someone else, as Clients' own writer allows.
      { name: "owner", label: "Looks after", kind: "person", writes: ownerLevel },
      { name: "notes", label: "Notes", kind: "text", writes: true, multiline: true },
      { name: "created", label: "Added", kind: "date", writes: false },
      { name: "updated", label: "Last changed", kind: "date", writes: false },
    ];
    return full ? all : all.filter((field) => field.name === "title");
  }
  const { stages } = yield* stagesOf(orgId);
  return [
    { name: "title", label: "Deal", kind: "text", writes: false },
    { name: "party", label: "With", kind: "link", to: "clients", writes: false },
    {
      name: "stage",
      label: "Stage",
      kind: "choice",
      options: stages.map((stage) => ({ id: stage.id, name: stage.name })),
      writes: true,
    },
    { name: "value", label: "Value", kind: "money", writes: false },
    { name: "owner", label: "Looks after", kind: "person", writes: false },
    { name: "expected", label: "Expected", kind: "date", writes: false },
    { name: "state", label: "State", kind: "choice", options: DEAL_STATES, writes: false },
  ] satisfies ReadonlyArray<KinSpaceField>;
});

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

interface ClientRow {
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly category: string | null;
  readonly notes: string;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly fieldsJson: string;
  readonly sensitive: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}
const SPACE_LIST_PAGE = 50;
const OUTLINE_SAMPLE = 3;
const CACHE_IDLE_MS = 10 * MINUTE_MS;
const CACHE_MAX_VIEWERS = 64;
const CACHE_MAX_QUERIES = 128;

interface LoadedList {
  readonly list: KinSpaceList;
  /** The list and how it was narrowed, so a narrowed read never stands in for the whole one. */
  readonly id: string;
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly add: boolean;
  readonly page?: {
    total: number;
    private: boolean;
  };
  readonly opened?: KinSpaceRow | undefined;
  /** Custom-list sensitive/money columns actually present for this viewer (never on wire). */
  readonly hiddenColumns?: ReadonlyArray<string>;
  /** Every key this reader may see in the list, built on first need. */
  keys?: ReadonlySet<string>;
}

function withComputed(
  list: LoadedList,
  specs: KinSpaceBody["computed"],
  now: number,
  zone: string,
): LoadedList {
  const local = specs?.filter((s) => s.list === list.list);
  if (!local?.length) return list;
  const program = computation(list.fields, local);
  const project = (row: KinSpaceRow) => ({ ...row, values: program.apply(row.values, now, zone) });
  return {
    ...list,
    id: list.id + ":" + viewHash(JSON.stringify(local)),
    fields: program.fields,
    rows: list.rows.map(project),
    hiddenColumns: [...(list.hiddenColumns ?? []), ...program.names],
    ...(list.opened ? { opened: project(list.opened) } : {}),
  };
}

interface ViewerCache {
  readonly orgToken: string;
  readonly token: string;
  lastUsed: number;
  lists: Map<string, LoadedList | null>;
  filtered: Map<string, ReadonlyArray<KinSpaceRow>>;
  sorted: Map<string, ReadonlyArray<KinSpaceRow>>;
}

// Scoped to each SqlClient instance so separate databases/tests never share cached rows, and to
// each company within it, so one busy company never pushes out another's readers.
const spaceCaches = new WeakMap<SqlClient.SqlClient, Map<string, Map<string, ViewerCache>>>();

/** Test/diagnostic helper: cached viewer entries for a SqlClient, or for one company in it. */
export const cachedViewerCount = (sql: SqlClient.SqlClient, orgId?: string) => {
  const byOrg = spaceCaches.get(sql);
  if (byOrg === undefined) return 0;
  if (orgId !== undefined) return byOrg.get(orgId)?.size ?? 0;
  let count = 0;
  for (const one of byOrg.values()) count += one.size;
  return count;
};

const putLru = <K, V>(map: Map<K, V>, key: K, value: V, max: number) => {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > max) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
};

const cacheFor = (
  sql: SqlClient.SqlClient,
  orgId: string,
  key: string,
  orgToken: string,
  token: string,
  now: number,
): ViewerCache => {
  let byOrg = spaceCaches.get(sql);
  if (byOrg === undefined) {
    byOrg = new Map();
    spaceCaches.set(sql, byOrg);
  }
  // Drop this company's entries as soon as its token moves, and anyone's left idle.
  for (const [entryOrg, entries] of byOrg) {
    for (const [entryKey, entry] of entries) {
      if (
        (entryOrg === orgId && entry.orgToken !== orgToken) ||
        now - entry.lastUsed > CACHE_IDLE_MS
      )
        entries.delete(entryKey);
    }
    if (entries.size === 0) byOrg.delete(entryOrg);
  }
  let entries = byOrg.get(orgId);
  if (entries === undefined) {
    entries = new Map();
    byOrg.set(orgId, entries);
  }
  const existing = entries.get(key);
  if (existing !== undefined && existing.token === token) {
    existing.lastUsed = now;
    entries.delete(key);
    entries.set(key, existing);
    return existing;
  }
  const fresh: ViewerCache = {
    orgToken,
    token,
    lastUsed: now,
    lists: new Map(),
    filtered: new Map(),
    sorted: new Map(),
  };
  putLru(entries, key, fresh, CACHE_MAX_VIEWERS);
  return fresh;
};

const viewerKeyOf = (viewer: KinViewer, me: string) =>
  `${viewer._tag === "ownerLevel" ? "owner" : `people:${viewer.people.join(",")}`}:${viewer.keyed === true ? "k" : "u"}:${me}`;

/** The lists a space reads, and those whose records decide what of them a reader sees. */
const SOURCE_REGISTERS = ["clients", "deals", "projects"] as const;

/**
 * The latest change to a record a space can show or hide by (`SOURCE_REGISTERS`): a task, doc or
 * invoice written elsewhere moves nothing here.
 */
const sourceSeq = Effect.fn("KinSpaces.sourceSeq")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq
    FROM kin_register_change_heads
    WHERE org_id = ${orgId} AND register_id IN ${sql.in(SOURCE_REGISTERS)}`;
  return row?.seq ?? 0;
});

const recordsStamp = Effect.fn("KinSpaces.recordsStamp")(function* (
  orgId: KinOrgId,
  scoped: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  // Moving a record between scopes does not write a record change or bump updated_at.
  const [stats] = yield* sql<{ count: number; maxUpdated: number; access: string }>`SELECT
      COUNT(*) AS count, COALESCE(MAX(updated_at), 0) AS "maxUpdated",
      ${scoped ? sql`json_group_array(json_array(rowid,scope_id,sensitive,marked_by_person_id))` : sql`''`} AS access
    FROM kin_records WHERE org_id = ${orgId} AND register_id IN ${sql.in(SOURCE_REGISTERS)}`;
  const registers = yield* sql<{ id: string; def: string }>`SELECT
      register_id AS id, json_array(rev, archived_at, bank_register, definition_json) AS def
    FROM kin_registers WHERE org_id = ${orgId} AND register_id IN ${sql.in(SOURCE_REGISTERS)}
    ORDER BY register_id`;
  return {
    access: viewHash(stats?.access ?? ""),
    records: `${stats?.count ?? 0}:${stats?.maxUpdated ?? 0}`,
    registers: registers.map((one) => `${one.id}=${one.def}`).join("|"),
  };
});

/**
 * Keys of this list's records changed since `sinceSeq`, and whether every change to a record a
 * space reads (`SOURCE_REGISTERS`) was one of them. Past `max` keys it stops: the caller then
 * sends a page instead.
 */
const changesSince = Effect.fn("KinSpaces.changesSince")(function* (
  orgId: KinOrgId,
  list: KinSpaceList,
  sinceSeq: number,
  max: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ list: string; key: string }>`SELECT DISTINCT r.register_id AS list,
      r.key FROM kin_record_changes c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = ${orgId} AND c.seq > ${sinceSeq}
      AND r.register_id IN ${sql.in(SOURCE_REGISTERS)}
    LIMIT ${max + 1}`;
  return {
    keys: new Set(rows.map((row) => row.key)),
    onlyThisList: rows.length <= max && rows.every((row) => row.list === list),
  };
});

/**
 * What a reader's rows rest on, in three parts: `seq`, the source records' latest change; `stamp`,
 * everything besides record changes that moves what they see (stages and fields, sections, their
 * places, who they are, the company's day); and the cache tokens built from both.
 */
const cacheToken = Effect.fn("KinSpaces.cacheToken")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  me: string,
  now: number,
) {
  const seq = yield* sourceSeq(orgId);
  const { records, registers, access } = yield* recordsStamp(
    orgId,
    viewer._tag === "people" || viewer.keyed === true,
  );
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  const dealsOn = yield* sectionOnFor(orgId, "deals");
  const zone = yield* ownerZone(orgId);
  const sections = `${clientsOn ? 1 : 0}${dealsOn ? 1 : 0}`;
  const orgToken = `${seq}:${records}:${sections}:${viewHash(registers)}`;
  let placesKey = "owner";
  if (viewer._tag === "people") {
    const parts: Array<string> = [];
    const sql = yield* SqlClient.SqlClient;
    for (const personId of viewer.people) {
      const p = yield* placesOf(orgId, personId).pipe(
        Effect.orElseSucceed(() => ({ clients: false, docs: false, money: false })),
      );
      const [grants] = yield* sql<{ stamp: string }>`SELECT json_array(access,removed_at,
        (SELECT json_group_array(scope_id ORDER BY scope_id) FROM kin_scope_members
          WHERE org_id=${orgId} AND person_id=${personId}),
        EXISTS(SELECT 1 FROM kin_handovers WHERE org_id=${orgId} AND person_id=${personId} AND thing='books')) AS stamp
        FROM kin_people WHERE org_id=${orgId} AND person_id=${personId}`;
      parts.push(
        `${personId}:${p.clients ? 1 : 0}${p.money ? 1 : 0}${p.docs ? 1 : 0}:${grants?.stamp}`,
      );
    }
    placesKey = parts.join(",");
  }
  const day = kinSpaceDayIn(zone)(now);
  return {
    seq,
    zone,
    orgToken,
    token: `${orgToken}:${placesKey}:${access}`,
    stamp: viewHash(
      `${sections}:${registers}:${access}:${placesKey}:${viewerKeyOf(viewer, me)}:${zone}:${day}`,
    ),
  };
});

const parseFieldsFast = (json: string): Record<string, unknown> =>
  json === "{}" || json === "" ? {} : parseFields(json);

const clientsAccess = Effect.fn("KinSpaces.clientsAccess")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  owner: KinWorkPrincipal | undefined,
) {
  const ownerLevel = viewer._tag === "ownerLevel";
  if (viewer._tag === "people") {
    if (viewer.people.length === 0) return null;
    for (const personId of viewer.people)
      yield* Clients.reader([{ _tag: "person", orgId, personId }], orgId);
  }
  const works = yield* viewerSeesClients(orgId, viewer);
  if (owner !== undefined && !works) return null;
  return { full: works, ownerLevel, add: works };
});

/** Clients as `viewer` may read them, through Clients' own scoping. */
const readClientsForViewer = Effect.fn("KinSpaces.readClients")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  me: string,
  onlyKey: string | undefined,
  owner: KinWorkPrincipal | undefined,
  extra: readonly KinSpaceCustomField[],
) {
  const sql = yield* SqlClient.SqlClient;
  const access = yield* clientsAccess(orgId, viewer, owner);
  if (access === null) return null;
  const { full: works, ownerLevel, add } = access;
  const where = yield* partiesWhere(orgId, { active: true }, viewer);
  if (onlyKey !== undefined) where.push(sql`c.key = ${onlyKey}`);
  if (owner !== undefined) {
    // A visible deal brings its prospect with it, never the prospect's other deals.
    const id = owner._tag === "person" ? owner.personId : owner.agentId;
    const linked = yield* sectionOnFor(orgId, "deals");
    where.push(sql`((c.owner_kind = ${owner._tag} AND c.owner_id = ${id})
      OR ${
        linked
          ? sql`(c.category = 'prospect' AND c.record_id IN (
        SELECT r.party_id FROM kin_records r
        WHERE r.org_id = ${orgId} AND r.register_id = 'deals' AND r.state = 'open'
          AND r.owner_kind = ${owner._tag} AND r.owner_id = ${id} AND ${crmSeenBy(sql, viewer)}
      ))`
          : sql`0`
      })`);
  }
  const stored = yield* sql<ClientRow>`SELECT c.key, c.rev, c.title, c.category, c.notes,
      c.owner_kind AS "ownerKind", c.owner_id AS "ownerId", c.fields_json AS "fieldsJson",
      c.sensitive, c.created_at AS "createdAt", c.updated_at AS "updatedAt"
    FROM kin_records c
    WHERE ${sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where])}
    ORDER BY c.updated_at DESC, c.key`;
  const parsedSources: Array<string | null> = works
    ? stored.map((row) => text(parseFieldsFast(row.fieldsJson).source))
    : [];
  const campaigns = works ? yield* campaignsNamed(orgId, parsedSources, viewer) : new Map();
  const rows: Array<KinSpaceRow> = new Array(stored.length);
  for (let i = 0; i < stored.length; i += 1) {
    const row = stored[i]!;
    const owner = `${row.ownerKind}:${row.ownerId}`;
    const values: KinSpaceValues = works
      ? {
          title: row.title,
          ...(extra.length ? customValues(extra, parseFieldsFast(row.fieldsJson)) : {}),
          kind: row.category === "prospect" || row.category === "vendor" ? row.category : "client",
          source: sourceShown(parsedSources[i] ?? null, campaigns).source ?? null,
          owner,
          notes: row.notes === "" ? null : row.notes,
          created: isoOf(row.createdAt),
          updated: isoOf(row.updatedAt),
        }
      : { title: row.title };
    rows[i] = {
      key: row.key as KinSpaceRow["key"],
      rev: row.rev,
      values,
      ...(row.sensitive === 1 ? { sensitive: true as const } : {}),
      can: { edit: ownerLevel || (works && owner === me), remove: ownerLevel },
    };
  }
  return {
    rows,
    full: works,
    ownerLevel,
    add,
  };
});

const dealsAccess = Effect.fn("KinSpaces.dealsAccess")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  if (!(yield* viewerSeesClients(orgId, viewer))) return null;
  return yield* dealValuesSeen(orgId, viewer);
});

interface DealSpaceRow {
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly ownerKind: "person" | "agent";
  readonly ownerId: string;
  readonly fieldsJson: string;
  readonly dueAt: number | null;
  readonly sensitive: number;
  readonly partyKey: string | null;
  readonly partyTitle: string | null;
}

/**
 * Open deals as `viewer` may read them, values governed by `dealValuesSeen`; with `owner`, only
 * those they look after, narrowed in the query.
 */
const readDealsForViewer = Effect.fn("KinSpaces.readDeals")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  onlyKey: string | undefined,
  owner: KinWorkPrincipal | undefined,
  extra: readonly KinSpaceCustomField[],
) {
  const sql = yield* SqlClient.SqlClient;
  const seen = yield* dealsAccess(orgId, viewer);
  if (seen === null) return null;
  const { stages } = yield* stagesOf(orgId);
  const defaultStage = stages[0]?.id ?? "new";
  const stored = yield* sql<DealSpaceRow>`SELECT r.key, r.rev, r.title,
      r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", r.fields_json AS "fieldsJson",
      r.due_at AS "dueAt", r.sensitive, p.key AS "partyKey", p.title AS "partyTitle"
    FROM kin_records r
    LEFT JOIN kin_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
    WHERE r.org_id = ${orgId} AND r.register_id = 'deals' AND r.state = 'open'
      AND ${crmSeenBy(sql, viewer)}
      ${onlyKey === undefined ? sql`` : sql`AND r.key = ${onlyKey}`}
      AND ${owner === undefined ? sql`1 = 1` : sql`r.owner_kind = ${owner._tag} AND r.owner_id = ${owner._tag === "person" ? owner.personId : owner.agentId}`}
    ORDER BY r.due_at IS NULL, r.due_at, r.created_at, r.key`;
  const rows: Array<KinSpaceRow> = new Array(stored.length);
  for (let i = 0; i < stored.length; i += 1) {
    const row = stored[i]!;
    const fields = parseFieldsFast(row.fieldsJson);
    const owner = `${row.ownerKind}:${row.ownerId}`;
    const rawValue = fields.value;
    const money =
      dealValueSeen(seen, row) &&
      typeof rawValue === "object" &&
      rawValue !== null &&
      "minor" in rawValue &&
      "currency" in rawValue &&
      typeof rawValue.minor === "number" &&
      typeof rawValue.currency === "string"
        ? ({ minor: rawValue.minor, currency: rawValue.currency } as KinSpaceValue)
        : null;
    const stage =
      typeof fields.stage === "string" && fields.stage !== "" ? fields.stage : defaultStage;
    rows[i] = {
      key: row.key as KinSpaceRow["key"],
      rev: row.rev,
      values: {
        title: row.title,
        party:
          row.partyKey !== null
            ? { key: row.partyKey as KinSpaceRow["key"], title: row.partyTitle ?? row.partyKey }
            : null,
        stage,
        value: money,
        owner,
        expected: row.dueAt === null ? null : isoOf(row.dueAt),
        state: "open",
        ...customValues(extra, fields),
      },
      ...(row.sensitive === 1 ? { sensitive: true as const } : {}),
      can: { edit: Deals.canFor(viewer, row).move, remove: false },
    };
  }
  return { rows, allMoney: seen.all };
});

const refusedRead = (error: unknown) =>
  (isChatError(error) && (error.reason === "not_allowed" || error.reason === "disabled")) ||
  isAuthError(error);

export const viewerFor = Effect.fn("KinSpaces.viewerFor")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  return yield* Clients.reader(people, orgId).pipe(
    Effect.catchIf(refusedRead, () => {
      const person = people.find((one) => one.orgId === orgId);
      return Effect.succeed(
        person === undefined
          ? ({ _tag: "people", people: [] } as KinViewer)
          : ({ _tag: "people", people: [person.personId] } as KinViewer),
      );
    }),
  );
});

/** A person on their own screen adds a team list's entries through Work, which checks the rest. */
const addsEntries = (viewer: KinViewer) =>
  !viewer.keyed && (viewer._tag === "ownerLevel" || viewer.people.length === 1);

/**
 * The lists `viewer` may read, each with its fields and their rows, cached per `(viewer, seq)`.
 * A list refused to them anywhere else is left out here too.
 */
const readLists = Effect.fn("KinSpaces.readLists")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  lists: ReadonlyArray<KinSpaceList>,
  viewer: KinViewer,
  _params: KinSpaceSourceParams = {},
  narrow: KinSpaceNarrow = {},
  scopeLists: ReadonlyArray<KinSpaceList> = lists,
  page?: WorkPage,
  custom: readonly KinSpaceCustomField[] = [],
  names?: ToolNames,
  computed?: KinSpaceBody["computed"],
) {
  const person = yield* personIn(people, orgId);
  const me = `person:${person.personId}`;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const narrowedTo =
    narrow.owner === undefined || (!scopeLists.includes("deals") && !scopeLists.includes("clients"))
      ? undefined
      : `${narrow.owner._tag}:${narrow.owner._tag === "person" ? narrow.owner.personId : narrow.owner.agentId}`;
  // Only someone in this company, as every space's people list names them, narrows anything:
  // anyone else is refused before a cache entry or a query is made for them.
  if (narrow.owner !== undefined && narrowedTo !== undefined) {
    const [here] =
      narrow.owner._tag === "person"
        ? yield* sql`SELECT 1 AS here FROM kin_people
            WHERE org_id = ${orgId} AND person_id = ${narrow.owner.personId}`
        : yield* sql`SELECT 1 AS here FROM kin_agents
            WHERE org_id = ${orgId} AND agent_id = ${narrow.owner.agentId}`;
    if (here === undefined) return yield* invalid("There is no one by that name in this company.");
  }
  const token$ = yield* cacheToken(orgId, viewer, me, now);
  const { seq, zone, orgToken, token } = token$;
  // Narrowed rows are other rows: a stamp from one choice never stands for another's.
  const base = custom.length
    ? viewHash(token$.stamp + (yield* encodeCustom(custom)))
    : token$.stamp;
  const identity = computed?.length ? viewHash(base + (yield* encodeComputed(computed))) : base;
  const scopeStamp = narrowedTo === undefined ? identity : viewHash(`${identity}:${narrowedTo}`);
  const stamp = narrow.focus
    ? viewHash(scopeStamp + (yield* encodeFocus(narrow.focus)))
    : scopeStamp;
  const hasWork = scopeLists.some((list) => list !== "clients" && list !== "deals");
  // Task/project scopes can move independently of record revisions. Never reuse a prior audience's rows.
  const onlyKey = page?.limit === 0 ? page.openKey : undefined;
  const cache: ViewerCache =
    hasWork || onlyKey !== undefined
      ? { orgToken, token, lastUsed: now, lists: new Map(), filtered: new Map(), sorted: new Map() }
      : cacheFor(sql, orgId, viewerKeyOf(viewer, me), orgToken, token + base, now);
  const out: Array<LoadedList> = [];
  for (const list of lists) {
    const id = narrowedTo !== undefined ? `${list}@${narrowedTo}` : list;
    const owner = narrow.owner;
    const extra = customFor(custom, list);
    const specs = extra.map((field) =>
      customSpec(
        field,
        !viewer.keyed && (viewer._tag === "ownerLevel" || viewer.people.length === 1),
      ),
    );
    if (cache.lists.has(id)) {
      const hit = cache.lists.get(id);
      if (hit !== null && hit !== undefined) out.push(hit);
      continue;
    }
    if (list !== "clients" && list !== "deals") {
      const register = list !== "list:expenses" && kinSpaceRegisterId(list) !== null;
      const fields = register
        ? yield* registerFields(orgId, viewer, list)
        : yield* workFields(orgId, viewer, list);
      if (fields !== null) {
        const listFields = [...fields, ...specs];
        const focus = kinSpaceFocusFor(narrow.focus, list);
        const workPage: WorkPage | undefined =
          page !== undefined && page.limit > 0 && focus
            ? {
                ...page,
                focus: planWorkFocus({
                  list,
                  fields: listFields,
                  focus,
                  me,
                  names,
                  extra,
                }),
              }
            : page;
        out.push({
          id,
          list,
          fields: listFields,
          ...(yield* workRows(orgId, viewer, list, workPage, extra, person.personId)),
          add: register && addsEntries(viewer),
        });
      }
      continue;
    }
    // A section the company switched off shows nothing here, as everywhere else.
    if (!(yield* sectionOnFor(orgId, list))) {
      cache.lists.set(id, null);
      continue;
    }
    if (list === "clients") {
      const read = yield* readClientsForViewer(orgId, viewer, me, onlyKey, owner, extra).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(null)),
      );
      if (read === null) {
        cache.lists.set(id, null);
        continue;
      }
      const loaded: LoadedList = {
        list,
        id,
        fields: [
          ...(yield* fieldsFor(orgId, list, read.full, read.ownerLevel)),
          ...(read.full ? specs : []),
        ],
        rows: read.rows,
        add: read.add,
      };
      cache.lists.set(id, loaded);
      out.push(loaded);
    } else {
      const read = yield* readDealsForViewer(orgId, viewer, onlyKey, owner, extra).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(null)),
      );
      if (read === null) {
        cache.lists.set(id, null);
        continue;
      }
      const fields = (yield* fieldsFor(orgId, list, true)).map((field) =>
        field.name === "value" && !read.allMoney
          ? { ...field, note: "only on the deals you look after" }
          : field,
      );
      // A deal is added through Deals' own form and service; whoever reads deals here may.
      const loaded: LoadedList = {
        list,
        id,
        fields: [...fields, ...specs],
        rows: read.rows,
        add: true,
      };
      cache.lists.set(id, loaded);
      out.push(loaded);
    }
  }
  const projected = computed?.length
    ? out.map((list) => withComputed(list, computed, now, zone))
    : out;
  if (hasWork) {
    const ids = new Set(scopeLists.map((list) => kinSpaceRegisterId(list) ?? list));
    for (const list of out) {
      for (const field of list.fields)
        if (field.to) ids.add(kinSpaceRegisterId(field.to) ?? field.to);
      const source = kinSpaceRegisterId(list.list);
      if (source) {
        const def = yield* listDef(orgId, source);
        for (const child of def?.children ?? []) ids.add(child.from);
        for (const relation of def?.rollups ?? []) {
          if (list.rows.some((row) => row.rollups?.[relation.name])) ids.add(relation.from);
        }
      }
    }
    const heads = yield* sql<{
      id: string;
      seq: number;
      policy: string;
    }>`SELECT g.register_id AS id,
       COALESCE(h.seq,0) AS seq,json_array(g.rev,g.archived_at,g.bank_register,g.definition_json) AS policy
       FROM kin_registers g LEFT JOIN kin_register_change_heads h
       ON h.org_id=g.org_id AND h.register_id=g.register_id
       WHERE g.org_id=${orgId} AND g.register_id IN ${sql.in([...ids])} ORDER BY g.register_id`;
    const dependencies = heads.map((h) => `${h.id}:${h.seq}:${h.policy}`).join("|");
    return {
      lists: projected,
      cache,
      me,
      now,
      seq: Math.max(seq, ...heads.map((h) => h.seq)),
      stamp: viewHash(stamp + dependencies),
      zone,
    };
  }
  return { lists: projected, cache, me, now, seq, stamp, zone };
});

/** Field definitions and add rights only, with zero `kin_records` reads (for `homeOnly` views). */
const readListFields = Effect.fn("KinSpaces.readListFields")(function* (
  person: PersonIdentity,
  orgId: KinOrgId,
  lists: ReadonlyArray<KinSpaceList>,
  viewer: KinViewer,
  narrow: KinSpaceNarrow = {},
  custom: readonly KinSpaceCustomField[] = [],
) {
  const me = `person:${person.personId}`;
  const sql = yield* SqlClient.SqlClient;
  if (narrow.owner !== undefined && (lists.includes("deals") || lists.includes("clients"))) {
    const [here] =
      narrow.owner._tag === "person"
        ? yield* sql`SELECT 1 AS here FROM kin_people
            WHERE org_id = ${orgId} AND person_id = ${narrow.owner.personId}`
        : yield* sql`SELECT 1 AS here FROM kin_agents
            WHERE org_id = ${orgId} AND agent_id = ${narrow.owner.agentId}`;
    if (here === undefined) return yield* invalid("There is no one by that name in this company.");
  }
  const zone = yield* ownerZone(orgId);
  const out: Array<LoadedList> = [];
  for (const list of lists) {
    const extra = customFor(custom, list);
    const specs = extra.map((field) =>
      customSpec(
        field,
        !viewer.keyed && (viewer._tag === "ownerLevel" || viewer.people.length === 1),
      ),
    );
    if (list !== "clients" && list !== "deals") {
      const register = list !== "list:expenses" && kinSpaceRegisterId(list) !== null;
      const fields = register
        ? yield* registerFields(orgId, viewer, list)
        : yield* workFields(orgId, viewer, list);
      if (fields !== null)
        out.push({
          id: list,
          list,
          fields: [...fields, ...specs],
          rows: [],
          add: register && addsEntries(viewer),
        });
      continue;
    }
    if (!(yield* sectionOnFor(orgId, list))) continue;
    if (list === "clients") {
      const access = yield* clientsAccess(orgId, viewer, narrow.owner).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(null)),
      );
      if (access === null) continue;
      out.push({
        id: list,
        list,
        fields: [
          ...(yield* fieldsFor(orgId, list, access.full, access.ownerLevel)),
          ...(access.full ? specs : []),
        ],
        rows: [],
        add: access.add,
      });
    } else {
      const seen = yield* dealsAccess(orgId, viewer).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(null)),
      );
      if (seen === null) continue;
      const fields = (yield* fieldsFor(orgId, list, true)).map((field) =>
        field.name === "value" && !seen.all
          ? { ...field, note: "only on the deals you look after" }
          : field,
      );
      out.push({ id: list, list, fields: [...fields, ...specs], rows: [], add: true });
    }
  }
  return { lists: out, me, zone };
});

// The source of a team copy cannot change when someone moves or removes its entry page.
const teamStarter = Effect.fn("KinSpaces.teamStarter")(function* (orgId: KinOrgId, space: string) {
  return space.startsWith("team-")
    ? ((yield* parsedAt(orgId, space, TEAM, 1))?.body ?? undefined)
    : undefined;
});

const homeOpenTo = Effect.fn("KinSpaces.homeOpenTo")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  space: string,
) {
  const starter = yield* teamStarter(orgId, space);
  return yield* spaceHomeOpenTo(orgId, viewer, space, starter);
});

/** Who is asking, as a person: their own session, or the person an agent's turn works for. */
export type SpaceCaller = {
  /** The shared turn that will receive the updated outline, if different from the asker. */
  readonly audience?: KinViewer;
  readonly people: ReadonlyArray<PersonIdentity>;
  readonly person: PersonIdentity;
  readonly operations: Operations.OperationCaller;
};

export const personCaller = (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  rpcTag: "kin.spaces.change" | "kin.spaces.shape",
): SpaceCaller | KinChatError => {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return notHere;
  return {
    people,
    person,
    operations: { orgId, actor: { kind: "person", personId: person.personId }, via: "rpc", rpcTag },
  };
};

/** The open, unarchived Space's revision, for an owner-level person; refused otherwise. */
export const checkSpaceOpen = Effect.fn("KinSpaces.checkSpaceOpen")(function* (person: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly space: string;
}) {
  const { orgId, personId, space } = person;
  const held = yield* current(orgId, space, personId);
  if (held.archived)
    return yield* new KinChatError({ reason: "not_allowed", message: "This Space is archived." });
  if (!(yield* homeOpenTo(orgId, { _tag: "ownerLevel" }, space))) return yield* notHere;
  return held.rev;
});

const viaOf = (via: string) =>
  via === "rpc"
    ? "screen"
    : via.startsWith("turn:")
      ? "chat"
      : via.startsWith("key:")
        ? "key"
        : via.startsWith("schedule:")
          ? "schedule"
          : via;

/** The fields of every list this viewer may read; any other list doesn't exist for them. */
const readableFields = Effect.fn("KinSpaces.readableFields")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const { lists } = yield* readLists(people, orgId, ["clients", "deals"], viewer);
  const available = new Map<KinSpaceList, LoadedList>(lists.map((one) => [one.list, one]));
  for (const list of workLists) {
    const fields = yield* workFields(orgId, viewer, list);
    if (fields) available.set(list, { list, id: list, fields, rows: [], add: false });
  }
  if (!viewer.keyed)
    for (const id of yield* teamLists(orgId)) {
      const list: KinSpaceRegister = `list:${id}`;
      const fields = kinSpaceRegisterId(list) && (yield* workFields(orgId, viewer, list));
      if (fields)
        available.set(list, { list, id: list, fields, rows: [], add: addsEntries(viewer) });
    }
  return available;
});

/** A revision's stored text and where its Undo goes, unparsed (rev 0: the starter). */
const rawAt = Effect.fn("KinSpaces.rawAt")(function* (
  orgId: KinOrgId,
  space: string,
  personId: Audience,
  rev: number,
) {
  if (rev === 0) return { json: null, undoTo: 0 };
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string | null; undoTo: number }>`SELECT body_json AS json,
      undo_to AS "undoTo" FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId} AND rev = ${rev}`;
  return row;
});

const refused = (
  rev: number,
  errors: ReadonlyArray<KinSpaceProblem>,
): Extract<KinSpaceShapeResult, { ok: false }> => ({ ok: false, rev, errors });

const archiveAllowed = Effect.fn("KinSpaces.archiveAllowed")(function* (
  person: PersonIdentity,
  team: boolean,
) {
  if (team && !(yield* ownerLevel(person.orgId, person.personId))) return yield* notHere;
});

export const retirement = Effect.fn("KinSpaces.retirement")(function* (
  person: PersonIdentity,
  space: string,
) {
  const { orgId, personId } = yield* personIn([person], person.orgId);
  const team = space.startsWith("team-");
  if (!team && !space.startsWith("mine-")) return yield* unknownSpace;
  yield* archiveAllowed(person, team);
  const now = yield* current(orgId, space, team ? TEAM : personId);
  if (!(yield* spaceOpenTo(person, yield* viewerFor([person], orgId), now)))
    return yield* unknownSpace;
  return {
    card: {
      question: `Archive “${now.body.name}”${team ? " for everyone" : ""}?`,
      detail: "Records stay. Restore from Spaces → Archived.",
      yes: "Archive space",
      no: "Keep space",
    },
    snapshot: {
      space,
      personId,
      rev: now.rev,
      name: now.body.name,
      archived: now.archived,
    },
  };
}, settled);

/**
 * A change to this person's own definition: ops applied whole or not at all, an Undo of their
 * last change, or a restore of any earlier revision (0: the starter). Ops made over an older
 * revision are applied to the latest when they still fit. Only this person's page changes.
 */
export const shape = Effect.fn("KinSpaces.shape")(function* (
  caller: SpaceCaller,
  input: KinSpaceShapeInput,
  authoring?: {
    readonly create?: string;
    readonly blank?: boolean;
    readonly icon?: KinSpaceIcon;
    readonly controlsOnly?: boolean;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* KinRefreshObserver;
  const { orgId, space } = input;
  const { personId } = yield* personIn([caller.person], orgId);
  const ops = yield* Operations.resolve();
  const team = input.team === true;
  const audience = team ? TEAM : personId;
  const creating = authoring?.create;
  if (authoring && (input.editor || input.create || input.archive === true || input.hiddenParts))
    return yield* notHere;
  if (
    creating !== undefined &&
    (input.field ||
      input.undo ||
      input.restore !== undefined ||
      !input.ops ||
      !space.startsWith(team ? "team-" : "mine-"))
  )
    return yield* notHere;
  if (
    (input.editor !== undefined ||
      input.field !== undefined ||
      input.create ||
      (input.archive !== undefined && !space.startsWith("mine-"))) &&
    !team
  )
    return yield* notHere;
  if (input.computed && (!input.ops || input.rev === undefined))
    return yield* invalid("Save formulas with a layout revision.");
  const cardTap =
    input.archive === true &&
    caller.operations.via.startsWith("card:") &&
    caller.operations.tappedBy === personId &&
    caller.operations.actor.kind === "person" &&
    caller.operations.actor.personId === personId &&
    (yield* CodingAgentCall) === undefined;
  if (
    team &&
    !authoring &&
    (caller.operations.actor.kind !== "person" ||
      (caller.operations.via !== "rpc" && !cardTap) ||
      caller.operations.actor.personId !== personId ||
      (!Object.hasOwn(KIN_SPACE_PRESETS, space) && !space.startsWith("team-")))
  )
    return yield* notHere;
  // Hiding home parts is the person's own tap on screen: never a model's, a key's or a schedule's.
  const screenPerson =
    caller.operations.actor.kind === "person" &&
    caller.operations.via === "rpc" &&
    caller.operations.actor.personId === personId &&
    (yield* CodingAgentCall) === undefined;
  if (
    input.archive !== undefined &&
    !screenPerson &&
    !cardTap &&
    !(authoring && input.archive === false)
  )
    return yield* notHere;
  if (
    input.register &&
    (!screenPerson ||
      !team ||
      authoring ||
      input.ops ||
      input.create ||
      input.editor ||
      input.field ||
      input.archive !== undefined ||
      input.hiddenParts ||
      input.undo ||
      input.restore !== undefined)
  )
    return yield* notHere;
  if (input.hiddenParts !== undefined && !screenPerson) return yield* notHere;
  const outcome = yield* ops.run("space.shape", caller.operations, {
    target: space,
    args: {
      space,
      ...(team ? { team: true } : {}),
      ...(input.create ? { create: input.create.id } : {}),
      ...(creating !== undefined ? { create: space } : {}),
      ...(input.register ? { list: input.register.list, registerRev: input.register.rev } : {}),
      ...(input.create?.list ? { list: input.create.list } : {}),
      ...(input.archive !== undefined ? { archive: input.archive } : {}),
      ...(input.editor ? { editor: input.editor } : {}),
      ...(input.field ? { field: input.field._tag } : {}),
      ...(input.ops === undefined ? {} : { ops: input.ops.map((one) => one.op) }),
      ...(input.hiddenParts === undefined ? {} : { hiddenParts: input.hiddenParts }),
      ...(input.undo === true ? { undo: true } : {}),
      ...(input.restore === undefined ? {} : { restore: input.restore }),
    },
    statusOf: (result: KinSpaceShapeResult) => (result.ok ? "ok" : "error"),
    errorOf: (result: KinSpaceShapeResult) =>
      result.ok ? null : result.errors.map((one) => one.code).join(","),
    execute: Effect.fn("KinSpaces.writeShape")(function* () {
      if (authoring) {
        const { actor, wakeupId, via } = caller.operations;
        if (
          actor.kind !== "agent" ||
          actor.personId !== personId ||
          !wakeupId ||
          via !== `turn:${wakeupId}` ||
          (yield* CodingAgentCall) !== undefined ||
          !(yield* chiefRequest({ orgId, agentId: actor.agentId, wakeupId }, personId))
        )
          return yield* notHere;
        if (team && !space.startsWith("team-") && !Object.hasOwn(KIN_SPACE_PRESETS, space))
          return yield* notHere;
      }
      // A Space's own dock flag is read only for Prospects (where prospects live); the bottom bar
      // is the separate `bar` call, so a dock change anywhere else would be saved and never seen.
      if (input.ops?.some((op) => op.op === "dock"))
        if (team || space !== "prospects")
          return yield* invalid(
            `That never changes the bottom bar${team ? ", which is personal" : ""}. For the bar, send only space and bar ("unpin", "pin" or "first").`,
          );
      yield* personIn([caller.person], orgId);
      if (team) {
        const rights = yield* teamRights(orgId, space, personId);
        if (input.editor && !rights.manage) return yield* notHere;
        if (!rights.edit)
          return yield* input.create || input.archive !== undefined || creating !== undefined
            ? notHere
            : editorOnly;
        if (input.editor && input.editor.rev !== rights.editorRev)
          return refused(input.rev ?? 0, [
            { code: "stale", message: "The editor list changed. Check it before trying again." },
          ]);
      }
      const viewer = yield* viewerFor(caller.people, orgId);
      // A blank Space has no stored home until its first revision is written.
      if (team && creating === undefined) {
        // An owner can still revoke an editor when the home is unavailable.
        if (input.editor?.grant !== false && !(yield* homeOpenTo(orgId, viewer, space)))
          return yield* notHere;
        if (caller.audience && !(yield* homeOpenTo(orgId, caller.audience, space)))
          return yield* notHere;
        if (
          input.editor?.grant &&
          !(yield* homeOpenTo(orgId, viewerOfPeople([input.editor.personId]), space))
        )
          return yield* notHere;
      }
      if (creating !== undefined) {
        if (team && !(yield* ownerLevel(orgId, personId))) return yield* notHere;
        const existing = yield* latest(orgId, space, audience);
        if (existing)
          return refused(existing.rev, [
            {
              code: "stale",
              message: "This Space already exists. Read it before making more changes.",
            },
          ]);
        const pattern = team ? "team-%" : "mine-%";
        const [size] = yield* sql<{
          n: number;
        }>`SELECT COUNT(DISTINCT space_id) AS n FROM kin_space_shapes
          WHERE org_id=${orgId} AND person_id=${audience} AND space_id LIKE ${pattern}`;
        if ((size?.n ?? 0) >= 50) return yield* invalid("There are already 50 custom Spaces here.");
      }
      const now =
        creating === undefined
          ? yield* current(orgId, space, audience).pipe(
              Effect.catchIf(
                (error) => !team && space.startsWith("team-") && error === unknownSpace,
                () => Effect.fail(notHere),
              ),
            )
          : {
              space,
              rev: 0,
              body: blankSpace(creating),
              stored: null,
              custom: [],
              archived: false,
            };
      if (!team && creating === undefined) {
        if (!(yield* spaceOpenTo(caller.person, viewer, now))) return yield* notHere;
        if (caller.audience && !(yield* spaceOpenTo(caller.person, caller.audience, now)))
          return yield* notHere;
      }
      if (authoring?.blank && input.rev !== now.rev)
        return refused(now.rev, [
          { code: "stale", message: "The layout changed. Read it before rebuilding." },
        ]);
      if ((team || input.archive !== undefined) && input.rev !== now.rev)
        return refused(now.rev, [
          { code: "stale", message: "The layout changed. Check it before trying again." },
        ]);
      if (input.create || input.archive !== undefined) {
        yield* archiveAllowed(caller.person, team);
        if (
          input.editor ||
          input.field ||
          input.ops ||
          input.hiddenParts ||
          input.undo ||
          input.restore !== undefined ||
          (input.create && input.archive !== undefined)
        )
          return yield* invalid("Save this change separately.");
        const added = input.create;
        const target = added?.id ?? space;
        if (team && !/^team-[a-z0-9]{16,32}$/.test(target)) return yield* notHere;
        const at = yield* Clock.currentTimeMillis;
        if (added) {
          if (!Object.hasOwn(KIN_SPACE_PRESETS, space)) return yield* notHere;
          if (
            added.template &&
            (added.list || (added.template === "pipeline" ? "prospects" : added.template) !== space)
          )
            return yield* invalid("Choose the matching starter for this template.");
          const [exists] =
            yield* sql`SELECT 1 FROM kin_space_shapes WHERE org_id = ${orgId} AND space_id = ${target} LIMIT 1`;
          if (exists) return yield* invalid("This space already exists.");
          const [size] = yield* sql<{
            n: number;
          }>`SELECT COUNT(DISTINCT space_id) AS n FROM kin_space_shapes
            WHERE org_id = ${orgId} AND person_id = ${TEAM} AND space_id LIKE 'team-%'`;
          if ((size?.n ?? 0) >= 50)
            return yield* invalid("This team already has 50 custom spaces.");
        } else if (!now.stored?.body) return yield* unknownSpace;
        // Over a team list, the space is that list's own pages, never the starter it began from.
        const fields =
          added?.list === undefined
            ? undefined
            : yield* registerFields(orgId, yield* viewerFor(caller.people, orgId), added.list);
        if (fields === null)
          return yield* invalid("Only a live list open to the team can become a team space.");
        const json = yield* encodeBody(
          added
            ? fields !== undefined && added.list !== undefined
              ? registerStarter(
                  added.name,
                  added.list,
                  fields.map((field) => field.name),
                )
              : {
                  ...(added.template ? SPACE_TEMPLATES[added.template] : KIN_SPACE_PRESETS[space]!),
                  name: added.name,
                }
            : {
                ...now.body,
                ...(team ? { custom: now.custom } : {}),
                ...(input.archive ? { archived: true as const } : {}),
              },
        );
        const rev = added ? 1 : now.rev + 1;
        const receipt = !team
          ? input.archive
            ? "Space archived"
            : "Space restored"
          : added
            ? "Team space created"
            : input.archive
              ? "Team space archived"
              : "Team space restored";
        yield* sql`INSERT INTO kin_space_shapes
          (org_id,space_id,person_id,rev,body_json,undo_to,set_by,via,set_at,why)
          VALUES (${orgId},${target},${audience},${rev},${json},${added ? 0 : now.rev},${"person:" + personId},${caller.operations.via},${at},${receipt})`;
        yield* refresh.touch(orgId, "shell");
        return { ok: true as const, rev, receipt };
      }
      if (now.archived) return yield* notHere;
      if (input.register) {
        const { list, rev, computed, actions, lookups, children, rollups } = input.register;
        if (!(yield* ownerLevel(orgId, personId)) || !kinSpaceListsRead(now.body).includes(list))
          return yield* notHere;
        const def = yield* resolveCustomRegister(orgId, viewer, list);
        if (!def) return yield* notHere;
        if (def.rev !== rev) return yield* invalid("This list changed. Open it again.");
        const next = {
          ...def,
          computed: computed ?? def.computed,
          actions: actions ?? def.actions,
          lookups: lookups ?? def.lookups,
          children: children ?? def.children,
          rollups: rollups ?? def.rollups,
        };
        const problem = checkFeatures(next);
        if (problem) return yield* problem;
        const [updated] =
          yield* sql`UPDATE kin_registers SET definition_json=${yield* encodeDefinition(next)}, rev=rev+1
          WHERE org_id=${orgId} AND register_id=${def.id} AND rev=${rev} RETURNING rev`;
        if (!updated) return yield* invalid("This list changed. Open it again.");
        yield* refresh.touch(orgId, "workLists");
        return { ok: true as const, rev: now.rev, receipt: "List settings updated" };
      }
      if (input.editor !== undefined) {
        if (
          input.field ||
          input.ops !== undefined ||
          input.hiddenParts !== undefined ||
          input.restore !== undefined ||
          input.undo
        )
          return refused(now.rev, [
            { code: "bad_value", message: "Change editors separately from the layout." },
          ]);
        yield* setEditor(orgId, space, personId, input.editor.personId, input.editor.grant);
        yield* refresh.touch(orgId, "shell");
        return {
          ok: true as const,
          rev: now.rev,
          receipt: input.editor.grant ? "Editor added" : "Editor removed",
        };
      }
      const ownerParts =
        team &&
        viewer._tag !== "ownerLevel" &&
        kinSpaceHomeDefaults(space, now.body).kind === "money"
          ? kinSpaceHomeDefaults(space, now.body).hidden
          : null;
      const chosen = [
        input.field !== undefined,
        input.ops !== undefined,
        input.hiddenParts !== undefined,
        input.undo === true,
        input.restore !== undefined,
      ];
      if (chosen.filter(Boolean).length !== 1)
        return refused(now.rev, [
          { code: "bad_value", message: "Send exactly one of ops, hiddenParts, undo or restore." },
        ]);
      // Hidden parts replace the whole set, so they are refused unless made over the latest.
      if (
        input.ops === undefined &&
        (input.rev !== undefined || input.hiddenParts !== undefined) &&
        input.rev !== now.rev
      )
        return refused(now.rev, [
          {
            code: "stale",
            message: "This layout changed. Check the latest layout before trying again.",
            allowed: [String(now.rev)],
          },
        ]);
      let next: { body: KinSpaceBody | null; json: string | null; undoTo: number };
      let receipt: string;
      let keptNote: string | undefined;
      let addedField: KinSpaceCustomField | undefined;
      const fieldNameAt = (rev: number) => "xSpace" + viewHash(`${orgId}:${space}:${rev}`);
      let rebasedFrom: number | undefined;
      if (input.field) {
        const field = input.field;
        const list =
          field._tag === "add"
            ? field.list
            : now.custom.find((one) => one.name === field.name)?.list;
        if (!list || !kinSpaceListsRead(now.body).includes(list)) return yield* notHere;
        const available = yield* readableFields(caller.people, orgId, viewer);
        const builtIns = available.get(list)?.fields;
        if (!builtIns || builtIns.length < 2) return yield* notHere;
        const custom = editFields(now.custom, field, fieldNameAt(now.rev), builtIns);
        if (typeof custom === "string")
          return refused(now.rev, [{ code: "bad_value", message: custom }]);
        next = {
          body: now.body,
          json: yield* encodeBody({ ...now.body, custom }),
          undoTo: now.rev,
        };
        if (field._tag === "add") addedField = custom.at(-1);
        receipt = addedField
          ? `Added ${addedField.label} to ${now.body.name}`
          : "Team fields updated";
      } else if (input.ops !== undefined) {
        if (input.rev !== undefined && input.rev > now.rev)
          return refused(now.rev, [
            {
              code: "stale",
              message: `There is no rev ${input.rev} yet; the latest is ${now.rev}.`,
              allowed: [String(now.rev)],
            },
          ]);
        const readable = yield* readableFields(caller.people, orgId, viewer);
        const original = authoring?.blank
          ? blankSpace(now.body.name)
          : authoring
            ? composeHome(space, now.body)
            : now.body;
        if (input.computed && input.rev !== now.rev) return yield* invalid("This layout changed.");
        const base = input.computed ? { ...original, computed: input.computed } : original;
        const applied = applyOps(
          base,
          input.ops,
          (list) => {
            const fields = readable.get(list)?.fields;
            return fields && fields.length > 1
              ? computation(
                  [
                    ...fields,
                    ...customFor(now.custom, list).map((field) => customSpec(field, false)),
                  ],
                  base.computed?.filter((f) => f.list === list),
                ).fields
              : fields;
          },
          caller.operations.actor.kind === "agent" ? space : undefined,
        );
        if (!applied.ok)
          return refused(
            now.rev,
            input.rev !== undefined && input.rev < now.rev
              ? [
                  {
                    code: "stale",
                    message: `This layout changed since rev ${input.rev} (it is ${now.rev} now), and these changes no longer fit it.`,
                  },
                  ...applied.errors,
                ]
              : applied.errors,
          );
        if (input.rev !== undefined && input.rev < now.rev) rebasedFrom = input.rev;
        if (applied.kept?.length) keptNote = applied.kept.join("; ");
        const icon = authoring?.icon ?? now.body.icon;
        let nextBody = icon ? { ...applied.body, icon } : applied.body;
        if (authoring && !nextBody.pages.some((page) => !page.param))
          return refused(now.rev, [
            { code: "bad_value", message: "Keep a home page without a record parameter." },
          ]);
        const homeEntriesOf = (body: KinSpaceBody) =>
          body.pages.find((page) => !page.param)?.blocks.find((block) => block.id === "entries");
        const nextEntries = homeEntriesOf(applied.body);
        // Restoring an agent-hidden entries block from the screen unhides it in one click.
        if (
          screenPerson &&
          kinSpaceHomeDefaults(space, now.body).kind !== null &&
          homeEntriesOf(now.body)?.hidden === true &&
          nextEntries !== undefined &&
          nextEntries.hidden !== true
        ) {
          nextBody = {
            ...applied.body,
            hiddenParts: (applied.body.hiddenParts ?? []).filter((part) => part !== "entries"),
          };
        }
        // A field id belongs to its creation revision. Only its immediate placement by the
        // same Chief turn shares the undo target; another editor or turn keeps a separate undo.
        const added = now.custom.at(-1);
        const placing =
          team &&
          authoring &&
          now.stored?.via === caller.operations.via &&
          added?.name === fieldNameAt(now.rev - 1) &&
          kinSpaceBlocks(nextBody).some(
            (block) =>
              block.type === "list" &&
              block.source.list === added.list &&
              block.columns.includes(added.name),
          );
        next = {
          body: nextBody,
          json: yield* encodeBody(
            team && now.custom.length ? { ...nextBody, custom: now.custom } : nextBody,
          ),
          undoTo: placing ? now.stored!.undoTo : now.rev,
        };
        const baseReceipt =
          input.why ??
          (creating !== undefined
            ? `Created ${nextBody.name} in All spaces`
            : authoring?.blank
              ? "Space rebuilt"
              : describeOps(base, input.ops));
        receipt = keptNote ? `${baseReceipt} (${keptNote})` : baseReceipt;
      } else if (input.hiddenParts !== undefined) {
        const hide = new Set(input.hiddenParts);
        // An editor's toggles never reach the owner's Money parts: each stays as the team has it.
        if (ownerParts !== null)
          for (const part of KIN_SPACE_MONEY_OWNER_PARTS)
            if (ownerParts.has(part)) hide.add(part);
            else hide.delete(part);
        // An empty set is kept: it shows every part, where none set means the starter's defaults.
        const body: KinSpaceBody = {
          ...now.body,
          hiddenParts: KIN_SPACE_HOME_PARTS.filter((part) => hide.has(part)),
        };
        next = {
          body,
          json: yield* encodeBody(
            team && now.custom.length ? { ...body, custom: now.custom } : body,
          ),
          undoTo: now.rev,
        };
        receipt = input.why ?? "Home updated";
      } else if (input.undo === true) {
        if (now.stored === null)
          return refused(now.rev, [
            { code: "bad_value", message: "There is nothing to undo; this is the starter layout." },
          ]);
        // Restoration repeats the previous layout. Undo skips both the copy and the
        // archived revision so it never archives a Space.
        const visited = new Set<number>([now.rev]);
        let stepRev = now.stored.undoTo;
        let back = yield* rawAt(orgId, space, audience, stepRev);
        while (back !== undefined && stepRev > 0 && !visited.has(stepRev)) {
          visited.add(stepRev);
          if (back.json !== now.stored.json && !parsedOf(back.json).archived) break;
          stepRev = back.undoTo;
          back = yield* rawAt(orgId, space, audience, stepRev);
        }
        const landed = parsedOf(back?.json ?? null);
        next = {
          body: landed.body,
          json: landed.body === null ? null : landed.json,
          undoTo: back?.undoTo ?? 0,
        };
        receipt = input.why ?? "Last change undone";
      } else {
        const rev = input.restore ?? 0;
        const back = yield* rawAt(orgId, space, audience, rev);
        if (back === undefined || rev > now.rev)
          return refused(now.rev, [
            {
              code: "bad_value",
              message: `There is no rev ${rev} to go back to.`,
              allowed: Array.from({ length: now.rev + 1 }, (_, index) => String(index)),
            },
          ]);
        const landed = parsedOf(back.json);
        next = {
          body: landed.body,
          json: landed.body === null ? null : landed.json,
          undoTo: now.rev,
        };
        receipt = input.why ?? (rev === 0 ? "Back to the starter layout" : `Back to rev ${rev}`);
      }
      // A private Space has no inherited revision. Resetting it clears its layout, not its identity.
      if (next.body === null && space.startsWith("mine-")) {
        const body = {
          ...blankSpace(now.body.name),
          ...(now.body.icon ? { icon: now.body.icon } : {}),
        };
        next = { ...next, body, json: yield* encodeBody(body) };
      }
      const landedBody =
        next.body ??
        (Object.hasOwn(KIN_SPACE_PRESETS, space) ? KIN_SPACE_PRESETS[space] : undefined);
      if (landedBody) {
        const slots = nativeSlots(landedBody).filter(
          (slot) => kinSpaceIsHomeSlot(slot) || kinSpaceIsRecordSlot(slot),
        );
        if (slots.length || now.body.composed || landedBody.composed) {
          if (!authoring && input.ops && slots.length) {
            const held = new Map(kinSpaceBlocks(now.body).map((block) => [block.id, block]));
            for (const block of kinSpaceBlocks(landedBody)) {
              if (
                block.type !== "slot" ||
                !(kinSpaceIsHomeSlot(block.slot) || kinSpaceIsRecordSlot(block.slot))
              )
                continue;
              const prior = held.get(block.id);
              if (prior?.type !== "slot" || prior.slot !== block.slot) return yield* notHere;
            }
          }
          if (
            team &&
            viewer._tag !== "ownerLevel" &&
            !NodeUtil.isDeepStrictEqual(
              protectedSlots(composeHome(space, now.body)),
              protectedSlots(composeHome(space, landedBody)),
            )
          )
            return yield* notHere;
          const offered = yield* allowedSlots(orgId, viewer, slots);
          const old = new Set(nativeSlots(composeHome(space, now.body)));
          if (slots.some((slot) => !offered.has(slot) && !old.has(slot))) return yield* notHere;
        }
      }
      if (authoring && input.ops && landedBody) {
        const quality = chiefLayoutProblems({
          before: authoring.blank ? blankSpace(now.body.name) : composeHome(space, now.body),
          after: landedBody,
          ops: input.ops,
          creating: creating !== undefined,
          blank: authoring.blank === true,
          controlsOnly: authoring.controlsOnly === true,
        });
        if (quality.length) return refused(now.rev, quality);
      }
      if (ownerParts !== null && !landedBody?.composed && landedBody !== undefined) {
        const after = kinSpaceHomeDefaults(space, landedBody).hidden;
        if (KIN_SPACE_MONEY_OWNER_PARTS.some((part) => ownerParts.has(part) !== after.has(part)))
          return yield* new KinChatError({
            reason: "not_allowed",
            message: "Only an owner can show or hide the bank, recent money and partners here.",
          });
      }
      if (space.startsWith("mine-") && parsedOf(next.json).archived)
        return yield* invalid("Use Archive space to archive it.");
      if (team && space.startsWith("team-") && (next.body === null || parsedOf(next.json).archived))
        return yield* invalid("Only an owner can archive a team space.");
      if (team && (input.undo || input.restore !== undefined)) {
        // Older revisions predate some fields. Retire those keys instead of orphaning saved values.
        const landed = parsedOf(next.json);
        const missing = now.custom.filter(
          (field) => !landed.custom.some((old) => old.name === field.name),
        );
        const restored = [
          ...landed.custom,
          ...missing.map((field) => ({ ...field, retired: true as const })),
        ];
        if (missing.length) {
          const body = next.body ?? KIN_SPACE_PRESETS[space]!;
          next = { ...next, body, json: yield* encodeBody({ ...body, custom: restored }) };
        }
        // A rollback must not change a field the editor couldn't edit directly.
        const changed = restored.filter(
          (field) => !now.custom.some((old) => NodeUtil.isDeepStrictEqual(field, old)),
        );
        if (changed.length) {
          const available = yield* readableFields(caller.people, orgId, viewer);
          if (changed.some((field) => (available.get(field.list)?.fields.length ?? 0) < 2))
            return yield* notHere;
        }
      }
      const at = yield* Clock.currentTimeMillis;
      // Skip writing an identical layout revision so no-op changes do not bloat history.
      // For starter (null), compare raw stored body_json so corrupted rows still clear on restore 0.
      const alreadyCleanStarter = now.stored === null || now.stored.json === null;
      const unchanged =
        next.body === null
          ? alreadyCleanStarter
          : next.json ===
            (now.stored?.body != null ? now.stored.json : yield* encodeBody(now.body));
      // Bringing a starter in that waits for its first record (`starterWaits`) keeps it the
      // starter, and is a change: it is what puts the space in their dock.
      const bringsIn =
        unchanged &&
        now.stored === null &&
        input.ops?.some((one) => one.op === "dock" && one.show) === true &&
        (yield* starterWaits(caller.people, orgId, space, 0));
      const bodyJson = bringsIn ? null : next.json;
      if (unchanged && !bringsIn && creating === undefined) {
        return {
          ok: true as const,
          rev: now.rev,
          receipt: keptNote ? `No change (${keptNote})` : "No change",
          ...(rebasedFrom === undefined ? {} : { rebasedFrom }),
        };
      }
      const rev = now.rev + 1;
      const actor = caller.operations.actor;
      yield* sql`INSERT INTO kin_space_shapes
          (org_id, space_id, person_id, rev, body_json, undo_to, set_by, via, set_at, why)
        VALUES (${orgId}, ${space}, ${audience}, ${rev}, ${bodyJson}, ${next.undoTo},
          ${actor.kind === "agent" ? `agent:${actor.agentId}` : `person:${personId}`},
          ${caller.operations.via}, ${at}, ${input.why ?? receipt})`;

      yield* refresh.touch(orgId, "shell");
      return {
        ok: true as const,
        rev,
        receipt,
        ...(addedField ? { addedField } : {}),
        ...(rebasedFrom === undefined ? {} : { rebasedFrom }),
      };
    }),
  });
  const result: KinSpaceShapeResult = outcome.value;
  return result;
}, settled);

/** How many of a person's changes to a space one read carries; `before` reads on from there. */
const HISTORY_PAGE = 5;

/**
 * A person's changes to a space before rev `before` (else their latest), newest first, as their
 * history and receipts show them, with the rev to read the next page before when there is one.
 */
const historyOf = Effect.fn("KinSpaces.history")(function* (
  orgId: KinOrgId,
  space: string,
  personId: Audience,
  before?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    rev: number;
    setBy: string;
    via: string;
    why: string | null;
    at: number;
  }>`SELECT rev, set_by AS "setBy", via, why, set_at AS at FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId}
      AND rev < ${before ?? Number.MAX_SAFE_INTEGER}
    ORDER BY rev DESC LIMIT ${HISTORY_PAGE + 1}`;
  const page = rows.slice(0, HISTORY_PAGE);
  const next = rows.length > HISTORY_PAGE ? page.at(-1)?.rev : undefined;
  if (page.length === 0) return { notes: [], next };
  const names = yield* toolNamesOf(orgId, null);
  const notes = page.map((row): KinSpaceChangeNote => {
    const agent = row.setBy.startsWith("agent:");
    return {
      rev: row.rev,
      by: agent ? (names.agents.get(row.setBy.slice(6)) ?? "your agent") : "you",
      agent,
      via: viaOf(row.via),
      why: personId === TEAM ? null : row.why,
      at: isoOf(row.at),
    };
  });
  return { notes, next };
});

/** The asking person's changes to a space before rev `before`, a page at a time. */
export const history = Effect.fn("KinSpaces.historyPage")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput & { readonly before: number },
) {
  const person = yield* personIn(people, input.orgId);
  const viewer = yield* viewerFor(people, input.orgId);
  const held = yield* current(input.orgId, input.space, person.personId);
  if (!(yield* spaceOpenTo(person, viewer, held))) return yield* unknownSpace;
  return yield* historyOf(input.orgId, input.space, person.personId, input.before);
}, settled);

// Filter only projected values. Never reuse the filtered array or its keys for an
// unfiltered read, and never filter the 50-row transport page instead of the source.
function focusedList(
  list: LoadedList,
  focus: KinSpaceFocus | undefined,
  context: KinSpaceContext,
  names?: ToolNames,
): LoadedList {
  if (!focus || focus.list !== list.list) return list;
  const query = focus.query?.trim().toLowerCase();
  const fields = new Map(list.fields.map((field) => [field.name, field]));
  const valid = focus.where?.every(({ field }) => fields.has(field)) ?? true;
  const rows = valid
    ? kinSpaceSourceRows(
        { list: list.list, where: focus.where },
        list.fields,
        list.rows,
        context,
      ).filter((row) => {
        if (focus.mine && kinSpaceValueKey(row.values.owner) !== context.me) return false;
        if (!query || row.key.toLowerCase().includes(query)) return true;
        return list.fields.some((field) => {
          const value = row.values[field.name];
          const key = kinSpaceValueKey(value);
          if (!key) return false;
          if (field.kind === "person") {
            const name = key.startsWith("person:")
              ? names?.people.get(key.slice(7))
              : key.startsWith("agent:")
                ? names?.agents.get(key.slice(6))
                : undefined;
            return name?.toLowerCase().includes(query) === true;
          }
          if (
            value &&
            typeof value === "object" &&
            "title" in value &&
            value.title.toLowerCase().includes(query)
          )
            return true;
          const text = field.options?.find((option) => option.id === key)?.name ?? key;
          return text.toLowerCase().includes(query);
        });
      })
    : [];
  return {
    ...list,
    id: list.id + ":" + viewHash(JSON.stringify(focus)),
    rows,
    keys: new Set(rows.map((row) => row.key)),
  };
}

const sourceRowsCached = (
  cache: ViewerCache,
  source: KinSpaceSource,
  list: LoadedList,
  context: KinSpaceContext,
  needSort: boolean,
  group?: string,
): ReadonlyArray<KinSpaceRow> => {
  const linked = group?.includes(".") ? group : undefined;
  const filterKey = JSON.stringify({
    list: list.id,
    linked,
    where: source.where ?? [],
    param: context.param ?? null,
    zone: context.zone ?? null,
    day: kinSpaceDayIn(context.zone)(context.now),
  });
  let filtered = cache.filtered.get(filterKey);
  if (filtered === undefined) {
    filtered = kinSpaceSourceRows(
      { list: source.list, where: source.where },
      list.fields,
      linked ? list.rows.filter((row) => Object.hasOwn(row.values, linked)) : list.rows,
      context,
    );
    putLru(cache.filtered, filterKey, filtered, CACHE_MAX_QUERIES);
  }
  if (!needSort || source.sort === undefined) return filtered;
  const sortKey = `${filterKey}:${source.sort.field}:${source.sort.dir ?? "asc"}`;
  let sorted = cache.sorted.get(sortKey);
  if (sorted === undefined) {
    sorted = kinSpaceSourceRows(
      { list: source.list, sort: source.sort },
      list.fields,
      filtered,
      context,
    );
    putLru(cache.sorted, sortKey, sorted, CACHE_MAX_QUERIES);
  }
  return sorted;
};

const missingCounts = (
  rows: ReadonlyArray<KinSpaceRow>,
  fields: ReadonlyArray<string | undefined>,
): ReadonlyArray<KinSpaceMissingCount> | undefined => {
  const wanted = [...new Set(fields.filter((one): one is string => one !== undefined))];
  if (wanted.length === 0) return undefined;
  const counts: Array<KinSpaceMissingCount> = [];
  for (const field of wanted) {
    let missing = 0;
    for (const row of rows) if (kinSpaceValueKey(row.values[field]) === null) missing += 1;
    if (missing > 0) counts.push({ field, count: missing });
  }
  return counts.length > 0 ? counts : undefined;
};

const hasHiddenValue = (row: KinSpaceRow, columns: ReadonlyArray<string>): boolean =>
  columns.some((key) => {
    const value = row.values[key];
    return value !== undefined && value !== null && value !== "";
  });

const usedHiddenFields = (
  list: LoadedList,
  fields: ReadonlyArray<string | undefined>,
): ReadonlyArray<string> => {
  if (list.hiddenColumns === undefined || list.hiddenColumns.length === 0) return [];
  const hidden = new Set(list.hiddenColumns);
  const used: Array<string> = [];
  for (const field of fields) {
    if (field !== undefined && hidden.has(field) && !used.includes(field)) used.push(field);
  }
  return used;
};

const partSensitive = (
  list: LoadedList,
  kept: ReadonlyArray<KinSpaceRow>,
  source: KinSpaceSource,
  fields: ReadonlyArray<string | undefined>,
): boolean => {
  if (kept.some((row) => row.sensitive === true)) return true;
  if (list.hiddenColumns === undefined || list.hiddenColumns.length === 0) return false;
  const whereHidden = usedHiddenFields(list, source.where?.map((clause) => clause.field) ?? []);
  if (whereHidden.length > 0 && list.rows.some((row) => hasHiddenValue(row, whereHidden)))
    return true;
  const used = usedHiddenFields(list, [...fields, source.sort?.field]);
  return used.length > 0 && kept.some((row) => hasHiddenValue(row, used));
};

const summariesForPages = Effect.fn("KinSpaces.summariesForPages")(function* (
  pages: ReadonlyArray<{ readonly page: KinSpacePage; readonly param?: string }>,
  lists: ReadonlyArray<LoadedList>,
  cache: ViewerCache,
  base: KinSpaceContext,
  forOutline = false,
  focused: ReadonlyArray<LoadedList> = lists,
) {
  const listByName = new Map(lists.map((one) => [one.list, one] as const));
  const out: Array<KinSpaceBlockSummary> = [];
  let hasSensitive = false;
  const bucketOf = (list: LoadedList, kept: ReadonlyArray<KinSpaceRow>, along?: string) =>
    along !== undefined && list.fields.find((field) => field.name === along)?.kind === "date"
      ? kinSpaceDateBucket(kept, along)
      : undefined;
  for (const { page, param } of pages) {
    const context = { ...base, ...(param === undefined ? {} : { param }) };
    const stack: Array<KinSpaceBlock> = [];
    for (let i = page.blocks.length - 1; i >= 0; i -= 1) stack.push(page.blocks[i]!);
    while (stack.length > 0) {
      const block = stack.pop()!;
      if (block.hidden === true) continue;
      if (block.type === "container") {
        for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]!);
        continue;
      }
      // Yield between blocks so a large page does not stall other requests on the event loop.
      yield* Effect.yieldNow;
      if (block.type === "list") {
        const list = focused.find((one) => one.list === block.source.list);
        if (list === undefined) continue;
        const kept = sourceRowsCached(cache, block.source, list, context, true, block.groupBy);
        const groupBy =
          block.layout === "board"
            ? (block.groupBy ?? list.fields.find(kinSpaceFits.group)?.name)
            : block.groupBy;
        if (
          !hasSensitive &&
          partSensitive(list, kept, block.source, [
            ...block.columns,
            block.total,
            groupBy,
            block.layout === "calendar" ? block.dateField : undefined,
          ])
        )
          hasSensitive = true;
        const sumField = block.total;
        const currency =
          sumField === undefined ? null : kinSpaceCurrencyOf({ op: "sum", field: sumField }, kept);
        const sums =
          sumField === undefined
            ? undefined
            : kinSpaceAggregate({ op: "sum", field: sumField }, kept, currency);
        const unseen =
          sumField !== undefined &&
          kept.length > 0 &&
          kept.every((row) => kinSpaceValueKey(row.values[sumField]) === null);
        const groups =
          groupBy === undefined
            ? undefined
            : kinSpaceGroups(block.source, list.fields, kept, groupBy, context).map((group) => {
                const groupUnseen =
                  sumField !== undefined &&
                  group.rows.length > 0 &&
                  group.rows.every((row) => kinSpaceValueKey(row.values[sumField]) === null);
                return {
                  value: group.value,
                  count: group.rows.length,
                  ...(sumField === undefined
                    ? {}
                    : {
                        sums: kinSpaceAggregate(
                          { op: "sum", field: sumField },
                          group.rows,
                          currency,
                        ),
                      }),
                  ...(groupUnseen ? { unseen: true as const } : {}),
                  ...(forOutline && group.rows.length > 0
                    ? { sampleRows: group.rows.slice(0, OUTLINE_SAMPLE) }
                    : {}),
                };
              });
        const missing = forOutline
          ? missingCounts(kept, [
              block.total,
              block.layout === "calendar" ? block.dateField : undefined,
              block.layout === "board" ? groupBy : undefined,
            ])
          : undefined;
        const bucket = bucketOf(list, kept, groupBy);
        out.push({
          id: block.id,
          count: list.page?.total ?? kept.length,
          ...(sums === undefined ? {} : { sums }),
          ...(sumField === undefined ? {} : { currency }),
          ...(unseen ? { unseen: true as const } : {}),
          ...(groups === undefined ? {} : { groups }),
          ...(bucket === undefined ? {} : { bucket }),
          ...(forOutline && kept.length > 0 ? { sampleRows: kept.slice(0, OUTLINE_SAMPLE) } : {}),
          ...(missing === undefined ? {} : { missing }),
        });
      } else if (block.type === "figure" || block.type === "chart") {
        const list = listByName.get(block.source.list);
        if (list === undefined) continue;
        const kept = sourceRowsCached(
          cache,
          block.source,
          list,
          context,
          false,
          block.type === "chart" ? block.axis : block.groupBy,
        );
        const sumField = block.agg.op === "sum" ? block.agg.field : undefined;
        const along = block.type === "chart" ? block.axis : block.groupBy;
        if (!hasSensitive && partSensitive(list, kept, block.source, [sumField, along]))
          hasSensitive = true;
        const currency = kinSpaceCurrencyOf(block.agg, kept);
        const sums = kinSpaceAggregate(block.agg, kept, currency);
        const unseen =
          sumField !== undefined &&
          kept.length > 0 &&
          kept.every((row) => kinSpaceValueKey(row.values[sumField]) === null);
        const groups =
          along === undefined
            ? undefined
            : kinSpaceGroups(block.source, list.fields, kept, along, context).map((group) => {
                const groupUnseen =
                  sumField !== undefined &&
                  group.rows.length > 0 &&
                  group.rows.every((row) => kinSpaceValueKey(row.values[sumField]) === null);
                return {
                  value: group.value,
                  count: group.rows.length,
                  sums: kinSpaceAggregate(block.agg, group.rows, currency),
                  ...(groupUnseen ? { unseen: true as const } : {}),
                };
              });
        const missing = forOutline ? missingCounts(kept, [sumField]) : undefined;
        const bucket = bucketOf(list, kept, along);
        out.push({
          id: block.id,
          count: kept.length,
          sums,
          currency,
          ...(unseen ? { unseen: true as const } : {}),
          ...(groups === undefined ? {} : { groups }),
          ...(bucket === undefined ? {} : { bucket }),
          ...(missing === undefined ? {} : { missing }),
        });
      }
    }
  }
  return { summaries: out, hasSensitive };
});

function pageableWorkList(block: KinSpaceBlock) {
  if (
    block.type !== "list" ||
    (block.layout !== "rows" && block.layout !== "table") ||
    block.groupBy ||
    block.total
  )
    return false;
  const { params, sort, where = [], list: source } = block.source;
  if (params || sort?.field !== "updated" || sort.dir !== "desc") return false;
  if (source === "invoices") return where.length === 0;
  const filter = where[0];
  return (
    (source === "work" || source === "projects" || kinSpaceRegisterId(source) !== null) &&
    where.length === 1 &&
    filter?.field === "state" &&
    filter.op === "not" &&
    filter.value === "done"
  );
}

/** Layout, field or name edits alone must not turn a paged list into a full-register read. */
function pageWork(body: KinSpaceBody) {
  const blocks = kinSpaceBlocks(body);
  const list = blocks.find((block) => block.type === "list");
  if (
    !list ||
    !pageableWorkList(list) ||
    blocks.some(
      (block) => block !== list && (block.type !== "record" || block.list !== list.source.list),
    )
  )
    return false;
  return true;
}

function isHomeOnly(space: string, body: KinSpaceBody): boolean {
  const homePages = body.pages.filter((page) => page.param === undefined);
  if (body.composed) {
    const pending = homePages.flatMap((page) => page.blocks);
    while (pending.length) {
      const block = pending.pop()!;
      if (block.hidden) continue;
      if (block.type === "container") {
        for (const child of block.blocks) pending.push(child);
      } else if (block.type !== "slot" || !kinSpaceIsHomeSlot(block.slot)) return false;
    }
    return true;
  }
  if (homePages.length !== 1) return false;
  const { kind, hidden } = kinSpaceHomeDefaults(space, body);
  if (kind === null || !hidden.has("entries")) return false;
  const visible = homePages[0]!.blocks.filter((block) => block.hidden !== true);
  return visible.length === 1 && kinSpaceIsStarterEntries(kind, visible[0]);
}

type DataBlock = Extract<KinSpaceBlock, { source: KinSpaceSource }>;

// A private column can be left out. Dropping a filter, axis or ordering instead would
// silently change which rows the part shows. Withhold that part, including its rows.
function visibleDataBlock(block: DataBlock, list: LoadedList | undefined): DataBlock | null {
  const { source } = block;
  if (!isSpaceRegister(source.list)) return block;
  if (!list) return null;
  const fields = new Set(list.fields.map((field) => field.name));
  if (
    source.where?.some(({ field }) => !fields.has(field)) ||
    (source.sort && !fields.has(source.sort.field)) ||
    ("groupBy" in block && block.groupBy && !fields.has(block.groupBy)) ||
    (block.type === "chart" && !fields.has(block.axis)) ||
    ("agg" in block && block.agg.op === "sum" && !fields.has(block.agg.field))
  )
    return null;
  if (block.type !== "list") return block;
  if (block.layout === "calendar" && !fields.has(block.dateField)) return null;
  const { total, ...rest } = block;
  const columns = block.columns.filter((name) => fields.has(name));
  return {
    ...rest,
    columns: columns.length ? columns : ["title"],
    ...(total && fields.has(total) ? { total } : {}),
  };
}

function actionVisible(
  item: Extract<KinSpaceBlock, { type: "actions" }>["items"][number],
  byList: ReadonlyMap<KinSpaceList, LoadedList>,
) {
  if (!isSpaceRegister(item.list)) return true;
  const fields = byList.get(item.list)?.fields;
  return [...item.ask, ...Object.keys(item.set ?? {})].every((name) =>
    fields?.some((field) => field.name === name),
  );
}

function visibleRegisterBody(body: KinSpaceBody, lists: ReadonlyArray<LoadedList>): KinSpaceBody {
  const byList = new Map(lists.map((list) => [list.list, list]));
  return projectBlocks(body, (block) => {
    if ("source" in block) {
      const data = visibleDataBlock(block, byList.get(block.source.list));
      return data ?? undefined;
    }
    if (block.type === "actions") {
      const items = block.items.filter((item) => actionVisible(item, byList));
      return items.length ? { ...block, items } : undefined;
    }
    if (block.type !== "record" || !isSpaceRegister(block.list)) return block;
    const list = byList.get(block.list);
    if (!list) return undefined;
    const fields = block.fields.filter((name) => list.fields.some((field) => field.name === name));
    return { ...block, fields: fields.length ? fields : ["title"] };
  });
}

// Detail pages need a key from elsewhere. A hidden container hides every child.
function homeParts(space: string, body: KinSpaceBody) {
  return composeHome(space, body).pages.flatMap((page) =>
    page.param ? [] : kinSpaceVisibleBlocks(page.blocks),
  );
}

const partReach = Effect.fn("KinSpaces.partReach")(function* (
  person: PersonIdentity,
  viewer: KinViewer,
  parts: readonly KinSpaceBlock[],
) {
  const slots = new Set<KinSpaceSlotName>();
  const sources = new Set<KinSpaceList>();
  for (const block of parts) {
    if (block.type === "slot" && kinSpaceSlotKnown(block.slot)) slots.add(block.slot);
    if ("source" in block) sources.add(block.source.list);
    if (block.type === "actions") for (const item of block.items) sources.add(item.list);
  }
  const allowed = yield* allowedSlots(person.orgId, viewer, [...slots]);
  const lists = sources.size
    ? (yield* readListFields(person, person.orgId, [...sources], viewer)).lists
    : [];
  return { allowed, readable: new Map(lists.map((list) => [list.list, list])) };
});

const checkTeamParts = (space: string, viewer: KinViewer) =>
  space.startsWith("team-") && (viewer._tag !== "ownerLevel" || viewer.keyed);

const spaceOpenTo = Effect.fn("KinSpaces.spaceOpenTo")(function* (
  person: PersonIdentity,
  viewer: KinViewer,
  { space, body }: { space: string; body: KinSpaceBody },
  directory?: {
    parts: readonly KinSpaceBlock[];
    reach: Effect.Success<ReturnType<typeof partReach>>;
  },
) {
  if (!(yield* homeOpenTo(person.orgId, viewer, space))) return false;
  if (!directory && !checkTeamParts(space, viewer)) return true;
  const parts = directory?.parts ?? homeParts(space, body);
  const { allowed, readable } = directory?.reach ?? (yield* partReach(person, viewer, parts));
  return parts.some((block) => {
    if (block.type === "slot") return kinSpaceSlotKnown(block.slot) && allowed.has(block.slot);
    if ("source" in block) {
      const list = readable.get(block.source.list);
      return list && visibleDataBlock(block, list) !== null;
    }
    if (block.type !== "actions") return false;
    return block.items.some(
      (item) => readable.get(item.list)?.add && actionVisible(item, readable),
    );
  });
});

/** Full view build including whether any counted row is confidential across all pages. */
export const viewWithMeta = Effect.fn("KinSpaces.viewWithMeta")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput,
  viewer: KinViewer,
  forOutline = false,
  authoring?: { readonly team?: boolean; readonly before?: number },
) {
  const { orgId } = input;
  const person = yield* personIn(people, orgId);
  const audience = authoring?.team ? TEAM : person.personId;
  if (authoring?.team && !(yield* teamRights(orgId, input.space, person.personId)).edit)
    return yield* editorReadsOnly;
  const now$ = yield* current(orgId, input.space, audience);
  if (authoring?.team && now$.archived && !(yield* ownerLevel(orgId, person.personId)))
    return yield* unknownSpace;
  const { body, rev, from, bodyHash } = now$;
  // A granted editor can repair an empty team layout. The copied home's own gate still applies.
  const open = authoring?.team
    ? yield* homeOpenTo(orgId, viewer, input.space)
    : yield* spaceOpenTo(person, viewer, now$);
  if (!open) return yield* unknownSpace;
  if (input.homeOnly && input.space === "prospects" && !(yield* viewerSeesClients(orgId, viewer)))
    return yield* unknownSpace;
  const openedPage =
    input.openPage !== undefined && input.openKey !== undefined
      ? body.pages.find((page) => page.id === input.openPage && page.param === "key")
      : undefined;
  // The record and deal parts the opened page shows, in order; hidden ones and their contents never.
  const openedParts: Array<KinSpaceBlock> = [];
  const stack: Array<KinSpaceBlock> = [];
  for (let i = (openedPage?.blocks.length ?? 0) - 1; i >= 0; i -= 1)
    stack.push(openedPage!.blocks[i]!);
  while (stack.length > 0) {
    const block = stack.pop()!;
    if (block.hidden === true) continue;
    if (block.type === "container") {
      for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]!);
    } else if (block.type === "record" || (block.type === "slot" && block.slot === "deal"))
      openedParts.push(block);
  }
  const { lists: walked, byId } = walkOf(now$);
  // Fields alone read only the lists the opened page shows, and of a work list only the opened row.
  const fieldsOnly = input.fieldsOnly === true && !forOutline;
  const homeOnly =
    input.homeOnly === true &&
    !forOutline &&
    !fieldsOnly &&
    openedPage === undefined &&
    isHomeOnly(input.space, body);
  const partLists = new Set(
    openedParts.flatMap((block) =>
      block.type === "record"
        ? [block.list]
        : customFor(now$.custom, "deals").length
          ? ["deals" as const]
          : [],
    ),
  );
  // Only the screen's row reads use this projection. Editing, links and access checks still
  // use the full layout, including field definitions for parts the viewer can show again.
  const shown =
    !forOutline && !homeOnly && !fieldsOnly && byId.values().some((block) => block.hidden)
      ? projectBlocks(body, (block) => (block.hidden ? undefined : block))
      : body;
  const sources = shown === body ? walked : kinSpaceListsRead(shown);
  const visibleLists = sources === walked ? null : new Set(sources);
  const names = yield* toolNamesOf(orgId, null);
  const loaded = homeOnly
    ? {
        mode: "homeOnly" as const,
        ...(yield* readListFields(person, orgId, walked, viewer, input.narrow, now$.custom)),
      }
    : {
        mode: "full" as const,
        ...(yield* readLists(
          people,
          orgId,
          fieldsOnly ? walked.filter((list) => partLists.has(list)) : sources,
          viewer,
          {},
          input.narrow,
          walked,
          fieldsOnly
            ? { offset: 0, limit: 0, openKey: input.openKey }
            : !forOutline && pageWork(shown)
              ? {
                  offset: 0,
                  limit: SPACE_LIST_PAGE,
                  openKey: openedPage ? input.openKey : undefined,
                }
              : undefined,
          now$.custom,
          names,
          body.computed,
        )),
      };
  const { me, zone } = loaded;
  let lists =
    loaded.mode === "homeOnly" && body.computed
      ? loaded.lists.map((list) => withComputed(list, body.computed, 0, zone))
      : loaded.lists;
  if (visibleLists && visibleLists.size < walked.length) {
    const metadata = yield* readListFields(
      person,
      orgId,
      walked.filter((list) => !visibleLists.has(list)),
      viewer,
      input.narrow,
      now$.custom,
    );
    const byName = new Map([...lists, ...metadata.lists].map((one) => [one.list, one]));
    lists = walked.flatMap((list) => byName.get(list) ?? []);
  }
  const focused =
    !fieldsOnly && input.narrow?.focus && loaded.mode === "full"
      ? lists.map((one) =>
          focusedList(
            one,
            kinSpaceFocusFor(input.narrow?.focus, one.list),
            { me, now: loaded.now, zone },
            names,
          ),
        )
      : lists;
  const layout = authoring ? composeHome(input.space, body) : body;
  const slots = nativeSlots(layout);
  const allowed = yield* allowedSlots(orgId, viewer, slots);
  const projected = slots.some((slot) => !allowed.has(slot))
    ? projectSlots(layout, allowed)
    : layout;
  const visible = walked.some(isSpaceRegister) ? visibleRegisterBody(projected, lists) : projected;

  const skipRows = fieldsOnly || homeOnly;
  const opened: Array<KinSpaceOpenedRecord> = [];
  let summaries: ReadonlyArray<KinSpaceBlockSummary> | undefined;
  let hasSensitive = false;

  if (loaded.mode === "full") {
    const { cache, now } = loaded;
    const pagesToSummarize: Array<{ readonly page: KinSpacePage; readonly param?: string }> =
      fieldsOnly
        ? []
        : visible.pages.filter((page) => page.param === undefined).map((page) => ({ page }));

    if (openedPage !== undefined && input.openKey !== undefined) {
      if (!fieldsOnly) {
        const page = visible.pages.find((one) => one.id === openedPage.id);
        if (page) pagesToSummarize.push({ page, param: input.openKey });
      }
      const listByName = new Map(lists.map((one) => [one.list, one] as const));
      const seenLists = new Set<KinSpaceList>();
      for (const block of openedParts) {
        if (block.type === "slot") {
          if (seenLists.has("deals") || !customFor(now$.custom, "deals").length) continue;
          const row = listByName.get("deals")?.rows.find((row) => row.key === input.openKey);
          if (row) {
            seenLists.add("deals");
            opened.push({ list: "deals", row });
          }
        } else if (block.type === "record" && !seenLists.has(block.list)) {
          seenLists.add(block.list);
          const openedList = listByName.get(block.list);
          const found =
            openedList?.opened ?? openedList?.rows.find((row) => row.key === input.openKey);
          if (found === undefined) continue;
          if (
            block.list !== "clients" &&
            block.list !== "deals" &&
            !forOutline &&
            !fieldsOnly &&
            !viewer.keyed
          ) {
            const record = yield* openWorkRecord(orgId, viewer, block.list, found, now);
            if (record) opened.push(record);
          } else opened.push({ list: block.list, row: found });
        }
      }
    }

    const summarized = yield* summariesForPages(
      pagesToSummarize,
      lists,
      cache,
      { me, now, zone },
      forOutline,
      focused,
    );
    summaries = summarized.summaries;
    const listSensitive =
      !fieldsOnly &&
      lists.some((one) => one.page?.private || one.rows.some((row) => row.sensitive === true));
    const openedSensitive = opened.some(
      (one) =>
        one.row.sensitive === true ||
        one.children?.some((table) => table.rows.some((row) => row.sensitive === true)),
    );
    hasSensitive = summarized.hasSensitive || listSensitive || openedSensitive;
  }
  return {
    hasSensitive,
    archived: now$.archived,
    bodyHash: visible === body ? bodyHash : viewHash(yield* encodeBody(visible)),
    view: {
      space: input.space,
      ...(input.space.startsWith("mine-") ? { privateArchived: now$.archived } : {}),
      ...((!forOutline || authoring?.team) &&
      (Object.hasOwn(KIN_SPACE_PRESETS, input.space) || now$.teamRev > 0)
        ? {
            team: {
              rev: now$.teamRev,
              ...(from === "starter" && now$.effective?.body != null
                ? { shown: true as const }
                : {}),
              ...(now$.archived ? { archived: true as const } : {}),
              ...(now$.custom.length
                ? {
                    fields: now$.custom.filter((field) =>
                      lists.some((one) => one.list === field.list && one.fields.length > 1),
                    ),
                  }
                : {}),
              ...(authoring?.team
                ? { edit: true }
                : yield* teamRights(
                    orgId,
                    input.space,
                    person.personId,
                    spaceHomeKind(input.space, yield* teamStarter(orgId, input.space)),
                  )),
            },
          }
        : {}),
      body: visible,
      from,
      rev,
      ...(fieldsOnly
        ? { history: [] }
        : yield* historyOf(orgId, input.space, audience, authoring?.before).pipe(
            Effect.map(({ notes, next }) => ({
              history: notes,
              ...(next === undefined ? {} : { historyBefore: next }),
            })),
          )),
      can: { add: lists.filter((one) => one.add).map((one) => one.list) },
      me,
      ...(forOutline ? {} : { ownerLevel: viewer._tag === "ownerLevel" }),
      people: [
        ...[...names.people].map(([id, name]) => ({ id: `person:${id}`, name })),
        ...[...names.agents].map(([id, name]) => ({ id: `agent:${id}`, name })),
      ],
      lists: focused.map((one) => {
        if (skipRows || (visibleLists && !visibleLists.has(one.list)))
          return { list: one.list, fields: one.fields, rows: [], more: 0 };
        const page = one.rows.slice(0, SPACE_LIST_PAGE);
        const total = one.page?.total ?? one.rows.length;
        const more = Math.max(0, total - page.length);
        return {
          list: one.list,
          fields: one.fields,
          rows: page,
          more,
          total,
          nextCursor: more > 0 ? `o:${page.length}` : null,
        };
      }),
      ...(skipRows || summaries === undefined ? {} : { summaries }),
      ...(opened.length > 0 ? { opened } : {}),
      // Without rows nothing pages, so a write to another record changes nothing sent.
      ...(skipRows || loaded.mode !== "full" ? {} : { seq: loaded.seq, stamp: loaded.stamp }),
      ...(loaded.mode === "full" ? { dayEndsAt: kinSpaceNextDayAt(loaded.now, zone) } : {}),
      zone,
    } satisfies KinSpaceView,
  };
}, settled);

/** The space for this person: their definition, server summaries, and first page of each list. */
export const view = Effect.fn("KinSpaces.view")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput,
) {
  const viewer = yield* viewerFor(people, input.orgId);
  return (yield* viewWithMeta(people, input, viewer)).view;
}, settled);

const offsetOf = (token: string | undefined) => {
  if (token === undefined) return Effect.succeed(0);
  const found = /^o:(\d{1,9})$/.exec(token);
  if (found === null)
    return Effect.fail(
      new KinChatError({ reason: "invalid_state", message: "That page position is stale." }),
    );
  return Effect.succeed(Number(found[1]));
};

/** Past this many changed records a paged list is sent its rows again rather than a delta. */
const DELTA_KEYS = SPACE_LIST_PAGE;

/**
 * One page of a data block's (or board column's) rows. With `sinceSeq`, a delta over the `window`
 * the reader holds when only this list's visible records changed and `sinceStamp` holds; else those
 * rows again from the top, a page at a time with a cursor, so a removed or hidden row never stays.
 */
export const rows = Effect.fn("KinSpaces.rows")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceRowsInput,
) {
  const { orgId } = input;
  const person = yield* personIn(people, orgId);
  const viewer = yield* viewerFor(people, orgId);
  const now$ = yield* current(orgId, input.space, person.personId);
  if (!(yield* spaceOpenTo(person, viewer, now$))) return yield* unknownSpace;
  const offset = yield* offsetOf(input.cursor);
  const limit = Math.max(1, Math.min(input.limit ?? SPACE_LIST_PAGE, KIN_RECORDS_PAGE_CAP));
  const block = walkOf(now$).byId.get(input.part);
  if (block === undefined || !("source" in block))
    return yield* invalid(`There is no data part ${input.part} in this space.`);
  const windowSize = Math.max(1, input.window ?? input.limit ?? SPACE_LIST_PAGE);
  const size =
    input.sinceSeq !== undefined && offset === 0
      ? Math.min(windowSize, KIN_RECORDS_PAGE_CAP)
      : limit;
  const names = input.narrow?.focus?.query?.trim() ? yield* toolNamesOf(orgId, null) : undefined;
  const { lists, cache, me, now, seq, stamp, zone } = yield* readLists(
    people,
    orgId,
    [block.source.list],
    viewer,
    {},
    input.narrow,
    walkOf(now$).lists,
    pageableWorkList(block) && input.prospectSearch === undefined && input.groupValue === undefined
      ? { offset, limit: size, needPrivate: false }
      : undefined,
    now$.custom,
    names,
    now$.body.computed,
  );
  const list =
    lists[0] &&
    focusedList(
      lists[0],
      kinSpaceFocusFor(input.narrow?.focus, lists[0].list),
      { me, now, zone },
      names,
    );
  if (list === undefined || visibleDataBlock(block, list) === null)
    return {
      rows: [],
      total: 0,
      nextCursor: null,
      seq,
      stamp,
      asOf: isoOf(now),
    } satisfies KinSpaceRowsResult;
  const allKept = sourceRowsCached(
    cache,
    block.source,
    list,
    { me, now, zone, ...(input.param === undefined ? {} : { param: input.param }) },
    true,
    block.type === "chart" ? block.axis : block.groupBy,
  );
  let kept = allKept;
  if (input.groupValue !== undefined && block.type === "list") {
    const groupBy =
      block.layout === "board"
        ? (block.groupBy ?? list.fields.find(kinSpaceFits.group)?.name)
        : block.groupBy;
    if (groupBy !== undefined) {
      kept = allKept.filter((row) => kinSpaceValueKey(row.values[groupBy]) === input.groupValue);
    }
  }
  if (input.prospectSearch !== undefined) {
    const folded = input.prospectSearch.trim().toLowerCase();
    kept =
      block.source.list === "clients" ? kept.filter((row) => kinProspectMatches(row, folded)) : [];
  }
  const page = (from: number, size: number): KinSpaceRowsResult => {
    const slice = list.page ? kept : kept.slice(from, from + size);
    const total = list.page?.total ?? kept.length;
    const next = from + slice.length;
    return {
      rows: slice,
      total,
      nextCursor: next < total ? `o:${next}` : null,
      seq,
      stamp,
      asOf: isoOf(now),
    };
  };
  if (
    input.narrow?.focus !== undefined ||
    input.prospectSearch !== undefined ||
    input.sinceSeq === undefined ||
    offset !== 0 ||
    walkOf(now$).lists.some((source) => source !== "clients" && source !== "deals")
  )
    return page(offset, size);
  const again = () => page(0, Math.min(windowSize, KIN_RECORDS_PAGE_CAP));
  if (input.sinceStamp !== stamp) return again();
  const prefix = kept.slice(0, windowSize);
  const delta = (
    updated: KinSpaceRowsDelta["updated"],
    removed: KinSpaceRowsDelta["removed"],
  ): KinSpaceRowsResult => ({
    rows: [],
    delta: { updated, removed },
    total: kept.length,
    nextCursor: prefix.length < kept.length ? `o:${prefix.length}` : null,
    seq,
    stamp,
    asOf: isoOf(now),
  });
  if (input.sinceSeq >= seq) return delta([], []);
  const changed = yield* changesSince(orgId, block.source.list, input.sinceSeq, DELTA_KEYS);
  if (!changed.onlyThisList) return again();
  // A key the reader can't see now is never named; they get their rows again instead.
  list.keys ??= new Set(list.rows.map((row) => row.key));
  for (const key of changed.keys) if (!list.keys.has(key)) return again();
  const updatedByIndex = new Map<number, KinSpaceRow>();
  const inPrefix = new Set<string>();
  for (let i = 0; i < prefix.length; i += 1) {
    const row = prefix[i]!;
    inPrefix.add(row.key);
    if (changed.keys.has(row.key)) updatedByIndex.set(i, row);
  }
  const removed: Array<string> = [];
  for (const key of changed.keys) if (!inPrefix.has(key)) removed.push(key);
  // Rows that left the held window make room at its end: send what now fills it.
  if (removed.length > 0 && prefix.length > 0) {
    const tailStart = Math.max(0, prefix.length - removed.length);
    for (let i = tailStart; i < prefix.length; i += 1) {
      if (!updatedByIndex.has(i)) updatedByIndex.set(i, prefix[i]!);
    }
  }
  return delta(
    [...updatedByIndex.entries()].sort(([a], [b]) => a - b).map(([index, row]) => ({ index, row })),
    removed,
  );
}, settled);

/** Every matching row behind a data part (for agent `space_read` `behind`). */
export const partRows = Effect.fn("KinSpaces.partRows")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput & { readonly part: string; readonly param?: string },
  viewer: KinViewer,
  onlyKey?: string,
) {
  const { orgId } = input;
  const person = yield* personIn(people, orgId);
  const now$ = yield* current(orgId, input.space, person.personId);
  if (!(yield* spaceOpenTo(person, viewer, now$))) return yield* unknownSpace;
  const block = walkOf(now$).byId.get(input.part);
  if (block === undefined || !("source" in block)) return null;
  const { lists, cache, me, now, zone } = yield* readLists(
    people,
    orgId,
    [block.source.list],
    viewer,
    {},
    {},
    walkOf(now$).lists,
    onlyKey === undefined ? undefined : { offset: 0, limit: 0, openKey: onlyKey },
    now$.custom,
    undefined,
    now$.body.computed,
  );
  const list = lists[0];
  const visible = visibleDataBlock(block, list);
  if (visible === null) return null;
  if (list === undefined) return { block: visible, rows: [] as ReadonlyArray<KinSpaceRow> };
  return {
    block: visible,
    rows: sourceRowsCached(
      cache,
      block.source,
      list,
      { me, now, zone, ...(input.param === undefined ? {} : { param: input.param }) },
      true,
      block.type === "chart" ? block.axis : block.groupBy,
    ),
  };
}, settled);

/**
 * Whether Prospects is still waiting for its first record for this reader: no prospect and no
 * deal they can see. A company with a fixed list of clients never meets it until one exists.
 * Each check stops at the first row, so it never reads the lists.
 */
const prospectsWait = Effect.fn("KinSpaces.prospectsWait")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* viewerSeesClients(orgId, viewer))) return true;
  const where = yield* partiesWhere(orgId, { prospect: true }, viewer);
  const [prospect] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_records c
    WHERE ${sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where])}
    LIMIT 1`;
  if (prospect !== undefined) return false;
  if (yield* sectionOnFor(orgId, "deals")) {
    const [one] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'deals' AND ${crmSeenBy(sql, viewer)}
      LIMIT 1`;
    if (one !== undefined) return false;
  }
  return true;
});

/** A starter this person never changed that would show them nothing yet (only Prospects). */
const starterWaits = (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  space: string,
  rev: number,
) =>
  space !== "prospects" || rev > 0
    ? Effect.succeed(false)
    : Effect.flatMap(viewerFor(people, orgId), (viewer) => prospectsWait(orgId, viewer)).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(true)),
      );

/**
 * The spaces this person has, by the name their definition gives each. The starter Prospects
 * stays out of the dock while it would be empty and they never changed it, but is listed, so a
 * new company can find it and add its first prospect or deal.
 */
const listedSpaces = Effect.fn("KinSpaces.listedSpaces")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  viewer: KinViewer,
  options: { readonly all?: boolean } = {},
) {
  const person = yield* personIn(people, orgId);
  const spaces = [];
  const clientsAllowed = yield* viewerSeesClients(orgId, viewer);
  const candidates = [];
  for (const id of yield* spaceIds(orgId, person.personId)) {
    if (id === "prospects" && !clientsAllowed) continue;
    const found = yield* current(orgId, id, person.personId).pipe(Effect.option);
    if (Option.isNone(found) || (options.all && found.value.archived)) continue;
    const parts =
      id === "prospects" || checkTeamParts(id, viewer)
        ? homeParts(id, found.value.body)
        : undefined;
    candidates.push({ held: found.value, parts });
  }
  const reach = yield* partReach(
    person,
    viewer,
    candidates.flatMap(({ parts }) => parts ?? []),
  );
  for (const { held, parts } of candidates) {
    const { space: id, body, effective, custom, archived } = held;
    if (!(yield* spaceOpenTo(person, viewer, held, parts && { parts, reach }))) continue;
    const waiting = yield* starterWaits(people, orgId, id, held.rev);
    const fieldPages: { list: KinSpaceList; page: string }[] = [];
    if (!options.all && !archived && custom.length) {
      const pending = new Set(custom.filter((field) => !field.retired).map((field) => field.list));
      for (const page of body.pages) {
        if (!pending.size) break;
        if (page.param !== "key") continue;
        for (const part of kinSpaceVisibleBlocks(page.blocks)) {
          const list =
            part.type === "record"
              ? part.list
              : part.type === "slot" && part.slot === "deal"
                ? "deals"
                : undefined;
          if (!list || !kinSpaceIsBuiltin(list) || !pending.delete(list)) continue;
          if (list === "clients" || list === "deals") {
            if (!(yield* sectionOnFor(orgId, list))) continue;
            if (!clientsAllowed) continue;
          } else if (!(yield* workFields(orgId, viewer, list))) continue;
          fieldPages.push({ list, page: page.id });
        }
      }
    }
    spaces.push({
      id,
      ...(fieldPages.length ? { fieldPages } : {}),
      name: body.name,
      ...(body.icon ? { icon: body.icon } : {}),
      rev: held.rev,
      mine: held.from === "mine",
      ...(options.all !== true &&
      effective?.body != null &&
      !NodeUtil.isDeepStrictEqual(body, KIN_SPACE_PRESETS[id])
        ? { customized: true as const }
        : {}),
      ...(held.teamRev > 0 && !Object.hasOwn(KIN_SPACE_PRESETS, id)
        ? { shared: true as const }
        : {}),
      ...(archived ? { archived: true as const } : {}),
      dock: !waiting && !archived && body.dock !== false,
    });
  }
  return { person, spaces };
});

export const list = Effect.fn("KinSpaces.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const { person, spaces } = yield* listedSpaces(people, orgId, yield* viewerFor(people, orgId));
  return { spaces, bar: yield* Bar.forViewer(person, spaces) };
}, settled);

export const openSpacesFor = Effect.fn("KinSpaces.openSpacesFor")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const { spaces } = yield* listedSpaces(people, orgId, viewer, { all: true });
  return spaces.map(({ id, name }) => ({ id, name }));
}, settled);

export const listForExport = Effect.fn("KinSpaces.listForExport")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const { person, spaces } = yield* listedSpaces(people, orgId, yield* viewerFor(people, orgId));
  const { bar, skipped } = yield* Bar.forViewerExport(person, spaces);
  return { spaces, bar, skippedBarPins: skipped };
}, settled);

export const setBar = Effect.fn("KinSpaces.setBar")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceSetBarInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { person, spaces } = yield* listedSpaces(
        people,
        input.orgId,
        yield* viewerFor(people, input.orgId),
      );
      return yield* Bar.save(person, spaces, input);
    }),
  );
}, settled);

const PROJECT_SLOTS = new Set(["newProject", "projectList", "projectActions"]);
const CLIENT_SLOTS = new Set([
  "newProspect",
  "newClient",
  "importClients",
  "clientActions",
  "clientDirectory",
]);
const WORK_OPEN_SLOTS = new Set(["taskQueue", "newTask", "taskActions", "entryActions"]);
const INVOICE_SLOTS = new Set(["newInvoice", "moneyInvoices", "moneyQuotes", "invoiceActions"]);

const allowedSlots = Effect.fn("KinSpaces.allowedSlots")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  requested: readonly KinSpaceSlotName[],
) {
  const allowed = new Set<KinSpaceSlotName>();
  if (!requested.length || viewer.keyed) return allowed;
  let money: boolean | undefined;
  let deals: boolean | undefined;
  let clients: boolean | undefined;
  let projects: boolean | undefined;
  for (const slot of new Set(requested)) {
    if (ownerSlot(slot) && viewer._tag !== "ownerLevel") continue;
    if (slot === "newDeal" || (!kinSpaceIsHomeSlot(slot) && !kinSpaceIsRecordSlot(slot))) {
      deals ??=
        (yield* sectionOnFor(orgId, "deals")) && (yield* dealsAccess(orgId, viewer)) !== null;
      if (!deals) continue;
    } else if (PROJECT_SLOTS.has(slot)) {
      projects ??= yield* homeOpenTo(orgId, viewer, "projects");
      if (!projects) continue;
    } else if (CLIENT_SLOTS.has(slot)) {
      clients ??= yield* homeOpenTo(orgId, viewer, "clients");
      if (!clients) continue;
      if (slot === "newProspect" && !(yield* clientsAccess(orgId, viewer, undefined))?.add)
        continue;
    } else if (!WORK_OPEN_SLOTS.has(slot)) {
      money ??= yield* homeOpenTo(orgId, viewer, "money");
      if (!money) continue;
      if (INVOICE_SLOTS.has(slot) && !(yield* sectionOnFor(orgId, "invoices"))) continue;
    }
    allowed.add(slot);
  }
  return allowed;
});

const SLOT_WHAT: Record<(typeof KIN_SPACE_SLOTS)[number], string> = {
  ...KIN_SPACE_NATIVE_SLOTS,
  ...KIN_SPACE_COMMANDS,
  taskActions: "Task controls on a key page with a work record.",
  projectActions: "Project controls on a key page with a projects record.",
  clientActions: "Client controls on a key page with a clients record.",
  invoiceActions: "Invoice controls on a key page with an invoices record.",
  entryActions: "Entry controls on a key page with a shared list record.",
  addBills: "Open the bill reader’s chat. Nothing is uploaded by the layout.",
  bankAlerts:
    "Open bank alert setup. Placing this button does not connect a bank or turn alerts on.",
  bankStatement: "Open a request for a bank statement. No file is sent by the layout.",
  moneyBank:
    "Bank balance and status only. Place bankAlerts and bankStatement separately if requested.",
  dealStages: "The company's deal stages, as Clients draws them.",
  deal: "On a deal's page: the whole deal, as Deals shows it, with its stage, value, history, people, notes, files and tasks, and Won and Lost for whoever may move it.",
  closedDeals:
    "The deals won and lost, newest first and a page at a time, each opening on the deal's page, where whoever may move it reopens it. Nothing shows while there are none.",
  dealFilters:
    "Looked after by: the person reading picks whose deals they see, and every deals part on the page narrows with it (pipeline, figures, What we hear, won and lost), with Clear to show everyone's again. Only for that moment, never saved in the layout.",
  dealFigures:
    "Deals' figures, counted by the host as Deals counts them: won this month, this week's new, won and lost, each person's open and won (only their own for a teammate), and the owner level's month, win rate and where new prospects came from.",
  dealConcerns:
    "What we hear: the concerns raised on the deals the person sees, how many deals raised each and how they stand; one opens the deals that raised it.",
};

/**
 * What this person can build a space from: every block kind (the same for everyone), the lists
 * they may read with the fields they may read, what a block may run for them, and the slots.
 * A list they can't read isn't named at all.
 */
export const catalogueFor = Effect.fn("KinSpaces.catalogueFor")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  viewer: KinViewer,
) {
  const { spaces } = yield* listedSpaces(people, orgId, viewer, { all: true });
  const readable = yield* readableFields(people, orgId, viewer);
  const available = yield* allowedSlots(orgId, viewer, KIN_SPACE_SLOTS);
  const clients = readable.get("clients");
  const deals = readable.get("deals");
  return {
    spaces,
    blocks: kinSpaceBlockKit(),
    sources: [...readable.values()].map((one) => ({ list: one.list, fields: one.fields })),
    ops: [
      ...(readable.get("work")?.fields.some((field) => field.writes)
        ? [
            {
              id: "work.update",
              list: "work" as const,
              what: "People can edit a task name or status on a record, or move it on a board by status, where allowed.",
            },
          ]
        : []),
      ...[...readable.values()].flatMap(({ list, add }) =>
        add && isSpaceRegister(list)
          ? [
              {
                id: "record.add" as const,
                list,
                what: "Add a shared list entry. Omit state to start at the list default.",
              },
            ]
          : [],
      ),
      ...(clients?.add === true
        ? [
            {
              id: "record.add",
              list: "clients" as const,
              what: "An actions part adds a client or prospect.",
            },
          ]
        : []),
      ...(clients?.rows.some((row) => row.can.edit) === true
        ? [
            {
              id: "record.edit",
              list: "clients" as const,
              what: "A record part changes a client's changeable fields where they may.",
            },
          ]
        : []),
      ...(deals?.rows.some((row) => row.can.edit) === true
        ? [
            {
              id: "deals.move",
              list: "deals" as const,
              what: "A board by Stage moves a deal they may move by drag.",
            },
          ]
        : []),
      ...(deals?.add === true
        ? [
            {
              id: "record.add",
              list: "deals" as const,
              what: "An actions part over deals opens the whole new-deal form, as Deals does.",
            },
          ]
        : []),
    ],
    slots: KIN_SPACE_SLOTS.filter((id) => available.has(id)).map((id) => ({
      id,
      what: SLOT_WHAT[id],
    })),
  } satisfies KinSpaceCatalogue;
}, settled);

export const catalogue = Effect.fn("KinSpaces.catalogue")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  return yield* catalogueFor(people, orgId, yield* viewerFor(people, orgId));
}, settled);

const CLIENT_WRITES = new Set(["title", "source", "owner", "notes"]);
const textOf = (value: KinSpaceValue | undefined) =>
  value === undefined ? undefined : typeof value === "string" ? value : null;

/** A change's values as Clients' writer takes them; anything else is refused in plain words. */
const clientWrites = (values: KinSpaceValues) => {
  const other = Object.keys(values).find((name) => !CLIENT_WRITES.has(name));
  if (other !== undefined)
    return invalid(
      `${other} changes on its own or in Clients, not here. A space changes title, source, owner and notes.`,
    );
  const notText = Object.entries(values).find(
    ([, value]) => value !== null && typeof value !== "string",
  );
  if (notText !== undefined) return invalid(`${notText[0]} takes text.`);
  const title = textOf(values.title);
  const source = textOf(values.source);
  const notes = textOf(values.notes);
  const ownerText = textOf(values.owner);
  const owner = ownerText == null ? undefined : principalOfText(ownerText);
  if (ownerText != null && owner === null)
    return invalid("Looks after is a person or an agent of the company.");
  return {
    ...(title == null || title.trim() === "" ? {} : { name: title.trim() }),
    ...(source === undefined ? {} : { source: source === null || source === "" ? null : source }),
    ...(notes === undefined ? {} : { notes: notes ?? "" }),
    ...(owner == null ? {} : { owner: owner as KinWorkPrincipal }),
  };
};

const registerFilesOnBuiltin = (change: KinSpaceChangeInput["change"]) =>
  (change._tag === "add" || change._tag === "edit") &&
  change.files !== undefined &&
  !isSpaceRegister(change.list);
const decodePrincipal = Schema.decodeUnknownEffect(KinWorkPrincipal);
const decodeUpdate = Schema.decodeUnknownEffect(KinWorkUpdateInput);
/** A layout grant has no bearing on a value. Recheck the list's own edit rule at save. */
const memberFieldEdit = Effect.fn("KinSpaces.memberFieldEdit")(function* (
  { orgId, personId }: PersonIdentity,
  list: KinSpaceList,
  row: RecordRow,
) {
  const { recordId } = row;
  if (list !== "work" && list !== "invoices" && !(yield* hasLiveTeamSession(orgId, personId)))
    return false;
  switch (list) {
    case "work":
      // Same probe as teamCan.edit; KinRecords separately validates the one generated field.
      yield* teamGuard(orgId, personId, { row, changes: true, input: {} });
      return true;
    case "projects":
      return yield* mayWriteProject(orgId, personId, row);
    case "clients":
      return (
        row.ownerKind === "person" &&
        row.ownerId === personId &&
        (yield* teamClients(orgId, personId, [recordId])).has(recordId)
      );
    case "deals":
      return (
        Deals.canFor(viewerOfPeople([personId]), row).edit &&
        (yield* crmVisible(orgId, personId, [recordId])).has(recordId)
      );
    case "invoices":
      // KinRecords checks the entire patch with writerOf: on the project, with Money, a draft.
      return row.state === "open";
    default:
      // A team list's entries change through Work (`change`), never as a space field.
      return false;
  }
});

/**
 * A record added, changed, removed or brought back, through its list's own writer under the
 * runner. A deal's stage changes through Deals' mover; nothing is deleted.
 */
export const change = Effect.fn("KinSpaces.change")(function* (
  caller: SpaceCaller,
  input: KinSpaceChangeInput,
) {
  const { orgId } = input;
  const { personId } = yield* personIn([caller.person], orgId);
  const held = yield* current(orgId, input.space, personId);
  const reader = yield* viewerFor(caller.people, orgId);
  if (!(yield* spaceOpenTo(caller.person, reader, held))) return yield* unknownSpace;
  const { body, archived } = held;
  if (archived) return yield* notHere;
  if (!kinSpaceListsRead(body).includes(input.change.list))
    return yield* invalid(`This space doesn't show ${input.change.list}.`);
  const ops = yield* Operations.resolve();
  const c = input.change;
  if (registerFilesOnBuiltin(c)) return yield* invalid("Choose a file field on a team list.");
  if (c.list === "list:expenses") return yield* invalid("Edit an expense in Money.");
  const register = kinSpaceRegisterId(c.list);
  const editsCustom =
    c._tag === "edit" && Object.keys(c.values).some((name) => name.startsWith("xSpace"));
  const payment = c._tag === "recordPayment" || c._tag === "voidPayment";
  if (register !== null || c.list === "work" || c.list === "invoices" || payment || editsCustom) {
    // Only the person on their own screen; a key or an agent changes entries through Work's tools.
    if (
      caller.operations.actor.kind !== "person" ||
      caller.operations.via !== "rpc" ||
      caller.operations.actor.personId !== personId ||
      (yield* CodingAgentCall) !== undefined
    )
      return yield* notHere;
  }
  if (payment || (c.list === "invoices" && c._tag === "edit" && !editsCustom)) {
    const result = yield* ops.run("record.edit", caller.operations, {
      target: c.key,
      args: { space: input.space, list: c.list, key: c.key, action: c._tag },
      execute: Effect.fn("KinSpaces.changeMoney")(function* () {
        const viewer = yield* viewerFor(caller.people, orgId);
        const currentSpace = yield* current(orgId, input.space, personId);
        if (
          currentSpace.archived ||
          !(yield* spaceOpenTo(caller.person, viewer, currentSpace)) ||
          !kinSpaceListsRead(currentSpace.body).includes(c.list)
        )
          return yield* notHere;
        const sql = yield* SqlClient.SqlClient;
        if (c.list === "invoices") {
          if (!(yield* workFields(orgId, viewer, "invoices"))) return yield* notHere;
        } else if (
          !register ||
          !(yield* registerFields(orgId, viewer, c.list)) ||
          !(yield* listDef(orgId, register))?.payments
        )
          return yield* notHere;
        const [record] = yield* sql<{
          rev: number;
          state: string;
          fieldsJson: string;
        }>`SELECT r.rev,r.state,r.fields_json AS fieldsJson FROM kin_records r
          WHERE r.org_id=${orgId} AND r.register_id=${register ?? c.list} AND r.key=${c.key}
          AND r.confirmed=1 AND r.state <> 'dropped' AND ${seenBy(sql, viewer)}`;
        if (!record) return yield* notFound(c.key);
        if (c._tag === "edit") {
          if (Object.keys(c.values).length !== 1 || !Object.hasOwn(c.values, "amount") || c.files)
            return yield* invalid("Change only the invoice amount.");
          if (record.rev !== c.rev)
            return yield* new KinChatError({
              reason: "conflict",
              message: "The invoice changed. Read it again.",
            });
          if (
            viewer._tag !== "ownerLevel" ||
            !(yield* isUnissuedDraft(orgId, { ...record, registerId: c.list }))
          )
            return yield* notHere;
          const asked = yield* decodeUpdate({
            orgId,
            key: c.key,
            rev: c.rev,
            amount: c.values.amount,
          }).pipe(Effect.mapError(() => invalid("Check the invoice amount.")));
          const row = yield* Work.update(caller.people, asked);
          return { key: row.key, rev: row.rev };
        }
        yield* Work.booksHolder(caller.people, orgId);
        const row =
          c._tag === "recordPayment"
            ? yield* Money.recordPayment(caller.people, { ...c, orgId })
            : yield* Money.voidPayment(caller.people, { ...c, orgId });
        return { key: row.key, rev: row.rev };
      }),
    });
    return result.value;
  }
  if (register !== null) {
    if (c._tag === "remove" || c._tag === "restore")
      return yield* invalid("Open the entry to archive it or bring it back.");
    const outcome = yield* ops.run(
      c._tag === "add" ? "record.add" : "record.edit",
      caller.operations,
      {
        target: c._tag === "add" ? input.space : c.key,
        args: {
          space: input.space,
          list: c.list,
          ...(c._tag === "edit" ? { key: c.key } : {}),
          fields: [...Object.keys(c.values), ...Object.keys(c.files ?? {})].sort(),
        },
        execute: Effect.fn("KinSpaces.changeEntry")(function* () {
          yield* personIn([caller.person], orgId);
          const now = yield* current(orgId, input.space, personId);
          if (now.archived || !kinSpaceListsRead(now.body).includes(c.list))
            return yield* invalid("This list is no longer in this space.");
          const viewer = yield* viewerFor(caller.people, orgId);
          if (!(yield* spaceOpenTo(caller.person, viewer, now))) return yield* notHere;
          const fields = yield* registerFields(orgId, viewer, c.list);
          const def = fields ? yield* listDef(orgId, register) : undefined;
          if (!fields || !def) return yield* notHere;
          if (def.payments || def.visibility?.requiresBooks)
            yield* Work.booksHolder(caller.people, orgId);
          const patch = yield* entryPatch(orgId, viewer, c, fields, def);
          if (c._tag === "add") {
            const made = yield* decodeEntryCreate({
              ...patch,
              orgId,
              list: register,
              clientRequestId: c.clientRequestId,
            }).pipe(Effect.mapError(() => invalid("A value doesn't fit this list.")));
            const row = yield* Work.create(caller.people, made).pipe(
              Effect.provideService(RegisterLinkViewer, viewer),
            );
            return { key: row.key, rev: row.rev };
          }
          const record = yield* byKey(orgId, c.key);
          if (!record || record.registerId !== register) return yield* notFound(c.key);
          if (yield* governedTransition(orgId, viewer, def, c.key, patch))
            return yield* invalid("Use the list action for this change.");
          if ("owner" in patch) {
            if (Object.keys(patch).length !== 1)
              return yield* invalid("Change the owner separately.");
            const to = yield* decodePrincipal(patch.owner).pipe(
              Effect.mapError(() => invalid("Choose an owner.")),
            );
            const row = yield* Work.assign(caller.people, { orgId, key: c.key, rev: c.rev, to });
            return { key: row.key, rev: row.rev };
          }
          const asked = yield* decodeUpdate({ ...patch, orgId, key: c.key, rev: c.rev }).pipe(
            Effect.mapError(() => invalid("A value doesn't fit this list.")),
          );
          const row = yield* Work.update(caller.people, asked).pipe(
            Effect.provideService(RegisterLinkViewer, viewer),
          );
          return { key: row.key, rev: row.rev };
        }),
      },
    );
    return outcome.value;
  }
  if (editsCustom && c._tag === "edit") {
    const names = Object.keys(c.values);
    const name = names[0]!;
    const value = c.values[name] === "" ? null : c.values[name];
    if (names.length !== 1) return yield* invalid("Change one space field at a time.");
    const actor = yield* viewerOf([caller.person], orgId);
    const viewer = actor.teammate ? viewerOfPeople([personId]) : KIN_OWNER_LEVEL;
    const outcome = yield* ops.run("record.edit", caller.operations, {
      target: c.key,
      args: { space: input.space, list: c.list, key: c.key, fields: [name] },
      execute: () =>
        asViewer(
          actor,
          Effect.gen(function* () {
            yield* personIn([caller.person], orgId);
            if (!(yield* homeOpenTo(orgId, viewer, input.space))) return yield* unknownSpace;
            const currentSpace = yield* current(orgId, input.space, personId);
            const field = customFor(currentSpace.custom, c.list).find((one) => one.name === name);
            if (
              !field ||
              currentSpace.archived ||
              !kinSpaceListsRead(currentSpace.body).includes(c.list)
            )
              return yield* invalid("This field is no longer available.");
            const visible =
              c.list === "clients" || c.list === "deals"
                ? (yield* sectionOnFor(orgId, c.list)) && (yield* Clients.switchedOn(orgId, viewer))
                : yield* workFields(orgId, viewer, c.list);
            if (!visible) return yield* notHere;
            const record = yield* byKey(orgId, c.key);
            if (
              !record ||
              record.registerId !== c.list ||
              record.confirmed !== 1 ||
              record.state === "dropped" ||
              (c.list === "deals" && record.state !== "open") ||
              (actor.teammate && !(yield* memberFieldEdit(actor.person, c.list, record)))
            )
              return yield* notFound(c.key);
            if (
              field.format === "date" &&
              value !== null &&
              (typeof value !== "string" || !isCalendarDay(value))
            )
              return yield* invalid("Enter a date as YYYY-MM-DD, like 2028-02-29.");
            if (value !== null && typeof value !== "string")
              return yield* invalid("Change one space field at a time.");
            const records = yield* KinRecords;
            const row = yield* records.update(
              orgId,
              {
                ...(c.list === "invoices" ? writerOf(actor) : ownerWriter(actor.person)),
                spaceField: field,
                ...(actor.teammate && c.list === "clients" ? { namesSeenBy: personId } : {}),
                ...(c.list === "deals" ? { deal: true as const } : {}),
              },
              c.key,
              { fields: { [name]: value } },
              c.rev,
            );
            return { key: row.key, rev: row.rev };
          }),
        ),
    });
    return outcome.value;
  }
  if (c.list === "work" && c._tag === "edit") {
    const [field, ...more] = Object.keys(c.values);
    if (more.length || (field !== "title" && field !== "state"))
      return yield* invalid("Change the task name or status one at a time.");
    if (!kinSpaceCanChoose(c.list, field, kinSpaceValueKey(c.values[field])))
      return yield* invalid("Drop a task from its own page.");
    const asked = yield* decodeUpdate({
      orgId,
      key: c.key,
      rev: c.rev,
      [field]: c.values[field],
    }).pipe(Effect.mapError(() => invalid("Check the task name or status.")));
    const result = yield* ops.run("work.update", caller.operations, {
      target: c.key,
      args: Operations.summarizeWorkUpdateArgs(c.key, asked),
      execute: Effect.fn("KinSpaces.changeTask")(function* () {
        const now = yield* current(orgId, input.space, personId);
        if (now.archived || !kinSpaceListsRead(now.body).includes("work")) return yield* notHere;
        const record = yield* byKey(orgId, c.key);
        if (record?.registerId !== "work") return yield* notHere;
        return yield* Work.update(caller.people, asked);
      }),
    });
    return { key: result.value.key, rev: result.value.rev };
  }
  if (c.list === "deals") {
    if (c._tag !== "edit")
      return yield* invalid("A deal is added through its own form, and won or lost on its page.");
    const other = Object.keys(c.values).find((name) => name !== "stage");
    const stage = c.values.stage;
    if (other !== undefined || typeof stage !== "string")
      return yield* invalid(
        "A space moves a deal between stages; the rest changes on its own page.",
      );
    const { stages } = yield* stagesOf(orgId);
    if (!stages.some((one) => one.id === stage))
      return yield* invalid(`Stage is one of ${stages.map((one) => one.name).join(", ")}.`);
    const outcome = yield* ops.run("deals.move", caller.operations, {
      target: c.key,
      args: { space: input.space, key: c.key, stage },
      execute: () =>
        Deals.move(caller.people, {
          orgId,
          key: c.key,
          rev: c.rev,
          to: { _tag: "stage", stage: KinDealStageId.make(stage) },
        }),
    });
    return { key: outcome.value.deal.key, rev: outcome.value.deal.rev };
  }
  if (c.list !== "clients") return yield* invalid("Open the record to change it.");
  switch (c._tag) {
    case "add": {
      const kind = textOf(c.values.kind);
      const fields = clientWrites(
        Object.fromEntries(Object.entries(c.values).filter(([name]) => name !== "kind")),
      );
      if (isChatError(fields)) return yield* fields;
      if (fields.name === undefined) return yield* invalid("A new one needs a name.");
      const { name, ...rest } = fields;
      const outcome = yield* ops.run("record.add", caller.operations, {
        target: input.space,
        args: { space: input.space, list: "clients", fields: Object.keys(c.values).sort() },
        execute: () =>
          Clients.createParty(caller.people, {
            orgId,
            name,
            ...(kind === "prospect"
              ? { prospect: true }
              : kind === "vendor"
                ? { kind: "vendor" as const }
                : {}),
            ...(rest.source == null ? {} : { source: rest.source }),
            ...(rest.notes === undefined || rest.notes === "" ? {} : { notes: rest.notes }),
            ...(rest.owner === undefined ? {} : { owner: rest.owner }),
            clientRequestId: c.clientRequestId,
          }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
    case "edit": {
      const fields = clientWrites(c.values);
      if (isChatError(fields)) return yield* fields;
      const outcome = yield* ops.run("record.edit", caller.operations, {
        target: c.key,
        args: { space: input.space, key: c.key, fields: Object.keys(c.values).sort() },
        execute: () =>
          Clients.updateParty(caller.people, { orgId, key: c.key, rev: c.rev, ...fields }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
    case "remove":
    case "restore": {
      const outcome = yield* ops.run("record.edit", caller.operations, {
        operation: c._tag === "remove" ? "record.remove" : "record.restore",
        target: c.key,
        args: { space: input.space, key: c.key },
        execute: () =>
          Clients.updateParty(caller.people, {
            orgId,
            key: c.key,
            rev: c.rev,
            active: c._tag === "restore",
          }),
      });
      return { key: outcome.value.key, rev: outcome.value.rev };
    }
  }
}, settled);

const BATCH_WINDOW = Duration.millis(50);
/** A view's hash, its body by the revision's own hash so a large page isn't re-read for it. */
const hashOf = (built: { readonly view: KinSpaceView; readonly bodyHash: string }) =>
  viewHash(JSON.stringify({ ...built.view, body: built.bodyHash }));

/**
 * `kin.spaces.subscribe`: the view at once, then again whenever a record or the definition moves
 * and the viewer's view differs from what they hold. Built per viewer each time, so access taken
 * away takes its rows with the next build. A write to records no space reads changes nothing in
 * the view, so nothing is sent; at the company's midnight it is built once more, for "today".
 */
export const subscribe = (people: ReadonlyArray<PersonIdentity>, input: KinSpaceInput) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const records = yield* KinRecords;
      const hub = yield* KinRefreshHub;
      let sent: string | null = null;
      const build = Effect.gen(function* () {
        const viewer = yield* viewerFor(people, input.orgId);
        const built = yield* viewWithMeta(people, input, viewer);
        const hash = hashOf(built);
        if (hash === sent) return [];
        sent = hash;
        return [built.view];
      });
      let started = false;
      const midnights = Stream.fromEffectRepeat(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const zone = yield* ownerZone(input.orgId);
          yield* Effect.sleep(Duration.millis(kinSpaceNextDayAt(now, zone) - now));
          return "day" as const;
        }),
      );
      const moved = Stream.mergeAll(
        [
          records.changes(input.orgId).pipe(
            Stream.map(() => {
              if (started) return "tick" as const;
              started = true;
              return "start" as const;
            }),
          ),
          hub.changes(input.orgId).pipe(Stream.map(() => "topic" as const)),
          midnights,
        ],
        { concurrency: "unbounded" },
      );
      return coalesced(
        moved,
        () => build,
        (asked) => (asked.includes("start") ? undefined : BATCH_WINDOW),
      );
    }),
  );

const actionSpace = Effect.fn("KinSpaces.actionSpace")(function* (
  people: readonly PersonIdentity[],
  input: KinSpaceActionInput,
) {
  const person = yield* personIn(people, input.orgId);
  const viewer = yield* viewerFor(people, input.orgId);
  const held = yield* current(input.orgId, input.space, person.personId);
  if (
    held.archived ||
    !kinSpaceListsRead(held.body).includes(input.list) ||
    !(yield* spaceOpenTo(person, viewer, held))
  )
    return yield* notHere;
  return viewer;
}, settled);

export const proposeAction = (people: readonly PersonIdentity[], input: KinSpaceActionInput) =>
  Actions.propose(actionSpace, people, input).pipe(settled);
export const confirmAction = (people: readonly PersonIdentity[], input: KinSpaceActionConfirm) =>
  Actions.confirm(actionSpace, people, input).pipe(settled);
export const cancelAction = Effect.fn("KinSpaces.cancel")(function* (
  people: readonly PersonIdentity[],
  input: { orgId: KinOrgId; opId: string },
) {
  yield* Actions.cancel(yield* personIn(people, input.orgId), input.opId);
}, settled);
