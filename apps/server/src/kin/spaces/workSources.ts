import { customValues } from "./customFields.ts";
import { milestoneLinks } from "../work/projectSpine.ts";
import { parseFields } from "../work/lists.ts";
import type {
  KinSpaceCustomField,
  KinOrgId,
  KinRecordState,
  KinSpaceField,
  KinSpaceRow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { sectionOnFor } from "../shell/KinShell.ts";
import {
  countedEntry,
  inheritedSensitive,
  invoiceDue,
  storedPrincipal,
  selectRecords,
  stepsOf,
  toRecord,
  type RecordRow,
} from "../work/recordRows.ts";
import { listDef, stateLabel, PRESETS } from "../work/registers.ts";
import {
  hasLiveTeamSession,
  placesOf,
  notesSeenBy,
  clientsPlaceSeenBy,
  crmSeenBy,
  seenBy,
  teamCan,
  leadsEntryProject,
  type KinViewer,
} from "../work/teamView.ts";

export const workLists = ["work", "projects", "invoices"] as const;
type WorkList = (typeof workLists)[number];

export const workFields = Effect.fn("KinSpaces.workFields")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  list: WorkList,
) {
  if (viewer._tag === "people") {
    if (!viewer.people.length) return null;
    if (list !== "work")
      for (const person of viewer.people) {
        const flags = yield* placesOf(orgId, person);
        if (list === "invoices" ? !flags.money : !flags.reaches.clients) return null;
      }
  }
  if (
    list !== "work" &&
    !(yield* sectionOnFor(orgId, list === "projects" ? "clients" : "invoices"))
  )
    return null;
  const def = yield* listDef(orgId, list);
  if (def && def.archivedAt !== null) return null;
  const source = def ?? (list === "invoices" ? PRESETS.invoices : undefined);
  if (!source) return null;
  const fields: KinSpaceField[] = [
    {
      name: "title",
      label: list === "work" ? "Task" : list === "projects" ? "Project" : "Invoice",
      kind: "text",
      writes: false,
    },
    {
      name: "state",
      label: "Status",
      kind: "choice",
      options: source.states.map((id) => ({
        id,
        name: def ? stateLabel(def, id) : (source.stateLabels[id] ?? id),
      })),
      writes: false,
    },
    { name: "owner", label: "Owner", kind: "person", writes: false },
    { name: "due", label: "Due", kind: "date", writes: false },
    { name: "updated", label: "Last changed", kind: "date", writes: false },
  ];
  if (list === "invoices")
    fields.push({ name: "amount", label: "Invoice total", kind: "money", writes: false });
  return fields;
});

export interface WorkPage {
  readonly offset: number;
  readonly limit: number;
  readonly openKey?: string | undefined;
}
export const workRows = Effect.fn("KinSpaces.workRows")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  list: WorkList,
  page: WorkPage | undefined,
  extra: readonly KinSpaceCustomField[],
) {
  const sql = yield* SqlClient.SqlClient;
  const due = list === "invoices" && viewer._tag === "ownerLevel" ? invoiceDue(sql) : sql`r.due_at`;
  const visible = list === "projects" ? crmSeenBy(sql, viewer) : seenBy(sql, viewer);
  const where = sql`r.org_id = ${orgId} AND r.register_id = ${list} AND ${visible}`;
  const filter = page && list !== "invoices" ? sql`${where} AND r.state <> 'done'` : where;
  const writes = extra.length > 0 && !viewer.keyed;
  const member =
    writes && viewer._tag === "people" && viewer.people.length === 1 ? viewer.people[0] : undefined;
  const projectEditor =
    list === "projects" && member !== undefined && (yield* hasLiveTeamSession(orgId, member));
  const [stats] =
    page && page.limit > 0
      ? yield* sql<{
          n: number;
          private: number;
        }>`SELECT COUNT(*) AS n,MAX(r.sensitive OR ${inheritedSensitive(sql)}) AS private FROM kin_records r WHERE ${filter} AND ${countedEntry(sql)}`
      : [];
  const select = Effect.fnUntraced(function* (key?: string) {
    const rows = yield* sql<{
      recordId: string;
      draft: number;
      key: string;
      rev: number;
      title: string;
      json: string | null;
      owner: string;
      state: KinRecordState;
      due: number | null;
      updated: number;
      private: number;
      minor: number | null;
      currency: string | null;
    }>`
    SELECT r.record_id AS recordId, r.key,r.rev,r.title,${extra.length ? sql`r.fields_json` : sql`NULL`} AS json,r.owner_kind || ':' || r.owner_id AS owner,r.state,
      ${member && list === "invoices" ? sql`r.state = 'open' AND ${leadsEntryProject(sql, viewer)}` : sql`0`} AS draft,
      ${due} AS due, r.updated_at AS updated,(r.sensitive OR ${inheritedSensitive(sql)}) AS private,
      CASE WHEN r.register_id = 'invoices' THEN r.amount_minor END AS minor,r.currency
    FROM kin_records r WHERE ${key === undefined ? filter : sql`${where} AND r.key = ${key}`} AND ${countedEntry(sql)}
    ORDER BY r.updated_at DESC,r.key
    ${key !== undefined ? sql`LIMIT 1` : page ? sql`LIMIT ${page.limit} OFFSET ${page.offset}` : sql``}`;
    const can =
      member && list !== "projects" && rows.length
        ? yield* teamCan(
            orgId,
            member,
            rows.flatMap(({ recordId, key, state, owner, draft }) => {
              if (list === "invoices" && !draft) return [];
              const who = storedPrincipal(owner);
              return who ? [{ recordId, key, state, owner: who, states: [] }] : [];
            }),
          )
        : undefined;
    return rows.map((row): KinSpaceRow => ({
      key: row.key,
      rev: row.rev,
      can: {
        edit:
          writes &&
          (viewer._tag === "ownerLevel" ||
            (list === "projects"
              ? projectEditor && row.owner === `person:${member}` && !row.private
              : can?.get(row.recordId)?.edit === true)),
        remove: false,
      },
      ...(row.private || list === "invoices" ? { sensitive: true } : {}),
      values: {
        title: row.title,
        ...(row.json ? customValues(extra, parseFields(row.json)) : {}),
        owner: row.owner,
        state: row.state,
        due: row.due === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.due)),
        updated: DateTime.formatIso(DateTime.makeUnsafe(row.updated)),
        ...(list === "invoices"
          ? {
              amount:
                row.minor === null || !row.currency
                  ? null
                  : { minor: row.minor, currency: row.currency },
            }
          : {}),
      },
    }));
  });
  if (page?.limit === 0) return { rows: page.openKey ? yield* select(page.openKey) : [] };
  const rows = yield* select();
  const opened =
    page?.openKey && !rows.some((row) => row.key === page.openKey)
      ? (yield* select(page.openKey))[0]
      : undefined;
  return {
    rows,
    ...(stats
      ? {
          page: {
            total: stats.n,
            private: stats.private === 1 || (list === "invoices" && stats.n > 0),
            opened,
          },
        }
      : {}),
  };
});

/** Only the selected record needs its notes, checked parent names and payment or step detail. */
export const openWorkRecord = Effect.fn("KinSpaces.openWorkRecord")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  list: WorkList,
  row: KinSpaceRow,
  now: number,
) {
  if (viewer._tag === "people" && !viewer.people.length) return;
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  if (list === "projects" && !clientsOn) return;
  if (list === "invoices" && !(yield* sectionOnFor(orgId, "invoices"))) return;
  const sql = yield* SqlClient.SqlClient;
  const [source] = yield* sql<RecordRow & { shownNotes: string; leadsProject: number }>`
    ${selectRecords(
      sql,
      sql`, ${notesSeenBy(sql, viewer)} AS shownNotes, ${
        list === "work" && viewer._tag === "people" ? leadsEntryProject(sql, viewer) : sql`1`
      } AS leadsProject`,
    )}
    WHERE r.org_id=${orgId} AND r.register_id=${list} AND r.key=${row.key} AND r.rev=${row.rev}
    AND ${list === "projects" ? crmSeenBy(sql, viewer) : seenBy(sql, viewer)}`;
  if (!source) return;
  const plainTask = list === "work" && viewer._tag === "people" && source.leadsProject !== 1;
  const checklist = stepsOf(source);
  const parentIds = [source.projectId, source.partyId].filter((id): id is string => id !== null);
  const parents =
    clientsOn && parentIds.length > 0
      ? yield* sql<{ id: string; list: string; title: string }>`
    SELECT r.record_id AS id, r.register_id AS list, r.title FROM kin_records r
    WHERE r.org_id=${orgId} AND r.record_id IN ${sql.in(parentIds)}
      AND ((r.register_id = 'projects' AND ${seenBy(sql, viewer)})
        OR (r.register_id = 'clients' AND ${
          plainTask
            ? sql`${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}`
            : seenBy(sql, viewer)
        }))`
      : [];
  const project = parents.find(
    (one) => one.id === source.projectId && one.list === "projects",
  )?.title;
  const party = parents.find((one) => one.id === source.partyId && one.list === "clients")?.title;
  const { milestone } =
    clientsOn &&
    list === "work" &&
    !plainTask &&
    (source.projectId === null || project !== undefined)
      ? yield* milestoneLinks(source, viewer)
      : {};
  const invoice =
    list === "invoices" && source.state !== "open" ? toRecord(source, now) : undefined;
  return {
    list,
    row,
    ...(source.shownNotes.trim() ? { brief: source.shownNotes.trim() } : {}),
    ...(source.urgent ? { urgent: true as const } : {}),
    ...(checklist.length ? { checklist } : {}),
    ...(project ? { project } : {}),
    ...(party ? { party } : {}),
    ...(milestone ? { milestone: milestone.title } : {}),
    ...(invoice?.balance ? { balance: invoice.balance } : {}),
    ...(invoice?.received?.minor ? { received: invoice.received } : {}),
  };
});
