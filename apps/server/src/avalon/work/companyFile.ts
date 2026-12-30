import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_COMPANY_FILE_PLACES,
  type AvalonCompanyFileInput,
  type AvalonCompanyFilePlace,
} from "@t3tools/contracts/avalonCompanyFile";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import { AvalonBudgetLimits } from "@t3tools/contracts/avalonLead";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Document, isMap, isNode, isScalar, isSeq, type Node, Scalar } from "yaml";

import { agentWorkLimits } from "../agentWorkLimits.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { connectionAllowsTeammates, liveConnections } from "../connections/ConnectionRows.ts";
import { teamAgent } from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { teamMemoryOn } from "../memory/sensitivity.ts";
import { accessSql, ownerLevel } from "../people/AvalonAccess.ts";
import { handoverRows, holds } from "../people/handoverRows.ts";
import { awakeSources } from "../spaceEngine/asleep.ts";
import { defsOf } from "../spaceEngine/build/whole.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { workWeekOf } from "../spaceEngine/workdays.ts";
import { readProfile } from "./companyProfile.ts";
import { ownerOnly, readOwnerZone, workFailure } from "./recordRows.ts";
import { type AvalonViewer, viewerOfPeople } from "./teamView.ts";

/**
 * The company as one text. The stored rows are the truth: this only reads them, through the readers
 * the real gates use, and shows each reader the places `AVALON_COMPANY_FILE_PLACES` lets them see.
 */

const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

type Tree = { readonly [name: string]: unknown };
const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Without what isn't set, so an empty place is absent, never `null`. */
const said = (value: unknown): unknown => {
  if (value === null || value === undefined || value === "") return undefined;
  if (Array.isArray(value)) return value.length === 0 ? undefined : value;
  if (!isTree(value)) return value;
  const kept = Object.entries(value).flatMap(([name, one]) => {
    const inner = said(one);
    return inner === undefined ? [] : [[name, inner] as const];
  });
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
};
const yesNo = (value: boolean | null | undefined) =>
  value == null ? undefined : value ? "yes" : "no";
/** A name as a key, and a number after it when an earlier one has it. */
const keyed = <A>(all: ReadonlyArray<A>, nameOf: (one: A) => string) => {
  const taken = new Set<string>();
  return all.map((one) => {
    const name = nameOf(one).trim().toLowerCase().replaceAll(/\s+/gu, "-");
    let key = name;
    for (let n = 2; taken.has(key); n++) key = `${name}-${n}`;
    taken.add(key);
    return [key, one] as const;
  });
};

const clock = (minute: number) =>
  [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, "0")).join(":");
/** The hours the Spaces count by until the company says its own. */
const usualHours = () => {
  const { opens, open } = workWeekOf(undefined);
  return [clock(opens), clock(opens + open)];
};

const detailsOf = (profile: AvalonCompanyProfile, timeZone: string) => {
  const { bank, brand, tax, secondTax } = profile;
  const chosen = profile.homeCurrency !== AVALON_NO_CURRENCY;
  return {
    details: {
      legal_name: profile.legalName,
      trading_name: profile.tradeName,
      address: profile.address,
      country: profile.country,
      time_zone: timeZone,
      logo: profile.logo?.name,
      documents: {
        colour: brand.primaryColor,
        second_colour: brand.secondaryColor,
        font: brand.font,
        footer: brand.footer,
      },
    },
    time: {
      days_off: profile.daysOff?.map((day) => WEEK[day]),
      open: profile.openHours ? [profile.openHours.from, profile.openHours.to] : usualHours(),
      holidays: Object.fromEntries(
        (profile.holidays ?? [])
          .toSorted((a, b) => a.day.localeCompare(b.day))
          .map(({ day, name }) => [day, name]),
      ),
    },
    money: chosen
      ? {
          currency: profile.homeCurrency,
          year_starts: MONTHS[(profile.financialYearStartMonth ?? 1) - 1],
        }
      : undefined,
    tax: {
      registered: yesNo(profile.taxRegistered),
      name: tax?.name,
      rate: tax?.rate,
      prices_include: yesNo(tax?.pricesInclude),
      number: profile.gstin ?? profile.taxNumber,
      income_tax_number: profile.pan,
      place_of_supply: profile.placeOfSupply,
      usual_code: profile.sac,
      export_undertaking: profile.lutNumber,
      export_undertaking_date: profile.lutDate,
      second: secondTax,
    },
    bank: {
      account_name: bank.accountName,
      account_number: bank.accountNumber,
      code: bank.ifsc ?? bank.code,
      swift: bank.swift,
      bank: bank.bankName,
      branch: bank.branch,
      upi: bank.upi,
    },
  };
};

const decodeLimits = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonBudgetLimits));
/** What agents may use in a day, only where the computer keeps to it. */
const dailyLimit = Effect.fn("AvalonCompanyFile.dailyLimit")(function* (orgId: AvalonOrgId) {
  if (!(yield* agentWorkLimits)) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string }>`SELECT limits_json AS json
    FROM avalon_budget_limits WHERE org_id = ${orgId}`;
  const limits = row === undefined ? undefined : yield* decodeLimits(row.json);
  const set = said({
    agents: limits?.leadUnits,
    tasks: limits?.workerUnits,
    teammates: limits?.teammateUnits,
  });
  return set ?? "none";
});

type Named = { readonly id: string; readonly name: string };
type PersonRow = Named & { readonly handle: string; readonly access: string };

/** Each Space with its roles, those that open something apart from those that would if it came back. */
const spacesOf = Effect.fn("AvalonCompanyFile.spaces")(function* (orgId: AvalonOrgId) {
  const store = yield* spaceStore();
  const defs = defsOf(awakeSources(yield* store.company(orgId)));
  const held = Map.groupBy(yield* store.held(orgId), (one) => one.person);
  return (person: string | null) => {
    const had = (held.get(person) ?? []).map((one) => ({
      ...one,
      opens: Object.hasOwn(defs.get(one.space)?.roles ?? {}, one.role),
    }));
    const by = (opens: boolean) =>
      Object.fromEntries(
        [
          ...Map.groupBy(
            had.filter((one) => one.opens === opens),
            (one) => one.space,
          ),
        ]
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([space, some]) => [space, some.map((one) => one.role).toSorted()]),
      );
    return { spaces: by(true), spaces_closed: by(false) };
  };
});

/** Everything the file can say, for the owner level. `readCompanyFile` takes from it what a reader sees. */
const wholeFile = Effect.fn("AvalonCompanyFile.whole")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const profile = yield* readProfile(orgId);
  const { zone, source } = yield* readOwnerZone(orgId);
  const people = yield* sql<PersonRow>`SELECT p.person_id AS id, p.display_name AS name, p.handle,
      ${sql.literal(accessSql("p"))} AS access
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
    ORDER BY access = 'member', p.handle`;
  const agents = keyed(
    yield* sql<Named>`SELECT agent_id AS id, display_name AS name FROM avalon_agents
      WHERE org_id = ${orgId} AND retired_at IS NULL ORDER BY created_at, agent_id`,
    (one) => one.name,
  );
  const agentKey = new Map(agents.map(([key, { id }]) => [id, key]));
  const handles = new Map(people.map((one) => [one.id, one.handle]));
  const shared = yield* liveConnections(orgId);
  const services = keyed(
    shared.filter((one) => one.kind === "remote"),
    (one) => one.label,
  );
  const mailboxes = new Map<string, string>(
    keyed(
      shared.filter((one) => one.kind === "builtin"),
      (one) => one.accountLabel ?? one.label,
    ).map(([key, one]) => [one.connectionId, key]),
  );
  const given = Map.groupBy(yield* handoverRows(orgId), (one) => one.personId);
  const spaces = yield* spacesOf(orgId);

  const apart: Array<Tree> = [];
  for (const limit of yield* Reach.liveLimits(orgId)) {
    const party = (kind: string, id: string) =>
      kind === "person"
        ? Reach.person(id as AvalonPersonId)
        : Reach.agent(id as Parameters<typeof Reach.agent>[0]);
    const one = party(limit.oneKind, limit.oneId);
    const other = party(limit.otherKind, limit.otherId);
    // A stored limit binds no owner and nobody who left: only one in force is said.
    if ((yield* Reach.mayReach(orgId, one, other)) !== "restricted") continue;
    const both = [handles.get(limit.oneId), handles.get(limit.otherId)];
    apart.push(
      limit.oneKind === limit.otherKind
        ? { people: both.toSorted() }
        : { person: both.find(Boolean), agent: agentKey.get(limit.oneId) },
    );
  }

  const team = yield* teamAgent(orgId);
  const file: Tree = {
    ...detailsOf(profile, zone),
    agents: {
      answers_for_the_team: team === null ? undefined : agentKey.get(team),
      daily_limit: yield* dailyLimit(orgId),
      company_memory: (yield* teamMemoryOn(orgId)) ? "on" : "off",
    },
    services: Object.fromEntries(
      services.map(([key, one]) => [
        key,
        { open_to: connectionAllowsTeammates(one) ? "everyone" : "owners" },
      ]),
    ),
    everyone: spaces(null),
    people: Object.fromEntries(
      people.map((one) => {
        const held = given.get(one.id as AvalonPersonId) ?? [];
        return [
          one.handle,
          {
            kind: one.access === "member" ? "member" : "owner",
            holds: AVALON_HANDOVERS.filter(
              (thing) => thing !== "mailbox" && held.some((had) => had.thing === thing),
            ),
            mailboxes: held.flatMap((had) => mailboxes.get(had.scope ?? "") ?? []).toSorted(),
            ...spaces(one.id),
          },
        ];
      }),
    ),
    kept_apart: apart,
  };
  return { file, people, zoneFromHost: source !== "stored" };
});

/** One place of the whole file, at its own path. `mine` names the one key a `self` place is read at. */
const taken = (from: unknown, path: ReadonlyArray<string>, mine?: string): unknown => {
  const [name, ...rest] = path;
  if (name === undefined) return from;
  if (!isTree(from)) return undefined;
  const names = name !== "*" ? [name] : mine === undefined ? Object.keys(from) : [mine];
  return Object.fromEntries(
    names.flatMap((one) =>
      Object.hasOwn(from, one) ? [[one, taken(from[one], rest, mine)] as const] : [],
    ),
  );
};
const joined = (a: unknown, b: unknown): unknown =>
  isTree(a) && isTree(b)
    ? Object.fromEntries(
        [...new Set([...Object.keys(a), ...Object.keys(b)])].map((name) => [
          name,
          joined(a[name], b[name]),
        ]),
      )
    : (b ?? a);

type Reader = { readonly id: string; readonly sees: ReadonlySet<string> };
/** Whether every one of these people reads the place, and only at their own name for a `self` one. */
const readBy = (place: AvalonCompanyFilePlace, readers: ReadonlyArray<Reader> | "owners") =>
  readers === "owners" ||
  readers.every(({ sees }) => place.reads.some((one) => sees.has(one))) ||
  (readers.length === 1 && place.reads.includes("self") && ("self" as const));

const FLOW = new Set(["days_off", "open", "holds", "mailboxes"]);
const HEAD = " Avalon Flow writes this from its own records. Changing this copy changes nothing.";
const written = (
  file: Tree,
  whole: Effect.Success<ReturnType<typeof wholeFile>>,
  note: string | undefined,
) => {
  const doc = new Document(file);
  doc.commentBefore = note === undefined ? HEAD : `${HEAD}\n ${note}`;
  const at = (...path: ReadonlyArray<string>) => {
    const node = doc.getIn(path, true);
    return isNode(node) ? node : undefined;
  };
  const inline = (node: Node | undefined) => {
    if (isMap(node) || isSeq(node)) node.flow = true;
  };
  // Lists of a few words, and the small maps in a list, read better on one line.
  const flow = (node: unknown): void => {
    if (isSeq(node)) for (const one of node.items) if (isMap(one)) one.flow = true;
    if (!isMap(node)) return;
    for (const { key, value } of node.items) {
      const name = isScalar(key) ? String(key.value) : "";
      if (FLOW.has(name) || (isSeq(value) && value.items.every(isScalar))) inline(value as Node);
      flow(value);
    }
  };
  flow(doc.contents);
  if (isMap(doc.contents))
    for (const { key } of doc.contents.items.slice(1)) if (isScalar(key)) key.spaceBefore = true;
  // Bare, an older YAML reader takes 10:00 for a number.
  const hours = at("time", "open");
  if (isSeq(hours))
    for (const one of hours.items) if (isScalar(one)) one.type = Scalar.QUOTE_DOUBLE;
  if (whole.zoneFromHost) {
    const zone = at("details", "time_zone");
    if (zone) zone.comment = " this computer's, until you choose one";
  }
  const shown = at("people");
  if (isMap(shown))
    for (const { key } of shown.items) {
      const person = whole.people.find((one) => isScalar(key) && one.handle === String(key.value));
      // On one line whatever was typed: a line break would end the comment and start a new entry.
      if (person && isScalar(key))
        key.commentBefore = ` ${person.name.replaceAll(/\s+/gu, " ").trim()}`;
    }
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
};

/** The company file as `viewer` may read it; for several people, what every one of them may see. */
export const readCompanyFile = Effect.fn("AvalonCompanyFile.read")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  /** For a copy that leaves the app: the bank stays out of it. */
  away = false,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.gen(function* () {
    const readers: Array<Reader> = [];
    const people = viewer._tag === "ownerLevel" ? [] : viewer.people;
    for (const id of people) {
      if (yield* ownerLevel(orgId, id)) continue;
      const sees = new Set<string>(["everyone"]);
      for (const thing of AVALON_HANDOVERS) if (yield* holds(orgId, id, thing)) sees.add(thing);
      readers.push({ id, sees });
    }
    const whole = yield* wholeFile(orgId);
    const here = new Set(whole.people.map((one) => one.id));
    if (viewer._tag === "people" && (people.length === 0 || people.some((id) => !here.has(id))))
      return "";
    const asked = readers.length === 0 ? ("owners" as const) : readers;
    const mine = whole.people.find((one) => one.id === readers[0]?.id)?.handle;
    const file = AVALON_COMPANY_FILE_PLACES.reduce<unknown>((sofar, place) => {
      const seen = readBy(place, asked);
      if (seen === false || (away && place.at === "bank")) return sofar;
      const path = place.at.split(".");
      return joined(sofar, taken(whole.file, path, seen === "self" ? mine : undefined));
    }, {});
    const note =
      asked !== "owners"
        ? "It holds only what you may see."
        : away
          ? "The bank details are left out."
          : undefined;
    return written((said(file) ?? {}) as Tree, whole, note);
  }).pipe(sql.withTransaction, NodeSqliteClient.readOnly);
});

export const companyFile = Effect.fn("AvalonCompanyFile.view")(function* (
  people: ReadonlyArray<PersonIdentity>,
  { orgId }: AvalonCompanyFileInput,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  return { text: yield* readCompanyFile(orgId, viewerOfPeople([person.personId])) };
}, workFailure);
