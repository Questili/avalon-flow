import { assert, it } from "@effect/vitest";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import type { Services } from "../AvalonServer.ts";
import * as Reach from "../lead/Reach.ts";
import { readCompanyFile } from "./companyFile.ts";
import {
  ACCOUNT,
  arjun,
  dev,
  disagreements,
  finance,
  inAmbermill as run,
  meera,
  readBack,
  session,
  TAX,
  zoya,
} from "./companyFile.testkit.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "./teamView.ts";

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
