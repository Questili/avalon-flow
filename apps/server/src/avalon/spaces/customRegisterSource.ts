import { isMoney, type FieldValues } from "../work/lists.ts";
import {
  AvalonSpaceFieldName,
  AvalonSpaceRegister,
  avalonSpaceRegisterId,
  type AvalonOrgId,
  type AvalonRecordKey,
  type AvalonSpaceField,
  type AvalonSpaceValue,
  type AvalonSpaceValues,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { registerOpen, registerPolicy } from "./registerPolicy.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { sectionOfRegister } from "../shell/sections.ts";
import { RESERVED_REGISTER_IDS } from "../work/keyGuard.ts";
import { countedEntry, sensitiveNow } from "../work/recordRows.ts";
import {
  contactField,
  isBankRegister,
  listDef,
  stateLabel,
  type FieldDef,
  type ListDef,
} from "../work/registers.ts";
import {
  allSeeMoney,
  clientsPlaceSeenBy,
  crmSeenBy,
  seenBy,
  placesOf,
  type AvalonViewer,
} from "../work/teamView.ts";

const CURRENCY_CODE = /^[A-Z]{3}$/;
const isSpaceFieldName = Schema.is(AvalonSpaceFieldName);
export const isSpaceRegister = Schema.is(AvalonSpaceRegister);

const hasValidTeamSince = (def: ListDef) =>
  typeof def.teamSince === "number" && Number.isInteger(def.teamSince) && def.teamSince >= 0;

export const validMoney = (minor: number | null, currency: string | null): AvalonSpaceValue =>
  minor !== null && currency !== null && Number.isSafeInteger(minor) && CURRENCY_CODE.test(currency)
    ? { minor, currency }
    : null;

const titleLabelOf = (def: ListDef) => {
  const raw = def.noun.trim() || def.name.trim();
  return raw ? raw[0]!.toUpperCase() + raw.slice(1) : "Item";
};

export const resolveCustomRegister = Effect.fn("AvalonSpaces.resolveCustomRegister")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: AvalonSpaceRegister,
) {
  if (viewer._tag === "people" && !viewer.people.length) return null;
  const registerId = avalonSpaceRegisterId(list);
  if (
    registerId === null ||
    RESERVED_REGISTER_IDS.has(registerId) ||
    (yield* isBankRegister(orgId, registerId))
  )
    return null;
  const def = yield* listDef(orgId, registerId);
  if (
    def === undefined ||
    def.builtIn !== null ||
    def.archivedAt !== null ||
    !(def.team === true && def.sensitive === false && hasValidTeamSince(def))
  )
    return null;
  if (!(yield* registerOpen(orgId, viewer, registerPolicy(def.id, def)))) return null;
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
  readonly fields: AvalonSpaceField[];
  readonly storedFields: ReadonlyArray<FieldDef>;
  readonly linkFields: ReadonlyArray<FieldDef>;
}

const mapRegisterField = (
  field: FieldDef,
  seesClients: boolean,
  linkList: AvalonSpaceRegister | null,
): AvalonSpaceField | null => {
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
      if (field.link === "projects" && seesClients)
        return { name: field.key, label: field.label, kind: "link", to: "projects", writes: false };
      return linkList
        ? { name: field.key, label: field.label, kind: "link", to: linkList, writes: false }
        : null;
    case "file":
      return { name: field.key, label: field.label, kind: "text", attachment: true, writes: false };
  }
};

export const customPlan = Effect.fn("AvalonSpaces.customPlan")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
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
  // Projects live in Clients: both follow each reader's Clients switch.
  let seesClients = false;
  if (
    (hasLinks || def.fields.some((f) => contactField(def, f))) &&
    (yield* sectionOnFor(orgId, "clients"))
  ) {
    seesClients = true;
    if (viewer._tag === "people")
      for (const person of viewer.people)
        if (!(yield* placesOf(orgId, person)).clients) seesClients = false;
  }

  const hasCategory = def.categories.length > 0;
  const hasDate = def.dateLabel !== undefined || def.remindOn === "date";
  const hasAmount = def.amount && seesMoney;
  const writes = !viewer.keyed && (viewer._tag === "ownerLevel" || viewer.people.length === 1);
  const fields: AvalonSpaceField[] = [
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
            writes,
          },
        ]
      : []),
    { name: "owner", label: "Owner", kind: "person", writes },
    { name: "due", label: def.dueLabel ?? "Due", kind: "date", writes },
    ...(hasDate
      ? [
          {
            name: "date",
            label: def.dateLabel ?? "Date",
            kind: "date" as const,
            writes: writes && viewer._tag === "ownerLevel",
          },
        ]
      : []),
    { name: "updated", label: "Last changed", kind: "date", writes: false },
    ...(hasAmount ? [{ name: "amount", label: "Amount", kind: "money" as const, writes }] : []),
  ];
  const taken = new Set(fields.map((field) => field.name));
  const storedFields: Array<FieldDef> = [];
  const linkFields: Array<FieldDef> = [];
  for (const field of def.fields) {
    if (field.retired || (contactField(def, field) && !seesClients)) continue;
    if ((field.sensitive || field.type === "money") && !seesMoney) continue;
    if (!isSpaceFieldName(field.key) || taken.has(field.key) || field.key.startsWith("xSpace"))
      continue;
    let target: AvalonSpaceRegister | null = null;
    if (field.link === "list" && field.linkList) {
      const list = `list:${field.linkList}` as const;
      if (yield* resolveCustomRegister(orgId, viewer, list)) target = list;
    }
    const mapped = mapRegisterField(field, seesClients, target);
    if (mapped === null) continue;
    taken.add(field.key);
    const issued = field.key === "number" && def.actions?.some((a) => a.issueNumber);
    fields.push({ ...mapped, writes: writes && !issued });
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

export const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
type ResolvedLinks = ReadonlyMap<
  string,
  {
    readonly id: string;
    readonly key: AvalonRecordKey;
    readonly title: string;
    readonly private: boolean;
  }
>;

export const resolveRegisterLinks = Effect.fn("AvalonSpaces.resolveRegisterLinks")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  linkFields: ReadonlyArray<FieldDef>,
  parsedByRow: ReadonlyArray<FieldValues>,
  byKey = false,
) {
  const links = new Map<
    string,
    {
      readonly id: string;
      readonly key: AvalonRecordKey;
      readonly title: string;
      readonly private: boolean;
    }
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
  const lists = [
    ...new Set(
      linkFields.flatMap((field) =>
        field.link === "list" && field.linkList ? [field.linkList] : [],
      ),
    ),
  ];
  const targets = yield* sql<{
    id: string;
    list: string;
    key: AvalonRecordKey;
    title: string;
    private: number;
  }>`SELECT r.record_id AS id, r.register_id AS list, r.key, r.title,
      ${ownerPrivate ? sensitiveNow(sql) : sql`0`} AS private
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND ${byKey ? sql`r.key` : sql`r.record_id`}
      IN (SELECT value FROM json_each(${encodeIds([...targetIds])}))
      AND ${countedEntry(sql)}
      AND ((r.register_id = 'projects' AND ${crmSeenBy(sql, viewer)})
        OR (r.register_id = 'clients' AND ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)})
        ${lists.length ? sql`OR (r.register_id IN ${sql.in(lists)} AND ${seenBy(sql, viewer)})` : sql``})`;
  for (const target of targets)
    links.set(`${target.list}:${byKey ? target.key : target.id}`, {
      id: target.id,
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
    ) => { readonly key: AvalonRecordKey; readonly title: string } | undefined;
  },
): AvalonSpaceValues => {
  const out: Record<string, AvalonSpaceValue> = {};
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
          typeof raw === "string" && field.link
            ? links.get(`${field.linkList ?? field.link}:${raw}`)
            : undefined;
        // A stored link without a readable target must not count as an empty link in lookups.
        if (!target && field.link === "list") break;
        out[field.key] = target ? { key: target.key, title: target.title } : null;
        break;
      }
      case "file":
        break;
    }
  }
  return out;
};
