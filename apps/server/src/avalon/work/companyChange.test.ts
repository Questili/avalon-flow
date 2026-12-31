import { assert, it } from "@effect/vitest";
import { decodeAvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import {
  AvalonChoiceCardState,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId } from "@t3tools/contracts/avalonConnections";
import { AVALON_HANDOVERS } from "@t3tools/contracts/avalonHandovers";
import type { AvalonCompanyProfileSetInput } from "@t3tools/contracts/avalonFinance";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import * as LeadProvision from "../lead/AvalonLeadProvision.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { AvalonOwnerTimeZone } from "../triggers/ownerTimeZone.ts";
import { setCompanyZone } from "../triggers/routines.ts";
import { setCompanyProfile } from "./companyDetails.ts";
import { readCompanyFile } from "./companyFile.ts";
import {
  type Ambermill,
  type AmbermillServices,
  arjun,
  dev,
  disagreements,
  finance,
  front,
  inAmbermill,
  meera,
  readBack,
  session,
  zoya,
} from "./companyFile.testkit.ts";
import { CompanyAsOf, readProfile } from "./companyProfile.ts";
import { companyHistory, undoCompany } from "./companyUndo.ts";
import { AVALON_OWNER_LEVEL } from "./teamView.ts";

const decodeCard = Schema.decodeUnknownSync(AvalonChoiceCardState);

const companyOf = Effect.fn("test.company")(function* (ctx: Ambermill) {
  const { orgId, rhea, sql, store } = ctx;
  const as = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];
  const repo = yield* AvalonChatRepository;
  const connections = yield* AvalonConnections;
  const { sources } = yield* store.company(orgId);
  // Attached by the running server: the company's clock, and the memory its switch is about.
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof setCompanyZone>>>();
  yield* (yield* AvalonOwnerTimeZone).attach({
    setTimeZone: (org, zone) => setCompanyZone(org, zone).pipe(Effect.provide(services)) as never,
  });
  yield* (yield* AvalonMemoryChanges).attachWriter({} as never);
  let taps = 0;
  const history = (who = rhea) => companyHistory(as(who), { orgId });
  return {
    ...ctx,
    as,
    history,
    last: (who = rhea) => Effect.map(history(who), ({ entries }) => entries[0]!),
    details: (
      who: AvalonPersonId,
      fields: Omit<AvalonCompanyProfileSetInput, "orgId" | "rev">,
      rev?: number,
    ) =>
      Effect.gen(function* () {
        const now = (yield* readProfile(orgId)).rev;
        return yield* setCompanyProfile(as(who), { orgId, rev: rev ?? now, ...fields });
      }),
    undo: (number: number, who = rhea) =>
      undoCompany(session, ctx.people.setAccess, as(who), { orgId, number }),
    hand: (on: boolean, personId: AvalonPersonId, thing: (typeof AVALON_HANDOVERS)[number]) =>
      (on ? ctx.handovers.give : ctx.handovers.takeBack)(
        { orgId, personId: rhea, via: "rpc" },
        { orgId, personId, thing, ...(thing === "mailbox" ? { scope: "box" } : {}) },
      ),
    role: (person: AvalonPersonId | null, space: string, roles: ReadonlyArray<string>) =>
      store.setRoles(orgId, { space, person, roles, by: rhea }),
    /** Exactly these Spaces live: the rest are put away. */
    live: (spaces: ReadonlyArray<string>) =>
      Effect.gen(function* () {
        const done = yield* store.publish(orgId, {
          sources: sources.filter((one) => spaces.includes(one.space)),
          over: (yield* store.company(orgId)).definition,
          checkId: "test",
          by: rhea,
        });
        assert.isTrue(done.ok);
      }),
    open: (who: AvalonPersonId, teammatesAllowed: boolean) =>
      connections.setTeammatesAllowed(as(who), {
        orgId,
        connectionId: AvalonConnectionId.make("ledger"),
        teammatesAllowed,
      }),
    apart: (editor: AvalonPersonId, b: AvalonPersonId | typeof finance, restricted: boolean) =>
      LeadProvision.reachSet({
        editor: { _tag: "person", personId: editor },
        orgId,
        a: { kind: "person", personId: dev },
        b:
          b === finance || b === front
            ? { kind: "agent", agentId: b as typeof finance }
            : { kind: "person", personId: b as AvalonPersonId },
        restricted,
      }),
    back: (personId: AvalonPersonId) =>
      Effect.gen(function* () {
        const { secret } = yield* ctx.people.createInvite(session, {
          orgId,
          displayName: "Back",
          personId,
        } as never);
        return yield* ctx.people.accept({ secret });
      }),
    cards: Effect.gen(function* () {
      const rows = yield* sql<{ widgetId: string }>`SELECT w.widget_id AS "widgetId"
        FROM avalon_widgets w JOIN avalon_card_plans p ON p.widget_id = w.widget_id
          AND p.option_id = 'option-1' AND json_extract(p.plan_json, '$.kind') = 'company_change'
        WHERE w.closed_at IS NULL ORDER BY p.created_at`;
      return yield* Effect.forEach(rows, ({ widgetId }) =>
        Effect.map(repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) }), (one) => {
          const widget = Option.getOrThrow(one);
          return { widget, card: decodeCard(widget.state) };
        }),
      );
    }),
    tap: (
      who: AvalonPersonId,
      widget: { widgetId: AvalonWidgetId; revision: number },
      value = "option-1",
    ) =>
      ctx.chat.act(as(who), {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value,
        clientActionId: `tap-${(taps += 1)}`,
      }),
  };
});
const inCompany = <A, E>(
  test: (
    at: Effect.Success<ReturnType<typeof companyOf>>,
  ) => Effect.Effect<A, E, AmbermillServices>,
) => inAmbermill((ctx) => Effect.flatMap(companyOf(ctx), test));

/** The same numbers each run, so a failure can be run again. */
const seeded = (seed: number) => () => {
  seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
  return seed / 4_294_967_296;
};

it.effect("whatever is changed, by whichever door, the file, the gates and the history agree", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { orgId, rhea, as } = at;
      const next = seeded(20_261_231);
      const one = <A>(all: ReadonlyArray<A>) => all[Math.floor(next() * all.length)]!;
      const yes = () => next() < 0.5;
      const someone = () => one([dev, zoya, arjun, meera]);
      const doors = {
        "hand-over": () => at.hand(yes(), someone(), one(AVALON_HANDOVERS)),
        places: () => at.people.setPlaces(session, { orgId, personId: someone(), money: yes() }),
        level: () =>
          at.people.setAccess(session, {
            orgId,
            personId: someone(),
            access: one(["member", "member", "co_owner"]),
          }),
        remove: () => at.people.removeAccess(session, { orgId, personId: one([zoya, arjun]) }),
        "bring back": () => at.back(one([zoya, arjun])),
        role: () =>
          at.role(one([null, dev, zoya, arjun]), one(["buyout", "leave"]), yes() ? ["crew"] : []),
        spaces: () => at.live(one([["buyout", "leave"], ["buyout"], ["leave"]])),
        apart: () => at.apart(rhea, one([zoya, arjun, finance, front]), yes()),
        service: () => at.open(one([rhea, rhea, dev]), yes()),
        "team agent": () =>
          LeadProvision.setTeamAgent({
            editor: { _tag: "person", personId: rhea },
            orgId,
            agentId: one([null, finance, front]),
          }),
        "retire an agent": () =>
          (yes() ? LeadProvision.retire : LeadProvision.restore)({
            by: { _tag: "person", personId: rhea },
            orgId,
            agentId: front,
          }),
        memory: () =>
          Effect.flatMap(AvalonMemoryChanges, (memory) =>
            memory.setTeamMemory(as(rhea), { orgId, on: yes() }),
          ),
        "daily limit": () =>
          Effect.flatMap(AvalonBudget, (budget) =>
            budget.set(as(rhea), {
              orgId,
              limits: {
                leadUnits: one([null, 1_000, 5_000]),
                workerUnits: one([null, 2_000]),
                teammateUnits: one([null, 500]),
              },
            }),
          ),
        "time zone": () =>
          Effect.flatMap(AvalonOwnerTimeZone, (zone) =>
            zone.set(as(rhea), {
              orgId,
              timeZone: one(["Asia/Kolkata", "Europe/London"]),
              chosen: true,
            }),
          ),
        details: () =>
          at.details(one([rhea, meera, dev]), {
            tradeName: one([null, "Ambermill", "Amber"]),
            bank: { accountNumber: one([null, "000111222333", "000444555666"]) },
            brand: { footer: one([null, "Thank you"]) },
            holidays: one([[], [{ day: "2027-01-26", name: "Republic Day" }]]),
            daysOff: one([[0], [0, 6]]),
          }),
        country: () => at.details(rhea, { country: one(["IN", "GB", "US"]) }),
        undo: () =>
          Effect.gen(function* () {
            const { entries } = yield* at.history();
            const entry = one(entries.filter((entry) => entry.canUndo));
            if (entry !== undefined) yield* at.undo(entry.number);
          }),
      };
      type Door = ReturnType<(typeof doors)[keyof typeof doors]>;
      const names = Object.keys(doors) as ReadonlyArray<keyof typeof doors>;
      const done = new Map<string, number>();
      for (let step = 0; step < 220; step++) {
        yield* TestClock.adjust("1 second");
        const door = one(names);
        const exit = yield* Effect.exit(
          doors[door]() as Effect.Effect<unknown, Effect.Error<Door>, AmbermillServices>,
        );
        if (Exit.isSuccess(exit)) done.set(door, (done.get(door) ?? 0) + 1);
        const text = yield* readCompanyFile(orgId, AVALON_OWNER_LEVEL);
        assert.deepStrictEqual(yield* disagreements(orgId, text), [], `${step}: ${door}`);
        const budget = yield* AvalonBudget;
        const { limits } = yield* budget.allowance(orgId);
        assert.deepStrictEqual(readBack(text).agents?.daily_limit, {
          agents: limits.leadUnits ?? "none",
          tasks: limits.workerUnits ?? "none",
          teammates: limits.teammateUnits ?? "none",
        });
        // The history knew of it already: nothing is found changed outside it.
        const entries = yield* at.sql<{ kind: string; text: string }>`SELECT kind, text
          FROM avalon_company_files ORDER BY number DESC`;
        if (entries.length > 0) assert.strictEqual(entries[0]!.text, text, `${step}: ${door}`);
        assert.notInclude(
          entries.map(({ kind }) => kind),
          "outside",
          `${step}: ${door}`,
        );
      }
      for (const door of names) assert.isAbove(done.get(door) ?? 0, 1, door);
    }),
  ),
);

it.effect("two people with the same page open both keep what they changed", () =>
  inCompany(({ orgId, rhea, details }) =>
    Effect.gen(function* () {
      const read = yield* readProfile(orgId);
      const days = [...(read.holidays ?? [])];
      yield* details(rhea, {
        tradeName: "Amber",
        holidays: [...days, { day: "2027-08-15", name: "Independence Day" }],
      });
      // A phone from before sends its whole form, at the revision it read.
      const { rev, updatedAt: _at, logo: _logo, ...form } = read;
      const saved = yield* details(
        meera,
        {
          ...form,
          address: "2 Mill Lane",
          holidays: [...days, { day: "2027-12-25", name: "Christmas" }],
        },
        rev,
      );
      assert.include(saved, { tradeName: "Amber", address: "2 Mill Lane" });
      assert.deepStrictEqual(
        (saved.holidays ?? []).map(({ day }) => day),
        ["2027-01-26", "2027-08-15", "2027-12-25"],
      );
      // The same detail from both is for the later one to look at again.
      const clash = yield* Effect.flip(details(meera, { tradeName: "Mill" }, rev));
      assert.include(clash, { reason: "conflict" });
      assert.strictEqual((yield* readProfile(orgId)).tradeName, "Amber");
    }),
  ),
);

it.effect("a teammate's bank change waits for an owner, and an overtaken card saves nothing", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { orgId, rhea, details, cards, tap, last } = at;
      const bank = Effect.map(readProfile(orgId), (now) => now.bank.accountNumber);
      yield* at.hand(true, dev, "company");
      const before = yield* bank;
      const saved = yield* details(dev, {
        tradeName: "Amber",
        bank: { accountNumber: "000777888999" },
      });
      // What needs no owner is saved, and the answer reads as today, with what still waits as it was.
      assert.strictEqual(saved.tradeName, "Amber");
      assert.property(saved, "waitsForOwner");
      assert.strictEqual(saved.bank.accountNumber, before);
      yield* TestClock.adjust("1 second");
      yield* details(dev, { brand: { footer: "Pay in 15 days" } });
      const [asked, ...more] = yield* cards;
      assert.lengthOf(more, 0, "a newer ask takes the place of the older one");
      assert.deepStrictEqual(asked!.card.detail?.split("\n"), [
        `Bank account number: ${before} → 000777888999`,
        "Document footer: Pay to 4821 → Pay in 15 days",
      ]);
      // Drawn on the card, not only in the text behind it: nobody approves what they can't see.
      const [drawn] = decodeAvalonAskBlocks(asked!.card.blocks)!.show;
      assert.include(drawn, { type: "text", text: asked!.card.detail ?? "" });
      assert.isTrue(Exit.isFailure(yield* Effect.exit(tap(dev, asked!.widget))));

      // An owner changed one of them meanwhile: the tap saves neither, and asks again as it is now.
      yield* details(rhea, { bank: { accountNumber: "000555555555" } });
      yield* TestClock.adjust("1 second");
      yield* tap(meera, asked!.widget);
      assert.strictEqual(yield* bank, "000555555555");
      assert.strictEqual((yield* readProfile(orgId)).brand.footer, "Pay to 4821");
      const [again] = yield* cards;
      assert.include(again!.card.detail, "000555555555 → 000777888999");
      yield* tap(meera, again!.widget);
      assert.strictEqual(yield* bank, "000777888999");
      assert.lengthOf(yield* cards, 0);
      assert.deepInclude(yield* last(), { by: "Meera", kind: "change" });
      assert.include((yield* last()).asked, "Dev");

      // A no leaves it.
      yield* details(dev, { gstin: null });
      yield* tap(rhea, (yield* cards)[0]!.widget, "option-2");
      assert.isNotNull((yield* readProfile(orgId)).gstin);
    }),
  ),
);

it.effect("who can message whom waits for an owner too, and closing a service never does", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { orgId, rhea, cards, tap, open, apart } = at;
      yield* at.hand(true, arjun, "connections");
      yield* at.hand(true, arjun, "people");
      const file = Effect.map(readCompanyFile(orgId, AVALON_OWNER_LEVEL), readBack);
      assert.notProperty(yield* open(arjun, false), "waitsForOwner");
      assert.strictEqual((yield* file).services?.["ledger-line"]?.open_to, "owners");
      yield* TestClock.adjust("1 second");
      assert.include(yield* apart(arjun, zoya, true), { waitsForOwner: true });
      assert.isUndefined((yield* file).kept_apart);
      yield* tap(rhea, (yield* cards)[0]!.widget);
      assert.deepStrictEqual((yield* file).kept_apart?.people, { dev: ["zoya"] });
      // Their Undo opens it again, so that waits as opening it does.
      assert.notProperty(yield* open(rhea, true), "waitsForOwner");
      yield* open(rhea, false);
      const closed = (yield* at.last()).number;
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* at.undo(closed, arjun), { undone: 0, left: 0, waiting: 1 });
      yield* apart(rhea, zoya, false);
      const lifted = (yield* at.last()).number;
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* at.undo(lifted, arjun), { undone: 0, left: 0, waiting: 1 });
    }),
  ),
);

it.effect(
  "a teammate's service opens to everyone only on an owner's yes, once, and they hear",
  () =>
    inCompany((at) =>
      Effect.gen(function* () {
        const { orgId, rhea, sql, cards, tap, open, details } = at;
        yield* at.hand(true, arjun, "connections");
        yield* at.hand(true, arjun, "company");
        const isOpen = Effect.map(
          sql<{ open: number }>`SELECT teammates_allowed AS open FROM avalon_connections
          WHERE connection_id = 'ledger'`,
          ([row]) => row!.open === 1,
        );
        const heard = Effect.map(
          sql<{
            line: string;
          }>`SELECT line FROM avalon_bell WHERE person_id = ${arjun} ORDER BY seq`,
          (rows) => rows.map(({ line }) => line),
        );
        const asks = Effect.gen(function* () {
          yield* TestClock.adjust("1 second");
          const shown = yield* open(arjun, true);
          assert.include(shown, { waitsForOwner: true });
          assert.deepInclude(shown.connection, {
            teammatesAllowed: false,
            openAskedBy: { personId: arjun, name: "Arjun" },
          });
          return (yield* cards).find(({ card }) => card.question.startsWith("Open Ledger line"))!;
        });
        yield* open(rhea, false);

        const asked = yield* asks;
        assert.strictEqual(asked.card.question, "Open Ledger line to everyone?");
        assert.include(asked.card.detail, "Arjun asks to open it.");
        // Another change of theirs is another card, and a second ask is still one.
        yield* details(arjun, { brand: { footer: "Pay in 15 days" } });
        yield* asks;
        assert.lengthOf(yield* cards, 2);
        // Nobody but an owner answers, a yes or a no.
        for (const option of ["option-1", "option-2"])
          assert.isTrue(Exit.isFailure(yield* Effect.exit(tap(arjun, asked.widget, option))));
        yield* tap(meera, asked.widget, "option-2");
        assert.isFalse(yield* isOpen);
        yield* tap(meera, (yield* asks).widget);
        assert.isTrue(yield* isOpen);
        assert.deepInclude(yield* at.last(), { by: "Meera", asked: "Arjun" });

        // Taken back, its card is gone, and tapped all the same it opens nothing.
        yield* open(arjun, false);
        const back = yield* asks;
        // Only whoever asked takes it back.
        yield* at.hand(true, zoya, "connections");
        assert.deepInclude((yield* open(zoya, false)).connection, {
          openAskedBy: { personId: arjun, name: "Arjun" },
        });
        const { connection } = yield* open(arjun, false);
        assert.notProperty(connection, "openAskedBy");
        assert.isTrue(Exit.isFailure(yield* Effect.exit(tap(rhea, back.widget))));
        assert.isFalse(yield* isOpen);

        // An owner's own switch is the yes.
        yield* asks;
        assert.notProperty(yield* open(rhea, true), "waitsForOwner");
        assert.deepStrictEqual(yield* heard, [
          "Meera said no, so it stays as it is.",
          "Meera said yes.",
          "Owner said yes.",
        ]);

        // Disconnected some other way under its card: a yes opens nothing.
        yield* open(rhea, false);
        const last = yield* asks;
        yield* sql`UPDATE avalon_connections SET removed_at = 1 WHERE connection_id = 'ledger'`;
        yield* tap(rhea, last.widget);
        assert.isFalse(yield* isOpen);
        const left = yield* cards;
        assert.deepStrictEqual(
          left.map(({ card }) => card.question),
          ["Arjun asks to change company settings. Change them?"],
        );
        assert.strictEqual((yield* readProfile(orgId)).brand.footer, "Pay to 4821");
      }),
    ),
);

it.effect("undo puts back what still stands, and only that", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { orgId, rhea, sql, details, undo, last, history } = at;
      const gate = (what: string) =>
        Effect.flatMap(readCompanyFile(orgId, AVALON_OWNER_LEVEL), (text) =>
          Effect.map(disagreements(orgId, text), (wrong) => {
            assert.deepStrictEqual(wrong, [], what);
            return readBack(text);
          }),
        );
      yield* details(rhea, { tradeName: "Amber", address: "2 Mill Lane" });
      const both = (yield* last()).number;
      yield* details(rhea, { address: "3 Mill Lane" });
      assert.deepStrictEqual(yield* undo(both), { undone: 1, left: 1, waiting: 0 });
      const after = yield* readProfile(orgId);
      assert.isNull(after.tradeName);
      assert.strictEqual(after.address, "3 Mill Lane");
      assert.include(yield* last(), { undo: true });

      // A country brings its currency, year and tax: they come and go together.
      const home = yield* gate("home");
      yield* details(rhea, { country: "GB" });
      assert.strictEqual((yield* gate("moved")).money?.currency, "GBP");
      yield* undo((yield* last()).number);
      const back = yield* gate("moved back");
      assert.deepStrictEqual([back.money, back.tax], [home.money, home.tax]);

      // Made an owner, Dev's hand-overs and role went. All of it comes back with the level.
      yield* at.hand(true, dev, "books");
      yield* at.role(dev, "buyout", ["crew"]);
      const member = (yield* gate("a member")).people!["dev"];
      yield* at.people.setAccess(session, { orgId, personId: dev, access: "co_owner" });
      yield* undo((yield* last()).number);
      assert.deepStrictEqual((yield* gate("a member again")).people!["dev"], member);

      // A Space put away takes what it opened: in the history, and not Undo's to bring back.
      yield* at.live(["leave"]);
      const away = yield* last();
      assert.deepInclude(away.lines, {
        at: "people.*.spaces",
        names: ["Dev\nkind: owner", "buyout"],
        was: "crew",
      });
      assert.isFalse(away.canUndo);

      // Undo never brings anyone back, nor gives someone who left what they had.
      yield* at.hand(true, zoya, "files");
      const given = (yield* last()).number;
      yield* at.people.removeAccess(session, { orgId, personId: zoya });
      const removal = yield* last();
      assert.isFalse(removal.canUndo);
      assert.deepStrictEqual(yield* undo(given), { undone: 0, left: 1, waiting: 0 });
      assert.strictEqual((yield* undo(removal.number)).undone, 0);
      assert.isUndefined((yield* gate("removed")).people!["zoya"]);

      // The last owner stays one, and nothing else in that undo happens either.
      yield* at.people.setAccess(session, { orgId, personId: dev, access: "co_owner" });
      const raised = (yield* last()).number;
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id IN (${rhea}, ${meera})`;
      const [own] = (yield* history(dev)).entries;
      assert.strictEqual(own!.kind, "outside", "a change nobody made here is said to be one");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(undo(raised, dev))));
      assert.strictEqual((yield* gate("still an owner")).people!["dev"]?.kind, "owner");
    }),
  ),
);

it.effect("each person reads only the lines of the file they may read", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { rhea, details, history, undo } = at;
      const asItWas = (yield* history()).entries[0]?.number ?? 0;
      yield* details(rhea, {
        tradeName: "Amber",
        startedOn: "2021-04-01",
        bank: { accountNumber: "000777888999" },
      });
      yield* at.hand(true, dev, "files");
      yield* at.role(arjun, "buyout", ["crew"]);
      const seen = (who: AvalonPersonId) =>
        Effect.map(history(who), ({ entries }) =>
          entries
            .filter(({ number }) => number > asItWas)
            .flatMap(({ lines, canUndo }) => lines.map((line) => `${line.at} ${canUndo}`)),
        );
      assert.deepStrictEqual(yield* seen(zoya), ["details.trading_name false"]);
      assert.deepStrictEqual(yield* seen(dev), [
        "people.*.holds false",
        "details.trading_name false",
      ]);
      assert.includeMembers(yield* seen(meera), [
        "bank.account_number true",
        "details.started_on true",
      ]);
      yield* at.hand(true, zoya, "company");
      // Zoya may put the name and the start day back herself; the bank goes to an owner.
      const { number } = (yield* history(zoya)).entries.find(({ lines }) =>
        lines.some((line) => line.at === "bank.account_number"),
      )!;
      assert.deepStrictEqual(yield* undo(number, zoya), { undone: 2, left: 0, waiting: 1 });
    }),
  ),
);

it.effect("an invoice numbered before a bank change still prints the bank it was sent with", () =>
  inCompany((at) =>
    Effect.gen(function* () {
      const { orgId, sql, details, cards, tap } = at;
      yield* at.hand(true, dev, "company");
      const old = (yield* readProfile(orgId)).bank;
      // Numbered now: every later change of a record or of who opens a Space is after it.
      const [numbered] = yield* sql<{
        seq: number;
      }>`SELECT MAX(seq) AS seq FROM avalon_engine_changes`;
      const printed = Effect.map(
        readProfile(orgId).pipe(Effect.provideService(CompanyAsOf, numbered!.seq)),
        ({ bank }) => bank,
      );
      yield* details(dev, { bank: { accountNumber: "000777888999" } });
      assert.deepStrictEqual(yield* printed, old, "asked for");
      yield* tap(meera, (yield* cards)[0]!.widget);
      assert.strictEqual((yield* readProfile(orgId)).bank.accountNumber, "000777888999");
      assert.deepStrictEqual(yield* printed, old, "saved");
      yield* at.role(arjun, "buyout", ["crew"]);
      yield* at.undo(
        (yield* at.history()).entries.find(({ lines }) => lines[0]?.at.startsWith("bank"))!.number,
      );
      assert.deepStrictEqual((yield* readProfile(orgId)).bank, old);
      assert.deepStrictEqual(yield* printed, old, "put back");
    }),
  ),
);
