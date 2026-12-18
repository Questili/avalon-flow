import {
  KIN_SCOPE_OWNERS,
  KinChatError,
  KinRecordKey,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../../dayText.ts";

import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { parseFields } from "../../work/lists.ts";
import {
  filesKeptToOwners,
  keySensitive,
  parseChanges,
  workFailure,
  type FieldChange,
} from "../../work/recordRows.ts";
import { listDef, type FieldDef, type ListDef } from "../../work/registers.ts";
import { KIN_OWNER_LEVEL, crmSeenBy, keyedViewer, viewerOfPeople } from "../../work/teamView.ts";
import {
  customPlan,
  registerValues,
  resolveCustomRegister,
  type CustomPlan,
} from "../customRegisterSource.ts";
import { workflowClient, availableClient } from "./scope.ts";
import { workflowRecord } from "./recordAccess.ts";
import { DEAL_WON, eventSource, processGuide } from "./validate.ts";
import {
  visitProcess,
  writesTeamEntries,
  type Start,
  type Process,
  type Value,
  type Values,
} from "./model.ts";
import { FORBIDDEN_KEYS, defineOwnValue } from "./values.ts";

const TEAM_SAFE_VIEWER = viewerOfPeople([]);

const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });
const unavailableDeal = refused("The deal is no longer available for this task.");
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const missing = (message: string) => new KinChatError({ reason: "not_found", message });

const setProp = (target: Record<string, Value>, key: string, value: Value) => {
  if (!FORBIDDEN_KEYS.has(key)) defineOwnValue(target, key, value);
};

const normalizeNumber = (raw: string | null): number | null => {
  if (raw === null || raw.trim() === "") return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Object.is(parsed, -0) ? 0 : parsed;
};

const referencedFields = (process: Process): ReadonlySet<string> => {
  const fields = new Set<string>();
  const add = (name: string) => {
    fields.add(
      (process.start.when === "created" || process.start.when === "changed") &&
        name.startsWith("before.")
        ? name.slice(7)
        : name,
    );
  };
  if ("field" in process.start && process.start.field !== undefined) {
    add(process.start.field);
  }
  visitProcess(process, {
    onTerm: (term) => {
      if (term !== null && typeof term === "object" && "field" in term) add(term.field);
    },
  });
  return fields;
};

interface ResolvedSource {
  readonly list: string;
  readonly registerId: string;
  readonly clientsOn: boolean;
  readonly customDef: ListDef | null;
  readonly plan: CustomPlan | null;
  readonly allowedFields: ReadonlySet<string>;
  readonly fieldKinds: ReadonlyMap<string, FieldDef["type"] | "link-clients" | "link-projects">;
  /** A custom list only owner-level people see: its workflow's work stays with them. */
  readonly owners?: true;
}

const PRIVATE_LIST_STEPS =
  "A workflow on a private list only makes tasks for owners and co-owners, asks for review or messages its maker.";

const resolveSource = Effect.fn("KinPrograms.resolveSource")(function* (
  orgId: KinOrgId,
  start: Start,
) {
  const list = eventSource(start);
  if (list === null) return yield* refused("That change cannot start a workflow.");
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  const allowed = new Set<string>(["key", "rev", "list", "state", "title", "owner", "due"]);
  const fieldKinds = new Map<string, FieldDef["type"] | "link-clients" | "link-projects">();
  if (list === "deals") {
    if (!(yield* sectionOnFor(orgId, "deals")))
      return yield* refused("Turn on Clients and Deals to use this workflow.");
    return {
      list,
      registerId: list,
      clientsOn,
      customDef: null,
      plan: null,
      allowedFields: new Set(["state", "client"]),
      fieldKinds,
    } satisfies ResolvedSource;
  }
  if (clientsOn) {
    allowed.add("client");
    fieldKinds.set("client", "link-clients");
    if (list !== "projects") {
      allowed.add("project");
      fieldKinds.set("project", "link-projects");
    }
  }

  if (list === "work" || list === "projects") {
    if (list === "projects" && !clientsOn) {
      return yield* refused("Projects are not available while Clients is turned off.");
    }
    const def = yield* listDef(orgId, list);
    if (def !== undefined && def.archivedAt !== null) {
      return yield* refused("That list is archived and cannot be read by this workflow.");
    }
    return {
      list,
      registerId: list,
      clientsOn,
      customDef: null,
      plan: null,
      allowedFields: allowed,
      fieldKinds,
    } satisfies ResolvedSource;
  }

  const teamDef = yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, list);
  // Created and changed starts are queued by a trigger that skips sensitive entries.
  const ownersDef =
    teamDef === null && start.when === "date"
      ? yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, list, "owners")
      : null;
  const customDef = teamDef ?? ownersDef;
  if (customDef === null) {
    return yield* refused(
      "That list is not an accessible team list. On a private list a workflow starts from a date.",
    );
  }
  // Project with a non-money team viewer so amount, money, sensitive, file and retired fields never leak.
  const plan = yield* customPlan(orgId, TEAM_SAFE_VIEWER, customDef);
  if (plan.hasCategory) allowed.add("category");
  if (plan.hasDate) allowed.add("date");
  for (const field of plan.storedFields) {
    allowed.add(field.key);
    fieldKinds.set(
      field.key,
      field.type === "link" && (field.link === "clients" || field.link === "projects")
        ? field.link === "clients"
          ? "link-clients"
          : "link-projects"
        : field.type,
    );
  }
  return {
    list,
    registerId: customDef.id,
    clientsOn,
    customDef,
    plan,
    allowedFields: allowed,
    fieldKinds,
    ...(ownersDef === null ? {} : { owners: true as const }),
  } satisfies ResolvedSource;
});

export const workflowGuide = Effect.fn("SpaceProcesses.workflowGuide")(function* (
  orgId: KinOrgId,
  readable: readonly string[],
) {
  const won = yield* resolveSource(orgId, DEAL_WON).pipe(
    Effect.as(true),
    Effect.catchTags({ KinChatError: () => Effect.succeed(false) }),
  );
  return processGuide(readable, won);
});

const checkedSource = Effect.fn("SpaceProcesses.checkedSource")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  const source: ResolvedSource = yield* resolveSource(orgId, process.start);
  for (const field of referencedFields(process)) {
    if (!source.allowedFields.has(field)) {
      return yield* refused(`Field "${field.slice(0, 40)}" is not accessible to this workflow.`);
    }
  }

  const { start } = process;
  if (
    start.when === "date" &&
    start.field !== "due" &&
    !(start.field === "date" && source.plan?.hasDate) &&
    source.fieldKinds.get(start.field) !== "date"
  )
    return yield* invalid("Choose the due date or a shared date field on this list.");
  if (source.owners && writesTeamEntries(process)) return yield* refused(PRIVATE_LIST_STEPS);
  return source;
});

/** Whether the workflow reads a private list, so its work must stay with owner-level people. */
export const validateInputs = Effect.fn("SpaceProcesses.validateInputs")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  if ("list" in process.start) {
    return { owners: (yield* checkedSource(orgId, process)).owners === true };
  } else if (referencedFields(process).size) {
    return yield* invalid("Choose a record change to use record fields in this workflow.");
  }
  return { owners: false };
});

type SafeLinks = ReadonlyMap<string, string>;

const resolveSafeLinks = Effect.fn("KinPrograms.resolveSafeLinks")(function* (
  orgId: KinOrgId,
  clientsOn: boolean,
  tokens: ReadonlyArray<string>,
) {
  const resolved = new Map<string, string>();
  if (!clientsOn) return resolved as SafeLinks;
  const unique = [...new Set(tokens.filter((token) => token !== ""))];
  if (unique.length === 0) return resolved as SafeLinks;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    id: string;
    list: string;
    key: string;
  }>`SELECT r.record_id AS id, r.register_id AS list, r.key
    FROM kin_records r
    WHERE r.org_id = ${orgId}
      AND r.register_id IN ('clients', 'projects')
      AND (r.record_id IN ${sql.in(unique)} OR r.key IN ${sql.in(unique)})
      AND r.confirmed = 1
      AND NOT ${keySensitive(sql)}
      AND NOT ${filesKeptToOwners(sql)}
      AND (r.scope_id IS NULL OR (r.scope_id <> ${KIN_SCOPE_OWNERS} AND r.scope_id NOT LIKE 'private:%'))
      AND ${crmSeenBy(sql, keyedViewer(KIN_OWNER_LEVEL))}`;
  for (const row of rows) {
    resolved.set(`${row.list}:${row.id}`, row.key);
    resolved.set(`${row.list}:${row.key}`, row.key);
  }
  return resolved as SafeLinks;
});

const mapChangeFieldName = (field: string) => (field === "party" ? "client" : field);

const decodeChangeValue = (
  source: ResolvedSource,
  field: string,
  raw: string | null,
  safeLinks: SafeLinks,
): Value => {
  if (raw === null) return null;
  const kind = source.fieldKinds.get(field);
  switch (kind) {
    case "number":
      return normalizeNumber(raw);
    case "yesno":
      return raw === "yes" || raw === "no" ? raw : null;
    case "link-clients":
      return safeLinks.get(`clients:${raw}`) ?? null;
    case "link-projects":
      return safeLinks.get(`projects:${raw}`) ?? null;
    default:
      return raw === "" && field !== "title" ? null : raw;
  }
};

const collectChangeMap = (
  source: ResolvedSource,
  changes: ReadonlyArray<FieldChange>,
): ReadonlyMap<string, { readonly from: string | null; readonly to: string | null }> => {
  const byField = new Map<string, { from: string | null; to: string | null }>();
  for (const item of changes) {
    const name = mapChangeFieldName(item.field);
    if (!source.allowedFields.has(name)) continue;
    const existing = byField.get(name);
    if (existing === undefined) {
      byField.set(name, { from: item.from, to: item.to });
    } else {
      existing.to = item.to;
    }
  }
  return byField;
};

const isFilled = (value: Value) => value !== null && (typeof value !== "string" || value !== "");

/**
 * Resolves a committed `kin_record_changes` event into governed, team-safe `Values` for a process.
 * Returns `null` when the event does not match `process.start`, and fails with `KinChatError` when
 * the caller, list, fields, or record are missing, private, held, unconfirmed, or sensitive.
 */
export const eventInputs = Effect.fn("KinPrograms.eventInputs")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  process: Process,
  seq: number,
  refresh: boolean | "press",
) {
  const start = process.start;
  if (!("list" in start)) {
    return yield* invalid("This workflow does not start from a record event.");
  }
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    return yield* invalid("That record change reference is not valid.");
  }

  const sql = yield* SqlClient.SqlClient;
  const [activeOwner] = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM kin_people p
      WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
        AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
      LIMIT 1`;
  if (activeOwner === undefined) {
    return yield* refused("Only an active owner can run this workflow.");
  }

  const source = yield* checkedSource(orgId, process);
  const [change] = yield* sql<{
    seq: number;
    recordId: string;
    rev: number;
    kind: "created" | "updated" | "linked";
    fieldsJson: string;
    codingAgentKey: string | null;
    human: number;
  }>`SELECT seq, record_id AS "recordId", rev, kind, fields_json AS "fieldsJson",
        coding_agent_key AS "codingAgentKey", (actor_kind='person' AND actor_id IS NOT NULL AND via='owner') AS human
      FROM kin_record_changes
      WHERE org_id = ${orgId} AND seq = ${seq}
      LIMIT 1`;
  if (change === undefined) {
    return yield* missing("That record change is no longer available.");
  }

  if (start.when !== "recordButton" && change.codingAgentKey !== null) return null;
  if (start.when === "created" && change.kind !== "created") return null;
  if (start.when === "changed" && change.kind !== "updated") return null;
  // Workflows don't chain: as the record triggers skip what a run writes (K300), a date start
  // passes over a record while the date it reads was last written by a run (`runWriter`),
  // both when it is scheduled and when it runs. Walks `idx_kin_record_changes_record` backwards.
  if (start.when === "date") {
    const [last] = yield* sql<{ byRun: number }>`SELECT (c.actor_kind = 'agent' AND c.via = 'lead'
        AND c.wakeup_id IS NULL AND c.chat_id IS NULL AND c.coding_agent_key IS NULL) AS "byRun"
      FROM kin_record_changes c
      WHERE c.org_id = ${orgId} AND c.record_id = ${change.recordId}
        AND EXISTS (SELECT 1 FROM json_each(c.fields_json) f
          WHERE json_extract(f.value, '$.field') = ${start.field})
      ORDER BY c.seq DESC LIMIT 1`;
    if (last?.byRun === 1) return null;
  }

  // A button or calendar start pins the current revision. Its last edit supplies neither a trigger nor prior values.
  const eventRawChanges = collectChangeMap(
    source,
    start.when === "recordButton" || start.when === "date" ? [] : parseChanges(change.fieldsJson),
  );
  if (source.list === "deals") {
    // The trigger also queues ordinary edits. Only a person's committed win merits a receipt.
    const state = eventRawChanges.get("state");
    if (
      start.when !== "changed" ||
      !change.human ||
      state?.from !== start.from ||
      state?.to !== start.becomes
    )
      return null;
  }
  const row = yield* workflowRecord(
    orgId,
    personId,
    source.list === "deals" ? { wonDealId: change.recordId } : { recordId: change.recordId },
    source.owners ? source.registerId : undefined,
  );
  if (!row && source.list === "deals") return yield* unavailableDeal;
  if (row === undefined) return yield* missing("That record is no longer available.");
  if (row === null) return yield* refused("That record is not available to this workflow.");
  if (row.registerId !== source.registerId) return null;
  if (source.customDef !== null && !source.owners) {
    const teamSince = source.customDef.teamSince;
    if (typeof teamSince !== "number" || row.createdAt < teamSince)
      return yield* refused("Private list entries cannot be read by this workflow.");
  }

  if (source.list === "deals") {
    if (start.when !== "changed" || !row.partyKey || row.rev < change.rev)
      return yield* unavailableDeal;
    const key = workflowClient(process);
    if (key !== undefined && row.partyKey !== key) return null;
    const client = yield* availableClient(orgId, personId, row.partyKey);
    if (!client || client.recordId !== row.partyId || client.category === "vendor")
      return yield* unavailableDeal;
    // A title, note or amount edit does not replace a win. A reopen does, even after a re-win.
    if (row.rev !== change.rev || row.state !== start.becomes) {
      const [later] = yield* sql<{ field: string }>`SELECT json_extract(f.value, '$.field') AS field
        FROM kin_record_changes c, json_each(c.fields_json) f
        WHERE c.org_id=${orgId} AND c.record_id=${row.recordId} AND c.seq>${seq}
          AND json_extract(f.value, '$.field') IN ('state','party')
        ORDER BY c.seq LIMIT 1`;
      if (later?.field === "state")
        return yield* refused("The deal was reopened before the task was made.");
      if (later || row.state !== start.becomes) return yield* unavailableDeal;
    }
    // Only the optional client condition needs a value. Never project the deal into a step.
    const inputs: Values = key === undefined ? {} : { client: key };
    return inputs;
  }
  const laterRows =
    row.rev > change.rev
      ? yield* sql<{ fieldsJson: string }>`SELECT fields_json AS "fieldsJson"
            FROM kin_record_changes
            WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND seq > ${seq}
            ORDER BY seq ASC LIMIT 257`
      : [];
  if (laterRows.length > 256)
    return yield* invalid("Too many later changes. Review the current entry instead.");
  const firstLaterFrom = new Map<string, string | null>();
  for (const later of laterRows) {
    for (const item of parseChanges(later.fieldsJson)) {
      const name = mapChangeFieldName(item.field);
      if (source.allowedFields.has(name) && !firstLaterFrom.has(name)) {
        firstLaterFrom.set(name, item.from);
      }
    }
  }

  const isLink = (name: string) => {
    const kind = source.fieldKinds.get(name);
    return kind === "link-clients" || kind === "link-projects";
  };

  const parsedStored = source.plan !== null ? parseFields(row.fieldsJson) : {};
  const linkTokens: Array<string> = [];
  if (row.partyId !== null) linkTokens.push(row.partyId);
  if (row.projectId !== null) linkTokens.push(row.projectId);
  if (source.plan !== null) {
    for (const field of source.plan.linkFields) {
      const storedTarget = parsedStored[field.key];
      if (typeof storedTarget === "string" && storedTarget !== "") linkTokens.push(storedTarget);
    }
  }
  for (const [name, diff] of eventRawChanges) {
    if (isLink(name)) {
      if (diff.from !== null) linkTokens.push(diff.from);
      if (diff.to !== null) linkTokens.push(diff.to);
    }
  }
  for (const [name, raw] of firstLaterFrom) {
    if (isLink(name) && raw !== null) linkTokens.push(raw);
  }
  const safeLinks = yield* resolveSafeLinks(orgId, source.clientsOn, linkTokens);
  const decodeLater = (field: string) =>
    decodeChangeValue(source, field, firstLaterFrom.get(field) ?? null, safeLinks);

  const decodedEvent = new Map<
    string,
    {
      readonly from: Value;
      readonly to: Value;
      readonly fromRedacted: boolean;
      readonly toRedacted: boolean;
    }
  >();
  for (const [name, diff] of eventRawChanges) {
    const from = decodeChangeValue(source, name, diff.from, safeLinks);
    const to = decodeChangeValue(source, name, diff.to, safeLinks);
    const link = isLink(name);
    decodedEvent.set(name, {
      from,
      to,
      fromRedacted: link && diff.from !== null && from === null,
      toRedacted: link && diff.to !== null && to === null,
    });
  }

  const current: Record<string, Value> = {};
  if (source.plan !== null) {
    const linkObjects = new Map<string, { readonly key: KinRecordKey; readonly title: string }>();
    for (const [lookup, key] of safeLinks) {
      linkObjects.set(lookup, { key: KinRecordKey.make(key), title: "" });
    }
    const projected = registerValues(source.plan.storedFields, parsedStored, linkObjects);
    for (const field of source.plan.storedFields) {
      const value = projected[field.key];
      const flat: Value =
        typeof value === "string" || typeof value === "number" || typeof value === "boolean"
          ? value
          : value !== null && typeof value === "object" && "key" in value
            ? value.key
            : null;
      setProp(current, field.key, flat);
    }
    if (source.plan.hasCategory) {
      setProp(
        current,
        "category",
        row.category !== null && row.category !== "" ? row.category : null,
      );
    }
    if (source.plan.hasDate) {
      setProp(current, "date", row.dateAt === null ? null : iso(row.dateAt));
    }
  }
  setProp(current, "key", row.key);
  setProp(current, "rev", row.rev);
  setProp(current, "list", source.list);
  setProp(current, "state", row.state);
  setProp(current, "title", row.title);
  setProp(current, "owner", `${row.ownerKind}:${row.ownerId}`);
  setProp(current, "due", row.dueAt === null ? null : iso(row.dueAt));
  if (source.allowedFields.has("client")) {
    setProp(
      current,
      "client",
      row.partyId === null ? null : (safeLinks.get(`clients:${row.partyId}`) ?? null),
    );
  }
  if (source.allowedFields.has("project")) {
    setProp(
      current,
      "project",
      row.projectId === null ? null : (safeLinks.get(`projects:${row.projectId}`) ?? null),
    );
  }

  const createdValueOf = (field: string): { readonly value: Value; readonly redacted: boolean } => {
    if (field === "key") return { value: row.key, redacted: false };
    if (field === "list") return { value: source.list, redacted: false };
    if (field === "rev") return { value: change.rev, redacted: false };
    const diff = decodedEvent.get(field);
    if (diff !== undefined) return { value: diff.to, redacted: diff.toRedacted };
    // `KinRecords.insert` omits `category` from the initial change array, so reconstruct it if needed.
    if (field === "category") {
      return {
        value: firstLaterFrom.has("category")
          ? decodeLater("category")
          : (current["category"] ?? null),
        redacted: false,
      };
    }
    return { value: null, redacted: false };
  };

  // Match start.field, from, and becomes strictly against the committed transition at `seq`.
  if (start.when === "created") {
    if (start.from !== undefined) return null;
    if (start.field !== undefined) {
      const created = createdValueOf(start.field);
      if (created.redacted) return null;
      if (start.becomes !== undefined) {
        if (!Object.is(created.value, start.becomes)) return null;
      } else if (!isFilled(created.value)) {
        return null;
      }
    }
  } else if (start.when === "changed") {
    if (start.field !== undefined) {
      let fromVal: Value;
      let toVal: Value;
      if (start.field === "rev") {
        fromVal = change.rev > 1 ? change.rev - 1 : null;
        toVal = change.rev;
      } else {
        const diff = decodedEvent.get(start.field);
        if (diff === undefined) return null;
        if (
          (start.from !== undefined && diff.fromRedacted) ||
          (start.becomes !== undefined && diff.toRedacted) ||
          (diff.fromRedacted && diff.toRedacted)
        ) {
          return null;
        }
        fromVal = diff.from;
        toVal = diff.to;
      }
      if (Object.is(fromVal, toVal)) return null;
      if (start.from !== undefined && !Object.is(fromVal, start.from)) return null;
      if (start.becomes !== undefined && !Object.is(toVal, start.becomes)) return null;
    } else {
      const anyAccessibleChanged = [...decodedEvent.values()].some(
        (diff) => !diff.fromRedacted && !diff.toRedacted && !Object.is(diff.from, diff.to),
      );
      if (!anyAccessibleChanged) return null;
    }
  }

  // The original event and the live record must both belong to the client.
  // A wait, approval or retry must not carry work into another account.
  const required = workflowClient(process);
  // At press the condition itself checks client equality; a running job must stay in scope.
  const client = refresh === "press" ? undefined : required;
  if (client !== undefined && current.client !== client) return null;
  if (required !== undefined && !(yield* availableClient(orgId, personId, required))) return null;
  const out: Record<string, Value> = {};
  for (const field of source.allowedFields) {
    let value: Value = current[field] ?? null;
    if (refresh !== true || (client !== undefined && field === "client")) {
      if (field === "rev") {
        value = change.rev;
      } else if (start.when === "created") {
        value = createdValueOf(field).value;
      } else {
        const diff = decodedEvent.get(field);
        if (diff !== undefined) value = diff.to;
        else if (firstLaterFrom.has(field)) value = decodeLater(field);
      }
    }
    if (field === "client" && client !== undefined && value !== client) return null;
    setProp(out, field, value);

    if (start.when === "recordButton" || start.when === "date") continue;
    let beforeValue: Value;
    if (start.when === "created") {
      beforeValue = null;
    } else if (field === "rev") {
      beforeValue = change.rev > 1 ? change.rev - 1 : null;
    } else if (field === "key") {
      beforeValue = row.key;
    } else if (field === "list") {
      beforeValue = source.list;
    } else {
      const diff = decodedEvent.get(field);
      if (diff !== undefined) beforeValue = diff.from;
      else if (firstLaterFrom.has(field)) beforeValue = decodeLater(field);
      else beforeValue = current[field] ?? null;
    }
    setProp(out, `before.${field}`, beforeValue);
  }

  const result: Values = out;
  return result;
}, workFailure);
