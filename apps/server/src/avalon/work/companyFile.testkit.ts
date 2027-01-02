import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AuthSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import { AvalonCompany } from "@t3tools/contracts/avalonCompanyFile";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { SessionStore } from "../../auth/SessionStore.ts";
import { layerTest, type ServerConfig } from "../../config.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import type { Services } from "../AvalonServer.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import { connectionAllowsTeammates, liveConnections } from "../connections/ConnectionRows.ts";
import { teamAgent } from "../lead/LeadAccess.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import * as Reach from "../lead/Reach.ts";
import * as Avalon from "../layer.ts";
import * as Handovers from "../people/AvalonHandovers.ts";
import * as People from "../people/AvalonPeople.ts";
import { teamMemoryOn } from "../memory/sensitivity.ts";
import { accessOf } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { PROMISES } from "../spaceEngine/promises/builtIn.ts";
import { heldIn, withAlso } from "../spaceEngine/roles.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { grantsOf } from "../spaceEngine/sight.ts";
import { rolesOf } from "../spaceEngine/store/held.ts";
import { readProfile, setProfile } from "./companyProfile.ts";
import { requireOwnerZone } from "./recordRows.ts";
import { placesOf } from "./teamView.ts";

type Roles = Readonly<Record<string, ReadonlyArray<string>>>;
/** The file as anyone reading it back has it: from the text alone, with nothing the Schema lacks. */
export const readBack = Schema.decodeUnknownSync(Schema.fromJsonString(AvalonCompany), {
  onExcessProperty: "error",
});

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS =
  "january february march april may june july august september october november december".split(
    " ",
  );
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
  const apartFrom = (one: string, other: string) =>
    file.kept_apart?.people?.[one]?.includes(other) === true;

  same(
    "who is here",
    sorted(Object.keys(file.people ?? {})),
    sorted(people.filter((one) => one.here === 1).map((one) => one.handle)),
  );
  for (const { id, handle, name, here } of people) {
    const kept = file.people?.[handle];
    const access = yield* accessOf(orgId, id);
    const owner = kept?.kind === "owner";
    if (here === 1) same(`${handle} name`, kept?.name, name);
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
    // Everyone always has Promises and dates, so the file doesn't say it.
    const gate = (yield* rolesOf(orgId, id, c)).filter((role) => spaceOf(role) !== PROMISES);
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
          apartFrom(handle, other.handle) || apartFrom(other.handle, handle),
          (yield* Reach.mayReach(orgId, Reach.person(id), Reach.person(other.id))) === "restricted",
        );
    for (const agent of agents)
      same(
        `${handle} and ${agent.name} kept apart`,
        file.kept_apart?.agents?.[slug(agent.name)]?.includes(handle) === true,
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
    file.agents?.answers_for_the_team,
    team === null ? undefined : slug(agents.find((one) => one.id === team)!.name),
  );
  same("company memory", file.agents?.company_memory, yield* teamMemoryOn(orgId));

  // Read back from the text alone, every detail is the stored one.
  const profile = yield* readProfile(orgId);
  const or = (value: unknown) => (value === null || value === "" ? undefined : value);
  const { details, time, money, tax, bank } = file;
  const documents = details?.documents;
  same("legal name", details?.legal_name, or(profile.legalName));
  same("trading name", details?.trading_name, or(profile.tradeName));
  same("start day", details?.started_on, or(profile.startedOn));
  same("address", details?.address, or(profile.address));
  same("phone", details?.phone, or(profile.phone ?? null));
  same("country", details?.country, or(profile.country));
  same("time zone", details?.time_zone, yield* requireOwnerZone(orgId));
  same("logo", details?.logo, profile.logo?.name);
  same("colour", documents?.colour, or(profile.brand.primaryColor));
  same("second colour", documents?.second_colour, or(profile.brand.secondaryColor));
  same("font", documents?.font, or(profile.brand.font));
  same("footer", documents?.footer, or(profile.brand.footer));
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
  const chosen = profile.homeCurrency !== AVALON_NO_CURRENCY;
  same("currency", money?.currency, chosen ? profile.homeCurrency : undefined);
  same(
    "year starts",
    money && MONTHS.indexOf(money.year_starts!) + 1,
    chosen ? (profile.financialYearStartMonth ?? 1) : undefined,
  );
  same("registered", tax?.registered, or(profile.taxRegistered));
  same("prices include", tax?.prices_include, or(profile.tax?.pricesInclude));
  same("undertaking", tax?.export_undertaking, or(profile.lutNumber));
  same("undertaking date", tax?.export_undertaking_date, or(profile.lutDate));
  same("second tax", tax?.second?.name, or(profile.secondTax?.name));
  same("second rate", tax?.second?.rate, or(profile.secondTax?.rate));
  same("second number", tax?.second?.number, or(profile.secondTax?.number));
  same("tax number", tax?.number, or(profile.gstin ?? profile.taxNumber ?? null));
  same("income tax number", tax?.income_tax_number, or(profile.pan));
  same("place of supply", tax?.place_of_supply, or(profile.placeOfSupply));
  same("usual code", tax?.usual_code, or(profile.sac));
  same("tax name", tax?.name, profile.tax?.name);
  same("tax rate", tax?.rate, or(profile.tax?.rate ?? null));
  same("account name", bank?.account_name, or(profile.bank.accountName));
  same("account number", bank?.account_number, or(profile.bank.accountNumber));
  same("bank code", bank?.code, or(profile.bank.ifsc ?? profile.bank.code ?? null));
  same("swift", bank?.swift, or(profile.bank.swift ?? null));
  same("bank", bank?.bank, or(profile.bank.bankName));
  same("branch", bank?.branch, or(profile.bank.branch));
  same("upi", bank?.upi, or(profile.bank.upi));
  return wrong;
});

// Invented: Rhea's Ambermill. Meera is a co-owner; Dev, Zoya and Arjun are teammates.
const at = "1970-01-01T00:00:00.000Z";
export const session = {
  sessionId: AuthSessionId.make("owner"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
export const [dev, zoya, arjun, meera] = ["dev", "zoya", "arjun", "meera"].map((id) =>
  AvalonPersonId.make(id),
) as [AvalonPersonId, AvalonPersonId, AvalonPersonId, AvalonPersonId];
export const finance = AvalonAgentId.make("finance");
export const front = AvalonAgentId.make("front");
const space = (name: string) => `
space: ${name}
name: ${name}
kinds:
  ${name}_items:
    title: name
    words: {one: item, many: items}
    fields:
      name: {type: text, need: true}
roles:
  crew:
    ${name}_items: {see: "1 = 1", show: all, do: [edit]}
`;
export const ACCOUNT = "000123456789";
export const TAX = "29AAFCA1234K1ZQ";

const setup = Effect.gen(function* () {
  let sessions = 0;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  yield* pairSession(session.sessionId);
  const owner = (yield* (yield* AvalonIdentity).resolve(session))[0]!;
  const { orgId, personId: rhea } = owner;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${dev}, ${orgId}, 'dev', ${"Dev\nkind: owner"}, ${at}, 'member'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      (${arjun}, ${orgId}, 'arjun', 'Arjun', ${at}, 'member'),
      (${meera}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${finance}, ${orgId}, 'Finance desk', 'lead', ${rhea}, ${at}),
      (${front}, ${orgId}, 'Front desk', 'lead', ${rhea}, ${at})`;
  const chat = yield* AvalonChatService;
  for (const [agentId, name] of [
    [finance, "Finance desk"],
    [front, "Front desk"],
  ] as const) {
    yield* (yield* AvalonChatRepository).registerAgentThread({
      orgId,
      agentId,
      threadId: ThreadId.make(`${agentId}-thread`),
      startedAt: at,
      endedAt: null,
    });
    const direct = yield* chat.createDirect(owner, { orgId, agentId });
    yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, thread_id, models_json,
        worker_projects_json, owner_chat_id)
      VALUES (${orgId}, ${agentId}, ${name}, 0, ${`${agentId}-thread`}, '{"instanceId":"test","model":"test"}', '[]', ${direct.chatId})`;
  }
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, label, kind, url, url_host, auth,
      reach, state, account_label, created_at, updated_at)
    VALUES (${orgId}, 'box', 'Mail', 'builtin', NULL, 'gmail.example', 'oauth', 'closed', 'active',
        'accounts@ambermill.example', 0, 0),
      (${orgId}, 'ledger', 'Ledger line', 'remote', 'https://ledger.example', 'ledger.example',
        'none', 'closed', 'active', NULL, 1, 1)`;
  // A company saved at the clock's zero reads as one never saved.
  yield* TestClock.adjust("1 second");
  yield* setProfile(
    orgId,
    { _tag: "person", personId: rhea },
    {
      legalName: "Ambermill Studio: Private # Limited",
      address: "14 Lake Road\nBengaluru 560038",
      country: "IN",
      gstin: TAX,
      sac: "998314",
      bank: {
        accountName: "Ambermill",
        accountNumber: ACCOUNT,
        ifsc: "HDFC0000123",
        bankName: "HDFC Bank",
        branch: null,
        upi: null,
      },
      brand: { primaryColor: null, secondaryColor: null, font: null, footer: "Pay to 4821" },
      holidays: [{ day: "2027-01-26", name: "Republic Day" }],
      openHours: { from: "10:00", to: "19:00" },
    },
    0,
  );
  const live = yield* store.publish(orgId, {
    sources: ["buyout", "leave"].map((name) => ({ space: name, version: 1, body: space(name) })),
    over: (yield* store.company(orgId)).definition,
    checkId: "test",
    by: rhea,
  });
  if (!live.ok) return yield* Effect.die(live.say);
  const people = yield* People.make.pipe(
    Effect.provideService(SessionStore, {
      revoke: () => Effect.succeed(true),
      issue: () =>
        Effect.sync(() => ({
          sessionId: AuthSessionId.make(`joined-${(sessions += 1)}`),
          token: "token",
          expiresAt: DateTime.makeUnsafe(at),
        })),
    } as never),
  );
  return { sql, store, orgId, owner, rhea, people, chat, handovers: yield* Handovers.make };
});
export type Ambermill = Effect.Success<typeof setup>;
export type AmbermillServices =
  | SqlClient.SqlClient
  | Services
  | FileSystem.FileSystem
  | Scope.Scope
  | ServerConfig;

export const inAmbermill = <A, E>(
  test: (ctx: Ambermill) => Effect.Effect<A, E, AmbermillServices>,
) =>
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    return yield* Effect.flatMap(setup, test).pipe(Effect.provideContext(services));
  }).pipe(
    Effect.provide(
      Avalon.layer.pipe(
        Layer.provide(avalonSecretsTest),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ AVALON_ENABLED: true, AVALON_AGENT_WORK_LIMITS: true }),
          ),
        ),
        Layer.provideMerge(environment),
        Layer.provideMerge(authorityLayer),
        Layer.provideMerge(
          layerTest(process.cwd(), { prefix: "ambermill-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
        Layer.provide(withoutBackgroundLoops),
      ),
    ),
  );
