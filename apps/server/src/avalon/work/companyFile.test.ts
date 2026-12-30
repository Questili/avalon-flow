import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../../auth/SessionStore.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import type { Services } from "../AvalonServer.ts";
import { withoutBackgroundLoops } from "../backgroundLoops.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import * as Reach from "../lead/Reach.ts";
import * as Handovers from "../people/AvalonHandovers.ts";
import * as People from "../people/AvalonPeople.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { readCompanyFile } from "./companyFile.ts";
import { disagreements, readBack } from "./companyFile.testkit.ts";
import { setProfile } from "./companyProfile.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "./teamView.ts";

// Invented: Rhea's Ambermill. Meera is a co-owner; Dev, Zoya and Arjun are teammates.
const at = "1970-01-01T00:00:00.000Z";
const session = {
  sessionId: AuthSessionId.make("owner"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const [dev, zoya, arjun, meera] = ["dev", "zoya", "arjun", "meera"].map((id) =>
  AvalonPersonId.make(id),
) as [AvalonPersonId, AvalonPersonId, AvalonPersonId, AvalonPersonId];
const finance = AvalonAgentId.make("finance");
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
const ACCOUNT = "000123456789";
const TAX = "29AAFCA1234K1ZQ";

const setup = Effect.gen(function* () {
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
    VALUES (${finance}, ${orgId}, 'Finance desk', 'lead', ${rhea}, ${at})`;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, label, kind, url, url_host, auth,
      reach, state, account_label, created_at, updated_at)
    VALUES (${orgId}, 'box', 'Mail', 'builtin', NULL, 'gmail.example', 'oauth', 'closed', 'active',
        'accounts@ambermill.example', 0, 0),
      (${orgId}, 'ledger', 'Ledger line', 'remote', 'https://ledger.example', 'ledger.example',
        'none', 'closed', 'active', NULL, 1, 1)`;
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
    Effect.provideService(SessionStore, { revoke: () => Effect.succeed(true) } as never),
  );
  return { sql, store, orgId, rhea, people, handovers: yield* Handovers.make };
});
type Ctx = Effect.Success<typeof setup>;

const run = <A, E>(test: (ctx: Ctx) => Effect.Effect<A, E, SqlClient.SqlClient | Services>) =>
  Effect.gen(function* () {
    const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
    return yield* Effect.flatMap(setup, test).pipe(Effect.provideContext(services));
  }).pipe(
    Effect.provide(
      Avalon.layer.pipe(
        Layer.provide(avalonSecretsTest),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
        Layer.provideMerge(environment),
        Layer.provideMerge(authorityLayer),
        Layer.provide(withoutBackgroundLoops),
      ),
    ),
  );

it.effect("the company file says what the permission checks answer after every change", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, rhea, sql, store } = ctx;
      const by = { orgId, personId: rhea, via: "rpc" as const };
      const crew = (person: string | null, name: string, roles: ReadonlyArray<string>) =>
        store.setRoles(orgId, { space: name, person, roles, by: rhea });
      const apart = (b: Reach.AvalonParty, restricted: boolean) =>
        Reach.setLimit({ orgId, by: rhea, a: Reach.person(dev), b, restricted });
      const step = <A, E>(
        what: string,
        change: Effect.Effect<A, E, SqlClient.SqlClient | Services>,
      ) => [what, Effect.asVoid(Effect.orDie(change))] as const;
      const access = (level: "member" | "co_owner") =>
        ctx.people.setAccess(session, { orgId, personId: dev, access: level });
      const steps = [
        step("as set up", Effect.void),
        ...AVALON_HANDOVERS.map((thing) =>
          step(
            `gives ${thing}`,
            ctx.handovers.give(by, {
              orgId,
              personId: dev,
              thing,
              ...(thing === "mailbox" ? { scope: "box" } : {}),
            }),
          ),
        ),
        step(
          "takes Money, and books with it",
          ctx.handovers.takeBack(by, { orgId, personId: dev, thing: "money" }),
        ),
        step("gives a role", crew(dev, "buyout", ["crew"])),
        step("gives everyone a role", crew(null, "leave", ["crew"])),
        step("a role its Space has no more", crew(zoya, "buyout", ["manager"])),
        step("keeps two people apart", apart(Reach.person(zoya), true)),
        step("keeps a person and an agent apart", apart(Reach.agent(finance), true)),
        step(
          "closes a service",
          sql`UPDATE avalon_connections SET teammates_allowed = 0 WHERE connection_id = 'ledger'`,
        ),
        step("makes them an owner", access("co_owner")),
        step("makes them a member again", access("member")),
        step("gives the role again", crew(dev, "buyout", ["crew"])),
        step(
          "removes them, and the trigger their role",
          ctx.people.removeAccess(session, { orgId, personId: dev }),
        ),
      ];
      for (const [what, change] of steps) {
        yield* change;
        const text = yield* readCompanyFile(orgId, AVALON_OWNER_LEVEL);
        assert.deepStrictEqual(yield* disagreements(orgId, text), [], `${what}\n${text}`);
      }
    }),
  ),
);

it.effect("nobody finds in the company file what they may not see", () =>
  run((ctx) =>
    Effect.gen(function* () {
      const { orgId, rhea, store } = ctx;
      const give = (personId: AvalonPersonId, thing: (typeof AVALON_HANDOVERS)[number]) => {
        const input = { orgId, personId, thing, ...(thing === "mailbox" ? { scope: "box" } : {}) };
        return ctx.handovers.give({ orgId, personId: rhea, via: "rpc" }, input);
      };
      const textFor = (...people: ReadonlyArray<AvalonPersonId>) =>
        readCompanyFile(orgId, viewerOfPeople(people));
      // Arjun holds what the others must not learn: a private Space, a hand-over and a mailbox.
      yield* store.setRoles(orgId, { space: "buyout", person: arjun, roles: ["crew"], by: rhea });
      yield* give(arjun, "files");
      yield* give(arjun, "mailbox");
      yield* Reach.setLimit({
        orgId,
        by: rhea,
        a: Reach.person(arjun),
        b: Reach.person(zoya),
        restricted: true,
      });
      const bank = [ACCOUNT, "HDFC", TAX, "998314", "Pay to 4821"];
      const others = ["buyout", "files", "accounts@"];
      const whole = yield* textFor(rhea);
      for (const secret of [...bank, ...others, "kept_apart", "ledger-line"])
        assert.include(whole, secret);
      assert.strictEqual(yield* textFor(meera), whole);
      assert.strictEqual(yield* textFor(rhea, meera), whole);
      const none = (text: string, secrets: ReadonlyArray<string>, who: string) => {
        for (const secret of secrets) assert.notInclude(text, secret, who);
      };
      const all = [...bank, ...others, "kept_apart", "ledger-line", "company_memory"];
      none(yield* textFor(zoya), all, "a plain teammate");
      const opens: Partial<Record<(typeof AVALON_HANDOVERS)[number], ReadonlyArray<string>>> = {
        company: bank,
        people: ["kept_apart"],
        connections: ["ledger-line"],
        mailbox: ["accounts@"],
        files: ["files"],
      };
      const holder = (thing: (typeof AVALON_HANDOVERS)[number]) =>
        all.filter((secret) => !(opens[thing] ?? []).includes(secret));
      for (const thing of AVALON_HANDOVERS) {
        yield* give(dev, thing);
        const text = yield* textFor(dev);
        none(text, holder(thing), `the holder of ${thing}`);
        for (const secret of opens[thing] ?? []) assert.include(text, secret, thing);
        // With a plain teammate reading too, the file is what that teammate may see and no more.
        none(yield* textFor(dev, zoya), all, `the holder of ${thing} with a teammate`);
        none(yield* textFor(rhea, zoya), all, "an owner with a teammate");
        yield* ctx.handovers.takeBack(
          { orgId, personId: rhea, via: "rpc" },
          { orgId, personId: dev, thing, ...(thing === "mailbox" ? { scope: "box" } : {}) },
        );
        yield* ctx.handovers.takeBack(
          { orgId, personId: rhea, via: "rpc" },
          { orgId, personId: dev, thing: "money" },
        );
      }
      const own = readBack(yield* textFor(arjun)).people!;
      assert.deepStrictEqual(own["arjun"], {
        name: "Arjun",
        kind: "member",
        holds: ["files"],
        mailboxes: ["accounts@ambermill.example"],
        spaces: { buyout: ["crew"] },
      });
      assert.deepStrictEqual(own["dev"], { name: "Dev\nkind: owner", kind: "member" });
      // Nobody, someone who left and someone from nowhere read nothing.
      yield* ctx.people.removeAccess(session, { orgId, personId: dev });
      for (const people of [[], [dev], [rhea, dev], [AvalonPersonId.make("nobody")]])
        assert.strictEqual(yield* textFor(...people), "");
    }),
  ),
);
