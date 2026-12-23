import {
  CLIENT_LINK_CHUNK,
  onVisibleProject,
  resolveMatchingWorkClients,
  workFocusSql,
  type WorkClientAccess,
  type WorkFocusPlan,
} from "./workFocusPaging.ts";
import {
  actionAvailable,
  actionGateAllowed,
  registerOpen,
  registerPolicy,
} from "./registerPolicy.ts";
import {
  registerRelations,
  registerFiles,
  registerChildren,
  registerFieldsWithLookups,
} from "./registerRelations.ts";
import { needsConfirm, spawnTarget } from "./actionEffects.ts";
import { allowedNextStates } from "../work/listMoves.ts";
import { customValues } from "./customFields.ts";
import {
  customPlan,
  encodeIds,
  isSpaceRegister,
  registerValues,
  resolveCustomRegister,
  resolveRegisterLinks,
  validMoney,
} from "./customRegisterSource.ts";
import { milestoneLinks } from "../work/projectSpine.ts";
import { parseFields } from "../work/lists.ts";
import {
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonRecordKey,
  type AvalonRecordState,
  type AvalonRegisterAction,
  type AvalonSpaceCustomField,
  type AvalonSpaceField,
  type AvalonSpaceRegister,
  type AvalonSpaceRow,
} from "@t3tools/contracts";
import { computation } from "./computed.ts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import {
  countedEntry,
  ownerZone,
  inheritedSensitive,
  invoiceDue,
  sensitiveNow,
  storedPrincipal,
  selectRecords,
  stepsOf,
  toRecord,
  type RecordRow,
} from "../work/recordRows.ts";
import {
  matchesActionPatch,
  type ListDef,
  isBankRegister,
  listDef,
  stateLabel,
  PRESETS,
  unissuedInvoice,
} from "../work/registers.ts";
import {
  allSeeMoney,
  hasLiveTeamSession,
  placesOf,
  notesSeenBy,
  clientsPlaceSeenBy,
  crmSeenBy,
  seenBy,
  teamCan,
  onEntryProject,
  type AvalonViewer,
} from "../work/teamView.ts";

export const workLists = ["work", "projects", "invoices"] as const;
export type WorkList = (typeof workLists)[number] | AvalonSpaceRegister;

const workClientAccess = Effect.fnUntraced(function* (orgId: AvalonOrgId, viewer: AvalonViewer) {
  if (!(yield* sectionOnFor(orgId, "clients"))) return null;
  if (viewer._tag === "ownerLevel") return { strict: true, led: true } satisfies WorkClientAccess;
  const people = [...new Set(viewer.people)];
  if (!people.length) return null;
  // Clients follow each reader's own switch; being on a project opens no client name.
  for (const person of people) if (!(yield* placesOf(orgId, person)).clients) return null;
  return { strict: true, led: false } satisfies WorkClientAccess;
});

const workSeesClients = (orgId: AvalonOrgId, viewer: AvalonViewer) =>
  Effect.map(workClientAccess(orgId, viewer), (access) => access !== null);

type WorkPartyLink = {
  readonly key: AvalonRecordKey;
  readonly title: string;
  readonly private: boolean;
  readonly strict: boolean;
  readonly led: boolean;
};

const resolveWorkParties = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  rows: ReadonlyArray<{ readonly partyId: string | null; readonly leadsProject: number }>,
) {
  const resolved = new Map<string, WorkPartyLink>();
  const strictIds = new Set<string>();
  const ledIds = new Set<string>();
  for (const row of rows) {
    if (row.partyId === null) continue;
    if (viewer._tag === "people" && row.leadsProject !== 1) strictIds.add(row.partyId);
    else ledIds.add(row.partyId);
  }
  const allIds = [...new Set([...strictIds, ...ledIds])];
  if (allIds.length === 0) return resolved as ReadonlyMap<string, WorkPartyLink>;
  const sql = yield* SqlClient.SqlClient;
  const ownerPrivate = viewer._tag === "ownerLevel" && !viewer.keyed;
  const needStrict = strictIds.size > 0;
  const needLed = ledIds.size > 0;
  type PartyQueryRow = {
    readonly id: string;
    readonly key: AvalonRecordKey;
    readonly title: string;
    readonly private: number;
    readonly strictOk: number;
    readonly ledOk: number;
  };
  const strictAcl = sql`${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}`;
  const ledAcl = seenBy(sql, viewer);
  const both = needStrict && needLed;
  const privateExpr = !needStrict && ownerPrivate ? sensitiveNow(sql) : sql`0`;
  const strictExpr = both
    ? sql`CASE WHEN ${strictAcl} THEN 1 ELSE 0 END`
    : needStrict
      ? sql`1`
      : sql`0`;
  const ledExpr = both ? sql`CASE WHEN ${ledAcl} THEN 1 ELSE 0 END` : needLed ? sql`1` : sql`0`;
  const aclWhere = both ? sql`((${strictAcl}) OR ${ledAcl})` : needStrict ? strictAcl : ledAcl;
  for (let offset = 0; offset < allIds.length; offset += CLIENT_LINK_CHUNK) {
    const ids = allIds.slice(offset, offset + CLIENT_LINK_CHUNK);
    const found = yield* sql<PartyQueryRow>`SELECT r.record_id AS id, r.key, r.title,
        ${privateExpr} AS private, ${strictExpr} AS strictOk, ${ledExpr} AS ledOk
      FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
        AND r.record_id IN ${sql.in(ids)} AND ${aclWhere}`;
    for (const one of found) {
      resolved.set(one.id, {
        key: one.key,
        title: one.title,
        private: one.private === 1,
        strict: one.strictOk === 1,
        led: one.ledOk === 1,
      });
    }
  }
  return resolved as ReadonlyMap<string, WorkPartyLink>;
});

export const workFields = Effect.fn("AvalonSpaces.workFields")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: WorkList,
) {
  const expenses = list === "list:expenses";
  if (expenses && (viewer.keyed || (yield* isBankRegister(orgId, "expenses")))) return null;
  if (!expenses && isSpaceRegister(list)) {
    const def = yield* resolveCustomRegister(orgId, viewer, list);
    if (def === null) return null;
    return yield* registerFieldsWithLookups(orgId, viewer, yield* customPlan(orgId, viewer, def));
  }
  const register = expenses ? "expenses" : list;
  if (!(yield* registerOpen(orgId, viewer, registerPolicy(register)))) return null;
  if (list === "invoices" && !(yield* sectionOnFor(orgId, "invoices"))) return null;
  const def = yield* listDef(orgId, register);
  if (def && def.archivedAt !== null) return null;
  const source =
    def ?? (expenses ? PRESETS.expenses : list === "invoices" ? PRESETS.invoices : undefined);
  if (!source) return null;
  const editsTask =
    list === "work" &&
    !viewer.keyed &&
    (viewer._tag === "ownerLevel" || viewer.people.length === 1);
  const fields: AvalonSpaceField[] = [
    {
      name: "title",
      label: expenses
        ? "Expense"
        : list === "work"
          ? "Task"
          : list === "projects"
            ? "Project"
            : "Invoice",
      kind: "text",
      writes: editsTask,
    },
    {
      name: "state",
      label: "Status",
      kind: "choice",
      options: source.states.map((id) => ({
        id,
        name: def ? stateLabel(def, id) : (source.stateLabels[id] ?? id),
      })),
      writes: editsTask,
    },
    { name: "owner", label: "Owner", kind: "person", writes: false },
    { name: "due", label: "Due", kind: "date", writes: false },
    { name: "updated", label: "Last changed", kind: "date", writes: false },
  ];
  if (list === "work" && (yield* workSeesClients(orgId, viewer)))
    fields.push({ name: "party", label: "Client", kind: "link", to: "clients", writes: false });
  if (expenses || list === "invoices")
    fields.push({
      name: "amount",
      label: expenses ? "Amount" : "Invoice total",
      kind: "money",
      writes: !expenses && !viewer.keyed && viewer._tag === "ownerLevel",
    });
  return fields;
});

export interface WorkPage {
  readonly offset: number;
  readonly limit: number;
  readonly openKey?: string | undefined;
  readonly needPrivate?: boolean | undefined;
  readonly focus?: WorkFocusPlan | undefined;
}
export const baseRows = Effect.fn("AvalonSpaces.baseRows")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: WorkList,
  page: WorkPage | undefined,
  extra: readonly AvalonSpaceCustomField[],
  person?: AvalonPersonId,
  relation?: { keys: readonly string[]; via?: string },
) {
  const focus = page?.focus;
  const expenses = list === "list:expenses";
  const customRef = !expenses && isSpaceRegister(list) ? list : null;
  const customDef = customRef ? yield* resolveCustomRegister(orgId, viewer, customRef) : null;
  if (
    (customRef && customDef === null) ||
    (expenses && !(yield* workFields(orgId, viewer, list)))
  ) {
    return {
      rows: [] as AvalonSpaceRow[],
      ...(page !== undefined && page.limit > 0 && focus?.kind !== "fallback"
        ? { page: { total: 0, private: false } }
        : {}),
    };
  }
  const plan = customDef ? yield* customPlan(orgId, viewer, customDef) : null;
  const program = computation(plan?.fields ?? [], customDef?.computed);
  const now = program.names.length ? yield* Clock.currentTimeMillis : 0;
  const zone = program.names.length ? yield* ownerZone(orgId) : "UTC";
  const hiddenColumns =
    plan === null
      ? []
      : [
          ...program.names,
          ...(plan.hasAmount ? ["amount"] : []),
          ...plan.storedFields
            .filter((field) => field.sensitive || field.type === "money")
            .map((field) => field.key),
        ];
  const hiddenMeta = hiddenColumns.length > 0 ? { hiddenColumns } : {};
  const registerId = expenses ? "expenses" : (customDef?.id ?? list);
  const sql = yield* SqlClient.SqlClient;
  const due = list === "invoices" && viewer._tag === "ownerLevel" ? invoiceDue(sql) : sql`r.due_at`;
  const visible = list === "projects" ? crmSeenBy(sql, viewer) : seenBy(sql, viewer);
  const relationFilter = !relation
    ? sql``
    : relation.via
      ? sql` AND json_extract(r.fields_json,${"$." + relation.via}) IN (SELECT r.record_id FROM avalon_records r WHERE r.org_id=${orgId} AND ${seenBy(sql, viewer)} AND ${countedEntry(sql)} AND r.key IN (SELECT value FROM json_each(${encodeIds(relation.keys)})))`
      : sql` AND r.key IN (SELECT value FROM json_each(${encodeIds(relation.keys)}))`;
  const where = sql`r.org_id = ${orgId} AND r.register_id = ${registerId} AND ${visible}${relationFilter}`;
  const excludeDone = !relation && page !== undefined && list !== "invoices" && !expenses;
  const baseFilter = excludeDone ? sql`${where} AND r.state <> 'done'` : where;
  const writes =
    (list === "work" || list === "invoices" || plan !== null || extra.length > 0) && !viewer.keyed;
  const member =
    writes && viewer._tag === "people" && viewer.people.length === 1 ? viewer.people[0] : undefined;
  const invoiceDef = list === "invoices" ? yield* listDef(orgId, "invoices") : undefined;
  const readJson =
    list === "invoices" || extra.length > 0 || (plan !== null && plan.storedFields.length > 0);
  const readAmount = expenses || list === "invoices" || plan?.hasAmount === true;
  const clientAccess = list === "work" ? yield* workClientAccess(orgId, viewer) : null;
  const readParty = clientAccess !== null;
  const rawPartyMatch =
    focus?.kind === "exact" &&
    focus.query !== null &&
    clientAccess !== null &&
    focus.query.checkParty
      ? yield* resolveMatchingWorkClients(orgId, viewer, focus.query.query, clientAccess)
      : null;
  const effectiveFocus: WorkFocusPlan | undefined =
    focus?.kind === "exact" && rawPartyMatch?.kind === "overflow"
      ? { kind: "fallback", preFilter: focus.clauses }
      : focus;
  const paged = page !== undefined && page.limit > 0 && effectiveFocus?.kind !== "fallback";
  const partyIds = rawPartyMatch?.kind === "ids" ? rawPartyMatch : null;
  const focusSql = effectiveFocus
    ? workFocusSql(sql, orgId, viewer, partyIds, effectiveFocus)
    : null;
  const filter = focusSql ? sql`${baseFilter} AND ${focusSql}` : baseFilter;
  const ownerPrivateParty = readParty && viewer._tag === "ownerLevel" && !viewer.keyed;
  const projectEditor =
    list === "projects" && member !== undefined && (yield* hasLiveTeamSession(orgId, member));
  const [stats] =
    paged && effectiveFocus?.kind === "empty"
      ? [{ n: 0, private: 0 }]
      : paged
        ? yield* sql<{
            n: number;
            private: number;
          }>`SELECT COUNT(*) AS n,${
            page.needPrivate === false
              ? sql`0`
              : sql`MAX(r.sensitive OR ${inheritedSensitive(sql)}${
                  ownerPrivateParty
                    ? sql` OR r.party_id IN (SELECT r.record_id FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'clients' AND ${sensitiveNow(sql)} AND ${seenBy(sql, viewer)})`
                    : sql``
                })`
          } AS private FROM avalon_records r WHERE ${filter} AND ${countedEntry(sql)}`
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
      state: AvalonRecordState;
      category: string | null;
      due: number | null;
      date: number | null;
      updated: number;
      private: number;
      minor: number | null;
      currency: string | null;
      partyId: string | null;
      leadsProject: number;
    }>`
    SELECT r.record_id AS recordId, r.key,r.rev,r.title,${readJson ? sql`r.fields_json` : sql`NULL`} AS json,r.owner_kind || ':' || r.owner_id AS owner,r.state,
      ${plan?.hasCategory ? sql`r.category` : sql`NULL`} AS category,
      ${member && list === "invoices" ? sql`r.state = 'open' AND ${onEntryProject(sql, viewer)}` : sql`0`} AS draft,
      ${due} AS due, ${plan?.hasDate ? sql`r.date_at` : sql`NULL`} AS date, r.updated_at AS updated,(r.sensitive OR ${inheritedSensitive(sql)}) AS private,
      CASE WHEN ${readAmount ? 1 : 0} THEN r.amount_minor END AS minor,
      CASE WHEN ${readAmount ? 1 : 0} THEN r.currency END AS currency,
      ${readParty ? sql`r.party_id` : sql`NULL`} AS partyId,
      ${
        readParty && viewer._tag === "people" && clientAccess.led
          ? onVisibleProject(sql, orgId, viewer)
          : sql`0`
      } AS leadsProject
    FROM avalon_records r WHERE ${key === undefined ? filter : sql`${where} AND r.key = ${key}`} AND ${countedEntry(sql)}
    ORDER BY r.updated_at DESC,r.key
    ${key !== undefined ? sql`LIMIT 1` : paged ? sql`LIMIT ${page.limit} OFFSET ${page.offset}` : sql``}`;
    const parsedByRow = readJson
      ? rows.map((row) => (row.json ? parseFields(row.json) : {}))
      : undefined;
    const links =
      plan && parsedByRow
        ? yield* resolveRegisterLinks(orgId, viewer, plan.linkFields, parsedByRow)
        : new Map();
    const files =
      person &&
      plan &&
      parsedByRow &&
      !viewer.keyed &&
      (viewer._tag === "ownerLevel" || (viewer.people.length === 1 && viewer.people[0] === person))
        ? yield* registerFiles(orgId, person, plan, parsedByRow)
        : [];
    const parties = readParty ? yield* resolveWorkParties(orgId, viewer, rows) : undefined;
    const can =
      (!relation || paged) && member && list !== "projects" && rows.length
        ? yield* teamCan(
            orgId,
            member,
            rows.flatMap(({ recordId, key, state, owner, draft }) => {
              if (list === "invoices" && !draft) return [];
              const who = storedPrincipal(owner);
              return who
                ? [
                    {
                      recordId,
                      key,
                      state,
                      owner: who,
                      states: relation ? ["dropped" as const] : [],
                    },
                  ]
                : [];
            }),
          )
        : undefined;
    return rows.map((row, index): AvalonSpaceRow => {
      const parsed = parsedByRow?.[index];
      const strictClient = viewer._tag === "people" && row.leadsProject !== 1;
      const party =
        parties && row.partyId !== null
          ? (() => {
              const found = parties.get(row.partyId);
              return found && (strictClient ? found.strict : found.led) ? found : undefined;
            })()
          : undefined;
      const privateLink =
        plan !== null &&
        parsed !== undefined &&
        plan.linkFields.some((field) => {
          const raw = parsed[field.key];
          return (
            typeof raw === "string" &&
            field.link !== undefined &&
            links.get(`${field.linkList ?? field.link}:${raw}`)?.private === true
          );
        });
      return {
        key: row.key,
        rev: row.rev,
        ...(files[index] && Object.keys(files[index]).length ? { files: files[index] } : {}),
        can: {
          edit:
            writes &&
            (list !== "invoices" ||
              (unissuedInvoice(invoiceDef, row.state, row.json ?? "{}") &&
                (extra.length > 0 || viewer._tag === "ownerLevel"))) &&
            (viewer._tag === "ownerLevel" ||
              (list === "projects"
                ? projectEditor && row.owner === `person:${member}` && !row.private
                : can?.get(row.recordId)?.edit === true)),
          remove:
            !!relation &&
            writes &&
            (viewer._tag === "ownerLevel" ||
              can?.get(row.recordId)?.states.includes("dropped") === true) &&
            (!customDef?.moves || allowedNextStates(customDef, row.state).includes("dropped")),
          ...(customDef?.moves ? { states: allowedNextStates(customDef, row.state) } : {}),
        },
        ...(expenses || row.private || party?.private || privateLink || list === "invoices"
          ? { sensitive: true }
          : {}),
        values: program.apply(
          {
            ...(plan && parsed ? registerValues(plan.storedFields, parsed, links) : {}),
            ...(extra.length && parsed ? customValues(extra, parsed) : {}),
            title: row.title,
            owner: row.owner,
            state: row.state,
            ...(plan?.hasCategory
              ? { category: row.category !== null && row.category !== "" ? row.category : null }
              : {}),
            due: row.due === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.due)),
            ...(plan?.hasDate
              ? {
                  date:
                    row.date === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.date)),
                }
              : {}),
            updated: DateTime.formatIso(DateTime.makeUnsafe(row.updated)),
            ...(readParty ? { party: party ? { key: party.key, title: party.title } : null } : {}),
            ...(readAmount
              ? {
                  amount:
                    list === "invoices"
                      ? row.minor === null || !row.currency
                        ? null
                        : { minor: row.minor, currency: row.currency }
                      : validMoney(row.minor, row.currency),
                }
              : {}),
          },
          now,
          zone,
        ),
      };
    });
  });
  if (page?.limit === 0)
    return { rows: page.openKey ? yield* select(page.openKey) : [], ...hiddenMeta };
  const rows = paged && (!stats || stats.n <= page.offset) ? [] : yield* select();
  const opened =
    page?.openKey && !rows.some((row) => row.key === page.openKey)
      ? (yield* select(page.openKey))[0]
      : undefined;
  return {
    rows,
    ...hiddenMeta,
    ...(opened !== undefined ? { opened } : {}),
    ...(stats
      ? {
          page: {
            total: stats.n,
            private: stats.private === 1 || ((expenses || list === "invoices") && stats.n > 0),
          },
        }
      : {}),
  };
});

const governs = (action: AvalonRegisterAction, values: AvalonSpaceRow["values"]) =>
  !action.when ||
  !Object.hasOwn(values, action.when.field) ||
  values[action.when.field] == null ||
  values[action.when.field] === action.when.equals;

const patchAlreadyReached = (action: AvalonRegisterAction, values: AvalonSpaceRow["values"]) =>
  Object.entries(action.patch).every(([key, value]) => values[key] === value);

const nextValues = (
  pre: AvalonSpaceRow["values"],
  input: Record<string, unknown>,
): AvalonSpaceRow["values"] => {
  const next: Record<string, AvalonSpaceRow["values"][string]> = { ...pre };
  for (const key of ["title", "state", "due"] as const)
    if (input[key] !== undefined) next[key] = input[key] as AvalonSpaceRow["values"][string];
  if (input.listCategory !== undefined)
    next.category = input.listCategory as AvalonSpaceRow["values"][string];
  else if (input.category !== undefined)
    next.category = input.category as AvalonSpaceRow["values"][string];
  if (typeof input.fields === "object" && input.fields !== null)
    for (const [key, value] of Object.entries(input.fields))
      if (value !== undefined && Object.hasOwn(pre, key))
        next[key] = value as AvalonSpaceRow["values"][string];
  return next;
};

/** Check pre/post projected values against every register action so state and `when`-field detours cannot bypass Confirm. */
export const governedTransition = Effect.fn("AvalonSpaces.governedTransition")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  key: string,
  input: Record<string, unknown> & { state?: unknown; fields?: unknown },
) {
  const actions = def.actions ?? [];
  if (!actions.length) return false;
  if (
    actions.some((action) => action.issueNumber) &&
    input.fields &&
    typeof input.fields === "object" &&
    Object.hasOwn(input.fields, "number")
  )
    return true;
  const matches = actions.filter((action) => matchesActionPatch(action, input));
  const withWhen = actions.filter((action) => action.when !== undefined);
  if (!matches.length && !withWhen.length) return false;
  const [row] = (yield* baseRows(
    orgId,
    viewer,
    `list:${def.id}`,
    { offset: 0, limit: 0, openKey: key },
    [],
  )).rows;
  if (row === undefined) {
    // Dropped rows are omitted by `countedEntry` in `baseRows`; fail closed only if the viewer can see the row.
    const sql = yield* SqlClient.SqlClient;
    const [seen] = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.register_id = ${def.id} AND r.key = ${key} AND ${seenBy(sql, viewer)} LIMIT 1`;
    if (seen === undefined) return false;
    if (matches.length) return true;
    for (const action of withWhen)
      if (!(yield* actionGateAllowed(orgId, viewer, def, action))) return true;
    return false;
  }
  const pre = row.values;
  let post = nextValues(pre, input);
  if (def.computed?.length) {
    const plan = yield* customPlan(orgId, viewer, def);
    const program = computation(plan.fields, def.computed);
    if (program.names.length) {
      const now = yield* Clock.currentTimeMillis;
      const zone = yield* ownerZone(orgId);
      post = program.apply(post, now, zone);
    }
  }
  if (matches.some((action) => governs(action, pre) || governs(action, post))) return true;
  // Block entering `when` on a row that already holds `action.patch` (closes junior -> done -> senior for every caller).
  if (
    withWhen.some(
      (action) =>
        !governs(action, pre) && governs(action, post) && patchAlreadyReached(action, pre),
    )
  )
    return true;
  // Block leaving `when` for callers who fail the action's gate while the row hasn't reached `action.patch`.
  for (const action of withWhen) {
    if (!governs(action, pre) || governs(action, post) || patchAlreadyReached(action, pre))
      continue;
    if (!(yield* actionGateAllowed(orgId, viewer, def, action))) return true;
  }
  return false;
});

export const workRows = Effect.fn("AvalonSpaces.workRows")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: WorkList,
  page: WorkPage | undefined,
  extra: readonly AvalonSpaceCustomField[],
  person?: AvalonPersonId,
) {
  const result = yield* baseRows(orgId, viewer, list, page, extra, person);
  if (!isSpaceRegister(list) || list === "list:expenses") return result;
  const def = yield* resolveCustomRegister(orgId, viewer, list);
  if (!def || (!def.lookups?.length && !def.rollups?.length)) return result;
  const rows = result.opened ? [...result.rows, result.opened] : result.rows;
  const enriched = yield* registerRelations(orgId, viewer, def, rows, baseRows);
  return {
    ...result,
    rows: enriched.slice(0, result.rows.length),
    ...(result.opened ? { opened: enriched.at(-1)! } : {}),
    hiddenColumns: [
      ...(result.hiddenColumns ?? []),
      ...(def.lookups ?? []).map((f) => f.via + "." + f.field),
    ],
  };
});

/** Only the selected record needs its notes, checked parent names and payment or step detail. */
export const openWorkRecord = Effect.fn("AvalonSpaces.openWorkRecord")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: WorkList,
  row: AvalonSpaceRow,
  now: number,
) {
  if (viewer._tag === "people" && !viewer.people.length) return;
  const customRef = isSpaceRegister(list) ? list : null;
  const customDef = customRef ? yield* resolveCustomRegister(orgId, viewer, customRef) : null;
  if (customRef && customDef === null) return;
  const registerId = customDef?.id ?? list;
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  if (list === "projects" && !clientsOn) return;
  if (list === "invoices" && !(yield* sectionOnFor(orgId, "invoices"))) return;
  const sql = yield* SqlClient.SqlClient;
  const [source] = yield* sql<RecordRow & { shownNotes: string; leadsProject: number }>`
    ${selectRecords(
      sql,
      sql`, ${notesSeenBy(sql, viewer)} AS shownNotes, ${
        list === "work" && viewer._tag === "people" ? onEntryProject(sql, viewer) : sql`1`
      } AS leadsProject`,
    )}
    WHERE r.org_id=${orgId} AND r.register_id=${registerId} AND r.key=${row.key} AND r.rev=${row.rev}
    AND ${list === "projects" ? crmSeenBy(sql, viewer) : seenBy(sql, viewer)} AND ${countedEntry(sql)}`;
  if (!source) return;
  const plainTask = list === "work" && viewer._tag === "people" && source.leadsProject !== 1;
  const strictClient = plainTask || (customDef !== null && viewer._tag === "people");
  const checklist =
    customDef?.steps === true
      ? stepsOf({ registerId: "work", stepsJson: source.stepsJson })
      : stepsOf(source);
  const parentIds = [source.projectId, source.partyId].filter((id): id is string => id !== null);
  const parents =
    clientsOn && parentIds.length > 0
      ? yield* sql<{ id: string; list: string; title: string }>`
    SELECT r.record_id AS id, r.register_id AS list, r.title FROM avalon_records r
    WHERE r.org_id=${orgId} AND r.record_id IN ${sql.in(parentIds)}
      AND ((r.register_id = 'projects' AND ${customDef ? crmSeenBy(sql, viewer) : seenBy(sql, viewer)})
        OR (r.register_id = 'clients' AND ${
          strictClient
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
  const showPayments =
    list === "invoices"
      ? source.state !== "open"
      : customDef !== null &&
        customDef.payments === true &&
        customDef.amount &&
        (viewer._tag === "ownerLevel" || (yield* allSeeMoney(orgId, viewer.people)));
  const children = customDef?.children?.length
    ? yield* registerChildren(orgId, viewer, customDef, row.key, baseRows)
    : [];
  const actions = [];
  if (customDef?.actions?.length) {
    const plan = yield* customPlan(orgId, viewer, customDef);
    const fields = computation(plan.fields, customDef.computed).fields;
    for (const action of customDef.actions) {
      if (yield* actionAvailable(orgId, viewer, customDef, row, fields, action)) {
        if (action.spawn && !(yield* spawnTarget(orgId, viewer, customDef, action.spawn))) continue;
        const { id, label } = action;
        actions.push({
          id,
          label,
          requiresConfirm: needsConfirm(action),
          ...(action.inputs && { inputs: action.inputs }),
        });
      }
    }
  }
  const paid = showPayments ? toRecord(source, now) : undefined;
  return {
    list,
    row,
    ...(customDef && (customDef.discussion !== undefined || customDef.steps !== undefined)
      ? {
          discussion: customDef.discussion === true,
          steps: customDef.steps === true,
          can: {
            discuss: customDef.discussion === true && !viewer.keyed,
            steps: customDef.steps === true && row.can.edit,
          },
        }
      : {}),
    ...(actions.length ? { actions } : {}),
    ...(children.length ? { children } : {}),
    ...(source.shownNotes.trim() ? { brief: source.shownNotes.trim() } : {}),
    ...(list === "work" && source.urgent ? { urgent: true as const } : {}),
    ...(customDef
      ? customDef.steps === true
        ? { checklist }
        : {}
      : checklist.length
        ? { checklist }
        : {}),
    ...(project ? { project } : {}),
    ...(party ? { party } : {}),
    ...(milestone ? { milestone: milestone.title } : {}),
    ...(paid?.balance ? { balance: paid.balance } : {}),
    ...(paid?.received?.minor ? { received: paid.received } : {}),
  };
});
