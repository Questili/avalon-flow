import {
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinChatError,
  KinRecordKey,
  type KinOrgId,
  type KinPersonId,
  type KinRecordId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { covers, liveHolds } from "../../pulse/holds.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { parseFields } from "../../work/lists.ts";
import {
  filesKeptToOwners,
  keySensitive,
  parseChanges,
  selectRecords,
  workFailure,
  type FieldChange,
  type RecordRow,
} from "../../work/recordRows.ts";
import { listDef, type FieldDef, type ListDef } from "../../work/registers.ts";
import {
  KIN_OWNER_LEVEL,
  crmSeenBy,
  keyedViewer,
  seenBy,
  viewerOfPeople,
} from "../../work/teamView.ts";
import {
  customPlan,
  isSpaceRegister,
  registerValues,
  resolveCustomRegister,
  type CustomPlan,
} from "../customRegisterSource.ts";
import type { Process, Step, Term, Value, Values } from "./model.ts";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const TEAM_SAFE_VIEWER = viewerOfPeople([]);

const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const missing = (message: string) => new KinChatError({ reason: "not_found", message });

const isPrivateScope = (scopeId: string | null) =>
  scopeId === KIN_SCOPE_OWNERS || (scopeId !== null && scopeId.startsWith("private:"));

const setProp = (target: Record<string, Value>, key: string, value: Value) => {
  if (FORBIDDEN_KEYS.has(key)) return;
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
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
    fields.add(name.startsWith("before.") ? name.slice(7) : name);
  };
  const visitTerm = (term: Term): void => {
    if (term === null || typeof term !== "object") return;
    if ("field" in term) {
      add(term.field);
      return;
    }
    if ("calculation" in term) {
      for (const child of term.values) visitTerm(child);
    }
  };
  const visitSteps = (steps: readonly Step[]): void => {
    for (const step of steps) {
      if ("action" in step) {
        for (const value of Object.values(step.with)) visitTerm(value);
      } else if ("remember" in step) {
        visitTerm(step.value);
      } else if ("if" in step) {
        visitTerm(step.if);
        visitSteps(step.then);
        if (step.otherwise !== undefined) visitSteps(step.otherwise);
      } else if ("forEach" in step) {
        for (const item of step.forEach) visitTerm(item);
        visitSteps(step.steps);
      } else if ("waitMinutes" in step) {
        visitTerm(step.waitMinutes);
      } else if ("waitUntil" in step) {
        visitTerm(step.waitUntil);
      }
    }
  };

  if (
    (process.start.when === "created" || process.start.when === "changed") &&
    process.start.field !== undefined
  ) {
    add(process.start.field);
  }
  if (process.condition !== undefined) visitTerm(process.condition);
  visitSteps(process.steps);
  for (const routine of Object.values(process.routines ?? {})) visitSteps(routine);
  for (const transition of process.transitions ?? []) {
    if (transition.when !== undefined) visitTerm(transition.when);
  }
  for (const figure of Object.values(process.figures ?? {})) visitTerm(figure);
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
}

const resolveSource = Effect.fn("KinPrograms.resolveSource")(function* (
  orgId: KinOrgId,
  list: string,
) {
  const clientsOn = yield* sectionOnFor(orgId, "clients");
  const fieldKinds = new Map<string, FieldDef["type"] | "link-clients" | "link-projects">();

  if (list === "work" || list === "projects") {
    if (list === "projects" && !clientsOn) {
      return yield* refused("Projects are not available while Clients is turned off.");
    }
    const def = yield* listDef(orgId, list);
    if (def !== undefined && def.archivedAt !== null) {
      return yield* refused("That list is archived and cannot be read by this workflow.");
    }
    const allowed = new Set<string>(["key", "rev", "list", "state", "title", "owner", "due"]);
    if (clientsOn) {
      allowed.add("client");
      fieldKinds.set("client", "link-clients");
      if (list === "work") {
        allowed.add("project");
        fieldKinds.set("project", "link-projects");
      }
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

  if (!isSpaceRegister(list)) {
    return yield* refused("Only Work, Projects, and team custom lists can start a workflow.");
  }
  const customDef = yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, list);
  if (customDef === null) {
    return yield* refused("That list is not an accessible team list.");
  }
  // Project with a non-money team viewer so amount, money, sensitive, file and retired fields never leak.
  const plan = yield* customPlan(orgId, TEAM_SAFE_VIEWER, customDef);
  const allowed = new Set<string>(["key", "rev", "list", "state", "title", "owner", "due"]);
  if (plan.hasCategory) allowed.add("category");
  if (plan.hasDate) allowed.add("date");
  if (clientsOn) {
    allowed.add("client");
    allowed.add("project");
    fieldKinds.set("client", "link-clients");
    fieldKinds.set("project", "link-projects");
  }
  for (const field of plan.storedFields) {
    allowed.add(field.key);
    if (field.type === "link" && (field.link === "clients" || field.link === "projects")) {
      fieldKinds.set(field.key, field.link === "clients" ? "link-clients" : "link-projects");
    } else {
      fieldKinds.set(field.key, field.type);
    }
  }
  return {
    list,
    registerId: customDef.id,
    clientsOn,
    customDef,
    plan,
    allowedFields: allowed,
    fieldKinds,
  } satisfies ResolvedSource;
});

const checkedSource = Effect.fn("SpaceProcesses.checkedSource")(function* (
  orgId: KinOrgId,
  process: Process,
  list: string,
) {
  const source = yield* resolveSource(orgId, list);
  for (const field of referencedFields(process)) {
    if (!source.allowedFields.has(field)) {
      return yield* refused(`Field "${field.slice(0, 40)}" is not accessible to this workflow.`);
    }
  }

  return source;
});

export const validateInputs = Effect.fn("SpaceProcesses.validateInputs")(function* (
  orgId: KinOrgId,
  process: Process,
) {
  if ("list" in process.start) {
    yield* checkedSource(orgId, process, process.start.list);
  } else if (referencedFields(process).size) {
    return yield* invalid("Choose a record change to use record fields in this workflow.");
  }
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

type GovernedRow = RecordRow & {
  readonly scopeId: string | null;
  readonly keySensitive: number;
  readonly filesKept: number;
  readonly visible: number;
  readonly projectPartyKey: string | null;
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
  refresh: boolean,
): Effect.fn.Return<Values | null, KinChatError, SqlClient.SqlClient> {
  return yield* Effect.gen(function* () {
    const start = process.start;
    if (start.when !== "created" && start.when !== "changed") {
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
      return yield* refused("Only an active owner or co-owner can run this workflow.");
    }

    const source = yield* checkedSource(orgId, process, start.list);
    const [change] = yield* sql<{
      seq: number;
      recordId: string;
      rev: number;
      kind: "created" | "updated" | "linked";
      fieldsJson: string;
      codingAgentKey: string | null;
    }>`SELECT seq, record_id AS "recordId", rev, kind, fields_json AS "fieldsJson",
        coding_agent_key AS "codingAgentKey"
      FROM kin_record_changes
      WHERE org_id = ${orgId} AND seq = ${seq}
      LIMIT 1`;
    if (change === undefined) {
      return yield* missing("That record change is no longer available.");
    }

    const viewer = keyedViewer(KIN_OWNER_LEVEL);
    const visible = source.list === "projects" ? crmSeenBy(sql, viewer) : seenBy(sql, viewer);
    const [row] = yield* sql<GovernedRow>`${selectRecords(
      sql,
      sql`, r.scope_id AS "scopeId",
        ${keySensitive(sql)} AS "keySensitive",
        ${filesKeptToOwners(sql)} AS "filesKept",
        ${visible} AS visible,
        (SELECT ppc.key FROM kin_records ppc WHERE ppc.org_id = pj.org_id
          AND ppc.record_id = pj.party_id) AS "projectPartyKey"`,
    )}
      WHERE r.org_id = ${orgId} AND r.record_id = ${change.recordId}
      LIMIT 1`;
    if (row === undefined) {
      return yield* missing("That record is no longer available.");
    }

    if (row.registerId !== source.registerId) return null;

    if (row.confirmed !== 1) {
      return yield* refused("Unconfirmed suggestions cannot be read by this workflow.");
    }
    if (
      row.sensitive !== 0 ||
      row.inheritedSensitive !== 0 ||
      row.keySensitive !== 0 ||
      row.filesKept !== 0 ||
      row.visible !== 1 ||
      isPrivateScope(row.scopeId)
    ) {
      return yield* refused("Private or sensitive records cannot be read by this workflow.");
    }
    if (source.list === "work") {
      if (row.teamShared !== 1 || (row.scopeId !== null && row.scopeId !== KIN_SCOPE_COMPANY)) {
        return yield* refused("Private tasks cannot be read by this workflow.");
      }
    } else if (source.customDef !== null) {
      const teamSince = source.customDef.teamSince;
      if (
        typeof teamSince !== "number" ||
        row.createdAt < teamSince ||
        (row.scopeId !== null && row.scopeId !== KIN_SCOPE_COMPANY)
      ) {
        return yield* refused("Private list entries cannot be read by this workflow.");
      }
    }

    const now = yield* Clock.currentTimeMillis;
    const holds = yield* liveHolds(orgId, now);
    const held = holds.some(
      (hold) =>
        (hold.forPersonId === null || hold.forPersonId === personId) &&
        (covers(hold, {
          subject: { recordId: row.recordId as KinRecordId },
          scope: {
            ...(row.partyKey === null ? {} : { clientKey: row.partyKey }),
            ...(row.projectKey === null ? {} : { projectKey: row.projectKey }),
          },
        }) ||
          (row.projectPartyKey !== null &&
            covers(hold, {
              subject: { recordId: row.recordId as KinRecordId },
              scope: { clientKey: row.projectPartyKey },
            }))),
    );
    if (held) {
      return yield* refused("Held records cannot be read by this workflow.");
    }

    if (change.codingAgentKey !== null) return null;
    if (start.when === "created" && change.kind !== "created") return null;
    if (start.when === "changed" && change.kind !== "updated") return null;

    const eventRawChanges = collectChangeMap(source, parseChanges(change.fieldsJson));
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
      const kind = source.fieldKinds.get(name);
      if (kind === "link-clients" || kind === "link-projects") {
        if (diff.from !== null) linkTokens.push(diff.from);
        if (diff.to !== null) linkTokens.push(diff.to);
      }
    }
    for (const [name, raw] of firstLaterFrom) {
      const kind = source.fieldKinds.get(name);
      if ((kind === "link-clients" || kind === "link-projects") && raw !== null) {
        linkTokens.push(raw);
      }
    }
    const safeLinks = yield* resolveSafeLinks(orgId, source.clientsOn, linkTokens);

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
      const kind = source.fieldKinds.get(name);
      const isLink = kind === "link-clients" || kind === "link-projects";
      decodedEvent.set(name, {
        from,
        to,
        fromRedacted: isLink && diff.from !== null && from === null,
        toRedacted: isLink && diff.to !== null && to === null,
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
        if (value === undefined || value === null) {
          setProp(current, field.key, null);
        } else if (typeof value === "object" && "key" in value) {
          setProp(current, field.key, value.key);
        } else if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          setProp(current, field.key, value);
        } else {
          setProp(current, field.key, null);
        }
      }
      if (source.plan.hasCategory) {
        setProp(
          current,
          "category",
          row.category !== null && row.category !== "" ? row.category : null,
        );
      }
      if (source.plan.hasDate) {
        setProp(
          current,
          "date",
          row.dateAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.dateAt)),
        );
      }
    }
    setProp(current, "key", row.key);
    setProp(current, "rev", row.rev);
    setProp(current, "list", source.list);
    setProp(current, "state", row.state);
    setProp(current, "title", row.title);
    setProp(current, "owner", `${row.ownerKind}:${row.ownerId}`);
    setProp(
      current,
      "due",
      row.dueAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(row.dueAt)),
    );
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

    const createdValueOf = (
      field: string,
    ): { readonly value: Value; readonly redacted: boolean } => {
      if (field === "key") return { value: row.key, redacted: false };
      if (field === "list") return { value: source.list, redacted: false };
      if (field === "rev") return { value: change.rev, redacted: false };
      const diff = decodedEvent.get(field);
      if (diff !== undefined) return { value: diff.to, redacted: diff.toRedacted };
      // `KinRecords.insert` omits `category` from the initial change array, so reconstruct it if needed.
      if (field === "category") {
        if (firstLaterFrom.has("category")) {
          return {
            value: decodeChangeValue(
              source,
              "category",
              firstLaterFrom.get("category") ?? null,
              safeLinks,
            ),
            redacted: false,
          };
        }
        return { value: current["category"] ?? null, redacted: false };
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
    } else {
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

    const out: Record<string, Value> = {};
    for (const field of source.allowedFields) {
      let value: Value = current[field] ?? null;
      if (!refresh) {
        if (field === "rev") {
          value = change.rev;
        } else if (start.when === "created") {
          value = createdValueOf(field).value;
        } else {
          const diff = decodedEvent.get(field);
          if (diff !== undefined) value = diff.to;
          else if (firstLaterFrom.has(field))
            value = decodeChangeValue(source, field, firstLaterFrom.get(field) ?? null, safeLinks);
        }
      }
      setProp(out, field, value);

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
        if (diff !== undefined) {
          beforeValue = diff.from;
        } else if (firstLaterFrom.has(field)) {
          beforeValue = decodeChangeValue(
            source,
            field,
            firstLaterFrom.get(field) ?? null,
            safeLinks,
          );
        } else {
          beforeValue = current[field] ?? null;
        }
      }
      setProp(out, `before.${field}`, beforeValue);
    }

    return out;
  }).pipe(workFailure);
});
