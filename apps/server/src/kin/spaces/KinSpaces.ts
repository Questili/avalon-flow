import {
  EnvironmentAuthorizationError,
  KIN_RECORDS_PAGE_CAP,
  KIN_SPACE_LISTS,
  KIN_SPACE_SLOTS,
  KinChatError,
  KinDealStageId,
  KinSpaceBody,
  kinSpaceAggregate,
  kinSpaceBlockKit,
  kinSpaceBlocks,
  kinSpaceCurrencyOf,
  kinSpaceDateBucket,
  kinSpaceDayIn,
  kinProspectMatches,
  kinSpaceFits,
  kinSpaceGroups,
  kinSpaceListsRead,
  kinSpaceNextDayAt,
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
  type KinSpaceInput,
  type KinSpaceList,
  type KinSpaceMissingCount,
  type KinSpaceNarrow,
  type KinSpaceOpenedRecord,
  type KinSpacePage,
  type KinSpaceProblem,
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
  type KinWorkPrincipal,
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
import { parseFields } from "../work/lists.ts";
import * as Clients from "../work/ownerClients.ts";
import { principalOfText } from "../work/projectSpine.ts";
import { ownerZone } from "../work/recordRows.ts";
import { crmSeenBy, placesOf, type KinViewer } from "../work/teamView.ts";
import { toolNamesOf } from "../work/toolNames.ts";
import * as Bar from "./bar.ts";
import { applyOps, describeOps } from "./patch.ts";
import { KIN_SPACE_PRESETS } from "./presets.ts";

/**
 * Spaces: each person's own pages of blocks over the records they may read. A definition changes
 * only by small ops, one `kin_space_shapes` row per change, Undo and restore walking back. Rows
 * are read per viewer through each list's own read, so access lives in the data, never in a
 * definition; every change, to a row or a definition, goes through `Operations.run`.
 */

const BodyJson = Schema.fromJsonString(KinSpaceBody);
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
const parsedOf = (json: string | null): Parsed => ({
  body: json === null ? null : Option.getOrNull(decodeBody(json)),
  json,
  hash: viewHash(json ?? ""),
});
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

const parsedAt = Effect.fn("KinSpaces.parsedAt")(function* (
  orgId: KinOrgId,
  space: string,
  personId: KinPersonId,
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
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ rev: number; undoTo: number }>`SELECT rev, undo_to AS "undoTo"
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
  readonly stored: Parsed | null;
  readonly space: string;
}) => {
  const kept = now.stored?.body != null ? now.stored.walked : presetWalks.get(now.space);
  if (kept !== undefined) return kept;
  const walked = {
    byId: new Map(kinSpaceBlocks(now.body).map((block) => [block.id, block] as const)),
    lists: kinSpaceListsRead(now.body),
  };
  if (now.stored?.body != null) now.stored.walked = walked;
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
    WHERE org_id = ${orgId} AND person_id = ${personId} ORDER BY space_id`;
  return [...new Set([...Object.keys(KIN_SPACE_PRESETS), ...stored.map((row) => row.id)])];
});

/** This person's definition, and its revision (0: none yet, the starter one). */
const current = Effect.fn("KinSpaces.current")(function* (
  orgId: KinOrgId,
  space: string,
  personId: KinPersonId,
) {
  const stored = yield* latest(orgId, space, personId);
  const preset = KIN_SPACE_PRESETS[space];
  const body = stored?.body ?? preset;
  if (body === undefined) return yield* unknownSpace;
  return {
    space,
    body,
    rev: stored?.rev ?? 0,
    stored,
    from: stored?.body == null ? ("starter" as const) : ("mine" as const),
    bodyHash: stored?.body == null ? presetHash(space, body) : stored.hash,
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
  /** Every key this reader may see in the list, built on first need. */
  keys?: ReadonlySet<string>;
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

const recordsStamp = Effect.fn("KinSpaces.recordsStamp")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [stats] = yield* sql<{ count: number; maxUpdated: number }>`SELECT
      COUNT(*) AS count, COALESCE(MAX(updated_at), 0) AS "maxUpdated"
    FROM kin_records WHERE org_id = ${orgId} AND register_id IN ${sql.in(SOURCE_REGISTERS)}`;
  const registers = yield* sql<{ id: string; def: string }>`SELECT
      register_id AS id, COALESCE(definition_json, '') AS def
    FROM kin_registers WHERE org_id = ${orgId} AND register_id IN ${sql.in(SOURCE_REGISTERS)}
    ORDER BY register_id`;
  return {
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
  const { records, registers } = yield* recordsStamp(orgId);
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  const dealsOn = yield* sectionOnFor(orgId, "deals");
  const zone = yield* ownerZone(orgId);
  const sections = `${clientsOn ? 1 : 0}${dealsOn ? 1 : 0}`;
  const orgToken = `${seq}:${records}:${sections}:${viewHash(registers)}`;
  let placesKey = "owner";
  if (viewer._tag === "people") {
    const parts: Array<string> = [];
    for (const personId of viewer.people) {
      const p = yield* placesOf(orgId, personId).pipe(
        Effect.orElseSucceed(() => ({ clients: false, docs: false, money: false })),
      );
      parts.push(`${personId}:${p.clients ? 1 : 0}${p.money ? 1 : 0}`);
    }
    placesKey = parts.join(",");
  }
  const day = kinSpaceDayIn(zone)(now);
  return {
    seq,
    zone,
    orgToken,
    token: `${orgToken}:${placesKey}`,
    stamp: viewHash(
      `${sections}:${registers}:${placesKey}:${viewerKeyOf(viewer, me)}:${zone}:${day}`,
    ),
  };
});

const parseFieldsFast = (json: string): Record<string, unknown> =>
  json === "{}" || json === "" ? {} : parseFields(json);

/** Clients as `viewer` may read them, through Clients' own scoping. */
const readClientsForViewer = Effect.fn("KinSpaces.readClients")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  me: string,
  _params: KinSpaceSourceParams,
  owner: KinWorkPrincipal | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const ownerLevel = viewer._tag === "ownerLevel";
  let works = ownerLevel;
  if (viewer._tag === "people") {
    if (viewer.people.length === 0) return null;
    works = true;
    for (const personId of viewer.people) {
      yield* Clients.reader([{ _tag: "person", orgId, personId }], orgId);
      if (!(yield* placesOf(orgId, personId)).clients) works = false;
    }
  }
  if (owner !== undefined && !works) return null;
  const where = yield* partiesWhere(orgId, { active: true }, viewer);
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
    add: ownerLevel || works,
  };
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
  _params: KinSpaceSourceParams,
  owner: KinWorkPrincipal | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  if (viewer._tag === "people") {
    if (viewer.people.length === 0) return null;
    for (const personId of viewer.people) {
      if (!(yield* placesOf(orgId, personId)).clients) return null;
    }
  }
  const seen = yield* dealValuesSeen(orgId, viewer);
  const { stages } = yield* stagesOf(orgId);
  const defaultStage = stages[0]?.id ?? "new";
  const stored = yield* sql<DealSpaceRow>`SELECT r.key, r.rev, r.title,
      r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", r.fields_json AS "fieldsJson",
      r.due_at AS "dueAt", r.sensitive, p.key AS "partyKey", p.title AS "partyTitle"
    FROM kin_records r
    LEFT JOIN kin_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
    WHERE r.org_id = ${orgId} AND r.register_id = 'deals' AND r.state = 'open'
      AND ${crmSeenBy(sql, viewer)}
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

/**
 * The lists `viewer` may read, each with its fields and their rows, cached per `(viewer, seq)`.
 * A list refused to them anywhere else is left out here too.
 */
const readLists = Effect.fn("KinSpaces.readLists")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  lists: ReadonlyArray<KinSpaceList>,
  viewer: KinViewer,
  params: KinSpaceSourceParams = {},
  narrow: KinSpaceNarrow = {},
) {
  const person = yield* personIn(people, orgId);
  const me = `person:${person.personId}`;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const narrowedTo =
    narrow.owner === undefined || (!lists.includes("deals") && !lists.includes("clients"))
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
  const stamp = narrowedTo === undefined ? token$.stamp : viewHash(`${token$.stamp}:${narrowedTo}`);
  const cache = cacheFor(sql, orgId, viewerKeyOf(viewer, me), orgToken, token, now);
  const out: Array<LoadedList> = [];
  for (const list of lists) {
    const id = narrowedTo !== undefined ? `${list}@${narrowedTo}` : list;
    const owner = narrow.owner;
    if (cache.lists.has(id)) {
      const hit = cache.lists.get(id);
      if (hit !== null && hit !== undefined) out.push(hit);
      continue;
    }
    // A section the company switched off shows nothing here, as everywhere else.
    if (!(yield* sectionOnFor(orgId, list))) {
      cache.lists.set(id, null);
      continue;
    }
    if (list === "clients") {
      const read = yield* readClientsForViewer(orgId, viewer, me, params, owner).pipe(
        Effect.catchIf(refusedRead, () => Effect.succeed(null)),
      );
      if (read === null) {
        cache.lists.set(id, null);
        continue;
      }
      const loaded: LoadedList = {
        list,
        id,
        fields: yield* fieldsFor(orgId, list, read.full, read.ownerLevel),
        rows: read.rows,
        add: read.add,
      };
      cache.lists.set(id, loaded);
      out.push(loaded);
    } else {
      const read = yield* readDealsForViewer(orgId, viewer, params, owner).pipe(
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
      const loaded: LoadedList = { list, id, fields, rows: read.rows, add: true };
      cache.lists.set(id, loaded);
      out.push(loaded);
    }
  }
  return { lists: out, cache, me, now, seq, stamp, zone };
});

/** Who is asking, as a person: their own session, or the person an agent's turn works for. */
export type SpaceCaller = {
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
  const { lists } = yield* readLists(people, orgId, KIN_SPACE_LISTS, viewer);
  return new Map(lists.map((one) => [one.list, one] as const));
});

/** A revision's stored text and where its Undo goes, unparsed (rev 0: the starter). */
const rawAt = Effect.fn("KinSpaces.rawAt")(function* (
  orgId: KinOrgId,
  space: string,
  personId: KinPersonId,
  rev: number,
) {
  if (rev === 0) return { json: null, undoTo: 0 };
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string | null; undoTo: number }>`SELECT body_json AS json,
      undo_to AS "undoTo" FROM kin_space_shapes
    WHERE org_id = ${orgId} AND space_id = ${space} AND person_id = ${personId} AND rev = ${rev}`;
  return row;
});

const refused = (rev: number, errors: ReadonlyArray<KinSpaceProblem>) =>
  ({ ok: false, rev, errors }) as const;

/**
 * A change to this person's own definition: ops applied whole or not at all, an Undo of their
 * last change, or a restore of any earlier revision (0: the starter). Ops made over an older
 * revision are applied to the latest when they still fit. Only this person's page changes.
 */
export const shape = Effect.fn("KinSpaces.shape")(function* (
  caller: SpaceCaller,
  input: KinSpaceShapeInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const refresh = yield* KinRefreshObserver;
  const { orgId, space } = input;
  const { personId } = yield* personIn([caller.person], orgId);
  const ops = yield* Operations.resolve();
  const outcome = yield* ops.run("space.shape", caller.operations, {
    target: space,
    args: {
      space,
      ...(input.ops === undefined ? {} : { ops: input.ops.map((one) => one.op) }),
      ...(input.undo === true ? { undo: true } : {}),
      ...(input.restore === undefined ? {} : { restore: input.restore }),
    },
    statusOf: (result: KinSpaceShapeResult) => (result.ok ? "ok" : "error"),
    errorOf: (result: KinSpaceShapeResult) =>
      result.ok ? null : result.errors.map((one) => one.code).join(","),
    execute: Effect.fn("KinSpaces.writeShape")(function* () {
      const now = yield* current(orgId, space, personId);
      const chosen = [input.ops !== undefined, input.undo === true, input.restore !== undefined];
      if (chosen.filter(Boolean).length !== 1)
        return refused(now.rev, [
          { code: "bad_value", message: "Send exactly one of ops, undo or restore." },
        ]);
      if (input.ops === undefined && input.rev !== undefined && input.rev !== now.rev)
        return refused(now.rev, [
          {
            code: "stale",
            message: "This layout changed. Check the latest layout before trying again.",
            allowed: [String(now.rev)],
          },
        ]);
      let next: { body: KinSpaceBody | null; json: string | null; undoTo: number };
      let receipt: string;
      let rebasedFrom: number | undefined;
      if (input.ops !== undefined) {
        if (input.rev !== undefined && input.rev > now.rev)
          return refused(now.rev, [
            {
              code: "stale",
              message: `There is no rev ${input.rev} yet; the latest is ${now.rev}.`,
              allowed: [String(now.rev)],
            },
          ]);
        const readable = yield* readableFields(
          caller.people,
          orgId,
          yield* viewerFor(caller.people, orgId),
        );
        const applied = applyOps(now.body, input.ops, (list) => readable.get(list)?.fields);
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
        next = { body: applied.body, json: yield* encodeBody(applied.body), undoTo: now.rev };
        receipt = input.why ?? describeOps(now.body, input.ops);
      } else if (input.undo === true) {
        if (now.stored === null)
          return refused(now.rev, [
            { code: "bad_value", message: "There is nothing to undo; this is the starter layout." },
          ]);
        // Walk past any duplicate earlier revisions so Undo never gets stuck on an identical copy;
        // stored text is compared, and only the revision it lands on is parsed.
        const visited = new Set<number>([now.rev]);
        let stepRev = now.stored.undoTo;
        let back = yield* rawAt(orgId, space, personId, stepRev);
        while (back !== undefined && stepRev > 0 && !visited.has(stepRev)) {
          visited.add(stepRev);
          if (back.json !== now.stored.json) break;
          stepRev = back.undoTo;
          back = yield* rawAt(orgId, space, personId, stepRev);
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
        const back = yield* rawAt(orgId, space, personId, rev);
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
      // starter, and is a change: it is what makes the space theirs to see.
      const bringsIn =
        unchanged &&
        now.stored === null &&
        input.ops?.some((one) => one.op === "dock" && one.show) === true &&
        (yield* starterWaits(caller.people, orgId, space, 0));
      const bodyJson = bringsIn ? null : next.json;
      if (unchanged && !bringsIn) {
        return {
          ok: true as const,
          rev: now.rev,
          receipt: "No change",
          ...(rebasedFrom === undefined ? {} : { rebasedFrom }),
        };
      }
      const rev = now.rev + 1;
      const actor = caller.operations.actor;
      yield* sql`INSERT INTO kin_space_shapes
          (org_id, space_id, person_id, rev, body_json, undo_to, set_by, via, set_at, why)
        VALUES (${orgId}, ${space}, ${personId}, ${rev}, ${bodyJson}, ${next.undoTo},
          ${actor.kind === "agent" ? `agent:${actor.agentId}` : `person:${personId}`},
          ${caller.operations.via}, ${at}, ${input.why ?? receipt})`;
      // Their open screens hear the shell, and rebuild only their own view.
      yield* refresh.touch(orgId, "shell");
      return {
        ok: true as const,
        rev,
        receipt,
        ...(rebasedFrom === undefined ? {} : { rebasedFrom }),
      };
    }),
  });
  return outcome.value;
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
  personId: KinPersonId,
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
      why: row.why,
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
  return yield* historyOf(input.orgId, input.space, person.personId, input.before);
}, settled);

const sourceRowsCached = (
  cache: ViewerCache,
  source: KinSpaceSource,
  list: LoadedList,
  context: KinSpaceContext,
  needSort: boolean,
): ReadonlyArray<KinSpaceRow> => {
  const filterKey = JSON.stringify({
    list: list.id,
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
      list.rows,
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

const summariesForPages = Effect.fn("KinSpaces.summariesForPages")(function* (
  pages: ReadonlyArray<{ readonly page: KinSpacePage; readonly param?: string }>,
  lists: ReadonlyArray<LoadedList>,
  cache: ViewerCache,
  base: KinSpaceContext,
  forOutline = false,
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
        const list = listByName.get(block.source.list);
        if (list === undefined) continue;
        const kept = sourceRowsCached(cache, block.source, list, context, true);
        if (!hasSensitive && kept.some((row) => row.sensitive === true)) hasSensitive = true;
        const groupBy =
          block.layout === "board"
            ? (block.groupBy ?? list.fields.find(kinSpaceFits.group)?.name)
            : block.groupBy;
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
          count: kept.length,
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
        const kept = sourceRowsCached(cache, block.source, list, context, false);
        if (!hasSensitive && kept.some((row) => row.sensitive === true)) hasSensitive = true;
        const sumField = block.agg.op === "sum" ? block.agg.field : undefined;
        const currency = kinSpaceCurrencyOf(block.agg, kept);
        const sums = kinSpaceAggregate(block.agg, kept, currency);
        const unseen =
          sumField !== undefined &&
          kept.length > 0 &&
          kept.every((row) => kinSpaceValueKey(row.values[sumField]) === null);
        const along = block.type === "chart" ? block.axis : block.groupBy;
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

/** Full view build including whether any counted row is confidential across all pages. */
export const viewWithMeta = Effect.fn("KinSpaces.viewWithMeta")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceInput,
  viewer: KinViewer,
  forOutline = false,
) {
  const { orgId } = input;
  const person = yield* personIn(people, orgId);
  const now$ = yield* current(orgId, input.space, person.personId);
  const { body, rev, from, bodyHash } = now$;
  const { lists, cache, me, now, seq, stamp, zone } = yield* readLists(
    people,
    orgId,
    walkOf(now$).lists,
    viewer,
    {},
    input.narrow,
  );
  const names = yield* toolNamesOf(orgId, null);

  const pagesToSummarize: Array<{ readonly page: KinSpacePage; readonly param?: string }> =
    body.pages.filter((page) => page.param === undefined).map((page) => ({ page }));

  const opened: Array<KinSpaceOpenedRecord> = [];
  if (input.openPage !== undefined && input.openKey !== undefined) {
    const openedPage = body.pages.find(
      (page) => page.id === input.openPage && page.param === "key",
    );
    if (openedPage !== undefined) {
      pagesToSummarize.push({ page: openedPage, param: input.openKey });
      const listByName = new Map(lists.map((one) => [one.list, one] as const));
      const seenLists = new Set<KinSpaceList>();
      const stack: Array<KinSpaceBlock> = [];
      for (let i = openedPage.blocks.length - 1; i >= 0; i -= 1) stack.push(openedPage.blocks[i]!);
      while (stack.length > 0) {
        const block = stack.pop()!;
        if (block.hidden === true) continue;
        if (block.type === "container") {
          for (let i = block.blocks.length - 1; i >= 0; i -= 1) stack.push(block.blocks[i]!);
        } else if (block.type === "record" && !seenLists.has(block.list)) {
          seenLists.add(block.list);
          const found = listByName.get(block.list)?.rows.find((row) => row.key === input.openKey);
          if (found !== undefined) opened.push({ list: block.list, row: found });
        }
      }
    }
  }

  const { summaries, hasSensitive } = yield* summariesForPages(
    pagesToSummarize,
    lists,
    cache,
    { me, now, zone },
    forOutline,
  );
  const listSensitive = lists.some((one) => one.rows.some((row) => row.sensitive === true));
  const openedSensitive = opened.some((one) => one.row.sensitive === true);
  return {
    hasSensitive: hasSensitive || listSensitive || openedSensitive,
    bodyHash,
    view: {
      space: input.space,
      body,
      from,
      rev,
      ...(yield* historyOf(orgId, input.space, person.personId).pipe(
        Effect.map(({ notes, next }) => ({
          history: notes,
          ...(next === undefined ? {} : { historyBefore: next }),
        })),
      )),
      can: { add: lists.filter((one) => one.add).map((one) => one.list) },
      me,
      people: [
        ...[...names.people].map(([id, name]) => ({ id: `person:${id}`, name })),
        ...[...names.agents].map(([id, name]) => ({ id: `agent:${id}`, name })),
      ],
      lists: lists.map((one) => {
        const page = one.rows.slice(0, SPACE_LIST_PAGE);
        const more = Math.max(0, one.rows.length - page.length);
        return {
          list: one.list,
          fields: one.fields,
          rows: page,
          more,
          total: one.rows.length,
          nextCursor: more > 0 ? `o:${page.length}` : null,
        };
      }),
      summaries,
      ...(opened.length > 0 ? { opened } : {}),
      seq,
      stamp,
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
  const offset = yield* offsetOf(input.cursor);
  const limit = Math.max(1, Math.min(input.limit ?? SPACE_LIST_PAGE, KIN_RECORDS_PAGE_CAP));
  const now$ = yield* current(orgId, input.space, person.personId);
  const block = walkOf(now$).byId.get(input.part);
  if (block === undefined || !("source" in block))
    return yield* invalid(`There is no data part ${input.part} in this space.`);
  const viewer = yield* viewerFor(people, orgId);
  const { lists, cache, me, now, seq, stamp, zone } = yield* readLists(
    people,
    orgId,
    [block.source.list],
    viewer,
    {},
    input.narrow,
  );
  const list = lists[0];
  if (list === undefined)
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
    const slice = kept.slice(from, from + size);
    const next = from + slice.length;
    return {
      rows: slice,
      total: kept.length,
      nextCursor: next < kept.length ? `o:${next}` : null,
      seq,
      stamp,
      asOf: isoOf(now),
    };
  };
  if (input.prospectSearch !== undefined || input.sinceSeq === undefined || offset !== 0)
    return page(offset, limit);
  const windowSize = Math.max(1, input.window ?? input.limit ?? SPACE_LIST_PAGE);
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
) {
  const { orgId } = input;
  const person = yield* personIn(people, orgId);
  const now$ = yield* current(orgId, input.space, person.personId);
  const block = walkOf(now$).byId.get(input.part);
  if (block === undefined || !("source" in block)) return null;
  const { lists, cache, me, now, zone } = yield* readLists(
    people,
    orgId,
    [block.source.list],
    viewer,
  );
  const list = lists[0];
  if (list === undefined) return { block, rows: [] as ReadonlyArray<KinSpaceRow> };
  return {
    block,
    rows: sourceRowsCached(
      cache,
      block.source,
      list,
      { me, now, zone, ...(input.param === undefined ? {} : { param: input.param }) },
      true,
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
  if (viewer._tag === "people") {
    if (viewer.people.length === 0) return true;
    for (const personId of viewer.people)
      if (!(yield* placesOf(orgId, personId)).clients) return true;
  }
  if (yield* sectionOnFor(orgId, "clients")) {
    const where = yield* partiesWhere(orgId, { prospect: true }, viewer);
    const [one] = yield* sql<{ one: number }>`SELECT 1 AS one FROM kin_records c
      WHERE ${sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where])}
      LIMIT 1`;
    if (one !== undefined) return false;
  }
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
 * The spaces this person has, by the name their definition gives each. The starter Prospects is
 * left out while it would be empty and they never changed it; `all` keeps it, out of the dock,
 * for their agent, whose `dock` change (or any other) brings it in.
 */
const listedSpaces = Effect.fn("KinSpaces.listedSpaces")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  options: { readonly all?: boolean } = {},
) {
  const person = yield* personIn(people, orgId);
  const spaces = [];
  for (const id of yield* spaceIds(orgId, person.personId)) {
    const found = yield* current(orgId, id, person.personId).pipe(Effect.option);
    if (Option.isNone(found)) continue;
    const waiting = yield* starterWaits(people, orgId, id, found.value.rev);
    if (waiting && options.all !== true) continue;
    spaces.push({
      id,
      name: found.value.body.name,
      rev: found.value.rev,
      mine: found.value.from === "mine",
      dock: !waiting && found.value.body.dock !== false,
    });
  }
  return { person, spaces };
});

export const list = Effect.fn("KinSpaces.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const { person, spaces } = yield* listedSpaces(people, orgId);
  return { spaces, bar: yield* Bar.forViewer(person, spaces) };
}, settled);

export const setBar = Effect.fn("KinSpaces.setBar")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: KinSpaceSetBarInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { person, spaces } = yield* listedSpaces(people, input.orgId);
      return yield* Bar.save(person, spaces, input);
    }),
  );
}, settled);

const SLOT_WHAT: Record<(typeof KIN_SPACE_SLOTS)[number], string> = {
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
  const { spaces } = yield* listedSpaces(people, orgId, { all: true });
  const readable = yield* readableFields(people, orgId, viewer);
  const clients = readable.get("clients");
  const deals = readable.get("deals");
  return {
    spaces,
    blocks: kinSpaceBlockKit(),
    sources: [...readable.values()].map((one) => ({ list: one.list, fields: one.fields })),
    ops: [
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
    slots: KIN_SPACE_SLOTS.map((id) => ({ id, what: SLOT_WHAT[id] })),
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
  const { body } = yield* current(orgId, input.space, personId);
  if (!kinSpaceListsRead(body).includes(input.change.list))
    return yield* invalid(`This space doesn't show ${input.change.list}.`);
  const ops = yield* Operations.resolve();
  const c = input.change;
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
