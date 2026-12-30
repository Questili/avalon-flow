import type { AvalonAgentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import { connectionAllowsTeammates, liveConnections } from "../connections/ConnectionRows.ts";
import { teamAgent } from "../lead/LeadAccess.ts";
import * as Reach from "../lead/Reach.ts";
import { teamMemoryOn } from "../memory/sensitivity.ts";
import { accessOf } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { heldIn, withAlso } from "../spaceEngine/roles.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { grantsOf } from "../spaceEngine/sight.ts";
import { rolesOf } from "../spaceEngine/store/held.ts";
import { readProfile } from "./companyProfile.ts";
import { requireOwnerZone } from "./recordRows.ts";
import { placesOf } from "./teamView.ts";

type Roles = Readonly<Record<string, ReadonlyArray<string>>>;
type Kept = {
  readonly kind: string;
  readonly holds?: ReadonlyArray<string>;
  readonly mailboxes?: ReadonlyArray<string>;
  readonly spaces?: Roles;
  readonly spaces_closed?: Roles;
};
/** The file as anyone reading it back has it: from the text alone. */
export type ReadBack = {
  readonly details?: Readonly<Record<string, unknown>>;
  readonly time?: {
    readonly days_off?: ReadonlyArray<string>;
    readonly open?: ReadonlyArray<string>;
    readonly holidays?: Readonly<Record<string, string>>;
  };
  readonly money?: Readonly<Record<string, string>>;
  readonly tax?: Readonly<Record<string, unknown>>;
  readonly bank?: Readonly<Record<string, string>>;
  readonly agents?: Readonly<Record<string, unknown>>;
  readonly services?: Readonly<Record<string, { readonly open_to: string }>>;
  readonly everyone?: Pick<Kept, "spaces" | "spaces_closed">;
  readonly people?: Readonly<Record<string, Kept>>;
  readonly kept_apart?: ReadonlyArray<{
    readonly people?: ReadonlyArray<string>;
    readonly person?: string;
    readonly agent?: string;
  }>;
};
export const readBack = (text: string) => (parse(text) ?? {}) as ReadBack;

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const rolesIn = (spaces: Roles | undefined) =>
  Object.entries(spaces ?? {}).flatMap(([space, roles]) =>
    roles.map((role) => heldIn(space, role)),
  );
const sorted = (all: Iterable<string>) => [...new Set(all)].toSorted();

/**
 * Where the owner's file and the real gates disagree, in words; empty when they never do. The file
 * side reads only the text, the other side only what the app asks before it opens anything.
 */
export const disagreements = Effect.fn("CompanyFileTest.disagreements")(function* (
  orgId: AvalonOrgId,
  text: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const file = readBack(text);
  const wrong: string[] = [];
  const same = (what: string, says: unknown, gate: unknown) => {
    const [a, b] = [JSON.stringify(says) ?? "nothing", JSON.stringify(gate) ?? "nothing"];
    if (a !== b) wrong.push(`${what}: the file says ${a}, the gate ${b}`);
  };
  const people = yield* sql<{ id: AvalonPersonId; handle: string; name: string; here: number }>`
    SELECT person_id AS id, handle, display_name AS name, removed_at IS NULL AS here
    FROM avalon_people WHERE org_id = ${orgId} ORDER BY handle`;
  const agents = yield* sql<{ id: AvalonAgentId; name: string }>`SELECT agent_id AS id,
      display_name AS name FROM avalon_agents WHERE org_id = ${orgId} AND retired_at IS NULL
    ORDER BY created_at, agent_id`;
  const slug = (name: string) => name.trim().toLowerCase().replaceAll(/\s+/gu, "-");
  const live = yield* liveConnections(orgId);
  const { c, sources, asleep } = yield* (yield* spaceStore()).company(orgId);
  const awake = new Set(sources.map((one) => one.space).filter((space) => !asleep.has(space)));
  const spaceOf = (role: string) => role.slice(0, role.indexOf("/"));
  const apart = file.kept_apart ?? [];

  same(
    "who is here",
    sorted(Object.keys(file.people ?? {})),
    sorted(people.filter((one) => one.here === 1).map((one) => one.handle)),
  );
  for (const { id, handle, here } of people) {
    const kept = file.people?.[handle];
    const access = yield* accessOf(orgId, id);
    const owner = kept?.kind === "owner";
    if (here === 1) same(`${handle} kind`, kept?.kind, access === "member" ? "member" : "owner");
    for (const thing of AVALON_HANDOVERS)
      if (thing !== "mailbox")
        same(
          `${handle} holds ${thing}`,
          owner || (kept?.holds ?? []).includes(thing),
          yield* holds(orgId, id, thing),
        );
    if (here === 1 && !owner) {
      const places = yield* placesOf(orgId, id);
      same(`${handle} opens Money`, (kept?.holds ?? []).includes("money"), places.money);
      same(`${handle} opens clients`, (kept?.holds ?? []).includes("clients"), places.clients);
    }
    for (const box of live.filter((one) => one.kind === "builtin"))
      same(
        `${handle} holds mailbox ${box.accountLabel ?? box.label}`,
        owner || (kept?.mailboxes ?? []).includes(slug(box.accountLabel ?? box.label)),
        yield* holds(orgId, id, "mailbox", box.connectionId),
      );

    const everyone = kept !== undefined && !owner ? rolesIn(file.everyone?.spaces) : [];
    const says = withAlso(c, [...rolesIn(kept?.spaces), ...everyone]);
    const gate = yield* rolesOf(orgId, id, c);
    // A role its Space no longer has, or one in a Space put away, opens nothing: owners see it apart.
    const working = gate.filter((role) => awake.has(spaceOf(role)) && Object.hasOwn(c.roles, role));
    same(`${handle} roles`, sorted(says), sorted(working));
    for (const kind of Object.keys(c.kinds))
      same(
        `${handle} opens ${kind}`,
        owner || grantsOf(c, { owner, roles: says }, kind).length > 0,
        access !== "member" || grantsOf(c, { owner, roles: gate }, kind).length > 0,
      );
    for (const other of people)
      if (other.handle > handle)
        same(
          `${handle} and ${other.handle} kept apart`,
          apart.some((one) => one.people?.includes(handle) && one.people.includes(other.handle)),
          (yield* Reach.mayReach(orgId, Reach.person(id), Reach.person(other.id))) === "restricted",
        );
    for (const agent of agents)
      same(
        `${handle} and ${agent.name} kept apart`,
        apart.some((one) => one.person === handle && one.agent === slug(agent.name)),
        (yield* Reach.mayReach(orgId, Reach.person(id), Reach.agent(agent.id))) === "restricted",
      );
  }
  for (const one of live.filter((row) => row.kind === "remote"))
    same(
      `${one.label} is open to teammates`,
      file.services?.[slug(one.label)]?.open_to === "everyone",
      connectionAllowsTeammates(one),
    );
  same(
    "services",
    Object.keys(file.services ?? {}).length,
    live.filter((row) => row.kind === "remote").length,
  );
  const team = yield* teamAgent(orgId);
  same(
    "team agent",
    file.agents?.["answers_for_the_team"],
    team === null ? undefined : slug(agents.find((one) => one.id === team)!.name),
  );
  same("company memory", file.agents?.["company_memory"] === "on", yield* teamMemoryOn(orgId));

  // Read back from the text alone, every detail is the stored one.
  const profile = yield* readProfile(orgId);
  const or = (value: unknown) => (value === null || value === "" ? undefined : value);
  const { details, time, money, tax, bank } = file;
  const documents = details?.["documents"] as Readonly<Record<string, unknown>> | undefined;
  same("legal name", details?.["legal_name"], or(profile.legalName));
  same("trading name", details?.["trading_name"], or(profile.tradeName));
  same("address", details?.["address"], or(profile.address));
  same("country", details?.["country"], or(profile.country));
  same("time zone", details?.["time_zone"], yield* requireOwnerZone(orgId));
  same("logo", details?.["logo"], profile.logo?.name);
  same("colour", documents?.["colour"], or(profile.brand.primaryColor));
  same("second colour", documents?.["second_colour"], or(profile.brand.secondaryColor));
  same("font", documents?.["font"], or(profile.brand.font));
  same("footer", documents?.["footer"], or(profile.brand.footer));
  same(
    "days off",
    (time?.days_off ?? []).map((day) => DAYS.indexOf(day)),
    profile.daysOff ?? [],
  );
  const { from, to } = profile.openHours ?? { from: "09:00", to: "17:00" };
  same("hours", time?.open, [from, to]);
  same(
    "holidays",
    Object.entries(time?.holidays ?? {}).toSorted(),
    (profile.holidays ?? []).map(({ day, name }) => [day, name]).toSorted(),
  );
  if (money !== undefined) same("currency", money["currency"], profile.homeCurrency);
  same("tax number", tax?.["number"], or(profile.gstin ?? profile.taxNumber ?? null));
  same("income tax number", tax?.["income_tax_number"], or(profile.pan));
  same("place of supply", tax?.["place_of_supply"], or(profile.placeOfSupply));
  same("usual code", tax?.["usual_code"], or(profile.sac));
  same("tax name", tax?.["name"], profile.tax?.name);
  same("tax rate", tax?.["rate"], or(profile.tax?.rate ?? null));
  same("account name", bank?.["account_name"], or(profile.bank.accountName));
  same("account number", bank?.["account_number"], or(profile.bank.accountNumber));
  same("bank code", bank?.["code"], or(profile.bank.ifsc ?? profile.bank.code ?? null));
  same("swift", bank?.["swift"], or(profile.bank.swift ?? null));
  same("bank", bank?.["bank"], or(profile.bank.bankName));
  same("branch", bank?.["branch"], or(profile.bank.branch));
  same("upi", bank?.["upi"], or(profile.bank.upi));
  return wrong;
});
