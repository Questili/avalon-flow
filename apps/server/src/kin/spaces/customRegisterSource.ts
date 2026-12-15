import { isMoney, TEAM_LIST_RESERVED, type FieldValues } from "../work/lists.ts";
import {
  KinSpaceFieldName,
  KinSpaceRegister,
  kinSpaceRegisterId,
  type KinOrgId,
  type KinRecordKey,
  type KinSpaceField,
  type KinSpaceValue,
  type KinSpaceValues,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { sectionOnFor } from "../shell/KinShell.ts";
import { sectionOfRegister } from "../shell/sections.ts";
import { MONEY_LISTS } from "../work/keyGuard.ts";
import { sensitiveNow } from "../work/recordRows.ts";
import {
  isBankRegister,
  isBuiltIn,
  listDef,
  PRESET_IDS,
  stateLabel,
  type FieldDef,
  type ListDef,
} from "../work/registers.ts";
import {
  allSeeMoney,
  clientsPlaceSeenBy,
  crmSeenBy,
  placesOf,
  type KinViewer,
} from "../work/teamView.ts";

const RESERVED_CUSTOM_REGISTERS = new Set<string>([
  ...TEAM_LIST_RESERVED,
  ...PRESET_IDS,
  ...MONEY_LISTS,
  "credit_notes",
]);
const CURRENCY_CODE = /^[A-Z]{3}$/;
const isSpaceFieldName = Schema.is(KinSpaceFieldName);
export const isSpaceRegister = Schema.is(KinSpaceRegister);

const hasValidTeamSince = (def: ListDef) =>
  typeof def.teamSince === "number" && Number.isInteger(def.teamSince) && def.teamSince >= 0;

export const validMoney = (minor: number | null, currency: string | null): KinSpaceValue =>
  minor !== null &&
  currency !== null &&
  Number.isSafeInteger(minor) &&
  minor >= 0 &&
  CURRENCY_CODE.test(currency)
    ? { minor, currency }
    : null;

const titleLabelOf = (def: ListDef) => {
  const raw = def.noun.trim() || def.name.trim();
  return raw ? raw[0]!.toUpperCase() + raw.slice(1) : "Item";
};

export const resolveCustomRegister = Effect.fn("KinSpaces.resolveCustomRegister")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  list: KinSpaceRegister,
  /** "owners": a live custom list only owner-level people see, for their own date workflows. */
  audience: "team" | "owners" = "team",
) {
  if (viewer._tag === "people" && !viewer.people.length) return null;
  const registerId = kinSpaceRegisterId(list);
  if (
    registerId === null ||
    isBuiltIn(registerId) ||
    RESERVED_CUSTOM_REGISTERS.has(registerId) ||
    (yield* isBankRegister(orgId, registerId))
  )
    return null;
  const def = yield* listDef(orgId, registerId);
  if (
    def === undefined ||
    def.builtIn !== null ||
    def.archivedAt !== null ||
    (def.team === true && def.sensitive === false && hasValidTeamSince(def)) !==
      (audience === "team")
  )
    return null;
  const section = sectionOfRegister({
    id: def.id,
    payments: def.payments === true ? 1 : null,
    bankRegister: 0,
  });
  if (section !== null && !(yield* sectionOnFor(orgId, section))) return null;
  return def;
});

export interface CustomPlan {
  readonly def: ListDef;
  readonly seesMoney: boolean;
  readonly hasCategory: boolean;
  readonly hasDate: boolean;
  readonly hasAmount: boolean;
  readonly fields: KinSpaceField[];
  readonly storedFields: ReadonlyArray<FieldDef>;
  readonly linkFields: ReadonlyArray<FieldDef>;
}

const mapRegisterField = (
  field: FieldDef,
  seesClients: boolean,
  seesProjects: boolean,
): KinSpaceField | null => {
  switch (field.type) {
    case "text":
      return { name: field.key, label: field.label, kind: "text", writes: false };
    case "number":
      return { name: field.key, label: field.label, kind: "number", writes: false };
    case "date":
      return { name: field.key, label: field.label, kind: "date", writes: false };
    case "person":
      return { name: field.key, label: field.label, kind: "person", writes: false };
    case "money":
      return { name: field.key, label: field.label, kind: "money", writes: false };
    case "choice":
      return {
        name: field.key,
        label: field.label,
        kind: "choice",
        options: (field.choices ?? []).map((id) => ({ id, name: id })),
        writes: false,
      };
    case "yesno":
      return {
        name: field.key,
        label: field.label,
        kind: "choice",
        options: [
          { id: "yes", name: "Yes" },
          { id: "no", name: "No" },
        ],
        writes: false,
      };
    case "link":
      if (field.link === "clients" && seesClients)
        return { name: field.key, label: field.label, kind: "link", to: "clients", writes: false };
      if (field.link === "projects" && seesProjects)
        return { name: field.key, label: field.label, kind: "link", to: "projects", writes: false };
      return null;
    case "file":
      return null;
  }
};

export const customPlan = Effect.fn("KinSpaces.customPlan")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  def: ListDef,
) {
  const needsMoneyCheck =
    def.amount || def.fields.some((f) => !f.retired && (f.sensitive || f.type === "money"));
  const seesMoney = !needsMoneyCheck
    ? false
    : viewer._tag === "ownerLevel"
      ? true
      : yield* allSeeMoney(orgId, viewer.people);
  const hasLinks = def.fields.some(
    (f) =>
      !f.retired &&
      f.type === "link" &&
      (f.link === "clients" || f.link === "projects") &&
      (!f.sensitive || seesMoney),
  );
  let seesClients = false;
  let seesProjects = false;
  if (hasLinks && (yield* sectionOnFor(orgId, "clients"))) {
    if (viewer._tag === "ownerLevel") {
      seesClients = true;
      seesProjects = true;
    } else {
      seesClients = true;
      seesProjects = true;
      for (const person of viewer.people) {
        const flags = yield* placesOf(orgId, person);
        if (!flags.clients) seesClients = false;
        if (!flags.reaches.clients) seesProjects = false;
      }
    }
  }
  const hasCategory = def.categories.length > 0;
  const hasDate = def.dateLabel !== undefined || def.remindOn === "date";
  const hasAmount = def.amount && seesMoney;
  const writes = !viewer.keyed && (viewer._tag === "ownerLevel" || viewer.people.length === 1);
  const fields: KinSpaceField[] = [
    { name: "title", label: titleLabelOf(def), kind: "text", writes },
    {
      name: "state",
      label: "Status",
      kind: "choice",
      options: def.states.map((id) => ({ id, name: stateLabel(def, id) })),
      writes,
    },
    ...(hasCategory
      ? [
          {
            name: "category",
            label: "Category",
            kind: "choice" as const,
            options: def.categories.map((id) => ({ id, name: def.categoryLabels?.[id] ?? id })),
            writes: false,
          },
        ]
      : []),
    { name: "owner", label: "Owner", kind: "person", writes: false },
    { name: "due", label: def.dueLabel ?? "Due", kind: "date", writes: false },
    ...(hasDate
      ? [{ name: "date", label: def.dateLabel ?? "Date", kind: "date" as const, writes: false }]
      : []),
    { name: "updated", label: "Last changed", kind: "date", writes: false },
    ...(hasAmount
      ? [{ name: "amount", label: "Amount", kind: "money" as const, writes: false }]
      : []),
  ];
  const taken = new Set(fields.map((field) => field.name));
  const storedFields: Array<FieldDef> = [];
  const linkFields: Array<FieldDef> = [];
  for (const field of def.fields) {
    if (field.retired === true || field.type === "file") continue;
    if ((field.sensitive || field.type === "money") && !seesMoney) continue;
    if (!isSpaceFieldName(field.key) || taken.has(field.key) || field.key.startsWith("xSpace"))
      continue;
    const mapped = mapRegisterField(field, seesClients, seesProjects);
    if (mapped === null) continue;
    taken.add(field.key);
    fields.push(
      writes && (mapped.kind === "text" || mapped.kind === "choice" || mapped.kind === "number")
        ? { ...mapped, writes: true }
        : mapped,
    );
    storedFields.push(field);
    if (field.type === "link") linkFields.push(field);
  }
  return {
    def,
    seesMoney,
    hasCategory,
    hasDate,
    hasAmount,
    fields,
    storedFields,
    linkFields,
  } satisfies CustomPlan;
});

type ResolvedLinks = ReadonlyMap<
  string,
  { readonly key: KinRecordKey; readonly title: string; readonly private: boolean }
>;

export const resolveRegisterLinks = Effect.fn("KinSpaces.resolveRegisterLinks")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  linkFields: ReadonlyArray<FieldDef>,
  parsedByRow: ReadonlyArray<FieldValues>,
) {
  const links = new Map<
    string,
    { readonly key: KinRecordKey; readonly title: string; readonly private: boolean }
  >();
  if (linkFields.length === 0 || parsedByRow.length === 0) return links as ResolvedLinks;
  const targetIds = new Set<string>();
  for (const parsed of parsedByRow) {
    for (const field of linkFields) {
      const target = parsed[field.key];
      if (typeof target === "string" && target !== "") targetIds.add(target);
    }
  }
  if (targetIds.size === 0) return links as ResolvedLinks;
  const sql = yield* SqlClient.SqlClient;
  const ownerPrivate = viewer._tag === "ownerLevel" && !viewer.keyed;
  const targets = yield* sql<{
    id: string;
    list: string;
    key: KinRecordKey;
    title: string;
    private: number;
  }>`SELECT r.record_id AS id, r.register_id AS list, r.key, r.title,
      ${ownerPrivate ? sensitiveNow(sql) : sql`0`} AS private
    FROM kin_records r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([...targetIds])}
      AND ((r.register_id = 'projects' AND ${crmSeenBy(sql, viewer)})
        OR (r.register_id = 'clients' AND ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}))`;
  for (const target of targets)
    links.set(`${target.list}:${target.id}`, {
      key: target.key,
      title: target.title,
      private: target.private === 1,
    });
  return links as ResolvedLinks;
});

export const registerValues = (
  fields: ReadonlyArray<FieldDef>,
  stored: FieldValues,
  links: {
    readonly get: (
      key: string,
    ) => { readonly key: KinRecordKey; readonly title: string } | undefined;
  },
): KinSpaceValues => {
  const out: Record<string, KinSpaceValue> = {};
  for (const field of fields) {
    const raw = stored[field.key];
    if (raw === undefined) {
      out[field.key] = null;
      continue;
    }
    switch (field.type) {
      case "text":
      case "choice":
      case "date":
      case "person":
        out[field.key] = typeof raw === "string" && raw !== "" ? raw : null;
        break;
      case "yesno":
        out[field.key] = raw === "yes" || raw === "no" ? raw : null;
        break;
      case "number": {
        const parsed = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
        out[field.key] = Number.isFinite(parsed) ? parsed : null;
        break;
      }
      case "money":
        out[field.key] = isMoney(raw) ? validMoney(raw.minor, raw.currency) : null;
        break;
      case "link": {
        const target =
          typeof raw === "string" && field.link ? links.get(`${field.link}:${raw}`) : undefined;
        out[field.key] = target ? { key: target.key, title: target.title } : null;
        break;
      }
      case "file":
        break;
    }
  }
  return out;
};
