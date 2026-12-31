import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_FILES_TRASH_DAYS, type AvalonFileAudience } from "@t3tools/contracts/avalonFiles";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { DAY_MS } from "../durations.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { docOwnSeen } from "../docs/docRules.ts";
import { recordOpen } from "../access/recordSight.ts";
import { filesThroughRecords, spacesOpen } from "../spaceEngine/store/held.ts";
import { fileOpen } from "./fileSight.ts";
import { OFFERINGS_ORIGIN } from "../work/offerings.ts";
import { MAX_CHAIN, MAX_DEPTH } from "./names.ts";

// Who may open each folder and file, from stored rows alone: Files, a mention in chat and the
// asset route all ask here, and none of it touches the disk.

export const TRASH_MS = AVALON_FILES_TRASH_DAYS * DAY_MS;

/**
 * Who asks: a person's own tap in a signed-in client, an agent for the people behind its turn,
 * a person's coding-agent key, or Avalon itself (the backfill, each doc's file, the sweep). Avalon
 * filing what Docs or a bill already holds acts on its own authority and records `author` as the
 * one who made it. Only a person's own tap may let more people see a file or delete one for good.
 */
export type FilesActor =
  | { readonly _tag: "person"; readonly personId: AvalonPersonId; readonly ownTap: boolean }
  | {
      readonly _tag: "agent";
      readonly agentId: string;
      readonly people: ReadonlyArray<AvalonPersonId>;
      readonly forPerson?: AvalonPersonId;
      readonly wakeupId: string;
      readonly chatId?: string | undefined;
    }
  | { readonly _tag: "key"; readonly personId: AvalonPersonId; readonly keyId: string }
  | { readonly _tag: "system"; readonly author?: FilesActor };

export type Kind = "folder" | "file";
export type Audience = AvalonFileAudience | null;
export type ByKind = "person" | "agent" | "system";
export type Row = {
  readonly fileId: string;
  readonly serial: number;
  readonly kind: Kind;
  readonly parentId: string | null;
  readonly name: string;
  /** Its unique name in its folder: the name, unless another item there had it first. */
  readonly diskName: string;
  readonly audience: Audience;
  /** Avalon keeps it to the owners wherever it goes: Money, From mail and what Avalon files there. */
  readonly ownersOnly: number;
  readonly role: string | null;
  readonly recordId: string | null;
  readonly docKey: string | null;
  /** The doc is the company's What we sell. */
  readonly whatWeSell: number;
  readonly sourceKey: string | null;
  readonly docVersion: number | null;
  readonly sha256: string | null;
  readonly bytes: number | null;
  readonly mimeType: string | null;
  readonly untrusted: number;
  readonly changedAt: number;
  readonly changedByKind: ByKind;
  readonly changedById: string | null;
  /** Set when the change came through one of the person's coding-agent keys. */
  readonly changedByKey: string | null;
  readonly trashedAt: number | null;
  readonly trashedByKind: ByKind | null;
  readonly trashedById: string | null;
  readonly trashedByKey: string | null;
  /** Who could open it when it went to Trash, as `Reach` JSON: Restore never goes wider. */
  readonly trashedReach: string | null;
  /** A doc deleted in Docs before the move: kept in Trash until a person deletes it. */
  readonly trashKept: number;
  /** A doc's version here was saved after its turn read outside text (`outside_source`). */
  readonly afterReading: string | null;
  /** Saved from this person's own mailbox (`source.privateTo`): theirs alone (`privateOk`). */
  readonly privateTo: string | null;
  /** Open to this viewer only because of a Space: to read, and changed on its record. */
  readonly bySpace?: true;
};
const ROW = `f.file_id AS "fileId", f.serial, f.kind, f.parent_id AS "parentId", f.name,
  f.disk_name AS "diskName", f.trashed_reach_json AS "trashedReach",
  f.audience, f.owners_only AS "ownersOnly", f.role, f.record_id AS "recordId",
  (SELECT d.key FROM avalon_docs d WHERE d.org_id = f.org_id AND d.record_id = f.record_id) AS "docKey",
  EXISTS (SELECT 1 FROM avalon_docs d WHERE d.org_id = f.org_id AND d.record_id = f.record_id
    AND d.origin_key = '${OFFERINGS_ORIGIN}') AS "whatWeSell",
  f.source_key AS "sourceKey", f.doc_version AS "docVersion", f.sha256, f.bytes, f.mime_type AS "mimeType", f.untrusted,
  f.changed_at AS "changedAt", f.changed_by_kind AS "changedByKind", f.changed_by_id AS "changedById",
  f.changed_by_key AS "changedByKey", f.trashed_at AS "trashedAt",
  f.trashed_by_kind AS "trashedByKind", f.trashed_by_id AS "trashedById",
  f.trashed_by_key AS "trashedByKey", EXISTS (SELECT 1 FROM avalon_files_trash_kept k
    WHERE k.org_id = f.org_id AND k.record_id = f.record_id) AS "trashKept",
  (SELECT ov.outside_source FROM avalon_doc_versions ov WHERE ov.org_id = f.org_id
    AND ov.record_id = f.record_id AND ov.version = f.doc_version) AS "afterReading",
  (SELECT json_extract(pv.file_json, '$.source.privateTo') FROM avalon_doc_versions pv
    WHERE pv.org_id = f.org_id AND pv.record_id = f.record_id AND pv.version = f.doc_version
      AND json_valid(pv.file_json) AND json_extract(pv.file_json, '$.source.kind') = 'mail') AS "privateTo"`;

/** Only after the export's owner check: private mail still belongs to its reader. */
export const ownerExportTotals = Effect.fn("AvalonFiles.ownerExportTotals")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ entries: number; bytes: number }>`
    SELECT count(*) AS entries, total(bytes) AS bytes FROM (
      SELECT ${sql.literal(ROW)} FROM avalon_files f
      WHERE f.org_id = ${orgId} AND f.parent_id IS NOT NULL AND f.trashed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM json_each(f.chain_json) path
          JOIN avalon_files parent ON parent.org_id = f.org_id AND parent.file_id = path.value
          WHERE parent.trashed_at IS NOT NULL)
    ) WHERE "privateTo" IS NULL OR "privateTo" = ${personId}`;
  return row!;
});

export type Person = {
  readonly personId: AvalonPersonId;
  readonly owner: boolean;
  /** Money's own owners-only mark opens to them (`reachOf`). */
  readonly money: boolean;
};
/**
 * Every person behind the ask must be able to open an item; the owner level opens everything but
 * mail saved from someone else's own mailbox. `who` is everyone asking, the owner level included;
 * only Avalon's own filing has no one behind it.
 */
export type Viewer =
  | { readonly all: true; readonly who?: ReadonlyArray<AvalonPersonId> }
  | {
      readonly all: false;
      readonly people: ReadonlyArray<Person>;
      readonly who?: ReadonlyArray<AvalonPersonId>;
    };
const ALL: Viewer = { all: true };

/** An old name is its maker's or the owner level's to put back: others may never have seen it. */
export const mayUndoRename = (viewer: Viewer, makerId: string | null) =>
  viewer.all || viewer.people.some((person) => person.personId === makerId);

export const peopleOf = (actor: FilesActor): ReadonlyArray<AvalonPersonId> =>
  actor._tag === "person" || actor._tag === "key"
    ? [actor.personId]
    : actor._tag === "agent"
      ? actor.people
      : [];

/**
 * A role a folder gave up when Avalon made the role's folder anew: it files nothing more, and keeps
 * the client or project it gates (`client:<record>~<file>`), so giving it up opens nothing.
 */
export const released = (role: string, fileId: string) => `${role.split("~")[0]!}~${fileId}`;
/** A role Avalon files by; a given-up one is none. */
export const filingRole = (role: string | null) =>
  role === null || role.includes("~") ? null : role;
/** The parts of a role a client, project or task folder carries: `client:<record>`. */
export const roleRecord = (full: string | null) => {
  if (full === null) return undefined;
  const role = full.split("~")[0]!;
  const at = role.indexOf(":");
  return at > 0 &&
    (role.startsWith("client:") || role.startsWith("project:") || role.startsWith("task:"))
    ? role.slice(at + 1)
    : undefined;
};

/** The Space whose folder this is, given up or not. */
const roleSpace = (full: string | null) =>
  full?.startsWith("space:") === true ? full.slice("space:".length).split("~")[0]! : undefined;

export const rowsBy = (sql: SqlClient.SqlClient, where: Statement.Fragment) =>
  sql<Row>`SELECT ${sql.literal(ROW)} FROM avalon_files f WHERE ${where}`;
/** Each of `ids` and every folder above it, by id. */
export const ancestry = Effect.fn("AvalonFiles.ancestry")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const found = new Map<string, Row>();
  if (ids.length === 0) return found;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Row>`WITH RECURSIVE up(file_id, depth) AS (
      SELECT file_id, 0 FROM avalon_files WHERE org_id = ${orgId} AND file_id IN ${sql.in([...new Set(ids)])}
      UNION SELECT k.parent_id, up.depth + 1 FROM avalon_files k JOIN up ON k.file_id = up.file_id
        WHERE k.org_id = ${orgId} AND k.parent_id IS NOT NULL AND up.depth < ${MAX_DEPTH}
    )
    SELECT ${sql.literal(ROW)} FROM avalon_files f
    WHERE f.org_id = ${orgId} AND f.file_id IN (SELECT file_id FROM up)`;
  for (const row of rows) found.set(row.fileId, row);
  return found;
});
/** From the top down to the item itself; empty when an id along the way is gone. */
export const chainIn = (rows: ReadonlyMap<string, Row>, fileId: string) => {
  const chain: Array<Row> = [];
  let at: string | null = fileId;
  while (at !== null && chain.length < MAX_CHAIN) {
    const row = rows.get(at);
    if (row === undefined) return [];
    chain.unshift(row);
    at = row.parentId;
  }
  return at === null ? chain : [];
};

export const viewerOf = Effect.fn("AvalonFiles.viewerOf")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
) {
  const sql = yield* SqlClient.SqlClient;
  if (actor._tag === "system") return ALL;
  const ids = [...new Set(peopleOf(actor))];
  if (ids.length === 0) return { all: false, people: [], who: [] } satisfies Viewer;
  const rows = yield* sql<{ personId: AvalonPersonId; owner: number; money: number }>`
    SELECT p.person_id AS "personId",
      ${sql.literal(isOwnerLevelSql("p"))} AS owner,
      COALESCE(p.sees_money, 0) AS money
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.person_id IN ${sql.in(ids)} AND p.removed_at IS NULL`;
  // Someone the company doesn't know, or who has left, sees nothing: the whole ask does neither.
  if (rows.length !== ids.length) return { all: false, people: [], who: ids } satisfies Viewer;
  const people = rows.map((row) => ({
    personId: row.personId,
    owner: row.owner === 1,
    money: row.money === 1,
  }));
  return people.every((person) => person.owner)
    ? ({ all: true, who: ids } satisfies Viewer)
    : ({
        all: false,
        people: people.filter((person) => !person.owner),
        who: ids,
      } satisfies Viewer);
});
/**
 * Which entries each person sees, for judging a chain a change would leave (`sees`): the client,
 * project or task behind each role folder as its Space opens it, and each doc's
 * file by the one doc rule now (the doc and its latest version). Stored items are judged by
 * `visible`, which asks `fileOpen` itself; the two are held equal by `fileRule.test.ts`.
 */
export const recordsSeen = Effect.fn("AvalonFiles.recordsSeen")(function* (
  orgId: AvalonOrgId,
  viewer: Viewer,
  rows: Iterable<Row>,
) {
  const seen = new Map<string, ReadonlySet<string>>();
  if (viewer.all) return seen;
  const all = [...rows];
  const records = all.flatMap((row) => roleRecord(row.role) ?? []);
  const docs = all.flatMap((row) => (row.recordId === null ? [] : [row.recordId]));
  // A trashed item is also held to the gates it had when it went to Trash.
  for (const row of all)
    for (const gate of reachIn(row)?.gates ?? []) {
      const at = gate.indexOf("@");
      if (at < 0) records.push(gate);
      else docs.push(gate.slice(0, at));
    }
  for (const person of viewer.people) {
    const set = new Set(yield* gatesSeen(orgId, person.personId, [...new Set(records)]));
    for (const id of yield* docsSeen(orgId, person.personId, [...new Set(docs)])) set.add(id);
    seen.set(person.personId, set);
  }
  return seen;
});
/**
 * What gates a chain: the client, project or task behind the nearest such folder in it, and each
 * doc's file at the version Files holds. A doc is open only when that version is the latest and
 * the person reads it in Docs now: while Files is behind Docs, it is closed below the owner level.
 */
const gatesOf = (chain: ReadonlyArray<Row>) => [
  ...chain.flatMap((node) => roleRecord(node.role) ?? []).slice(-1),
  ...chain.flatMap((node) => {
    const space = roleSpace(node.role);
    if (space !== undefined) return [`space:${space}`];
    return node.recordId === null ? [] : [`${node.recordId}@${node.docVersion ?? 0}`];
  }),
];
/**
 * A chain's reach as structure, the same whoever is on the team today. Avalon's own owners-only mark
 * (`ownersOnly`) under Money (`money`) opens to people with Money; a person's "owners only"
 * (`audience`), and Avalon's mark anywhere else, to nobody below the owner level. What came from a
 * mailbox is no money's: Money's mark keeps it to the owners.
 */
export type Reach = {
  readonly owners: boolean;
  readonly money?: boolean | undefined;
  readonly gates: ReadonlyArray<string>;
  /** Saved from this person's own mailbox: theirs alone, the owner level kept out too. */
  readonly private?: string | undefined;
};
const moneyItem = (chain: ReadonlyArray<Row>) =>
  chain.at(-1)?.untrusted !== 1 && chain.some((node) => node.role === "money");
export const reachOf = (chain: ReadonlyArray<Row>): Reach => {
  const money = moneyItem(chain);
  const avalonMark = chain.some((node) => node.ownersOnly === 1);
  const privateTo = chain.at(-1)?.privateTo ?? null;
  return {
    owners: chain.some((node) => node.audience === "owners" || (!money && node.ownersOnly === 1)),
    ...(money && avalonMark ? { money: true } : {}),
    gates: [...new Set(gatesOf(chain))].toSorted(),
    ...(privateTo === null ? {} : { private: privateTo }),
  };
};
/**
 * What the one rule reads of a plain file's own row (`reachOf`; `teamView.ts` `fileChainOpen`,
 * `moneyOpen`), beyond its folders: a new file in the same folder with these is seen as it is.
 */
export const ownSight = (row: Row) => ({
  audience: row.audience,
  ownersOnly: row.ownersOnly === 1,
  untrusted: row.untrusted === 1,
});
type OwnSight = ReturnType<typeof ownSight>;
/** Two own sights alike in every part `ownSight` takes; neither given is alike too. */
export const sameSight = (a: OwnSight | undefined, b: OwnSight | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : (Object.keys(a) as Array<keyof OwnSight>).every((key) => a[key] === b[key]);

const ReachJson = Schema.fromJsonString(
  Schema.Struct({
    owners: Schema.Boolean,
    money: Schema.optional(Schema.Boolean),
    gates: Schema.Array(Schema.String),
    private: Schema.optional(Schema.String),
  }),
);
export const encodeReach = Schema.encodeEffect(ReachJson);
const readReach = Schema.decodeUnknownOption(ReachJson);
/** The reach a trashed item had when it went to Trash; an unreadable record reads as the owners'. */
export const reachIn = (row: Row): Reach | undefined =>
  row.trashedReach === null
    ? undefined
    : Option.getOrElse(readReach(row.trashedReach), () => ({ owners: true, gates: [] }));
/**
 * `after` lets someone in that `before` kept out: one person's own mail no longer theirs alone (the
 * owner level counts), the owners' or Money's no longer, or a gate gone.
 */
export const exceeds = (after: Reach, before: Reach) =>
  (before.private !== undefined && after.private !== before.private) ||
  (!after.owners &&
    (before.owners ||
      (before.money === true && after.money !== true) ||
      before.gates.some((gate) => !after.gates.includes(gate))));
/** Of these records, the ones this person may open in their Space. */
const asJson = (value: unknown) => JSON.stringify(value);
const gatesSeen = Effect.fn("AvalonFiles.gatesSeen")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string }>`SELECT r.value AS "recordId"
    FROM json_each(${asJson(recordIds)}) r
    WHERE ${recordOpen(sql, orgId, sql`r.value`, personId)}`;
  return rows.map((row) => row.recordId);
});
const docsSeen = Effect.fn("AvalonFiles.docsSeen")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; version: number }>`SELECT r.record_id AS "recordId",
      pv.version FROM avalon_docs r
    JOIN avalon_doc_versions pv ON pv.org_id = r.org_id AND pv.record_id = r.record_id
      AND pv.version = (SELECT MAX(lv.version) FROM avalon_doc_versions lv
        WHERE lv.org_id = r.org_id AND lv.record_id = r.record_id)
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(recordIds)}
      AND ${docOwnSeen(sql, personId)}`;
  return rows.map((row) => `${row.recordId}@${row.version}`);
});
export const sees = (
  viewer: Viewer,
  chain: ReadonlyArray<Row>,
  seen: ReadonlyMap<string, ReadonlySet<string>>,
) =>
  chain.length > 0 &&
  privateOk(viewer, chain) &&
  (viewer.all ||
    (viewer.people.length > 0 &&
      viewer.people.every((person) => {
        const money = person.money && moneyItem(chain);
        const held = seen.get(person.personId);
        return (
          gatesOf(chain).every((gate) => held?.has(gate) === true) &&
          chain.every((node) => {
            const trashed = reachIn(node);
            return (
              node.audience !== "owners" &&
              (node.ownersOnly !== 1 || money) &&
              (trashed === undefined ||
                (!trashed.owners &&
                  (trashed.money !== true || person.money) &&
                  trashed.gates.every((one) => held?.has(one) === true)))
            );
          })
        );
      })));
export const audienceOf = (chain: ReadonlyArray<Row>): AvalonFileAudience =>
  chain.some((node) => node.audience === "owners" || node.ownersOnly === 1) ? "owners" : "team";

export const trashedIn = (chain: ReadonlyArray<Row>) =>
  chain.some((node) => node.trashedAt !== null);

/** Everyone an ask is for, as the Spaces know them. */
const askersOf = (viewer: Viewer) => {
  const below = new Set(viewer.all ? [] : viewer.people.map((person) => person.personId as string));
  return (viewer.who ?? (viewer.all ? [] : viewer.people.map((person) => person.personId))).map(
    (id) => ({ id, owner: !below.has(id) }),
  );
};
/**
 * A file someone may open only through a record, as they see it: where it is filed, and that it is
 * in Trash, are the owners' to know unless they can open that folder too.
 */
const throughRecord = (chain: ReadonlyArray<Row>, folderSeen: boolean): ReadonlyArray<Row> => {
  const file = chain.at(-1)!;
  if (folderSeen && !trashedIn(chain)) return [...chain.slice(0, -1), { ...file, bySpace: true }];
  const top = chain[0]!;
  return [
    top,
    { ...file, parentId: top.fileId, trashedAt: null, trashedReach: null, bySpace: true },
  ];
};

/**
 * The rows of `ids` this viewer may see, each with its chain; anything else is left out. The one
 * place Files decides who may see a stored file: every person behind the ask must pass `fileOpen`,
 * the rule the Docs side and the asset route ask too, or read a field that holds it on a record
 * (`filesThroughRecords`). The owner level sees all.
 */
export const visible = Effect.fn("AvalonFiles.visible")(function* (
  orgId: AvalonOrgId,
  viewer: Viewer,
  ids: ReadonlyArray<string>,
) {
  const rows = yield* ancestry(orgId, ids);
  const out = new Map<string, ReadonlyArray<Row>>();
  const present = [...new Set(ids)].filter((id) => chainIn(rows, id).length > 0);
  if (present.length === 0) return out;
  if (!viewer.all && viewer.people.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  // Each file's folder is looked at too: whether its name may be told with a file in it.
  const asked = [
    ...new Set([...present, ...present.flatMap((id) => rows.get(id)!.parentId ?? [])]),
  ];
  const chains = new Map(asked.map((id) => [id, chainIn(rows, id)]));
  // For each person, what the folders give them; the owner level has it all but others' own mail.
  const below = new Map<string, ReadonlySet<string>>();
  if (!viewer.all)
    for (const { personId } of viewer.people) {
      const passed = yield* sql<{ fileId: string }>`SELECT s.file_id AS "fileId" FROM avalon_files s
        WHERE s.org_id = ${orgId} AND s.file_id IN ${sql.in(asked)}
          AND ${fileOpen(sql, personId)}`;
      below.set(personId, new Set(passed.map((row) => row.fileId)));
    }
  const filed = (person: string, id: string) =>
    below.get(person)?.has(id) !== false && ownMailOf(chains.get(id)!, person);
  const askers = askersOf(viewer);
  const folders = new Map(
    asked.flatMap((id) => {
      const row = chains.get(id)!.at(-1)!;
      const space = row.trashedAt === null ? roleSpace(row.role) : undefined;
      return space === undefined ? [] : [[id, space] as const];
    }),
  );
  // Asked only for what someone is short of, so an ordinary read never touches a Space.
  const spaces = new Map<string, ReadonlySet<string>>();
  for (const person of askers) {
    const short = asked.filter((id) => !filed(person.id, id));
    const open = new Set(
      yield* filesThroughRecords(
        orgId,
        person,
        short.filter((id) => chains.get(id)!.at(-1)!.kind === "file"),
      ),
    );
    const theirs = yield* spacesOpen(orgId, person, [
      ...new Set(short.flatMap((id) => folders.get(id) ?? [])),
    ]);
    for (const [id, space] of folders) if (theirs.has(space)) open.add(id);
    spaces.set(person.id, open);
  }
  const plainly = (id: string) => askers.every((person) => filed(person.id, id));
  const either = (id: string) =>
    askers.every((person) => filed(person.id, id) || spaces.get(person.id)!.has(id));
  for (const id of ids) {
    const chain = chains.get(id);
    if (chain === undefined || !either(id)) continue;
    if (plainly(id)) out.set(id, chain);
    else if (chain.at(-1)!.kind === "folder")
      out.set(id, [...chain.slice(0, -1), { ...chain.at(-1)!, bySpace: true }]);
    else out.set(id, throughRecord(chain, either(chain.at(-2)!.fileId)));
  }
  return out;
});

/**
 * The same, for opening one to read: a file in Trash still opens to whoever may read it on a
 * record that holds it, so deleting it in Files never empties a record.
 */
export const readable = Effect.fn("AvalonFiles.readable")(function* (
  orgId: AvalonOrgId,
  viewer: Viewer,
  ids: ReadonlyArray<string>,
) {
  const shown = yield* visible(orgId, viewer, ids);
  const binned = [...shown].flatMap(([id, chain]) =>
    trashedIn(chain) && chain.at(-1)!.kind === "file" ? [id] : [],
  );
  if (binned.length === 0) return shown;
  let held = new Set(binned);
  const askers = askersOf(viewer);
  for (const person of askers)
    held = held.intersection(yield* filesThroughRecords(orgId, person, [...held]));
  if (askers.length > 0) for (const id of held) shown.set(id, throughRecord(shown.get(id)!, false));
  return shown;
});

/**
 * Mail someone saved from their own mailbox is theirs alone: no one else asking, the owner level
 * included, reaches it, as the asset route and the company's export already hold it.
 */
const privateOk = (viewer: Viewer, chain: ReadonlyArray<Row>) =>
  viewer.who === undefined || viewer.who.every((person) => ownMailOf(chain, person));
const ownMailOf = (chain: ReadonlyArray<Row>, person: string) => {
  const to = chain.at(-1)?.privateTo ?? null;
  return to === null || to === person;
};

const pathText = (chain: ReadonlyArray<Row>) =>
  chain
    .slice(1, -1)
    .map((row) => row.name)
    .join(" › ");

/** A file a reader's words name: its name and place now, in Trash, gone, or locked (id only). */
type FileChip =
  | {
      readonly _tag: "open";
      readonly id: string;
      readonly name: string;
      readonly path: string;
      readonly kind: "folder" | "file";
    }
  | {
      readonly _tag: "trashed";
      readonly id: string;
      readonly name: string;
      readonly daysLeft?: number;
      readonly restorable: boolean;
    }
  | { readonly _tag: "gone" | "locked"; readonly id: string };

/**
 * Each id as this reader may see it. One they can't see reads as locked; so does one that is
 * gone, unless the reader is the owner level, who sees everything anyway: an id never tells
 * whether a file someone can't see exists.
 */
export const chips = Effect.fn("AvalonFiles.chips")(function* (
  orgId: AvalonOrgId,
  actor: FilesActor,
  ids: ReadonlyArray<string>,
) {
  const viewer = yield* viewerOf(orgId, actor);
  const shown = yield* readable(orgId, viewer, ids);
  const known = viewer.all ? yield* ancestry(orgId, ids) : new Map<string, Row>();
  const now = yield* Clock.currentTimeMillis;
  return ids.map((id): FileChip => {
    const chain = shown.get(id);
    if (chain === undefined)
      return viewer.all && !known.has(id) ? { _tag: "gone", id } : { _tag: "locked", id };
    const row = chain.at(-1)!;
    if (trashedIn(chain)) {
      const at = chain.findLast((node) => node.trashedAt !== null)!.trashedAt!;
      return {
        _tag: "trashed",
        id,
        name: row.name,
        ...(chain.findLast((node) => node.trashedAt !== null)!.trashKept === 1
          ? {}
          : { daysLeft: Math.max(0, Math.ceil((at + TRASH_MS - now) / DAY_MS)) }),
        restorable: row.trashedAt !== null,
      };
    }
    return { _tag: "open", id, name: row.name || "Files", path: pathText(chain), kind: row.kind };
  });
});
